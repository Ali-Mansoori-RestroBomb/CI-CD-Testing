import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import VoiceMiss from '../models/VoiceMiss.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { makePosVoiceController } from './posVoice.controller.js';

const loadMenu = (rid) =>
  MenuItem.find({ restaurantId: rid }).select('_id name category priceVariants aliases').lean();

const loadVoiceSettings = (rid) =>
  Restaurant.findById(rid).select('settings.fastPos').lean()
    .then((r) => ({ enabled: r?.settings?.fastPos?.voiceEnabled !== false }));

const logMiss = (rid, m) => VoiceMiss.create({ restaurantId: rid, surface: 'floor', ...m });

let controller;
try {
  // translit (NOT codemix) — Phase A: codemix returns native script the grammar can't match.
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  controller = makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss });
} catch (err) {
  console.warn('[pos-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCorrection: unavailable };
}
export default controller;
