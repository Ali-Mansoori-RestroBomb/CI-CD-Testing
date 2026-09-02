/**
 * Step arithmetic and manifest reads for FrameSequence, kept out of the
 * component so they can be tested — the site runs `node --test lib/*.test.js`
 * and has no React test harness.
 */

/** Advance one step, wrapping at the end. Safe when total is 1. */
export function nextStep(current, total) {
  if (total <= 1) return 0;
  return (current + 1) % total;
}

/** Frames belonging to one sequence, ordered by their NN- step prefix. */
export function sequenceFrames(manifest, sequenceId) {
  return Object.entries(manifest.frames)
    .filter(([id]) => id.startsWith(`${sequenceId}/`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, frame]) => ({ id, ...frame }));
}
