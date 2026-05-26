package com.restrobomb.printagent.data

import android.content.Context
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import java.util.UUID

private val Context.dataStore by preferencesDataStore(name = "print_agent_prefs")

class PrefsStore(private val context: Context) {
    private object Keys {
        val AGENT_TOKEN = stringPreferencesKey("agent_token")
        val SERVER_URL = stringPreferencesKey("server_url")
        val AGENT_ID = stringPreferencesKey("agent_id")
        val PRINTER_MAC = stringPreferencesKey("printer_mac")
        val PRINTER_NAME = stringPreferencesKey("printer_name")
        val PRINTER_KIND = stringPreferencesKey("printer_kind")
    }

    suspend fun agentId(): String {
        // Single atomic edit{} closes the TOCTOU race: two concurrent callers that both
        // observe a missing key would otherwise each write a different UUID, with the
        // second persisting a value that differs from what the first caller returned.
        var result: String? = null
        context.dataStore.edit { prefs ->
            result = prefs[Keys.AGENT_ID] ?: UUID.randomUUID().toString().also {
                prefs[Keys.AGENT_ID] = it
            }
        }
        return result!!
    }

    fun agentConfig(): Flow<AgentConfig?> = context.dataStore.data.map { prefs ->
        val token = prefs[Keys.AGENT_TOKEN] ?: return@map null
        val url = prefs[Keys.SERVER_URL] ?: return@map null
        val id = prefs[Keys.AGENT_ID] ?: return@map null
        AgentConfig(token, url, id)
    }

    suspend fun saveAgentConfig(token: String, serverUrl: String) {
        context.dataStore.edit { prefs ->
            prefs[Keys.AGENT_TOKEN] = token
            prefs[Keys.SERVER_URL] = serverUrl.trimEnd('/')
        }
    }

    suspend fun clearAgentConfig() {
        context.dataStore.edit { prefs ->
            prefs.remove(Keys.AGENT_TOKEN)
            prefs.remove(Keys.SERVER_URL)
            prefs.remove(Keys.PRINTER_MAC)
            prefs.remove(Keys.PRINTER_NAME)
            prefs.remove(Keys.PRINTER_KIND)
        }
    }

    fun printerConfig(): Flow<PrinterConfig?> = context.dataStore.data.map { prefs ->
        val mac = prefs[Keys.PRINTER_MAC] ?: return@map null
        val name = prefs[Keys.PRINTER_NAME] ?: return@map null
        val kindStr = prefs[Keys.PRINTER_KIND] ?: return@map null
        val kind = runCatching { PrinterKind.valueOf(kindStr) }.getOrNull() ?: return@map null
        PrinterConfig(mac, name, kind)
    }

    suspend fun savePrinter(mac: String, name: String, kind: PrinterKind) {
        context.dataStore.edit { prefs ->
            prefs[Keys.PRINTER_MAC] = mac
            prefs[Keys.PRINTER_NAME] = name
            prefs[Keys.PRINTER_KIND] = kind.name
        }
    }
}
