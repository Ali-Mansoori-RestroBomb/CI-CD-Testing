package com.restrobomb.chotu.wake

import android.content.Context
import android.util.Log
import java.nio.FloatBuffer

/**
 * One inference over one window of raw PCM. Abstracted so the engine's policy is
 * testable without ONNX, a model file, or a device.
 */
interface WakeSession {
    /** @return P(wake) in [0,1] for this window. */
    fun infer(window: FloatArray): Float
    fun close()
}

/**
 * Mic frames in, wake events out.
 *
 * Feeds the model RAW 16 kHz PCM. The log-mel front-end is baked into the ONNX
 * graph (tools/wakeword/mel_conv.py, verified to prob-diff 0.0 against training),
 * which is the single reason this port was cheap — there is no feature pipeline
 * to reimplement here, and reintroducing one would resurrect the exact class of
 * silent-accuracy bug the e2e export removed.
 *
 * A null [session] means no model: [ready] is false and WakeGate.shouldSend falls
 * back to sending everything, exactly as before the wake word existed.
 */
class WakeEngine(
    private val session: WakeSession?,
    windowSamples: Int,
    threshold: Float,
    private val onWake: () -> Unit,
) {
    private val window = RollingWindow(windowSamples)
    private val decider = WakeDecider(threshold)

    val ready: Boolean get() = session != null

    fun feed(pcm: FloatArray, nowMs: Long) {
        val s = session ?: return
        val full = window.append(pcm) ?: return
        val p = try {
            s.infer(full)
        } catch (e: Exception) {
            // Degrade to "not hearing" rather than taking the service down. An
            // earpiece going quiet is survivable; the shift losing its POS is not.
            Log.w(TAG, "wake inference failed: ${e.message}")
            return
        }
        if (decider.observe(p, nowMs)) onWake()
    }

    fun close() = session?.close()

    private companion object { const val TAG = "ChotuWake" }
}

/**
 * Real ONNX-backed session. Kept deliberately thin — everything worth testing
 * lives in [WakeEngine] and [WakeDecider].
 */
class OnnxWakeSession private constructor(
    private val env: ai.onnxruntime.OrtEnvironment,
    private val session: ai.onnxruntime.OrtSession,
) : WakeSession {

    override fun infer(window: FloatArray): Float {
        val tensor = ai.onnxruntime.OnnxTensor.createTensor(
            env,
            FloatBuffer.wrap(window),
            longArrayOf(1, window.size.toLong()),
        )
        tensor.use { t ->
            session.run(mapOf(session.inputNames.first() to t)).use { result ->
                @Suppress("UNCHECKED_CAST")
                val out = result[0].value as Array<FloatArray>
                return out[0][0]
            }
        }
    }

    override fun close() {
        runCatching { session.close() }
    }

    companion object {
        private const val TAG = "ChotuWake"
        const val ASSET = "suno_chotu.onnx"

        /** @return a session, or null when the model is missing/unloadable → fallback. */
        fun fromAsset(context: Context, asset: String = ASSET): OnnxWakeSession? = try {
            val bytes = context.assets.open(asset).use { it.readBytes() }
            val env = ai.onnxruntime.OrtEnvironment.getEnvironment()
            OnnxWakeSession(env, env.createSession(bytes))
        } catch (e: Exception) {
            Log.w(TAG, "wake model unavailable → falling back to send-everything: ${e.message}")
            null
        }
    }
}
