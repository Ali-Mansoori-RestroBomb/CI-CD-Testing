// client/src/pages/owner/ChotuNotebook.jsx
// Chotu ki notebook (B7.1, #214) — the page that replaces the twelve-tab Brain.
//
// The old page asked the owner to remember to open it and then to pick a tab. This
// one opens on what Chotu noticed today: his score for the day, the goals, at most
// THREE things to attend to, and then everything else as a stream.
//
// Three is the design, not a limit we ran into. A list of fifteen is a backlog, and
// nobody acts on a backlog.
//
// Everything here is read-only (v1): notes and deep links. The old Brain tabs stay
// reachable at /brain so no existing link dies.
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
  fetchToday, fetchNotes, fetchDays, markNoteRead, markNoteDone, snoozeNote,
} from '../../api/chotu.js';

/** The stream's filters. `topic` chips are built from whatever actually arrived. */
const STATUS_CHIPS = [
  { key: 'all', label: 'Sab' },
  { key: 'unread', label: 'Naya' },
  { key: 'done', label: 'Ho gaya' },
];

/** What the face does on the page: it reacts to the day, it does not perform. */
function heroState({ attention, day }) {
  if (attention?.length) return 'alert';
  if (day?.score >= 4) return 'happy';
  if (day?.score != null) return 'think';
  return 'idle';
}

/** The two levels. `more` is the old Brain, embedded. */
const VIEWS = [
  { key: 'aaj', label: 'Aaj' },
  { key: 'more', label: 'Gehrai mein' },
];

export default function ChotuNotebook() {
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;
  const role = useAuthStore((s) => s.user?.role);
  // In the URL so /brain can redirect into the right level and a bookmark survives.
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'more' ? 'more' : 'aaj';
  const deepTab = params.get('tab') || 'pulse';
  const setView = useCallback((next) => {
    setParams(next === 'aaj' ? {} : { view: next }, { replace: true });
  }, [setParams]);

  const [today, setToday] = useState(null);
  const [days, setDays] = useState([]);
  const [stream, setStream] = useState({ notes: [], nextBefore: null });
  const [status, setStatus] = useState('all');
  const [topic, setTopic] = useState(null);
  const [loading, setLoading] = useState(true);
  const [streamBusy, setStreamBusy] = useState(false);
  const [error, setError] = useState(null);

  // The hero and the calendar are one read each; the stream has its own filters, so
  // it reloads on its own without pulling the whole page down again.
  useEffect(() => {
    if (!restaurantId) return undefined;
    let alive = true;
    setLoading(true);
    Promise.all([fetchToday(restaurantId), fetchDays(restaurantId)])
      .then(([t, d]) => {
        if (!alive) return;
        setToday(t);
        setDays(d.days || []);
        setError(null);
      })
      .catch(() => { if (alive) setError('Chotu ki notebook abhi nahi khul paayi.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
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
          notes: opts.before ? [...prev.notes, ...incoming] : incoming,
          nextBefore: page.nextBefore ?? null,
        }));
      })
      .catch(() => setError('Purani baatein load nahi hui.'))
      .finally(() => setStreamBusy(false));
  }, [restaurantId, status, topic]);

  // A filter change starts a fresh stream rather than paging into the old one.
  useEffect(() => { loadStream(); }, [loadStream]);

  /** Apply a note action everywhere it shows — attention list and stream both. */
  const applyNote = useCallback((updated) => {
    if (!updated) return;
    const swap = (n) => (n.id === updated.id ? updated : n);
    setToday((t) => (t ? { ...t, attention: t.attention.map(swap), notes: t.notes.map(swap) } : t));
    setStream((s) => ({ ...s, notes: s.notes.map(swap) }));
  }, []);

  const onRead = useCallback((n) => markNoteRead(restaurantId, n.id).then((r) => applyNote(r.note)).catch(() => {}), [restaurantId, applyNote]);
  const onDone = useCallback((n) => markNoteDone(restaurantId, n.id).then((r) => applyNote(r.note)).catch(() => {}), [restaurantId, applyNote]);
  const onSnooze = useCallback((n, m) => snoozeNote(restaurantId, n.id, m).then((r) => applyNote(r.note)).catch(() => {}), [restaurantId, applyNote]);

  // Topic chips come from what arrived, so a store never sees a filter that would
  // return nothing for it.
  const topics = useMemo(() => {
    const seen = new Set([...(today?.notes || []), ...stream.notes].map((n) => n.topic).filter(Boolean));
    return [...seen].slice(0, 8);
  }, [today, stream.notes]);

  if (loading) return <div className="p-4 text-sm text-gray-500">Khol raha hoon…</div>;

  if (error && !today) {
    return (
      <div className="p-4">
        <p className="text-sm text-gray-700">{error}</p>
        <Link to="/brain" className="mt-2 inline-block text-sm font-medium text-gray-900 underline">
          Purana Brain page kholo
        </Link>
      </div>
    );
  }

  const attention = (today?.attention || []).slice(0, 3);
  const goals = role === 'owner' ? (today?.goals || []).slice(0, 3) : [];

  return (
    // pb-28 so the Ask bar, which is fixed on a phone, never sits on the last note.
    <div className="mx-auto w-full max-w-3xl space-y-5 p-4 pb-28 md:pb-4">
      <header className="flex items-start gap-3">
        <Chotu state={heroState({ attention, day: today?.day })} size={52} decorative />
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-gray-900">Chotu ki notebook</h1>
          <p className="text-xs text-gray-500">{today?.businessDay}</p>
        </div>
        {today?.unreadCount > 0 && (
          <span className="rounded-full bg-gray-900 px-2.5 py-1 text-xs font-semibold text-white">
            {today.unreadCount} naya
          </span>
        )}
      </header>

      <div className="flex gap-1 rounded-xl bg-gray-100 p-1" role="tablist" aria-label="Chotu">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            onClick={() => setView(v.key)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              view === v.key ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {view === 'more' ? <BrainPage embedded initialTab={deepTab} /> : (
      <>
      <section aria-labelledby="aaj-ka-din" className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 id="aaj-ka-din" className="mb-2 text-sm font-semibold text-gray-900">Aaj ka din</h2>
        <ChotuDayScore day={today?.day} />
      </section>

      {role === 'owner' && today?.tier === 'full' && (
        <section aria-labelledby="goals" className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="goals" className="text-sm font-semibold text-gray-900">Goals</h2>
            {/* Without this there is no way to MAKE one from here, and the notes
                that point at a goal would point at something you cannot create. */}
            <Link to="/chotu?view=more&tab=goals" className="text-xs font-medium text-gray-600 underline">
              {goals.length ? 'Badlo' : 'Goal banao'}
            </Link>
          </div>
          {goals.length ? (
            <div className="space-y-3">
              {goals.map((g) => <ChotuGoalRing key={g.id} goal={g} />)}
            </div>
          ) : (
            <p className="text-sm text-gray-500">Abhi koi goal nahi. Ek rakhoge to Chotu uske hisaab se batayega.</p>
          )}
        </section>
      )}

      <section aria-labelledby="dhyaan">
        <h2 id="dhyaan" className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-900">
          Abhi dhyaan do
        </h2>
        {attention.length ? (
          <div className="space-y-2">
            {attention.map((n) => (
              <ChotuNoteCard key={n.id} note={n} onRead={onRead} onDone={onDone} onSnooze={onSnooze} />
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-500">
            Abhi kuch zaroori nahi. Sab theek chal raha hai.
          </p>
        )}
      </section>

      <section aria-labelledby="kya-hua">
        <h2 id="kya-hua" className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-900">
          Kya hua
        </h2>

        <div className="mb-3 flex flex-wrap gap-1.5">
          {STATUS_CHIPS.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={status === c.key}
              onClick={() => setStatus(c.key)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${status === c.key ? 'bg-gray-900 text-white' : 'border border-gray-300 text-gray-700'}`}
            >
              {c.label}
            </button>
          ))}
          {topics.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={topic === t}
              onClick={() => setTopic(topic === t ? null : t)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${topic === t ? 'bg-amber-500 text-white' : 'border border-gray-300 text-gray-700'}`}
            >
              {t}
            </button>
          ))}
        </div>

        {stream.notes.length ? (
          <div className="space-y-2">
            {stream.notes.map((n) => (
              <ChotuNoteCard key={n.id} note={n} onRead={onRead} onDone={onDone} onSnooze={onSnooze} compact />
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

      <section aria-labelledby="mood" className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 id="mood" className="mb-3 text-sm font-semibold text-gray-900">Pichhle din</h2>
        <ChotuMoodCalendar days={days} />
      </section>

      </>
      )}

      {/* Bottom on a phone, in the flow on a desktop: asking is the one thing you do
          here, and on a phone it should be under your thumb. */}
      <div className="rb-clear-bottom-nav fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white p-3 md:static md:border-0 md:p-0">
        <BrainAskInline restaurantId={restaurantId} />
      </div>
    </div>
  );
}
