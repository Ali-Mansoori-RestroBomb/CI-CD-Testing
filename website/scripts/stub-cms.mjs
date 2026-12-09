#!/usr/bin/env node
/**
 * A stand-in for the CMS build feed, for building the site locally without
 * MongoDB or the API. Never used in production.
 *
 *   node scripts/stub-cms.mjs            # serves on 127.0.0.1:4545, token "stub"
 *   STUB_CMS_PAGES=pages.json node scripts/stub-cms.mjs
 *
 * then: CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
 *
 * Without STUB_CMS_PAGES it serves every page's code content, as if every
 * wave's seed had run — so pages already cut over to the CMS still build.
 */

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { CODE_CONTENT } from '../lib/codeContent.js';

const PORT = Number(process.env.STUB_CMS_PORT || 4545);
const TOKEN = 'stub';

const POSTS = [{
  slug: 'stub-post',
  title: 'Stub Post',
  metaTitle: 'Stub Post',
  metaDescription: 'A post that exists so the blog builds.',
  body: '## Stub\n\nA paragraph.',
  category: 'Operations',
  date: '2026-01-01',
  readTime: '1 min read',
  keywords: [],
  relatedSlugs: [],
  heroImage: '',
}];

export function defaultPages(routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS) {
  return routes
    .filter((r) => Object.hasOwn(codeContent, r.route) && Object.hasOwn(schemas, r.schemaKey))
    .map((r) => ({
      route: r.route,
      schemaKey: r.schemaKey,
      schemaVersion: schemas[r.schemaKey].version,
      seo: null,
      content: JSON.parse(JSON.stringify(codeContent[r.route])),
      lastAppliedAt: null,
    }));
}

const pages = () => (process.env.STUB_CMS_PAGES ? JSON.parse(readFileSync(process.env.STUB_CMS_PAGES, 'utf8')) : defaultPages());

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer((req, res) => {
    if (req.headers['x-cms-build-token'] !== TOKEN) {
      res.writeHead(401).end();
      return;
    }
    const path = new URL(req.url, 'http://x').pathname;
    const body = path === '/posts' ? { posts: POSTS } : path === '/pages' ? { pages: pages() } : null;
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }).listen(PORT, '127.0.0.1', () => console.log(`[stub-cms] http://127.0.0.1:${PORT} (token "${TOKEN}")`));
}
