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
    if (req.method === 'GET' && req.url === '/wav.mjs') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(readFileSync(join(HERE, 'wav.mjs')));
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
