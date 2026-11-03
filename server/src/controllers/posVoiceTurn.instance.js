import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import VoiceMiss from '../models/VoiceMiss.js';
import VoiceDraft from '../models/VoiceDraft.js';
import VoiceTurn from '../models/VoiceTurn.js';
import ChotuScopeAudit from '../models/ChotuScopeAudit.js';
import { createManualOrder } from './order.controller.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { synthesizeCached } from '../services/voice/tts.instance.js';
import { makeScopeGate } from '../services/chotu/voiceGate.js';
import { askAnswerer } from '../services/chotu/askAnswer.instance.js';
import { replyIntent } from '../services/voice/dialog/replyIntent.js';
import { makeDraftStore } from '../services/voice/draft/draftStore.js';
import { makeTurnLog } from '../services/voice/draft/turnLog.js';
import { makeDraftTurn } from '../services/voice/draft/draftTurn.js';
import { makeSpeaker } from '../services/voice/draft/speakLines.js';
import { makePunchDraft } from '../services/voice/draft/punchDraft.js';
import { makePosVoiceTurnController } from './posVoiceTurn.controller.js';
import { tableTab } from '../services/voice/tableTab.instance.js';

/**
 * Composition root for the C1 turn route (F3, #172). Builds with no API keys:
 * a JSON turn needs no STT, and every spoken line falls back to a bundled clip
 * when TTS is unavailable. Only an audio turn needs Sarvam.
 */

let _stt;
let _sttTried = false;
function getStt() {
  if (_sttTried) return _stt;
  _sttTried = true;
  try {
    // translit, as on the utterance route — codemix returns script the grammar cannot match.
    _stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  } catch (err) {
    console.warn('[pos-voice-turn] audio turns disabled:', err.message);
    _stt = null;
  }
  return _stt;
}

const loadRestaurant = (rid) =>
  Restaurant.findById(rid).select('flags settings.fastPos.voiceEnabled').lean();

// isAvailable: a dish that is out must be said to be out, not acked and then
// silently dropped by the punch.
const loadMenu = (rid) =>
  MenuItem.find({ restaurantId: rid }).select('_id name category priceVariants aliases isAvailable').lean();

// A spoken table number is a dine-in table (rooms share the number space in some
// stores; dine_in sorts first). Never the counter pseudo-table.
const findTable = (rid, tableNumber) =>
  Table.findOne({ restaurantId: rid, tableNumber, isActive: true, tableType: { $ne: 'counter' } })
    .sort({ tableType: 1 }).select('_id tableNumber isAc').lean();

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

const scopeGate = makeScopeGate({
  loadRestaurant: (rid) => Restaurant.findById(rid).select('plan settings.smartFeatures flags').lean(),
  audit: (row) => ChotuScopeAudit.create(row),
});

const draftStore = makeDraftStore({ VoiceDraft });
const draftTurn = makeDraftTurn({
  store: draftStore,
  loadMenu,
  findTable,
  punch: makePunchDraft({ createManualOrder }),
});

export default makePosVoiceTurnController({
  getStt,
  loadRestaurant,
  draftTurn,
  draftStore,
  turnLog: makeTurnLog({ VoiceTurn }),
  speak: makeSpeaker({ synthesize: synthesizeCached }),
  scopeGate,
  dialogReply,
  askAnswerer,
  tableTab,
  logMiss: (rid, m) => VoiceMiss.create({ restaurantId: rid, ...m }),
});
