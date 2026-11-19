import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenAgent, isStale, isOutdated } from './kdsScreenHealth.js';

describe('kdsScreenHealth', () => {
  it('reads the shell version and WebView major', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 11; MiTV) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.5993.80 Mobile Safari/537.36 RestroBombKDS/1.1.0';
    assert.deepEqual(parseScreenAgent(ua), { appVersion: '1.1.0', webView: '118' });
  });
  it('a TWA/Chrome screen has no app version', () => {
    assert.deepEqual(parseScreenAgent('Mozilla/5.0 Chrome/120.0 Safari/537.36'), { appVersion: null, webView: '120' });
  });
  it('isStale is strictly older than 3 minutes; never-seen is stale', () => {
    const now = 1_000_000;
    assert.equal(isStale(new Date(now - 180_000), now), false);
    assert.equal(isStale(new Date(now - 180_001), now), true);
    assert.equal(isStale(null, now), true);
  });
  it('isOutdated compares semver and ignores unknowns', () => {
    assert.equal(isOutdated('1.0.0', '1.1.0'), true);
    assert.equal(isOutdated('1.1.0', '1.1.0'), false);
    assert.equal(isOutdated('1.10.0', '1.9.0'), false);
    assert.equal(isOutdated(null, '1.1.0'), false);
    assert.equal(isOutdated('1.0.0', '0.0.0'), false);
  });
});
