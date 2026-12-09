package com.restrobomb.printagent.status

import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.RecentPrint
import com.restrobomb.printagent.printer.BtPrinterClient
import com.restrobomb.printagent.service.SocketIoClient
import com.restrobomb.printagent.update.UpdateInfo
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Process-wide singleton state holder for the status screen.
 *
 * [PrintAgentService] writes into this object; [StatusFragment] / [StatusViewModel] read
 * from it via the exposed [StateFlow]s.  No service binding needed — both sides run in
 * the same process.
 */
object StatusBus {
    /** Live connection state mirrored from [SocketIoClient.conn]. */
    val conn: MutableStateFlow<SocketIoClient.ConnState> =
        MutableStateFlow(SocketIoClient.ConnState.Disconnected)

    /** Currently configured printer (null if none is paired yet). */
    val printer: MutableStateFlow<PrinterConfig?> = MutableStateFlow(null)

    /** Latest up-to-20 print results mirrored from [JobQueueManager.recent]. */
    val recent: MutableStateFlow<List<RecentPrint>> = MutableStateFlow(emptyList())

    /**
     * Fragment sends a [Unit] here; [PrintAgentService] loops on this channel and
     * bounces the socket when a value arrives.  [Channel.CONFLATED] ensures that rapid
     * taps are de-duplicated — only the latest pending request is kept.
     */
    val reconnectRequests: Channel<Unit> = Channel(capacity = Channel.CONFLATED)

    /**
     * Non-null when a newer APK is available on the server.
     *
     * Set by [com.restrobomb.printagent.service.PrintAgentService] on every socket
     * connect (via [com.restrobomb.printagent.update.UpdateChecker]).
     * Remains non-null once an update is found — it does not reset on reconnect
     * since the version can only move forward.
     */
    val updateAvailable: MutableStateFlow<UpdateInfo?> = MutableStateFlow(null)

    /**
     * The [BtPrinterClient] owned by [PrintAgentService].
     *
     * Set in [PrintAgentService.onCreate] and cleared in [PrintAgentService.onDestroy].
     * [StatusViewModel.testPrint] reads this instead of creating its own instance, so
     * the test-print path shares the same 5-minute keep-alive connection cache as the
     * job queue — preventing double-socket races on single-SPP printers.
     *
     * Null when the service is not running.
     */
    var btClient: BtPrinterClient? = null
}
