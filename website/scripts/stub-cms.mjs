#!/usr/bin/env node
/**
 * A stand-in for the CMS build feed, for building the site locally without
 * MongoDB or the API. Never used in production.
 *
 *   node scripts/stub-cms.mjs            # serves on 127.0.0.1:4545, token "stub"
 *   STUB_CMS_PAGES=pages.json node scripts/stub-cms.mjs
 *
 * then: CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
 */

import http from 'node:http';
import { readFileSync } from 'node:fs';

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

const pages = () => (process.env.STUB_CMS_PAGES ? JSON.parse(readFileSync(process.env.STUB_CMS_PAGES, 'utf8')) : []);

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
