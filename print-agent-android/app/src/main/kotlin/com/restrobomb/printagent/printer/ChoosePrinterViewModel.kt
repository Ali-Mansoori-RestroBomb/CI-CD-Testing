package com.restrobomb.printagent.printer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.data.PrinterKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

class ChoosePrinterViewModel(
    private val prefs: PrefsStore,
    private val discovery: BtDiscovery,
    private val client: BtPrinterClient,
) : ViewModel() {

    sealed class State {
        object Idle : State()
        object Scanning : State()
        data class Devices(val list: List<DiscoveredDevice>) : State()
        data class Pairing(val mac: String) : State()
        data class Error(val message: String) : State()
        object Done : State()
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state

    fun startScan() {
        if (_state.value is State.Scanning) return
        _state.value = State.Scanning
        val byMac = mutableMapOf<String, DiscoveredDevice>()
        viewModelScope.launch {
            discovery.scan().collect { device ->
                val existing = byMac[device.mac]
                val merged = if (existing == null) {
                    device
                } else {
                    // Keep the better name (any real name beats "Unknown"), the most recent
                    // RSSI, and the first-seen kind (so a bonded SPP entry isn't overwritten
                    // by a BLE advertisement of the same MAC).
                    DiscoveredDevice(
                        mac = device.mac,
                        name = if (existing.name != "Unknown") existing.name else device.name,
                        rssi = device.rssi ?: existing.rssi,
                        kind = existing.kind,
                    )
                }
                byMac[device.mac] = merged
                _state.value = State.Devices(sortDevices(byMac.values))
            }
            // Flow completed (12s elapsed or closed)
            if (_state.value is State.Scanning) {
                _state.value = State.Devices(sortDevices(byMac.values))
            }
        }
    }

    /**
     * Bonded devices (rssi == null) first — they have real names and the user already
     * paired them once. Then freshly-scanned devices, strongest signal first.
     */
    private fun sortDevices(devices: Collection<DiscoveredDevice>): List<DiscoveredDevice> =
        devices.sortedWith(
            compareBy<DiscoveredDevice> { it.rssi != null }   // null (bonded) → false → first
                .thenByDescending { it.rssi ?: 0 }            // then strongest first
                .thenBy { it.name }                           // tie-break by name
        )

    fun pair(device: DiscoveredDevice) {
        viewModelScope.launch {
            _state.value = State.Pairing(device.mac)

            // Try SPP first (Classic). Capture the error so we can surface it if BLE also fails.
            val sppResult = runCatching { client.probeSpp(device.mac) }
            if (sppResult.getOrNull() == true) {
                prefs.savePrinter(device.mac, device.name, PrinterKind.SPP)
                _state.value = State.Done
                return@launch
            }

            // Fall back to BLE.
            val bleResult = runCatching { client.probeBle(device.mac) }
            if (bleResult.getOrNull() == true) {
                prefs.savePrinter(device.mac, device.name, PrinterKind.BLE)
                _state.value = State.Done
                return@launch
            }

            // Both failed — surface the most informative diagnostic.
            val sppError = sppResult.exceptionOrNull()?.message
            val bleError = bleResult.exceptionOrNull()?.message
            val detail = listOfNotNull(
                sppError?.let { "SPP: $it" },
                bleError?.let { "BLE: $it" },
            ).joinToString(" / ").ifBlank { "neither SPP nor BLE responded" }
            _state.value = State.Error("Could not connect to ${device.name} ($detail). Tip: pair the printer in Android Settings → Bluetooth first, then retry here.")
        }
    }
}
