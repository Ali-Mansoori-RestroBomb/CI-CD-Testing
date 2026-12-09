// The CMS registry (server/src/cms/pure/siteRoutes.js) and the page files
// under app/ must describe the same site. A page with no registry entry is a
// page nobody can edit; an entry with no page is an editor editing nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

function pageRoutes(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) pageRoutes(p, out);
    else if (name === 'page.js') {
      const rel = relative(APP, dirname(p)).split(sep).join('/');
      if (rel.includes('[')) continue; // dynamic routes (blog/[slug]) are posts, not pages
      out.push(rel === '' ? '/' : `/${rel}`);
    }
  }
  return out;
}

test('every app/ page has a registry entry and every registry entry has a page', () => {
  assert.deepEqual(pageRoutes(APP).sort(), PAGE_ROUTES.map((r) => r.route).sort());
});
