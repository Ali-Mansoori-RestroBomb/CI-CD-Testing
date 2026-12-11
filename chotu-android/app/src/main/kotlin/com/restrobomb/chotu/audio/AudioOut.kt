package com.restrobomb.chotu.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.util.Base64
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Plays a WAV into the Bluetooth earpiece.
 *
 * The routing matters more than the playback. USAGE_VOICE_COMMUNICATION is what
 * sends audio down the open SCO link; without it Android happily plays Chotu out
 * of the phone's loudspeaker — from inside an apron, in a kitchen, where nobody
 * hears it and the guest at the next table does.
 *
 * Blocking on purpose: the caller (Player) serialises lines so they never overlap,
 * and it needs to know when a line has actually finished so the own-echo guard can
 * lift.
 */
object AudioOut {

    fun playWav(bytes: ByteArray) {
        val (sampleRate, pcm) = parseWav(bytes) ?: run {
            Log.w(TAG, "unplayable wav (${bytes.size} bytes)")
            return
        }
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(maxOf(pcm.size, MIN_BUFFER))
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()

        try {
            track.write(pcm, 0, pcm.size)
            synchronized(lock) {
                current = track
                stopRequested = false
            }
            track.play()
            // MODE_STATIC finishes when the written buffer is consumed. Wait out its
            // length, but on a monitor rather than a sleep, so a barge-in (#267) can
            // end the line at once instead of after it has been said in full.
            val durationMs = (pcm.size / 2f / sampleRate * 1000f).toLong()
            val deadline = System.currentTimeMillis() + durationMs + TAIL_MS
            synchronized(lock) {
                while (!stopRequested) {
                    val left = deadline - System.currentTimeMillis()
                    if (left <= 0) break
                    lock.wait(left)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "playback failed: ${e.message}")
        } finally {
            synchronized(lock) { if (current === track) current = null }
            runCatching { track.stop() }
            runCatching { track.release() }
        }
    }

    // java.lang.Object, not Any: Kotlin only exposes wait/notifyAll on the Java type.
    @Suppress("PLATFORM_CLASS_MAPPED_TO_KOTLIN")
    private val lock = java.lang.Object()
    @Volatile private var current: AudioTrack? = null
    @Volatile private var stopRequested = false

    /** Cut the line playing now short (a captain talked over Chotu). Safe from any thread. */
    fun stopNow() {
        synchronized(lock) {
            stopRequested = true
            current?.let { t -> runCatching { t.pause(); t.flush() } }
            lock.notifyAll()
        }
    }

    fun playBase64Wav(b64: String) = runCatching {
        playWav(Base64.decode(b64, Base64.DEFAULT))
    }.onFailure { Log.w(TAG, "bad base64 audio: ${it.message}") }

    /**
     * Minimal WAV reader: finds the fmt and data chunks rather than assuming a
     * 44-byte header, because Piper and Bulbul both emit extra chunks (LIST/fact)
     * that would otherwise be played as a burst of noise.
     */
    private fun parseWav(bytes: ByteArray): Pair<Int, ByteArray>? {
        if (bytes.size < 44) return null
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (String(bytes, 0, 4, Charsets.US_ASCII) != "RIFF") return null
        if (String(bytes, 8, 4, Charsets.US_ASCII) != "WAVE") return null

        var pos = 12
        var sampleRate = MODEL_SAMPLE_RATE
        while (pos + 8 <= bytes.size) {
            val id = String(bytes, pos, 4, Charsets.US_ASCII)
            val size = bb.getInt(pos + 4)
            val body = pos + 8
            if (size < 0 || body + size > bytes.size) break
            when (id) {
                "fmt " -> sampleRate = bb.getInt(body + 4)
                "data" -> return sampleRate to bytes.copyOfRange(body, body + size)
            }
            pos = body + size + (size and 1) // chunks are word-aligned
        }
        return null
    }

    private const val TAG = "ChotuAudioOut"
    private const val MIN_BUFFER = 4096
    /** Small tail so the last syllable is not clipped by an early stop(). */
    private const val TAIL_MS = 120L

    @Suppress("unused")
    private val legacyStream = AudioManager.STREAM_VOICE_CALL
}
