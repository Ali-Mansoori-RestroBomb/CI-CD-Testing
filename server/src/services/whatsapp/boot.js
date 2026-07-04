import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import { sessionManager } from './sessionManager.js';

/**
 * On server boot, reconnect every previously-linked WhatsApp instance (those with
 * persisted creds — creds.me is only set after a successful pairing). Baileys resumes
 * from stored auth-state, so these connect WITHOUT a new QR.
 *
 * Reconnections are STAGGERED with a jittered gap so we never fire N logins at WhatsApp
 * simultaneously (a ban signal). Runs in the background — never blocks server startup.
 */
export async function bootWhatsapp({
  link = (k) => sessionManager.link(k),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  rng = Math.random,
  minGapMs = 3000,
  maxGapMs = 8000,
} = {}) {
  const states = await WhatsappAuthState.find({ 'creds.me': { $exists: true } }).select('instanceKey').lean();
  const keys = states.map((s) => s.instanceKey);
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) await sleep(Math.round(minGapMs + rng() * (maxGapMs - minGapMs)));
    try { await link(keys[i]); } catch { /* sessionManager logs; keep going */ }
  }
  return keys;
}
