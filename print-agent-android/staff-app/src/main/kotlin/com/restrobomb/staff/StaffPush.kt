package com.restrobomb.staff

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.TimeUnit

/**
 * The FCM token, synchronously, for the JS bridge. Without google-services.json
 * Firebase never initialises; every path here then answers '' rather than throwing.
 */
internal object StaffPush {
    private const val PREFS = "staff_push"
    private const val KEY = "token"

    fun remember(context: Context, token: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, token).apply()
    }

    /** Called from a bridge (background) thread; never the UI thread. */
    fun token(context: Context): String {
        return try {
            if (FirebaseApp.getApps(context).isEmpty()) return ""
            val fresh = Tasks.await(FirebaseMessaging.getInstance().token, 5, TimeUnit.SECONDS)
            if (!fresh.isNullOrEmpty()) remember(context, fresh)
            fresh ?: ""
        } catch (_: Throwable) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "") ?: ""
        }
    }
}
