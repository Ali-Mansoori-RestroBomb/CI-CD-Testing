import Order from '../models/Order.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createSarvamTtsProvider } from '../services/voice/providers/sarvamTts.js';
import { makeKdsVoiceController } from './kdsVoice.controller.js';

const ACTIVE = ['received', 'preparing', 'ready', 'out_for_delivery'];
const loadOrder = (rid, oid) =>
  Order.findOne({ _id: oid, restaurantId: rid, status: { $in: ACTIVE } })
    .select('tableNumber tokenNumber orderNumber items')
    .lean();

let controller;
try {
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'codemix' });
  const tts = createSarvamTtsProvider();
  controller = makeKdsVoiceController({ stt, tts, loadOrder });
} catch (err) {
  // No SARVAM_API_KEY → degrade to 503 so the server still boots.
  console.warn('[kds-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCallout: unavailable };
}
export default controller;
