// Decide whether to arm the on-device wake engine. Absent flag or model → not armed → the
// hook falls back to today's send-everything + server detectWake behavior. If the flag is on
// but the bundled model asset is actually missing, the engine's load-failure path leaves
// ready:false → same fallback, so arming on the flag alone is safe.
const DEFAULT_MODEL = '/wake/suno_chotu.onnx';

export function resolveWakeConfig(restaurant, env = {}) {
  const flagOn = !!restaurant?.flags?.posVoiceWakeWord;
  const modelUrl = env.VITE_WAKEWORD_MODEL_URL || (flagOn ? DEFAULT_MODEL : '');
  const threshold = Number(env.VITE_WAKEWORD_THRESHOLD) || 0.5;
  const armed = flagOn && !!modelUrl;
  return { armed, modelUrl, threshold, biometric: resolveBiometricConfig(restaurant, env) };
}

// L2 biometric gate config. Enabled only when the flag is on AND at least one voiceprint is
// enrolled AND an encoder asset URL exists — otherwise the gate is off and wake stays L1-only
// (never a hard block). Voiceprints ride the restaurant payload; compared on-device.
export function resolveBiometricConfig(restaurant, env = {}) {
  const flagOn = !!restaurant?.flags?.posVoiceBiometric;
  const enrollments = Array.isArray(restaurant?.voiceEnrollments) ? restaurant.voiceEnrollments : [];
  const encoderUrl = env.VITE_SPEAKER_ENCODER_URL || '/wake/speaker_encoder.onnx';
  const acceptThreshold = Number(env.VITE_SPEAKER_ACCEPT) || 0.70;
  const enabled = flagOn && enrollments.length > 0 && !!encoderUrl;
  return { enabled, encoderUrl, enrollments, acceptThreshold };
}
