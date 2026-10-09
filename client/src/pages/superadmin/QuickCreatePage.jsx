import { useRef, useState } from 'react';
import { quickCreate, getQuickStatus } from '../../api/quickOnboarding.js';
import CredentialsCard from './quickCreate/CredentialsCard.jsx';

const SEGMENTS = [
  ['', '— Not set —'], ['cafe', 'Cafe'], ['qsr', 'QSR'], ['cloud_kitchen', 'Cloud Kitchen'],
  ['restro', 'Restaurant'], ['restro_hotel', 'Restro + Hotel'], ['bar_restro', 'Bar + Restro'],
  ['bar_restro_hotel', 'Bar + Restro + Hotel'], ['other', 'Other'],
];

export default function QuickCreatePage() {
  const [form, setForm] = useState({ restaurantName: '', ownerPhone: '', tableCount: 4, ownerName: '', ownerEmail: '', segment: '', city: '' });
  const [showMore, setShowMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const emailRef = useRef(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    const body = { restaurantName: form.restaurantName.trim(), ownerPhone: form.ownerPhone.trim(), tableCount: Number(form.tableCount) };
    for (const k of ['ownerName', 'ownerEmail', 'segment', 'city']) if (form[k].trim()) body[k] = form[k].trim();
    try {
      setResult(await quickCreate(body));
    } catch (err) {
      const data = err.response?.data || {};
      setError(data.error || 'Could not create the store. Try again.');
      if (data.code === 'OWNER_PHONE_TAKEN') {
        setShowMore(true);
        setTimeout(() => emailRef.current?.focus(), 0);
      }
    } finally {
      setLoading(false);
    }
  };

  if (result) return <div className="p-4"><CredentialsCard result={result} pollStatus={getQuickStatus} ownerPhone={form.ownerPhone.replace(/\D/g, '').slice(-10)} /></div>;

  const field = 'mt-1 w-full rounded border border-gray-300 px-3 py-2';
  return (
    <form onSubmit={submit} className="mx-auto max-w-md p-4">
      <h1 className="text-xl font-semibold text-gray-900">New store in 2 minutes</h1>
      <label className="mt-4 block text-sm">Restaurant name
        <input className={field} value={form.restaurantName} onChange={set('restaurantName')} required minLength={2} maxLength={80} />
      </label>
      <label className="mt-3 block text-sm">Tables
        <input className={field} type="number" inputMode="numeric" min={form.segment === 'cloud_kitchen' ? 0 : 1} max={100} value={form.tableCount} onChange={set('tableCount')} required />
      </label>
      <label className="mt-3 block text-sm">Owner phone
        <input className={field} type="tel" inputMode="tel" value={form.ownerPhone} onChange={set('ownerPhone')} required placeholder="98765 43210" />
      </label>
      <button type="button" className="mt-3 text-sm text-indigo-600" onClick={() => setShowMore((v) => !v)}>
        {showMore ? '▾' : '▸'} More (optional)
      </button>
      {showMore && (
        <div className="mt-2 space-y-3">
          <label className="block text-sm">Owner name<input className={field} value={form.ownerName} onChange={set('ownerName')} /></label>
          <label className="block text-sm">Owner email<input ref={emailRef} className={field} type="email" value={form.ownerEmail} onChange={set('ownerEmail')} /></label>
          <label className="block text-sm">Segment
            <select className={field} value={form.segment} onChange={set('segment')}>
              {SEGMENTS.map(([v, l]) => <option key={v || 'none'} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="block text-sm">City<input className={field} value={form.city} onChange={set('city')} /></label>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" disabled={loading} className="mt-5 w-full rounded bg-indigo-600 py-2.5 font-medium text-white disabled:opacity-60">
        {loading ? 'Creating…' : 'Create store'}
      </button>
    </form>
  );
}
