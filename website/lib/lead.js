/** Lead + CTA plumbing shared by DemoForm, WhatsApp buttons, and CTA tracking. */

export function isValidIndianPhone(raw) {
  if (!raw) return false;
  const digits = String(raw).replace(/[^\d]/g, '').replace(/^91/, '');
  return /^[6-9]\d{9}$/.test(digits);
}

export function waLink(number, text) {
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function apiBase() {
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

/** POST a lead. payload: { name, phone, city, segment, currentSoftware, sourcePage } */
export async function submitLead(payload) {
  const res = await fetch(`${apiBase()}/public/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, source: 'website_v3' }),
  });
  if (!res.ok) {
    let msg = 'Something went wrong. Please try again.';
    try { msg = (await res.json()).error || msg; } catch { /* keep default */ }
    throw new Error(msg);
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
