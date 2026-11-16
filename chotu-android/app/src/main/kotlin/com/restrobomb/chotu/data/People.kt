package com.restrobomb.chotu.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * One person checked in on this phone, holding their OWN login.
 *
 * Keeping each person's own `rb_auth` is what lets one phone carry several
 * people without new server trust rules: each gets their own socket and voice
 * session, and an answer is posted with the cookie of whoever spoke, so the
 * server credits the right person exactly as it does for a single user.
 */
data class Person(
    val staffId: String,
    val restaurantId: String,
    val name: String,
    val cookie: String,
)

/**
 * Pure: the roster after [p] checks in. The same person again refreshes their
 * login (a re-login mints a new cookie); a login for a DIFFERENT restaurant
 * replaces everyone — one phone serves one outlet.
 */
fun rosterAfterCheckIn(roster: List<Person>, p: Person): List<Person> {
    val sameShop = roster.filter { it.restaurantId == p.restaurantId }
    return sameShop.filterNot { it.staffId == p.staffId } + p
}

/** Pure: the roster after [staffId] checks out. */
fun rosterAfterCheckOut(roster: List<Person>, staffId: String): List<Person> =
    roster.filterNot { it.staffId == staffId }

/**
 * Stored in the app's private prefs — the same protection the WebView gives its
 * own copy of the same cookie, so this adds no new exposure.
 */
class PeopleStore(context: Context) {
    private val prefs = context.getSharedPreferences("chotu_people", Context.MODE_PRIVATE)

    fun all(): List<Person> = decode(prefs.getString(KEY, null))

    fun checkIn(p: Person): List<Person> = rosterAfterCheckIn(all(), p).also(::save)

    fun checkOut(staffId: String): List<Person> = rosterAfterCheckOut(all(), staffId).also(::save)

    private fun save(list: List<Person>) {
        prefs.edit().putString(KEY, encode(list)).apply()
    }

    companion object {
        private const val KEY = "roster"

        fun encode(list: List<Person>): String = JSONArray().apply {
            list.forEach {
                put(JSONObject().put("staffId", it.staffId).put("restaurantId", it.restaurantId)
                    .put("name", it.name).put("cookie", it.cookie))
            }
        }.toString()

        fun decode(raw: String?): List<Person> = runCatching {
            val arr = JSONArray(raw ?: return emptyList())
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                Person(o.getString("staffId"), o.getString("restaurantId"), o.optString("name"), o.getString("cookie"))
            }
        }.getOrDefault(emptyList())
    }
}
