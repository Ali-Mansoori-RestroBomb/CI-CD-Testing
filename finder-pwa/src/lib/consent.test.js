import { describe, it, expect, beforeEach } from 'vitest';
import {
  getConsent, setConsent, hasConsent, clearConsent, CONSENT_VERSION,
  aiConsentGranted, improveAiGranted,
} from './consent.js';

beforeEach(() => { localStorage.clear(); });

describe('consent', () => {
  it('defaults to no consent', () => {
    expect(getConsent()).toBe(null);
    expect(hasConsent('analytics')).toBe(false);
    expect(hasConsent('ai')).toBe(false);
    expect(hasConsent('location')).toBe(false);
    expect(hasConsent('improve_ai')).toBe(false);
  });

  it('persists and reads back consent (all four categories)', () => {
    setConsent({ ai: true, location: false, analytics: true, improve_ai: true });
    expect(hasConsent('ai')).toBe(true);
    expect(hasConsent('location')).toBe(false);
    expect(hasConsent('analytics')).toBe(true);
    expect(hasConsent('improve_ai')).toBe(true);
    const c = getConsent();
    expect(c.version).toBe(CONSENT_VERSION);
    expect(typeof c.ts).toBe('number');
  });

  it('improve_ai defaults to false when omitted from setConsent', () => {
    setConsent({ ai: true, location: false, analytics: false });
    expect(hasConsent('improve_ai')).toBe(false);
  });

  it('CONSENT_VERSION is 2 (purpose set changed in v2)', () => {
    expect(CONSENT_VERSION).toBe(2);
  });

  it('invalidates consent from an older version (v1 → re-consent required)', () => {
    // Simulates a v1 user whose stored consent no longer matches CONSENT_VERSION=2
    localStorage.setItem('finder_consent', JSON.stringify({ version: 1, ai: true, ts: 1 }));
    expect(getConsent()).toBe(null);       // stale version → treated as no consent
    expect(hasConsent('ai')).toBe(false);
  });

  it('invalidates consent from a future version', () => {
    localStorage.setItem('finder_consent', JSON.stringify({ version: CONSENT_VERSION + 1, ai: true, ts: 1 }));
    expect(getConsent()).toBe(null);
  });

  it('clearConsent removes it', () => {
    setConsent({ ai: true, improve_ai: true });
    clearConsent();
    expect(getConsent()).toBe(null);
  });

  it('tolerates corrupt JSON', () => {
    localStorage.setItem('finder_consent', '{not json');
    expect(getConsent()).toBe(null);
  });

  it('aiConsentGranted returns true only when ai is granted', () => {
    setConsent({ ai: true, improve_ai: false });
    expect(aiConsentGranted()).toBe(true);
    setConsent({ ai: false, improve_ai: true });
    expect(aiConsentGranted()).toBe(false);
  });

  it('improveAiGranted returns true only when improve_ai is granted', () => {
    setConsent({ ai: true, improve_ai: true });
    expect(improveAiGranted()).toBe(true);
    setConsent({ ai: true, improve_ai: false });
    expect(improveAiGranted()).toBe(false);
  });

  it('setConsent persists age_ok flag', () => {
    setConsent({ ai: true, location: true, analytics: true, improve_ai: true, age_ok: true });
    expect(getConsent()?.age_ok).toBe(true);
  });

  it('age_ok defaults to false when omitted from setConsent', () => {
    setConsent({ ai: true, location: true, analytics: true, improve_ai: true });
    expect(getConsent()?.age_ok).toBe(false);
  });
});
