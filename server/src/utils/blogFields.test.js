import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { blogSlug, readTimeFor } from './blogFields.js';

describe('blogSlug', () => {
  test('lowercases and hyphenates', () => {
    assert.equal(blogSlug('How To Reduce Wrong Orders'), 'how-to-reduce-wrong-orders');
  });

  test('drops punctuation rather than encoding it', () => {
    assert.equal(blogSlug('QR Ordering: A Guide (2026)'), 'qr-ordering-a-guide-2026');
  });

  test('collapses runs of separators and trims the ends', () => {
    assert.equal(blogSlug('  KDS  vs.  paper KOT — really?  '), 'kds-vs-paper-kot-really');
  });

  test('strips the curly punctuation a writer actually types', () => {
    assert.equal(blogSlug('The kitchen’s “pass”'), 'the-kitchens-pass');
  });

  test('an empty or symbol-only title yields an empty slug, not a hyphen', () => {
    // The caller decides what to do about it; it must not silently produce "-".
    assert.equal(blogSlug('   '), '');
    assert.equal(blogSlug('!!!'), '');
  });
});

describe('readTimeFor', () => {
  test('rounds up to whole minutes at 200 words per minute', () => {
    assert.equal(readTimeFor(new Array(200).fill('word').join(' ')), '1 min read');
    assert.equal(readTimeFor(new Array(201).fill('word').join(' ')), '2 min read');
    assert.equal(readTimeFor(new Array(1800).fill('word').join(' ')), '9 min read');
  });

  test('never reports zero minutes', () => {
    assert.equal(readTimeFor(''), '1 min read');
    assert.equal(readTimeFor('hi'), '1 min read');
  });

  test('markdown syntax is not counted as words', () => {
    const prose = new Array(200).fill('word').join(' ');
    assert.equal(readTimeFor(`# Heading\n\n${prose}\n\n- item\n- item`), readTimeFor(`Heading ${prose} item item`));
  });
});
