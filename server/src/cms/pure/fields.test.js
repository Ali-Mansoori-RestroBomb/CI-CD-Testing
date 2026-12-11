// A schema is developer-owned code, so a malformed one must stop the server
// at import rather than surface later as a form nobody can save.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { text, textarea, url, image, group, list, locked, cell, FIELD_TYPES } from './fields.js';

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

  test('FIELD_TYPES names all eight', () => {
    assert.deepEqual([...FIELD_TYPES].sort(), ['cell', 'group', 'image', 'list', 'locked', 'text', 'textarea', 'url']);
  });

  test('cell defaults to a 30-character amount and refuses a bad max', () => {
    assert.deepEqual(cell(), { type: 'cell', max: 30 });
    assert.deepEqual(cell({ max: 12 }), { type: 'cell', max: 12 });
    assert.throws(() => cell({ max: 0 }), /max/);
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

  test('a fixed list cannot sit inside a free list, at any depth', () => {
    // A fixed list keeps live's length, so it needs a live counterpart: an
    // editor-added row of a free list has none, and nothing could hold it to
    // a length (nor could the form grow it from empty).
    const steps = () => list({ fixed: true, item: group({ label: text() }) });
    for (const build of [
      () => list({ item: steps() }),
      () => list({ item: group({ title: text(), steps: steps() }) }),
      () => list({ item: group({ meta: group({ steps: steps() }) }) }),
      () => list({ item: list({ item: group({ steps: steps() }) }) }),
      () => list({ item: group({ id: locked(), steps: steps() }) }),
    ]) {
      assert.throws(build, /a fixed list cannot sit inside a free list/i);
    }
  });

  test('a fixed list may sit inside a fixed list, and a free list inside either', () => {
    assert.doesNotThrow(() => list({ fixed: true, item: group({ steps: list({ fixed: true, item: text() }) }) }));
    assert.doesNotThrow(() => list({ fixed: true, item: group({ tags: list({ item: text() }) }) }));
    assert.doesNotThrow(() => list({ item: group({ tags: list({ item: text() }) }) }));
  });

  test('a fixed list may hold locked fields at any depth — its items match live by position', () => {
    assert.doesNotThrow(() => list({ fixed: true, item: group({ title: text(), meta: group({ art: locked() }) }) }));
  });
});
