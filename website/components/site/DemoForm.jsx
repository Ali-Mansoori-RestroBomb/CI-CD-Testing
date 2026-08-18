'use client';
import { useState } from 'react';
import { SITE } from '../../data/site';
import { submitLead, isValidIndianPhone, waLink, trackEvent } from '../../lib/lead';
import { IconWhatsApp, IconCheck } from './icons';

export default function DemoForm({ sourcePage, tone = 'light' }) {
  const [form, setForm] = useState({ name: '', phone: '', city: '', segment: 'cafe', currentSoftware: '' });
  const [state, setState] = useState({ loading: false, error: '', done: false });
  // placeholder:text-mid (not text-low) — the input sits on top of the finale
  // GlassPanel's own translucent tint, so a placeholder any fainter than this
  // drops under 4.5:1 once both alpha layers are composited (measured).
  const input = 'w-full rounded-lg border px-4 py-3 outline-none transition-colors focus:border-ember bg-glass border-glassline text-hi placeholder:text-mid';
  const label = 'mb-1.5 block text-sm font-medium text-mid';
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);

  async function onSubmit(e) {
    e.preventDefault();
    if (!form.name.trim()) return setState((s) => ({ ...s, error: 'Please tell us your name.' }));
    if (!isValidIndianPhone(form.phone)) return setState((s) => ({ ...s, error: 'Please enter a valid 10-digit mobile number.' }));
    setState({ loading: true, error: '', done: false });
    try {
      await submitLead({
        name: form.name.trim(),
        phone: form.phone.trim(),
        city: form.city.trim() || undefined,
        segment: form.segment,
        currentSoftware: form.currentSoftware || undefined,
        sourcePage,
      });
      trackEvent('lead_submitted', { sourcePage });
      setState({ loading: false, error: '', done: true });
    } catch (err) {
      setState({ loading: false, error: err.message, done: false });
    }
  }

  if (state.done) {
    return (
      <div className="text-center py-10">
        <span className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-ember/20 text-ember">
          <IconCheck width={32} height={32} />
        </span>
        <h3 className="text-2xl font-bold text-hi">Done &mdash; we&rsquo;ll call you today.</h3>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer"
             onClick={() => trackEvent('whatsapp_click', { sourcePage })}
             className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-6 py-3 font-semibold text-hi">
            <IconWhatsApp /> Can&rsquo;t wait? WhatsApp us now
          </a>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {state.error && <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-500">{state.error}</div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="demo-name" className={label}>Your name</label><input id="demo-name" className={input} value={form.name} onChange={set('name')} placeholder="Ramesh Shah" /></div>
        <div><label htmlFor="demo-phone" className={label}>Mobile number</label><input id="demo-phone" className={input} type="tel" value={form.phone} onChange={set('phone')} placeholder="98765 43210" /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="demo-city" className={label}>City</label><input id="demo-city" className={input} value={form.city} onChange={set('city')} placeholder="Mumbai" /></div>
        <div>
          <label htmlFor="demo-current-software" className={label}>Currently using</label>
          <select id="demo-current-software" className={input} value={form.currentSoftware} onChange={set('currentSoftware')}>
            <option value="">Select (optional)</option>
            {SITE.demoForm.softwareOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className={label}>I run a</label>
        <div className="flex flex-wrap gap-2">
          {SITE.demoForm.outletTypes.map((o) => (
            <button type="button" key={o.value} onClick={() => setForm((p) => ({ ...p, segment: o.value }))}
              className={`rounded-full border px-4 py-2 text-sm transition-colors ${
                // text-ember on this composited chip fill is 3.3:1 — fails 4.5:1.
                // text-mesh-ember (same brand family, brighter) measures 5.35:1.
                form.segment === o.value ? 'border-ember bg-ember/15 font-semibold text-mesh-ember' : 'border-glassline text-mid'
              }`}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <button type="submit" disabled={state.loading}
        className="w-full rounded-lg bg-ember-deep py-4 text-lg font-semibold text-hi transition-colors hover:bg-ember-deep/90 disabled:opacity-60">
        {state.loading ? 'Booking…' : 'Book my demo'}
      </button>
      <p className="text-center text-xs text-low">15 minutes. No obligation. We call the same day.</p>
    </form>
  );
}
