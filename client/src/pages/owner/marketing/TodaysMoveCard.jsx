import { useEffect, useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { getTodaysMove, saveTodaySpecial } from '../../../api/marketingKit.js';

function CopyBtn({ text, label }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* no clipboard */ } }}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${done ? 'border-green-300 bg-green-50 text-green-700' : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'}`}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

const BAND_LABEL = { hot: 'Hot day', rain: 'Rain likely', cold: 'Cold', pleasant: 'Pleasant' };

export default function TodaysMoveCard() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [data, setData] = useState(null);
  const [specialSet, setSpecialSet] = useState(false);

  useEffect(() => {
    if (!restaurantId) return;
    getTodaysMove(restaurantId).then(setData).catch(() => setData(null));
  }, [restaurantId]);

  if (!data) return null;
  const { weather, festivalToday, post, todaysSpecialSuggestion, whatsappNudge } = data;

  const useSpecial = async () => {
    if (!todaysSpecialSuggestion) return;
    try { await saveTodaySpecial(restaurantId, todaysSpecialSuggestion.name); setSpecialSet(true); } catch { /* ignore */ }
  };

  return (
    <section className="mb-6 rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Today's move</h2>
        {weather ? (
          <span className="rounded-full border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-600">
            {BAND_LABEL[weather.band] || weather.band}{weather.tempMax != null ? ` · ${Math.round(weather.tempMax)}°` : ''}
          </span>
        ) : null}
        {festivalToday ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">{festivalToday.name}</span>
        ) : null}
      </div>

      {post ? (
        <div className="mb-3 rounded-xl border border-gray-200 bg-white p-3">
          <p className="mb-1 text-sm font-bold text-gray-900">
            {post.dishName || 'Post today'}{post.bestTime ? <span className="ml-1 text-xs font-normal text-gray-400">{post.bestTime}</span> : null}
          </p>
          <p className="mb-2 text-sm text-gray-700">{post.caption}</p>
          <div className="flex flex-wrap gap-2">
            <CopyBtn text={post.caption} label="Copy caption" />
            <CopyBtn text={(post.hashtags || []).map((h) => `#${h}`).join(' ')} label="Copy tags" />
          </div>
        </div>
      ) : (
        <p className="mb-3 text-sm text-gray-500">Generate your content calendar to get today's post.</p>
      )}

      {todaysSpecialSuggestion ? (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-3">
          <p className="min-w-0 text-sm text-gray-700">
            <span className="font-semibold">Today's special idea:</span> {todaysSpecialSuggestion.name}
            <span className="text-xs text-gray-400"> — {todaysSpecialSuggestion.reason}</span>
          </p>
          <button
            type="button"
            onClick={useSpecial}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${specialSet ? 'bg-green-600' : 'bg-gray-900 hover:bg-gray-800'}`}
          >
            {specialSet ? 'Set' : 'Use'}
          </button>
        </div>
      ) : null}

      {whatsappNudge ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">WhatsApp nudge</p>
          <p className="mb-2 text-sm text-gray-700">{whatsappNudge.draft}</p>
          <CopyBtn text={whatsappNudge.draft} label="Copy message" />
        </div>
      ) : null}
    </section>
  );
}
