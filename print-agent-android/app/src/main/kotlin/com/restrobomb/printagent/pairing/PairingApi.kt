package com.restrobomb.printagent.pairing

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

sealed class ClaimResult {
    data class Ok(val token: String, val serverUrl: String) : ClaimResult()
    data class Error(val statusCode: Int, val message: String) : ClaimResult()
}

class PairingApi {
    suspend fun claim(
        serverUrl: String,
        code: String,
        agentId: String,
        appVersion: String,
    ): ClaimResult = withContext(Dispatchers.IO) {
        val normalized = code.replace(Regex("[-\\s]"), "").uppercase()
        val url = URL("$serverUrl/api/v1/print-agent/pair/claim".trim())
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 10_000
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            val body = JSONObject().apply {
                put("code", normalized)
                put("agentId", agentId)
                put("platform", "android")
                put("appVersion", appVersion)
            }.toString()
            conn.outputStream.use { it.write(body.toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                .bufferedReader().use { it.readText() }
            if (code in 200..299) {
                val json = JSONObject(text)
                ClaimResult.Ok(
                    token = json.optString("token"),
                    serverUrl = json.optString("serverUrl", serverUrl.trimEnd('/')),
                )
            } else {
                val errorMsg = runCatching { JSONObject(text).optString("error") }.getOrNull() ?: text
                ClaimResult.Error(code, errorMsg)
            }
        } catch (t: Throwable) {
            ClaimResult.Error(0, t.message ?: "network_error")
        } finally {
            conn.disconnect()
        }
    }
}
