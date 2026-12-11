package com.restrobomb.chotu.audio

import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.util.Log

/** Where a person wants Chotu to speak. Set per PERSON on the dashboard, not per phone. */
enum class VoiceOutput(val wire: String) {
    AUTO("auto"), EARPIECE("earpiece"), SPEAKER("speaker");

    companion object {
        fun parse(v: String?): VoiceOutput = values().firstOrNull { it.wire == v } ?: AUTO
    }
}

/** What the audio path should do. */
data class Route(val useHeadset: Boolean, val loudspeaker: Boolean)

/**
 * Pure: the choice × whether an earpiece is linked → the route.
 *
 *  AUTO     headset → earpiece; none → LOUDSPEAKER (the call speaker was
 *           inaudible on a counter, which is where "no earpiece" happens)
 *  EARPIECE headset → earpiece; none → call speaker (private, never broadcast)
 *  SPEAKER  always loudspeaker + phone mic, headset or not (solo counter)
 */
fun planRoute(pref: VoiceOutput, headsetLinked: Boolean): Route = when (pref) {
    VoiceOutput.SPEAKER -> Route(useHeadset = false, loudspeaker = true)
    VoiceOutput.AUTO -> if (headsetLinked) Route(true, false) else Route(false, true)
    VoiceOutput.EARPIECE -> if (headsetLinked) Route(true, false) else Route(false, false)
}

/** Points voice-communication audio at the loudspeaker, or hands routing back. */
object Loudspeaker {
    fun set(audioManager: AudioManager, on: Boolean) {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (on) {
                    val speaker = audioManager.availableCommunicationDevices
                        .firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                    if (speaker != null) audioManager.setCommunicationDevice(speaker)
                } else {
                    audioManager.clearCommunicationDevice()
                }
            } else {
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = on
            }
        }.onFailure { Log.w("ChotuRoute", "loudspeaker=$on failed: ${it.message}") }
    }
}
