export const HEALTH = { failPenalty: 15, blockPenalty: 5, recover: 2, floor: 40, min: 0, max: 100 };

export function updateHealth(score, signal) {
  const s = typeof score === 'number' ? score : HEALTH.max;
  const delta = signal === 'failed' ? -HEALTH.failPenalty
    : signal === 'blocked_delivery' ? -HEALTH.blockPenalty
    : HEALTH.recover;
  return Math.max(HEALTH.min, Math.min(HEALTH.max, s + delta));
}

export function shouldPause(score) { return score < HEALTH.floor; }
