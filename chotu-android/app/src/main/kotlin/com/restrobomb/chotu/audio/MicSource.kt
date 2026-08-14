package com.restrobomb.chotu.audio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Log
import kotlin.concurrent.thread

/**
 * Pulls PCM frames off the Bluetooth headset mic.
 *
 * Device-only and deliberately thin — everything worth testing (windowing,
 * firing policy, addressing) lives in classes that never touch AudioRecord.
 *
 * Records at [MODEL_SAMPLE_RATE] and lets the platform resample a narrowband SCO
 * link up for us, so the model always receives the 16 kHz it was trained on.
 * VOICE_RECOGNITION is the right source here: unlike VOICE_COMMUNICATION it does
 * not apply echo cancellation and aggressive AGC, which chew up exactly the
 * signal a wake model needs.
 */
class MicSource(
    private val sampleRate: Int = MODEL_SAMPLE_RATE,
    private val onFrame: (FloatArray) -> Unit,
    private val onError: (String) -> Unit = {},
) {
    private var record: AudioRecord? = null
    @Volatile private var running = false

    @SuppressLint("MissingPermission") // RECORD_AUDIO is requested before the service starts
    fun start() {
        if (running) return
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuf <= 0) {
            onError("microphone unavailable")
            return
        }
        // Four frames of headroom: an under-sized buffer drops audio mid-phrase,
        // which reads as the wake word simply not working.
        val bufSize = maxOf(minBuf * 4, FRAME_SAMPLES * 2 * 4)
        val rec = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufSize,
            )
        } catch (e: Exception) {
            onError("cannot open mic: ${e.message}")
            return
        }
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            onError("mic failed to initialise — is the headset connected?")
            rec.release()
            return
        }

        record = rec
        running = true
        rec.startRecording()
        thread(name = "chotu-mic", isDaemon = true) {
            val shorts = ShortArray(FRAME_SAMPLES)
            val floats = FloatArray(FRAME_SAMPLES)
            while (running) {
                val n = rec.read(shorts, 0, shorts.size)
                if (n <= 0) continue
                for (i in 0 until n) floats[i] = shorts[i] / 32768f
                onFrame(if (n == FRAME_SAMPLES) floats else floats.copyOf(n))
            }
        }
        Log.i(TAG, "mic started at $sampleRate Hz")
    }

    fun stop() {
        running = false
        runCatching { record?.stop() }
        runCatching { record?.release() }
        record = null
    }

    companion object {
        private const val TAG = "ChotuMic"
        /** ~64 ms at 16 kHz — small enough to react quickly, large enough to be cheap. */
        const val FRAME_SAMPLES = 1024
    }
}
