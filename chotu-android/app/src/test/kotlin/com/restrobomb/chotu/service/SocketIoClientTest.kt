package com.restrobomb.chotu.service

import io.socket.client.Socket
import io.socket.emitter.Emitter
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Subclasses [Socket] (non-final, non-abstract) with a null Manager so it never
 * touches real network code — same trick print-agent-android uses.
 */
private class FakeSocket : Socket(null, "/", null) {
    val listeners = mutableMapOf<String, MutableList<Emitter.Listener>>()
    val emitted = mutableListOf<Pair<String, Array<out Any?>>>()
    var connectCalled = false
    var connectCount = 0
    var disconnectCalled = false

    override fun on(event: String, fn: Emitter.Listener): Emitter {
        listeners.getOrPut(event) { mutableListOf() }.add(fn)
        return this
    }

    override fun emit(event: String, vararg args: Any?): Emitter {
        emitted.add(event to args)
        return this
    }

    override fun connect(): Socket {
        connectCalled = true
        connectCount++
        return this
    }

    override fun disconnect(): Socket {
        disconnectCalled = true
        return this
    }

    fun fire(event: String, vararg args: Any?) {
        listeners[event]?.toList()?.forEach { it.call(*args) }
    }
}

class SocketIoClientTest {

    private fun client(
        fake: FakeSocket,
        onWhisper: (Whisper) -> Unit = {},
    ) = SocketIoClient(
        serverUrl = "http://example.test",
        token = "jwt",
        deviceId = "dev1",
        stationName = "Tandoor",
        socketFactory = { _, _ -> fake },
        onWhisper = onWhisper,
    )

    @Test
    fun registersThisDeviceOnConnect() {
        val fake = FakeSocket()
        client(fake).connect()
        fake.fire(Socket.EVENT_CONNECT)

        val (event, args) = fake.emitted.last()
        assertEquals("voice:register", event)
        val payload = args[0] as JSONObject
        assertEquals("dev1", payload.getString("deviceId"))
        assertEquals("Tandoor", payload.getString("stationName"))
    }

    @Test
    fun reRegistersAfterAReconnect() {
        // A basement kitchen drops wifi constantly. If we do not re-register, the
        // server has no room to whisper into and Chotu goes quiet forever.
        val fake = FakeSocket()
        client(fake).connect()
        fake.fire(Socket.EVENT_CONNECT)
        fake.fire(Socket.EVENT_CONNECT)
        assertEquals(2, fake.emitted.count { it.first == "voice:register" })
    }

    @Test
    fun anInvalidStatusIsNeverSentToTheServer() {
        val fake = FakeSocket()
        val c = client(fake)
        c.connect(); fake.fire(Socket.EVENT_CONNECT)
        val before = fake.emitted.size
        c.setStatus("dancing")
        assertEquals(before, fake.emitted.size)
    }

    @Test
    fun aValidStatusIsSent() {
        val fake = FakeSocket()
        val c = client(fake)
        c.connect(); fake.fire(Socket.EVENT_CONNECT)
        c.setStatus("break")
        val (event, args) = fake.emitted.last()
        assertEquals("voice:status", event)
        assertEquals("break", (args[0] as JSONObject).getString("status"))
    }

    @Test
    fun aDeviceWhisperReachesTheCallback() {
        var got: Whisper? = null
        val fake = FakeSocket()
        client(fake) { got = it }.connect()
        fake.fire("voice:whisper", JSONObject("""{"mode":"device","lineId":"ask_item_ready"}"""))
        assertEquals("device", got?.mode)
        assertEquals("ask_item_ready", got?.lineId)
        assertNull(got?.audio)
    }

    @Test
    fun aQuestionWhisperCarriesItsReplyWindow() {
        var got: Whisper? = null
        val fake = FakeSocket()
        client(fake) { got = it }.connect()
        fake.fire("voice:whisper", JSONObject("""{"mode":"device","lineId":"ask_item_ready","replyWindowSec":90}"""))
        assertEquals(90, got?.replyWindowSec)
    }

    @Test
    fun aNoticeHasNoReplyWindow() {
        var got: Whisper? = null
        val fake = FakeSocket()
        client(fake) { got = it }.connect()
        fake.fire("voice:whisper", JSONObject("""{"mode":"device","lineId":"order_ready"}"""))
        assertNull(got?.replyWindowSec)
    }

    @Test
    fun aTtsWhisperCarriesItsAudio() {
        var got: Whisper? = null
        val fake = FakeSocket()
        client(fake) { got = it }.connect()
        fake.fire(
            "voice:whisper",
            JSONObject("""{"mode":"tts","lineId":"delay_notice","text":"Naan 5 minute late hai.","audio":"BASE64"}"""),
        )
        assertEquals("tts", got?.mode)
        assertEquals("BASE64", got?.audio)
    }

    @Test
    fun malformedWhisperPayloadDoesNotCrashTheService() {
        // Chotu going deaf is bad; Chotu taking the whole service down is worse.
        var called = false
        val fake = FakeSocket()
        client(fake) { called = true }.connect()
        fake.fire("voice:whisper", "not json at all")
        assertTrue(!called)
    }

    @Test
    fun speakingIsReportedSoTheServerCanDeferRoutineWhispers() {
        val fake = FakeSocket()
        val c = client(fake)
        c.connect(); fake.fire(Socket.EVENT_CONNECT)
        c.notifySpeaking(2500)
        val (event, args) = fake.emitted.last()
        assertEquals("voice:speaking", event)
        assertEquals(2500, (args[0] as JSONObject).getInt("forMs"))
    }

    // --- token refresh / reconnect (the 15-minute deafness bug) ---

    private class Harness {
        val fake = FakeSocket()
        var nextToken: String? = "fresh-jwt"
        var tokenCalls = 0
        val delays = mutableListOf<Long>()
        val client = SocketIoClient(
            serverUrl = "http://example.test",
            token = "old-jwt",
            deviceId = "dev1",
            socketFactory = { _, _ -> fake },
            tokenProvider = { tokenCalls++; nextToken },
            runAsync = { it.run() },
            schedule = { ms, r -> delays += ms; r.run() },
        )
    }

    @Test
    fun aTransportDropRefreshesTheTokenForTheLibrarysOwnReconnect() {
        val h = Harness()
        h.client.connect()
        assertEquals("old-jwt", h.client.handshakeToken)
        h.fake.fire(Socket.EVENT_DISCONNECT, "transport close")
        assertEquals("fresh-jwt", h.client.handshakeToken)
        assertEquals("the library reconnects a transport drop itself", 1, h.fake.connectCount)
    }

    @Test
    fun aServerKickIsRetriedWithAFreshToken() {
        // Expired JWT: the server accepts, then disconnect(true)s. The library never
        // retries that on its own — this is exactly how Chotu went deaf mid-shift.
        val h = Harness()
        h.client.connect()
        h.fake.fire(Socket.EVENT_DISCONNECT, "io server disconnect")
        assertEquals("fresh-jwt", h.client.handshakeToken)
        assertEquals(2, h.fake.connectCount)
    }

    @Test
    fun aRefusedHandshakeIsRetriedToo() {
        val h = Harness()
        h.client.connect()
        h.fake.fire(Socket.EVENT_CONNECT_ERROR, "unauthorized")
        assertEquals(2, h.fake.connectCount)
    }

    @Test
    fun retriesBackOffAndResetOnceConnected() {
        val h = Harness()
        h.client.connect()
        repeat(3) { h.fake.fire(Socket.EVENT_DISCONNECT, "io server disconnect") }
        assertEquals(listOf(2_000L, 4_000L, 8_000L), h.delays)
        h.fake.fire(Socket.EVENT_CONNECT)
        h.fake.fire(Socket.EVENT_DISCONNECT, "io server disconnect")
        assertEquals(2_000L, h.delays.last())
    }

    @Test
    fun noTokenAvailableKeepsTheOldOneRatherThanBlankingIt() {
        val h = Harness()
        h.nextToken = null
        h.client.connect()
        h.fake.fire(Socket.EVENT_DISCONNECT, "transport close")
        assertEquals("old-jwt", h.client.handshakeToken)
    }

    @Test
    fun nothingRetriesAfterWeDisconnectOnPurpose() {
        val h = Harness()
        h.client.connect()
        h.client.disconnect()
        h.fake.fire(Socket.EVENT_DISCONNECT, "io client disconnect")
        h.fake.fire(Socket.EVENT_CONNECT_ERROR, "x")
        assertEquals(1, h.fake.connectCount)
        assertEquals(0, h.tokenCalls)
    }

    @Test
    fun thePersonsOutputChoiceReachesTheService() {
        var got: String? = null
        val fake = FakeSocket()
        SocketIoClient(
            serverUrl = "http://example.test", token = "jwt", deviceId = "dev1",
            socketFactory = { _, _ -> fake }, onPrefs = { got = it },
        ).connect()
        fake.fire("voice:prefs", JSONObject("""{"output":"speaker"}"""))
        assertEquals("speaker", got)
    }
}
