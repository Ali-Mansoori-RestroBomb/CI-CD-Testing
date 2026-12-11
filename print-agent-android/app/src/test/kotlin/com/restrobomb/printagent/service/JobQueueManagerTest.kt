package com.restrobomb.printagent.service

import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.PrinterKind
import com.restrobomb.printagent.printer.BtPrinterClient
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class JobQueueManagerTest {

    private fun makeJob(
        jobId: String = "j1",
        payload: String = java.util.Base64.getEncoder().encodeToString("hello".toByteArray()),
    ) = SocketIoClient.PrintJob(
        jobId = jobId,
        printerKey = "bill",
        payloadBase64 = payload,
        label = "Bill",
        type = "receipt",
    )

    private val config = PrinterConfig("AA:BB:CC:DD:EE:FF", "POS-58", PrinterKind.SPP)

    // ---- Test 1: successful print calls printer and acks ok --------------------------

    @Test
    fun `enqueue and print calls printer and acks success`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        val acks = mutableListOf<Triple<String, Boolean, String?>>()
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { id, ok, err -> acks += Triple(id, ok, err) }

        mgr.setPrinter(config)
        mgr.start()

        val payload = java.util.Base64.getEncoder().encodeToString("hello".toByteArray())
        mgr.enqueue(makeJob("j1", payload))
        advanceUntilIdle()

        coVerify(exactly = 1) { printer.print(any(), eq("hello".toByteArray())) }
        assertEquals(1, acks.size)
        assertEquals("j1", acks[0].first)
        assertTrue(acks[0].second)
        assertNull(acks[0].third)
    }

    // ---- Test 2: no printer configured → ack false with no_printer_configured --------

    @Test
    fun `missing printer config acks false with no_printer_configured`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        val acks = mutableListOf<Triple<String, Boolean, String?>>()
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { id, ok, err -> acks += Triple(id, ok, err) }

        // Intentionally do NOT call mgr.setPrinter(...)
        mgr.start()
        mgr.enqueue(makeJob("j2"))
        advanceUntilIdle()

        coVerify(exactly = 0) { printer.print(any(), any()) }
        assertEquals(1, acks.size)
        assertFalse(acks[0].second)
        assertEquals("no_printer_configured", acks[0].third)
    }

    // ---- Test 3: invalid base64 → ack false with bad_payload ------------------------

    @Test
    fun `bad base64 payload acks false with bad_payload`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        val acks = mutableListOf<Triple<String, Boolean, String?>>()
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { id, ok, err -> acks += Triple(id, ok, err) }

        mgr.setPrinter(config)
        mgr.start()
        mgr.enqueue(makeJob("j3", "!!!not-valid-base64!!!"))
        advanceUntilIdle()

        coVerify(exactly = 0) { printer.print(any(), any()) }
        assertEquals(1, acks.size)
        assertFalse(acks[0].second)
        assertEquals("bad_payload", acks[0].third)
    }

    // ---- Test 4: printer.print throws → ack false with error message ----------------

    @Test
    fun `printer throw acks false with error message`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        io.mockk.coEvery { printer.print(any(), any()) } throws java.io.IOException("connection lost")

        val acks = mutableListOf<Triple<String, Boolean, String?>>()
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { id, ok, err -> acks += Triple(id, ok, err) }

        mgr.setPrinter(config)
        mgr.start()
        mgr.enqueue(makeJob("j4"))
        advanceUntilIdle()

        assertEquals(1, acks.size)
        assertFalse(acks[0].second)
        assertEquals("connection lost", acks[0].third)
    }

    // ---- Test 5: recent list is capped at 20 entries --------------------------------

    @Test
    fun `recent list is capped at 20 entries`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { _, _, _ -> }

        mgr.setPrinter(config)
        mgr.start()

        val payload = java.util.Base64.getEncoder().encodeToString("x".toByteArray())
        repeat(25) { i -> mgr.enqueue(makeJob("j$i", payload)) }
        advanceUntilIdle()

        assertEquals(20, mgr.recent.value.size)
        // The most-recent job should be at index 0 (prepended)
        assertEquals("j24", mgr.recent.value[0].jobId)
    }

    // ---- Test 6: FIFO order is preserved across multiple jobs -----------------------

    @Test
    fun `jobs are processed in FIFO order`() = runTest {
        val printer = mockk<BtPrinterClient>(relaxed = true)
        val processedOrder = mutableListOf<String>()
        val scope = TestScope(testScheduler)
        val mgr = JobQueueManager(scope, printer) { id, _, _ -> processedOrder += id }

        mgr.setPrinter(config)
        mgr.start()

        val payload = java.util.Base64.getEncoder().encodeToString("data".toByteArray())
        mgr.enqueue(makeJob("first", payload))
        mgr.enqueue(makeJob("second", payload))
        mgr.enqueue(makeJob("third", payload))
        advanceUntilIdle()

        assertEquals(listOf("first", "second", "third"), processedOrder)
    }
}
