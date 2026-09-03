package com.restrobomb.posshell

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class UpdateInfo(val latestVersion: String, val downloadUrl: String)

/**
 * Polls `GET /api/v1/print-agent/version` and decides whether this tablet's APK is
 * older than the published `posShell` build.
 *
 * This is the till's only update channel, and it matters here for the same reason it
 * matters on the TV: the POS itself is web, so ordinary changes arrive with the normal
 * deploy and this APK should rarely need touching — but the handful of things it
 * CANNOT fix from the web are exactly the ones a first hardware run is most likely to
 * break. Boot autostart, keep-screen-on, the cleartext config, UrlPolicy's port range
 * and the default origin are all APK-side. Shipping onto a fleet of counter tablets
 * without this would mean a physical visit for any of them.
 *
 * It shares the print agent's endpoint and response shape deliberately — one
 * unauthenticated version route for four device kinds, keyed by kind (`windows`,
 * `android`, `kds`, `posShell`). The server half is `getAgentVersion` in
 * `server/src/controllers/pairing.controller.js`, driven by
 * `PRINT_AGENT_POS_SHELL_VERSION` / `PRINT_AGENT_POS_SHELL_URL`.
 *
 * Ported rather than shared with the print agent's and the KDS's copies: they are
 * separate applications with separate applicationIds and no Gradle dependency between
 * them, and a shared library module to save forty lines would couple three shipped
 * apps together. This is the third copy, which is where the tv-kds comment said to
 * consider extracting — noted, and still not worth coupling a till, a TV and a printer
 * bridge on one release cadence for it.
 *
 * Returns null on network failure, an unexpected response shape, or a same-or-older
 * version — so callers read null as "no update to offer right now", never as
 * "definitely up to date".
 *
 * V1 install path: open the APK URL via ACTION_VIEW and let the operator install.
 * TODO(update-v2): FileProvider + ACTION_INSTALL_PACKAGE.
 */
class UpdateChecker {

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .callTimeout(5, TimeUnit.SECONDS)
            .build()
    }

    /**
     * @param serverUrl      the configured origin (e.g. "https://app.restrobomb.com").
     * @param currentVersion this build's version name (BuildConfig.VERSION_NAME).
     * @return [UpdateInfo] when a strictly newer POS-shell APK is published, else null.
     */
    suspend fun check(serverUrl: String, currentVersion: String): UpdateInfo? =
        withContext(Dispatchers.IO) {
            val url = "${serverUrl.trim().trimEnd('/')}/api/v1/print-agent/version"
            val request = try {
                Request.Builder().url(url).get().build()
            } catch (_: Throwable) {
                // A malformed operator-entered origin throws before there is a call.
                return@withContext null
            }
            try {
                client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) return@withContext null
                    val body = response.body?.string().orEmpty()
                    if (body.isBlank()) return@withContext null
                    val json = JSONObject(body)
                    val entry = json.optJSONObject("posShell") ?: return@withContext null
                    val latest = entry.optString("latest").takeIf { it.isNotBlank() }
                        ?: return@withContext null
                    val downloadUrl = entry.optString("url")
                        .takeIf { it.isNotBlank() && it != "null" }
                        ?: return@withContext null
                    if (!isNewerSemver(latest, currentVersion)) return@withContext null
                    UpdateInfo(latestVersion = latest, downloadUrl = downloadUrl)
                }
            } catch (_: Throwable) {
                null
            }
        }

    /**
     * True iff [latest] is strictly greater than [current], compared as dotted
     * integers.
     *
     * Non-numeric segments are dropped by `toIntOrNull` and treated as 0, so
     * "1.2.0-debug" compares equal to "1.2.0" — which is what we want, since the debug
     * build carries a `-debug` versionNameSuffix and is the build going onto the
     * tablets first. It should not be told it is out of date against its own release.
     */
    internal fun isNewerSemver(latest: String, current: String): Boolean {
        val l = latest.split('.').mapNotNull { it.toIntOrNull() }
        val c = current.split('.').mapNotNull { it.toIntOrNull() }
        for (i in 0 until maxOf(l.size, c.size)) {
            val a = l.getOrNull(i) ?: 0
            val b = c.getOrNull(i) ?: 0
            if (a != b) return a > b
        }
        return false
    }
}
