package com.restrobomb.staff

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Shows incoming FCM messages as notifications; a tap opens the app. */
class StaffMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        StaffPush.remember(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Notification payloads are shown by the system when the app is backgrounded
        // but arrive here in the foreground; data-only messages always arrive here.
        val title = message.notification?.title ?: message.data["title"]
        val body = message.notification?.body ?: message.data["body"]
        if (title == null && body == null) return
        val manager = getSystemService(NotificationManager::class.java)
        NotificationChannels.ensure(this)
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, StaffActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, NotificationChannels.DEFAULT)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(title ?: getString(R.string.notification_default_title))
            .setContentText(body)
            .setAutoCancel(true)
            .setContentIntent(open)
            .build()
        manager.notify(System.currentTimeMillis().toInt(), notification)
    }
}
