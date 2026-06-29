/**
 * End-to-end voice smoke test: Piper TTS → WAV → Sarvam STT → command grammar.
 * Proves the self-hosted TTS + cloud Hinglish STT + intent matching all work together.
 *
 * Prereqs:
 *   - SARVAM_API_KEY in server/.env
 *   - Piper installed (pip3 install piper-tts) + a Hindi voice at PIPER_VOICE
 *     (default: voices/hi_IN-pratham-medium.onnx)
 *
 * Usage: cd server && node --env-file=.env src/scripts/voice-roundtrip.js "ho gaya"
 */
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createPiperProvider } from '../services/voice/providers/piper.js';
import { matchCommand } from '../services/voice/commandGrammar.js';
import { routeUtterance } from '../services/voice/voiceRouter.js';

const phrase = process.argv[2] || 'ho gaya';
const voice = process.env.PIPER_VOICE || 'voices/hi_IN-pratham-medium.onnx';

const piper = createPiperProvider({ voice });
console.log(`[1] Piper TTS: "${phrase}"`);
const { audio } = await piper.synthesize(phrase);
console.log(`    → ${audio.length} bytes WAV (self-hosted, no cloud)`);

const sarvam = createSarvamProvider(); // reads SARVAM_API_KEY from env
console.log(`[2] Sarvam STT (${sarvam.model})…`);
const { transcript, languageCode } = await sarvam.transcribe(audio, { filename: 'cmd.wav' });
console.log(`    → transcript: "${transcript}"  [${languageCode}]`);

const cmd = matchCommand(transcript);
const route = routeUtterance(transcript);
console.log(`[3] command grammar → intent: ${cmd.intent ?? '(none)'}`);
console.log(`    router → ${JSON.stringify(route)}`);
console.log(`\n${cmd.intent ? '✓ round-trip OK' : '⚠ transcript did not match a command — try a clearer phrase or check the model'}`);
