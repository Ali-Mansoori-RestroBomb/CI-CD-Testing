package com.restrobomb.kds

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import java.util.UUID

/** What a paired screen knows about itself. */
data class DeviceConfig(val token: String, val serverUrl: String, val deviceId: String)

private val Context.kdsDataStore by preferencesDataStore(name = "kds_device")

/**
 * Where the device token lives between launches.
 *
 * The token has no expiry — revocation from the dashboard is the only control —
 * so this file IS the pairing. Deleting it returns the TV to the pairing screen,
 * which is also the only way back from a revoked screen (see PairingActivity).
 *
 * `allowBackup="false"` in the manifest keeps it out of cloud backups: a
 * restored backup on a second TV would be a second screen nobody paired.
 *
 * Takes a [DataStore] rather than a Context so the real storage can be exercised
 * on the JVM against a temp file — see DeviceStoreTest.
 */
class DeviceStore(private val dataStore: DataStore<Preferences>) {

    constructor(context: Context) : this(context.applicationContext.kdsDataStore)

    private object Keys {
        val TOKEN = stringPreferencesKey("device_token")
        val SERVER_URL = stringPreferencesKey("server_url")
        val DEVICE_ID = stringPreferencesKey("device_id")
    }

    /**
     * This screen's stable identity, minted once and kept forever.
     *
     * Stability is what makes the claim idempotent: a TV that sends a claim, loses
     * the response and retries gets the SAME token back rather than becoming a
     * second device row (pairing.controller.js matches on claimedByAgentId).
     *
     * One atomic edit{} rather than read-then-write, so two concurrent callers
     * cannot mint two different ids — the same TOCTOU close the print agent's
     * PrefsStore.agentId() already makes.
     */
    suspend fun deviceId(): String {
        var result: String? = null
        dataStore.edit { prefs ->
            result = prefs[Keys.DEVICE_ID] ?: UUID.randomUUID().toString().also {
                prefs[Keys.DEVICE_ID] = it
            }
        }
        return result!!
    }

    /** The paired config, or null when this screen has not been paired yet. */
    suspend fun config(): DeviceConfig? {
        val prefs = dataStore.data.first()
        val token = prefs[Keys.TOKEN] ?: return null
        val url = prefs[Keys.SERVER_URL] ?: return null
        val id = prefs[Keys.DEVICE_ID] ?: return null
        return DeviceConfig(token, url, id)
    }

    suspend fun save(token: String, serverUrl: String) {
        dataStore.edit { prefs ->
            prefs[Keys.TOKEN] = token
            prefs[Keys.SERVER_URL] = serverUrl.trimEnd('/')
        }
    }

    /**
     * Unpair. Keeps DEVICE_ID: re-pairing the same physical screen should reuse
     * its identity rather than leave an orphan row behind in kdsDevices[].
     */
    suspend fun clear() {
        dataStore.edit { prefs ->
            prefs.remove(Keys.TOKEN)
            prefs.remove(Keys.SERVER_URL)
        }
    }
}
