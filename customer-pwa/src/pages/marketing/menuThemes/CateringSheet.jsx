import { useState } from 'react';
import { api } from '../../../api.js';

/** "Bulk order / party?" bottom sheet — shared by all menu themes. */
export default function CateringSheet({ restaurantId, open, onClose }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [people, setPeople] = useState('');
  const [note, setNote] = useState('');
  const [state, setState] = useState('form'); // form | saving | done
  const [error, setError] = useState('');

  async function submit() {
    setState('saving');
    setError('');
    try {
      await api.post(`/public/restaurants/${restaurantId}/marketing/catering-lead`, {
        name: name.trim(),
        phone: phone.trim(),
        people: people ? Number(people) : undefined,
        note: note.trim() || undefined,
      });
      setState('done');
    } catch (err) {
      setState('form');
      setError(err?.response?.data?.error || 'Could not send, try again.');
    }
  }

  if (!open) return null;
  const input = 'w-full rounded-xl border-2 border-stone-300 bg-white px-4 py-3 text-[15px] text-stone-900 placeholder-stone-400 outline-none focus:border-stone-900';

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-stone-200" />
        {state === 'done' ? (
          <div className="py-6 text-center">
            <p className="text-lg font-extrabold text-stone-900">Got it!</p>
            <p className="mt-1 text-sm text-stone-500">The owner will call you shortly to plan it.</p>
            <button onClick={onClose} className="mt-4 rounded-xl bg-stone-900 px-6 py-2.5 text-sm font-bold text-white">Close</button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-lg font-extrabold text-stone-900">Party or bulk order?</p>
            <p className="-mt-2 text-xs text-stone-500">Office lunches, birthdays, functions — tell us and we'll call you.</p>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className={input} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" inputMode="tel" className={input} />
            <input value={people} onChange={(e) => setPeople(e.target.value.replace(/\D/g, ''))} placeholder="Roughly how many people?" inputMode="numeric" className={input} />
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="What's the occasion? Any date in mind?" className={input} />
            {error ? <p className="text-xs font-semibold text-red-500">{error}</p> : null}
            <button
              onClick={submit}
              disabled={!phone.trim() || state === 'saving'}
              className="w-full rounded-xl bg-stone-900 py-3 text-sm font-extrabold text-white disabled:opacity-40"
            >
              {state === 'saving' ? 'Sending…' : 'Request a callback'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
