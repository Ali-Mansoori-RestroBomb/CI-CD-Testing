import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import VoiceMiss from '../models/VoiceMiss.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createLlmFallback } from '../services/voice/llmFallback.js';
import { createAliasPromoter } from '../services/voice/aliasPromoter.js';
import { makePosVoiceController } from './posVoice.controller.js';
import { replyIntent } from '../services/voice/dialog/replyIntent.js';
import ChotuScopeAudit from '../models/ChotuScopeAudit.js';
import { makeScopeGate } from '../services/chotu/voiceGate.js';
import { askAnswerer } from '../services/chotu/askAnswer.instance.js';
import { tableTab } from '../services/voice/tableTab.instance.js';

const loadMenu = (rid) =>
  MenuItem.find({ restaurantId: rid }).select('_id name category priceVariants aliases').lean();

const loadVoiceSettings = (rid) =>
  Restaurant.findById(rid).select('settings.fastPos flags.posVoiceGuestAssist').lean()
    .then((r) => ({
      enabled: r?.settings?.fastPos?.voiceEnabled !== false,
      // F6 (#176): whether "table chalu kar do" opens a guest-listening window.
      guestAssist: r?.flags?.posVoiceGuestAssist === true,
    }));

// The controller tags every miss with the speaker's surface (C3), so nothing is hardcoded here.
const logMiss = (rid, m) => VoiceMiss.create({ restaurantId: rid, ...m });

/** "ho gaya" to a question Chotu asked this person → the spine. Null when not an answer. */
async function dialogReply({ staffId, transcript }) {
  if (!staffId) return null;
  const intent = replyIntent(transcript);
  if (!intent) return null;
  const { getSpine } = await import('../services/voice/dialog/spine.instance.js');
  const spine = getSpine();
  if (!spine) return null;
  const state = await spine.runner.onReply({ from: String(staffId), intent, woken: false });
  return state?.phase === 'answered' ? { questionId: state.id, about: state.about } : null;
}

// C9: the fields scope.js judges plan reach and flags from.
const scopeGate = makeScopeGate({
  loadRestaurant: (rid) => Restaurant.findById(rid).select('plan settings.smartFeatures flags').lean(),
  audit: (row) => ChotuScopeAudit.create(row),
});

let controller;
try {
  // translit (NOT codemix) — Phase A: codemix returns native script the grammar can't match.
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  const llm = createLlmFallback(); // null without an OPENAI/ANTHROPIC/CLAUDE key → tier off
  if (llm) console.log(`[pos-voice] LLM fallback active (${llm.provider})`);
  const promoter = createAliasPromoter({ VoiceMiss, MenuItem });
  controller = makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss, llm, promoter, dialogReply, scopeGate, askAnswerer, tableTab });
} catch (err) {
  console.warn('[pos-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCorrection: unavailable };
}
export default controller;
