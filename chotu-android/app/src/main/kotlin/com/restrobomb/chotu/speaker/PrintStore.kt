package com.restrobomb.chotu.speaker

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Voiceprints enrolled ON THIS PHONE, per person, per channel. Kept locally (as
 * well as uploaded) because identification compares against exactly these: they
 * are guaranteed to share this phone's audio path.
 */
class PrintStore(context: Context) {
    private val prefs = context.getSharedPreferences("chotu_prints", Context.MODE_PRIVATE)

    fun all(): Map<String, List<Print>> = decode(prefs.getString(KEY, null))

    /** One print per person per channel: a re-enrolment replaces it. */
    fun put(staffId: String, print: Print) {
        val next = all().toMutableMap()
        next[staffId] = (next[staffId].orEmpty().filterNot { it.channel == print.channel }) + print
        prefs.edit().putString(KEY, encode(next)).apply()
    }

    fun remove(staffId: String) {
        prefs.edit().putString(KEY, encode(all() - staffId)).apply()
    }

    companion object {
        private const val KEY = "prints"

        fun encode(m: Map<String, List<Print>>): String = JSONObject().apply {
            m.forEach { (id, list) ->
                put(id, JSONArray().apply {
                    list.forEach { p ->
                        put(JSONObject().put("channel", p.channel)
                            .put("v", JSONArray().apply { p.vector.forEach { put(it.toDouble()) } }))
                    }
                })
            }
        }.toString()

        fun decode(raw: String?): Map<String, List<Print>> = runCatching {
            val o = JSONObject(raw ?: return emptyMap())
            o.keys().asSequence().associateWith { id ->
                val arr = o.getJSONArray(id)
                (0 until arr.length()).map { i ->
                    val p = arr.getJSONObject(i)
                    val v = p.getJSONArray("v")
                    Print(p.getString("channel"), FloatArray(v.length()) { v.getDouble(it).toFloat() })
                }
            }
        }.getOrDefault(emptyMap())
    }
}
