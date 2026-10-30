import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import MarketingPage from './MarketingPage.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { getMarketingReviews, draftReviewReply, refreshGoogleData } from '../../../api/marketingKit.js';

function StarRow({ rating }) {
  if (rating == null) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-amber-500">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} className={`h-3.5 w-3.5 ${i <= rating ? '' : 'opacity-25'}`} viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
        </svg>
      ))}
    </span>
  );
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Where owners actually reply to reviews — their Business Profile, not the write-a-review page. */
const GOOGLE_REVIEWS_MANAGE_URL = 'https://business.google.com/reviews';

function GoogleReviewCard({ review, restaurantId, onError, autoDraft = false }) {
  const [drafts, setDrafts] = useState(null);
  const [chosen, setChosen] = useState('');   // editable text of the selected reply
  const [state, setState] = useState('idle'); // idle | drafting | drafted | copied

    const handleDraft = useCallback(async () => {
    setState('drafting');
    try {
      const data = await draftReviewReply(restaurantId, {
        reviewText: review.text,
        rating: review.rating,
        authorName: review.author,
      });
      const replies = data.replies || [];
      setDrafts(replies);
      setChosen(replies[0] || '');
      setState('drafted');
    } catch (err) {
      setState('idle');
      onError(err?.response?.data?.error || 'Could not draft a reply.');
    }
  }, [restaurantId, review.text, review.rating, review.author, onError]);

  useEffect(() => {
    if (autoDraft) handleDraft();
  }, [autoDraft, handleDraft]);

  async function handleCopy() {
    await copyText(chosen);
    setState('copied');
  }

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="mb-1 flex items-center justify-between">
        <p className="text-sm font-semibold text-gray-900">{review.author || 'Google user'}</p>
        <StarRow rating={review.rating} />
      </div>
      <p className="mb-3 text-sm text-gray-700">{review.text}</p>
      {state === 'idle' && (
        <Button size="sm" variant="secondary" onClick={handleDraft}>AI reply</Button>
      )}
      {state === 'drafting' && <p className="text-xs text-gray-400">Writing replies…</p>}
      {(state === 'drafted' || state === 'copied') && drafts && (
        <div className="space-y-2">
          {drafts.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {drafts.map((d, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setChosen(d); setState('drafted'); }}
                  className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${chosen === d ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                >
                  Version {i + 1}
                </button>
              ))}
            </div>
          )}
          <textarea
            value={chosen}
            onChange={(e) => { setChosen(e.target.value); if (state === 'copied') setState('drafted'); }}
            rows={3}
            spellCheck={false}
            className="w-full rounded-lg border border-gray-300 p-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={handleCopy} disabled={!chosen.trim()}>Copy reply</Button>
            <a
              href={GOOGLE_REVIEWS_MANAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-primary-700 hover:underline"
            >
              Open Google Reviews →
            </a>
            {state === 'copied' && <span className="text-xs font-semibold text-green-600">Copied — paste it as your reply on Google.</span>}
          </div>
          <p className="text-[11px] text-gray-400">Tweak it if you like, copy, then paste it in your Google Business Profile → Reviews.</p>
        </div>
      )}
    </div>
  );
}

const ASPECT_LABELS = { ambience: 'Ambience', food: 'Food', service: 'Service' };

export default function MarketingReviewsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
    const [searchParams] = useSearchParams();

  const targetAuthor = searchParams.get('reviewAuthor');
  const targetRating = searchParams.get('reviewRating');
  const targetPublishedAt = searchParams.get('reviewPublishedAt');

  const isTargetReview = (review) =>
    !!targetAuthor &&
    !!targetRating &&
    !!targetPublishedAt &&
    review.author === targetAuthor &&
    String(review.rating) === targetRating &&
    review.publishedAt &&
    new Date(review.publishedAt).toISOString() === targetPublishedAt;
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(() => {
    if (!restaurantId) return;
    getMarketingReviews(restaurantId, page)
      .then(setData)
      .catch(() => setError('Could not load reviews.'));
  }, [restaurantId, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  async function handleRefreshGoogle() {
    setRefreshing(true);
    setError('');
    try {
      await refreshGoogleData(restaurantId);
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not refresh Google data.');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <MarketingPage>
      <PageHeader
        title="Reviews"
        description="What customers said — on Google and through your QR."
        actions={<Button variant="secondary" loading={refreshing} onClick={handleRefreshGoogle}>Refresh Google data</Button>}
      />
      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}

      <Card title="Recent Google reviews" className="mb-6">
        {data?.googleReviews?.length ? (
          <div className="space-y-3">
            {data.googleReviews.map((r, i) => (
              <GoogleReviewCard
                key={i}
                review={r}
                restaurantId={restaurantId}
                onError={setError}
                autoDraft={isTargetReview(r)}
              />
            ))}
            <p className="text-xs text-gray-400">
              Updated {data.googleFetchedAt ? new Date(data.googleFetchedAt).toLocaleString('en-IN') : '—'}
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            No Google reviews loaded yet — set your Place ID in Settings and tap "Refresh Google data".
          </p>
        )}
      </Card>

      <Card title="QR reviews">
        {data?.reviews?.length ? (
          <div className="space-y-3">
            {data.reviews.map((r) => (
              <div key={r._id} className="rounded-xl border border-gray-100 p-4">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-gray-900">{r.name || 'Anonymous'}</p>
                  {(r.aspects || []).map((a) => (
                    <span key={a} className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">
                      {ASPECT_LABELS[a] || a}
                    </span>
                  ))}
                  {r.googleClicked ? (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-700">Posted to Google</span>
                  ) : null}
                  <span className="ml-auto text-[11px] text-gray-400">{new Date(r.createdAt).toLocaleString('en-IN')}</span>
                </div>
                {r.dishes?.length ? (
                  <p className="mb-1 text-xs text-gray-500">Dishes: {r.dishes.map((d) => d.name).join(', ')}</p>
                ) : null}
                <p className="text-sm text-gray-700">{r.selectedText || r.variants?.[0] || ''}</p>
              </div>
            ))}
            <div className="flex items-center justify-between pt-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <p className="text-xs text-gray-400">{data.total} total</p>
              <Button variant="secondary" size="sm" disabled={page * 20 >= (data.total || 0)} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        ) : (
          <EmptyState title="No QR reviews yet" description="Reviews land here as customers scan the T-stand QR." />
        )}
      </Card>
    </MarketingPage>
  );
}
