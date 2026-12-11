import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api.js';

const DISPLAY = { fontFamily: "'Bricolage Grotesque', 'Inter', system-ui, sans-serif" };
const NEO_INPUT =
  'w-full rounded-2xl border-2 border-stone-900 bg-white px-4 py-3 text-[15px] font-medium text-stone-900 placeholder-stone-400 shadow-[3px_3px_0_rgba(28,25,23,0.9)] outline-none transition duration-150 focus:translate-x-[2px] focus:translate-y-[2px] focus:shadow-[1px_1px_0_rgba(28,25,23,0.9)]';

function CalendarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path strokeLinecap="round" d="M8 3v4M16 3v4M3 10h18" />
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

export default function EventRsvpPage() {
  const { restaurantId, eventId } = useParams();
  const [event, setEvent] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [people, setPeople] = useState(2);
  const [state, setState] = useState('form'); // form | saving | done

  useEffect(() => {
    api
      .get(`/public/restaurants/${restaurantId}/marketing/events/${eventId}`)
      .then((r) => setEvent(r.data))
      .catch(() => setError('This event link is not active.'));
  }, [restaurantId, eventId]);

  async function handleRsvp() {
    setState('saving');
    setError('');
    try {
      const { data } = await api.post(`/public/restaurants/${restaurantId}/marketing/events/${eventId}/rsvp`, {
        name: name.trim(),
        phone: phone.trim(),
        people,
      });
      setEvent((e) => ({ ...e, going: data.going }));
      setState('done');
    } catch (err) {
      setState('form');
      setError(err?.response?.data?.error || 'Could not save your seat, try again.');
    }
  }

  if (error && !event) return <div className="flex min-h-dvh items-center justify-center bg-[#FFF7EC] p-6 text-sm text-stone-500">{error}</div>;
  if (!event) return <div className="flex min-h-dvh items-center justify-center bg-[#FFF7EC] p-6 text-sm text-stone-400">Loading…</div>;

  const when = new Date(event.eventDate).toLocaleString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
  });

  return (
    <div className="min-h-dvh bg-[#FFF7EC] px-5 pb-16 pt-10 text-stone-900">
      <div className="mx-auto max-w-lg">
        <p className="text-center text-xs font-bold uppercase tracking-[0.3em] text-stone-400">{event.restaurantName}</p>
        <h1 className="mt-2 text-center text-3xl font-extrabold leading-tight" style={DISPLAY}>{event.title}</h1>
        <div className="mx-auto mt-3 flex w-fit items-center gap-2 rounded-full border-2 border-stone-900 bg-white px-4 py-1.5 text-sm font-bold shadow-[3px_3px_0_rgba(28,25,23,0.9)]">
          <CalendarIcon className="h-4 w-4 text-orange-500" /> {when}
        </div>
        {event.details ? <p className="mt-4 text-center text-sm text-stone-600">{event.details}</p> : null}
        {event.going > 0 ? (
          <p className="mt-2 text-center text-xs font-semibold text-green-700">{event.going} already coming</p>
        ) : null}

        {state === 'done' ? (
          <div className="mt-8 rounded-3xl border-2 border-stone-900 bg-white p-6 text-center shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-stone-900 bg-green-400">
              <CheckIcon className="h-7 w-7 text-stone-900" />
            </div>
            <p className="text-xl font-extrabold" style={DISPLAY}>Seat saved!</p>
            <p className="mt-1 text-sm text-stone-500">We'll remind you on WhatsApp. See you there.</p>
          </div>
        ) : (
          <div className="mt-8 space-y-3 rounded-3xl border-2 border-stone-900 bg-white p-5 shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className={NEO_INPUT} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" inputMode="tel" className={NEO_INPUT} />
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold" style={DISPLAY}>How many of you?</span>
              <div className="ml-auto flex items-center gap-2">
                <button onClick={() => setPeople((p) => Math.max(1, p - 1))} className="h-10 w-10 rounded-xl border-2 border-stone-900 bg-white text-lg font-extrabold active:scale-90">-</button>
                <span className="w-8 text-center text-lg font-extrabold tabular-nums">{people}</span>
                <button onClick={() => setPeople((p) => Math.min(20, p + 1))} className="h-10 w-10 rounded-xl border-2 border-stone-900 bg-white text-lg font-extrabold active:scale-90">+</button>
              </div>
            </div>
            {error ? <p className="text-xs font-semibold text-red-500">{error}</p> : null}
            <button
              onClick={handleRsvp}
              disabled={!phone.trim() || state === 'saving'}
              className="w-full rounded-2xl border-2 border-stone-900 bg-gradient-to-r from-orange-500 to-pink-500 py-3.5 text-[15px] font-extrabold text-white shadow-[4px_4px_0_rgba(28,25,23,0.9)] transition duration-150 active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_rgba(28,25,23,0.9)] disabled:opacity-40"
              style={DISPLAY}
            >
              {state === 'saving' ? 'Saving…' : 'Save my seat'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
