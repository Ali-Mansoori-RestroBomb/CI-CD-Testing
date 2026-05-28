package com.restrobomb.printagent.service

import android.app.Notification
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import com.restrobomb.printagent.BuildConfig
import com.restrobomb.printagent.MainActivity
import com.restrobomb.printagent.R
import com.restrobomb.printagent.RestroBombApp
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.printer.BtPrinterClient
import com.restrobomb.printagent.status.StatusBus
import com.restrobomb.printagent.update.UpdateChecker
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class PrintAgentService : LifecycleService() {
    private lateinit var prefs: PrefsStore
    private lateinit var btClient: BtPrinterClient
    private lateinit var socket: SocketIoClient
    private lateinit var queue: JobQueueManager

    companion object {
        const val NOTIFICATION_ID = 1
    }

    override fun onCreate() {
        super.onCreate()
        prefs = PrefsStore(applicationContext)
        // BtPrinterClient secondary constructor: context is the only required arg; adapter,
        // factory, and clock all have defaults derived from the system BluetoothManager.
        btClient = BtPrinterClient(applicationContext)
        StatusBus.btClient = btClient
        socket = SocketIoClient(
            okHttpClient = buildHardenedOkHttpClient(applicationContext),
        )
        queue = JobQueueManager(lifecycleScope, btClient) { jobId, ok, err ->
            socket.emitPrintAck(jobId, ok, err)
        }
        startForeground(NOTIFICATION_ID, buildNotification("Starting…"))
        lifecycleScope.launch {
            val agent = prefs.agentConfig().first() ?: return@launch
            val printer = prefs.printerConfig().first()
            queue.setPrinter(printer)
            queue.start()

            // Mirror printer config into StatusBus so the status screen can display it.
            StatusBus.printer.value = printer

            // Set up collectors BEFORE calling socket.start() so no events are missed.
            launch {
                socket.jobs.collect { job -> queue.enqueue(job) }
            }
            launch {
                // Mirror conn state into StatusBus and update the persistent notification.
                // Also fire an update check on every connect (failures are silent — null).
                socket.conn.collect { state ->
                    StatusBus.conn.value = state
                    val text = when (state) {
                        SocketIoClient.ConnState.Connected ->
                            "Connected — ${printer?.name ?: "no printer"}"
                        SocketIoClient.ConnState.Connecting -> "Connecting…"
                        is SocketIoClient.ConnState.Failed ->
                            "Offline (${state.reason.take(40)})"
                        SocketIoClient.ConnState.Disconnected -> "Disconnected"
                    }
                    startForeground(NOTIFICATION_ID, buildNotification(text))

                    if (state is SocketIoClient.ConnState.Connected) {
                        // Fire-and-forget: check for an APK update in the background.
                        // UpdateChecker returns null on any error, so this is always safe.
                        launch {
                            val info = UpdateChecker().check(
                                agent.serverUrl,
                                BuildConfig.VERSION_NAME,
                            )
                            StatusBus.updateAvailable.value = info
                        }
                    }
                }
            }
            launch {
                // Mirror recent-prints list into StatusBus.
                queue.recent.collect { list -> StatusBus.recent.value = list }
            }
            launch {
                // Reconnect requests from the status screen: bounce the socket.
                for (req in StatusBus.reconnectRequests) {
                    socket.stop()
                    socket.start(agent.serverUrl, agent.agentToken, agent.agentId, "1.0.0")
                }
            }

            socket.start(agent.serverUrl, agent.agentToken, agent.agentId, "1.0.0")
        }
    }

    override fun onDestroy() {
        StatusBus.btClient = null
        socket.stop()
        queue.stop()
        btClient.closeAll()
        super.onDestroy()
    }

    private fun buildNotification(text: String): Notification {
        val intent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(
            this, 0, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, RestroBombApp.FOREGROUND_CHANNEL_ID)
            .setContentTitle("RestroBomb Print")
            .setContentText(text)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pi)
            .setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }
}
