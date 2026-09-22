package com.restrobomb.chotu.audio

/**
 * Measures which band the earpiece mic ACTUALLY delivers, from the audio itself.
 *
 * ScoLink could only guess (Android exposes no "what did HFP negotiate" API, and
 * its guess read the phone's OUTPUT rate, so every headset came out "8 kHz"). The
 * audio does not lie: CVSD is 8 kHz sampled, so after Android upsamples it to our
 * 16 kHz there is next to nothing above 4 kHz; mSBC carries real speech energy up
 * to ~7 kHz. This decides how the wake word must be recorded and trained, so it
 * is measured, not assumed.
 *
 * Only frames with speech in them are used — room hiss is flat and would make a
 * narrowband link look wide. Pure (FFT included) so it is unit-tested.
 */
class BandProbe(
    private val sampleRate: Int = MODEL_SAMPLE_RATE,
    private val speechRms: Double = 0.02,
    private val framesNeeded: Int = 40,          // ~2.5 s of speech at 1024-sample frames
    private val wideThreshold: Double = 0.01,    // >1% of speech energy above 4 kHz ⇒ wideband
) {
    data class Verdict(val band: Band, val highBandShare: Double, val speechFrames: Int)

    private var lowAndHigh = 0.0
    private var high = 0.0
    private var frames = 0
    var verdict: Verdict? = null
        private set

    fun reset() {
        lowAndHigh = 0.0; high = 0.0; frames = 0; verdict = null
    }

    /** Returns the verdict the moment there is enough speech to decide; null before and after. */
    fun feed(frame: FloatArray): Verdict? {
        if (verdict != null) return null
        if (rms(frame) < speechRms) return null
        val n = Integer.highestOneBit(frame.size)
        if (n < 256) return null
        val power = powerSpectrum(frame, n)
        val hz = sampleRate.toDouble() / n
        for (k in 1 until n / 2) {
            val f = k * hz
            if (f < 300 || f > 7_500) continue
            lowAndHigh += power[k]
            if (f >= 4_000) high += power[k]
        }
        frames++
        if (frames < framesNeeded || lowAndHigh <= 0) return null
        val share = high / lowAndHigh
        return Verdict(if (share >= wideThreshold) Band.WIDE_16K else Band.NARROW_8K, share, frames)
            .also { verdict = it }
    }

    private fun rms(frame: FloatArray): Double {
        if (frame.isEmpty()) return 0.0
        var s = 0.0
        for (v in frame) s += v * v
        return kotlin.math.sqrt(s / frame.size)
    }

    /** Hann-windowed radix-2 FFT power spectrum of the first [n] samples. */
    private fun powerSpectrum(frame: FloatArray, n: Int): DoubleArray {
        val re = DoubleArray(n)
        val im = DoubleArray(n)
        for (i in 0 until n) {
            val w = 0.5 - 0.5 * kotlin.math.cos(2 * Math.PI * i / (n - 1))
            re[i] = frame[i] * w
        }
        // Bit-reversal permutation.
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
            j = j xor bit
            if (i < j) { val t = re[i]; re[i] = re[j]; re[j] = t }
        }
        var len = 2
        while (len <= n) {
            val ang = -2 * Math.PI / len
            for (i in 0 until n step len) {
                for (k in 0 until len / 2) {
                    val c = kotlin.math.cos(ang * k); val s = kotlin.math.sin(ang * k)
                    val a = i + k; val b = a + len / 2
                    val tr = re[b] * c - im[b] * s
                    val ti = re[b] * s + im[b] * c
                    re[b] = re[a] - tr; im[b] = im[a] - ti
                    re[a] += tr; im[a] += ti
                }
            }
            len = len shl 1
        }
        return DoubleArray(n) { re[it] * re[it] + im[it] * im[it] }
    }
}
