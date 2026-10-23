package com.restrobomb.staff

import org.json.JSONObject

/**
 * The JSON `window.RbStaff.getLocation()` returns. The page (client/src/services/
 * nativeBridge.js) treats anything without finite `lat` and `lng` as a failed fix, so
 * an error is `{"error":"..."}` and nothing more.
 */
internal object BridgeJson {
    fun location(lat: Double, lng: Double, accuracy: Float, isMock: Boolean): String =
        JSONObject()
            .put("lat", lat)
            .put("lng", lng)
            .put("accuracy", accuracy.toDouble())
            .put("isMock", isMock)
            .toString()

    fun error(message: String): String = JSONObject().put("error", message).toString()
}
