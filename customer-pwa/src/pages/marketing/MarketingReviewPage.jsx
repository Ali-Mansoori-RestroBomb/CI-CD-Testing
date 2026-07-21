import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import {
  getMarketingConfig,
  recordScan,
  generateReview,
  submitReview,
  claimFollowReward,
  shayariReview,
} from '../../marketingApi.js';
import { loadCustomerForRestaurant, saveCustomerForRestaurant } from '../../orderStorage.js';
import { buildAccent } from './menuThemes/accent.js';

/** Follow-reward gate: countdown before the claim unlocks… */
const FOLLOW_WAIT_SECONDS = 15;
/** …or unlock early once they've genuinely been away on Instagram this long. */
const MIN_AWAY_MS = 8000;

const DISPLAY = { fontFamily: "'Bricolage Grotesque', 'Inter', system-ui, sans-serif" };

const ASPECTS = [
  { key: 'ambience', label: 'Ambience', sub: 'the vibe', on: 'bg-violet-500', soft: 'bg-violet-100 text-violet-600' },
  { key: 'food', label: 'Food', sub: 'the taste', on: 'bg-orange-500', soft: 'bg-orange-100 text-orange-600' },
  { key: 'service', label: 'Service', sub: 'the people', on: 'bg-teal-500', soft: 'bg-teal-100 text-teal-600' },
];

const STEPS = ['identity', 'aspects', 'variants', 'done'];

function StarIcon({ className, style }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function CopyIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path strokeLinecap="round" d="M5 15V6a2 2 0 012-2h9" />
    </svg>
  );
}
function InstagramIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
function CheckIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path d="M5 13l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function PenIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 4.5l3 3L8 19l-4 1 1-4L16.5 4.5z" />
    </svg>
  );
}
function Squiggle({ className, style }) {
  return (
    <svg className={className} style={style} viewBox="0 0 80 12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <path d="M2 8c6-8 10 8 16 0s10 8 16 0 10 8 16 0 10 8 16 0" />
    </svg>
  );
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

const NEO_INPUT =
  'w-full rounded-2xl border-2 border-stone-900 bg-white px-4 py-3 text-[15px] font-medium text-stone-900 placeholder-stone-400 shadow-[3px_3px_0_rgba(28,25,23,0.9)] outline-none transition duration-150 focus:translate-x-[2px] focus:translate-y-[2px] focus:shadow-[1px_1px_0_rgba(28,25,23,0.9)]';
const NEO_PRESS =
  'transition duration-150 active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_rgba(28,25,23,0.9)]';

/** Finger-scratch foil over the reward — reveals at ~45% cleared. */
function ScratchCard({ revealed, onRevealed, children }) {
  const canvasRef = useRef(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (revealed) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    // Use layout size (offsetWidth/Height), NOT getBoundingClientRect — the reward
    // box animates in with a scale() transform, and the bounding rect reports the
    // scaled-to-~0 size at mount, which would leave the foil canvas empty.
    const parent = canvas.parentElement;
    const w = parent.offsetWidth;
    const h = parent.offsetHeight;
    if (!w || !h) return undefined;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#C9CCD6');
    g.addColorStop(0.5, '#9BA1AE');
    g.addColorStop(1, '#C9CCD6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#565B66';
    ctx.font = "800 15px 'Bricolage Grotesque', system-ui, sans-serif";
    ctx.textAlign = 'center';
    ctx.fillText('SCRATCH KARO', w / 2, h / 2 - 4);
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText('rub with your finger', w / 2, h / 2 + 14);

    let drawing = false;
    const scratch = (x, y) => {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, Math.PI * 2);
      ctx.fill();
    };
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      const t = e.touches ? e.touches[0] : e;
      return [t.clientX - r.left, t.clientY - r.top];
    };
    const check = () => {
      if (doneRef.current) return;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let clear = 0;
      let total = 0;
      for (let i = 3; i < data.length; i += 4 * 24) {
        total++;
        if (data[i] === 0) clear++;
      }
      if (clear / total > 0.45) {
        doneRef.current = true;
        onRevealed();
      }
    };
    const down = (e) => { drawing = true; const [x, y] = pos(e); scratch(x, y); };
    const move = (e) => { if (!drawing) return; e.preventDefault(); const [x, y] = pos(e); scratch(x, y); };
    const up = () => { if (drawing) { drawing = false; check(); } };

    canvas.addEventListener('mousedown', down);
    canvas.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    canvas.addEventListener('touchstart', down, { passive: true });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', up);
    return () => {
      canvas.removeEventListener('mousedown', down);
      canvas.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      canvas.removeEventListener('touchstart', down);
      canvas.removeEventListener('touchmove', move);
      canvas.removeEventListener('touchend', up);
    };
  }, [revealed, onRevealed]);

  return (
    <div className="relative overflow-hidden rounded-2xl">
      {children}
      {!revealed ? (
        <>
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full rounded-2xl" style={{ touchAction: 'none', cursor: 'crosshair' }} />
          <button
            onClick={onRevealed}
            className="absolute bottom-1.5 right-2.5 rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-bold text-white"
          >
            reveal
          </button>
        </>
      ) : null}
    </div>
  );
}

const TIER_LABEL = {
  common: null,
  lucky: 'LUCKY SCRATCH',
  jackpot: 'JACKPOT! AAJ TOH MAZAA AA GAYA',
};

/** Nudge to save the code — vouchers are per-phone, so a screenshot is their backup. */
function ScreenshotHint() {
  return (
    <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-stone-500">
      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 8a2 2 0 012-2h1.2l1-2h5.6l1 2H20a2 2 0 012 2v9a2 2 0 01-2 2H4a2 2 0 01-2-2V8z" />
        <circle cx="12" cy="12.5" r="3" />
      </svg>
      Screenshot this — show it on your next visit.
    </p>
  );
}

export default function MarketingReviewPage() {
  const { restaurantId } = useParams();
  const saved = useMemo(() => loadCustomerForRestaurant(restaurantId), [restaurantId]);

  const [config, setConfig] = useState(null);
  const [step, setStep] = useState('identity'); // identity | aspects | generating | variants | done
  const [error, setError] = useState('');

  const [name, setName] = useState(saved?.name || '');
  const [phone, setPhone] = useState(saved?.phone || '');
  const [optIn, setOptIn] = useState(true);

  const [aspects, setAspects] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [dishSearch, setDishSearch] = useState('');
  const [dishIds, setDishIds] = useState([]);
  const [freeText, setFreeText] = useState('');

  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState(0);
  const [editedText, setEditedText] = useState('');
  const [copied, setCopied] = useState(false);

  const [voucher, setVoucher] = useState(null);
  const [scratched, setScratched] = useState(false);
  const [shayariLoading, setShayariLoading] = useState(false);
  /** idle → waiting (follow tapped, timer runs) → ready (unlocked) → claiming → claimed | already */
  const [claimState, setClaimState] = useState('idle');
  const [waitLeft, setWaitLeft] = useState(FOLLOW_WAIT_SECONDS);
  /** Tracks time actually spent away on Instagram via page-visibility. */
  const awayRef = useRef({ hiddenAt: null, awayMs: 0 });

  const A = buildAccent(config?.menuAccent);
  const accent = A?.accent || '#F97316';
  const accentDeep = A?.deep || '#EC4899';
  const accentSoft = A?.soft || '#FFEDD5';
  const onAccent = A?.onAccent || '#FFFFFF';

  function handleFollowTap() {
    awayRef.current = { hiddenAt: null, awayMs: 0 };
    setWaitLeft(FOLLOW_WAIT_SECONDS);
    setClaimState('waiting');
  }

  useEffect(() => {
    if (claimState !== 'waiting') return undefined;
    const onVisibility = () => {
      if (document.hidden) {
        awayRef.current.hiddenAt = Date.now();
      } else if (awayRef.current.hiddenAt) {
        awayRef.current.awayMs += Date.now() - awayRef.current.hiddenAt;
        awayRef.current.hiddenAt = null;
        // They actually went to Instagram and came back — unlock early.
        if (awayRef.current.awayMs >= MIN_AWAY_MS) setClaimState('ready');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    const tick = setInterval(() => {
      setWaitLeft((s) => {
        if (s <= 1) {
          setClaimState('ready');
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(tick);
    };
  }, [claimState]);

  // Came back from Instagram with a phone on file → claim automatically.
  useEffect(() => {
    if (claimState === 'ready' && phone.trim() && awayRef.current.awayMs >= MIN_AWAY_MS) {
      handleClaim();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimState]);

  useEffect(() => {
    getMarketingConfig(restaurantId)
      .then(setConfig)
      .catch(() => setError('This link is not active. Please ask the staff.'));
    recordScan(restaurantId, { surface: 'review' }).catch(() => {});
  }, [restaurantId]);

  useEffect(() => {
    if (aspects.includes('food') && !menuItems.length) {
      getPublicMenu(restaurantId)
        .then((m) => setMenuItems((m?.items || []).filter((it) => it.isAvailable !== false)))
        .catch(() => {});
    }
  }, [aspects, restaurantId, menuItems.length]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    const items = q ? menuItems.filter((it) => it.name?.toLowerCase().includes(q)) : menuItems;
    return items.slice(0, 30);
  }, [menuItems, dishSearch]);

  function toggle(list, setList, value, max = 5) {
    setList(list.includes(value) ? list.filter((v) => v !== value) : list.length < max ? [...list, value] : list);
  }

  async function handleGenerate() {
    setError('');
    setStep('generating');
    try {
      const data = await generateReview(restaurantId, {
        aspects,
        dishIds,
        freeText: freeText.trim() || undefined,
        phone: phone.trim() || undefined,
        name: name.trim() || undefined,
        whatsappOptIn: phone.trim() ? optIn : undefined,
      });
      setResult(data);
      setPicked(0);
      setEditedText(data.variants[0] || '');
      setStep('variants');
      if (data.customerId) {
        saveCustomerForRestaurant(restaurantId, { _id: data.customerId, phone: phone.trim(), name: name.trim() });
      }
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not write your review, please try again.');
      setStep('aspects');
    }
  }

  async function handleCopyAndGoogle() {
    const ok = await copyText(editedText);
    setCopied(ok);
    submitReview(restaurantId, result.reviewId, { selectedText: editedText, googleClicked: true }).catch(() => {});
    if (result.googleReviewUrl) window.open(result.googleReviewUrl, '_blank', 'noopener');
    setStep('done');
  }

  function handleSkipGoogle() {
    submitReview(restaurantId, result.reviewId, { selectedText: editedText }).catch(() => {});
    setStep('done');
  }

  async function handleShayari() {
    setShayariLoading(true);
    try {
      const { shayari } = await shayariReview(restaurantId, result.reviewId);
      const variants = [...result.variants, shayari];
      setResult({ ...result, variants });
      setPicked(variants.length - 1);
      setEditedText(shayari);
    } catch (err) {
      setError(err?.response?.data?.error || 'Shayar is busy, try again.');
    } finally {
      setShayariLoading(false);
    }
  }

  async function handleClaim() {
    setClaimState('claiming');
    try {
      const v = await claimFollowReward(restaurantId, { phone: phone.trim(), name: name.trim() || undefined });
      setVoucher(v);
      setClaimState('claimed');
    } catch (err) {
      if (err?.response?.status === 409) {
        // Already claimed on this phone — surface the existing voucher so they can still redeem it.
        const d = err?.response?.data || {};
        if (d.code) setVoucher({ code: d.code, rewardText: d.rewardText, tier: d.tier || 'common', redeemed: !!d.redeemed });
        setClaimState('already');
      } else {
        setClaimState('ready');
        setError(err?.response?.data?.error || 'Could not claim right now.');
      }
    }
  }

  if (error && !config) {
    return <div className="flex min-h-dvh items-center justify-center bg-[#FFF7EC] p-6 text-center text-sm text-stone-500">{error}</div>;
  }
  if (!config) {
    return <div className="flex min-h-dvh items-center justify-center bg-[#FFF7EC] p-6 text-center text-sm text-stone-400">Loading…</div>;
  }

  const stepIndex = step === 'generating' ? 2 : Math.max(0, STEPS.indexOf(step));

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[#FFF7EC] text-stone-900">
      <style>{`
        .rev-pop { opacity: 0; animation: revPop 460ms cubic-bezier(0.34, 1.4, 0.64, 1) forwards; }
        @keyframes revPop { from { opacity: 0; transform: translateY(14px) scale(0.97); } to { opacity: 1; transform: none; } }
        .rev-blob { position: absolute; border-radius: 9999px; filter: blur(60px); opacity: 0.5; animation: revDrift 14s ease-in-out infinite alternate; }
        @keyframes revDrift { from { transform: translate(0,0) scale(1); } to { transform: translate(26px,-20px) scale(1.12); } }
        .star-wiggle { animation: wiggle 2.8s ease-in-out infinite; }
        @keyframes wiggle { 0%,100% { transform: rotate(-8deg) scale(1); } 50% { transform: rotate(8deg) scale(1.08); } }
        .dot-bounce span { display: inline-block; animation: dotB 1.2s ease-in-out infinite; }
        .dot-bounce span:nth-child(2) { animation-delay: .15s; } .dot-bounce span:nth-child(3) { animation-delay: .3s; }
        @keyframes dotB { 0%,60%,100% { transform: translateY(0); } 30% { transform: translateY(-7px); } }
        .burst { animation: burst 700ms cubic-bezier(0.34, 1.56, 0.64, 1) both; }
        @keyframes burst { 0% { transform: scale(0); } 70% { transform: scale(1.15); } 100% { transform: scale(1); } }
        @media (prefers-reduced-motion: reduce) {
          .rev-pop { animation: none; opacity: 1; } .rev-blob, .star-wiggle, .dot-bounce span { animation: none; }
          .burst { animation: none; }
        }
      `}</style>

      {/* Floating color blobs */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="rev-blob left-[-60px] top-[-40px] h-56 w-56" style={{ background: accentSoft }} />
        <div className="rev-blob right-[-70px] top-40 h-64 w-64 bg-pink-200" style={{ animationDelay: '2s' }} />
        <div className="rev-blob left-1/3 top-[480px] h-52 w-52 bg-teal-100" style={{ animationDelay: '4s' }} />
      </div>

      <div className="relative mx-auto max-w-lg px-5 pb-16 pt-8">
        {/* Header */}
        <header className="mb-5 text-center">
          <div className="star-wiggle mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-stone-900 bg-white shadow-[3px_3px_0_rgba(28,25,23,0.9)]">
            <StarIcon className="h-7 w-7" style={{ color: accent }} />
          </div>
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight" style={DISPLAY}>
            {config.name}
          </h1>
          <div className="mx-auto mt-2 w-fit -rotate-1 rounded-full bg-stone-900 px-4 py-1 text-[11px] font-bold uppercase tracking-[0.25em]" style={{ color: A?.bright || '#FCD34D' }}>
            30-second rating
          </div>
          <Squiggle className="mx-auto mt-2 h-3 w-20" style={{ color: accent }} />
        </header>

        {/* Step dots */}
        {step !== 'done' && (
          <div className="mb-5 flex items-center justify-center gap-2" aria-hidden>
            {STEPS.slice(0, 3).map((s, i) => (
              <span
                key={s}
                className="h-2.5 rounded-full border border-stone-900 transition-all duration-300"
                style={{ width: i === Math.min(stepIndex, 2) ? 28 : 10, background: i <= stepIndex ? accent : 'white' }}
              />
            ))}
          </div>
        )}

        {step === 'identity' && (
          <div className="rev-pop space-y-3 rounded-3xl border-2 border-stone-900 bg-white p-5 shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
            <p className="text-lg font-extrabold" style={DISPLAY}>First, who are you?</p>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className={NEO_INPUT} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" inputMode="tel" className={NEO_INPUT} />
            <label className="flex items-start gap-2 text-xs text-stone-500">
              <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-4 w-4 accent-stone-900" />
              <span>Send me offers from {config.name} on WhatsApp</span>
            </label>
            <button
              onClick={() => setStep('aspects')}
              className={`w-full rounded-2xl border-2 border-stone-900 py-3.5 text-[15px] font-extrabold shadow-[4px_4px_0_rgba(28,25,23,0.9)] ${NEO_PRESS}`}
              style={{ ...DISPLAY, background: `linear-gradient(135deg, ${accent}, ${accentDeep})`, color: onAccent }}
            >
              Let's go
            </button>
            <button onClick={() => setStep('aspects')} className="w-full py-1 text-xs font-semibold text-stone-400 underline">
              Skip
            </button>
          </div>
        )}

        {step === 'aspects' && (
          <div className="rev-pop space-y-4">
            <div className="rounded-3xl border-2 border-stone-900 bg-white p-5 shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
              <p className="mb-3 text-lg font-extrabold" style={DISPLAY}>What made you smile?</p>
              <div className="grid grid-cols-3 gap-2">
                {ASPECTS.map((a) => {
                  const on = aspects.includes(a.key);
                  return (
                    <button
                      key={a.key}
                      onClick={() => toggle(aspects, setAspects, a.key, 3)}
                      className={`rounded-2xl border-2 border-stone-900 px-2 py-3 text-center ${NEO_PRESS} ${
                        on ? `${a.on} text-white shadow-[3px_3px_0_rgba(28,25,23,0.9)]` : 'bg-white text-stone-800 shadow-[3px_3px_0_rgba(28,25,23,0.25)]'
                      }`}
                    >
                      <p className="text-sm font-extrabold" style={DISPLAY}>{a.label}</p>
                      <p className={`text-[10px] ${on ? 'text-white/80' : 'text-stone-400'}`}>{a.sub}</p>
                    </button>
                  );
                })}
              </div>

              {aspects.includes('food') && (
                <div className="mt-4">
                  <p className="mb-2 text-sm font-bold text-stone-800" style={DISPLAY}>Which dishes hit different? (up to 5)</p>
                  <input
                    value={dishSearch}
                    onChange={(e) => setDishSearch(e.target.value)}
                    placeholder="Search the menu…"
                    className={`${NEO_INPUT} mb-2 py-2.5 text-sm`}
                  />
                  <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                    {filteredDishes.map((it, i) => {
                      const on = dishIds.includes(it._id);
                      const tone = ASPECTS[i % 3].soft;
                      return (
                        <button
                          key={it._id}
                          onClick={() => toggle(dishIds, setDishIds, it._id, 5)}
                          className={`rounded-full border-2 border-stone-900 px-3 py-1.5 text-xs font-bold transition duration-150 active:scale-90 ${
                            on ? 'bg-stone-900 text-white shadow-[2px_2px_0_rgba(28,25,23,0.35)]' : `${tone}`
                          }`}
                        >
                          {it.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <textarea
                value={freeText}
                onChange={(e) => setFreeText(e.target.value)}
                maxLength={300}
                rows={2}
                placeholder="Anything else? (optional)"
                className={`${NEO_INPUT} mt-4 text-sm`}
              />
            </div>

            {error ? <p className="text-center text-xs font-semibold text-red-500">{error}</p> : null}
            <button
              onClick={handleGenerate}
              disabled={!aspects.length}
              className={`flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-stone-900 py-4 text-[15px] font-extrabold shadow-[4px_4px_0_rgba(28,25,23,0.9)] disabled:opacity-40 ${NEO_PRESS}`}
              style={{ ...DISPLAY, background: `linear-gradient(135deg, ${accent}, ${accentDeep})`, color: onAccent }}
            >
              <PenIcon className="h-4 w-4" /> Write it for me
            </button>
          </div>
        )}

        {step === 'generating' && (
          <div className="rev-pop rounded-3xl border-2 border-stone-900 bg-white p-8 text-center shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
            <div className="star-wiggle mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: accentSoft, color: accent }}>
              <PenIcon className="h-6 w-6" />
            </div>
            <p className="text-lg font-extrabold" style={DISPLAY}>
              Cooking your review
              <span className="dot-bounce ml-1" style={{ color: accent }}><span>.</span><span>.</span><span>.</span></span>
            </p>
            <p className="mt-1 text-xs text-stone-400">Two styles coming up — pick your favourite</p>
          </div>
        )}

        {step === 'variants' && result && (
          <div className="rev-pop space-y-3">
            <p className="text-lg font-extrabold" style={DISPLAY}>Pick your vibe:</p>
            {result.variants.map((v, i) => (
              <button
                key={i}
                onClick={() => { setPicked(i); setEditedText(v); }}
                className={`w-full rounded-3xl border-2 border-stone-900 p-4 text-left text-sm leading-relaxed ${NEO_PRESS} ${i % 2 === 0 ? '-rotate-[0.6deg]' : 'rotate-[0.6deg]'} ${
                  picked === i ? 'bg-stone-900 text-white shadow-[4px_4px_0_rgba(28,25,23,0.35)]' : 'bg-white text-stone-700 shadow-[4px_4px_0_rgba(28,25,23,0.15)]'
                }`}
              >
                <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${picked === i ? 'text-stone-900' : 'text-white'}`} style={{ background: picked === i ? (A?.bright || '#FCD34D') : '#1C1917' }}>
                  {i === 0 ? 'Desi style' : i === 1 ? 'Classic' : 'Shayari'}
                </span>
                <p className={i >= 2 ? 'italic' : ''}>{v}</p>
              </button>
            ))}
            {result.variants.length < 3 ? (
              <button
                onClick={handleShayari}
                disabled={shayariLoading}
                className={`w-full rounded-2xl border-2 border-dashed border-stone-900 bg-violet-100 py-2.5 text-sm font-extrabold text-violet-700 disabled:opacity-50 ${NEO_PRESS} shadow-[3px_3px_0_rgba(28,25,23,0.35)]`}
                style={DISPLAY}
              >
                {shayariLoading ? 'Shayar soch raha hai…' : 'Likhwa do shayari mein'}
              </button>
            ) : null}
            <textarea
              value={editedText}
              onChange={(e) => setEditedText(e.target.value)}
              rows={3}
              className={`${NEO_INPUT} text-sm`}
            />
            <p className="text-center text-[11px] text-stone-400">Tip: add one line of your own — it makes it truly yours.</p>

            {result.offerGoogle && result.googleReviewUrl ? (
              <button
                onClick={handleCopyAndGoogle}
                className={`flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-stone-900 py-4 text-[15px] font-extrabold shadow-[4px_4px_0_rgba(28,25,23,0.9)] ${NEO_PRESS}`}
                style={{ ...DISPLAY, background: `linear-gradient(135deg, ${accent}, ${accentDeep})`, color: onAccent }}
              >
                <CopyIcon className="h-4 w-4" /> Copy & post on Google
              </button>
            ) : null}
            <button onClick={handleSkipGoogle} className="w-full py-1 text-xs font-semibold text-stone-400 underline">
              {result.offerGoogle ? 'Skip for now' : 'Done'}
            </button>
          </div>
        )}

        {step === 'done' && (
          <div className="rev-pop space-y-4 text-center">
            <div className="relative mx-auto h-20 w-20">
              <div className="burst flex h-20 w-20 items-center justify-center rounded-3xl border-2 border-stone-900 bg-green-400 shadow-[4px_4px_0_rgba(28,25,23,0.9)]">
                <CheckIcon className="h-9 w-9 text-stone-900" />
              </div>
              <StarIcon className="star-wiggle absolute -right-3 -top-2 h-5 w-5" style={{ color: accent }} />
              <StarIcon className="star-wiggle absolute -left-3 bottom-0 h-4 w-4 text-pink-400" style={{ animationDelay: '.4s' }} />
            </div>
            <h2 className="text-xl font-extrabold" style={DISPLAY}>
              {copied ? 'Copied! Just paste it on Google' : 'You are a legend'}
            </h2>

            {config.followRewardEnabled && config.instagramHandle ? (
              <div className="rounded-3xl border-2 border-stone-900 bg-white p-5 text-left shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
                <div className="mb-1 flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-stone-900 bg-gradient-to-br from-pink-500 to-orange-400 text-white">
                    <InstagramIcon className="h-5 w-5" />
                  </span>
                  <p className="text-base font-extrabold" style={DISPLAY}>Follow us, get a treat</p>
                </div>
                {config.followRewardText ? (
                  <p className="mb-3 text-xs font-medium text-stone-500">{config.followRewardText}</p>
                ) : null}

                {claimState === 'idle' && (
                  <a
                    href={`https://instagram.com/${config.instagramHandle}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={handleFollowTap}
                    className={`block w-full rounded-2xl border-2 border-stone-900 bg-gradient-to-r from-pink-500 to-orange-400 py-3 text-center text-sm font-extrabold text-white shadow-[3px_3px_0_rgba(28,25,23,0.9)] ${NEO_PRESS}`}
                    style={DISPLAY}
                  >
                    Follow @{config.instagramHandle}
                  </a>
                )}
                {claimState === 'waiting' && (
                  <div className="space-y-2">
                    <div className="h-3 w-full overflow-hidden rounded-full border-2 border-stone-900 bg-white">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-pink-500 to-orange-400 transition-all duration-1000 ease-linear"
                        style={{ width: `${((FOLLOW_WAIT_SECONDS - waitLeft) / FOLLOW_WAIT_SECONDS) * 100}%` }}
                      />
                    </div>
                    <p className="text-center text-xs font-semibold text-stone-500">
                      Finish following on Instagram — reward unlocks{waitLeft > 0 ? ` in ${waitLeft}s` : ' now'}. Come back after.
                    </p>
                    <a
                      href={`https://instagram.com/${config.instagramHandle}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-center text-xs font-semibold text-pink-500 underline"
                    >
                      Instagram didn't open? Tap again
                    </a>
                  </div>
                )}
                {claimState === 'ready' && (
                  <div className="space-y-2">
                    {!phone.trim() && (
                      <input
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Phone number for your reward"
                        inputMode="tel"
                        className={`${NEO_INPUT} py-2.5 text-sm`}
                      />
                    )}
                    <button
                      onClick={handleClaim}
                      disabled={!phone.trim()}
                      className={`w-full rounded-2xl border-2 border-stone-900 bg-stone-900 py-3 text-sm font-extrabold text-white shadow-[3px_3px_0_rgba(28,25,23,0.35)] disabled:opacity-40 ${NEO_PRESS}`}
                      style={DISPLAY}
                    >
                      Claim my reward
                    </button>
                    {error ? <p className="text-xs font-semibold text-red-500">{error}</p> : null}
                  </div>
                )}
                {claimState === 'claiming' && (
                  <p className="text-center text-xs font-semibold text-stone-400">
                    Getting your treat
                    <span className="dot-bounce ml-1" style={{ color: accent }}><span>.</span><span>.</span><span>.</span></span>
                  </p>
                )}
                {claimState === 'claimed' && voucher && (
                  <>
                    <div className="burst -rotate-1">
                      <ScratchCard revealed={scratched} onRevealed={() => setScratched(true)}>
                        <div
                          className="rounded-2xl border-2 border-dashed border-stone-900 p-4 text-center"
                          style={{
                            background:
                              voucher.tier === 'jackpot'
                                ? 'linear-gradient(135deg, #FDE68A, #F59E0B)'
                                : voucher.tier === 'lucky'
                                  ? 'linear-gradient(135deg, #FBCFE8, #FDE68A)'
                                  : `linear-gradient(135deg, ${accentSoft}, #FFF7EC)`,
                            minHeight: 110,
                          }}
                        >
                          {scratched && TIER_LABEL[voucher.tier] ? (
                            <p className="mb-1 inline-block rounded-full bg-stone-900 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                              {TIER_LABEL[voucher.tier]}
                            </p>
                          ) : null}
                          <p className="text-[10px] font-extrabold uppercase tracking-[0.3em] text-stone-500">Show this at the counter</p>
                          <p className="my-1 text-3xl font-extrabold tracking-[0.25em] text-stone-900" style={DISPLAY}>{voucher.code}</p>
                          <p className="text-xs font-semibold text-stone-600">{voucher.rewardText}</p>
                        </div>
                      </ScratchCard>
                    </div>
                    {scratched ? <ScreenshotHint /> : null}
                  </>
                )}
                {claimState === 'already' && (
                  voucher?.code ? (
                    <>
                    <div
                      className="rounded-2xl border-2 border-dashed border-stone-900 p-4 text-center"
                      style={{
                        background: voucher.redeemed ? '#F5F5F4' : `linear-gradient(135deg, ${accentSoft}, #FFF7EC)`,
                        minHeight: 96,
                      }}
                    >
                      {voucher.redeemed ? (
                        <>
                          <p className="text-[10px] font-extrabold uppercase tracking-[0.3em] text-stone-400">Already used</p>
                          <p className="my-1 text-2xl font-extrabold tracking-[0.25em] text-stone-400 line-through" style={DISPLAY}>{voucher.code}</p>
                          <p className="text-xs font-semibold text-stone-500">Hope you enjoyed it — follow again next time!</p>
                        </>
                      ) : (
                        <>
                          {TIER_LABEL[voucher.tier] ? (
                            <p className="mb-1 inline-block rounded-full bg-stone-900 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                              {TIER_LABEL[voucher.tier]}
                            </p>
                          ) : null}
                          <p className="text-[10px] font-extrabold uppercase tracking-[0.3em] text-stone-500">Show this at the counter</p>
                          <p className="my-1 text-3xl font-extrabold tracking-[0.25em] text-stone-900" style={DISPLAY}>{voucher.code}</p>
                          <p className="text-xs font-semibold text-stone-600">{voucher.rewardText}</p>
                        </>
                      )}
                    </div>
                    {!voucher.redeemed ? <ScreenshotHint /> : null}
                    </>
                  ) : (
                    <p className="text-center text-xs font-semibold text-stone-500">You've already claimed your treat here — enjoy!</p>
                  )
                )}
              </div>
            ) : null}

            <Link to={`/menu/${restaurantId}`} className="inline-block text-xs font-semibold text-stone-400 underline">
              See the menu
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
