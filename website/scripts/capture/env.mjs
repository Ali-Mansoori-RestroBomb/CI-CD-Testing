/**
 * Reads scripts/capture/.env.capture — the one place the capture pipeline
 * learns which local stack to talk to.
 *
 * That file is gitignored and machine-specific: ports move around because
 * macOS ControlCenter squats on 5000 and other dev sessions hold 5173, so
 * hardcoding them anywhere else guarantees a stale constant.
 */
import { readFileSync } from 'node:fs';

const path = new URL('.env.capture', import.meta.url);

let raw;
try {
  raw = readFileSync(path, 'utf8');
} catch {
  console.error('capture: scripts/capture/.env.capture is missing — see scripts/capture/README.md');
  process.exit(1);
}

export const CAPTURE_ENV = Object.fromEntries(
  raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    })
);
