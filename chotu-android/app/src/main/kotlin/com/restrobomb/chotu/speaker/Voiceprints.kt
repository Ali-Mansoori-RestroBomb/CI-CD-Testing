package com.restrobomb.chotu.speaker

/**
 * The maths of telling people apart. Pure, so the rules are unit-tested.
 * Same model and same rules as client/src/pages/owner/voice/speakerEmbed.js.
 */

/** One enrolled print: which audio path it was captured on, and the unit vector. */
data class Print(val channel: String, val vector: FloatArray)

/** Cosine similarity. Encoder outputs are unit-norm, so this is the dot. */
fun cosine(a: FloatArray, b: FloatArray): Float {
    var s = 0f
    for (i in 0 until minOf(a.size, b.size)) s += a[i] * b[i]
    return s
}

/** Mean of several embeddings, re-normalised to unit length — the enrolled print. */
fun averagePrint(vectors: List<FloatArray>): FloatArray {
    require(vectors.isNotEmpty())
    val out = FloatArray(vectors.first().size)
    for (v in vectors) for (i in out.indices) out[i] += v[i]
    val norm = kotlin.math.sqrt(out.sumOf { (it * it).toDouble() }).toFloat()
    if (norm > 0f) for (i in out.indices) out[i] /= norm
    return out
}

data class Identification(val staffId: String?, val best: Float, val runnerUp: Float)

/**
 * Who of the people on this phone said [vec].
 *
 * Accepts only a clear winner: best ≥ [threshold] AND ahead of the runner-up by
 * ≥ [margin]. Anything else is "not sure" (staffId null) and the caller asks
 * "Kaun bol raha hai?" — a wrong match marks the wrong order ready, which is
 * worse than asking. Same-channel prints are preferred, because verification
 * fails on channel mismatch, not bandwidth.
 */
fun identify(
    vec: FloatArray,
    prints: Map<String, List<Print>>,
    channel: String,
    threshold: Float = 0.70f,
    margin: Float = 0.05f,
): Identification {
    val scores = prints.mapNotNull { (staffId, list) ->
        if (list.isEmpty()) return@mapNotNull null
        val same = list.filter { it.channel == channel }
        val pool = same.ifEmpty { list }
        staffId to pool.maxOf { cosine(vec, it.vector) }
    }.sortedByDescending { it.second }
    val best = scores.getOrNull(0)
    val runnerUp = scores.getOrNull(1)?.second ?: -1f
    if (best == null) return Identification(null, -1f, -1f)
    val clear = best.second >= threshold && best.second - runnerUp >= margin
    return Identification(if (clear) best.first else null, best.second, runnerUp)
}
