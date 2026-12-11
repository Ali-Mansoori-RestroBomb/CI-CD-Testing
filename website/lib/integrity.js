/**
 * Code-integrity checks on CMS content, run by scripts/fetch-cms-snapshot.mjs.
 * Not editorial rules: they check that a value still points at something the
 * code has — a frame in public/frames/manifest.json, a drawn character, an id
 * the page renders. Those values are locked in the CMS, so these can only
 * break through a code change, which is why they live on the website side
 * (spec, "Content policy").
 *
 * Keyed by schemaKey. A check is (content, { route }) → string[]. They read
 * the website's own files relative to the working directory, which is
 * website/ for both the prebuild and npm test.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...parts) => readFileSync(join(process.cwd(), ...parts), 'utf8');

/** The homepage: journeys against captured frames and drawn characters; the rail against rendered ids. */
function homeIntegrity(content) {
  const manifest = JSON.parse(read('public', 'frames', 'manifest.json'));
  const characters = new Set([...read('components', 'site', 'characters.jsx').matchAll(/export function (Char\w+)/g)].map(([, n]) => n));
  const rendered = new Set([...read('app', 'page.js').matchAll(/\bid="([a-z-]+)"/g)].map(([, id]) => id));
  const problems = [];

  for (const [sequence, steps] of Object.entries(content.journeys || {})) {
    const frames = Object.keys(manifest.frames).filter((k) => k.startsWith(`${sequence}/`)).length;
    if (steps.length !== frames) problems.push(`journey "${sequence}" has ${steps.length} steps but ${frames} captured frames`);
    for (const step of steps) {
      if (!characters.has(step.char)) problems.push(`journey "${sequence}" names character "${step.char}", which characters.jsx does not export`);
    }
  }
  for (const section of content.sections || []) {
    if (!rendered.has(section.id)) problems.push(`the section rail links to #${section.id}, which the homepage does not render`);
  }
  return problems;
}

export const INTEGRITY = {
  home: homeIntegrity,
};

export function integrityProblems({ route, schemaKey, content }, checks = INTEGRITY) {
  const check = Object.hasOwn(checks, schemaKey) ? checks[schemaKey] : null;
  return check ? check(content, { route }) : [];
}
