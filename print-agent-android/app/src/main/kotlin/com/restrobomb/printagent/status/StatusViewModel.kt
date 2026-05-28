package com.restrobomb.printagent.status

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.restrobomb.printagent.data.RecentPrint
import com.restrobomb.printagent.service.SocketIoClient
import com.restrobomb.printagent.update.UpdateInfo
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** Aggregated UI state surfaced to [StatusFragment]. */
data class StatusUiState(
    val connState: SocketIoClient.ConnState = SocketIoClient.ConnState.Disconnected,
    val printerName: String? = null,
    val recentPrints: List<RecentPrint> = emptyList(),
    val updateInfo: UpdateInfo? = null,
)

/**
 * ViewModel for [StatusFragment].
 *
 * Reads live state from [StatusBus] and exposes a single [fullState] flow.
 * Also owns the [testPrint] and [reconnect] actions.
 *
 * The Bluetooth client is NOT injected — it is read lazily from [StatusBus.btClient]
 * at call time so the test-print path shares the same connection cache as
 * [com.restrobomb.printagent.service.PrintAgentService]'s job queue, preventing
 * double-socket races on single-SPP printers.
 */
class StatusViewModel : ViewModel() {

    // ---- State ---------------------------------------------------------------------

    private val _fullState = MutableStateFlow(
        StatusUiState(
            connState = StatusBus.conn.value,
            printerName = StatusBus.printer.value?.name,
            recentPrints = StatusBus.recent.value.take(10),
            updateInfo = StatusBus.updateAvailable.value,
        )
    )

    /**
     * Full UI state combining conn, printer, and recent-prints from [StatusBus].
     * Each of the three bus flows triggers a copy-update when it emits.
     */
    val fullState: StateFlow<StatusUiState> = _fullState

    init {
        viewModelScope.launch {
            StatusBus.conn.collect { conn ->
                _fullState.value = _fullState.value.copy(connState = conn)
            }
        }
        viewModelScope.launch {
            StatusBus.printer.collect { cfg ->
                _fullState.value = _fullState.value.copy(printerName = cfg?.name)
            }
        }
        viewModelScope.launch {
            StatusBus.recent.collect { list ->
                _fullState.value = _fullState.value.copy(recentPrints = list.take(10))
            }
        }
        viewModelScope.launch {
            StatusBus.updateAvailable.collect { info ->
                _fullState.value = _fullState.value.copy(updateInfo = info)
            }
        }
    }

    // ---- Actions -------------------------------------------------------------------

    /**
     * Requests a socket reconnect by sending a signal through [StatusBus.reconnectRequests].
     * [PrintAgentService] drains that channel and bounces the socket.
     */
    fun reconnect() {
        StatusBus.reconnectRequests.trySend(Unit)
    }

    /**
     * Sends an ESC/POS test page directly to the currently-paired Bluetooth printer.
     * Bypasses the job queue — this is a diagnostic direct-print.
     *
     * [onResult] is called on the main thread (viewModelScope dispatcher) with
     * (success, errorMessage?).
     */
    fun testPrint(onResult: (Boolean, String?) -> Unit) {
        val cfg = StatusBus.printer.value
        if (cfg == null) {
            onResult(false, "No printer configured")
            return
        }
        val client = StatusBus.btClient
        if (client == null) {
            onResult(false, "Service not running")
            return
        }
        val bytes = buildTestBytes()
        viewModelScope.launch {
            try {
                client.print(cfg, bytes)
                onResult(true, null)
            } catch (e: Exception) {
                onResult(false, e.message ?: "Print failed")
            }
        }
    }

    // ---- Private helpers -----------------------------------------------------------

    /**
     * Minimal ESC/POS test page bytes.
     *
     * ESC @ = initialize printer
     * ESC a 1 = centre alignment
     * ESC E 1/0 = bold on/off
     * GS V 66 n = feed-and-partial-cut after n/255-dot feed
     */
    private fun buildTestBytes(): ByteArray {
        val ESC = 0x1B.toByte()
        val GS  = 0x1D.toByte()

        val init       = byteArrayOf(ESC, '@'.code.toByte())
        val center     = byteArrayOf(ESC, 'a'.code.toByte(), 1)
        val boldOn     = byteArrayOf(ESC, 'E'.code.toByte(), 1)
        val boldOff    = byteArrayOf(ESC, 'E'.code.toByte(), 0)
        val alignLeft  = byteArrayOf(ESC, 'a'.code.toByte(), 0)
        val cut        = byteArrayOf(GS, 'V'.code.toByte(), 66, 40)

        val text = "--------------------------------\n" +
            "   RestroBomb Print Agent\n" +
            "        TEST PRINT\n" +
            "--------------------------------\n\n" +
            "If you see this, the printer\n" +
            "is paired and working.\n\n" +
            "--------------------------------\n"

        return init + center + boldOn + text.toByteArray(Charsets.US_ASCII) + boldOff + alignLeft + cut
    }
}
