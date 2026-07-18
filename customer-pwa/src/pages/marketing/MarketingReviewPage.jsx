import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import {
  getMarketingConfig,
  recordScan,
  generateReview,
  submitReview,
  claimFollowReward,
} from '../../marketingApi.js';
import { loadCustomerForRestaurant, saveCustomerForRestaurant } from '../../orderStorage.js';

/** Follow-reward gate: countdown before the claim unlocks… */
const FOLLOW_WAIT_SECONDS = 15;
/** …or unlock early once they've genuinely been away on Instagram this long. */
const MIN_AWAY_MS = 8000;

const ASPECTS = [
  { key: 'ambience', label: 'Ambience' },
  { key: 'food', label: 'Food' },
  { key: 'service', label: 'Service' },
];

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}

function CopyIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" strokeLinecap="round" />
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
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M5 13l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" />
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

  const [result, setResult] = useState(null); // { reviewId, variants, offerGoogle, googleReviewUrl, instagramHandle }
  const [picked, setPicked] = useState(0);
  const [editedText, setEditedText] = useState('');
  const [copied, setCopied] = useState(false);

  const [voucher, setVoucher] = useState(null);
  /** idle → waiting (follow tapped, timer runs) → ready (unlocked) → claiming → claimed | already */
  const [claimState, setClaimState] = useState('idle');
  const [waitLeft, setWaitLeft] = useState(FOLLOW_WAIT_SECONDS);
  /** Tracks time actually spent away on Instagram via page-visibility. */
  const awayRef = useRef({ hiddenAt: null, awayMs: 0 });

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

  async function handleClaim() {
    setClaimState('claiming');
    try {
      const v = await claimFollowReward(restaurantId, { phone: phone.trim(), name: name.trim() || undefined });
      setVoucher(v);
      setClaimState('claimed');
    } catch (err) {
      if (err?.response?.status === 409) setClaimState('already');
      else {
        setClaimState('ready');
        setError(err?.response?.data?.error || 'Could not claim right now.');
      }
    }
  }

  if (error && !config) return <div className="p-6 text-center text-sm text-gray-500">{error}</div>;
  if (!config) return <div className="p-6 text-center text-sm text-gray-400">Loading…</div>;

  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-8">
      <header className="mb-6 text-center">
        <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-500">
          <StarIcon className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold text-gray-900">{config.name}</h1>
        <p className="text-xs text-gray-500">Loved your visit? Tell the world in 30 seconds.</p>
      </header>

      {step === 'identity' && (
        <div className="space-y-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number"
            inputMode="tel"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />
          <label className="flex items-start gap-2 text-xs text-gray-500">
            <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5" />
            <span>Send me offers from {config.name} on WhatsApp</span>
          </label>
          <button
            onClick={() => setStep('aspects')}
            className="w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white"
          >
            Continue
          </button>
          <button onClick={() => setStep('aspects')} className="w-full py-1 text-xs text-gray-400 underline">
            Skip
          </button>
        </div>
      )}

      {step === 'aspects' && (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium text-gray-800">What did you love?</p>
            <div className="flex gap-2">
              {ASPECTS.map((a) => (
                <button
                  key={a.key}
                  onClick={() => toggle(aspects, setAspects, a.key, 3)}
                  className={`flex-1 rounded-xl border px-3 py-3 text-sm font-medium ${
                    aspects.includes(a.key)
                      ? 'border-gray-900 bg-gray-900 text-white'
                      : 'border-gray-200 bg-white text-gray-700'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          {aspects.includes('food') && (
            <div>
              <p className="mb-2 text-sm font-medium text-gray-800">Which dishes? (up to 5)</p>
              <input
                value={dishSearch}
                onChange={(e) => setDishSearch(e.target.value)}
                placeholder="Search the menu…"
                className="mb-2 w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm"
              />
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                {filteredDishes.map((it) => (
                  <button
                    key={it._id}
                    onClick={() => toggle(dishIds, setDishIds, it._id, 5)}
                    className={`rounded-full border px-3 py-1.5 text-xs ${
                      dishIds.includes(it._id)
                        ? 'border-gray-900 bg-gray-900 text-white'
                        : 'border-gray-200 bg-white text-gray-700'
                    }`}
                  >
                    {it.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <textarea
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            maxLength={300}
            rows={2}
            placeholder="Anything else? (optional)"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />

          {error ? <p className="text-xs text-red-500">{error}</p> : null}
          <button
            onClick={handleGenerate}
            disabled={!aspects.length}
            className="w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            Write my review
          </button>
        </div>
      )}

      {step === 'generating' && (
        <div className="py-12 text-center">
          <p className="text-sm text-gray-500">Writing your review…</p>
        </div>
      )}

      {step === 'variants' && result && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-gray-800">Pick one (tap to edit):</p>
          {result.variants.map((v, i) => (
            <button
              key={i}
              onClick={() => {
                setPicked(i);
                setEditedText(v);
              }}
              className={`w-full rounded-xl border p-3 text-left text-sm ${
                picked === i ? 'border-gray-900 bg-gray-50' : 'border-gray-200 bg-white'
              }`}
            >
              {v}
            </button>
          ))}
          <textarea
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            rows={3}
            className="w-full rounded-xl border border-gray-300 px-4 py-3 text-sm"
          />
          <p className="text-[11px] text-gray-400">Tip: add one line of your own — it makes the review truly yours.</p>

          {result.offerGoogle && result.googleReviewUrl ? (
            <button
              onClick={handleCopyAndGoogle}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white"
            >
              <CopyIcon className="h-4 w-4" /> Copy & post on Google
            </button>
          ) : null}
          <button onClick={handleSkipGoogle} className="w-full py-1 text-xs text-gray-400 underline">
            {result.offerGoogle ? 'Skip for now' : 'Done'}
          </button>
        </div>
      )}

      {step === 'done' && (
        <div className="space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-green-600">
            <CheckIcon className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-gray-900">
            {copied ? 'Review copied — just paste it on Google!' : 'Thank you!'}
          </h2>

          {config.followRewardEnabled && config.instagramHandle ? (
            <div className="rounded-2xl border border-gray-200 bg-white p-4 text-left">
              <div className="mb-2 flex items-center gap-2">
                <InstagramIcon className="h-5 w-5 text-pink-500" />
                <p className="text-sm font-semibold text-gray-900">Follow us, get a treat</p>
              </div>
              {config.followRewardText ? (
                <p className="mb-3 text-xs text-gray-500">{config.followRewardText}</p>
              ) : null}

              {claimState === 'idle' && (
                <a
                  href={`https://instagram.com/${config.instagramHandle}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleFollowTap}
                  className="block w-full rounded-xl bg-pink-500 py-2.5 text-center text-sm font-semibold text-white transition active:scale-[0.98]"
                >
                  Follow @{config.instagramHandle}
                </a>
              )}
              {claimState === 'waiting' && (
                <div className="space-y-2">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                    <div
                      className="h-full rounded-full bg-pink-500 transition-all duration-1000 ease-linear"
                      style={{ width: `${((FOLLOW_WAIT_SECONDS - waitLeft) / FOLLOW_WAIT_SECONDS) * 100}%` }}
                    />
                  </div>
                  <p className="text-center text-xs text-gray-500">
                    Finish following on Instagram — your reward unlocks
                    {waitLeft > 0 ? ` in ${waitLeft}s` : ' now'}. Come back here after.
                  </p>
                  <a
                    href={`https://instagram.com/${config.instagramHandle}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-center text-xs text-pink-500 underline"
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
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm"
                    />
                  )}
                  <button
                    onClick={handleClaim}
                    disabled={!phone.trim()}
                    className="w-full rounded-xl bg-gray-900 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-40"
                  >
                    Claim my reward
                  </button>
                  {error ? <p className="text-xs text-red-500">{error}</p> : null}
                </div>
              )}
              {claimState === 'claiming' && <p className="text-center text-xs text-gray-400">Claiming…</p>}
              {claimState === 'claimed' && voucher && (
                <div className="rounded-xl bg-gray-50 p-3 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-gray-500">Show this at the counter</p>
                  <p className="text-2xl font-bold tracking-[0.3em] text-gray-900">{voucher.code}</p>
                  <p className="text-xs text-gray-500">{voucher.rewardText}</p>
                </div>
              )}
              {claimState === 'already' && (
                <p className="text-center text-xs text-gray-500">You've already claimed your follower reward here.</p>
              )}
            </div>
          ) : null}

          <Link to={`/menu/${restaurantId}`} className="block text-xs text-gray-400 underline">
            See the menu
          </Link>
        </div>
      )}
    </div>
  );
}
