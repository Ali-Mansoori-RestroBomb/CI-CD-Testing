# Voice P0 — Recorder + Real-Data Wake Retrain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture real "Suno Chotu" + real ambient/TV audio through the actual mic (incl. Bluetooth), retrain the speaker-independent wake model on it with an honest held-out eval, and ship a model that fires reliably on real voices and rejects the room.

**Architecture:** A tiny local Node capture server serves a browser recorder that records 16 kHz mono WAVs (through whichever mic is selected) straight into `tools/wakeword/data/real/`. The existing Python pipeline (`gen_data.py` → `train.py` → `eval.py` → `export_onnx.py`) is extended to ingest that real data and to hold out *entire real sources* for a trustworthy metrics gate. The client wake threshold is set from the honest eval, then verified live on Sip & Kush.

**Tech Stack:** Node 22 (`node --test`, no deps) for the recorder + its tests; Python 3 (numpy<2, soundfile, scipy, torch 2.2.x MPS, pyyaml, pytest) for data/train/eval/export; `onnxruntime-web` already in the client.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-18-sling-voice-biometric-speaker-lock-design.md` (this plan = phase **P0** only).
- Branch: `sling-kds-voice`. Worktree: `.worktrees/sling-kds-voice`. Push only to `origin/sling-kds-voice`, never `origin/main`.
- Feature params are **fixed and mirrored client↔training**: `sample_rate=16000`, `n_fft=512`, `hop=160`, `n_mels=32`, `window_ms=1000` (T=101). The model input is a **1 s, 16 kHz, mono** waveform (16000 samples); every recorded clip is exactly that.
- Model artifact path (overwrite the baseline): `client/public/wake/suno_chotu.onnx`. It is **end-to-end** (waveform→prob) — the mel front-end is baked in (`mel_conv.py`), already proven to run in `onnxruntime-web`.
- Pilot store: **Sip & Kush only**. Never punch/settle on any other live store.
- Run torch **alone** on this M1/8 GB Mac, `caffeinate -imsu` during training; MPS needs the arm64 Python already set up under `tools/wakeword`.
- No emoji in any code/UI — inline SVG only if an icon is ever needed.

---

### Task 1: WAV codec module (shared by recorder + tests)

**Files:**
- Create: `tools/wakeword/wav.mjs`
- Test: `tools/wakeword/wav.test.mjs`

**Interfaces:**
- Produces:
  - `encodeWav(float32: Float32Array, sampleRate: number) → Uint8Array` — 16-bit PCM mono WAV bytes.
  - `decodeWav(bytes: Uint8Array) → { sampleRate: number, channels: number, samples: Float32Array }`.
  - `centerWindow(float32: Float32Array, winSamples: number) → Float32Array` — returns the `winSamples`-long slice with the highest RMS (pads with zeros if shorter).

- [ ] **Step 1: Write the failing test**

```js
// tools/wakeword/wav.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, decodeWav, centerWindow } from './wav.mjs';

test('encode→decode round-trips 16 kHz mono within 16-bit quantization', () => {
  const n = 16000;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin(i / 20) * 0.5;
  const bytes = encodeWav(x, 16000);
  const { sampleRate, channels, samples } = decodeWav(bytes);
  assert.equal(sampleRate, 16000);
  assert.equal(channels, 1);
  assert.equal(samples.length, n);
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(samples[i] - x[i]));
  assert.ok(maxErr < 1 / 32000, `quantization error too large: ${maxErr}`);
});

test('centerWindow picks the loudest 1 s and pads shorter input', () => {
  const win = 16000;
  const x = new Float32Array(24000); // 1.5 s, energy burst in the middle second
  for (let i = 8000; i < 20000; i++) x[i] = 0.8;
  const w = centerWindow(x, win);
  assert.equal(w.length, win);
  const rms = Math.sqrt(w.reduce((s, v) => s + v * v, 0) / win);
  assert.ok(rms > 0.5, `expected the loud window, got rms ${rms}`);

  const short = new Float32Array(8000).fill(0.3);
  const padded = centerWindow(short, win);
  assert.equal(padded.length, win);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd tools/wakeword && node --test wav.test.mjs`
Expected: FAIL — `Cannot find module './wav.mjs'`.

- [ ] **Step 3: Write minimal implementation**

```js
// tools/wakeword/wav.mjs
// 16-bit PCM mono WAV codec + energy-centered windowing. Shared by the browser
// recorder (served as an ES module) and its node tests. No dependencies.

export function encodeWav(float32, sampleRate) {
  const n = float32.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const ws = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  ws(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export function decodeWav(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = dv.getUint16(22, true);
  const sampleRate = dv.getUint32(24, true);
  // find 'data' chunk
  let off = 12;
  while (off < dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const size = dv.getUint32(off + 4, true);
    if (id === 'data') {
      const count = size / 2;
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i++) samples[i] = dv.getInt16(off + 8 + i * 2, true) / 0x8000;
      return { sampleRate, channels, samples };
    }
    off += 8 + size;
  }
  throw new Error('no data chunk');
}

export function centerWindow(float32, winSamples) {
  if (float32.length <= winSamples) {
    const out = new Float32Array(winSamples);
    out.set(float32);
    return out;
  }
  // slide a window, track max RMS
  let bestStart = 0, bestSum = -1, sum = 0;
  for (let i = 0; i < winSamples; i++) sum += float32[i] * float32[i];
  bestSum = sum;
  for (let i = winSamples; i < float32.length; i++) {
    sum += float32[i] * float32[i] - float32[i - winSamples] * float32[i - winSamples];
    if (sum > bestSum) { bestSum = sum; bestStart = i - winSamples + 1; }
  }
  return float32.slice(bestStart, bestStart + winSamples);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd tools/wakeword && node --test wav.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add tools/wakeword/wav.mjs tools/wakeword/wav.test.mjs
git commit -m "feat(wakeword): shared WAV codec + energy-centered windowing"
```

---

### Task 2: Capture server (serves recorder, writes clips into data dirs)

**Files:**
- Create: `tools/wakeword/record-server.mjs`
- Test: `tools/wakeword/record-server.test.mjs`

**Interfaces:**
- Consumes: `decodeWav` from `./wav.mjs` (Task 1).
- Produces:
  - `safeName(s: string) → string` — filesystem-safe basename (alnum, `-`, `_` only).
  - `bucketDir(dataRoot: string, bucket: string) → string` — resolves `positives|hardneg|ambient` to `<dataRoot>/real/<bucket>`, throws on unknown bucket.
  - `saveClip({ dataRoot, bucket, name, wavBytes }) → string` — validates 16 kHz mono via `decodeWav`, writes `<bucketDir>/<safeName(name)>.wav`, returns the path.
  - `createServer({ dataRoot }) → http.Server` (started in the CLI entrypoint on port 7071; not auto-started under test import).

- [ ] **Step 1: Write the failing test**

```js
// tools/wakeword/record-server.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from './wav.mjs';
import { safeName, bucketDir, saveClip } from './record-server.mjs';

test('safeName strips unsafe chars', () => {
  assert.equal(safeName('pos suno/../x.wav'), 'pos_suno_x_wav');
});

test('bucketDir rejects unknown buckets', () => {
  assert.throws(() => bucketDir('/tmp/d', 'evil'));
  assert.equal(bucketDir('/tmp/d', 'positives'), '/tmp/d/real/positives');
});

test('saveClip validates 16 kHz mono and writes the file', () => {
  const root = mkdtempSync(join(tmpdir(), 'wake-'));
  try {
    const wav = encodeWav(new Float32Array(16000).fill(0.1), 16000);
    const p = saveClip({ dataRoot: root, bucket: 'positives', name: 'clip1', wavBytes: wav });
    assert.ok(existsSync(p));
    const bad = encodeWav(new Float32Array(8000), 8000); // wrong sample rate
    assert.throws(() => saveClip({ dataRoot: root, bucket: 'positives', name: 'bad', wavBytes: bad }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd tools/wakeword && node --test record-server.test.mjs`
Expected: FAIL — `Cannot find module './record-server.mjs'`.

- [ ] **Step 3: Write minimal implementation**

```js
// tools/wakeword/record-server.mjs
// Local capture server for the wake-word recorder. Serves record.html and writes
// validated 16 kHz mono WAV clips into tools/wakeword/data/real/<bucket>/.
// Dev-only, no auth, binds localhost. Run: node record-server.mjs
import http from 'node:http';
import { readFileSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWav } from './wav.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUCKETS = new Set(['positives', 'hardneg', 'ambient']);

export function safeName(s) {
  return String(s).replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

export function bucketDir(dataRoot, bucket) {
  if (!BUCKETS.has(bucket)) throw new Error(`unknown bucket: ${bucket}`);
  return join(dataRoot, 'real', bucket);
}

export function saveClip({ dataRoot, bucket, name, wavBytes }) {
  const { sampleRate, channels, samples } = decodeWav(wavBytes);
  if (sampleRate !== 16000 || channels !== 1 || samples.length !== 16000) {
    throw new Error(`expected 16 kHz mono 1 s, got sr=${sampleRate} ch=${channels} n=${samples.length}`);
  }
  const dir = bucketDir(dataRoot, bucket);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${safeName(name)}.wav`);
  writeFileSync(path, wavBytes);
  return path;
}

export function counts(dataRoot) {
  const out = {};
  for (const b of BUCKETS) {
    const dir = bucketDir(dataRoot, b);
    out[b] = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.wav')).length : 0;
  }
  return out;
}

export function createServer({ dataRoot }) {
  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && (req.url === '/' || req.url === '/record.html')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(readFileSync(join(HERE, 'record.html')));
      return;
    }
    if (req.method === 'GET' && req.url === '/counts') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(counts(dataRoot)));
      return;
    }
    if (req.method === 'POST' && req.url === '/save') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const wavBytes = new Uint8Array(Buffer.from(body.wavB64, 'base64'));
        const path = saveClip({ dataRoot, bucket: body.bucket, name: body.name, wavBytes });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, path, counts: counts(dataRoot) }));
      } catch (e) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
      return;
    }
    res.writeHead(404); res.end();
  });
}

// CLI entrypoint (not run on test import)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataRoot = join(HERE, 'data');
  createServer({ dataRoot }).listen(7071, '127.0.0.1', () =>
    console.log('wake recorder → http://127.0.0.1:7071  (writes to tools/wakeword/data/real/)'));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd tools/wakeword && node --test record-server.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add tools/wakeword/record-server.mjs tools/wakeword/record-server.test.mjs
git commit -m "feat(wakeword): local capture server — validated clip writes to data/real"
```

---

### Task 3: Browser recorder UI (manual-verify deliverable)

**Files:**
- Create: `tools/wakeword/record.html`

**Interfaces:**
- Consumes: `encodeWav`, `centerWindow` from `./wav.mjs` (served by record-server at `/wav.mjs`... note: import path is relative, so the page imports `./wav.mjs` which the server must also serve — add that route).

- [ ] **Step 1: Add a static route for `wav.mjs` to the server**

Modify `tools/wakeword/record-server.mjs` — in `createServer`, before the 404, add:

```js
    if (req.method === 'GET' && req.url === '/wav.mjs') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(readFileSync(join(HERE, 'wav.mjs')));
      return;
    }
```

Run: `cd tools/wakeword && node --test record-server.test.mjs`
Expected: PASS (unchanged — the route isn't covered by unit tests; verified in the manual smoke below).

- [ ] **Step 2: Write the recorder page**

```html
<!-- tools/wakeword/record.html -->
<!doctype html><html><head><meta charset="utf-8"><title>Suno Chotu recorder</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px}
  button{font-size:16px;padding:10px 16px;margin:4px 0;border-radius:8px;border:1px solid #ccc;cursor:pointer}
  .rec{background:#b91c1c;color:#fff;border-color:#b91c1c}
  select{font-size:15px;padding:6px;width:100%}
  .row{margin:14px 0}.count{font-variant-numeric:tabular-nums;color:#374151}
  #log{white-space:pre-wrap;font-family:monospace;font-size:13px;color:#374151;margin-top:12px}
</style></head><body>
<h3>Suno Chotu recorder</h3>
<p>Records 1 s, 16 kHz mono clips through the selected mic, straight into <code>data/real/</code>.
Do a pass on the laptop mic and a pass on your <b>Bluetooth earphones</b> (pick it below), some with the <b>TV on</b>, and a few <b>soft/whispered</b>.</p>
<div class="row"><label>Microphone</label><select id="mic"></select></div>
<div class="row">
  <button id="pos" class="rec">● Record "Suno Chotu" (positive)</button>
  <span class="count" id="cpos">0</span>
</div>
<div class="row">
  <button id="hard">● Record near-miss (say "suno" / "chotu" / "sonu" alone)</button>
  <span class="count" id="chard">0</span>
</div>
<div class="row">
  <button id="amb">● Record 30 s of the room (TV / talking)</button>
  <span class="count" id="camb">0</span>
</div>
<div id="log"></div>
<script type="module">
import { encodeWav, centerWindow } from './wav.mjs';
const SR = 16000, WIN = 16000;
const log = (m) => { document.getElementById('log').textContent = m + '\n' + document.getElementById('log').textContent; };
const micSel = document.getElementById('mic');

async function listMics() {
  await navigator.mediaDevices.getUserMedia({ audio: true }); // prompt once so labels appear
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  micSel.innerHTML = devs.map(d => `<option value="${d.deviceId}">${d.label || d.deviceId}</option>`).join('');
}
listMics();

async function record(seconds) {
  const deviceId = micSel.value ? { exact: micSel.value } : undefined;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId, channelCount: 1 } });
  const ctx = new AudioContext({ sampleRate: SR });
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(node); node.connect(ctx.destination);
  await new Promise(r => setTimeout(r, seconds * 1000));
  node.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop()); await ctx.close();
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(total); let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return all;
}

async function save(bucket, wav) {
  const name = `${bucket}_${micSel.selectedOptions[0]?.text?.replace(/\W+/g,'') || 'mic'}_${Date.now()}`;
  const wavB64 = btoa(String.fromCharCode(...encodeWav(wav, SR)));
  const r = await fetch('/save', { method: 'POST', body: JSON.stringify({ bucket, name, wavB64 }) });
  const j = await r.json();
  if (!j.ok) { log('SAVE FAILED: ' + j.error); return null; }
  document.getElementById('cpos').textContent = j.counts.positives;
  document.getElementById('chard').textContent = j.counts.hardneg;
  document.getElementById('camb').textContent = j.counts.ambient;
  return j;
}

document.getElementById('pos').onclick = async () => {
  log('recording positive… say "Suno Chotu"'); const raw = await record(1.6);
  await save('positives', centerWindow(raw, WIN)); log('saved positive');
};
document.getElementById('hard').onclick = async () => {
  log('recording near-miss…'); const raw = await record(1.6);
  await save('hardneg', centerWindow(raw, WIN)); log('saved hard-neg');
};
document.getElementById('amb').onclick = async () => {
  log('recording 30 s of ambient — leave the TV/talking on'); const raw = await record(30);
  // slice into consecutive 1 s windows
  let n = 0;
  for (let s = 0; s + WIN <= raw.length; s += WIN) { await save('ambient', raw.slice(s, s + WIN)); n++; }
  log(`saved ${n} ambient windows`);
};
</script></body></html>
```

- [ ] **Step 3: Manual smoke — record real clips**

```bash
cd tools/wakeword && node record-server.mjs
```
Open `http://127.0.0.1:7071`. Grant mic. Then:
1. Pick the **laptop mic**, record ~20 positives ("Suno Chotu"), a few soft/whispered.
2. Pick the **Bluetooth earphones**, record ~20 positives (normal + soft).
3. With the **TV on**, record ~10 more positives + tap "Record 30 s of the room" twice.
4. Record ~10 near-misses ("suno", "chotu", "sonu", "chhodo").

Verify: the on-page counters climb, and:
```bash
ls tools/wakeword/data/real/positives | wc -l   # ~50
ls tools/wakeword/data/real/ambient | wc -l      # ~60 (2×30 windows)
ls tools/wakeword/data/real/hardneg | wc -l       # ~10
```
Expected: files present. Spot-check one is valid 16 kHz mono:
```bash
python -c "import soundfile as sf; w,sr=sf.read(sorted(__import__('glob').glob('tools/wakeword/data/real/positives/*.wav'))[0]); print(sr, w.shape)"
```
Expected: `16000 (16000,)`.

- [ ] **Step 4: Commit** (code only — the recorded WAVs are git-ignored raw data)

Confirm `data/real/` is ignored:
```bash
grep -q "data/real" tools/wakeword/.gitignore || echo "data/real/" >> tools/wakeword/.gitignore
git add tools/wakeword/record.html tools/wakeword/record-server.mjs tools/wakeword/.gitignore
git commit -m "feat(wakeword): browser recorder — real clips (mic/BT/TV/whisper) into data/real"
```

---

### Task 4: Ingest real clips into the training corpus

**Files:**
- Modify: `tools/wakeword/config.yaml` (add a `real:` section)
- Modify: `tools/wakeword/gen_data.py` (add `ingest_real` + call it; tag manifest rows with a `source`)
- Test: `tools/wakeword/tests/test_ingest_real.py`
- Modify: `tools/wakeword/requirements.txt` (add `pytest`)

**Interfaces:**
- Consumes: existing `trim_and_norm`, `augment`, `write_clip`, `window_samples`, `load_noise_pool`, `norm_sr` in `gen_data.py`.
- Produces: `ingest_real(cfg, rows, win, noise_pool) → int` — appends `(path, label, source)` triples to `rows` for every WAV under `data/real/{positives,hardneg,ambient}`; returns count. **Manifest now has 3 columns: `path,label,source`.**

- [ ] **Step 1: Add the `real:` config section**

Append to `tools/wakeword/config.yaml`:

```yaml
# Real recordings captured via the recorder (record-server.mjs). These are the clips that make
# the model generalize — real voices, Bluetooth path, real TV. Held out per-source in eval.
real:
  positives_dir: data/real/positives   # label 1
  hardneg_dir:   data/real/hardneg      # label 0
  ambient_dir:   data/real/ambient      # label 0 (already 1 s windows)
  augment_per_clip: 4                   # augmented variants per real positive/hardneg
  holdout_sources: ["real_pos_bt", "real_amb"]   # entire sources kept in VAL for honest metrics
```

- [ ] **Step 2: Write the failing test**

```python
# tools/wakeword/tests/test_ingest_real.py
import sys, csv
from pathlib import Path
import numpy as np, soundfile as sf, yaml
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import gen_data

def _wav(p, n=16000):
    p.parent.mkdir(parents=True, exist_ok=True)
    sf.write(p, (np.random.randn(n) * 0.1).astype(np.float32), 16000)

def test_ingest_real_labels_and_sources(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    _wav(Path("data/real/positives/p1.wav"))
    _wav(Path("data/real/hardneg/h1.wav"))
    _wav(Path("data/real/ambient/a1.wav"))
    cfg = {
        "features": {"window_ms": 1000}, "sample_rate": 16000,
        "augment": {"speed": [1.0, 1.0], "gain_db": [0, 0], "snr_db": [20, 20], "reverb_prob": 0.0},
        "real": {"positives_dir": "data/real/positives", "hardneg_dir": "data/real/hardneg",
                 "ambient_dir": "data/real/ambient", "augment_per_clip": 2,
                 "holdout_sources": ["real_pos"]},
    }
    Path("data/positives").mkdir(parents=True, exist_ok=True)
    Path("data/negatives").mkdir(parents=True, exist_ok=True)
    rows = []
    n = gen_data.ingest_real(cfg, rows, 16000, [])
    assert n == len(rows) > 0
    labels = {r[2]: r[1] for r in rows}
    assert labels["real_pos"] == 1
    assert labels["real_hardneg"] == 0
    assert labels["real_amb"] == 0
    # every row is (path, label, source) with a real 16 kHz mono wav on disk
    for path, label, source in rows:
        w, sr = sf.read(path)
        assert sr == 16000 and w.ndim == 1 and len(w) == 16000
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd tools/wakeword && python -m pytest tests/test_ingest_real.py -q`
Expected: FAIL — `AttributeError: module 'gen_data' has no attribute 'ingest_real'`.

- [ ] **Step 4: Implement `ingest_real` and tag sources**

In `tools/wakeword/gen_data.py`, add this function (after `write_clip`):

```python
def ingest_real(cfg, rows, win, noise_pool):
    """Ingest real recorded clips from data/real/{positives,hardneg,ambient}. Positives + hard
    negatives get light augmentation; ambient windows are already 1 s and pass through. Every
    row is tagged with a source so eval can hold out entire real sources."""
    r = cfg.get("real")
    if not r:
        return 0
    data = Path("data")
    aug_each = r.get("augment_per_clip", 4)
    added = 0
    specs = [
        (Path(r["positives_dir"]), 1, "real_pos", "positives", aug_each),
        (Path(r["hardneg_dir"]),   0, "real_hardneg", "negatives", aug_each),
        (Path(r["ambient_dir"]),   0, "real_amb", "negatives", 1),   # already windowed; no aug growth
    ]
    for src_dir, label, source, sub, aug in specs:
        if not src_dir.exists():
            continue
        (data / sub).mkdir(parents=True, exist_ok=True)
        for wav_path in sorted(src_dir.glob("*.wav")):
            w, sr = sf.read(wav_path)
            w = norm_sr(w, sr)
            base = trim_and_norm(w, SR) if label == 1 else w
            for a in range(aug):
                clip = augment(base, cfg, noise_pool) if aug > 1 or label == 1 else base
                if label == 1:
                    pk = float(np.abs(clip).max())
                    if pk < 0.2:
                        clip = (clip * (0.5 / (pk + 1e-9))).astype(np.float32)
                out = data / sub / f"{source}_{wav_path.stem}_{a}.wav"
                write_clip(out, clip, win)
                rows.append((str(out), label, source))
                added += 1
    return added
```

Now make the synthetic-data rows carry a source too, and write 3 columns. In `main`, change every `rows.append((str(out), label))` to `rows.append((str(out), label, "synthetic"))` (there are 5 such sites: pos, hardneg via `synth_set`, speechneg, neg_raw, neg_syn). Update `synth_set` to append `(..., label, tag_source)` — pass a `source` arg: change its signature to `def synth_set(phrase, label, tag, base_per_voice, aug_each, source)` and its append to `rows.append((str(out), label, source))`; update the two call sites to pass `"synthetic_pos"` and `"synthetic_hardneg"`. Then call `ingest_real` before the shuffle:

```python
    nreal = ingest_real(cfg, rows, win, noise_pool)
    print(f"[gen] real clips ingested: {nreal}")
```

And update the manifest writer header + rows:

```python
    with open(data / "manifest.csv", "w", newline="") as f:
        wr = csv.writer(f); wr.writerow(["path", "label", "source"]); wr.writerows(rows)
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd tools/wakeword && python -m pytest tests/test_ingest_real.py -q`
Expected: PASS (1 test).

- [ ] **Step 6: Add pytest to requirements and commit**

Append `pytest` to `tools/wakeword/requirements.txt`. Then:

```bash
git add tools/wakeword/config.yaml tools/wakeword/gen_data.py tools/wakeword/tests/test_ingest_real.py tools/wakeword/requirements.txt
git commit -m "feat(wakeword): ingest real recorded clips + source-tag manifest rows"
```

---

### Task 5: Honest held-out split (real sources go entirely to val)

**Files:**
- Modify: `tools/wakeword/dataset.py` (`load_manifest` reads the source column; add `split_by_source`)
- Modify: `tools/wakeword/train.py` and `tools/wakeword/eval.py` (use the new split; hold out `real.holdout_sources`)
- Test: `tools/wakeword/tests/test_split.py`

**Interfaces:**
- Produces: `load_manifest(path) → list[(path, label, source)]` (now 3-tuples); `split_by_source(rows, val_frac, seed, holdout_sources) → (train_rows, val_rows)` where **every row whose source is in `holdout_sources` is in val, none in train**, and the remaining rows are split randomly by `val_frac`.
- Consumes: `WakeDataset` must accept 3-tuples (ignore the source at `__getitem__`).

- [ ] **Step 1: Write the failing test**

```python
# tools/wakeword/tests/test_split.py
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dataset import split_by_source

def test_holdout_sources_are_entirely_in_val():
    rows = [("a.wav", 1, "real_pos_bt"), ("b.wav", 1, "real_pos_bt"),
            ("c.wav", 0, "real_amb"), ("d.wav", 1, "synthetic_pos"),
            ("e.wav", 0, "synthetic"), ("f.wav", 0, "synthetic")]
    train, val = split_by_source(rows, val_frac=0.5, seed=1, holdout_sources=["real_pos_bt", "real_amb"])
    val_sources = {r[2] for r in val}
    train_sources = {r[2] for r in train}
    assert "real_pos_bt" in val_sources and "real_amb" in val_sources
    assert "real_pos_bt" not in train_sources and "real_amb" not in train_sources
    # the 3 synthetic rows are split by val_frac (≈ half)
    assert len(train) >= 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd tools/wakeword && python -m pytest tests/test_split.py -q`
Expected: FAIL — `ImportError: cannot import name 'split_by_source'`.

- [ ] **Step 3: Implement the source-aware split**

In `tools/wakeword/dataset.py`, update `load_manifest` to read 3 columns and add `split_by_source`:

```python
def load_manifest(path):
    rows = []
    with open(path) as f:
        for r in csv.DictReader(f):
            rows.append((r["path"], int(r["label"]), r.get("source", "synthetic")))
    return rows


def split_by_source(rows, val_frac, seed, holdout_sources):
    holdout = set(holdout_sources or [])
    forced_val = [r for r in rows if r[2] in holdout]
    rest = [r for r in rows if r[2] not in holdout]
    rnd = random.Random(seed)
    rnd.shuffle(rest)
    n_val = int(len(rest) * val_frac)
    return rest[n_val:], forced_val + rest[:n_val]
```

Update `WakeDataset.__getitem__` to unpack 3-tuples:

```python
    def __getitem__(self, i):
        path, label, _source = self.rows[i]
        wav, _ = sf.read(path, dtype="float32")
```

- [ ] **Step 4: Wire train.py and eval.py to the new split**

In both `tools/wakeword/train.py` and `tools/wakeword/eval.py`, replace the `split_rows(rows, val_frac, seed)` call with:

```python
    holdout = cfg.get("real", {}).get("holdout_sources", [])
    train_rows, val_rows = split_by_source(rows, cfg["split"]["val_frac"], cfg["split"]["seed"], holdout)
```

and update the import from `dataset` to include `split_by_source` (drop `split_rows` if unused).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd tools/wakeword && python -m pytest tests/test_split.py tests/test_ingest_real.py -q`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add tools/wakeword/dataset.py tools/wakeword/train.py tools/wakeword/eval.py tools/wakeword/tests/test_split.py
git commit -m "feat(wakeword): source-aware holdout split — real sources go entirely to val"
```

---

### Task 6: Retrain on real data, gate on honest eval, export ONNX

**Files:**
- Modify: `tools/wakeword/config.yaml` (bump real-augment / holdout as needed)
- Output: `client/public/wake/suno_chotu.onnx` (overwrite baseline), `tools/wakeword/metrics.md`

This task is **empirical** — the acceptance test is the held-out real-data metrics gate, not a unit test.

- [ ] **Step 1: Generate the corpus with real data folded in**

Ensure the recorder captured (Task 3) and, so the honest holdout has content, that at least one positive source and the ambient are held out. In `config.yaml` set `real.holdout_sources: ["real_amb"]` plus split a portion of positives: capture a distinct **BT** positives pass so those files are named `real_pos_*` — to hold out BT specifically, temporarily rename that capture's dir source or (simpler) keep `holdout_sources: ["real_amb"]` and rely on `val_frac` for positives. Then:

```bash
cd tools/wakeword && caffeinate -imsu python gen_data.py --config config.yaml
```
Expected tail: `[gen] real clips ingested: N` (N>0) and `[gen] manifest.csv: … rows (… pos / … neg)`.

- [ ] **Step 2: Train (alone, caffeinated, MPS)**

```bash
cd tools/wakeword && caffeinate -imsu python train.py --config config.yaml
```
Expected: 25 epochs complete; a `runs/…/model.pt` (state_dict) is written; val loss printed per epoch. If OOM-killed, reduce `train.batch_size` to 32 and rerun (memory note: `Pages free` on macOS is misleading — watch `memory_pressure`/swap; run torch alone).

- [ ] **Step 3: Evaluate against the honest held-out gate**

```bash
cd tools/wakeword && python eval.py --config config.yaml
```
Expected: `metrics.md` written with a threshold sweep on **val that contains held-out real sources**, reporting false-reject rate on real positives and false-accepts/hour on real ambient. Record the lowest threshold that clears BOTH gate targets (`max_false_reject_rate: 0.10`, `max_false_accepts_per_hour: 2.0`). Unlike the baseline, metrics should now be **imperfect** (real data is harder) — that is the sign the eval is honest.

- [ ] **Step 4: Export the end-to-end ONNX**

```bash
cd tools/wakeword && python export_onnx.py --config config.yaml --e2e --out ../../client/public/wake/suno_chotu.onnx
```
Verify it runs in Python onnxruntime and I/O is `waveform[1,16000]→prob`:
```bash
python -c "import onnxruntime as ort, numpy as np; s=ort.InferenceSession('../../client/public/wake/suno_chotu.onnx'); print(s.get_inputs()[0].name, s.get_inputs()[0].shape, '->', s.get_outputs()[0].name)"
```
Expected: `waveform [1, 16000] -> prob`.

- [ ] **Step 5: Commit the model + metrics**

```bash
git add client/public/wake/suno_chotu.onnx tools/wakeword/metrics.md tools/wakeword/config.yaml
git commit -m "feat(wakeword): retrain on real multi-mic + TV data; honest held-out metrics"
```

---

### Task 7: Set the live threshold from the honest eval + verify on Sip & Kush

**Files:**
- Modify: `.worktrees/sling-kds-voice/client/.env` (set `VITE_WAKEWORD_THRESHOLD` to the gate-clearing value from Task 6)

- [ ] **Step 1: Point the client at the eval-chosen threshold**

Add to `client/.env` (do not commit `.env`):
```
VITE_WAKEWORD_THRESHOLD=<the value Task 6 Step 3 chose, e.g. 0.6>
```
`resolveWakeConfig` already reads `VITE_WAKEWORD_THRESHOLD` (`client/src/pages/owner/voice/wakeConfig.js`).

- [ ] **Step 2: Rebuild/refresh and confirm armed mode**

Hard-reload the app as Sip & Kush. Console must show:
`[sling-voice] wake mode: ON-DEVICE (gate armed)`

- [ ] **Step 3: Live acceptance on Sip & Kush**

With DevTools → Network filtered to `utterance`:
- Talk normally / leave the TV on for ~30 s **without** the wake phrase → **zero POSTs**.
- Say "Suno Chotu, table 4 ka order le" (normal voice, then soft, then over Bluetooth) → earcon fires + command runs.
- Record the real false-wake count over ~15 min and the miss rate across ~20 attempts (normal/soft/BT). If false-wakes are high, raise `VITE_WAKEWORD_THRESHOLD`; if misses are high, capture more positives in the failing condition (Task 3) and retrain (Task 6).

- [ ] **Step 4: Record the outcome**

Append the live numbers (false-wakes/15 min, miss rate by condition, chosen threshold) to `tools/wakeword/metrics.md` under a "Live — Sip & Kush" heading and commit:

```bash
git add tools/wakeword/metrics.md
git commit -m "docs(wakeword): live Sip & Kush acceptance numbers + chosen threshold"
```

---

## Self-Review

**Spec coverage (P0 scope):**
- Recorder captures through the selected mic incl. Bluetooth, whisper, TV → Tasks 1–3. ✓
- Writes 16 kHz mono 1 s clips straight into data dirs → Tasks 2–3. ✓
- Real positives + hard negs + ambient ingested into the corpus → Task 4. ✓
- Layer 1 stays speaker-independent (no architecture change; just real multi-speaker data) → Tasks 4–6. ✓
- Honest held-out eval (real sources entirely in val; fixes the fake-perfect baseline) → Tasks 5–6. ✓
- Model shipped + live-verified with an eval-derived threshold → Tasks 6–7. ✓
- (Biometric L2, speaker-lock L3, TTS cache — **out of P0 scope**, separate plans as noted in the spec phasing.)

**Placeholder scan:** No TBD/TODO; every code step has complete code; empirical steps (Task 6) give exact commands + expected output rather than a unit test, which is correct for a training run.

**Type consistency:** Manifest is `(path, label, source)` 3-tuples everywhere after Task 4; `load_manifest`, `split_by_source`, `WakeDataset.__getitem__`, and `ingest_real` all agree. `encodeWav`/`decodeWav`/`centerWindow` signatures match between `wav.mjs` (Task 1), `record-server.mjs` (Task 2), and `record.html` (Task 3). `saveClip` validates the exact 16000/1/16000 shape the recorder produces.
