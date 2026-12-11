
// client/src/pages/owner/ChotuNotebook.jsx
// Chotu ki notebook (B7.1, #214) — the page that replaces the twelve-tab Brain.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Chotu from '../../components/chotu/Chotu.jsx';
import ChotuNoteCard from '../../components/chotu/ChotuNoteCard.jsx';
import ChotuDayScore from '../../components/chotu/ChotuDayScore.jsx';
import ChotuMoodCalendar from '../../components/chotu/ChotuMoodCalendar.jsx';
import ChotuGoalRing from '../../components/chotu/ChotuGoalRing.jsx';
import BrainAskInline from '../../components/brain/BrainAskInline.jsx';
import BrainPage from './BrainPage.jsx';
import {
  fetchToday,
  fetchNotes,
  fetchDays,
  markNoteRead,
  markNoteDone,
  snoozeNote,
} from '../../api/chotu.js';

/** The stream's filters. */
const STATUS_CHIPS = [
  { key: 'all', label: 'Sab' },
  { key: 'unread', label: 'Naya' },
  { key: 'done', label: 'Ho gaya' },
];

/** What the face does on the page. */
function heroState({ attention, day }) {
  if (attention?.length) return 'alert';
  if (day?.score >= 4) return 'happy';
  if (day?.score != null) return 'think';
  return 'idle';
}

/** The two levels. */
const VIEWS = [
  { key: 'aaj', label: 'Aaj' },
  { key: 'more', label: 'Gehrai mein' },
];

export default function ChotuNotebook() {
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;
  const role = useAuthStore((s) => s.user?.role);

  // Keep the active Notebook view in the URL.
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'more' ? 'more' : 'aaj';
  const deepTab = params.get('tab') || 'pulse';

  const setView = useCallback((next) => {
    setParams(next === 'aaj' ? {} : { view: next });
  }, [setParams]);

  const [today, setToday] = useState(null);
  const [days, setDays] = useState([]);
  const [stream, setStream] = useState({ notes: [], nextBefore: null });
  const [status, setStatus] = useState('all');
  const [topic, setTopic] = useState(null);
  const [loading, setLoading] = useState(true);
  const [streamBusy, setStreamBusy] = useState(false);
  const [error, setError] = useState(null);

  // Holds the note currently selected through "Ask about this".
  const [askNote, setAskNote] = useState(null);

  // Context is limited to the active Notebook view and today's summary.
  const notebookContext = useMemo(() => ({
    active_view: view,
    active_panel: view === 'more' ? deepTab : null,
    business_day: today?.businessDay || null,
    daily_summary: today?.day
      ? {
          score: today.day.score,
          reasons: today.day.reasons,
          myReply: today.day.myReply,
        }
      : null,
  }), [view, deepTab, today?.businessDay, today?.day]);

  const handleAskAboutNote = useCallback((note) => {
    setAskNote(note || null);

    requestAnimationFrame(() => {
      document.getElementById('notebook-ask-section')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
}, []);

  // Load the daily summary and calendar.
  useEffect(() => {
    if (!restaurantId) return undefined;

    let alive = true;
    setLoading(true);

    Promise.all([
      fetchToday(restaurantId),
      fetchDays(restaurantId),
    ])
      .then(([t, d]) => {
        if (!alive) return;
        setToday(t);
        setDays(d.days || []);
        setError(null);
      })
      .catch(() => {
        if (alive) setError('Chotu ki notebook abhi nahi khul paayi.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [restaurantId]);

  const loadStream = useCallback((opts = {}) => {
    if (!restaurantId) return;

    setStreamBusy(true);

    fetchNotes(restaurantId, {
      status: status === 'all' ? undefined : status,
      topic: topic || undefined,
      before: opts.before,
    })
      .then((page) => {
        const incoming = page.notes || [];

        setStream((prev) => ({
          notes: opts.before
            ? [...prev.notes, ...incoming]
            : incoming,
          nextBefore: page.nextBefore ?? null,
        }));
      })
      .catch(() => setError('Purani baatein load nahi hui.'))
      .finally(() => setStreamBusy(false));
  }, [restaurantId, status, topic]);

  // A filter change starts a fresh stream.
  useEffect(() => {
    loadStream();
  }, [loadStream]);

  /** Apply a note action everywhere it appears. */
  const applyNote = useCallback((updated) => {
    if (!updated) return;

    const swap = (note) => (
      note.id === updated.id ? updated : note
    );

    setToday((current) => (
      current
        ? {
            ...current,
            attention: current.attention.map(swap),
            notes: current.notes.map(swap),
          }
        : current
    ));

    setStream((current) => ({
      ...current,
      notes: current.notes.map(swap),
    }));
  }, []);

  const onRead = useCallback(
    (note) => markNoteRead(restaurantId, note.id)
      .then((result) => applyNote(result.note))
      .catch(() => {}),
    [restaurantId, applyNote]
  );

  const onDone = useCallback(
    (note) => markNoteDone(restaurantId, note.id)
      .then((result) => applyNote(result.note))
      .catch(() => {}),
    [restaurantId, applyNote]
  );

  const onSnooze = useCallback(
    (note, minutes) => snoozeNote(restaurantId, note.id, minutes)
      .then((result) => applyNote(result.note))
      .catch(() => {}),
    [restaurantId, applyNote]
  );

  // Topic chips come from notes that actually arrived.
  const topics = useMemo(() => {
    const seen = new Set(
      [...(today?.notes || []), ...stream.notes]
        .map((note) => note.topic)
        .filter(Boolean)
    );

    return [...seen].slice(0, 8);
  }, [today, stream.notes]);

  if (loading) {
    return <div className="p-4 text-sm text-gray-500">Khol raha hoon…</div>;
  }

  if (error && !today) {
    return (
      <div className="p-4">
        <p className="text-sm text-gray-700">{error}</p>
      </div>
    );
  }

  const attention = (today?.attention || []).slice(0, 3);
  const goals = role === 'owner'
    ? (today?.goals || []).slice(0, 3)
    : [];

  return (
    // pb-28 keeps the Ask bar clear of the last note on mobile.
    <div className="mx-auto w-full max-w-3xl space-y-5 p-4 pb-28 md:pb-4">
      <header className="flex items-start gap-3">
        <Chotu
          state={heroState({ attention, day: today?.day })}
          size={52}
          decorative
        />

        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-gray-900">
            Chotu ki notebook
          </h1>
          <p className="text-xs text-gray-500">
            {today?.businessDay}
          </p>
        </div>

        {today?.unreadCount > 0 && (
          <span className="rounded-full bg-gray-900 px-2.5 py-1 text-xs font-semibold text-white">
            {today.unreadCount} naya
          </span>
        )}
      </header>

      <div
        className="flex gap-1 rounded-xl bg-gray-100 p-1"
        role="tablist"
        aria-label="Chotu"
      >
        {VIEWS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={view === item.key}
            onClick={() => setView(item.key)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              view === item.key
                ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5'
                : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {view === 'more' ? (
        <BrainPage embedded initialTab={deepTab} />
      ) : (
        <>
          <section
            aria-labelledby="aaj-ka-din"
            className="rounded-xl border border-gray-200 bg-white p-4"
          >
            <h2
              id="aaj-ka-din"
              className="mb-2 text-sm font-semibold text-gray-900"
            >
              Aaj ka din
            </h2>
            <ChotuDayScore day={today?.day} />
          </section>

          {role === 'owner' && today?.tier === 'full' && (
            <section
              aria-labelledby="goals"
              className="rounded-xl border border-gray-200 bg-white p-4"
            >
              <div className="mb-3 flex items-center justify-between">
                <h2
                  id="goals"
                  className="text-sm font-semibold text-gray-900"
                >
                  Goals
                </h2>

                <Link
                  to="/chotu?view=more&tab=goals"
                  className="text-xs font-medium text-gray-600 underline"
                >
                  {goals.length ? 'Badlo' : 'Goal banao'}
                </Link>
              </div>

              {goals.length ? (
                <div className="space-y-3">
                  {goals.map((goal) => (
                    <ChotuGoalRing key={goal.id} goal={goal} />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-gray-500">
                  Abhi koi goal nahi. Ek rakhoge to Chotu uske hisaab se batayega.
                </p>
              )}
            </section>
          )}

          <section aria-labelledby="dhyaan">
            <h2
              id="dhyaan"
              className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-900"
            >
              Abhi dhyaan do
            </h2>

            {attention.length ? (
              <div className="space-y-2">
                {attention.map((note) => (
                  <ChotuNoteCard
                    key={note.id}
                    note={note}
                    onRead={onRead}
                    onDone={onDone}
                    onSnooze={onSnooze}
                    onAsk={handleAskAboutNote}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-500">
                Abhi kuch zaroori nahi. Sab theek chal raha hai.
              </p>
            )}
          </section>

          <section aria-labelledby="kya-hua">
            <h2
              id="kya-hua"
              className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-900"
            >
              Kya hua
            </h2>

            <div className="mb-3 flex flex-wrap gap-1.5">
              {STATUS_CHIPS.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  aria-pressed={status === chip.key}
                  onClick={() => setStatus(chip.key)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${
                    status === chip.key
                      ? 'bg-gray-900 text-white'
                      : 'border border-gray-300 text-gray-700'
                  }`}
                >
                  {chip.label}
                </button>
              ))}

              {topics.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={topic === item}
                  onClick={() => setTopic(topic === item ? null : item)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${
                    topic === item
                      ? 'bg-amber-500 text-white'
                      : 'border border-gray-300 text-gray-700'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>

            {stream.notes.length ? (
              <div className="space-y-2">
                {stream.notes.map((note) => (
                  <ChotuNoteCard
                    key={note.id}
                    note={note}
                    onRead={onRead}
                    onDone={onDone}
                    onSnooze={onSnooze}
                    onAsk={handleAskAboutNote}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-500">
                {streamBusy ? 'Dekh raha hoon…' : 'Is filter mein kuch nahi.'}
              </p>
            )}

            {stream.nextBefore && (
              <button
                type="button"
                disabled={streamBusy}
                onClick={() => loadStream({ before: stream.nextBefore })}
                className="mt-3 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
              >
                {streamBusy ? 'Ruko…' : 'Aur dikhao'}
              </button>
            )}
          </section>

          <section
            aria-labelledby="mood"
            className="rounded-xl border border-gray-200 bg-white p-4"
          >
            <h2
              id="mood"
              className="mb-3 text-sm font-semibold text-gray-900"
            >
              Pichhle din
            </h2>
            <ChotuMoodCalendar days={days} />
          </section>
        </>
      )}

      {/* Notebook Ask receives the active view and selected note context. */}
      <div
  id="notebook-ask-section"
  className="border-t border-gray-200 bg-white p-3 md:border-0 md:p-0"
>
        <BrainAskInline
          restaurantId={restaurantId}
          screen={`notebook:${view}:${deepTab}`}
          noteId={askNote?.id || null}
          notebookContext={notebookContext}
        />
      </div>
    </div>
  );
}
