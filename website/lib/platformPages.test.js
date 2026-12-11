import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PLATFORM } from '../data/platformPages.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

const pages = Object.entries(PLATFORM);

test('every Platform page is complete enough to render', () => {
  for (const [key, p] of pages) {
    assert.equal(p.slug, key, `${key}: slug must match its key — the route and the data are addressed by it`);
    for (const field of ['metaTitle', 'metaDescription', 'breadcrumb', 'eyebrow', 'title', 'titleAccent', 'sub', 'proofTitle', 'howTitle', 'alsoTitle']) {
      assert.ok(p[field]?.trim(), `${key}: missing ${field}`);
    }
    for (const list of ['proof', 'how', 'also', 'faqs']) {
      assert.ok(Array.isArray(p[list]) && p[list].length > 0, `${key}: ${list} is empty`);
    }
    assert.ok(p.close?.title && p.close?.sub, `${key}: missing the closing block`);
  }
});

// The root layout sets `title.template = '%s | RestroBomb'`, so a metaTitle that
// signs off the same way ships as "… | RestroBomb | RestroBomb". All four pages
// did, and it is invisible on the page itself — it only shows in the tab, the
// search result and the share card, which is to say everywhere that matters.
test('no metaTitle repeats the brand the template already appends', () => {
  for (const [key, p] of pages) {
    assert.doesNotMatch(p.metaTitle, /\|\s*RestroBomb\s*$/i, `${key}: metaTitle ends in "| RestroBomb" and the layout template appends it again`);
    assert.ok(p.metaTitle.length <= 60, `${key}: metaTitle is ${p.metaTitle.length} chars — Google truncates around 60, and the template adds 13 more`);
    assert.ok(p.metaDescription.length <= 165, `${key}: metaDescription is ${p.metaDescription.length} chars, over the ~160 that gets shown`);
  }
});

test('a page declares either a sequence or tabs, never both and never neither', () => {
  for (const [key, p] of pages) {
    const has = [Boolean(p.sequence), Boolean(p.tabs)].filter(Boolean).length;
    assert.equal(has, 1, `${key}: declares ${has === 0 ? 'no screens' : 'both a sequence and tabs'} — those are different claims about what the frames are`);
  }
});

test('every screen a Platform page names exists in the frame manifest', () => {
  const sequences = new Set(Object.keys(manifest.frames).map((id) => id.split('/')[0]));
  for (const [key, p] of pages) {
    if (p.sequence) {
      assert.ok(sequences.has(p.sequence.id), `${key}: sequence "${p.sequence.id}" has no captured frames`);
      if (p.sequence.mobile) {
        assert.ok(sequences.has(p.sequence.mobile), `${key}: mobile sequence "${p.sequence.mobile}" has no captured frames`);
      }
    }
    for (const tab of p.tabs || []) {
      assert.ok(manifest.frames[tab.frame], `${key}: tab "${tab.label}" points at frame "${tab.frame}", which is not in the manifest`);
    }
  }
});

// PlatformPage looks an illustration up as ART[p.art] and renders nothing when
// it misses, so a typo or a glyph renamed out from under a page degrades in
// silence — the layout still works, the drawing is just gone. Read as source
// because node --test cannot import the .jsx the components live in.
test('every illustration a page names is exported', () => {
  const art = readFileSync(join(root, 'components', 'site', 'illustrations.jsx'), 'utf8');
  const map = art.match(/export const ART = \{([\s\S]*?)\n\};/);
  assert.ok(map, 'illustrations.jsx no longer ends in an ART map — this test reads it as source');
  const known = new Set([...map[1].matchAll(/^\s*(\w+):/gm)].map(([, name]) => name));

  for (const [key, p] of pages) {
    for (const item of [...p.proof, ...p.also]) {
      if (!item.art) continue;
      assert.ok(known.has(item.art), `${key}: names illustration "${item.art}", which ART does not export`);
    }
  }
});

// The homepage work threw out "reduce wait times by up to 70%" and "15-30%
// higher average order value" because neither traced to anything measured. This
// keeps them from creeping back into a FAQ answer or a proof line, where a
// percentage reads as a finding rather than as the guess it is.
test('no page states a performance percentage', () => {
  const PROSE = ['sub', 'proofTitle', 'howTitle', 'alsoTitle'];
  for (const [key, p] of pages) {
    const strings = [
      ...PROSE.map((f) => p[f]),
      ...p.proof.map((x) => `${x.title} ${x.line}`),
      ...p.how.map((x) => `${x.title} ${x.line}`),
      ...p.also.map((x) => `${x.name} ${x.line}`),
      ...p.faqs.map((x) => `${x.q} ${x.a}`),
      p.close.title,
      p.close.sub,
    ];
    for (const s of strings) {
      assert.doesNotMatch(
        s,
        /\d+\s*(?:-\s*\d+\s*)?%/,
        `${key}: "${s.slice(0, 70)}…" states a percentage — if it is measured, cite where; if it is not, cut it`,
      );
    }
  }
});
