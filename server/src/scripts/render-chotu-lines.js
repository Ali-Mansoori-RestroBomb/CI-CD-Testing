/**
 * Render Chotu's fixed phrases to WAVs bundled with the Android app.
 *
 *   VOICE_TTS_PROVIDER=sarvam node src/scripts/render-chotu-lines.js     # Bulbul (ship this)
 *   VOICE_TTS_PROVIDER=piper PIPER_BIN=piper PIPER_VOICE=<voice.onnx> \
 *     node src/scripts/render-chotu-lines.js                            # local placeholder
 *
 * These are the `device: true` lines in services/voice/lines.js — the handful the
 * kitchen loop repeats all service. Rendering them ONCE and bundling them is what
 * makes the loop affordable: they cost nothing at the point of use, play instantly,
 * and still work when the kitchen wifi drops.
 *
 * Ship them rendered by Bulbul. The device's own TTS engine would cost the same and
 * sound different from every other Chotu surface, and "no quality regression" is a
 * first-class requirement (2026-07-18 spec).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINES } from '../services/voice/lines.js';
import { deviceLineIds, lineText, lineTextHash } from '../services/voice/deviceLines.js';
import { selectTtsProvider } from '../services/voice/tts.instance.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, '../../../chotu-android/app/src/main/assets/lines');

const { name, create } = selectTtsProvider();
const tts = create();
console.log(`[lines] provider: ${name}`);
if (name !== 'sarvam') {
  console.log('[lines] NOTE: not Bulbul — these are placeholders. Re-render with');
  console.log('[lines]       VOICE_TTS_PROVIDER=sarvam before any store uses this build.');
}

await mkdir(OUT_DIR, { recursive: true });

// Derived from LINES via deviceLines.js, so a conditionally-bundled line (one whose
// `device` is a function) is not quietly skipped — it needs its clip too.
const deviceLines = deviceLineIds();
const manifest = { provider: name, model: tts.model || null, speaker: tts.speaker || null,
  renderedAt: new Date().toISOString(), lines: {} };
let ok = 0;
for (const lineId of deviceLines) {
  const text = lineText(lineId);
  try {
    const { audio } = await tts.synthesize(text);
    await writeFile(join(OUT_DIR, `${lineId}.wav`), audio);
    manifest.lines[lineId] = { text, textHash: lineTextHash(lineId), bytes: audio.length };
    console.log(`  ${lineId.padEnd(24)} "${text}"`);
    ok += 1;
  } catch (err) {
    console.error(`  ${lineId.padEnd(24)} FAILED: ${err.message}`);
  }
}
// The manifest is how "were these rendered by Bulbul, and from this wording?"
// stays answerable after the fact. deviceLineAssets.test.js reads it.
await writeFile(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`[lines] wrote ${ok}/${deviceLines.length} + manifest.json → ${OUT_DIR}`);
if (ok !== deviceLines.length) process.exit(1);
