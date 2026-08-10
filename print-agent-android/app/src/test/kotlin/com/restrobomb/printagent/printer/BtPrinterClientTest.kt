package com.restrobomb.printagent.printer

import android.content.Context
import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.PrinterKind
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

// ---- Test doubles ------------------------------------------------------------------

/**
 * Tracks how many times openSpp/openBle were called.
 * [throwOnWriteIndices] is a set of *global* write-call indices (across all connections)
 * that should throw IOException. Index 0 = first write ever called on this factory.
 */
private class FakeConnectionFactory(
    private val throwOnWriteIndices: Set<Int> = emptySet(),
    /** When true, opening a connection fails — models a printer that is off/out of range. */
    var failToOpen: Boolean = false,
) : ConnectionFactory {

    var openSppCallCount = 0
    var openBleCallCount = 0

    // Global write counter shared across all connections from this factory
    private var globalWriteIndex = 0

    private inner class FakeSppConnection : SppConnection {
        override suspend fun write(bytes: ByteArray) {
            val idx = globalWriteIndex++
            if (idx in throwOnWriteIndices) {
                throw java.io.IOException("Simulated write failure at global index $idx")
            }
        }

        override fun close() {}
    }

    private inner class FakeBleConnection : BleConnection {
        override suspend fun write(bytes: ByteArray) {
            val idx = globalWriteIndex++
            if (idx in throwOnWriteIndices) {
                throw java.io.IOException("Simulated BLE write failure at global index $idx")
            }
        }

        override fun close() {}
    }

    override suspend fun openSpp(mac: String): SppConnection {
        openSppCallCount++
        if (failToOpen) throw java.io.IOException("read failed, socket might closed or timeout, read ret: -1")
        return FakeSppConnection()
    }

    override suspend fun openBle(context: Context, mac: String): BleConnection {
        openBleCallCount++
        return FakeBleConnection()
    }
}

/** Controllable clock that starts at 0 and can be advanced arbitrarily. */
private class MutableClock : Clock {
    private var currentTimeMs = 0L
    override fun now(): Long = currentTimeMs
    fun advance(duration: kotlin.time.Duration) {
        currentTimeMs += duration.inWholeMilliseconds
    }
}

// ---- Tests -------------------------------------------------------------------------

class BtPrinterClientTest {

    private val cfg = PrinterConfig(mac = "AA:BB:CC:DD:EE:FF", name = "POS-58", kind = PrinterKind.SPP)
    private val bytes = "hello".toByteArray()

    @Test
    fun `a print moments later reuses the same connection`() = runTest {
        val factory = FakeConnectionFactory()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
        )

        client.print(cfg, bytes)
        client.print(cfg, bytes)

        assertEquals(
            "Expected only one openSpp call (connection should be reused)",
            1,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `print after the keep-alive window reconnects`() = runTest {
        val factory = FakeConnectionFactory()
        val clock = MutableClock()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
            clock = clock,
        )

        client.print(cfg, bytes)
        // Advance past the keep-alive window
        clock.advance(6.minutes)
        client.print(cfg, bytes)

        assertEquals(
            "Expected two openSpp calls after idle eviction",
            2,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `write failure drops cached connection so next print reconnects`() = runTest {
        // Write index 0 throws; subsequent writes succeed
        val factory = FakeConnectionFactory(throwOnWriteIndices = setOf(0))
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
        )

        runCatching { client.print(cfg, bytes) } // first print — write fails → cache evicted
        client.print(cfg, bytes)                  // second print — should open a fresh connection

        assertEquals(
            "Expected two openSpp calls (first dropped due to write failure)",
            2,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `closeAll closes all cached connections`() = runTest {
        val factory = FakeConnectionFactory()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
        )

        val cfg2 = PrinterConfig(mac = "11:22:33:44:55:66", name = "POS-80", kind = PrinterKind.SPP)

        client.print(cfg, bytes)
        client.print(cfg2, bytes)
        // Both connections cached; closeAll should clear them
        client.closeAll()

        // After closeAll, next print should open fresh connections
        client.print(cfg, bytes)
        client.print(cfg2, bytes)

        assertEquals(
            "Expected 4 openSpp calls total (2 before closeAll, 2 after)",
            4,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `BLE connection reuses cache within 5 minutes`() = runTest {
        val factory = FakeConnectionFactory()
        val cfgBle = PrinterConfig(mac = "AA:BB:CC:DD:EE:FF", name = "BLE-printer", kind = PrinterKind.BLE)
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
        )

        client.print(cfgBle, bytes)
        client.print(cfgBle, bytes)

        assertEquals(
            "Expected only one openBle call (BLE connection should be reused)",
            1,
            factory.openBleCallCount,
        )
    }
}


// ---- Stale-socket recovery ---------------------------------------------------------

/**
 * A cached RFCOMM socket dies silently when the printer sleeps or is power-cycled; the
 * failure only surfaces on the next write as "Broken pipe". The job used to be failed
 * outright, leaving the NEXT print to reconnect — so a live KOT was lost while the
 * printer was perfectly fine seconds later. It must reconnect and try again itself.
 */
class BtPrinterClientRetryTest {

    private val config = PrinterConfig(mac = "AA:BB:CC:DD:EE:FF", name = "POS-58", kind = PrinterKind.SPP)

    @Test
    fun `a dead cached socket reconnects and still prints`() = runTest {
        // write #0 succeeds (caches the socket), write #1 fails as the socket has died,
        // the retry's write (#2) succeeds.
        val factory = FakeConnectionFactory(throwOnWriteIndices = setOf(1))
        val clock = MutableClock()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
            clock = clock,
        )

        client.print(config, byteArrayOf(1))
        client.print(config, byteArrayOf(2)) // must NOT throw

        assertEquals(
            "Expected a second openSpp — the dead socket should be replaced",
            2,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `an unreachable printer still fails, reporting the connect error`() = runTest {
        val factory = FakeConnectionFactory(throwOnWriteIndices = setOf(1))
        val clock = MutableClock()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
            clock = clock,
        )

        client.print(config, byteArrayOf(1)) // caches a socket
        factory.failToOpen = true            // printer goes away

        val error = try {
            client.print(config, byteArrayOf(2))
            null
        } catch (e: Exception) {
            e
        }
        assertNotNull("An unreachable printer must still fail the job", error)
        assertTrue(
            "Should report why the reconnect failed, not the stale-socket error",
            error!!.message!!.contains("socket might closed or timeout"),
        )
    }
}


// ---- Sharing the printer with other apps -------------------------------------------

/**
 * The counter printer is usually shared with the Swiggy/Zomato partner apps on the
 * same tablet, and a BT SPP printer takes one connection at a time. The agent must
 * hand it back quickly instead of squatting on it.
 */
class BtPrinterClientSharingTest {

    private val cfg = PrinterConfig(mac = "AA:BB:CC:DD:EE:FF", name = "POS-58", kind = PrinterKind.SPP)

    @Test
    fun `the socket is released within seconds, not minutes`() = runTest {
        val factory = FakeConnectionFactory()
        val clock = MutableClock()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
            clock = clock,
        )

        client.print(cfg, "kot".toByteArray())
        clock.advance(10.seconds)          // another app could have wanted it by now
        client.print(cfg, "bill".toByteArray())

        assertEquals(
            "A print 10s later must reconnect — the printer should not be held that long",
            2,
            factory.openSppCallCount,
        )
    }

    @Test
    fun `a bill following its KOT still shares one connection`() = runTest {
        val factory = FakeConnectionFactory()
        val clock = MutableClock()
        val client = BtPrinterClient(
            context = mockk(relaxed = true),
            bluetoothAdapter = null,
            factory = factory,
            clock = clock,
        )

        client.print(cfg, "kot".toByteArray())
        clock.advance(1.seconds)
        client.print(cfg, "bill".toByteArray())

        assertEquals("Back-to-back prints should not pay for two connections", 1, factory.openSppCallCount)
    }
}
