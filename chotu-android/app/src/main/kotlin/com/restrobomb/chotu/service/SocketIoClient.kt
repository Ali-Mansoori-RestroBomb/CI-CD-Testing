package com.restrobomb.chotu.service

import io.socket.client.IO
import io.socket.client.Socket
import io.socket.engineio.client.transports.WebSocket
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** One line Chotu wants spoken into this person's ear. */
data class Whisper(
    val mode: String,          // "device" (bundled clip) | "tts" (audio supplied)
    val lineId: String,
    val text: String? = null,
    val audio: String? = null, // base64 WAV, only for mode == "tts"
    /** A question: listen for the answer, without a wake word, for this long. */
    val replyWindowSec: Int? = null,
)

/** One line Chotu says, as both a pushed whisper and a turn response carry it (C2). */
fun whisperFrom(json: JSONObject): Whisper? {
    val mode = json.optString("mode").takeIf { it.isNotEmpty() } ?: return null
    val lineId = json.optString("lineId").takeIf { it.isNotEmpty() } ?: return null
    return Whisper(
        mode = mode,
        lineId = lineId,
        text = json.optString("text").takeIf { it.isNotEmpty() },
        audio = json.optString("audio").takeIf { it.isNotEmpty() },
        replyWindowSec = json.optInt("replyWindowSec", 0).takeIf { it in 1..600 },
    )
}

private const val SERVER_KICK = "io server disconnect"
private const val RETRY_MIN_MS = 2_000L
private const val RETRY_MAX_MS = 60_000L
private val defaultScheduler = java.util.concurrent.Executors.newSingleThreadScheduledExecutor()

/** Statuses the server accepts. Anything else is dropped client-side. */
private val VALID_STATUSES = setOf("free", "busy", "break", "away")

/**
 * This phone's end of the S0 voice spine.
 *
 * Registers a StaffVoiceSession so the server can address THIS PERSON — the room
 * is `staff:${staffId}`, derived server-side from the JWT — and receives
 * `voice:whisper` lines to play into the earpiece.
 *
 * Adapted from print-agent-android's SocketIoClient. Its transport workarounds
 * are kept deliberately: they were earned against real infrastructure, and the
 * only intended differences here are the auth key and the events.
 */
class SocketIoClient(
    private val serverUrl: String,
    token: String,
    private val deviceId: String,
    private val stationName: String? = null,
    private val socketFactory: (String, IO.Options) -> Socket = { url, opts -> IO.socket(url, opts) },
    private val onWhisper: (Whisper) -> Unit = {},
    private val onConn: (ConnState) -> Unit = {},
    /** F6 (#176): the punch closed the guest window; null table = any. */
    private val onGuestWindowClose: (Int?) -> Unit = {},
    /** The logged-in person's output choice ("auto" | "earpiece" | "speaker"). */
    private val onPrefs: (String) -> Unit = {},
    /**
     * A fresh staff JWT, or null if none can be had right now. Blocking (it may
     * hit /auth/socket-token), so it is only ever called on [runAsync]'s thread.
     */
    private val tokenProvider: () -> String? = { null },
    private val runAsync: (Runnable) -> Unit = { r -> Thread(r, "chotu-token").start() },
    private val schedule: (Long, Runnable) -> Unit = { ms, r -> defaultScheduler.schedule(r, ms, TimeUnit.MILLISECONDS) },
) {
    sealed class ConnState {
        object Disconnected : ConnState()
        object Connected : ConnState()
        data class Failed(val reason: String) : ConnState()
    }

    private var socket: Socket? = null

    /**
     * The handshake auth. The library re-reads THIS map on every (re)connect
     * (Socket.onopen → new JSONObject(auth)), so refreshing the token in place is
     * what keeps a reconnect from presenting an expired one. A fixed token was the
     * bug: the staff JWT lives 15 minutes, the first reconnect after that was
     * accepted then kicked by the server, and the library never retries a kick —
     * Chotu went deaf for the rest of the shift while the notification still said
     * "Listening".
     */
    private val auth = java.util.concurrent.ConcurrentHashMap<String, String>().apply { put("token", token) }
    @Volatile private var closed = false
    @Volatile private var retryDelayMs = RETRY_MIN_MS

    /** Current token in the handshake map — exposed for tests. */
    val handshakeToken: String? get() = auth["token"]

    private fun refreshToken(then: () -> Unit = {}) = runAsync(
        Runnable {
            runCatching { tokenProvider() }.getOrNull()?.let { auth["token"] = it }
            then()
        },
    )

    /**
     * The server kicked us, or refused the handshake. socket.io-client-java destroys
     * the socket in both cases and does NOT reconnect by itself, so we do — with a
     * fresh token and a growing delay, and never after [disconnect] was called.
     */
    private fun reconnectLater() {
        if (closed) return
        val delay = retryDelayMs
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(RETRY_MAX_MS)
        refreshToken {
            schedule(delay, Runnable { if (!closed) socket?.connect() })
        }
    }

    fun connect() {
        closed = false
        val opts = IO.Options.builder()
            // order.socket.js reads socket.handshake.auth.token — the STAFF jwt,
            // not the print agent's agentToken.
            .setAuth(auth)
            // Polling first, then upgrade. A cold websocket handshake fails through
            // proxies that strip or delay the Upgrade header (Cloudflare, DO LB) and
            // surfaces as "EngineIOException: websocket error" even where polling
            // would have succeeded and upgraded a moment later.
            .setTransports(arrayOf("polling", WebSocket.NAME))
            .setReconnection(true)
            .setReconnectionDelay(1000)
            .setReconnectionDelayMax(30_000)
            .build()

        socket = socketFactory(serverUrl, opts).apply {
            on(Socket.EVENT_CONNECT) {
                retryDelayMs = RETRY_MIN_MS
                onConn(ConnState.Connected)
                // Re-register on EVERY connect, not just the first. Kitchens drop
                // wifi constantly; without this the server has no room to whisper
                // into after a reconnect and Chotu silently goes deaf.
                register()
            }
            on(Socket.EVENT_DISCONNECT) { args ->
                onConn(ConnState.Disconnected)
                if (closed) return@on
                if (args.firstOrNull()?.toString() == SERVER_KICK) {
                    // The server ended it — almost always an expired token. No
                    // automatic retry follows this, so schedule our own.
                    reconnectLater()
                } else {
                    // A transport drop: the library reconnects on its own; make sure
                    // it presents a token that is still valid when it does.
                    refreshToken()
                }
            }
            on(Socket.EVENT_CONNECT_ERROR) { args ->
                onConn(ConnState.Failed(args.firstOrNull()?.toString() ?: "connect error"))
                // Harmless if the library is already retrying a transport error:
                // connect() on an active socket is a no-op.
                reconnectLater()
            }
            on("voice:whisper") { args -> handleWhisper(args.firstOrNull()) }
            on("voice:guest_window_close") { args ->
                val o = args.firstOrNull() as? JSONObject
                onGuestWindowClose(if (o == null || o.isNull("table")) null else o.optInt("table"))
            }
            on("voice:prefs") { args ->
                (args.firstOrNull() as? JSONObject)?.optString("output")?.takeIf { it.isNotEmpty() }?.let(onPrefs)
            }
            connect()
        }
    }

    fun disconnect() {
        closed = true
        socket?.disconnect()
        socket = null
    }

    private fun register() {
        val payload = JSONObject()
            .put("deviceId", deviceId)
            .put("stationName", stationName)
        socket?.emit("voice:register", payload)
    }

    fun setStatus(status: String) {
        if (status !in VALID_STATUSES) return
        socket?.emit("voice:status", JSONObject().put("status", status))
    }

    /**
     * Tell the server this person is talking, so routine whispers defer rather
     * than landing on top of them mid-sentence with a guest.
     */
    fun notifySpeaking(forMs: Int) {
        socket?.emit("voice:speaking", JSONObject().put("forMs", forMs))
    }

    private fun handleWhisper(raw: Any?) {
        // A malformed payload must never take the service down — Chotu going deaf
        // is bad, Chotu killing the shift is worse.
        val json = raw as? JSONObject ?: return
        whisperFrom(json)?.let(onWhisper)
    }
}
