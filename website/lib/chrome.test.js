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
 * as two sites stitched together. These hold it at one of each.
 */
test('the legacy nav and footer forward to the site chrome', () => {
  for (const [file, forwardsTo] of [['Nav.jsx', 'site/Nav'], ['Foot.jsx', 'site/Footer']]) {
    const src = readFileSync(join(root, 'components', file), 'utf8');
    assert.match(src, new RegExp(forwardsTo), `components/${file} no longer forwards to the site chrome`);
    assert.ok(src.length < 1200, `components/${file} has grown a second header back`);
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
