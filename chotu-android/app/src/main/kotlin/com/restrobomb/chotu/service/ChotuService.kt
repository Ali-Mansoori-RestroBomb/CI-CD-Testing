package com.restrobomb.chotu.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.lifecycle.LifecycleService
import com.restrobomb.chotu.R

/**
 * Chotu's long-running half: owns the Bluetooth SCO link, the wake model, the
 * socket and audio playback (wired in later tasks).
 *
 * A foreground service is not optional here. The phone lives in an apron with
 * the screen locked, which Android treats as backgrounded — and a backgrounded
 * app may not hold the microphone. The `microphone` foreground-service type is
 * what buys that access back; `connectedDevice` additionally describes the
 * Bluetooth headset link. Both are declared in the manifest.
 *
 * START_STICKY so an OEM battery manager that kills us gets us restarted. That
 * is a mitigation, not a guarantee — MIUI/ColorOS/Funtouch kill aggressively,
 * and the practical answer is asking staff to exempt the app from battery
 * optimisation at install.
 */
class ChotuService : LifecycleService() {

    private var state: ServiceState = ServiceState.Idle

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification(ServiceState.Connecting))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        when (intent?.action) {
            ACTION_STOP -> {
                updateState(ServiceState.Idle)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_MUTE -> updateState(ServiceState.Muted)
            ACTION_UNMUTE -> updateState(ServiceState.Listening)
            else -> updateState(ServiceState.Connecting)
        }
        return START_STICKY
    }

    /** Single place state changes, so the notification can never drift from reality. */
    fun updateState(next: ServiceState) {
        state = next
        notificationManager().notify(NOTIFICATION_ID, buildNotification(next))
    }

    private fun notificationManager() =
        getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Chotu",
            // LOW: persistent and silent. This notification is a status light, not
            // an alert — buzzing all shift would get the app uninstalled.
            NotificationManager.IMPORTANCE_LOW,
        ).apply { description = "Shows whether Chotu is listening" }
        notificationManager().createNotificationChannel(channel)
    }

    private fun buildNotification(state: ServiceState): Notification {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        val pending = launch?.let {
            PendingIntent.getActivity(
                this, 0, it,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Chotu")
            .setContentText(notificationTextFor(state))
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setContentIntent(pending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "chotu_status"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START = "com.restrobomb.chotu.START"
        const val ACTION_STOP = "com.restrobomb.chotu.STOP"
        const val ACTION_MUTE = "com.restrobomb.chotu.MUTE"
        const val ACTION_UNMUTE = "com.restrobomb.chotu.UNMUTE"

        fun start(context: Context) {
            val i = Intent(context, ChotuService::class.java).setAction(ACTION_START)
            // startForegroundService, not startService — required from API 26, and
            // we must reach startForeground() within a few seconds or Android kills us.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(i)
            } else {
                context.startService(i)
            }
        }
    }
}
