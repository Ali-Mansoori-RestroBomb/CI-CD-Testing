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
  return { armed, modelUrl, threshold };
}
