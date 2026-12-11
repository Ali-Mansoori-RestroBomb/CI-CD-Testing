// server/src/controllers/posVoiceGuest.instance.js
import Restaurant from '../models/Restaurant.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { suggestForGuest } from '../services/voice/guest/guestAnswer.js';
import { makePosVoiceGuestController } from './posVoiceGuest.controller.js';

/** Composition root for F6's guest route (#176). */

let _stt;
let _sttTried = false;
function getStt() {
  if (_sttTried) return _stt;
  _sttTried = true;
  try {
    _stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  } catch (err) {
    console.warn('[guest-assist] disabled:', err.message);
    _stt = null;
  }
  return _stt;
}

const loadRestaurant = (rid) =>
  Restaurant.findById(rid).select('flags.posVoiceGuestAssist settings.fastPos.voiceEnabled').lean();

async function whisper(w) {
  const { getSpine } = await import('../services/voice/dialog/spine.instance.js');
  const spine = getSpine();
  if (!spine) return false;
  await spine.whisperer.whisper(w);
  return true;
}

export default makePosVoiceGuestController({ getStt, loadRestaurant, suggest: suggestForGuest, whisper });
