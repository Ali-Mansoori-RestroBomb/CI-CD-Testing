package com.restrobomb.printagent.update

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Polls the cloud's /api/v1/print-agent/version endpoint and decides whether the
 * locally-installed APK is older than the latest published Android build.
 *
 * Returns null on network failure / unexpected response shape / same-or-older version,
 * so callers should treat null as "no update info available right now" (not "no update").
 *
 * V1 install approach: open the APK download URL in the browser via Intent.ACTION_VIEW.
 * The user downloads and installs manually. This avoids FileProvider plumbing.
 * TODO(update-v2): silent in-app install via FileProvider + ACTION_INSTALL_PACKAGE.
 */
data class UpdateInfo(val latestVersion: String, val downloadUrl: String)

class UpdateChecker {

    /**
     * Checks whether a newer Android APK is available on the server.
     *
     * @param serverUrl     The paired server's base URL (e.g. "https://api.restrobomb.com").
     * @param currentVersion The app's current version name (e.g. BuildConfig.VERSION_NAME).
     * @return [UpdateInfo] if a strictly newer version is available, null otherwise.
     */
    suspend fun check(serverUrl: String, currentVersion: String): UpdateInfo? =
        withContext(Dispatchers.IO) {
            val url = URL("$serverUrl/api/v1/print-agent/version")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5_000
                readTimeout = 5_000
            }
            try {
                val code = conn.responseCode
                if (code !in 200..299) return@withContext null
                val text = conn.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(text)
                val androidObj = json.optJSONObject("android") ?: return@withContext null
                val latest = androidObj.optString("latest").takeIf { it.isNotBlank() }
                    ?: return@withContext null
                val downloadUrl = androidObj.optString("url").takeIf { it.isNotBlank() }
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
     * Returns true iff [latest] is strictly greater than [current] using simple
     * dotted-integer semver comparison.
     *
     * Non-numeric segments (e.g. "-beta", "-debug") are stripped by [toIntOrNull],
     * which returns null and is treated as 0. This means "1.0.0-beta" == "1.0.0".
     */
    internal fun isNewerSemver(latest: String, current: String): Boolean {
        val l = latest.split('.').mapNotNull { it.toIntOrNull() }
        val c = current.split('.').mapNotNull { it.toIntOrNull() }
        val n = maxOf(l.size, c.size)
        for (i in 0 until n) {
            val a = l.getOrNull(i) ?: 0
            val b = c.getOrNull(i) ?: 0
            if (a != b) return a > b
        }
        return false
    }
}
