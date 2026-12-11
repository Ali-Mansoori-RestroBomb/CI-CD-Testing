package com.restrobomb.kds

import java.net.URLEncoder

/**
 * The board URL, carrying the device token to the web app.
 *
 * This is the one point where the token touches a browser URL, and it rides in
 * the FRAGMENT for one reason: a fragment is never sent to the server. A query
 * string is. nginx's default `combined` log format writes `$request` — the URI
 * with its query — and `$http_referer`, which carries the whole document URL of
 * whatever asked for each sub-resource. On `?kdsToken=` the token would land in
 * the access log once for the document and again for every asset fetched before
 * the service worker installs. It has no expiry and revocation is its only
 * control, so a plaintext copy in a log with normal retention is a durable second
 * key to the board.
 *
 * The web half is `client/src/utils/kdsDeviceToken.js`, which reads
 * `location.hash`, stores the token as a device session, and replaces the URL so
 * it does not linger in history. Change the separator here and you must change it
 * there in the same commit — nothing at runtime will tell you it drifted, the
 * board will simply show a login page.
 */
internal fun boardUrl(serverUrl: String, token: String): String {
    val origin = serverUrl.trimEnd('/')
    val encoded = URLEncoder.encode(token, Charsets.UTF_8.name())
    return "$origin/kitchen#kdsToken=$encoded"
}
