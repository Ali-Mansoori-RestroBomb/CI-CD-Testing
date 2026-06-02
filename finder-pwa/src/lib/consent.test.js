import { describe, it, expect, beforeEach } from 'vitest';
import { getConsent, setConsent, hasConsent, clearConsent, CONSENT_VERSION } from './consent.js';

beforeEach(() => { localStorage.clear(); });

describe('consent', () => {
  it('defaults to no consent', () => {
    expect(getConsent()).toBe(null);
    expect(hasConsent('analytics')).toBe(false);
    expect(hasConsent('ai')).toBe(false);
    expect(hasConsent('location')).toBe(false);
  });

  it('persists and reads back consent', () => {
    setConsent({ ai: true, location: false, analytics: true });
    expect(hasConsent('ai')).toBe(true);
    expect(hasConsent('location')).toBe(false);
    expect(hasConsent('analytics')).toBe(true);
    const c = getConsent();
    expect(c.version).toBe(CONSENT_VERSION);
    expect(typeof c.ts).toBe('number');
  });

  it('invalidates consent from an older version', () => {
    localStorage.setItem('finder_consent', JSON.stringify({ version: CONSENT_VERSION - 1, ai: true, ts: 1 }));
    expect(getConsent()).toBe(null);       // stale version → treated as no consent
    expect(hasConsent('ai')).toBe(false);
  });

  it('clearConsent removes it', () => {
    setConsent({ ai: true });
    clearConsent();
    expect(getConsent()).toBe(null);
  });

  it('tolerates corrupt JSON', () => {
    localStorage.setItem('finder_consent', '{not json');
    expect(getConsent()).toBe(null);
  });
});
