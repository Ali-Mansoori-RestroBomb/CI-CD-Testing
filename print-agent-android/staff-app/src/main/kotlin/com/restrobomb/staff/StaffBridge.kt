package com.restrobomb.staff

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.TimeUnit

/**
 * Registered on the WebView as `RbStaff` (client/src/services/nativeBridge.js).
 *
 * `@JavascriptInterface` methods run on a WebView background thread, never the UI
 * thread, so blocking on the location task here (bounded) is safe and lets the page
 * call these synchronously.
 */
class StaffBridge(private val context: Context) {

    @JavascriptInterface
    fun getLocation(): String {
        val granted = ContextCompat.checkSelfPermission(
            context, Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) return BridgeJson.error("no_permission")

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

    @JavascriptInterface
    fun getPushToken(): String = StaffPush.token(context)

    private fun isMock(loc: Location): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) loc.isMock
        else @Suppress("DEPRECATION") loc.isFromMockProvider

    private companion object {
        const val LOCATION_WAIT_MS = 8_000L
    }
}
