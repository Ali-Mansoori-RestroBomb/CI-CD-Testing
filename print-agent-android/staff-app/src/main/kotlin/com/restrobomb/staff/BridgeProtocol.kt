package com.restrobomb.staff

import org.json.JSONObject

/**
 * The page <-> shell message format (client/src/services/nativeBridge.js).
 * Request `{id, type}`; reply `{id, result}` where `result` is a string: location
 * JSON ([BridgeJson]) or the push token.
 */
internal object BridgeProtocol {
    data class Request(val id: Int, val type: String)

    fun parse(raw: String?): Request? = try {
        val j = JSONObject(raw ?: return null)
        if (!j.has("id") || !j.has("type")) null else Request(j.getInt("id"), j.getString("type"))
    } catch (_: Throwable) {
        null
    }

    fun reply(id: Int, result: String): String =
        JSONObject().put("id", id).put("result", result).toString()
}
