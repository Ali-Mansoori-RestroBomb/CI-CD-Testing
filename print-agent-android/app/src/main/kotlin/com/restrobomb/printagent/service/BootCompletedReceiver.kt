package com.restrobomb.printagent.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.restrobomb.printagent.data.PrefsStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != "android.intent.action.QUICKBOOT_POWERON") return

        // Keep the receiver alive until the coroutine finishes starting the service.
        // Without goAsync(), Android is free to kill the process after onReceive returns,
        // which silently breaks boot-persistence on Android 14+ (stricter background limits).
        val pending = goAsync()
        // Independent scope (NOT GlobalScope) tied to the BroadcastReceiver's pending result.
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        scope.launch {
            try {
                val prefs = PrefsStore(context.applicationContext)
                val agent = prefs.agentConfig().first() ?: return@launch
                val svcIntent = Intent(context, PrintAgentService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svcIntent)
                } else {
                    context.startService(svcIntent)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
