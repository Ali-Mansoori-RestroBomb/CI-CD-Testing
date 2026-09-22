package com.restrobomb.chotu.audio

import android.bluetooth.BluetoothHeadset
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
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
    /** No earpiece link: none connected, or it dropped. Not fatal — the phone mic still works. */
    object NoHeadset : ScoState()
    data class Failed(val reason: String) : ScoState()
}

/**
 * How long to wait for the earpiece link before falling back to the phone mic.
 * A connected headset opens SCO in 1-3 s; without one Android never answers at
 * all, and waiting forever left Chotu idle with no word why.
 */
const val SCO_CONNECT_TIMEOUT_MS = 8_000L

/** Pure: has the link had its chance? */
fun scoTimedOut(startedAtMs: Long, nowMs: Long, connected: Boolean, timeoutMs: Long = SCO_CONNECT_TIMEOUT_MS): Boolean =
    !connected && nowMs - startedAtMs >= timeoutMs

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
    private val main = Handler(Looper.getMainLooper())
    private var connected = false
    private var startedAtMs = 0L
    private val timeout = Runnable {
        if (scoTimedOut(startedAtMs, System.currentTimeMillis(), connected)) {
            Log.i(TAG, "no earpiece link after ${SCO_CONNECT_TIMEOUT_MS} ms — falling back to the phone mic")
            onState(ScoState.NoHeadset)
        }
    }

    fun acquire() {
        onState(ScoState.Connecting)
        receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                when (intent?.action) {
                    AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED ->
                        when (intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1)) {
                            AudioManager.SCO_AUDIO_STATE_CONNECTED -> reportConnected()
                            // Android also sends DISCONNECTED as the sticky state the
                            // moment we register; only a drop AFTER a connect means the
                            // earpiece went away.
                            AudioManager.SCO_AUDIO_STATE_DISCONNECTED -> if (connected) {
                                connected = false
                                Log.i(TAG, "earpiece link dropped — back to the phone mic")
                                onState(ScoState.NoHeadset)
                            }
                            AudioManager.SCO_AUDIO_STATE_ERROR -> onState(ScoState.NoHeadset)
                        }
                    // An earpiece turned on or paired after we started: SCO does not
                    // come up by itself, so ask again.
                    BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED ->
                        if (intent.getIntExtra(BluetoothHeadset.EXTRA_STATE, -1) == BluetoothHeadset.STATE_CONNECTED) {
                            Log.i(TAG, "earpiece connected — opening the link")
                            startSco()
                        }
                }
            }
        }
        context.registerReceiver(
            receiver,
            IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED).apply {
                addAction(BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED)
            },
        )
        startSco()
    }

    private fun startSco() {
        startedAtMs = System.currentTimeMillis()
        main.removeCallbacks(timeout)
        main.postDelayed(timeout, SCO_CONNECT_TIMEOUT_MS)
        runCatching {
            @Suppress("DEPRECATION")
            audioManager.startBluetoothSco()
            @Suppress("DEPRECATION")
            audioManager.isBluetoothScoOn = true
        }.onFailure { Log.w(TAG, "startBluetoothSco failed: ${it.message}") }
    }

    private fun reportConnected() {
        val rate = negotiatedRate()
        val band = classifyRate(rate)
        // Logged on every connect so a pilot can tell, per headset, what it really
        // negotiated rather than trusting the listing.
        // A GUESS from the output rate — BandProbe measures the real band from speech.
        Log.i(TAG, "SCO connected (guessed ${band.label}; measuring from speech)")
        connected = true
        main.removeCallbacks(timeout)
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
        main.removeCallbacks(timeout)
        connected = false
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
    }
}
