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
        val accumulated = mutableListOf<DiscoveredDevice>()
        viewModelScope.launch {
            discovery.scan().collect { device ->
                // De-dupe by MAC — show both SPP and BLE entries for same MAC if both discovered
                accumulated.add(device)
                _state.value = State.Devices(accumulated.toList())
            }
            // Flow completed (12s elapsed or closed)
            if (_state.value is State.Scanning || _state.value is State.Devices) {
                if (accumulated.isEmpty()) {
                    _state.value = State.Devices(emptyList())
                }
            }
        }
    }

    fun pair(device: DiscoveredDevice) {
        viewModelScope.launch {
            _state.value = State.Pairing(device.mac)

            // Try SPP first
            if (client.probeSpp(device.mac)) {
                prefs.savePrinter(device.mac, device.name, PrinterKind.SPP)
                _state.value = State.Done
                return@launch
            }

            // Fall back to BLE
            if (client.probeBle(device.mac)) {
                prefs.savePrinter(device.mac, device.name, PrinterKind.BLE)
                _state.value = State.Done
                return@launch
            }

            _state.value = State.Error("Could not connect to ${device.name}.")
        }
    }
}
