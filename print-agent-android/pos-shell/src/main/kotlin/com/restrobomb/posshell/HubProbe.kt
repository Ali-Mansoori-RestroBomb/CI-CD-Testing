package com.restrobomb.posshell

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Is there a RestroBomb server at this origin, right now?
 *
 * This is the shell's one genuine advantage over a plain browser tablet. An HTTPS
 * page cannot check whether `http://192.168.x.x:7180` is alive before going there —
 * the request is blocked as mixed content, and worse, it hangs — so the browser's
 * failover is a blind `location.assign` that strands the tablet on an error page if
 * the hub is off. Native code has no such restriction: the shell asks first, and only
 * swaps the WebView on an answer.
 *
 * ### The path, and why it is not the one the plan named
 *
 * The plan specified `GET <hubUrl>/health`. That path does not exist on the hub. Its
 * API is mounted at `/api/v1` (print-agent-desktop/src/hub/server.js), and `/health`
 * is extensionless, so it falls through to the SPA fallback and answers **200 with
 * index.html**. Probing it would report a live hub for any web server listening on
 * that port, and for a hub whose API had failed completely — the exact "navigate
 * blind" outcome this class exists to prevent. So it probes `/api/v1/health`.
 *
 * ### And why a 200 is not enough
 *
 * The body must say `server: "restrobomb"` and must not say `db: "disconnected"` —
 * the same rule `client/src/store/connectionStore.js` applies to the very same
 * endpoint. A shop wifi captive portal answers 200 to everything; a server that
 * cannot reach its database cannot serve orders. Agreeing with the page's own
 * definition of "up" also means the shell never returns the till to a cloud origin
 * that the page will immediately declare offline again.
 *
 * The hub answers `db: "not configured"` (it serves a snapshot, not a database) and
 * the cloud answers `"connected"`, so one probe serves both directions of the
 * failover.
 *
 * @param timeoutMs bound on the whole call. Three seconds by default, per the spec:
 *                  long enough for a LAN round trip on a busy shop network, short
 *                  enough that staff do not watch a black screen mid-service.
 */
class HubProbe(private val timeoutMs: Long = DEFAULT_TIMEOUT_MS) {

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            // callTimeout bounds the WHOLE call including retries and redirects.
            // Without it a server that accepts the connection and then dribbles bytes
            // resets the read timer forever and the probe never returns.
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
            .build()
    }

    /**
     * True only for a live RestroBomb server. False for everything else — an
     * unreachable address, a timeout, a captive portal, a 503, junk, or a malformed
     * origin. Never throws: every caller is on a failover path where an exception
     * would leave the till with no screen at all.
     */
    suspend fun isHealthy(origin: String): Boolean = withContext(Dispatchers.IO) {
        val url = "${origin.trim().trimEnd('/')}/api/v1/health"
        val request = try {
            Request.Builder().url(url).get().build()
        } catch (_: Throwable) {
            // An operator-entered origin can be anything; url() throws before there is
            // a call to make.
            return@withContext false
        }
        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@withContext false
                val body = response.body?.string().orEmpty()
                if (body.isBlank()) return@withContext false
                val json = try {
                    JSONObject(body)
                } catch (_: Throwable) {
                    // Not JSON at all — an HTML SPA shell, a portal login page.
                    return@withContext false
                }
                json.optString("server") == "restrobomb" &&
                    json.optString("db") != "disconnected"
            }
        } catch (_: Throwable) {
            false
        }
    }

    companion object {
        /** Spec §5: probe before you move, and do it inside three seconds. */
        const val DEFAULT_TIMEOUT_MS = 3_000L
    }
}
