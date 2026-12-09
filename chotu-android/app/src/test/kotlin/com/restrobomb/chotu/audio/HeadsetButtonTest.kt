package com.restrobomb.chotu.audio

import android.view.KeyEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HeadsetButtonTest {
    @Test
    fun aWiredOrBluetoothPressCounts() {
        for (key in listOf(KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)) {
            assertTrue("$key", isPushToTalkKey(key, KeyEvent.ACTION_DOWN, 0))
        }
    }

    @Test
    fun theReleaseIsNotASecondPress() {
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.ACTION_UP, 0))
    }

    @Test
    fun holdingItDownIsOnePress() {
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.ACTION_DOWN, 1))
    }

    @Test
    fun whatEarbudsSendByThemselvesIsNotAPress() {
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.ACTION_DOWN, 0))
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.ACTION_DOWN, 0))
    }

    @Test
    fun otherKeysAreLeftAlone() {
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.ACTION_DOWN, 0))
        assertFalse(isPushToTalkKey(KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.ACTION_DOWN, 0))
    }
}
