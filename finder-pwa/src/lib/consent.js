// DPDP consent — versioned, localStorage-backed. Four purpose-specific
// categories: `ai` (send search text to AI providers — required for AI search),
// `location`, `analytics`, `improve_ai` (anonymized data for improving/training
// our own AI models — optional, forward-looking). Bumping CONSENT_VERSION
// re-prompts every user (v1→v2: purpose set changed, existing users must re-consent).
const KEY = 'finder_consent';
export const CONSENT_VERSION = 2;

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

export function setConsent({ ai = false, location = false, analytics = false, improve_ai = false, age_ok = false } = {}) {
  const c = {
    version: CONSENT_VERSION,
    ai: !!ai,
    location: !!location,
    analytics: !!analytics,
    improve_ai: !!improve_ai,
    age_ok: !!age_ok,
    ts: Date.now(),
  };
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

// Convenience helpers — used to gate LLM-backed and training-gated features.
// Returns true only when the user has explicitly granted the relevant consent.
export const aiConsentGranted      = () => hasConsent('ai')
export const improveAiGranted      = () => hasConsent('improve_ai')
