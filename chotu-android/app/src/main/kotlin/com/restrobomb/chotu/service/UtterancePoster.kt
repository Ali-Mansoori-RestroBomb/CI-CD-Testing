package com.restrobomb.chotu.service

import android.util.Log
import com.restrobomb.chotu.audio.MODEL_SAMPLE_RATE
import com.restrobomb.chotu.audio.encodeWav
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
    private val token: String,
    private val restaurantId: String,
    private val timeoutMs: Int = 10_000,
) {
    fun post(pcm: FloatArray): VoiceAction? {
        val wav = encodeWav(pcm, MODEL_SAMPLE_RATE)
        val url = URL("$baseUrl/api/v1/restaurants/$restaurantId/pos/voice/utterance")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("Content-Type", "audio/wav")
            setRequestProperty("Authorization", "Bearer $token")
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
