package com.restrobomb.printagent.printer

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.os.Build
import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.PrinterKind
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// SPP UUID for Classic Bluetooth serial profile
private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

// Max bytes per BLE characteristic write
private const val BLE_CHUNK_SIZE = 180

/**
 * How long a Bluetooth socket is held open after a print.
 *
 * A BT SPP printer accepts ONE connection at a time. Outlets commonly share the
 * counter printer between this agent and the Swiggy/Zomato partner apps on the same
 * tablet — so holding the socket for five minutes after every print locked those apps
 * out for most of service, and their prints locked us out in turn ("Broken pipe",
 * "read failed, socket might closed or timeout").
 *
 * A few seconds is enough to let a KOT and the bill that follows it share one
 * connection, while handing the printer back straight after. The cost is a ~1-2s
 * reconnect on the next print, which is the right trade for a printer we do not own.
 */
private const val KEEP_ALIVE_MS = 3L * 1000L

// ESC/POS initialisation sequence sent during probe
private val ESCPOS_INIT = byteArrayOf(0x1B, 0x40)

// ---- Connection abstractions -------------------------------------------------------

interface SppConnection {
    suspend fun write(bytes: ByteArray)
    fun close()
}

interface BleConnection {
    suspend fun write(bytes: ByteArray)
    fun close()
}

interface ConnectionFactory {
    suspend fun openSpp(mac: String): SppConnection
    suspend fun openBle(context: Context, mac: String): BleConnection
}

// ---- Production factory ------------------------------------------------------------

/** Wraps the real [android.bluetooth.BluetoothSocket] as [SppConnection]. */
private class RealSppConnection(
    private val socket: android.bluetooth.BluetoothSocket,
) : SppConnection {
    private val stream = socket.outputStream

    // Fix 2: OutputStream.write is blocking I/O — shift to Dispatchers.IO to avoid ANR
    // when the JobQueueManager worker runs on lifecycleScope (Dispatchers.Main).
    override suspend fun write(bytes: ByteArray) = withContext(Dispatchers.IO) {
        try {
            stream.write(bytes)
            stream.flush()
        } catch (e: IOException) {
            close()
            throw e
        }
    }

    override fun close() {
        try { socket.close() } catch (_: Exception) {}
    }
}

/**
 * Wraps a [BluetoothGatt] as [BleConnection], chunking writes to [BLE_CHUNK_SIZE].
 *
 * Fix 4: [write] now awaits [onCharacteristicWrite] via [CompletableDeferred] per chunk.
 * Previously the continuation resumed immediately after [BluetoothGatt.writeCharacteristic]
 * returned, which only means the operation was *enqueued*. The actual write completes
 * asynchronously via the GATT callback; resuming early caused the next chunk to be queued
 * while the first was still in-flight, corrupting any receipt larger than ~180 bytes.
 */
private class RealBleConnection(
    private val gatt: BluetoothGatt,
    private val characteristic: BluetoothGattCharacteristic,
) : BleConnection {

    // Set by the openBle callback's onCharacteristicWrite before each chunk is enqueued.
    // Volatile to ensure the callback thread sees updates from the coroutine thread.
    @Volatile
    var pendingWrite: CompletableDeferred<Int>? = null

    /** Called by the GATT callback in [openBle] when a write completes. */
    fun signalWriteComplete(status: Int) {
        pendingWrite?.complete(status)
    }

    override suspend fun write(bytes: ByteArray) = withContext(Dispatchers.IO) {
        var offset = 0
        while (offset < bytes.size) {
            val end = minOf(offset + BLE_CHUNK_SIZE, bytes.size)
            val chunk = bytes.copyOfRange(offset, end)

            val deferred = CompletableDeferred<Int>()
            pendingWrite = deferred

            val writeType =
                if (characteristic.properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0)
                    BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                else
                    BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE

            val started = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gatt.writeCharacteristic(characteristic, chunk, writeType) == BluetoothGatt.GATT_SUCCESS
            } else {
                @Suppress("DEPRECATION")
                characteristic.value = chunk
                @Suppress("DEPRECATION")
                gatt.writeCharacteristic(characteristic)
            }
            if (!started) throw IOException("Failed to enqueue BLE write")

            val status = withTimeoutOrNull(5_000) { deferred.await() }
                ?: throw IOException("BLE write timeout after 5s")
            if (status != BluetoothGatt.GATT_SUCCESS) throw IOException("BLE write failed, status=$status")

            pendingWrite = null
            offset = end
        }
    }

    override fun close() {
        try { gatt.disconnect() } catch (_: Exception) {}
        try { gatt.close() } catch (_: Exception) {}
    }
}

/** Production [ConnectionFactory] that opens real Bluetooth connections. */
class RealConnectionFactory(
    private val bluetoothAdapter: BluetoothAdapter,
) : ConnectionFactory {

    // Fix 2: socket.connect() is blocking (can take 5–30s on first-connect cold adapters).
    // Wrapping in withContext(Dispatchers.IO) prevents ANR when the caller runs on Main.
    override suspend fun openSpp(mac: String): SppConnection = withContext(Dispatchers.IO) {
        val device = bluetoothAdapter.getRemoteDevice(mac)
        val socket = device.createRfcommSocketToServiceRecord(SPP_UUID)
        bluetoothAdapter.cancelDiscovery()
        try {
            socket.connect()
            RealSppConnection(socket)
        } catch (e: IOException) {
            try { socket.close() } catch (_: Exception) {}
            throw e
        }
    }

    // Fix 4: keep a reference to the RealBleConnection so onCharacteristicWrite can
    // signal completion of each chunk via signalWriteComplete(status).
    override suspend fun openBle(context: Context, mac: String): BleConnection {
        val device = bluetoothAdapter.getRemoteDevice(mac)
        var bleConnection: RealBleConnection? = null  // set after onServicesDiscovered
        return suspendCancellableCoroutine { cont ->
            var gatt: BluetoothGatt? = null
            val callback = object : BluetoothGattCallback() {
                override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                    if (newState == BluetoothProfile.STATE_CONNECTED) {
                        g.discoverServices()
                    } else if (newState == BluetoothProfile.STATE_DISCONNECTED &&
                        cont.isActive) {
                        cont.resumeWithException(IOException("BLE disconnected, status=$status"))
                    }
                }

                override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                    if (status != BluetoothGatt.GATT_SUCCESS) {
                        try { g.disconnect(); g.close() } catch (_: Exception) {}
                        if (cont.isActive) cont.resumeWithException(
                            IOException("GATT service discovery failed, status=$status")
                        )
                        return
                    }
                    val writable = g.services
                        .flatMap { it.characteristics }
                        .firstOrNull { char ->
                            (char.properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0) ||
                                (char.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0)
                        }
                    if (writable == null) {
                        try { g.disconnect(); g.close() } catch (_: Exception) {}
                        if (cont.isActive) cont.resumeWithException(
                            IOException("No writable BLE characteristic found")
                        )
                        return
                    }
                    val newCon = RealBleConnection(g, writable)
                    bleConnection = newCon
                    if (cont.isActive) cont.resume(newCon)
                }

                override fun onCharacteristicWrite(
                    g: BluetoothGatt,
                    ch: BluetoothGattCharacteristic,
                    status: Int,
                ) {
                    // Route the async write-complete notification to the waiting chunk loop.
                    bleConnection?.signalWriteComplete(status)
                }
            }

            @Suppress("DEPRECATION")
            gatt = device.connectGatt(context, false, callback)

            cont.invokeOnCancellation {
                try { gatt?.disconnect(); gatt?.close() } catch (_: Exception) {}
            }
        }
    }
}

// ---- Cache entry -------------------------------------------------------------------

private data class CachedConnection(
    val connection: Any, // SppConnection or BleConnection
    val kind: PrinterKind,
    var lastUsedAt: Long,
) {
    /** Write through whichever transport this connection is. */
    suspend fun writeTo(bytes: ByteArray) = when (kind) {
        PrinterKind.SPP -> (connection as SppConnection).write(bytes)
        PrinterKind.BLE -> (connection as BleConnection).write(bytes)
    }
}

// ---- Clock abstraction (for testability) -------------------------------------------

interface Clock {
    fun now(): Long
}

object SystemClock : Clock {
    override fun now(): Long = System.currentTimeMillis()
}

// ---- BtPrinterClient ---------------------------------------------------------------

/**
 * Manages Bluetooth printer connections with a 5-minute keep-alive cache.
 *
 * Mirrors the Windows EXE bluetooth.js driver patterns:
 * - Cached connection reused if last print was within [KEEP_ALIVE_MS].
 * - Idle-eviction: on next print attempt, if > 5 min elapsed since last use,
 *   the cached connection is closed and a fresh one opened.
 * - Write failure → cache entry dropped; next call reconnects fresh.
 *
 * @param context Application context (not Activity, to avoid leaks).
 * @param bluetoothAdapter Bluetooth adapter; defaults to system adapter.
 * @param factory [ConnectionFactory] for opening connections; injectable for tests.
 * @param clock [Clock] for time; injectable for tests.
 */
class BtPrinterClient private constructor(
    private val context: Context,
    private val factory: ConnectionFactory,
    private val clock: Clock,
) {
    /**
     * Primary constructor: derives factory from [bluetoothAdapter].
     * Throws if no adapter is available and no factory override is provided.
     */
    constructor(
        context: Context,
        bluetoothAdapter: BluetoothAdapter? =
            (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter,
        factory: ConnectionFactory? = bluetoothAdapter?.let { RealConnectionFactory(it) },
        clock: Clock = SystemClock,
    ) : this(
        context = context,
        factory = factory ?: throw IllegalStateException("Bluetooth not available"),
        clock = clock,
    )

    private val _connectionCache = mutableMapOf<String, CachedConnection>()

    // ---- Probe methods -------------------------------------------------------------

    /**
     * Attempts an SPP (Classic Bluetooth) connection to [mac] and immediately closes.
     *
     * Originally this also sent an ESC/POS init byte to verify the device speaks ESC/POS,
     * but several real-world thermal printers (incl. FT_Vox-class units) reject a
     * single-byte write on a fresh socket and dropped the connection — failing the probe
     * even though the printer was fully functional. Opening the SPP RFCOMM channel is
     * itself a sufficient signal that this device supports Classic SPP.
     */
    suspend fun probeSpp(mac: String): Boolean = try {
        factory.openSpp(mac).close()
        true
    } catch (_: Exception) {
        false
    }

    /**
     * Attempts a BLE GATT connection to [mac] and checks for a writable characteristic.
     * Returns true if a writable characteristic is found.
     */
    suspend fun probeBle(mac: String): Boolean = try {
        val conn = factory.openBle(context, mac)
        conn.close()
        true
    } catch (_: Exception) {
        false
    }

    // ---- Print method --------------------------------------------------------------

    /**
     * Prints [bytes] to the printer described by [config].
     *
     * Reuses a cached connection if one exists and was last used within [KEEP_ALIVE_MS].
     * Drops the cache entry on write failure so the next call reconnects.
     */
    suspend fun print(config: PrinterConfig, bytes: ByteArray) {
        val mac = config.mac
        val now = clock.now()

        // Evict stale cache entry
        val cached = _connectionCache[mac]
        if (cached != null && (now - cached.lastUsedAt) > KEEP_ALIVE_MS) {
            closeAndEvict(mac)
        }

        // Get or open connection
        val entry = _connectionCache[mac] ?: openConnection(config).also { _connectionCache[mac] = it }

        // Write, updating last-used on success.
        //
        // A cached socket can die silently between prints — the printer sleeps, drops
        // out of range, or is power-cycled — and the failure only surfaces on the next
        // write ("Broken pipe"). Evicting and leaving the NEXT job to reconnect loses
        // the current one: a live KOT was failed this way while the printer was fine
        // seconds later. So reconnect and try once more before giving up. A genuinely
        // unreachable printer still fails, now with the connect error rather than a
        // stale-socket one.
        try {
            entry.writeTo(bytes)
            entry.lastUsedAt = clock.now()
        } catch (first: Exception) {
            closeAndEvict(mac)
            val retry = try {
                openConnection(config)
            } catch (connectFailed: Exception) {
                throw connectFailed // printer is really not there — report that, not "broken pipe"
            }
            _connectionCache[mac] = retry
            try {
                retry.writeTo(bytes)
                retry.lastUsedAt = clock.now()
            } catch (second: Exception) {
                closeAndEvict(mac)
                throw second
            }
        }
    }

    /** Open a fresh connection of the kind [config] asks for. */
    private suspend fun openConnection(config: PrinterConfig): CachedConnection = when (config.kind) {
        PrinterKind.SPP -> CachedConnection(
            connection = factory.openSpp(config.mac),
            kind = PrinterKind.SPP,
            lastUsedAt = clock.now(),
        )
        PrinterKind.BLE -> CachedConnection(
            connection = factory.openBle(context, config.mac),
            kind = PrinterKind.BLE,
            lastUsedAt = clock.now(),
        )
    }

    // ---- Lifecycle -----------------------------------------------------------------

    /** Closes all cached connections. Call from [PrintAgentService.onDestroy]. */
    fun closeAll() {
        for (mac in _connectionCache.keys.toList()) {
            closeAndEvict(mac)
        }
    }

    // ---- Internal ------------------------------------------------------------------

    private fun closeAndEvict(mac: String) {
        val entry = _connectionCache.remove(mac) ?: return
        try {
            when (entry.kind) {
                PrinterKind.SPP -> (entry.connection as SppConnection).close()
                PrinterKind.BLE -> (entry.connection as BleConnection).close()
            }
        } catch (_: Exception) {}
    }
}
