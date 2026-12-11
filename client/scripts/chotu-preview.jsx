/**
 * Renders every <Chotu> state into one HTML sheet so a human can LOOK at the face.
 *
 * The snapshot tests prove the drawing does not change by accident; they cannot tell
 * you that `alert` looks angry instead of surprised. This can. See
 * docs/superpowers/specs/2026-10-27-chotu-character-states.md for the two commands.
 *
 * Not part of the app bundle — nothing imports it.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';

import Chotu, { CHOTU_STATES } from '../src/components/chotu/Chotu.jsx';

const big = CHOTU_STATES.map((state, i) => `
  <figure><div class="box">${renderToStaticMarkup(<Chotu state={state} size={120} idPrefix={`s${i}`} />)}</div>
  <figcaption>${state}</figcaption></figure>`).join('');

const pills = CHOTU_STATES.map((state, i) => `
  <div class="pill">${renderToStaticMarkup(<Chotu state={state} size={48} idPrefix={`p${i}`} />)}<span>${state}</span></div>`).join('');

const out = process.argv[2];
if (!out) {
  console.error('usage: node <bundle>.cjs <output.html>');
  process.exit(1);
}

writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>Chotu — six states</title><style>
body{background:#17120C;color:#F4EBDD;font:14px system-ui;margin:0;padding:28px}
.row{display:flex;gap:26px;flex-wrap:wrap}
figure{margin:0;text-align:center}
.box{background:#221A11;border:1px solid rgba(244,235,221,.12);border-radius:18px;padding:14px}
figcaption{font:11px monospace;letter-spacing:.14em;color:#AC9C86;margin-top:8px}
h2{font:11px monospace;letter-spacing:.2em;color:#AC9C86;margin:30px 0 12px}
.pill{display:inline-flex;align-items:center;gap:10px;background:#17120C;border:1px solid #F0722F44;
  border-radius:30px;padding:6px 15px 6px 6px;margin-right:12px}
.pill span{font:12.5px system-ui;font-weight:600}
</style>
<h2>SIX STATES &middot; 120px</h2><div class="row">${big}</div>
<h2>AT PILL SIZE &middot; 48px, as SlingBubble wears it</h2><div>${pills}</div>`);

console.log(`wrote ${out}`);
