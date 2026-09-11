// The validator is what keeps editors to copy and safe lists: structure stays
// developer-owned. Every rule has a passing and a failing case here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateContent, sameValue, lockedKeys } from './validate.js';
import { text, textarea, url, image, group, list, locked, cell } from './fields.js';

const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: group({
      title: text({ max: 20 }),
      sub: textarea({ max: 50, optional: true }),
      cta: url({ optional: true }),
      art: image({ optional: true }),
    }),
    faqs: list({ min: 1, max: 3, item: group({ q: text({ max: 40 }), a: textarea({ max: 100 }) }) }),
    tabs: list({ fixed: true, item: group({ frame: locked(), label: text({ max: 20 }) }) }),
    cards: list({ item: group({ id: locked(), title: text({ max: 30 }) }) }),
  },
};

const LIVE = {
  hero: { title: 'Hello', sub: '', cta: '/pricing', art: '' },
  faqs: [{ q: 'Why?', a: 'Because.' }],
  tabs: [{ frame: 'kds/1', label: 'Tickets' }, { frame: 'kds/2', label: 'Bump' }],
  cards: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
};

const copy = (v) => JSON.parse(JSON.stringify(v));
const edit = (fn) => { const c = copy(LIVE); fn(c); return c; };
const run = (content, level = 'shape') => validateContent({ schema: SCHEMA, content, live: LIVE, route: '/faq', level });
const rules = (content, level) => run(content, level).errors.map((e) => `${e.rule}@${e.path}`);

describe('validateContent', () => {
  test('live content passes at both levels', () => {
    assert.deepEqual(run(copy(LIVE)).errors, []);
    assert.deepEqual(run(copy(LIVE), 'complete').errors, []);
  });

  test('text is trimmed; textarea line endings become \\n', () => {
    const { content } = run(edit((c) => { c.hero.title = '  Hi  '; c.faqs[0].a = 'One\r\nTwo\r'; }));
    assert.equal(content.hero.title, 'Hi');
    assert.equal(content.faqs[0].a, 'One\nTwo');
  });

  test('over max is refused, with the field path', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'x'.repeat(21); })), ['too_long@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.faqs[0].q = 'y'.repeat(41); })), ['too_long@faqs[0].q']);
  });

  test('a single-line field refuses a line break', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'Two\nlines'; })), ['multiline@hero.title']);
  });

  test('a value of the wrong type is refused', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 42; })), ['bad_type@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.faqs = 'nope'; })), ['bad_type@faqs']);
    assert.deepEqual(rules(edit((c) => { c.hero = []; })), ['bad_type@hero']);
  });

  test('content that is not a group of fields is refused outright', () => {
    const out = run(null);
    assert.deepEqual(out.errors.map((e) => `${e.rule}@${e.path}`), ['bad_type@content']);
    assert.equal(out.content, null);
  });

  test('an unknown field is refused', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.extra = 'x'; })), ['unknown_field@hero.extra']);
    assert.deepEqual(rules(edit((c) => { c.surprise = 1; })), ['unknown_field@surprise']);
  });

  test('a draft may be unfinished; complete demands every required field', () => {
    const unfinished = edit((c) => { c.hero.title = ''; c.hero.sub = ''; });
    assert.deepEqual(rules(unfinished, 'shape'), []);
    assert.deepEqual(rules(unfinished, 'complete'), ['required@hero.title']);
  });

  test('list min is a completeness rule; list max is a shape rule', () => {
    assert.deepEqual(rules(edit((c) => { c.faqs = []; }), 'shape'), []);
    assert.deepEqual(rules(edit((c) => { c.faqs = []; }), 'complete'), ['too_few@faqs']);
    const four = edit((c) => { c.faqs = [1, 2, 3, 4].map((n) => ({ q: `Q${n}`, a: `A${n}` })); });
    assert.deepEqual(rules(four, 'shape'), ['too_many@faqs']);
  });

  test('links are a path on this site or https; images are https', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.cta = '/ok'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'https://example.com/x'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'javascript:alert(1)'; })), ['bad_url@hero.cta']);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'http://example.com'; })), ['bad_url@hero.cta']);
    assert.deepEqual(rules(edit((c) => { c.hero.art = '/local.png'; })), ['bad_image@hero.art']);
    assert.deepEqual(rules(edit((c) => { c.hero.art = 'https://cdn.example.com/a.png'; })), []);
  });

  test('a fixed list keeps its length', () => {
    assert.deepEqual(rules(edit((c) => { c.tabs.pop(); })), ['fixed_list@tabs']);
    assert.deepEqual(rules(edit((c) => { c.tabs.push({ frame: 'kds/3', label: 'New' }); })).includes('fixed_list@tabs'), true);
  });

  test('a fixed list\'s wording is editable and its locked values are not', () => {
    assert.deepEqual(rules(edit((c) => { c.tabs[0].label = 'Orders'; })), []);
    assert.deepEqual(rules(edit((c) => { c.tabs[0].frame = 'kds/9'; })), ['locked_changed@tabs[0].frame']);
    // Reordering a fixed list moves locked values out of place.
    assert.deepEqual(rules(edit((c) => { c.tabs.reverse(); })), ['locked_changed@tabs[0].frame', 'locked_changed@tabs[1].frame']);
  });

  test('a locked value the draft leaves out is kept from live', () => {
    const { errors, content } = run(edit((c) => { c.tabs = [{ label: 'X' }, { label: 'Y' }]; }));
    assert.deepEqual(errors, []);
    assert.deepEqual(content.tabs.map((t) => t.frame), ['kds/1', 'kds/2']);
  });

  test('a free list keyed on a locked field can be reordered and trimmed', () => {
    assert.deepEqual(rules(edit((c) => { c.cards.reverse(); })), []);
    assert.deepEqual(rules(edit((c) => { c.cards.pop(); })), []);
    assert.deepEqual(rules(edit((c) => { c.cards[1].title = 'Renamed'; })), []);
  });

  test('a free list keyed on a locked field cannot grow, re-key or duplicate', () => {
    assert.deepEqual(rules(edit((c) => { c.cards.push({ id: 'c', title: 'C' }); })), ['locked_changed@cards[2]']);
    assert.deepEqual(rules(edit((c) => { c.cards.push({ title: 'No id' }); })), ['locked_changed@cards[2]']);
    assert.deepEqual(rules(edit((c) => { c.cards[1] = { id: 'a', title: 'A again' }; })), ['locked_changed@cards[1]']);
  });

  test('a free list without locked fields can grow', () => {
    assert.deepEqual(rules(edit((c) => { c.faqs.push({ q: 'New?', a: 'Yes.' }); })), []);
  });

  test('tokens: allowed ones pass, others are refused, and none work in links', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'From {priceFrom}'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.title = '{outletsLive} live'; })), ['bad_token@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.hero.title = '{nope}'; })), ['bad_token@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = '/pricing?from={priceFrom}'; })), ['bad_token@hero.cta']);
  });

  test('messages are predicate fragments callers prefix with the path', () => {
    const [e] = run(edit((c) => { c.hero.title = 'x'.repeat(21); })).errors;
    assert.equal(e.message, 'is 21 characters; the limit is 20');
  });

  describe('cell fields', () => {
    const S = { key: 'm', version: 1, tokens: [], fields: { cells: list({ item: cell({ max: 12 }) }) } };
    const v = (cells, level = 'shape') => validateContent({ schema: S, content: { cells }, live: { cells: [] }, route: '/pricing', level });

    test('included, not included and a short amount are all valid', () => {
      const r = v([true, false, ' Up to 10 ']);
      assert.deepEqual(r.errors, []);
      assert.deepEqual(r.content.cells, [true, false, 'Up to 10']);
    });

    test('anything else is refused', () => {
      assert.deepEqual(
        v([1, {}, 'x'.repeat(13), 'a\nb', '{priceFrom}']).errors.map((e) => `${e.rule}@${e.path}`),
        ['bad_type@cells[0]', 'bad_type@cells[1]', 'too_long@cells[2]', 'multiline@cells[3]', 'bad_token@cells[4]'],
      );
    });

    test('a blank amount can be saved but not submitted', () => {
      assert.deepEqual(v(['']).errors, []);
      assert.deepEqual(v([''], 'complete').errors.map((e) => `${e.rule}@${e.path}`), ['required@cells[0]']);
    });
  });
});

describe('helpers', () => {
  test('sameValue compares JSON structurally', () => {
    assert.equal(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
    assert.equal(sameValue({ a: 1 }, { a: 1, b: undefined }), false);
    assert.equal(sameValue([1, 2], [2, 1]), false);
    assert.equal(sameValue('kds/1', 'kds/1'), true);
    assert.equal(sameValue(null, undefined), false);
  });

  test('lockedKeys lists a group item\'s direct locked fields', () => {
    assert.deepEqual(lockedKeys(SCHEMA.fields.cards.item), ['id']);
    assert.deepEqual(lockedKeys(SCHEMA.fields.faqs.item), []);
    assert.deepEqual(lockedKeys(text()), []);
  });
});
