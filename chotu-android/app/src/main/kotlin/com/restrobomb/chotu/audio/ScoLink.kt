package com.restrobomb.chotu.audio

import android.bluetooth.BluetoothHeadset
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.util.Log

/** The rate the wake model was trained at, and therefore the rate it is always fed. */
const val MODEL_SAMPLE_RATE = 16000

/**
 * Which Bluetooth speech codec the headset actually negotiated.
 *
 * Classic HFP (CVSD) is 8 kHz; mSBC is 16 kHz, which is what the wake model was
 * trained on. Narrowband is a DEGRADATION, not a failure — gen_data.band_limit
 * teaches the model both bandwidths — so this is reported and logged, never used
 * to refuse service. Spec sheets lie about this, so the field is the only
 * reliable source of truth for which units really do mSBC.
 */
enum class Band(val usable: Boolean, val label: String) {
    NARROW_8K(true, "8 kHz narrowband (CVSD)"),
    WIDE_16K(true, "16 kHz wideband (mSBC)"),
    UNKNOWN(true, "unknown rate"),
}

fun classifyRate(hz: Int): Band = when (hz) {
    8000 -> Band.NARROW_8K
    16000 -> Band.WIDE_16K
    else -> Band.UNKNOWN
}

/** An 8 kHz link must be resampled up before the model sees it. */
fun needsUpsample(band: Band): Boolean = band == Band.NARROW_8K

sealed class ScoState {
    object Off : ScoState()
    object Connecting : ScoState()
    data class On(val sampleRateHz: Int, val band: Band) : ScoState()
    data class Failed(val reason: String) : ScoState()
}

/**
 * Owns the Bluetooth SCO link — the headset MIC path.
 *
 * SCO is exclusive: while it is open, phone calls and other apps fight us for
 * audio, so it is released cleanly rather than held blindly. Holding it open is
 * also what these headsets rate as "talk time", typically 5-8h against a 10-12h
 * shift — a cost accepted deliberately when always-on wake was chosen.
 */
class ScoLink(
    private val context: Context,
    private val audioManager: AudioManager,
    private val onState: (ScoState) -> Unit = {},
) {
    private var receiver: BroadcastReceiver? = null

    fun acquire() {
        onState(ScoState.Connecting)
        receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                val state = intent?.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1)
                when (state) {
                    AudioManager.SCO_AUDIO_STATE_CONNECTED -> reportConnected()
                    AudioManager.SCO_AUDIO_STATE_DISCONNECTED -> onState(ScoState.Off)
                    AudioManager.SCO_AUDIO_STATE_ERROR ->
                        onState(ScoState.Failed("SCO error — is the headset paired?"))
                }
            }
        }
        context.registerReceiver(
            receiver,
            IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED),
        )
        @Suppress("DEPRECATION")
        audioManager.startBluetoothSco()
        @Suppress("DEPRECATION")
        audioManager.isBluetoothScoOn = true
    }

    private fun reportConnected() {
        val rate = negotiatedRate()
        val band = classifyRate(rate)
        // Logged on every connect so a pilot can tell, per headset, what it really
        // negotiated rather than trusting the listing.
        Log.i(TAG, "SCO connected at ${band.label} (${rate} Hz)")
        onState(ScoState.On(rate, band))
    }

    /**
     * Android exposes no direct "what did HFP negotiate" API. The wideband flag on
     * BluetoothHeadset is the closest signal; absent it we assume narrowband, which
     * is the conservative reading — it means we upsample when we might not need to,
     * rather than feeding the model audio at the wrong rate.
     */
    private fun negotiatedRate(): Int = try {
        val prop = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)
        when {
            audioManager.isBluetoothScoOn && prop?.toIntOrNull() == 16000 -> 16000
            else -> 8000
        }
    } catch (_: Exception) {
        8000
    }

    fun release() {
        receiver?.let { runCatching { context.unregisterReceiver(it) } }
        receiver = null
        @Suppress("DEPRECATION")
        audioManager.isBluetoothScoOn = false
        @Suppress("DEPRECATION")
        audioManager.stopBluetoothSco()
        onState(ScoState.Off)
    }

    private companion object {
        const val TAG = "ChotuSco"

        @Suppress("unused")
        val HEADSET_PROFILE = BluetoothHeadset.STATE_CONNECTED
    }
}
