package com.restrobomb.staff

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.core.content.ContextCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * `window.RbStaff`, installed as a WebMessageListener restricted to the server origin
 * (a global addJavascriptInterface would be reachable by any frame or navigated-to
 * page). Where the WebView does not support it the bridge is simply not installed and
 * location fails closed: the page has no browser-geolocation fallback, posts with no
 * coordinates, and the server refuses the mark as no_location.
 *
 * Messages arrive on the UI thread; work (a bounded location wait) runs on [worker],
 * and the reply is posted back on the main looper — JavaScriptReplyProxy must be used
 * on the thread the message arrived on.
 */
class StaffBridge(
    private val context: Context,
    private val serverUrl: String,
    /** Called (any thread) when a location request finds no permission. */
    private val onLocationPermissionNeeded: () -> Unit,
) {
    private val worker = Executors.newCachedThreadPool()
    private val mainHandler = Handler(Looper.getMainLooper())

    /** @return false when the WebView cannot scope the bridge, in which case nothing is exposed. */
    fun install(webView: WebView): Boolean {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false
        val origin = serverUrl.trimEnd('/')
        WebViewCompat.addWebMessageListener(webView, BRIDGE_NAME, setOf(origin)) {
            _, message, sourceOrigin, isMainFrame, reply ->
            onMessage(message, sourceOrigin, isMainFrame, reply)
        }
        return true
    }

    private fun onMessage(message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, reply: JavaScriptReplyProxy) {
        // The origin allow-list already filtered; these are belt and braces.
        if (!isMainFrame || !UrlPolicy.isServerOrigin(sourceOrigin.toString(), serverUrl)) return
        val request = BridgeProtocol.parse(message.data) ?: return
        worker.execute {
            val result = when (request.type) {
                "getLocation" -> getLocation()
                "getPushToken" -> StaffPush.token(context)
                else -> return@execute
            }
            val payload = BridgeProtocol.reply(request.id, result)
            mainHandler.post { reply.postMessage(payload) }
        }
    }

    private fun getLocation(): String {
        val granted = Permissions.location.any {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }
        if (!granted) {
            onLocationPermissionNeeded()
            return BridgeJson.error("no_permission")
        }

        val cts = CancellationTokenSource()
        return try {
            val request = CurrentLocationRequest.Builder()
                .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
                .setDurationMillis(LOCATION_WAIT_MS)
                .setMaxUpdateAgeMillis(0)
                .build()
            val task = LocationServices.getFusedLocationProviderClient(context)
                .getCurrentLocation(request, cts.token)
            val loc: Location? = Tasks.await(task, LOCATION_WAIT_MS, TimeUnit.MILLISECONDS)
            if (loc == null) BridgeJson.error("no_fix")
            else BridgeJson.location(loc.latitude, loc.longitude, loc.accuracy, isMock(loc))
        } catch (_: Throwable) {
            cts.cancel()
            BridgeJson.error("no_fix")
        }
    }

    private fun isMock(loc: Location): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) loc.isMock
        else @Suppress("DEPRECATION") loc.isFromMockProvider

    private companion object {
        const val BRIDGE_NAME = "RbStaff"
        const val LOCATION_WAIT_MS = 8_000L
    }
}
