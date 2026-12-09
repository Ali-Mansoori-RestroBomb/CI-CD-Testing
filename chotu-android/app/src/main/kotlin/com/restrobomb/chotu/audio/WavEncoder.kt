package com.restrobomb.chotu.audio

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Float PCM → 16-bit mono WAV, matching what the server's STT expects and what
 * tools/wakeword/wav.mjs writes.
 *
 * Worth testing rather than eyeballing: a wrong byteRate produces a file that
 * plays at the wrong speed, which surfaces as a garbled transcript and reads
 * like an accent or model problem rather than a header bug.
 */
fun encodeWav(samples: FloatArray, sampleRate: Int): ByteArray {
    val channels = 1
    val bitsPerSample = 16
    val bytesPerSample = bitsPerSample / 8
    val dataSize = samples.size * bytesPerSample

    val out = ByteArrayOutputStream(44 + dataSize)
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)

    header.put("RIFF".toByteArray(Charsets.US_ASCII))
    header.putInt(36 + dataSize)
    header.put("WAVE".toByteArray(Charsets.US_ASCII))

    header.put("fmt ".toByteArray(Charsets.US_ASCII))
    header.putInt(16)                                       // PCM fmt chunk size
    header.putShort(1)                                      // format = PCM
    header.putShort(channels.toShort())
    header.putInt(sampleRate)
    header.putInt(sampleRate * channels * bytesPerSample)   // byteRate
    header.putShort((channels * bytesPerSample).toShort())  // blockAlign
    header.putShort(bitsPerSample.toShort())

    header.put("data".toByteArray(Charsets.US_ASCII))
    header.putInt(dataSize)
    out.write(header.array())

    val body = ByteBuffer.allocate(dataSize).order(ByteOrder.LITTLE_ENDIAN)
    for (s in samples) {
        // Clip rather than let the conversion wrap: a wrapped loud word becomes
        // noise that can transcribe as a different word entirely.
        val clamped = s.coerceIn(-1f, 1f)
        body.putShort((clamped * 32767f).toInt().toShort())
    }
    out.write(body.array())
    return out.toByteArray()
}
