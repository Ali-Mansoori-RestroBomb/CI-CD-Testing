import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOutput, canEditPrefsFor } from './voicePrefs.js';

describe('voice prefs', () => {
  it('unknown output falls back to auto', () => {
    assert.equal(normalizeOutput('speaker'), 'speaker');
    assert.equal(normalizeOutput('blaster'), 'auto');
    assert.equal(normalizeOutput(undefined), 'auto');
  });
  it('anyone may set their own; only owner/manager may set someone else', () => {
    assert.equal(canEditPrefsFor({ id: 's1', role: 'kitchen' }, 's1'), true);
    assert.equal(canEditPrefsFor({ id: 's1', role: 'kitchen' }, 's2'), false);
    assert.equal(canEditPrefsFor({ id: 'm1', role: 'manager' }, 's2'), true);
    assert.equal(canEditPrefsFor({ id: 'r1', role: 'owner' }, 's2'), true);
  });
});
