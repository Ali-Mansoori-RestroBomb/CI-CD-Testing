package com.restrobomb.chotu.service

import android.util.Log
import com.restrobomb.chotu.audio.MODEL_SAMPLE_RATE
import com.restrobomb.chotu.audio.encodeWav
import com.restrobomb.chotu.data.AUTH_COOKIE
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** What the server decided the utterance meant. */
data class VoiceAction(
    val action: String,
    val transcript: String? = null,
    val table: Int? = null,
    val raw: JSONObject? = null,
)

/**
 * Posts one captured utterance to the existing POS voice endpoint and returns the
 * action to apply.
 *
 * Reuses `POST /restaurants/:rid/pos/voice/utterance` — the same endpoint the web
 * client has used since B.1 — so the phone gets the whole grammar, the menu
 * resolution ladder and the LLM fallback for free, with no server work at all.
 */
class UtterancePoster(
    private val baseUrl: String,
    /**
     * The dashboard's own login cookie, read fresh on every post. NOT the socket
     * token: HTTP auth only accepts a token that is a live login Session, so the
     * 15-minute socket token was rejected ("Session revoked") on every command.
     * Reading the cookie each time also means a logout stops voice immediately.
     */
    private val sessionCookie: () -> String?,
    private val restaurantId: String,
    private val timeoutMs: Int = 10_000,
) {
    fun post(pcm: FloatArray): VoiceAction? {
        val cookie = sessionCookie() ?: run {
            Log.w(TAG, "not signed in on the dashboard — utterance dropped")
            return null
        }
        val wav = encodeWav(pcm, MODEL_SAMPLE_RATE)
        val url = URL("$baseUrl/api/v1/restaurants/$restaurantId/pos/voice/utterance")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("Content-Type", "audio/wav")
            setRequestProperty("Cookie", sessionCookieHeader(cookie))
        }
        return try {
            conn.outputStream.use { it.write(wav) }
            if (conn.responseCode !in 200..299) {
                Log.w(TAG, "utterance rejected: HTTP ${conn.responseCode}")
                return null
            }
            parse(conn.inputStream.bufferedReader().use { it.readText() })
        } catch (e: Exception) {
            // A dropped kitchen wifi must cost one unheard command, not the service.
            Log.w(TAG, "utterance post failed: ${e.message}")
            null
        } finally {
            conn.disconnect()
        }
    }

    /**
     * F6 (#176): un-addressed speech inside a guest window. The answer comes back
     * as a whisper; the reply only says whether there was one. Null on any failure
     * — one unheard guest question, never a retry.
     */
    fun postGuest(pcm: FloatArray): Boolean? {
        val cookie = sessionCookie() ?: return null
        val wav = encodeWav(pcm, MODEL_SAMPLE_RATE)
        val url = URL("$baseUrl/api/v1/restaurants/$restaurantId/pos/voice/guest")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("Content-Type", "audio/wav")
            setRequestProperty("Cookie", sessionCookieHeader(cookie))
        }
        return try {
            conn.outputStream.use { it.write(wav) }
            if (conn.responseCode !in 200..299) {
                Log.w(TAG, "guest post: HTTP ${conn.responseCode}")
                return null
            }
            JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optBoolean("suggested", false)
        } catch (e: Exception) {
            Log.w(TAG, "guest post failed: ${e.message}")
            null
        } finally {
            conn.disconnect()
        }
    }

    private fun parse(body: String): VoiceAction? = try {
        val json = JSONObject(body)
        val action = json.optJSONObject("action")
        VoiceAction(
            action = action?.optString("action") ?: json.optString("kind", "none"),
            transcript = json.optString("transcript").takeIf { it.isNotEmpty() },
            table = action?.optInt("table")?.takeIf { it > 0 },
            raw = json,
        )
    } catch (e: Exception) {
        Log.w(TAG, "unparseable voice response: ${e.message}")
        null
    }

    private companion object { const val TAG = "ChotuPost" }
}

/** The Cookie header for one utterance post. Pure, so the auth contract is testable. */
fun sessionCookieHeader(cookieValue: String): String = "$AUTH_COOKIE=$cookieValue"

/** F6 (#176): the server's `guestWindow` on an `open_table` response -> (table, maxSec). */
fun guestWindowOf(raw: JSONObject?): Pair<Int, Int>? {
    val gw = raw?.optJSONObject("guestWindow") ?: return null
    val table = gw.optInt("table", 0)
    val maxSec = gw.optInt("maxSec", 0)
    return if (table > 0 && maxSec > 0) table to maxSec else null
}
