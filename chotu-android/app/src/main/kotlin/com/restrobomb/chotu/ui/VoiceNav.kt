package com.restrobomb.chotu.ui

import com.restrobomb.chotu.service.VoiceAction
import org.json.JSONObject

/** Where a voice action wants the screen to go, if anywhere. */
data class VoiceNav(val table: Int, val thenAction: String?)

/** SpotMapPage's openTableByVoice treats 0 as the counter. */
private const val COUNTER = 0

/**
 * Only the handful of actions that genuinely change screen navigate.
 *
 * "add 2 chai" changes the cart, not the view — yanking the screen on every add
 * would make the POS unusable while ordering, which is the opposite of the point.
 */
fun navForAction(action: VoiceAction?, restaurantId: String): VoiceNav? {
    if (restaurantId.isBlank()) return null
    return when (action?.action) {
        "open_table" -> action.table?.let { VoiceNav(it, null) }
        "open_counter" -> VoiceNav(COUNTER, null)
        else -> null
    }
}

/**
 * Hand the target to the web app the way the web mic already does: stash
 * `{ table, then, ts }` under `sling_pending_open:<rid>`, then go to Fast POS.
 * SpotMapPage drains it on mount (SpotMapPage.jsx:418) and opens the table.
 *
 * Reusing that path rather than inventing a second one matters — the drain logic,
 * its 30-second staleness guard and the "then" chaining are already in production
 * and already tested. An Android-only navigation route would be a parallel
 * implementation of the same rule, which is exactly how the two clients drift.
 */
fun stashPayload(nav: VoiceNav, nowMs: Long = System.currentTimeMillis()): String =
    JSONObject()
        .put("table", nav.table)
        .put("then", nav.thenAction ?: JSONObject.NULL)
        .put("ts", nowMs)
        .toString()

fun stashAndNavigateScript(nav: VoiceNav, restaurantId: String): String {
    val key = JSONObject.quote("sling_pending_open:$restaurantId")
    val payload = stashPayload(nav)
    // The stash is read on mount, so navigation must come after the write.
    return "try{localStorage.setItem($key,${JSONObject.quote(payload)});}catch(e){};" +
        "window.location.assign('/qsr-pos');"
}
