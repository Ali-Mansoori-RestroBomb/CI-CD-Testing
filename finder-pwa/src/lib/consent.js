// DPDP consent — versioned, localStorage-backed. Three purpose-specific
// categories: `ai` (send search text to AI providers — required for AI search),
// `location`, `analytics`. Bumping CONSENT_VERSION re-prompts every user.
const KEY = 'finder_consent';
export const CONSENT_VERSION = 1;

export function getConsent() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || c.version !== CONSENT_VERSION) return null;   // stale/invalid → no consent
    return c;
  } catch {
    return null;
  }
}

export function setConsent({ ai = false, location = false, analytics = false } = {}) {
  const c = { version: CONSENT_VERSION, ai: !!ai, location: !!location, analytics: !!analytics, ts: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {}
  return c;
}

export function hasConsent(key) {
  const c = getConsent();
  return !!(c && c[key]);
}

export function clearConsent() {
  try { localStorage.removeItem(KEY); } catch {}
}

// Convenience helper — used to gate LLM-backed features (concierge, recommend).
// Returns true only when the user has explicitly granted ai consent.
export const aiConsentGranted = () => hasConsent('ai')
