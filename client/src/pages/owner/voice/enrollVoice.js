// Enrollment helpers for the Sling L2 biometric gate. A voiceprint is the L2-normalized mean
// of several "Suno Chotu" embeddings — averaging cancels per-utterance noise, and re-normalizing
// keeps cosine == dot. Pure; no I/O.

export const ENROLL_TARGET = 5;
export const EMBED_DIM = 256; // must match the speaker encoder + server voiceEnroll.controller

/** Mean of unit embeddings, re-L2-normalized → the enrolled voiceprint. */
export function meanNormalize(vectors) {
  const list = (vectors || []).filter((v) => v && v.length);
  if (!list.length) return null;
  const d = list[0].length;
  const mean = new Float32Array(d);
  for (const v of list) for (let i = 0; i < d; i++) mean[i] += v[i];
  let norm = 0;
  for (let i = 0; i < d; i++) { mean[i] /= list.length; norm += mean[i] * mean[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < d; i++) mean[i] /= norm;
  return mean;
}

export function enrollmentComplete(count) {
  return count >= ENROLL_TARGET;
}
