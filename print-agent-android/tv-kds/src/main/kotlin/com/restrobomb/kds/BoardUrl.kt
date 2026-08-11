package com.restrobomb.kds

import java.net.URLEncoder

/**
 * The board URL, carrying the device token to the web app.
 *
 * This is the one point where the token touches a browser URL. The web app reads
 * it, stores it as a device session, and replaces the URL so it does not linger
 * in history. A cleaner variant is noted in the task report: a fragment
 * (`#kdsToken=`) is never sent to the server and never reaches an access log,
 * and costs the web app one changed line. The query form is what the brief
 * specified, so it is what ships.
 */
internal fun boardUrl(serverUrl: String, token: String): String {
    val origin = serverUrl.trimEnd('/')
    val encoded = URLEncoder.encode(token, Charsets.UTF_8.name())
    return "$origin/kitchen?kdsToken=$encoded"
}
