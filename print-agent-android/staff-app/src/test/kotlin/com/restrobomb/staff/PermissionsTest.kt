package com.restrobomb.staff

import android.Manifest
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PermissionsTest {
    @Test fun `fine and coarse location are requested together`() {
        val w = Permissions.wanted(34)
        assertTrue(Manifest.permission.ACCESS_FINE_LOCATION in w)
        assertTrue(Manifest.permission.ACCESS_COARSE_LOCATION in w)
        assertTrue(Manifest.permission.CAMERA in w)
    }

    @Test fun `notifications only from api 33`() {
        assertTrue(Manifest.permission.POST_NOTIFICATIONS in Permissions.wanted(33))
        assertFalse(Manifest.permission.POST_NOTIFICATIONS in Permissions.wanted(32))
    }
}
