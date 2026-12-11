import { describe, it, expect } from 'vitest';
import { hostSlug } from '../hostSlug.js';

describe('hostSlug', () => {
  it('reads the restaurant from its subdomain', () => {
    expect(hostSlug('bennepodi.restrobomb.com')).toBe('bennepodi');
    expect(hostSlug('BennePodi-Ahmedabad.restrobomb.com')).toBe('bennepodi-ahmedabad');
  });
  it('ignores our own hosts, the bare domain, deeper names and other domains', () => {
    for (const h of ['order.restrobomb.com', 'www.restrobomb.com', 'cms.restrobomb.com', 'restrobomb.com', 'a.b.restrobomb.com', 'localhost', '192.168.1.5', 'bennepodi.example.com']) {
      expect(hostSlug(h)).toBeNull();
    }
  });
});
