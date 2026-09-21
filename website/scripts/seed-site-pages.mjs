#!/usr/bin/env node
/**
 * Seeds the CMS's SitePage documents from the code.
 *
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --seo [--dry-run]
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --wave <n> [--dry-run]
 *
 * --seo: make sure every registry route has a SitePage, refresh its
 * seoDefaults, and copy the code's SEO into live.seo where the CMS has none
 * yet — so editors start from the real text. Safe to re-run: it never
 * overwrites an applied value or a draft.
 *
 * Writes the raw collection with the mongodb driver (the same way
 * migrate-blog-to-cms.mjs does), so it sets timestamps itself.
 */

import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { emptySeo } from '../../server/src/cms/pure/seoRules.js';
import { SEO_DEFAULTS } from '../lib/seo/defaults.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';
import { CODE_CONTENT } from '../lib/codeContent.js';

export function seoFromDefaults(d) {
  return {
    ...emptySeo(),
    metaTitle: d.metaTitle || '',
    metaDescription: d.metaDescription || '',
    ogTitle: d.ogTitle || '',
    ogDescription: d.ogDescription || '',
  };
}

export function seoSeedOps({ routes = SITE_ROUTES, defaults = SEO_DEFAULTS, now = new Date() } = {}) {
  const ops = [];
  routes.forEach((r, order) => {
    const d = defaults[r.route];
    const seo = d ? seoFromDefaults(d) : null;

    const $set = { label: r.label, group: r.group, schemaKey: r.schemaKey, order, updatedAt: now };
    if (seo) $set.seoDefaults = seo;

    ops.push({
      updateOne: {
        filter: { route: r.route },
        update: {
          $set,
          $setOnInsert: {
            live: { seo: null, content: null, schemaVersion: 0 },
            draft: null,
            draftStatus: 'none',
            draftRevision: 0,
            lastAppliedAt: null,
            lastAppliedBy: null,
            lastBuiltAt: null,
            createdAt: now,
          },
        },
        upsert: true,
      },
    });

    if (seo) {
      ops.push({ updateOne: { filter: { route: r.route, 'live.seo': null }, update: { $set: { 'live.seo': seo } } } });
    }
  });
  return ops;
}

/**
 * A cutover wave's content (spec, "Cutover", step 2): each of the wave's
 * routes gets its code content written into live.content — only where
 * live.content is still unset, so an edit already made in the CMS is never
 * overwritten. Tokens stay unresolved; the build resolves them. Any page whose
 * content does not fit its schema or meet policy refuses the whole wave.
 */
export function waveSeedOps({ wave, routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS }) {
  const problems = [];
  const ops = [];
  const inWave = routes.filter((r) => r.wave === wave);
  if (inWave.length === 0) problems.push(`no routes are in wave ${wave}`);

  for (const r of inWave) {
    if (!Object.hasOwn(codeContent, r.route)) {
      problems.push(`${r.route}: lib/codeContent.js has no content for it`);
      continue;
    }
    const schema = Object.hasOwn(schemas, r.schemaKey) ? schemas[r.schemaKey] : null;
    if (!schema) {
      problems.push(`${r.route}: there is no "${r.schemaKey}" schema`);
      continue;
    }
    const content = JSON.parse(JSON.stringify(codeContent[r.route]));
    for (const e of checkPage({ route: r.route, schema, content, live: content, level: 'policy' }).errors) {
      problems.push(`${r.route}: ${e.message}`);
    }
    ops.push({
      updateOne: {
        filter: { route: r.route, 'live.content': null },
        update: { $set: { 'live.content': content, 'live.schemaVersion': schema.version } },
      },
    });
  }
  return { ops, problems };
}

const USAGE = 'usage: node scripts/seed-site-pages.mjs --seo [--dry-run] | --wave <n> [--dry-run]';

async function withSitePages(fn) {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI must be set');
  const client = new MongoClient(uri);
  try {
    await client.connect();
    return await fn(client.db().collection('sitepages'));
  } finally {
    await client.close();
  }
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');

  if (argv.includes('--seo')) {
    const ops = seoSeedOps();
    if (dryRun) {
      console.log(`[seed] would run ${ops.length} operations over ${SITE_ROUTES.length} routes`);
      return;
    }
    await withSitePages(async (pages) => {
      const result = await pages.bulkWrite(ops, { ordered: true });
      console.log(`[seed] upserted ${result.upsertedCount}, updated ${result.modifiedCount}`);
    });
    return;
  }

  const waveAt = argv.indexOf('--wave');
  if (waveAt !== -1) {
    const wave = Number(argv[waveAt + 1]);
    if (!Number.isInteger(wave)) {
      console.error(USAGE);
      process.exit(2);
    }
    const { ops, problems } = waveSeedOps({ wave });
    if (problems.length) throw new Error(`wave ${wave} cannot be seeded:\n  - ${problems.join('\n  - ')}`);
    const routes = ops.map((o) => o.updateOne.filter.route);
    if (dryRun) {
      console.log(`[seed] wave ${wave}: would write content for ${routes.length} page(s): ${routes.join(', ')}`);
      return;
    }
    await withSitePages(async (pages) => {
      const existing = await pages.countDocuments({ route: { $in: routes } });
      if (existing !== routes.length) {
        throw new Error(`only ${existing} of wave ${wave}'s ${routes.length} pages exist in the CMS — run --seo first`);
      }
      const result = await pages.bulkWrite(ops, { ordered: true });
      console.log(`[seed] wave ${wave}: wrote content for ${result.modifiedCount} page(s); ${routes.length - result.modifiedCount} already had content in the CMS and were left alone`);
    });
    return;
  }

  console.error(USAGE);
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[seed] ${err.message}`);
    process.exit(1);
  });
}
