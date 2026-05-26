package com.restrobomb.printagent.printer

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.PrinterKind
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.IOException
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// SPP UUID for Classic Bluetooth serial profile
private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

// Max bytes per BLE characteristic write
private const val BLE_CHUNK_SIZE = 180

// 5-minute keep-alive window in milliseconds
private const val KEEP_ALIVE_MS = 5L * 60L * 1000L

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

    override suspend fun write(bytes: ByteArray) {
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

/** Wraps a [BluetoothGatt] as [BleConnection], chunking writes to [BLE_CHUNK_SIZE]. */
private class RealBleConnection(
    private val gatt: BluetoothGatt,
    private val characteristic: BluetoothGattCharacteristic,
) : BleConnection {
    override suspend fun write(bytes: ByteArray) {
        var offset = 0
        while (offset < bytes.size) {
            val end = minOf(offset + BLE_CHUNK_SIZE, bytes.size)
            val chunk = bytes.copyOfRange(offset, end)
            suspendCancellableCoroutine<Unit> { cont ->
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    val writeType =
                        if (characteristic.properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0)
                            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                        else
                            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                    val result = gatt.writeCharacteristic(characteristic, chunk, writeType)
                    if (result != BluetoothGatt.GATT_SUCCESS) {
                        cont.resumeWithException(IOException("GATT write returned $result"))
                    } else {
                        cont.resume(Unit)
                    }
                } else {
                    @Suppress("DEPRECATION")
                    characteristic.value = chunk
                    @Suppress("DEPRECATION")
                    if (!gatt.writeCharacteristic(characteristic)) {
                        cont.resumeWithException(IOException("GATT writeCharacteristic returned false"))
                    } else {
                        cont.resume(Unit)
                    }
                }
            }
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

    override suspend fun openSpp(mac: String): SppConnection {
        val device = bluetoothAdapter.getRemoteDevice(mac)
        val socket = device.createRfcommSocketToServiceRecord(SPP_UUID)
        bluetoothAdapter.cancelDiscovery()
        return suspendCancellableCoroutine { cont ->
            try {
                socket.connect()
                cont.resume(RealSppConnection(socket))
            } catch (e: IOException) {
                try { socket.close() } catch (_: Exception) {}
                cont.resumeWithException(e)
            }
        }
    }

    override suspend fun openBle(context: Context, mac: String): BleConnection {
        val device = bluetoothAdapter.getRemoteDevice(mac)
        return suspendCancellableCoroutine { cont ->
            var gatt: BluetoothGatt? = null
            val callback = object : BluetoothGattCallback() {
                override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                    if (newState == BluetoothProfile.STATE_CONNECTED) {
                        g.discoverServices()
                    } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                        if (cont.isActive) {
                            cont.resumeWithException(IOException("BLE disconnected, status=$status"))
                        }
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
                    if (cont.isActive) cont.resume(RealBleConnection(g, writable))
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
)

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
     * Attempts an SPP (Classic Bluetooth) connection to [mac], sends ESC/POS init,
     * then closes. Returns true if successful.
     */
    suspend fun probeSpp(mac: String): Boolean = try {
        val conn = factory.openSpp(mac)
        try {
            conn.write(ESCPOS_INIT)
        } finally {
            conn.close()
        }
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
        val entry = _connectionCache[mac] ?: run {
            val newConn = when (config.kind) {
                PrinterKind.SPP -> CachedConnection(
                    connection = factory.openSpp(mac),
                    kind = PrinterKind.SPP,
                    lastUsedAt = clock.now(),
                )
                PrinterKind.BLE -> CachedConnection(
                    connection = factory.openBle(context, mac),
                    kind = PrinterKind.BLE,
                    lastUsedAt = clock.now(),
                )
            }
            _connectionCache[mac] = newConn
            newConn
        }

        // Write, updating last-used on success, evicting on failure
        try {
            when (entry.kind) {
                PrinterKind.SPP -> (entry.connection as SppConnection).write(bytes)
                PrinterKind.BLE -> (entry.connection as BleConnection).write(bytes)
            }
            entry.lastUsedAt = clock.now()
        } catch (e: Exception) {
            closeAndEvict(mac)
            throw e
        }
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
