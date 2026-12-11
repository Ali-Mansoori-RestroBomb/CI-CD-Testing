import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsx?$/.test(e)) out.push(p);
  }
  return out;
}

/**
 * The site had two headers and two footers — a floating glass pill on the new
 * pages and a fixed light bar on the legacy ones — which is what made it read
 * as two sites stitched together. For a while `components/Nav.jsx` and
 * `Foot.jsx` were shims forwarding to the real ones so the unconverted pages
 * would at least share the chrome; every page is now on components/site, so
 * the shims are gone and this checks they stay gone.
 */
test('every page takes its chrome from components/site', () => {
  const offenders = [];
  for (const f of walk(join(root, 'app'))) {
    const src = readFileSync(f, 'utf8');
    // The shims lived at components/Nav and components/Foot. Anything importing
    // those names again is a second header coming back.
    if (/from ['"](@\/|\.\.\/)+components\/(Nav|Foot)['"]/.test(src)) offenders.push(f.replace(root, ''));
  }
  assert.deepEqual(offenders, [], 'a page imports the removed legacy chrome');
});

test('there is exactly one site header and one site footer', () => {
  for (const name of ['Nav.jsx', 'Footer.jsx']) {
    const path = join(root, 'components', 'site', name);
    assert.ok(readFileSync(path, 'utf8').length > 0, `components/site/${name} is missing`);
  }
});

test('no page renders its own header markup', () => {
  const offenders = [];
  for (const f of walk(join(root, 'app'))) {
    const src = readFileSync(f, 'utf8');
    // A <header> with a sticky/fixed position outside components/site is a
    // second site header by another name.
    if (/<header[^>]*(sticky|fixed)/.test(src)) offenders.push(f.replace(root, ''));
  }
  assert.deepEqual(offenders, [], 'a page is rendering its own fixed header');
});

// The bridge is temporary. When no page carries `rb-legacy`, the block in
// globals.css should go with it — this test is the reminder.
test('the legacy bridge is still needed by someone', () => {
  const css = readFileSync(join(root, 'app', 'globals.css'), 'utf8');
  const usesBridge = walk(join(root, 'app'))
    .concat(walk(join(root, 'components')))
    .some((f) => readFileSync(f, 'utf8').includes('rb-legacy'));
  const definesBridge = css.includes('.rb-legacy');
  assert.equal(
    usesBridge,
    definesBridge,
    usesBridge
      ? 'pages still carry rb-legacy but globals.css no longer defines it'
      : 'nothing carries rb-legacy any more — delete the bridge block from globals.css',
  );
});
