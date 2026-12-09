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

// ---- FakeHeartbeatScheduler --------------------------------------------------------

/**
 * Records the scheduled heartbeat task and lets tests fire ticks synchronously, so the
 * heartbeat can be verified without real wall-clock time. A single [cancelled] flag
 * reflects the most recently armed handle (sufficient: the client only ever holds one).
 */
private class FakeHeartbeatScheduler : HeartbeatScheduler {
    var periodMs: Long? = null
    var task: (() -> Unit)? = null
    var scheduleCount = 0
    var cancelled = false

    override fun scheduleAtFixedRate(periodMs: Long, task: () -> Unit): HeartbeatHandle {
        this.periodMs = periodMs
        this.task = task
        scheduleCount++
        cancelled = false
        return HeartbeatHandle { cancelled = true }
    }

    /** Fire the scheduled task [times] times, as a real timer would on each interval. */
    fun tick(times: Int = 1) = repeat(times) { task?.invoke() }
}

// ---- Helpers -----------------------------------------------------------------------

/** Creates a [SocketIoClient] backed by [FakeSocket]; no real sockets or timers are opened. */
private fun makeClient(): Triple<SocketIoClient, FakeSocket, FakeHeartbeatScheduler> {
    val fake = FakeSocket()
    val scheduler = FakeHeartbeatScheduler()
    val client = SocketIoClient(socketFactory = { _, _ -> fake }, heartbeatScheduler = scheduler)
    return Triple(client, fake, scheduler)
}

private fun startClient(
    agentId: String = "agent-1",
    version: String = "1.0.0",
): Triple<SocketIoClient, FakeSocket, FakeHeartbeatScheduler> {
    val (client, fake, scheduler) = makeClient()
    client.start("https://api.example.com", "tok-abc", agentId, version)
    return Triple(client, fake, scheduler)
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
        assertEquals("agent:hello emitted once on connect (before any heartbeat tick)", 1, hellos.size)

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

    // 12. Heartbeat: re-sends agent:hello once per scheduled tick (keeps lastSeenAt fresh).
    @Test
    fun `heartbeat re-sends agent hello on each tick`() {
        val (_, fake, scheduler) = startClient(agentId = "agent-9", version = "1.0.1")

        fake.fire(Socket.EVENT_CONNECT)

        // One hello from connect; heartbeat armed at the 30s interval.
        assertEquals(1, fake.emitted.count { it.first == "agent:hello" })
        assertEquals(30_000L, scheduler.periodMs)

        scheduler.tick(3)

        assertEquals(
            "1 connect hello + 3 heartbeat hellos",
            4,
            fake.emitted.count { it.first == "agent:hello" },
        )
    }

    // 13. Heartbeat is cancelled when the socket disconnects.
    @Test
    fun `heartbeat cancelled on disconnect`() {
        val (_, fake, scheduler) = startClient()
        fake.fire(Socket.EVENT_CONNECT)
        assertTrue("heartbeat armed on connect", scheduler.scheduleCount == 1 && !scheduler.cancelled)

        fake.fire(Socket.EVENT_DISCONNECT)
        assertTrue("heartbeat cancelled on disconnect", scheduler.cancelled)
    }

    // 14. Heartbeat is cancelled on stop().
    @Test
    fun `heartbeat cancelled on stop`() {
        val (client, fake, scheduler) = startClient()
        fake.fire(Socket.EVENT_CONNECT)

        client.stop()

        assertTrue("heartbeat cancelled on stop", scheduler.cancelled)
    }

    // 15. Reconnect re-arms the heartbeat without stacking (cancels the previous first).
    @Test
    fun `reconnect re-arms heartbeat without stacking`() {
        val (_, fake, scheduler) = startClient()
        fake.fire(Socket.EVENT_CONNECT)
        fake.fire(Socket.EVENT_CONNECT) // socket.io fires connect again after a reconnect

        assertEquals("startHeartbeat runs once per connect", 2, scheduler.scheduleCount)
        // After the latest arm, exactly one tick still yields exactly one hello (no duplicate timers).
        val before = fake.emitted.count { it.first == "agent:hello" }
        scheduler.tick(1)
        assertEquals("single timer fires once per tick", before + 1, fake.emitted.count { it.first == "agent:hello" })
    }
}
