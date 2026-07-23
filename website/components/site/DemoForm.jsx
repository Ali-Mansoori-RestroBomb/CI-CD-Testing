'use client';
import { useState } from 'react';
import { SITE } from '../../data/site';
import { submitLead, isValidIndianPhone, waLink, trackEvent } from '../../lib/lead';
import { IconWhatsApp, IconCheck } from './icons';

export default function DemoForm({ sourcePage, tone = 'light' }) {
  const [form, setForm] = useState({ name: '', phone: '', city: '', segment: 'cafe', currentSoftware: '' });
  const [state, setState] = useState({ loading: false, error: '', done: false });
  const dark = tone === 'dark';
  const input = `w-full rounded-lg border px-4 py-3 outline-none transition-colors focus:border-accent ${
    dark ? 'bg-white/5 border-white/15 text-paper placeholder-white/40' : 'bg-paper-raised border-line text-ink placeholder-ink-faint'
  }`;
  const label = `mb-1.5 block text-sm font-medium ${dark ? 'text-paper/80' : 'text-ink-soft'}`;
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
        <span className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full ${dark ? 'bg-accent/20 text-accent' : 'bg-accent/15 text-accent-strong'}`}>
          <IconCheck width={32} height={32} />
        </span>
        <h3 className={`text-2xl font-bold ${dark ? 'text-paper' : 'text-ink'}`}>Done &mdash; we&rsquo;ll call you today.</h3>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer"
             onClick={() => trackEvent('whatsapp_click', { sourcePage })}
             className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-6 py-3 font-semibold text-ink">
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
        <div><label className={label}>Your name</label><input className={input} value={form.name} onChange={set('name')} placeholder="Ramesh Shah" /></div>
        <div><label className={label}>Mobile number</label><input className={input} type="tel" value={form.phone} onChange={set('phone')} placeholder="98765 43210" /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className={label}>City</label><input className={input} value={form.city} onChange={set('city')} placeholder="Mumbai" /></div>
        <div>
          <label className={label}>Currently using</label>
          <select className={input} value={form.currentSoftware} onChange={set('currentSoftware')}>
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
                form.segment === o.value ? 'border-accent bg-accent/15 font-semibold ' + (dark ? 'text-accent' : 'text-accent-strong')
                : dark ? 'border-white/15 text-paper/80' : 'border-line text-ink-soft'
              }`}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <button type="submit" disabled={state.loading}
        className="w-full rounded-lg bg-accent py-4 text-lg font-semibold text-ink transition-colors hover:bg-accent-strong hover:text-paper disabled:opacity-60">
        {state.loading ? 'Booking…' : 'Book my demo'}
      </button>
      <p className={`text-center text-xs ${dark ? 'text-paper/50' : 'text-ink-faint'}`}>15 minutes. No obligation. We call the same day.</p>
    </form>
  );
}
