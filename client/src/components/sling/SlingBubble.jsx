import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchFloorSignals, fetchUpsellRoi, speakLine } from '../../api/brain.js';
import { playB64 } from '../../services/slingSpeaker.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useSlingCoachStore } from '../../store/slingCoachStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Chotu from '../chotu/Chotu.jsx';
import { useChotuFollower } from '../chotu/useChotuFollower.js';
import BrainAskInline from '../brain/BrainAskInline.jsx';
import { useAuthStore } from '../../store/authStore.js';
import { readyNoticeForViewer, READY_NOTICE_EVENT } from './globalVoiceDecision.js';

// Sling console palette (its own dark-amber world, sits ON the app)
const SL = {
  bg: '#17120C', s2: '#221A11', s3: '#2C2216', ink: '#F4EBDD', ink2: '#AC9C86',
  line: 'rgba(244,235,221,0.12)', acc: '#F0722F', acc2: '#F5B03A',
};
const SEV = { crit: '#E7604A', warn: '#E4A63D', good: '#38C08A', momentum: '#F0722F' };
const TAG = {
  upsell: 'BECHO', forgotten_tab: 'DEKHO', stale_session: 'DEKHO', reengage: 'DEKHO',
  pace: 'PEAK', slow_hour: 'SLOW', slow_day: 'SLOW', rush_prep: 'PREP',
  staff_streak: 'STREAK', missed_upsell: 'YAAD',
};
// When there's nothing operational to say, Sling still talks — so it feels alive, not frozen.
const BANTER = [
  'sab set hai boss 😎',
  'counter clear — chai break? ☕',
  'aaj smooth chal raha 👍',
  'main dekh raha hoon 👀 tension mat lo',
  'quiet hai... kuch bech ke dikhao 😏',
  'sab control mein 💪 bulao toh main hoon',
  'shaanti hai — enjoy the calm 🙂',
];
// Instant reactions — fired by live socket events so Sling visibly responds the moment something happens.
const FLASH = {
  'order:new': (o) => `naya order aaya 👀 ${o?.orderNumber ? '— ' + o.orderNumber : ''}`.trim(),
  'order:pending_approval': () => 'order approve karna hai 🔔',
  'order:ready': (o) => `order ready 🍽️ ${o?.orderNumber ? '— ' + o.orderNumber : ''}`.trim(),
  'bill:requested': () => 'table bill maang raha hai 💳',
  'menu:availability_changed': () => 'stock update aaya 📦 — dekh lo',
};
const strip = (s) => (s || '').replace(/<[^>]+>/g, '');

// Warm, human Hinglish phrasing so Sling sounds like a friendly veteran captain in your ear,
// not a robot reading commands. Picked deterministically per item → consistent + cache-friendly.
const SAY = {
  add: [
    (item, seed) => `Arre ${seed} ke saath ek ${item} bhi bol de na, mast jodi hai!`,
    (item, seed) => `Boss, ${item} suggest kar de — ${seed} ke saath customer ko pasand aayega.`,
    (item) => `Ek ${item} bhi offer kar de yaar, bill bhi badhega aur customer bhi khush.`,
    (item, seed) => `${seed} liya hai toh ${item} zaroor try karwa, chal jaayega!`,
  ],
  sizeup: [
    (base, to) => `Arre ${base} ${to} karwa le na, thoda zyada enjoy karenge!`,
    (base) => `Boss, ${base} bada kar de — paisa vasool ho jaayega.`,
    (base, to) => `${base} ${to} bol de yaar, customer bhookhe lag rahe hain!`,
  ],
  combo: [
    () => `Arre ye toh combo ban raha hai — bol de na, saving bhi milegi!`,
    () => `Boss, isko combo bana de — customer ko deal pasand aayegi.`,
  ],
};
const hashStr = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const pickSay = (arr, seed) => arr[hashStr(seed) % arr.length];
// Strip tags + emoji/symbols so TTS reads a clean line.
const speakable = (s) => strip(s)
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu, '')
  .replace(/\s+/g, ' ').trim();
const CW = 344;
const CH = 380;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

export default function SlingBubble({ restaurantId }) {
  const socket = useSocket();
  // C7, one face. Tier 'off' is exactly "no chotuNotes flag" (services/chotu/tier.js), so
  // this is the whole gate: chotuFull only separates light from full, and light has the face.
  // Flag off, this renders the orb every other store has always had.
  const restaurant = useRestaurant();
  const chotuFace = restaurant?.flags?.chotuNotes === true;
  // The voice master switch silences the bubble too (no voice anywhere, QA case FLAG-1).
  const voiceOn = restaurant?.flags?.posVoiceSpine === true;
  const coach = useSlingCoachStore((s) => s.coach);         // live cart-context from the take-order screen
  const addItem = useSlingCoachStore((s) => s.addHandler);   // one-tap: drop a suggestion into the cart
  const sizeUpItem = useSlingCoachStore((s) => s.sizeUpHandler); // one-tap: upgrade a cart line's variant
  const [signals, setSignals] = useState([]);
  const [open, setOpen] = useState(false);
  const [talk, setTalk] = useState(false);   // transient — orb pops open to reveal the message, then rests
  const [hover, setHover] = useState(false);
  const [justAdded, setJustAdded] = useState(null); // brief "daal diya ✓" confirmation on a coach tap
  const [roi, setRoi] = useState(null);       // "Sling made you ₹X this week" — the proof receipt
  const [speakOn, setSpeakOn] = useState(() => { try { return localStorage.getItem('sling_speak') === '1'; } catch { return false; } });
  const lastSpokeRef = useRef('');
  const speakTimerRef = useRef(null); // debounce so rapid changes collapse to the settled line
  const [flash, setFlash] = useState(null);  // ephemeral live-event line (reacts instantly)
  const [pos, setPos] = useState(null);      // null = default bottom-right; else {left, top} of the PILL
  // B6.2 (#213). Every rule below is gated on `chotuFace`: a store without
  // Chotu gets the bubble it has always had, unchanged.
  const { pathname } = useLocation();
  const follower = useChotuFollower({ enabled: chotuFace, pathname, cartOpen: !!coach });
  // The remembered drag position wins over the session one, once, on arrival.
  const restoredPos = useRef(false);
  useEffect(() => {
    if (!chotuFace || restoredPos.current || !follower.pos) return;
    restoredPos.current = true;
    setPos(follower.pos);
  }, [chotuFace, follower.pos]);
  const [askOpen, setAskOpen] = useState(false);
  const [beat, setBeat] = useState(0);       // ticks every few seconds → rotates peek / feels alive
  const dragRef = useRef(null);
  const movedRef = useRef(false);
  const lastKeyRef = useRef('');
  const flashTimer = useRef(null);
  const talkTimer = useRef(null);
  const announceId = useRef(0);              // bumps each announce → restarts the bounce animation

  // Pop the orb open to reveal a fresh message, bounce, then collapse back to just the orb.
  const announce = useCallback(() => {
    announceId.current += 1;
    setTalk(true);
    clearTimeout(talkTimer.current);
    talkTimer.current = setTimeout(() => setTalk(false), 5500);
  }, []);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const data = await fetchFloorSignals(restaurantId);
      const sigs = Array.isArray(data?.signals) ? data.signals : [];
      const key = sigs.map((s) => s.id).join('|');
      if (key && key !== lastKeyRef.current) {
        lastKeyRef.current = key;
        announce();
      }
      setSignals(sigs);
    } catch {
      /* stay quiet on error — the bubble never nags */
    }
  }, [restaurantId, announce]);

  // Poll as a safety net (signals like slow-hour/streak aren't tied to a socket event)…
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    const b = setInterval(() => setBeat((n) => n + 1), 5000); // aliveness / peek rotation
    return () => { clearInterval(t); clearInterval(b); };
  }, [load]);

  // ROI receipt — refresh on mount, every few minutes, and right after an accepted upsell.
  const loadRoi = useCallback(async () => {
    if (!restaurantId) return;
    try { setRoi(await fetchUpsellRoi(restaurantId, 7)); } catch { /* quiet */ }
  }, [restaurantId]);
  useEffect(() => { loadRoi(); const t = setInterval(loadRoi, 180000); return () => clearInterval(t); }, [loadRoi]);
  useEffect(() => { if (justAdded) loadRoi(); }, [justAdded, loadRoi]);

  // …but REACT live: the instant an order/bill/stock event lands, flash it and refresh.
  useEffect(() => {
    if (!socket) return;
    const react = (evt) => (payload) => {
      const line = FLASH[evt]?.(payload);
      if (line) {
        setFlash(line);
        announce();
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlash(null), 6000);
      }
      load(); // pull fresh signals right away — no waiting for the next poll
    };
    const handlers = Object.keys(FLASH).map((evt) => [evt, react(evt)]);
    handlers.forEach(([evt, fn]) => socket.on(evt, fn));
    return () => { handlers.forEach(([evt, fn]) => socket.off(evt, fn)); clearTimeout(flashTimer.current); };
  }, [socket, load, announce]);

  // #265 RDY-01: "Table 10 ka Omelette ready hai." — only on the screen of the
  // captain it is meant for (readyNoticeForViewer). It lands after the generic
  // order:ready flash above, so the specific line is the one left showing.
  const viewerId = useAuthStore((s) => s.user?.id);
  const viewerRole = useAuthStore((s) => s.user?.role);
  useEffect(() => {
    if (!socket) return undefined;
    const onReady = (notice) => {
      if (!readyNoticeForViewer(notice, { userId: viewerId, role: viewerRole })) return;
      setFlash(notice.text);
      announce();
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), 8000);
    };
    socket.on(READY_NOTICE_EVENT, onReady);
    return () => { socket.off(READY_NOTICE_EVENT, onReady); };
  }, [socket, announce, viewerId, viewerRole]);

  // New cart suggestion while taking an order → pop the orb open with the coach line.
  const coachSeed = coach?.seedName || '';
  useEffect(() => { if (coachSeed) announce(); }, [coachSeed, announce]);

  // Route through Sling's ONE shared mouth (slingSpeaker) — coach/upsell lines now
  // QUEUE behind the voice-loop acks instead of talking over them, and the POS mic
  // can echo-guard against this audio too (it caused the "repeats itself" loop).
  const playAudioB64 = useCallback((b64) => { playB64(b64); }, []);

  // Sling speaks — when enabled, voice the current top line to the earphone (deduped).
  // Toggling ON speaks a greeting INSIDE the click gesture → unlocks browser audio so the
  // later (debounced) coach/floor lines are allowed to play.
  const toggleSpeak = () => {
    const n = !speakOn;
    setSpeakOn(n);
    try { localStorage.setItem('sling_speak', n ? '1' : '0'); } catch { /* ignore */ }
    if (n && restaurantId) {
      // Unlock audio SYNCHRONOUSLY inside the click gesture (Safari needs this), so the
      // greeting + later debounced lines are allowed to play.
      try {
        const silent = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=');
        silent.play().catch(() => {});
      } catch { /* ignore */ }
      speakLine(restaurantId, 'Haan boss, main sun raha hoon — chalo shuru karein!')
        .then((r) => r?.audioBase64 && playAudioB64(r.audioBase64))
        .catch(() => {});
    }
  };
  const coachKey = coach?.suggestions?.[0]?.name || '';
  const sigKey = signals[0]?.id || '';
  useEffect(() => {
    if (!speakOn || !voiceOn || !restaurantId) return;
    let line = null;
    const p = coach?.suggestions?.[0];
    if (p) {
      if (p.kind === 'combo') {
        line = pickSay(SAY.combo, p.name)();
      } else if (p.kind === 'sizeup') {
        const base = p.name.split('→')[0].trim();
        line = pickSay(SAY.sizeup, base)(base, p.toLabel || 'bada');
      } else {
        line = pickSay(SAY.add, p.name)(p.name, coach.seedName);
      }
    } else if (signals[0]) {
      line = signals[0].message; // floor nudges are already warm Hinglish
    }
    line = line ? speakable(line) : null;
    if (!line || line === lastSpokeRef.current) return;
    // Debounce: wait for the line to settle, then speak ONE utterance — stopping any prior audio.
    clearTimeout(speakTimerRef.current);
    speakTimerRef.current = setTimeout(() => {
      lastSpokeRef.current = line;
      speakLine(restaurantId, line).then((r) => {
        if (!r?.audioBase64) return;
        playAudioB64(r.audioBase64);
        // It has now been offered out loud, so a "haan" can be its answer.
        if (p) useSlingCoachStore.getState().markAsked(p.name);
      }).catch(() => {});
    }, 900);
    return () => clearTimeout(speakTimerRef.current);
    // depend on stable keys (name/id), not the object refs that change every poll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakOn, voiceOn, coachKey, sigKey, restaurantId]);

  const onPointerDown = (e) => {
    if (e.target.closest('button')) return;
    const el = dragRef.current;
    if (!el) return;
    movedRef.current = false;
    const rect = el.getBoundingClientRect();
    const offX = e.clientX - rect.left;
    const offY = e.clientY - rect.top;
    const move = (ev) => {
      if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) > 4) movedRef.current = true;
      const left = clamp(ev.clientX - offX, 6, window.innerWidth - el.offsetWidth - 6);
      const top = clamp(ev.clientY - offY, 6, window.innerHeight - el.offsetHeight - 6);
      setPos({ left, top });
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      // Moved on purpose: remember it. A follower you had to move once is one
      // you would have to move every day otherwise.
      if (chotuFace && movedRef.current) {
        const left = clamp(ev.clientX - offX, 6, window.innerWidth - el.offsetWidth - 6);
        const top = clamp(ev.clientY - offY, 6, window.innerHeight - el.offsetHeight - 6);
        follower.savePos({ left, top });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Collapsed peek: live flash wins → coaching an active cart → rotate signals → banter. Never static.
  const idleLine = BANTER[beat % BANTER.length];
  const coachPrimary = coach?.suggestions?.[0] || null; // the one-tap CTA target on the pill
  // kind-aware dispatch: add → drop item · sizeup → upgrade the line · combo → info only.
  const canRun = (s) => !!s && (s.kind === 'sizeup' ? !!sizeUpItem : s.kind === 'combo' ? false : !!addItem);
  const runFor = (s) => {
    if (!canRun(s)) return;
    if (s.kind === 'sizeup') sizeUpItem(s); else addItem(s);
    setJustAdded(s.name);
    setTimeout(() => setJustAdded((n) => (n === s.name ? null : n)), 1600);
  };
  const btnText = (s, done) => (done ? '✓' : s.kind === 'sizeup' ? 'bada karo' : s.kind === 'combo' ? 'COMBO' : '+ daal');
  const priceStr = (s) => (s.kind === 'combo' ? `save ₹${s.price}` : `+₹${s.price}`);
  const coachLine = !coach ? null
    : coachPrimary?.kind === 'combo' ? coachPrimary.name
    : coachPrimary?.kind === 'sizeup' ? `${coachPrimary.name} — bada karo 📈`
    : `${coach.seedName} ke saath ${coachPrimary?.name} bech 💰`;
  const addPrimary = (e) => { e?.stopPropagation(); runFor(coachPrimary); };
  const rotSig = signals.length ? signals[beat % signals.length] : null;
  const peek = flash || coachLine || (rotSig ? strip(rotSig.message) : idleLine);
  const peekTag = flash ? 'LIVE' : coach ? 'BECHO' : (rotSig ? (TAG[rotSig.type] || 'SLING') : 'SLING');

  const ring = (
    <style>{`@keyframes sling-ring{0%{box-shadow:0 0 0 0 ${SL.acc}66}70%{box-shadow:0 0 0 12px transparent}100%{box-shadow:0 0 0 0 transparent}}@keyframes sling-dot{0%{box-shadow:0 0 0 0 ${SEV.crit}88}70%{box-shadow:0 0 0 6px transparent}100%{box-shadow:0 0 0 0 transparent}}@keyframes sling-bounce{0%{transform:scale(.8)}45%{transform:scale(1.15)}70%{transform:scale(.95)}100%{transform:scale(1)}}@keyframes sling-slidein{from{opacity:0;transform:translateX(-8px)}to{opacity:1;transform:translateX(0)}}`}</style>
  );

  if (!open) {
    // Undragged, the pill sits bottom-right — which on mobile is where the bottom
    // nav lives, so the clearance comes from a class (a media query an inline style
    // cannot express). Once dragged it is pinned by left/top and must NOT also carry
    // a `bottom`, or the two together stretch it.
    const posStyle = pos ? { left: pos.left, top: pos.top } : { right: 20 };
    // Resting = just the orb; it pops open to reveal a message. With Chotu on,
    // the once-per-screen peek (B6.2) also opens it — and `quiet` shuts every
    // one of those paths on POS and the KDS, and while a cart is open, where
    // the character is an orb and nothing else.
    const expanded = follower.quiet ? false : (talk || hover || follower.peeking);
    const unread = signals.length + (coach ? coach.suggestions.length : 0);
    return (
      <div
        ref={dragRef}
        className={pos ? undefined : 'rb-clear-bottom-nav'}
        onPointerDown={onPointerDown}
        onClick={() => { if (!movedRef.current) setOpen(true); }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          position: 'fixed', zIndex: 9998, ...posStyle, display: 'inline-flex', alignItems: 'center',
          gap: expanded ? 11 : 0,
          background: SL.bg, border: `1px solid ${(flash || talk) ? SL.acc2 : SL.acc + '44'}`,
          borderRadius: expanded ? 22 : 30, padding: expanded ? '8px 15px 8px 6px' : 6,
          color: SL.ink, boxShadow: '0 10px 30px -8px rgba(0,0,0,.5)', cursor: 'grab', userSelect: 'none',
          touchAction: 'none', maxWidth: expanded ? 340 : 60,
          // Tucked (B6.2): mostly off the edge and faded, so a character never
          // sits over the field somebody is filling in.
          transform: follower.tucked ? 'translateX(38%)' : 'none',
          opacity: follower.tucked ? 0.45 : 1,
          transition: 'gap .25s ease, padding .25s ease, max-width .3s cubic-bezier(.2,1.2,.3,1), border-color .3s, border-radius .25s, transform .3s ease, opacity .3s ease',
        }}
      >
        {ring}
        {/* The orb — always visible, the resting face of Sling. Bounces on each new message. */}
        <span
          key={announceId.current}
          style={{
            position: 'relative', width: 48, height: 48, borderRadius: '50%', flex: 'none',
            background: chotuFace ? 'none' : `radial-gradient(125% 125% at 32% 26%, ${SL.acc2}, ${SL.acc})`,
            display: 'grid', placeItems: 'center', fontSize: 24, lineHeight: 1,
            boxShadow: chotuFace ? 'none' : `inset 0 -3px 8px rgba(0,0,0,.25)`,
            animation: talk ? 'sling-bounce .6s cubic-bezier(.2,1.4,.4,1)' : 'sling-ring 2.8s infinite',
          }}
        >
          {chotuFace
            ? <Chotu state={(flash || talk) ? 'alert' : justAdded ? 'happy' : coachSeed ? 'think' : 'idle'} size={48} />
            : '💣'}
          {/* Unread badge sits on the orb even when collapsed, so you know it's holding something. */}
          {!expanded && unread > 0 && (
            <span style={{ position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, padding: '0 4px',
              borderRadius: 9, background: flash || talk ? SL.acc2 : (SEV[signals[0]?.severity] || SL.acc),
              color: '#1a1206', fontFamily: 'monospace', fontSize: 10.5, fontWeight: 700,
              display: 'grid', placeItems: 'center', border: `2px solid ${SL.bg}` }}>{unread}</span>
          )}
        </span>
        {expanded && (
          <span key={announceId.current + '-t'} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 1, lineHeight: 1.25,
            animation: 'sling-slidein .35s ease both' }}>
            <span style={{ fontFamily: 'monospace', fontSize: 8.5, letterSpacing: '.14em', color: SL.acc2 }}>{peekTag}</span>
            <span style={{ fontSize: 12.5, fontWeight: 600, maxWidth: 236,
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{peek}</span>
          </span>
        )}
        {expanded && canRun(coachPrimary) && (
          <button
            onClick={addPrimary}
            aria-label={coachPrimary.name}
            style={{
              flex: 'none', fontFamily: 'monospace', fontSize: 11, fontWeight: 700, letterSpacing: '.03em',
              padding: '8px 12px', borderRadius: 13, border: 0, cursor: 'pointer',
              color: justAdded === coachPrimary.name ? '#0f2a1e' : '#1a1206',
              background: justAdded === coachPrimary.name ? SEV.good : SL.acc2,
              animation: 'sling-slidein .35s ease both', whiteSpace: 'nowrap',
            }}
          >{btnText(coachPrimary, justAdded === coachPrimary.name)}</button>
        )}
        {expanded && !canRun(coachPrimary) && unread > 0 && (
          <span style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 700, color: '#fff',
            background: SEV[signals[0]?.severity] || SL.acc, borderRadius: 11, minWidth: 20, height: 20,
            display: 'grid', placeItems: 'center', padding: '0 5px', animation: 'sling-slidein .35s ease both' }}>{unread}</span>
        )}
      </div>
    );
  }

  // Console — clamp fully into the viewport (open up-and-left from wherever the pill sits)
  const consoleStyle = pos
    ? { left: clamp(pos.left, 8, window.innerWidth - CW - 8), top: clamp(pos.top, 8, window.innerHeight - CH - 8) }
    : { right: 20, bottom: 20 };

  return (
    <div ref={dragRef} style={{
      position: 'fixed', zIndex: 9998, ...consoleStyle, width: CW, maxWidth: 'calc(100vw - 16px)',
      background: SL.bg, border: `1px solid ${SL.acc}33`, borderRadius: 20, color: SL.ink, overflow: 'hidden',
      boxShadow: '0 26px 64px -18px rgba(0,0,0,.62)',
    }}>
      {ring}
      <div onPointerDown={onPointerDown} style={{
        display: 'flex', alignItems: 'center', gap: 9, padding: '12px 14px',
        borderBottom: `1px solid ${SL.line}`, background: SL.s2, cursor: 'grab',
      }}>
        <span style={{ width: 19, height: 19, borderRadius: '50%', background: `radial-gradient(120% 120% at 32% 26%, ${SL.acc2}, ${SL.acc})`, animation: 'sling-ring 2.8s infinite' }} />
        <span style={{ fontWeight: 700, fontSize: 13.5 }}>Sling</span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'monospace', fontSize: 9.5, letterSpacing: '.1em', color: SL.ink2 }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: SEV.crit, animation: 'sling-dot 2.4s infinite' }} />LIVE
        </span>
        {voiceOn && <button onClick={toggleSpeak} aria-label={speakOn ? 'Mute Sling' : 'Sling bole'} title={speakOn ? 'Awaaz band karo' : 'Sling bole — kaan mein'}
          style={{ background: 'none', border: 0, color: speakOn ? SL.acc2 : SL.ink2, cursor: 'pointer', fontSize: 15, marginLeft: 6, lineHeight: 1 }}>
          {speakOn ? '🔊' : '🔇'}
        </button>}
        {/* B6.2 (#213): the mini chat, wired to the same Ask the notebook uses.
            Chotu stores only — elsewhere the console is the signals it always was. */}
        {chotuFace && (
          <button
            onClick={() => setAskOpen((v) => !v)}
            aria-label={askOpen ? 'Signals dikhao' : 'Chotu se poocho'}
            aria-pressed={askOpen}
            style={{ background: 'none', border: 0, color: askOpen ? SL.acc2 : SL.ink2, cursor: 'pointer',
              fontFamily: 'monospace', fontSize: 10, letterSpacing: '.1em', marginLeft: 6 }}
          >POOCHO</button>
        )}
        <button onClick={() => setOpen(false)} aria-label="Minimise" style={{ background: 'none', border: 0, color: SL.ink2, cursor: 'pointer', fontSize: 18, marginLeft: 4, lineHeight: 1 }}>–</button>
      </div>
      {chotuFace && askOpen && (
        <div style={{ padding: 8, height: 300 }}>
          {/* The screen is the context: asking "aaj kitna hua?" on the reports
              page means something different from asking it on the menu. */}
          <p style={{ fontFamily: 'monospace', fontSize: 9.5, letterSpacing: '.1em', color: SL.ink2, margin: '0 0 6px 2px' }}>
            {pathname}
          </p>
          <BrainAskInline restaurantId={restaurantId} screen={pathname} />
        </div>
      )}
      <div hidden={chotuFace && askOpen} style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 320, overflowY: 'auto' }}>
        {flash && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: `${SL.acc}1c`, border: `1px solid ${SL.acc}44`,
            borderRadius: 11, padding: '9px 12px', fontSize: 13, fontWeight: 600 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: SL.acc2, animation: 'sling-dot 1.6s infinite', flex: 'none' }} />
            {flash}
          </div>
        )}
        {coach && (
          <div style={{ background: `${SL.acc}14`, border: `1px solid ${SL.acc}55`, borderRadius: 13, padding: '12px 13px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 7 }}>
              <span style={{ fontFamily: 'monospace', fontSize: 9.5, fontWeight: 700, letterSpacing: '.09em', padding: '2px 6px',
                borderRadius: 5, color: SL.acc2, background: `${SL.acc}26` }}>BECHO</span>
              <span style={{ fontFamily: 'monospace', fontSize: 8.5, letterSpacing: '.12em', color: SL.ink2 }}>WAITER&apos;S EAR</span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
              <span style={{ color: SL.acc2 }}>{coach.seedName}</span> ke saath ye offer kar —
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {coach.suggestions.map((s, i) => {
                const done = justAdded === s.name;
                const run = canRun(s);
                const isCombo = s.kind === 'combo';
                return (
                  <button
                    key={s.menuItemId || `${s.kind}-${i}`}
                    disabled={!run}
                    onClick={() => run && runFor(s)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%',
                      background: done ? `${SEV.good}1e` : isCombo ? `${SEV.good}12` : SL.s2,
                      border: `1px solid ${done ? SEV.good + '66' : isCombo ? SEV.good + '44' : SL.line}`,
                      borderRadius: 10, padding: '9px 10px 9px 11px', cursor: run ? 'pointer' : 'default',
                      color: SL.ink, textAlign: 'left', transition: 'background .2s, border-color .2s',
                    }}
                  >
                    <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 1 }}>
                      <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
                      <span style={{ fontFamily: 'monospace', fontSize: 11, color: isCombo ? SEV.good : SL.acc2 }}>
                        {priceStr(s)}{s.reason ? <span style={{ color: SL.ink2 }}> · {s.reason}</span> : null}
                      </span>
                    </span>
                    <span style={{
                      flex: 'none', fontFamily: 'monospace', fontSize: 10.5, fontWeight: 700, letterSpacing: '.04em',
                      padding: '5px 9px', borderRadius: 8,
                      color: done ? '#0f2a1e' : isCombo ? '#0f2a1e' : '#1a1206',
                      background: done ? SEV.good : isCombo ? `${SEV.good}cc` : SL.acc2,
                    }}>{btnText(s, done)}</span>
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: 11, color: SL.ink2, marginTop: 8 }}>tap kar ke cart mein daal — ya customer ko bol de 💪</div>
          </div>
        )}
        {signals.length === 0 && !flash && !coach && (
          <div style={{ padding: '22px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: 26, marginBottom: 8 }}>👋</div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{idleLine}</div>
            <div style={{ fontSize: 11.5, color: SL.ink2, marginTop: 5 }}>Kuch bhi ho — main bataunga. Bulao toh &quot;Chotu&quot;.</div>
          </div>
        )}
        {signals.map((s) => (
          <div key={s.id} style={{
            display: 'grid', gridTemplateColumns: '3px 1fr', gap: 12, background: SL.s2,
            border: `1px solid ${SL.line}`, borderRadius: 13, padding: '12px 13px 12px 11px',
          }}>
            <span style={{ borderRadius: 3, background: SEV[s.severity] || SL.acc }} />
            <div>
              <div style={{ marginBottom: 4 }}>
                <span style={{ fontFamily: 'monospace', fontSize: 9.5, fontWeight: 700, letterSpacing: '.09em', padding: '2px 6px',
                  borderRadius: 5, color: SEV[s.severity] || SL.acc2, background: `${SEV[s.severity] || SL.acc}22` }}>{TAG[s.type] || s.type}</span>
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35 }}>{strip(s.message)}</div>
              {s.sub && <div style={{ fontSize: 11.5, color: SL.ink2, marginTop: 3 }}>{s.sub}</div>}
            </div>
          </div>
        ))}
      </div>
      {roi && roi.revenue > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 14px', borderTop: `1px solid ${SL.line}`,
          background: `${SEV.good}12` }}>
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: SEV.good, flex: 'none' }} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            Is hafte Sling ne <span style={{ color: SEV.good }}>₹{roi.revenue.toLocaleString('en-IN')}</span> kamaye
          </span>
          <span style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: 10, color: SL.ink2 }}>{roi.accepted} upsell</span>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderTop: `1px solid ${SL.line}`, background: SL.s2 }}>
        <span style={{ width: 32, height: 32, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center', background: SL.s3, border: `1px solid ${SL.line}`, color: SL.acc2 }}>🎙</span>
        <span style={{ fontSize: 11, color: SL.ink2 }}>Bolo &quot;Chotu&quot; — <span style={{ color: SL.acc2, fontFamily: 'monospace', fontSize: 9 }}>VOICE · SOON</span></span>
      </div>
    </div>
  );
}
