package com.restrobomb.staff

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class UpdateInfo(val latestVersion: String, val downloadUrl: String)

/**
 * Polls `GET /api/v1/print-agent/version` and reads the `staffApp` key only (never
 * another device kind's APK). Server half: `getAgentVersion` in pairing.controller.js,
 * driven by PRINT_AGENT_STAFF_APP_VERSION / _URL. Copied from :pos-shell by design;
 * null means "nothing to offer right now".
 */
object UpdateChecker {

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .callTimeout(5, TimeUnit.SECONDS)
            .build()
    }

    suspend fun check(serverUrl: String, currentVersion: String): UpdateInfo? =
        withContext(Dispatchers.IO) {
            val url = "${serverUrl.trim().trimEnd('/')}/api/v1/print-agent/version"
            try {
                val request = Request.Builder().url(url).get().build()
                client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) return@withContext null
                    parse(response.body?.string().orEmpty(), currentVersion)
                }
            } catch (_: Throwable) {
                null
            }
        }

    internal fun parse(body: String, currentVersion: String): UpdateInfo? {
        if (body.isBlank()) return null
        return try {
            val entry = JSONObject(body).optJSONObject("staffApp") ?: return null
            val latest = entry.optString("latest").takeIf { it.isNotBlank() } ?: return null
            val downloadUrl = entry.optString("url").takeIf { it.isNotBlank() && it != "null" }
                ?: return null
            if (!isNewerSemver(latest, currentVersion)) return null
            UpdateInfo(latest, downloadUrl)
        } catch (_: Throwable) {
            null
        }
    }

    /** Dotted-integer compare; non-numeric parts (a "-debug" suffix) count as absent. */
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
