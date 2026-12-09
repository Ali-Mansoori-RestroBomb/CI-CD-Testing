package com.restrobomb.posshell

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first

/**
 * Everything this till knows about where to point itself.
 *
 * @param serverUrl        the cloud origin. Always present — falls back to
 *                         BuildConfig.DEFAULT_SERVER_URL.
 * @param hubHandoffUrl    the last handoff URL the WEB APP handed us, verbatim,
 *                         or null if this till has never been told about a hub.
 * @param lastHubFailureAt epoch millis of the last hub probe that did not answer,
 *                         or 0.
 */
data class ShellConfig(
    val serverUrl: String,
    val hubHandoffUrl: String?,
    val lastHubFailureAt: Long,
)

private val Context.posShellDataStore by preferencesDataStore(name = "pos_shell")

/**
 * Where the till's addresses live between launches.
 *
 * Mirrors tv-kds's DeviceStore: a [DataStore] rather than a Context, so the real
 * storage can be exercised on the JVM against a temp file (ShellStoreTest).
 *
 * `allowBackup="false"` in the manifest keeps this out of cloud backups. It holds
 * no credential — the POS authenticates by staff login inside the web page, which
 * is why this shell has no pairing token at all — but a restored backup would put
 * one shop's hub address onto another shop's tablet, and that tablet would then
 * probe a machine on a LAN it has no business touching.
 *
 * ### On `hubHandoffUrl` rather than `hubUrl`
 *
 * The plan calls this field "hubUrl". It is named for what it actually contains:
 * the complete handoff URL — origin, path AND `#rbhandoff=` fragment — exactly as
 * `window.__RB_HUB_HANDOFF__()` produced it in the page. The shell never builds
 * that string and never takes it apart; the web app
 * (client/src/services/hubSwitch.js) is the single source of truth for both the
 * address and the fragment format, for the reason tv-kds/BoardUrl.kt spells out:
 * a second copy of a URL format in Kotlin drifts, and nothing at runtime says so.
 *
 * The probe in HubProbe.kt does need an ORIGIN to hit /health, and it derives one
 * by parsing this string. Parsing an origin off a URL is not a second copy of the
 * format — the fragment stays opaque.
 */
class ShellStore(
    private val dataStore: DataStore<Preferences>,
    private val defaultServerUrl: String = BuildConfig.DEFAULT_SERVER_URL,
) {

    constructor(context: Context) : this(context.applicationContext.posShellDataStore)

    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val HUB_HANDOFF_URL = stringPreferencesKey("hub_handoff_url")
        val LAST_HUB_FAILURE_AT = longPreferencesKey("last_hub_failure_at")
    }

    /** The cloud origin to load. Never null: falls back to the build's default. */
    suspend fun serverUrl(): String =
        dataStore.data.first()[Keys.SERVER_URL] ?: defaultServerUrl

    /**
     * Store an operator-entered origin.
     *
     * Blank input REMOVES the override rather than storing an empty string, so
     * clearing the box and pressing Save is the way back to the shipped default.
     * Without that there is no route back short of clearing app data, which on a
     * counter tablet means someone with a manual.
     */
    suspend fun saveServerUrl(url: String) {
        val cleaned = url.trim().trimEnd('/')
        dataStore.edit { prefs ->
            if (cleaned.isEmpty()) prefs.remove(Keys.SERVER_URL) else prefs[Keys.SERVER_URL] = cleaned
        }
    }

    /** The last handoff URL the page gave us, verbatim, or null. */
    suspend fun hubHandoffUrl(): String? = dataStore.data.first()[Keys.HUB_HANDOFF_URL]

    /**
     * Remember (or forget) the handoff URL.
     *
     * Null erases it. That matters: the bridge returns null once the owner
     * undesignates a hub, and a shell that treated null as "no news" would keep a
     * dead address and, on the next outage, probe a machine that is no longer the
     * shop's hub.
     *
     * Stored with no cleaning at all. See the class note — this string belongs to
     * the web app.
     */
    suspend fun saveHubHandoffUrl(url: String?) {
        dataStore.edit { prefs ->
            if (url == null) prefs.remove(Keys.HUB_HANDOFF_URL) else prefs[Keys.HUB_HANDOFF_URL] = url
        }
    }

    /** Epoch millis of the last hub probe that did not answer, or 0. */
    suspend fun lastHubFailureAt(): Long = dataStore.data.first()[Keys.LAST_HUB_FAILURE_AT] ?: 0L

    suspend fun recordHubFailure(at: Long) {
        dataStore.edit { it[Keys.LAST_HUB_FAILURE_AT] = at }
    }

    suspend fun clearHubFailure() {
        dataStore.edit { it.remove(Keys.LAST_HUB_FAILURE_AT) }
    }

    /**
     * All three in one read.
     *
     * The failure path calls this, and every extra suspension point there is
     * another chance to be cancelled between two values that have to agree.
     */
    suspend fun config(): ShellConfig {
        val prefs = dataStore.data.first()
        return ShellConfig(
            serverUrl = prefs[Keys.SERVER_URL] ?: defaultServerUrl,
            hubHandoffUrl = prefs[Keys.HUB_HANDOFF_URL],
            lastHubFailureAt = prefs[Keys.LAST_HUB_FAILURE_AT] ?: 0L,
        )
    }
}
