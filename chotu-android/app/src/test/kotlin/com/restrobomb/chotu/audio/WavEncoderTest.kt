package com.restrobomb.chotu.audio

import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class WavEncoderTest {

    private fun le(bytes: ByteArray, offset: Int, len: Int): Int {
        val bb = ByteBuffer.wrap(bytes, offset, len).order(ByteOrder.LITTLE_ENDIAN)
        return if (len == 2) bb.short.toInt() and 0xFFFF else bb.int
    }

    private fun ascii(bytes: ByteArray, offset: Int) =
        String(bytes, offset, 4, Charsets.US_ASCII)

    @Test
    fun writesAValidRiffWaveHeader() {
        val wav = encodeWav(FloatArray(100), sampleRate = 16000)
        assertEquals("RIFF", ascii(wav, 0))
        assertEquals("WAVE", ascii(wav, 8))
        assertEquals("fmt ", ascii(wav, 12))
        assertEquals("data", ascii(wav, 36))
    }

    @Test
    fun declaresSixteenBitMonoPcmAtTheModelRate() {
        val wav = encodeWav(FloatArray(100), sampleRate = 16000)
        assertEquals(16, le(wav, 16, 4))       // fmt chunk size
        assertEquals(1, le(wav, 20, 2))        // PCM
        assertEquals(1, le(wav, 22, 2))        // mono — the server rejects stereo
        assertEquals(16000, le(wav, 24, 4))    // sample rate
        assertEquals(16, le(wav, 34, 2))       // bits per sample
    }

    @Test
    fun byteRateAndBlockAlignAreConsistent() {
        // Wrong values here produce a file that plays at the wrong speed, which
        // would look like an accent problem in the transcript rather than a bug.
        val wav = encodeWav(FloatArray(100), sampleRate = 16000)
        assertEquals(16000 * 2, le(wav, 28, 4)) // byteRate = rate * channels * bytes
        assertEquals(2, le(wav, 32, 2))         // blockAlign
    }

    @Test
    fun sizesMatchThePayload() {
        val samples = 1600
        val wav = encodeWav(FloatArray(samples), sampleRate = 16000)
        assertEquals(44 + samples * 2, wav.size)
        assertEquals(samples * 2, le(wav, 40, 4))      // data chunk size
        assertEquals(36 + samples * 2, le(wav, 4, 4))  // RIFF size
    }

    @Test
    fun floatsAreScaledToSixteenBitRange() {
        val wav = encodeWav(floatArrayOf(0f, 1f, -1f), sampleRate = 16000)
        assertEquals(0, ByteBuffer.wrap(wav, 44, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt())
        assertEquals(32767, ByteBuffer.wrap(wav, 46, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt())
        assertEquals(-32767, ByteBuffer.wrap(wav, 48, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt())
    }

    @Test
    fun outOfRangeSamplesClipRatherThanWrapAround() {
        // Wrapping would turn a loud word into noise that sounds like a different
        // word entirely — far worse than clipping it.
        val wav = encodeWav(floatArrayOf(2.5f, -2.5f), sampleRate = 16000)
        assertEquals(32767, ByteBuffer.wrap(wav, 44, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt())
        assertEquals(-32767, ByteBuffer.wrap(wav, 46, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt())
    }
}
