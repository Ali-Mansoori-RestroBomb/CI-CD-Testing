package com.restrobomb.printagent.service

import io.socket.client.Socket
import io.socket.emitter.Emitter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// ---- FakeSocket test double --------------------------------------------------------

/**
 * Subclasses [Socket] (which is non-final and non-abstract) with a null Manager so it
 * never touches real network code.  All relevant methods are overridden to record calls
 * and store listeners for manual fire-ing.
 */
private class FakeSocket : Socket(null, "/", null) {

    /** Listeners registered via [on], keyed by event name. */
    val listeners = mutableMapOf<String, MutableList<Emitter.Listener>>()

    /** Every `emit(event, *args)` call recorded as (event, args). */
    val emitted = mutableListOf<Pair<String, Array<out Any?>>>()

    var connectCalled = false
    var disconnectCalled = false
    var offAllCalled = false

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
        return this
    }

    override fun disconnect(): Socket {
        disconnectCalled = true
        return this
    }

    override fun off(): Emitter {
        offAllCalled = true
        listeners.clear()
        return this
    }

    /** Invoke all listeners registered for [event]. */
    fun fire(event: String, vararg args: Any?) {
        listeners[event]?.forEach { it.call(*args) }
    }
}

// ---- Helpers -----------------------------------------------------------------------

/** Creates a [SocketIoClient] backed by [FakeSocket]; no real sockets are opened. */
private fun makeClient(): Pair<SocketIoClient, FakeSocket> {
    val fake = FakeSocket()
    val client = SocketIoClient(socketFactory = { _, _ -> fake })
    return client to fake
}

private fun startClient(agentId: String = "agent-1", version: String = "1.0.0"): Pair<SocketIoClient, FakeSocket> {
    val (client, fake) = makeClient()
    client.start("https://api.example.com", "tok-abc", agentId, version)
    return client to fake
}

// ---- Tests -------------------------------------------------------------------------

class SocketIoClientTest {

    // 1. PrintJob data class: all five fields are stored and returned correctly.
    @Test
    fun `PrintJob stores all five fields`() {
        val job = SocketIoClient.PrintJob(
            jobId = "j-001",
            printerKey = "kot",
            payloadBase64 = "AAEC",
            label = "Table 4",
            type = "kot",
        )
        assertEquals("j-001", job.jobId)
        assertEquals("kot", job.printerKey)
        assertEquals("AAEC", job.payloadBase64)
        assertEquals("Table 4", job.label)
        assertEquals("kot", job.type)
    }

    // 2. After start(), connect() is called on the underlying socket.
    @Test
    fun `start calls connect on the socket`() {
        val (_, fake) = startClient()
        assertTrue("connect() should have been called after start()", fake.connectCalled)
    }

    // 3. State is Connecting immediately after start() (before any server event).
    @Test
    fun `conn is Connecting right after start`() {
        val (client, _) = startClient()
        assertEquals(SocketIoClient.ConnState.Connecting, client.conn.value)
    }

    // 4. EVENT_CONNECT → Connected + agent:hello emitted with correct fields.
    @Test
    fun `connect event transitions to Connected and emits agent hello`() {
        val (client, fake) = startClient(agentId = "agent-42", version = "1.2.3")

        fake.fire(Socket.EVENT_CONNECT)

        assertEquals(SocketIoClient.ConnState.Connected, client.conn.value)

        val hellos = fake.emitted.filter { it.first == "agent:hello" }
        assertEquals("agent:hello emitted exactly once", 1, hellos.size)

        val payload = hellos[0].second.firstOrNull() as? JSONObject
            ?: error("Expected JSONObject for agent:hello")
        assertEquals("agent-42", payload.optString("agentId"))
        assertEquals("1.2.3", payload.optString("version"))
        assertTrue("printerKeys present", payload.has("printerKeys"))
    }

    // 5. EVENT_DISCONNECT → Disconnected.
    @Test
    fun `disconnect event transitions to Disconnected`() {
        val (client, fake) = startClient()
        fake.fire(Socket.EVENT_CONNECT)
        assertEquals(SocketIoClient.ConnState.Connected, client.conn.value)

        fake.fire(Socket.EVENT_DISCONNECT)
        assertEquals(SocketIoClient.ConnState.Disconnected, client.conn.value)
    }

    // 6. EVENT_CONNECT_ERROR → Failed with the error message as reason.
    @Test
    fun `connect error transitions to Failed with reason`() {
        val (client, fake) = startClient()

        fake.fire(Socket.EVENT_CONNECT_ERROR, Exception("timeout"))

        val state = client.conn.value
        assertTrue("state should be Failed", state is SocketIoClient.ConnState.Failed)
        assertTrue(
            "reason should contain 'timeout'",
            (state as SocketIoClient.ConnState.Failed).reason.contains("timeout"),
        )
    }

    // 7. stop() disconnects + calls off() + resets state to Disconnected.
    @Test
    fun `stop disconnects socket and resets state`() {
        val (client, fake) = startClient()
        fake.fire(Socket.EVENT_CONNECT)
        assertEquals(SocketIoClient.ConnState.Connected, client.conn.value)

        client.stop()

        assertTrue("disconnect() called on stop", fake.disconnectCalled)
        assertTrue("off() called on stop", fake.offAllCalled)
        assertEquals(SocketIoClient.ConnState.Disconnected, client.conn.value)
    }

    // 8. emitPrintAck success: correct payload, no error field.
    @Test
    fun `emitPrintAck emits correct success payload without error field`() {
        val (client, fake) = startClient(agentId = "agent-1")

        client.emitPrintAck("j-100", ok = true)

        val acks = fake.emitted.filter { it.first == "print:ack" }
        assertEquals(1, acks.size)
        val obj = acks[0].second.firstOrNull() as? JSONObject
            ?: error("Expected JSONObject")
        assertEquals("j-100", obj.optString("jobId"))
        assertEquals("ok", obj.optString("status"))
        assertEquals("agent-1", obj.optString("agentId"))
        assertNull("error key should be absent on success", obj.opt("error"))
    }

    // 9. emitPrintAck failure: status=fail + error field included.
    @Test
    fun `emitPrintAck includes error field on failure`() {
        val (client, fake) = startClient(agentId = "agent-7")

        client.emitPrintAck("j-200", ok = false, error = "printer offline")

        val acks = fake.emitted.filter { it.first == "print:ack" }
        assertEquals(1, acks.size)
        val obj = acks[0].second.firstOrNull() as? JSONObject
            ?: error("Expected JSONObject")
        assertEquals("j-200", obj.optString("jobId"))
        assertEquals("fail", obj.optString("status"))
        assertEquals("printer offline", obj.optString("error"))
    }

    // 10. print:job event is parsed and emitted to the jobs SharedFlow.
    @Test
    fun `print job event parsed and delivered to jobs flow`() = runBlocking {
        val (client, fake) = startClient()

        val received = mutableListOf<SocketIoClient.PrintJob>()
        val collectJob = launch(Dispatchers.Unconfined) {
            client.jobs.collect { received.add(it) }
        }

        val payload = JSONObject().apply {
            put("jobId", "j-999")
            put("printerKey", "kot")
            put("payload", "BASE64==")
            put("label", "Table 7")
            put("type", "kot")
        }
        fake.fire("print:job", payload)

        collectJob.cancel()

        assertEquals(1, received.size)
        val job = received[0]
        assertEquals("j-999", job.jobId)
        assertEquals("kot", job.printerKey)
        assertEquals("BASE64==", job.payloadBase64)
        assertEquals("Table 7", job.label)
        assertEquals("kot", job.type)
    }

    // 11. Blank label and type become null (takeIf { it.isNotBlank() } logic).
    @Test
    fun `blank label and type become null in print job`() = runBlocking {
        val (client, fake) = startClient()

        val received = mutableListOf<SocketIoClient.PrintJob>()
        val collectJob = launch(Dispatchers.Unconfined) {
            client.jobs.collect { received.add(it) }
        }

        val payload = JSONObject().apply {
            put("jobId", "j-blank")
            put("printerKey", "bill")
            put("payload", "XYZ=")
            put("label", "")   // blank
            put("type", "")    // blank
        }
        fake.fire("print:job", payload)

        collectJob.cancel()

        assertEquals(1, received.size)
        assertNull("blank label should be null", received[0].label)
        assertNull("blank type should be null", received[0].type)
    }
}
