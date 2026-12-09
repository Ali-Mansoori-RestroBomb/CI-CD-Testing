package com.restrobomb.printagent.service

import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.data.RecentPrint
import com.restrobomb.printagent.printer.BtPrinterClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

class JobQueueManager(
    private val scope: CoroutineScope,
    private val printer: BtPrinterClient,
    private val onAck: (String, Boolean, String?) -> Unit,
) {
    private val queue = Channel<SocketIoClient.PrintJob>(capacity = Channel.UNLIMITED)
    private val _recent = MutableStateFlow<List<RecentPrint>>(emptyList())
    val recent: StateFlow<List<RecentPrint>> = _recent
    private var worker: Job? = null
    private var printerConfig: PrinterConfig? = null

    fun setPrinter(cfg: PrinterConfig?) { printerConfig = cfg }

    fun enqueue(job: SocketIoClient.PrintJob) { queue.trySend(job) }

    fun start() {
        if (worker?.isActive == true) return
        worker = scope.launch {
            for (job in queue) handle(job)
        }
    }

    fun stop() { worker?.cancel(); worker = null }

    private suspend fun handle(job: SocketIoClient.PrintJob) {
        val cfg = printerConfig ?: run {
            ack(job, false, "no_printer_configured")
            return
        }
        // Use java.util.Base64 (JVM standard library) instead of android.util.Base64 so that
        // unit tests run on the JVM without Robolectric. Both produce identical bytes for
        // standard (RFC 4648) base64, which is what the server encodes with.
        val bytes = runCatching {
            java.util.Base64.getDecoder().decode(job.payloadBase64)
        }.getOrNull()
        if (bytes == null) { ack(job, false, "bad_payload"); return }
        try {
            printer.print(cfg, bytes)
            ack(job, true, null)
        } catch (t: Throwable) {
            ack(job, false, t.message ?: "print_failed")
        }
    }

    private fun ack(job: SocketIoClient.PrintJob, ok: Boolean, error: String?) {
        onAck(job.jobId, ok, error)
        val entry = RecentPrint(
            jobId = job.jobId,
            label = job.label ?: job.type ?: "job",
            success = ok,
            errorMessage = error,
            timestamp = System.currentTimeMillis(),
        )
        _recent.value = (listOf(entry) + _recent.value).take(20)
    }
}
