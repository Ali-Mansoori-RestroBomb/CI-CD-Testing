package com.restrobomb.kds

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Bring the board back after a power cut, without anyone finding the remote.
 *
 * Follows the print agent's receiver (`printagent/service/BootCompletedReceiver.kt`)
 * — same actions, same `goAsync()` + independent scope, same "only if this device
 * is actually configured" guard. That pattern is in production on the tablet
 * fleet, so it is the one to copy rather than improve on.
 *
 * Two deliberate differences:
 *
 *  - The print agent starts a foreground service; a TV has no service, so this
 *    starts [KdsActivity]. `FLAG_ACTIVITY_NEW_TASK` is mandatory when starting an
 *    activity from outside an activity context.
 *
 *  - It launches ONLY when this screen is already paired. An unpaired TV that
 *    seized the panel on every boot would be taking the screen away from whatever
 *    the owner was actually watching, to show a code entry nobody asked for.
 *
 * **This is best-effort, and the release checklist says so.** Background activity
 * starts are restricted from API 29; several TV manufacturers additionally gate
 * autostart behind a settings toggle. When it does not fire, the fallback is the
 * one every operator already knows: press the app icon in the launcher.
 */
class BootCompletedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != "android.intent.action.QUICKBOOT_POWERON"
        ) return

        // Keep the receiver alive until the coroutine has finished. Without
        // goAsync() the process may be killed as soon as onReceive returns, and
        // reading DataStore is not instant.
        val pending = goAsync()
        val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        scope.launch {
            try {
                val appContext = context.applicationContext
                DeviceStore(appContext).config() ?: return@launch
                appContext.startActivity(
                    Intent(appContext, KdsActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            } catch (_: Throwable) {
                // A blocked background start throws on some builds. There is nothing
                // useful to do about it here, and crashing on boot would be worse
                // than the operator pressing the app icon.
            } finally {
                pending.finish()
            }
        }
    }
}
