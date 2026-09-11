// A schema is developer-owned code, so a malformed one must stop the server
// at import rather than surface later as a form nobody can save.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { text, textarea, url, image, group, list, locked, FIELD_TYPES } from './fields.js';

describe('field descriptors', () => {
  test('each helper returns plain data with its defaults', () => {
    assert.deepEqual(text(), { type: 'text', max: 200, optional: false });
    assert.deepEqual(textarea({ max: 300, optional: true }), { type: 'textarea', max: 300, optional: true });
    assert.deepEqual(url(), { type: 'url', optional: false });
    assert.deepEqual(image({ optional: true }), { type: 'image', optional: true });
    assert.deepEqual(locked(), { type: 'locked' });
    assert.deepEqual(list({ item: text() }), { type: 'list', item: { type: 'text', max: 200, optional: false }, min: 0, max: null, fixed: false });
  });

  test('a whole schema survives a JSON round trip — it holds no functions', () => {
    const fields = group({
      hero: group({ title: text({ max: 80 }), sub: textarea({ max: 300 }) }),
      faqs: list({ min: 1, item: group({ q: text(), a: textarea() }) }),
      tabs: list({ fixed: true, item: group({ frame: locked(), label: text({ max: 30 }) }) }),
    });
    assert.deepEqual(JSON.parse(JSON.stringify(fields)), fields);
  });

  test('FIELD_TYPES names all seven', () => {
    assert.deepEqual([...FIELD_TYPES].sort(), ['group', 'image', 'list', 'locked', 'text', 'textarea', 'url']);
  });

  test('malformed calls throw', () => {
    assert.throws(() => text({ max: 0 }), /max/);
    assert.throws(() => textarea({ max: 1.5 }), /max/);
    assert.throws(() => group({}), /at least one field/);
    assert.throws(() => group({ title: 'text' }), /"title"/);
    assert.throws(() => list({}), /item/);
    assert.throws(() => list({ item: text(), min: -1 }), /min/);
    assert.throws(() => list({ item: text(), min: 3, max: 2 }), /max/);
  });

  test('a free list may key its items on a locked field directly on the item', () => {
    assert.doesNotThrow(() => list({ item: group({ id: locked(), title: text() }) }));
    assert.doesNotThrow(() => list({ item: locked() }));
  });

  test('a free list refuses a locked field anywhere deeper than the item', () => {
    assert.throws(
      () => list({ item: group({ title: text(), meta: group({ art: locked() }) }) }),
      /directly on the item/,
    );
    assert.throws(
      () => list({ item: group({ steps: list({ fixed: true, item: group({ frame: locked(), label: text() }) }) }) }),
      /directly on the item/,
    );
  });

  test('a fixed list may hold locked fields at any depth — its items match live by position', () => {
    assert.doesNotThrow(() => list({ fixed: true, item: group({ title: text(), meta: group({ art: locked() }) }) }));
  });
});
