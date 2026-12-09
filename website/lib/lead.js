/** Lead + CTA plumbing shared by DemoForm, WhatsApp buttons, and CTA tracking. */

/**
 * Values the server's Lead schema accepts for `source`.
 *
 * Mirrored by hand from `server/src/models/Lead.js`. Mongoose validates this as
 * an enum, so an unlisted value throws, the POST 500s, and the lead is gone —
 * which is exactly what shipped: the site sent `website_v3`, which is not on
 * this list, so every single submission failed. lib/lead.test.js pins it.
 */
export const LEAD_SOURCES = [
  'website',
  'website_v2',
  'manual',
  'referral',
  'event',
  'social',
  'upgrade_request',
  'other',
];

/** What this site tags its leads with. Must be one of LEAD_SOURCES. */
export const LEAD_SOURCE = 'website';

export function isValidIndianPhone(raw) {
  if (!raw) return false;
  const digits = String(raw).replace(/[^\d]/g, '').replace(/^91/, '');
  return /^[6-9]\d{9}$/.test(digits);
}

export function waLink(number, text) {
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

export function apiBase() {
  if (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'restrobomb.com' || host === 'www.restrobomb.com') {
      return 'https://app.restrobomb.com/api/v1';
    }
  }
  return 'http://localhost:5000/api/v1';
}

/**
 * POST a lead. payload: { name, phone, city, segment, currentSoftware, sourcePage }
 *
 * `segment`, `currentSoftware` and `sourcePage` are sent but currently dropped:
 * `public.controller.js#submitLead` destructures a fixed set of fields and none
 * of those three are in it (`segment` is even on the model, just never read).
 * They are sent anyway so they start working the day the server reads them —
 * see docs/superpowers/specs for the one-controller change that needs.
 */
export async function submitLead(payload) {
  let res;
  try {
    res = await fetch(`${apiBase()}/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, source: LEAD_SOURCE }),
    });
  } catch (err) {
    // Offline, DNS, or a CORS rejection — the browser gives us "Failed to
    // fetch" and nothing else, which is not a sentence to show an owner.
    console.error('lead submit: network or CORS failure', err);
    throw new Error('We could not reach our servers. Check your connection and try again.');
  }
  if (!res.ok) {
    // Never the server's own words. The failure that shipped returned
    // "Lead validation failed: source: `website_v3` is not a valid enum value
    // for path `source`" — meaningless to a restaurant owner, and a free look
    // at our schema for anyone else.
    let detail = '';
    try { detail = (await res.json()).error || ''; } catch { /* body may be empty */ }
    console.error(`lead submit failed (${res.status})`, detail);
    throw new Error('Something went wrong saving that. Please try again.');
  }
}

/** Fire a Plausible custom event if the script is loaded. Never throws. */
export function trackEvent(name, props) {
  try {
    if (typeof window !== 'undefined' && typeof window.plausible === 'function') {
      window.plausible(name, props ? { props } : undefined);
    }
  } catch { /* analytics must never break the page */ }
}
