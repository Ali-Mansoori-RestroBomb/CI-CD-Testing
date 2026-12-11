package com.restrobomb.staff

import android.Manifest
import android.os.Build

/** The runtime permissions the shell asks for. Pure so it can be unit-tested. */
internal object Permissions {
    /**
     * FINE and COARSE are requested together: from Android 12 the user may grant only
     * approximate location, and a target-34 app that asks for FINE alone is not shown
     * the grant at all.
     */
    fun wanted(sdkInt: Int): List<String> {
        val list = mutableListOf(
            Manifest.permission.CAMERA,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        )
        if (sdkInt >= Build.VERSION_CODES.TIRAMISU) list += Manifest.permission.POST_NOTIFICATIONS
        return list
    }

    val location = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
}
