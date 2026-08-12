package com.restrobomb.kds

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Polls `GET /api/v1/print-agent/version` and decides whether this TV's APK is
 * older than the published `kds` build.
 *
 * This is the TV's only update channel, and it matters more here than it does for
 * the print agent. The board is web, so KDS changes arrive with the normal web
 * deploy and this APK should rarely need touching — but the handful of things it
 * CANNOT fix from the web are exactly the ones a first hardware test is most
 * likely to break: boot autostart, keep-screen-on, the Digital Asset Links host,
 * and the default origin. All four are APK-side. Shipping v1.0.0 onto a wall
 * without this would mean a physical visit to every TV for any of them.
 *
 * It shares the print agent's endpoint and its response shape deliberately — one
 * unauthenticated version route for three device kinds, keyed by device kind
 * (`windows`, `android`, `kds`). The server half is `getAgentVersion` in
 * `server/src/controllers/pairing.controller.js`, driven by
 * `PRINT_AGENT_KDS_VERSION` / `PRINT_AGENT_KDS_URL`.
 *
 * Ported rather than shared with `com.restrobomb.printagent.update.UpdateChecker`:
 * the two are separate applications with separate `applicationId`s and no Gradle
 * dependency between them, and introducing a shared library module to save forty
 * lines would couple a shipped, paired-on-real-tablets app to one that has never
 * run on hardware. If a third copy ever appears, extract then.
 *
 * Returns null on network failure, an unexpected response shape, or a
 * same-or-older version — so callers read null as "no update to offer right now",
 * never as "definitely up to date".
 *
 * V1 install path: open the APK URL in the browser via ACTION_VIEW; the operator
 * downloads and installs. TODO(update-v2): FileProvider + ACTION_INSTALL_PACKAGE.
 */
data class UpdateInfo(val latestVersion: String, val downloadUrl: String)

class UpdateChecker {

    /**
     * @param serverUrl      the paired origin (e.g. "https://app.restrobomb.com").
     * @param currentVersion this build's version name (BuildConfig.VERSION_NAME).
     * @return [UpdateInfo] when a strictly newer KDS APK is published, null otherwise.
     */
    suspend fun check(serverUrl: String, currentVersion: String): UpdateInfo? =
        withContext(Dispatchers.IO) {
            val conn = try {
                (URL("${serverUrl.trimEnd('/')}/api/v1/print-agent/version").openConnection()
                    as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 5_000
                    readTimeout = 5_000
                }
            } catch (t: Throwable) {
                // A malformed operator-entered origin throws from URL(), before
                // there is a connection to close.
                return@withContext null
            }
            try {
                if (conn.responseCode !in 200..299) return@withContext null
                val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                val kds = json.optJSONObject("kds") ?: return@withContext null
                val latest = kds.optString("latest").takeIf { it.isNotBlank() }
                    ?: return@withContext null
                val downloadUrl = kds.optString("url").takeIf { it.isNotBlank() && it != "null" }
                    ?: return@withContext null
                if (!isNewerSemver(latest, currentVersion)) return@withContext null
                UpdateInfo(latestVersion = latest, downloadUrl = downloadUrl)
            } catch (t: Throwable) {
                null
            } finally {
                conn.disconnect()
            }
        }

    /**
     * True iff [latest] is strictly greater than [current], compared as dotted
     * integers.
     *
     * Non-numeric segments are dropped by `toIntOrNull` and treated as 0, so
     * "1.0.0-debug" compares equal to "1.0.0" — which is what we want, since the
     * debug build carries a `-debug` versionNameSuffix and should not be told it
     * is out of date against its own release.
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
