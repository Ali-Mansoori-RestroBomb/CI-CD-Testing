package com.restrobomb.posshell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Bring the till back after a power cut, without anyone hunting for an icon.
 *
 * Follows the print agent's and the TV board's receivers — same actions, same guard
 * against unrelated broadcasts. That pattern is in production on the tablet fleet, so
 * it is the one to copy rather than improve on.
 *
 * Two deliberate differences from tv-kds's:
 *
 *  - No "is this device configured?" guard. The TV checks it is paired first, because
 *    an unpaired TV seizing the panel on every boot would be taking the screen away
 *    from whatever the owner was watching. This shell has no pairing — the POS
 *    authenticates by staff login inside the web page — and there is always a server
 *    URL, the shipped default if nothing else. Installing this app on a device IS the
 *    statement that the device is a till.
 *
 *  - No goAsync(). The TV needs it because it reads DataStore before deciding; there
 *    is nothing to read here, so the activity start is synchronous and the receiver
 *    returns immediately.
 *
 * **This is best-effort, and the runbook must say so.** Background activity starts are
 * restricted from API 29, and several manufacturers additionally gate autostart behind
 * a settings toggle that ships off. When it does not fire, the fallback is the one
 * every operator already knows: press the app icon.
 */
class BootCompletedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != "android.intent.action.QUICKBOOT_POWERON"
        ) return

        try {
            val appContext = context.applicationContext
            appContext.startActivity(
                Intent(appContext, PosActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (_: Throwable) {
            // A blocked background start throws on some builds. There is nothing useful
            // to do about it here, and crashing on boot would be far worse than the
            // operator pressing the app icon.
        }
    }
}
