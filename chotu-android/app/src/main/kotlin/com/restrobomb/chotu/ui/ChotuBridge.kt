package com.restrobomb.chotu.ui

import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * The narrow channel between the dashboard and the native voice layer.
 *
 * Deliberately small. Anything richer belongs on the server, where both clients
 * already meet — a fat bridge would become a third place business logic lives.
 */
class ChotuBridge(
    private val onSpeaking: (Int) -> Unit,
    private val onSessionReady: (staffId: String, restaurantId: String) -> Unit,
    private val onOpenSetup: () -> Unit = {},
    private val onPersonReady: (staffId: String, restaurantId: String, name: String) -> Unit =
        { staffId, restaurantId, _ -> onSessionReady(staffId, restaurantId) },
    private val onCheckInAnother: () -> Unit = {},
) {
    /** The user is talking (to a guest, or typing): defer routine whispers. */
    @JavascriptInterface
    fun setSpeaking(forMs: Int) {
        if (forMs in 1..60_000) onSpeaking(forMs)
    }

    /** Login finished — the auth cookie now exists, so voice can start. */
    @JavascriptInterface
    fun sessionReady(staffId: String, restaurantId: String) {
        if (staffId.isNotBlank() && restaurantId.isNotBlank()) {
            onSessionReady(staffId, restaurantId)
        }
    }

    /** Server address, battery exemptions, start/stop — the native settings. */
    @JavascriptInterface
    fun openSetup() = onOpenSetup()

    /** Login finished, with a name — the person checks in on this phone. */
    @JavascriptInterface
    fun personReady(staffId: String, restaurantId: String, name: String) {
        if (staffId.isNotBlank() && restaurantId.isNotBlank()) onPersonReady(staffId, restaurantId, name)
    }

    /** Another person wants to join this phone: show the login, keep everyone already here. */
    @JavascriptInterface
    fun checkInAnother() = onCheckInAnother()
}

/**
 * Script that navigates the dashboard, with the route JSON-encoded rather than
 * concatenated — a route is data, and one containing a quote must not be able to
 * execute anything inside the page.
 */
fun navigateScript(route: String): String {
    val safe = JSONObject.quote(route)
    return "window.dispatchEvent(new CustomEvent('chotu:navigate',{detail:{route:$safe}}));"
}
