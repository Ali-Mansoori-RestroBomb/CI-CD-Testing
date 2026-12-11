// client/src/components/sling/GlobalVoiceMic.jsx
// Sling's voice ear for the WHOLE owner app — one toggle, reachable from any page.
//
// Coordination (so there is never more than one live mic): this global ear and the
// Fast POS mic share ONE persisted on/off flag ('sling_voice_on:<rid>') and are
// route-gated. On the Fast POS route the POS surface owns the mic (deep order loop);
// everywhere else THIS mic runs and handles the two things that make sense off-POS:
//   • "chotu table 4 ka order le" / "table 4 pe do cappuccino" → jump to Fast POS and
//     open that table (the order half rides along), so staff can start an order from
//     anywhere without first navigating.
//   • "sling, aaj kitna business hua?" (a question) → open the Ask panel.
// Order commands with no table context off-POS get a spoken nudge to open a table.
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import useSlingPosVoice, { utteranceHeaders } from '../../pages/owner/voice/useSlingPosVoice.js';
import { resolveWakeConfig } from '../../pages/owner/voice/wakeConfig.js';
import { wakeEngineFor } from '../../pages/owner/voice/wakeWord.js';
import { createEmbedder, verifyOwner } from '../../pages/owner/voice/speakerEmbed.js';
import { useAuthStore } from '../../store/authStore.js';
import { decideGlobalVoice, readyNoticeForViewer, READY_NOTICE_EVENT } from './globalVoiceDecision.js';
import { useSocket } from '../../hooks/useSocket.js';
import { playEarcon } from '../../pages/owner/voice/earcon.js';
import { speakText } from '../../services/slingSpeaker.js';
import { voiceAgentOn } from '../../pages/owner/voice/voiceGate.js';
import { serverDraftOn, postTurn } from '../../pages/owner/voice/serverDraft.js';

const FAST_POS_PATH = '/qsr-pos';

// Same endpoint the POS mic posts to, marked as coming from off the POS: with no cart
// on screen, "total kitna hua" is answered from the floor instead of redirected (#267).
async function postOffPosUtterance(restaurantId, wavBlob, opts) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/pos/voice/utterance`, wavBlob, {
    headers: { ...utteranceHeaders(opts), 'x-chotu-context': 'off_pos' },
  });
  return data;
}
export const voiceFlagKey = (rid) => `sling_voice_on:${rid}`;
export const pendingOpenKey = (rid) => `sling_pending_open:${rid}`;

// canAsk: the Ask panel is mounted for this person (owner/manager on brainAsk).
// Without it a question has nowhere to go, so it is answered aloud instead.
export default function GlobalVoiceMic({ restaurant, onQuestion, canAsk = false }) {
  const restaurantId = restaurant?._id;
  // The signed-in person. Their id is what turns the biometric from "is this any
  // enrolled voice" into "is this THIS person" — see verifyOwner.
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const location = useLocation();
  const enabledPlan = voiceAgentOn(restaurant);
  const onFastPos = location.pathname.startsWith(FAST_POS_PATH);
  const onKitchen = location.pathname === '/kitchen' ||
  location.pathname.startsWith('/kitchen/');

  const persistedOn = (() => {
    try { return localStorage.getItem(voiceFlagKey(restaurantId)) === '1'; } catch { return false; }
  })();

  const speak = useCallback((t) => speakText(restaurantId, t), [restaurantId]);

  // Hand an "open this table (and maybe run this order)" off to Fast POS: stash the
  // target, then navigate. SpotMapPage drains the stash on mount.
  const jumpToTable = useCallback((table, then) => {
    try { localStorage.setItem(pendingOpenKey(restaurantId), JSON.stringify({ table, then: then || null, ts: Date.now() })); } catch { /* ignore */ }
    playEarcon();
    speak(`Table ${table} khol raha hoon`);
    navigate(FAST_POS_PATH);
  }, [restaurantId, navigate, speak]);

  // The rules (which role may be navigated where, what gets spoken) live in
  // globalVoiceDecision.js; this only carries them out.
  const role = user?.role;
  const handleAction = useCallback((reply) => {
    const d = decideGlobalVoice({ ...reply, role, canAsk: !!canAsk && !!onQuestion });
    switch (d.type) {
      case 'ask':
        playEarcon(880, 120);
        onQuestion(d.question);
        break;
      // Includes the server-decided lines (an answer to a permitted question, a
      // C9 refusal) — decideGlobalVoice reads them off `speak` / action.text.
      case 'speak':
        if (d.earcon) playEarcon(880, 120);
        speak(d.text);
        break;
      case 'open_table':
        jumpToTable(d.table, d.then);
        break;
      case 'open_counter':
        playEarcon();
        speak('Fast POS khol raha hoon');
        navigate(FAST_POS_PATH);
        break;
      default:
        break;
    }
  }, [role, canAsk, jumpToTable, navigate, speak, onQuestion]);

  // On-device wake gate — armed only when the store's flag + model asset are present;
  // otherwise `undefined` → hook keeps today's send-everything + server detectWake behavior.
  const cfg = resolveWakeConfig(restaurant, import.meta.env);
  const wakeFactory = wakeEngineFor(cfg);

  // L2 biometric — load the speaker encoder once when enabled; verifySpeaker embeds the
  // wake clip and checks it against THIS person's own voiceprint. If the encoder fails to
  // load we return a sentinel (never a hard block) so voice degrades to L1-only wake
  // instead of going dead.
  //
  // 1-to-1 against the signed-in staff member, not a search across the restaurant. The
  // session already answers WHO this is, so the only open question is whether the voice
  // matches them — which is both more accurate at the same threshold and immune to one
  // person's print matching another's voice.
  const bio = cfg.biometric;
  const embedderRef = useRef(null);
  useEffect(() => {
    if (!bio.enabled) { embedderRef.current = null; return undefined; }
    let alive = true;
    createEmbedder({ modelUrl: bio.encoderUrl }).then((e) => { if (alive) embedderRef.current = e; });
    return () => { alive = false; embedderRef.current = null; };
  }, [bio.enabled, bio.encoderUrl]);
  const verifySpeaker = bio.enabled
    ? async (float32) => {
        const e = embedderRef.current;
        if (!e?.ready) return { label: 'unverified' }; // encoder not ready → don't block (L1)
        const vec = await e.embed(float32);
        if (!vec) return { label: 'unverified' };
        const r = verifyOwner(vec, bio.enrollments, {
          staffId: user?.id,
          channel: bio.channel,
          threshold: bio.acceptThreshold,
          // A roadside counter is surrounded by strangers, so those stores fail
          // closed rather than running unprotected. Everywhere else an unenrolled
          // staff member still works — L1 wake is unaffected.
          requireEnrollment: bio.requireEnrollment,
        });
        return r.ok ? { label: r.reason, score: r.score } : null;
      }
    : undefined;

  const { voiceOn, awake, lastHeard, start, stop } = useSlingPosVoice({
    restaurantId,
    // Route-gated: yield the mic to the POS surface on Fast POS.
    enabled: !!enabledPlan && !!restaurantId && !onFastPos && !onKitchen,
    onAction: handleAction,
    autoStart: persistedOn && !onFastPos && !onKitchen,
    createWakeEngine: wakeFactory,
    verifySpeaker,
    postUtterance: serverDraftOn(restaurant) ? postTurn : postOffPosUtterance,
  });

  // #265 RDY-01: the kitchen marked an order ready — Chotu tells the captain who
  // punched it ("Table 10 ka Omelette ready hai."). Spoken only for someone who
  // has Chotu's voice on (the shared flag, so it still speaks on Fast POS where
  // the POS surface owns the mic); the bubble shows it either way.
  const socket = useSocket();
  useEffect(() => {
    if (!socket || !enabledPlan || !restaurantId) return undefined;
    const onReady = (notice) => {
      if (!readyNoticeForViewer(notice, { userId: user?.id, role })) return;
      let on = false;
      try { on = localStorage.getItem(voiceFlagKey(restaurantId)) === '1'; } catch { /* ignore */ }
      if (!on) return;
      playEarcon(880, 120);
      speak(notice.text);
    };
    socket.on(READY_NOTICE_EVENT, onReady);
    return () => { socket.off(READY_NOTICE_EVENT, onReady); };
  }, [socket, enabledPlan, restaurantId, user?.id, role, speak]);

  if (!enabledPlan || !restaurantId) return null;

  const toggle = () => {
    if (voiceOn) {
      try { localStorage.setItem(voiceFlagKey(restaurantId), '0'); } catch { /* ignore */ }
      stop();
    } else {
      try { localStorage.setItem(voiceFlagKey(restaurantId), '1'); } catch { /* ignore */ }
      start();
    }
  };

  // On Fast POS the POS mic renders its own control — hide this one to avoid two.
  if (onFastPos || onKitchen) return null;

  const active = voiceOn;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={active ? 'Turn Sling voice off' : 'Turn Sling voice on'}
      aria-pressed={active}
      title={active ? (awake ? (lastHeard || 'Bolo…') : 'Sling sun raha hai — "chotu" bolo') : 'Sling voice'}
      className={`relative inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
        active
          ? (awake ? 'border-green-400 bg-green-100 text-green-700 animate-pulse' : 'border-green-300 bg-green-50 text-green-700')
          : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
      }`}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
        <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v3" />
      </svg>
    </button>
  );
}
