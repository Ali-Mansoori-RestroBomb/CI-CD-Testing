package com.restrobomb.chotu.service

import io.socket.client.IO
import io.socket.client.Socket
import io.socket.engineio.client.transports.WebSocket
import org.json.JSONObject

/** One line Chotu wants spoken into this person's ear. */
data class Whisper(
    val mode: String,          // "device" (bundled clip) | "tts" (audio supplied)
    val lineId: String,
    val text: String? = null,
    val audio: String? = null, // base64 WAV, only for mode == "tts"
    /** A question: listen for the answer, without a wake word, for this long. */
    val replyWindowSec: Int? = null,
)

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
    private val token: String,
    private val deviceId: String,
    private val stationName: String? = null,
    private val socketFactory: (String, IO.Options) -> Socket = { url, opts -> IO.socket(url, opts) },
    private val onWhisper: (Whisper) -> Unit = {},
    private val onConn: (ConnState) -> Unit = {},
) {
    sealed class ConnState {
        object Disconnected : ConnState()
        object Connected : ConnState()
        data class Failed(val reason: String) : ConnState()
    }

    private var socket: Socket? = null

    fun connect() {
        val opts = IO.Options.builder()
            // order.socket.js reads socket.handshake.auth.token — the STAFF jwt,
            // not the print agent's agentToken.
            .setAuth(mapOf("token" to token))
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
                onConn(ConnState.Connected)
                // Re-register on EVERY connect, not just the first. Kitchens drop
                // wifi constantly; without this the server has no room to whisper
                // into after a reconnect and Chotu silently goes deaf.
                register()
            }
            on(Socket.EVENT_DISCONNECT) { onConn(ConnState.Disconnected) }
            on(Socket.EVENT_CONNECT_ERROR) { args ->
                onConn(ConnState.Failed(args.firstOrNull()?.toString() ?: "connect error"))
            }
            on("voice:whisper") { args -> handleWhisper(args.firstOrNull()) }
            connect()
        }
    }

    fun disconnect() {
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
        val mode = json.optString("mode").takeIf { it.isNotEmpty() } ?: return
        val lineId = json.optString("lineId").takeIf { it.isNotEmpty() } ?: return
        onWhisper(
            Whisper(
                mode = mode,
                lineId = lineId,
                text = json.optString("text").takeIf { it.isNotEmpty() },
                audio = json.optString("audio").takeIf { it.isNotEmpty() },
                replyWindowSec = json.optInt("replyWindowSec", 0).takeIf { it in 1..600 },
            ),
        )
    }
}
