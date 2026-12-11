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
                    // Always use the URL the operator typed during pairing — the server's
                    // optional `serverUrl` echo field can point at a stale fallback host
                    // (e.g. when neither PUBLIC_API_BASE_URL nor API_BASE_URL is set on
                    // the cloud server, pairing.controller.js falls back to the hardcoded
                    // `https://api.restrobomb.com` whose wildcard cert is unmaintained).
                    // Trusting the operator's typed URL protects against that misconfig
                    // and matches what the Windows EXE already does (it persists its own
                    // configured serverUrl, not the pair response field).
                    serverUrl = serverUrl.trimEnd('/'),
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
