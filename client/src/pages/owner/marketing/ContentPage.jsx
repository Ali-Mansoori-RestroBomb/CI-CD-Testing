import { useCallback, useEffect, useState, useMemo } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import MarketingPage from './MarketingPage.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { getContentPlan, generateContentPlan, markPostDone } from '../../../api/marketingKit.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function CopyChip({ text, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch { /* clipboard unavailable */ }
      }}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95 ${
        copied ? 'border-green-300 bg-green-50 text-green-700' : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'
      }`}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** Full detail for one scheduled post — shown inside the day modal. */
function PostDetail({ post, onToggle }) {
  return (
    <div className={`rounded-xl border-2 p-4 transition ${post.posted ? 'border-green-200 bg-green-50/50' : 'border-gray-200 bg-white'}`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-gray-900">{post.dishName || 'Vibe post'}</p>
        <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500">{post.bestTime}</span>
      </div>
      <p className="mb-2 text-sm text-gray-700">{post.caption}</p>
      <p className="mb-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
        Shot: {post.shotInstruction}
      </p>
      <p className="mb-3 text-[11px] text-gray-400">{(post.hashtags || []).map((h) => `#${h}`).join(' ')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <CopyChip text={post.caption} label="Copy caption" />
        <CopyChip text={(post.hashtags || []).map((h) => `#${h}`).join(' ')} label="Copy tags" />
        <label className="ml-auto flex items-center gap-1.5 text-xs font-semibold text-gray-600">
          <input type="checkbox" checked={post.posted} onChange={(e) => onToggle(post.index, e.target.checked)} />
          Posted
        </label>
      </div>
    </div>
  );
}

/** Day modal — opens on tapping a day with posts. Closes on backdrop / X / Esc. */
function DayModal({ dateLabel, posts, onToggle, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-w-lg sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <p className="text-sm font-bold text-gray-900">{dateLabel}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
        <div className="flex flex-col gap-3 overflow-y-auto p-4">
          {posts.map((p) => (
            <PostDetail key={p.index} post={p} onToggle={onToggle} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ContentPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [modalDay, setModalDay] = useState(null);

  const fetchPlan = useCallback(() => {
    if (!restaurantId) return;
    getContentPlan(restaurantId).then(setData).catch(() => setError('Could not load your content plan.'));
  }, [restaurantId]);

  useEffect(() => { fetchPlan(); }, [fetchPlan]);

  async function handleGenerate() {
    // eslint-disable-next-line no-alert
    if (data?.plan && !window.confirm('This replaces this month\'s calendar with 12 fresh posts. Continue?')) return;
    setGenerating(true);
    setError('');
    try {
      const d = await generateContentPlan(restaurantId);
      setData((prev) => ({ ...prev, ...d }));
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not generate the calendar.');
    } finally {
      setGenerating(false);
    }
  }

  async function togglePosted(index, posted) {
    setData((prev) => {
      const posts = prev.plan.posts.map((p, i) => (i === index ? { ...p, posted } : p));
      return { ...prev, plan: { ...prev.plan, posts } };
    });
    markPostDone(restaurantId, index, posted).catch(() => fetchPlan());
  }

  const monthName = data?.month
    ? new Date(`${data.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : '';

  // ── Build the month grid + place each post on a real day ─────────────────────
  // Posts only carry a `week` (1–4). Spread each week's 3 posts across that week's
  // 7-day band (days 2/4/6 within the band) so they land on real, sensible dates.
  const calendar = useMemo(() => {
    if (!data?.month) return null;
    const [year, month] = data.month.split('-').map(Number); // month is 1-based
    const monthIdx = month - 1;
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstWeekday = new Date(year, monthIdx, 1).getDay(); // 0=Sun

    const posts = data?.plan?.posts || [];
    const weekSeen = {};
    const postsByDay = {};
    const BAND_OFFSETS = [2, 4, 6];
    const monthPrefix = data?.month ? `${data.month}-` : null;
    posts.forEach((p, i) => {
      // Offer/festival posts carry a real date → land on that exact day.
      if (p.date && monthPrefix && p.date.startsWith(monthPrefix)) {
        const d = Math.min(daysInMonth, Math.max(1, Number(p.date.slice(8, 10)) || 1));
        (postsByDay[d] ||= []).push({ ...p, index: i });
        return;
      }
      const w = Math.min(4, Math.max(1, Number(p.week) || 1));
      const pos = weekSeen[w] || 0;
      weekSeen[w] = pos + 1;
      const day = Math.min(daysInMonth, (w - 1) * 7 + (BAND_OFFSETS[pos] ?? pos * 2 + 2));
      (postsByDay[day] ||= []).push({ ...p, index: i });
    });

    const cells = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

    const today = new Date();
    const todayDay = (today.getFullYear() === year && today.getMonth() === monthIdx) ? today.getDate() : null;

    return { year, monthIdx, daysInMonth, weeks, postsByDay, todayDay };
  }, [data?.month, data?.plan?.posts]);

  const allPosts = data?.plan?.posts || [];
  const postedCount = allPosts.filter((p) => p.posted).length;
  const modalPosts = (calendar && modalDay && calendar.postsByDay[modalDay]) || [];
  const modalDateLabel = calendar && modalDay
    ? new Date(calendar.year, calendar.monthIdx, modalDay).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
    : '';

  return (
    <MarketingPage>
      <PageHeader
        title="Content calendar"
        description={`Instagram posts built from your own menu${monthName ? ` — ${monthName}` : ''}. Point the camera where we tell you.`}
        actions={
          <Button loading={generating} onClick={handleGenerate}>
            {data?.plan ? 'Regenerate month' : 'Create my calendar'}
          </Button>
        }
      />
      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}

      {data?.plan ? (
        <div className="mb-6 rounded-2xl border border-gray-100 bg-white p-4 shadow-card">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-900">{postedCount} of {allPosts.length} posted this month</p>
            <p className="text-xs text-gray-400">{allPosts.length - postedCount} to go</p>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-green-500 transition-all duration-500" style={{ width: `${allPosts.length ? (postedCount / allPosts.length) * 100 : 0}%` }} />
          </div>
        </div>
      ) : null}

      {!data?.plan ? (
        <Card>
          <p className="text-sm text-gray-500">
            One tap creates 12 ready-to-shoot posts for the month: caption, exact camera instruction, hashtags and the best time to post — voiced in your AI personality. Your Monday WhatsApp report reminds you which 3 are due each week.
          </p>
        </Card>
      ) : calendar ? (
        <div className="rounded-2xl border border-gray-100 bg-white p-3 shadow-card sm:p-5">
          <div className="mb-3 text-base font-bold text-gray-900">{monthName}</div>
          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {WEEKDAYS.map((d) => (
              <div key={d} className="pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-gray-400 sm:text-xs">{d}</div>
            ))}
            {calendar.weeks.flatMap((week, wi) => week.map((day, di) => {
              if (day == null) return <div key={`${wi}-${di}`} className="min-h-[64px] rounded-lg sm:min-h-[104px]" />;
              const posts = calendar.postsByDay[day] || [];
              const isToday = day === calendar.todayDay;
              const hasPosts = posts.length > 0;
              return (
                <button
                  key={`${wi}-${di}`}
                  type="button"
                  disabled={!hasPosts}
                  onClick={() => setModalDay(day)}
                  className={`flex min-h-[64px] flex-col items-stretch rounded-lg border p-1 text-left transition sm:min-h-[104px] sm:p-1.5 ${
                    hasPosts ? 'cursor-pointer border-gray-100 bg-white hover:border-primary-300 hover:shadow-sm' : 'cursor-default border-transparent bg-gray-50/60'
                  }`}
                >
                  <span className={`mb-0.5 inline-flex h-5 w-5 items-center justify-center self-start rounded-full text-[11px] font-semibold sm:h-6 sm:w-6 sm:text-xs ${
                    isToday ? 'bg-primary-600 text-white' : 'text-gray-500'
                  }`}>
                    {day}
                  </span>
                  <span className="flex flex-1 flex-col gap-0.5 overflow-hidden">
                    {posts.slice(0, 3).map((p) => (
                      <span
                        key={p.index}
                        className={`truncate rounded px-1 py-0.5 text-[9px] font-semibold leading-tight sm:text-[11px] ${
                          p.posted ? 'bg-green-100 text-green-700' : 'bg-primary-50 text-primary-700'
                        }`}
                        title={p.dishName || 'Vibe post'}
                      >
                        {p.dishName || 'Vibe post'}
                      </span>
                    ))}
                    {posts.length > 3 ? (
                      <span className="px-1 text-[9px] font-semibold text-gray-400 sm:text-[10px]">+{posts.length - 3} more</span>
                    ) : null}
                  </span>
                </button>
              );
            }))}
          </div>
          <div className="mt-3 flex items-center gap-4 text-[11px] text-gray-400">
            <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-primary-400" /> Planned</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-green-500" /> Posted</span>
          </div>
        </div>
      ) : null}

      {modalDay && modalPosts.length ? (
        <DayModal
          dateLabel={modalDateLabel}
          posts={modalPosts}
          onToggle={togglePosted}
          onClose={() => setModalDay(null)}
        />
      ) : null}
    </MarketingPage>
  );
}
