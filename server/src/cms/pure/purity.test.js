// pure/ is imported by the server, by the website's prebuild script and by the
// website's tests. It can only be shared that way if it depends on nothing
// outside itself — no models, no services, no node: built-ins.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PURE_DIR = dirname(fileURLToPath(import.meta.url));

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith('.js') && !name.endsWith('.test.js')) out.push(p);
  }
  return out;
}

test('nothing in pure/ imports from outside pure/', () => {
  const offenders = [];
  for (const file of sources(PURE_DIR)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      const inside = spec.startsWith('.') && !relative(PURE_DIR, resolve(dirname(file), spec)).startsWith('..');
      if (!inside) offenders.push(`${relative(PURE_DIR, file)} imports "${spec}"`);
    }
    if (/\bimport\s*\(/.test(src)) offenders.push(`${relative(PURE_DIR, file)} uses a dynamic import`);
  }
  assert.deepEqual(offenders, []);
});
