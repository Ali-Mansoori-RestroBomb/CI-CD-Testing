// client/src/pages/owner/voice/serverDraft.js
// Where flags.posVoiceServerDraft is on, what a person says goes to POST /pos/voice/turn:
// the server holds the order and says what to say back (contract C1). This is the web
// side of that: it posts the turn, speaks the answer and publishes the draft for
// VoiceDraftCard. The screen's cart is not involved.
import axios from '../../../api/axiosInstance.js';
import { useVoiceDraftStore } from '../../../store/voiceDraftStore.js';
import { useAuthStore } from '../../../store/authStore.js';
import { isAwake, refreshAttention, speakText, stopSpeaking, unduckSpeaking } from '../../../services/slingSpeaker.js';
import { detectWake } from './posVoiceLogic.js';

const DEVICE_KEY = 'chotu_device_id';

// crypto.randomUUID is undefined on a LAN origin (the offline hub), so it cannot be relied on.
function mintId(prefix) {
  const rand = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}

// Per person as well as per browser: two people signing in on one tablet must not
// share an id, or the second would carry on with the first one's order.
export function deviceId() {
  const key = `${DEVICE_KEY}:${useAuthStore.getState().user?.id || 'anon'}`;
  try {
    const held = localStorage.getItem(key);
    if (held) return held;
    const minted = mintId('web');
    localStorage.setItem(key, minted);
    return minted;
  } catch {
    return mintId('web');
  }
}

/**
 * With biometrics on, the check runs in the browser after the server has answered,
 * which is too late for a turn the server has already applied. Those stores stay on
 * the screen-side cart until the check can run first.
 */
export function serverDraftOn(restaurant) {
  return restaurant?.flags?.posVoiceServerDraft === true && restaurant?.flags?.posVoiceBiometric !== true;
}

export function refreshDraft(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/pos/voice/draft`)
    .then(({ data }) => { useVoiceDraftStore.getState().setDraft(data?.draft ?? null); })
    .catch(() => {}); // Keep showing the last known draft through a network blip.
}

/**
 * Same signature as the hook's default poster; the hook treats kind 'turn' as handled.
 *
 * #267 barge-in: speech over Chotu goes out marked asleep, so the server applies it only
 * when it was addressed ("chotu, …"). The server applies a turn before the browser could
 * judge it, so Chotu's own echo must never reach the draft un-addressed.
 */
export async function postTurn(restaurantId, wavBlob, { bargeIn = false } = {}) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/pos/voice/turn`, wavBlob, {
    headers: {
      'Content-Type': 'audio/wav',
      'x-chotu-device-id': deviceId(),
      'x-chotu-turn-id': mintId('t'),
      ...(isAwake() && !bargeIn ? {} : { 'x-chotu-listen': 'asleep' }),
    },
  });
  const spoken = (data.speak || []).map((w) => w.text).filter(Boolean);
  let bargedIn = false;
  if (bargeIn) {
    bargedIn = detectWake(data.transcript).wake;
    if (bargedIn) stopSpeaking(); else unduckSpeaking();
  }
  if (spoken.length) {
    refreshAttention();
    speakText(restaurantId, spoken.join(' '));
    if (data.draft) useVoiceDraftStore.getState().setDraft(data.draft);
    // No draft in the answer means either it just closed (punched, cancelled) or this
    // turn did not touch it (a question, a refusal). Only the server knows which.
    else refreshDraft(restaurantId);
  }
  return { transcript: data.transcript, kind: 'turn', bargedIn, action: { action: 'none', reason: 'server_draft' } };
}
