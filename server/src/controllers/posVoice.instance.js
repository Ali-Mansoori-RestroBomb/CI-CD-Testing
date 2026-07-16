import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import VoiceMiss from '../models/VoiceMiss.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createLlmFallback } from '../services/voice/llmFallback.js';
import { createAliasPromoter } from '../services/voice/aliasPromoter.js';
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
  const llm = createLlmFallback(); // null without an OPENAI/ANTHROPIC/CLAUDE key → tier off
  if (llm) console.log(`[pos-voice] LLM fallback active (${llm.provider})`);
  const promoter = createAliasPromoter({ VoiceMiss, MenuItem });
  controller = makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss, llm, promoter });
} catch (err) {
  console.warn('[pos-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCorrection: unavailable };
}
export default controller;
