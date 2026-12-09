// getPage is the one door page components get their copy through, whichever
// side of its cutover a page is on.

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getPage, resolveContentTokens, _resetSnapshotForTests } from './content.js';

const VALUES = { priceFrom: '₹6,500', outletsLive: 31 };
const ROUTES = [
  { route: '/faq', schemaKey: 'faq', contentSource: 'cms' },
  { route: '/glossary', schemaKey: 'glossary', contentSource: 'code' },
  { route: '/terms', schemaKey: 'legal', contentSource: 'cms' },
];
const path = join(mkdtempSync(join(tmpdir(), 'page-content-')), 'pages.json');

function snapshot(pages) {
  writeFileSync(path, JSON.stringify({ routes: ROUTES, pages }));
  process.env.CMS_SNAPSHOT_PATH = path;
  _resetSnapshotForTests();
}

after(() => {
  delete process.env.CMS_SNAPSHOT_PATH;
  _resetSnapshotForTests();
});

describe('getPage', () => {
  test('a page on the CMS gets its content from the snapshot, tokens filled in', () => {
    snapshot([{ route: '/faq', content: { hero: { title: 'From {priceFrom}' } } }]);
    assert.deepEqual(getPage('/faq', { values: VALUES }), { hero: { title: 'From ₹6,500' } });
  });

  test('a page on code gets its code export, tokens filled in, and the export is left alone', () => {
    snapshot([]);
    const codeContent = { '/glossary': { terms: [{ term: 'KDS', line: '{outletsLive} outlets use one' }] } };
    assert.deepEqual(getPage('/glossary', { values: VALUES, codeContent }), { terms: [{ term: 'KDS', line: '31 outlets use one' }] });
    assert.equal(codeContent['/glossary'].terms[0].line, '{outletsLive} outlets use one');
  });

  test('a page on the CMS with no content in the snapshot fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/terms', { values: VALUES }), /\/terms .*snapshot/);
  });

  test('a page on code with no code export fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/glossary', { values: VALUES, codeContent: {} }), /codeContent\.js/);
  });

  test('a route the registry does not know fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/nope', { values: VALUES }), /registry/);
  });
});

describe('resolveContentTokens', () => {
  test('fills every string at any depth and leaves other values alone', () => {
    const input = { a: '{priceFrom}', n: 3, yes: true, none: null, list: ['{outletsLive}', { deep: 'x {priceFrom}' }] };
    assert.deepEqual(resolveContentTokens(input, VALUES), { a: '₹6,500', n: 3, yes: true, none: null, list: ['31', { deep: 'x ₹6,500' }] });
  });

  test('an unknown token fails loudly', () => {
    assert.throws(() => resolveContentTokens({ a: '{nope}' }, VALUES), /\{nope\}/);
  });
});
