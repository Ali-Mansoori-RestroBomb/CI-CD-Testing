package com.restrobomb.printagent.service

import android.util.Log
import io.socket.client.IO
import io.socket.client.Socket
import io.socket.engineio.client.transports.WebSocket
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import okhttp3.OkHttpClient
import okhttp3.Protocol
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

private const val TAG = "SocketIoClient"

class SocketIoClient(
    /**
     * Injectable factory so tests can supply a fake/mock Socket without touching static
     * [IO.socket]. Production code uses the default that delegates to [IO.socket].
     */
    private val socketFactory: (url: String, opts: IO.Options) -> Socket =
        { url, opts -> IO.socket(url, opts) },
    /**
     * Optional pre-built [OkHttpClient]. Production callers pass an instance built by
     * [buildHardenedOkHttpClient] so TLS trust uses the bundled ISRG Root X1. Tests
     * leave this null — the FakeSocket path never opens a real connection.
     */
    private val okHttpClient: OkHttpClient? = null,
) {
    // ---- State types ---------------------------------------------------------------

    sealed class ConnState {
        object Disconnected : ConnState()
        object Connecting : ConnState()
        object Connected : ConnState()
        data class Failed(val reason: String) : ConnState()
    }

    data class PrintJob(
        val jobId: String,
        val printerKey: String,
        val payloadBase64: String,
        val label: String?,
        val type: String?,
    )

    // ---- Public flows --------------------------------------------------------------

    private val _conn = MutableStateFlow<ConnState>(ConnState.Disconnected)
    val conn: StateFlow<ConnState> = _conn

    private val _jobs = MutableSharedFlow<PrintJob>(extraBufferCapacity = 64)
    val jobs: SharedFlow<PrintJob> = _jobs

    // ---- Internal state ------------------------------------------------------------

    private var socket: Socket? = null
    private var agentId: String = ""
    private var appVersion: String = "1.0.0"
    private var printerKeys: List<String> = listOf("bill", "kot")

    // ---- Lifecycle -----------------------------------------------------------------

    /**
     * Opens a Socket.IO connection to [serverUrl] and starts listening for [print:job]
     * events. Safe to call again after [stop] — a new socket is created.
     */
    fun start(serverUrl: String, agentToken: String, agentId: String, appVersion: String) {
        this.agentId = agentId
        this.appVersion = appVersion

        // Force OkHttp underneath socket.io-client to HTTP/1.1 only AND give it a
        // hardened TrustManager backed by the bundled ISRG Root X1 + system CAs.
        // See SocketIoTls.kt for the full rationale — short version: OkHttp 3.x
        // (bundled by socket.io-client 2.1.0) doesn't honour Android's
        // network_security_config, and the platform path-builder can pick a
        // chain through an expired Let's Encrypt cross-sign cached in the
        // device trust store, even though the server's current chain is fine.
        val okHttp = okHttpClient ?: OkHttpClient.Builder()
            .protocols(listOf(Protocol.HTTP_1_1))
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        IO.setDefaultOkHttpCallFactory(okHttp)
        IO.setDefaultOkHttpWebSocketFactory(okHttp)

        // Transports: polling first, then upgrade to websocket. This mirrors the Node
        // socket.io-client default (and the working print-agent-desktop EXE). Putting
        // websocket first makes the Java client attempt a cold WS handshake that fails
        // through certain proxies (Cloudflare, DO LB) which strip / delay the Upgrade
        // header on first contact — surfaces as `EngineIOException: websocket error`
        // even when polling would succeed and upgrade afterwards.
        val opts = IO.Options.builder()
            .setAuth(mapOf("agentToken" to agentToken))
            .setTransports(arrayOf("polling", WebSocket.NAME))
            .setReconnection(true)
            .setReconnectionDelay(1000)
            .setReconnectionDelayMax(30_000)
            .build()

        socket = socketFactory(serverUrl, opts).apply {
            on(Socket.EVENT_CONNECT) {
                _conn.value = ConnState.Connected
                emit(
                    "agent:hello",
                    JSONObject().apply {
                        put("agentId", agentId)
                        put("version", appVersion)
                        put(
                            "printerKeys",
                            JSONArray().apply { printerKeys.forEach { put(it) } },
                        )
                    },
                )
            }

            on(Socket.EVENT_DISCONNECT) {
                _conn.value = ConnState.Disconnected
            }

            on(Socket.EVENT_CONNECT_ERROR) { args ->
                val first = args.firstOrNull()
                val reason = when (first) {
                    is Throwable -> {
                        // Walk the cause chain so the underlying SSL / OkHttp / IO failure
                        // is visible — `xhr poll error` on its own is opaque.
                        val parts = generateSequence(first as Throwable?) { it.cause }
                            .take(4)
                            .map { "${it.javaClass.simpleName}: ${it.message ?: "(no msg)"}" }
                            .toList()
                        Log.e(TAG, "Socket.IO connect_error", first)
                        parts.joinToString(" ← ")
                    }
                    else -> first?.toString() ?: "connect_error"
                }
                _conn.value = ConnState.Failed(reason)
            }

            on("print:job") { args ->
                val obj = args.firstOrNull() as? JSONObject ?: return@on
                _jobs.tryEmit(
                    PrintJob(
                        jobId = obj.optString("jobId"),
                        printerKey = obj.optString("printerKey", "bill"),
                        payloadBase64 = obj.optString("payload"),
                        label = obj.optString("label").takeIf { it.isNotBlank() },
                        type = obj.optString("type").takeIf { it.isNotBlank() },
                    ),
                )
            }

            _conn.value = ConnState.Connecting
            connect()
        }
    }

    // ---- Outbound events -----------------------------------------------------------

    /**
     * Emits a [print:ack] event to the server.
     *
     * @param jobId   The job that was processed.
     * @param ok      `true` if the job printed successfully; `false` on failure.
     * @param error   Optional human-readable error message (only sent when [ok] is false).
     */
    fun emitPrintAck(jobId: String, ok: Boolean, error: String? = null) {
        socket?.emit(
            "print:ack",
            JSONObject().apply {
                put("jobId", jobId)
                put("status", if (ok) "ok" else "fail")
                put("agentId", agentId)
                if (!ok && error != null) put("error", error)
            },
        )
    }

    // ---- Shutdown ------------------------------------------------------------------

    /**
     * Disconnects the socket, removes all event listeners, and resets state.
     * After calling [stop], [conn] transitions to [ConnState.Disconnected].
     */
    fun stop() {
        socket?.disconnect()
        socket?.off()
        socket = null
        _conn.value = ConnState.Disconnected
    }
}
