/**
 * Piper text-to-speech provider (self-hosted) — fast, CPU-only, runs on our own server.
 * Implements the synthesize half of the VoiceProvider contract → WAV audio buffer.
 *
 * Needs the piper binary + a voice model (.onnx):
 *   PIPER_BIN   (default 'piper')           — the piper executable
 *   PIPER_VOICE (path to a *.onnx voice)    — e.g. a Hindi voice for Hinglish callouts
 * Install: pip3 install piper-tts; download a hi_IN voice from rhasspy/piper-voices.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function createPiperProvider({
  // PIPER_BIN may be a single binary ('piper') or a command with args
  // ('python3 -m piper') — we split on spaces so both work.
  bin = process.env.PIPER_BIN || 'python3 -m piper',
  voice = process.env.PIPER_VOICE,
} = {}) {
  async function synthesize(text) {
    if (!voice) throw new Error('PIPER_VOICE (path to a .onnx voice model) is not set');
    const dir = await mkdtemp(join(tmpdir(), 'piper-'));
    const out = join(dir, 'out.wav');
    try {
      await new Promise((resolve, reject) => {
        const [cmd, ...preArgs] = String(bin).trim().split(/\s+/);
        const p = spawn(cmd, [...preArgs, '--model', voice, '--output_file', out]);
        const errs = [];
        p.stderr.on('data', (d) => errs.push(d));
        p.on('error', reject);
        p.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`piper exited ${code}: ${Buffer.concat(errs).toString().slice(0, 300)}`))
        );
        p.stdin.write(String(text));
        p.stdin.end();
      });
      const audio = await readFile(out);
      return { text, audio, format: 'wav' };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return { name: 'piper', voiceId: `piper|${voice || ''}`, synthesize };
}
