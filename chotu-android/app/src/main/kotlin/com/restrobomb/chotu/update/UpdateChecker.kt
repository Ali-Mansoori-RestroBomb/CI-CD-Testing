package com.restrobomb.chotu.update

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** A newer Chotu APK is published. */
data class UpdateInfo(val latestVersion: String, val downloadUrl: String)

/**
 * Is this phone's Chotu current? (#164)
 *
 * Before this there was no answer: a staff phone could only be updated over a
 * cable, which is not a thing that happens mid-service.
 *
 * Reads the **`chotu`** key of `/api/v1/print-agent/version` and no other. That
 * is load-bearing rather than tidy: `com.restrobomb.chotu` is a different
 * applicationId from `com.restrobomb.printagent`, so offering the print agent's
 * APK would make Android install a second app beside Chotu, and the captain's
 * Chotu would never update. If the server has no `chotu` key — an older
 * deployment — the honest answer is "no information", not "take this one".
 *
 * `null` always means "no update information right now", never "you are current":
 * a flaky kitchen network must not look like an up-to-date phone.
 *
 * The fetch is injected so the decision is unit-testable without a network. The
 * print agent's equivalent opens the connection itself, which is why none of its
 * logic has a test — and the comparison is the only part that can be wrong.
 */
class UpdateChecker(private val fetch: suspend (String) -> String? = ::httpGetOrNull) {

    suspend fun check(serverUrl: String, currentVersion: String): UpdateInfo? {
        val body = fetch("$serverUrl/api/v1/print-agent/version") ?: return null
        return decide(body, currentVersion)
    }

    internal fun decide(body: String, currentVersion: String): UpdateInfo? {
        val chotu = try {
            JSONObject(body).optJSONObject("chotu")
        } catch (t: Throwable) {
            null
        } ?: return null

        val latest = chotu.optString("latest").takeIf { it.isNotBlank() } ?: return null
        // optString turns a JSON null into the string "null", which would be a
        // download URL that 404s rather than an absent one.
        val url = chotu.optString("url").takeIf { it.isNotBlank() && it != "null" } ?: return null
        if (!isNewerSemver(latest, currentVersion)) return null
        return UpdateInfo(latestVersion = latest, downloadUrl = url)
    }

    /**
     * Dotted-integer comparison, strictly greater.
     *
     * A segment that is not a whole number counts as 0 rather than being dropped:
     * field builds are signed with a debug key and named like "1.0.0-DEBUG", and
     * dropping the segment would make "1.0.0-DEBUG" parse as [1, 0] — a different
     * length from [1, 0, 0] — so a suffix could read as a version change and offer
     * an update the phone already has on every launch.
     */
    internal fun isNewerSemver(latest: String, current: String): Boolean {
        fun parse(v: String) = v.split('.').map { seg -> seg.takeWhile { it.isDigit() }.toIntOrNull() ?: 0 }
        val l = parse(latest)
        val c = parse(current)
        for (i in 0 until maxOf(l.size, c.size)) {
            val a = l.getOrNull(i) ?: 0
            val b = c.getOrNull(i) ?: 0
            if (a != b) return a > b
        }
        return false
    }
}

/** Default fetch. Returns null on any failure — see the null contract above. */
suspend fun httpGetOrNull(url: String): String? = withContext(Dispatchers.IO) {
    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5_000
        readTimeout = 5_000
    }
    try {
        if (conn.responseCode !in 200..299) return@withContext null
        conn.inputStream.bufferedReader().use { it.readText() }
    } catch (t: Throwable) {
        null
    } finally {
        conn.disconnect()
    }
}
