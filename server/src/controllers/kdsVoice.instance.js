import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createSarvamTtsProvider } from '../services/voice/providers/sarvamTts.js';
import { makeKdsVoiceController } from './kdsVoice.controller.js';
import ChotuScopeAudit from '../models/ChotuScopeAudit.js';
import { makeScopeGate } from '../services/chotu/voiceGate.js';

const ACTIVE = ['received', 'preparing', 'ready', 'out_for_delivery'];
const loadOrder = (rid, oid) =>
  Order.findOne({ _id: oid, restaurantId: rid, status: { $in: ACTIVE } })
    .select('tableNumber tokenNumber orderNumber items status')
    .lean();
const loadVoiceSettings = (rid) =>
  Restaurant.findById(rid).select('settings.kds').lean().then((r) => r?.settings?.kds || null);

// C9: the fields scope.js judges plan reach and flags from.
const scopeGate = makeScopeGate({
  loadRestaurant: (rid) => Restaurant.findById(rid).select('plan settings.smartFeatures flags').lean(),
  audit: (row) => ChotuScopeAudit.create(row),
});

let controller;
try {
  // translit (NOT codemix) — codemix returns native script the romanized grammar can't match (Phase A, 2026-07-16).
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  const tts = createSarvamTtsProvider();
  controller = makeKdsVoiceController({ stt, tts, loadOrder, loadVoiceSettings, scopeGate });
} catch (err) {
  // No SARVAM_API_KEY → degrade to 503 so the server still boots.
  console.warn('[kds-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCallout: unavailable };
}
export default controller;
