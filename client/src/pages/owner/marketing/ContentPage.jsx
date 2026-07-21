import { useCallback, useEffect, useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import MarketingPage from './MarketingPage.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { getContentPlan, generateContentPlan, markPostDone } from '../../../api/marketingKit.js';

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

export default function ContentPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [generating, setGenerating] = useState(false);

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

  const byWeek = [1, 2, 3, 4].map((w) => ({
    week: w,
    posts: (data?.plan?.posts || []).map((p, i) => ({ ...p, index: i })).filter((p) => p.week === w),
  }));

  const allPosts = data?.plan?.posts || [];
  const postedCount = allPosts.filter((p) => p.posted).length;
  const currentWeek = Math.min(4, Math.ceil(new Date().getDate() / 7));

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
      ) : (
        byWeek.map(({ week, posts }) => (
          <section key={week} className="mb-6">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Week {week}</h2>
              {week === currentWeek ? (
                <span className="rounded-full bg-primary-100 px-2 py-0.5 text-[10px] font-bold uppercase text-primary-700">This week</span>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {posts.map((p) => (
                <div key={p.index} className={`rounded-xl border-2 p-4 transition ${p.posted ? 'border-green-200 bg-green-50/50' : 'border-gray-200 bg-white'}`}>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-gray-900">{p.dishName || 'Vibe post'}</p>
                    <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500">{p.bestTime}</span>
                  </div>
                  <p className="mb-2 text-sm text-gray-700">{p.caption}</p>
                  <p className="mb-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                    Shot: {p.shotInstruction}
                  </p>
                  <p className="mb-3 text-[11px] text-gray-400">{p.hashtags.map((h) => `#${h}`).join(' ')}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyChip text={p.caption} label="Copy caption" />
                    <CopyChip text={p.hashtags.map((h) => `#${h}`).join(' ')} label="Copy tags" />
                    <label className="ml-auto flex items-center gap-1.5 text-xs font-semibold text-gray-600">
                      <input type="checkbox" checked={p.posted} onChange={(e) => togglePosted(p.index, e.target.checked)} />
                      Posted
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </MarketingPage>
  );
}
