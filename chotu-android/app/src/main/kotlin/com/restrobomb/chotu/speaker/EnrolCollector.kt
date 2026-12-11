package com.restrobomb.chotu.speaker

/**
 * Gathers the speech for one person's voiceprint: [clips] clips of
 * [clipSamples] samples each, built only from frames with speech in them, so a
 * pause, a clatter-free gap or a slow talker does not dilute the print with
 * silence. Pure — fed the service's own mic frames, because the mic is already
 * the service's and a second recorder would be refused.
 */
class EnrolCollector(
    private val clipSamples: Int = 3 * 16_000,
    private val clips: Int = 3,
    private val speechRms: Double = 0.02,
) {
    private val done = mutableListOf<FloatArray>()
    private val current = ArrayList<Float>(clipSamples)

    val clipsDone: Int get() = done.size
    val isComplete: Boolean get() = done.size >= clips

    /** Returns every clip once complete; null while still collecting. */
    fun feed(frame: FloatArray): List<FloatArray>? {
        if (isComplete) return null
        var s = 0.0
        for (v in frame) s += v * v
        if (frame.isEmpty() || kotlin.math.sqrt(s / frame.size) < speechRms) return null
        for (v in frame) {
            current.add(v)
            if (current.size == clipSamples) {
                done.add(current.toFloatArray())
                current.clear()
                if (isComplete) return done.toList()
            }
        }
        return null
    }
}
