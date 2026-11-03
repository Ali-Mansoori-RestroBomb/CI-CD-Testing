package com.restrobomb.chotu.audio

import android.content.Context
import android.content.Intent
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.view.KeyEvent

/**
 * The earpiece button, as a way to get Chotu's attention (#161). The wake word's fallback:
 * if it misses in a loud kitchen, a captain can press instead of saying "Suno Chotu", with
 * the phone locked and in a pocket.
 *
 * A wired earpiece sends HEADSETHOOK and a Bluetooth one usually sends PLAY_PAUSE. Plain
 * PLAY and PAUSE are left out on purpose: earbuds send those by themselves when taken out
 * or put back in, and a press here opens the mic to the order. If a real earpiece turns out
 * to send them for its button, the log line in [HeadsetButton] names the key to add.
 *
 * The first press only: holding the button repeats, and the release is not a second press.
 */
fun isPushToTalkKey(keyCode: Int, action: Int, repeatCount: Int): Boolean {
    if (action != KeyEvent.ACTION_DOWN || repeatCount != 0) return false
    return keyCode == KeyEvent.KEYCODE_HEADSETHOOK || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
}

/**
 * A media session is what Android hands button presses to while the app is in the
 * background and the screen is locked. It reports itself as playing because that is what
 * puts it first in line for the button; while Chotu is on, the button belongs to Chotu.
 */
class HeadsetButton(context: Context, onPress: () -> Unit) {
    private val session = MediaSession(context, "ChotuHeadsetButton").apply {
        setCallback(object : MediaSession.Callback() {
            override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
                @Suppress("DEPRECATION")
                val event = mediaButtonIntent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return false
                val counts = isPushToTalkKey(event.keyCode, event.action, event.repeatCount)
                if (event.action == KeyEvent.ACTION_DOWN) {
                    android.util.Log.i("ChotuHeadset", "${KeyEvent.keyCodeToString(event.keyCode)} repeat=${event.repeatCount} counts=$counts")
                }
                if (counts) onPress()
                return true
            }
        })
        setPlaybackState(
            PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE)
                .setState(PlaybackState.STATE_PLAYING, 0L, 0f)
                .build(),
        )
        isActive = true
    }

    fun release() {
        session.isActive = false
        session.release()
    }
}
