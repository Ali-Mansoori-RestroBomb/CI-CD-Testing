// The harness is what proves a refactor or a cutover changed nothing a
// visitor sees, so its own comparisons are tested here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { routeFiles, normalizeMarkup, compareDirs } from '../scripts/cutover-diff.mjs';

function capture(files, buildId) {
  const dir = mkdtempSync(join(tmpdir(), 'capture-'));
  writeFileSync(join(dir, 'BUILD_ID'), buildId);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

describe('routeFiles', () => {
  test('maps a route to its exported HTML and RSC payload', () => {
    assert.deepEqual(routeFiles('/'), ['index.html', 'index.txt']);
    assert.deepEqual(routeFiles('/faq'), ['faq.html', 'faq.txt']);
    assert.deepEqual(routeFiles('/features/inventory'), ['features/inventory.html', 'features/inventory.txt']);
  });
});

describe('normalizeMarkup', () => {
  test('drops scripts, script preloads and text separators, and keeps JSON-LD', () => {
    const html = '<p>A<!-- --> B</p><script src="/_next/static/chunks/a1.js"></script>'
      + '<script>self.__next_f.push([1,"x"])</script><link rel="preload" as="script" href="/c.js"/>'
      + '<script type="application/ld+json">{"@type":"FAQPage"}</script>';
    assert.equal(normalizeMarkup(html), '<p>A B</p><script type="application/ld+json">{"@type":"FAQPage"}</script>');
  });
});

describe('compareDirs', () => {
  test('two builds of the same page differ only by build id — no differences', () => {
    const a = capture({ 'faq.html': '<a href="/_next/static/aaa/x">Q</a>', 'faq.txt': 'b:aaa' }, 'aaa');
    const b = capture({ 'faq.html': '<a href="/_next/static/bbb/x">Q</a>', 'faq.txt': 'b:bbb' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'] }), []);
  });

  test('a changed word is reported with the file', () => {
    const a = capture({ 'faq.html': '<p>Questions</p>', 'faq.txt': '' }, 'aaa');
    const b = capture({ 'faq.html': '<p>Answers</p>', 'faq.txt': '' }, 'bbb');
    const diffs = compareDirs({ a, b, routes: ['/faq'] });
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].file, 'faq.html');
    assert.match(diffs[0].reason, /Questions|Answers/);
  });

  test('a file on one side only is a difference', () => {
    const a = capture({ 'faq.html': '<p>Q</p>' }, 'aaa');
    const b = capture({ 'faq.html': '<p>Q</p>', 'faq.txt': 'x' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'] }).map((d) => d.file), ['faq.txt']);
  });

  test('markup mode ignores script churn but not visible text, and skips the RSC payload', () => {
    const a = capture({ 'faq.html': '<p>A<!-- --> B</p><script src="/1.js"></script>', 'faq.txt': 'one' }, 'aaa');
    const b = capture({ 'faq.html': '<p>A B</p><script src="/2.js"></script>', 'faq.txt': 'two' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'], markup: true }), []);
    const c = capture({ 'faq.html': '<p>A C</p>' }, 'ccc');
    assert.equal(compareDirs({ a, b: c, routes: ['/faq'], markup: true }).length, 1);
  });

  test('a build id containing hyphens is neutralised in both the raw form and the escaped form Next writes into the doctype comment', () => {
    const a = capture({
      'faq.html': '<!--a_b_c--><a href="/_next/static/a-b-c/x">Q</a>',
      'faq.txt': 'id:a-b-c',
    }, 'a-b-c');
    const b = capture({
      'faq.html': '<!--x_y_z--><a href="/_next/static/x-y-z/x">Q</a>',
      'faq.txt': 'id:x-y-z',
    }, 'x-y-z');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'] }), []);
  });

  test('a real text change is still reported when the build ids contain hyphens', () => {
    const a = capture({ 'faq.html': '<!--a_b_c--><p>Questions</p>', 'faq.txt': '' }, 'a-b-c');
    const b = capture({ 'faq.html': '<!--x_y_z--><p>Answers</p>', 'faq.txt': '' }, 'x-y-z');
    const diffs = compareDirs({ a, b, routes: ['/faq'] });
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].file, 'faq.html');
  });
});
