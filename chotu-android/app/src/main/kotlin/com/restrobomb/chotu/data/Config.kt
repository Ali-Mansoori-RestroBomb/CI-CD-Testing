package com.restrobomb.chotu.data

import android.content.Context
import java.util.UUID

/**
 * Where Chotu points and who it is.
 *
 * Server URL is stored rather than compiled in, so the same APK can be aimed at a
 * laptop over `adb reverse`, a staging box, or production without a rebuild —
 * which is the difference between testing at the store and driving back to change
 * a constant.
 */
class Config(context: Context) {

    private val prefs = context.getSharedPreferences("chotu", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString(KEY_SERVER, DEFAULT_SERVER) ?: DEFAULT_SERVER
        set(v) = prefs.edit().putString(KEY_SERVER, v.trimEnd('/')).apply()

    var token: String
        get() = prefs.getString(KEY_TOKEN, "") ?: ""
        set(v) = prefs.edit().putString(KEY_TOKEN, v).apply()

    var restaurantId: String
        get() = prefs.getString(KEY_RID, "") ?: ""
        set(v) = prefs.edit().putString(KEY_RID, v).apply()

    /** Where Chotu speaks for whoever is logged in; pushed from the server on register. */
    var voiceOutput: String
        get() = prefs.getString(KEY_OUTPUT, "auto") ?: "auto"
        set(v) = prefs.edit().putString(KEY_OUTPUT, v).apply()

    /** Who is signed into the dashboard WebView right now — their live cookie is the freshest. */
    var webPersonId: String
        get() = prefs.getString(KEY_WEB_PERSON, "") ?: ""
        set(v) = prefs.edit().putString(KEY_WEB_PERSON, v).apply()

    var stationName: String?
        get() = prefs.getString(KEY_STATION, null)
        set(v) = prefs.edit().putString(KEY_STATION, v).apply()

    /**
     * Stable per-install id. The server keys one StaffVoiceSession per
     * (staffId, deviceId), so this must survive restarts or a single phone would
     * accumulate sessions and Chotu would whisper into dead rooms.
     */
    val deviceId: String
        get() = prefs.getString(KEY_DEVICE, null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString(KEY_DEVICE, it).apply()
        }

    val isConfigured: Boolean
        get() = token.isNotEmpty() && restaurantId.isNotEmpty()

    private companion object {
        const val KEY_SERVER = "serverUrl"
        const val KEY_TOKEN = "token"
        const val KEY_RID = "restaurantId"
        const val KEY_STATION = "stationName"
        const val KEY_DEVICE = "deviceId"
        const val KEY_OUTPUT = "voiceOutput"
        const val KEY_WEB_PERSON = "webPersonId"

        // `adb reverse tcp:5173 tcp:5173` makes the phone's localhost the laptop's,
        // which works over USB with no shared wifi and no LAN IP to chase. 5173 is
        // the dashboard dev server, which proxies /api and /socket.io to the API —
        // the WebView needs the PAGE, so pointing at the bare API port shows nothing.
        const val DEFAULT_SERVER = "http://127.0.0.1:5173"
    }
}
