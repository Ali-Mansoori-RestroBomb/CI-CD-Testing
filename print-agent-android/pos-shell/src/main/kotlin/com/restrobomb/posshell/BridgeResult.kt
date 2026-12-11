package com.restrobomb.posshell

import org.json.JSONTokener

/**
 * The JavaScript the shell evaluates to ask the page where it would jump.
 *
 * `window.__RB_HUB_HANDOFF__` is installed by `client/src/store/connectionStore.js`
 * from `client/src/services/hubSwitch.js` (exported there as `HUB_HANDOFF_BRIDGE`).
 * Change that name and you must change this string in the same commit — nothing at
 * runtime will tell you it drifted; the till will simply stop failing over, on every
 * tablet, silently. That is the same hazard tv-kds/BoardUrl.kt documents.
 *
 * Wrapped in its own try/catch as well as the bridge's: this expression also runs on
 * a page that has not finished booting, where the property genuinely does not exist
 * yet, and on the hub's own page during a later "back online" pass.
 */
internal const val HUB_HANDOFF_BRIDGE_JS =
    "(function(){try{" +
        "return typeof window.__RB_HUB_HANDOFF__==='function'?window.__RB_HUB_HANDOFF__():null;" +
        "}catch(e){return null;}})()"

/**
 * Turn what `WebView.evaluateJavascript` hands back into a URL, or null.
 *
 * The callback receives the JSON ENCODING of the value, not the value: a returned
 * string arrives wrapped in quotes with its contents escaped. Stripping the quotes
 * by hand would corrupt any URL containing an escape — and a handoff URL carries a
 * base64 cart, so escapes are routine rather than exotic. A corrupted URL would then
 * be refused by UrlPolicy and the till would quietly never fail over.
 *
 * Everything that is not a non-empty JSON string is null: `"null"`, `"undefined"`,
 * an empty callback, an object, a number, malformed JSON. This runs on the UI
 * thread, so it returns rather than throws in every one of those cases.
 */
internal fun parseBridgeResult(raw: String?): String? {
    val text = raw?.trim()
    if (text.isNullOrEmpty()) return null

    // The opening quote is load-bearing, not a shortcut. JSONTokener is deliberately
    // lenient: given an UNQUOTED token it hands back that token as a String, so
    // `<html>` — an nginx error page reaching the callback — would otherwise parse
    // "successfully" into a String and be treated as an address. Requiring the JSON
    // string literal is what tells a real returned string apart from a bare token,
    // and it also disposes of `null` and `undefined` without special-casing them.
    if (!text.startsWith("\"")) return null

    val value = try {
        JSONTokener(text).nextValue()
    } catch (_: Throwable) {
        return null
    }
    val url = value as? String ?: return null
    return url.ifBlank { null }
}
