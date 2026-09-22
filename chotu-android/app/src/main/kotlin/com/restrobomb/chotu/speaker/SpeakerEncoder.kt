package com.restrobomb.chotu.speaker

import android.content.Context
import android.util.Log
import java.nio.FloatBuffer

/**
 * Raw 16 kHz waveform → 256-d unit voiceprint, on the phone. The same
 * speaker_encoder.onnx the web runs (copied in at build time), so prints from
 * either client are comparable. No audio leaves the device for this.
 */
class SpeakerEncoder private constructor(
    private val env: ai.onnxruntime.OrtEnvironment,
    private val session: ai.onnxruntime.OrtSession,
) {
    fun embed(pcm: FloatArray): FloatArray? = runCatching {
        ai.onnxruntime.OnnxTensor.createTensor(env, FloatBuffer.wrap(pcm), longArrayOf(1, pcm.size.toLong())).use { t ->
            session.run(mapOf(session.inputNames.first() to t)).use { r ->
                @Suppress("UNCHECKED_CAST")
                (r[0].value as Array<FloatArray>)[0]
            }
        }
    }.onFailure { Log.w(TAG, "embed failed: ${it.message}") }.getOrNull()

    fun close() = runCatching { session.close() }

    companion object {
        private const val TAG = "ChotuSpeaker"
        const val ASSET = "speaker_encoder.onnx"

        /** Null when the model is missing — a shared phone then always asks "Kaun bol raha hai?". */
        fun fromAsset(context: Context): SpeakerEncoder? = try {
            val bytes = context.assets.open(ASSET).use { it.readBytes() }
            val env = ai.onnxruntime.OrtEnvironment.getEnvironment()
            SpeakerEncoder(env, env.createSession(bytes))
        } catch (e: Exception) {
            Log.w(TAG, "speaker encoder unavailable: ${e.message}")
            null
        }
    }
}
