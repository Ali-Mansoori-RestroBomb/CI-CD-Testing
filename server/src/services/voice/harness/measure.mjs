/**
 * Phase A measurement harness (manual, not CI). Feeds recorded WAVs through
 * batch + streaming Sarvam and both intents; prints the comparison table.
 * Usage: node src/services/voice/harness/measure.mjs /path/to/wav/folder
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createSarvamProvider } from '../providers/sarvam.js';
import { routeUtterance } from '../voiceRouter.js';
import { buildMenuIndex } from '../menuIndex.js';
import { intentToAction } from '../intentToAction.js';
import { createLatencyRecorder } from '../metrics/voiceLatency.js';

const DEMO_MENU = [
  { _id: 'm1', name: 'Cappuccino' },
  { _id: 'm2', name: 'Veg Pizza' },
  { _id: 'm3', name: 'Masala Chai' },
  { _id: 'm4', name: 'Cold Coffee' },
  { _id: 'm5', name: 'Samosa' },
];

function wavDurationSeconds(buf) {
  // WAV byteRate at offset 28 (LE, 4 bytes); dataSize approximated as file minus 44-byte header.
  try {
    const byteRate = buf.readUInt32LE(28);
    return byteRate ? (buf.length - 44) / byteRate : 0;
  } catch { return 0; }
}

async function main() {
  const dir = process.argv[2];
  if (!dir || !statSync(dir).isDirectory()) {
    console.error('Usage: node measure.mjs /path/to/wav/folder');
    process.exit(1);
  }
  const provider = createSarvamProvider();
  const index = buildMenuIndex(DEMO_MENU);
  const rec = createLatencyRecorder({ sttRatePerHour: 30 });
  // Floor item-resolution accuracy, bucketed by noise condition.
  const resolution = {}; // condition -> { hit, miss, wrong }
  const bump = (cond, key) => {
    resolution[cond] = resolution[cond] || { hit: 0, miss: 0, wrong: 0 };
    resolution[cond][key]++;
  };
  // Condition comes from the filename's noise label (4th+ `__` segment).
  const conditionOf = (fileBase) => {
    if (fileBase.includes('synth-heavy')) return 'synth-heavy';
    if (fileBase.includes('synth-light')) return 'synth-light';
    if (fileBase.includes('noisy')) return 'noisy';
    return 'clean';
  };

  const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.wav'));
  for (const file of files) {
    const [surface, expectedIntent, expectedItem = ''] = file.replace(/\.wav$/i, '').split('__');
    const buf = readFileSync(join(dir, file));
    const audioSeconds = wavDurationSeconds(buf);

    // BATCH
    let t0 = performance.now();
    const batch = await provider.transcribe(buf).catch((e) => ({ transcript: '', error: String(e) }));
    let batchMs = performance.now() - t0;
    rec.record({ transport: 'batch', surface, endOfSpeechMs: 0, feedbackMs: batchMs, sttMs: batchMs, audioSeconds });

    // STREAM (send the whole file as one chunk; Sarvam VAD segments server-side)
    t0 = performance.now();
    let finalText = '';
    try {
      for await (const c of provider.transcribeStream((async function* () { yield buf; })())) {
        if (c.isFinal) finalText = c.transcript;
      }
    } catch (e) { finalText = ''; }
    const streamMs = performance.now() - t0;
    rec.record({ transport: 'stream', surface, endOfSpeechMs: 0, feedbackMs: streamMs, sttMs: streamMs, audioSeconds });

    // Route + resolve (use the batch transcript for intent accuracy)
    const cond = conditionOf(file.replace(/\.wav$/i, ''));
    const routed = routeUtterance(batch.transcript || '', { surface });
    if (surface === 'floor' && expectedIntent === 'add_item') {
      const resolved = routed.itemPhrase ? index.resolve(routed.itemPhrase) : { miss: true };
      const action = intentToAction('add_item', { qty: routed.qty, resolved, itemPhrase: routed.itemPhrase });
      if (action.action === 'clarify') bump(cond, 'miss');
      else if (expectedItem && resolved.name && resolved.name.toLowerCase().includes(expectedItem.toLowerCase())) bump(cond, 'hit');
      else bump(cond, 'wrong');
    }
    console.log(`[${cond}] ${file}: batch="${batch.transcript || batch.error || ''}" (${batchMs.toFixed(0)}ms) stream="${finalText}" (${streamMs.toFixed(0)}ms) intent=${routed.intent}`);
  }

  console.log('\n=== TRANSPORT SUMMARY ===');
  console.log(JSON.stringify(rec.summarize(), null, 2));
  console.log('\n=== FLOOR ITEM RESOLUTION (by noise condition) ===');
  for (const [cond, r] of Object.entries(resolution)) {
    const n = r.hit + r.miss + r.wrong;
    const acc = n ? ((r.hit / n) * 100).toFixed(0) : '—';
    console.log(`  ${cond.padEnd(12)} hit=${r.hit} miss=${r.miss} wrong=${r.wrong}  accuracy=${acc}%`);
  }
}

main();
