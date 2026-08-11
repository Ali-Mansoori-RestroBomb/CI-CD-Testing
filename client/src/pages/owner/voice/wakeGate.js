// Pure decision for whether an utterance should be sent to STT.
//   ttsPlaying → never (echo guard, unchanged).
//   !wakeReady → always (FALLBACK: exactly today's behavior; server detectWake gates).
//   wakeReady  → only inside the attention window (on-device wake gated the send).
export function shouldSend({ wakeReady, awake, ttsPlaying }) {
  if (ttsPlaying) return false;
  if (!wakeReady) return true;
  return !!awake;
}
