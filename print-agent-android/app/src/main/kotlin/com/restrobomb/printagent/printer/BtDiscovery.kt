package com.restrobomb.printagent.printer

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.restrobomb.printagent.data.PrinterKind
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

data class DiscoveredDevice(
    val mac: String,
    val name: String,
    val rssi: Int?,
    val kind: PrinterKind,
)

private const val SCAN_DURATION_MS = 12_000L

class BtDiscovery(
    private val context: Context,
    private val bluetoothAdapter: BluetoothAdapter? = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter,
) {

    /**
     * Returns a Flow that emits [DiscoveredDevice] entries as they are found.
     * Runs Classic SPP discovery (BroadcastReceiver) and BLE LE scan simultaneously.
     * Automatically stops and closes after [SCAN_DURATION_MS] milliseconds.
     *
     * The caller is responsible for checking that the relevant Bluetooth permissions
     * have been granted before collecting this flow. This function will not crash
     * if permissions are missing — it will simply not find devices — but it is the
     * Fragment's job to gate on permissions first.
     */
    fun scan(): Flow<DiscoveredDevice> = callbackFlow {
        val adapter = bluetoothAdapter ?: run {
            close()
            return@callbackFlow
        }

        // --- Bonded devices first (already paired in Android Settings = real names) ---
        // These have stable `device.name` because the bond exchanged the name once at pairing.
        // RSSI is null since we haven't actively scanned them yet — UI sorts them at the top.
        val canReadName = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) ==
            PackageManager.PERMISSION_GRANTED
        if (canReadName) {
            try {
                adapter.bondedDevices?.forEach { bondedDevice ->
                    val mac = bondedDevice.address ?: return@forEach
                    val name = bondedDevice.name?.takeIf { it.isNotBlank() } ?: "Unknown"
                    trySend(DiscoveredDevice(mac = mac, name = name, rssi = null, kind = PrinterKind.SPP))
                }
            } catch (_: SecurityException) {
                // Permission revoked between check and access — ignore.
            }
        }

        // --- Classic SPP via BroadcastReceiver ---
        val classicReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                if (intent.action != BluetoothDevice.ACTION_FOUND) return
                val device: BluetoothDevice =
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(
                            BluetoothDevice.EXTRA_DEVICE,
                            BluetoothDevice::class.java,
                        ) ?: return
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE) ?: return
                    }

                val mac = device.address ?: return
                val rssi = intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
                    .takeIf { it != Short.MIN_VALUE.toInt() }

                val name = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    "Unknown"
                } else {
                    device.name ?: "Unknown"
                }

                trySend(DiscoveredDevice(mac = mac, name = name, rssi = rssi, kind = PrinterKind.SPP))
            }
        }
        context.registerReceiver(classicReceiver, IntentFilter(BluetoothDevice.ACTION_FOUND))

        // --- BLE scan via BluetoothLeScanner ---
        val leScanner = adapter.bluetoothLeScanner
        val bleScanCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val device = result.device ?: return
                val mac = device.address ?: return
                val name = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    result.scanRecord?.deviceName ?: "Unknown"
                } else {
                    device.name ?: result.scanRecord?.deviceName ?: "Unknown"
                }
                trySend(
                    DiscoveredDevice(
                        mac = mac,
                        name = name ?: "Unknown",
                        rssi = result.rssi,
                        kind = PrinterKind.BLE,
                    )
                )
            }
        }

        // Start Classic discovery
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_SCAN)
            == PackageManager.PERMISSION_GRANTED
        ) {
            adapter.startDiscovery()
            leScanner?.startScan(bleScanCallback)
        }

        // Auto-stop after SCAN_DURATION_MS
        val stopTimer = android.os.Handler(android.os.Looper.getMainLooper())
        stopTimer.postDelayed({
            if (!isClosedForSend) close()
        }, SCAN_DURATION_MS)

        awaitClose {
            stopTimer.removeCallbacksAndMessages(null)
            try { context.unregisterReceiver(classicReceiver) } catch (_: IllegalArgumentException) {}
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_SCAN)
                == PackageManager.PERMISSION_GRANTED
            ) {
                try { adapter.cancelDiscovery() } catch (_: Exception) {}
                try { leScanner?.stopScan(bleScanCallback) } catch (_: Exception) {}
            }
        }
    }
}
