#!/usr/bin/env node
/**
 * Seeds the CMS's SitePage documents from the code.
 *
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --seo [--dry-run]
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

async function main(argv) {
  if (!argv.includes('--seo')) {
    console.error('usage: node scripts/seed-site-pages.mjs --seo [--dry-run]');
    process.exit(2);
  }
  const ops = seoSeedOps();
  if (argv.includes('--dry-run')) {
    console.log(`[seed] would run ${ops.length} operations over ${SITE_ROUTES.length} routes`);
    return;
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI must be set');

  const client = new MongoClient(uri);
  try {
    await client.connect();
    const result = await client.db().collection('sitepages').bulkWrite(ops, { ordered: true });
    console.log(`[seed] upserted ${result.upsertedCount}, updated ${result.modifiedCount}`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[seed] ${err.message}`);
    process.exit(1);
  });
}
