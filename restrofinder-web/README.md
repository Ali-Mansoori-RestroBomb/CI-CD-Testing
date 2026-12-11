# restrofinder-web

Static-export Next.js 16 marketing landing for **RestroFinder.com** — Mumbai's honest restaurant finder by RestroBomb. No server runtime; outputs pure HTML/CSS/JS to `out/`.

---

## Prerequisites

- **Node 22** (via nvm): `nvm use 22` or prefix all commands with `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH"`
- MongoDB access (live catalog for programmatic pages)
- Supabase project (waitlist inserts)

---

## Environment variables

Copy `.env.example` to `.env.local` and fill in:

```
NEXT_PUBLIC_APP_URL=https://app.restrofinder.com
NEXT_PUBLIC_SITE_URL=https://restrofinder.com
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
MONGODB_URI=mongodb+srv://<user>:<pass>@cluster.mongodb.net/restrobomb
```

- `MONGODB_URI` is **build-time only** — it reads the live catalog to statically generate the `/best/[slug]` pages. It is never bundled into the browser output.
- `NEXT_PUBLIC_SUPABASE_*` are **runtime** (client-side waitlist form).

---

## Development

```bash
cd restrofinder-web
PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npm run dev
# → http://localhost:3000
```

---

## Production build

```bash
cd restrofinder-web
PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npm run build
# Outputs static files to out/
```

Build requires `MONGODB_URI` to generate the 5 programmatic `/best/[slug]` pages from the live catalog. `RESTROFINDER_SKIP_CATALOG=1` is reserved for CI build validation without database access; those generated pages contain no restaurant picks. Do not set it for production builds.

**Build must use Node 22.** Node 25+ (arm64 Homebrew default) has rollup native-bin incompatibilities with Next.js 16.

---

## Unit tests

```bash
cd restrofinder-web
node --test lib/schema.test.js lib/waitlist.test.js lib/slug.test.js
# Expected: 18 tests, 18 pass
```

No test runner install needed — uses Node's built-in `node:test`.

---

## Deploy

### Static host (Vercel / Netlify / CDN)

1. **Apply Supabase migration** (once, before first deploy):
   ```sql
   -- File: sling-agentic-module/supabase/migrations/00024_restrofinder_waitlist.sql
   -- Run via Supabase dashboard → SQL editor, or supabase db push
   ```

2. **Build and deploy `out/`:**
   ```bash
   npm run build          # generates out/
   # Then deploy out/ to your static host
   ```

3. **DNS:**
   - `restrofinder.com` → static host serving `out/`
   - `app.restrofinder.com` → the RestroFinder PWA (`customer-pwa/`)

4. **Environment variables** in your hosting platform:
   - `MONGODB_URI` — available at build time (Vercel: set as build-time env var, not exposed to browser)
   - `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` — set as public env vars
   - `NEXT_PUBLIC_SITE_URL=https://restrofinder.com`
   - `NEXT_PUBLIC_APP_URL=https://app.restrofinder.com`

---

## Programmatic SEO pages

Five `/best/[cuisine]-in-[area]` pages are pre-generated at build from the live MongoDB catalog:

| Slug | Cuisine | Area |
|------|---------|------|
| `north-indian-in-bandra-west` | North Indian | Bandra West |
| `cafe-in-bandra-west` | Cafe | Bandra West |
| `chinese-in-andheri-west` | Chinese | Andheri West |
| `pizza-in-bandra-west` | Pizza | Bandra West |
| `south-indian-in-matunga` | South Indian | Matunga |

Each page:
- Renders 12 real restaurant picks ranked by `genuine_love + gem_signal`
- Shows "Must try" dish and "Hidden gem" badge (for `gem_signal > 0.4`)
- Emits `ItemList` JSON-LD (XSS-safe)
- Is included in `sitemap.xml` at priority 0.8

To add more pages: extend `SEED_COMBOS` in `lib/catalog.js` and rebuild. Verify each combo has ≥5 active docs with `genuine_love` in the catalog before adding.

---

## SEO / AEO / GEO checklist

### Structured data (JSON-LD)

- [ ] **Organization** — home page; includes `parentOrganization: RestroBomb`
- [ ] **WebSite** + SearchAction — home page; enables sitelinks search box
- [ ] **FAQPage** — home page; 6 Q&A pairs for Google rich results
- [ ] **HowTo** — home page; 3 steps ("Bolo kya khaana hai…")
- [ ] **ItemList** — every `/best/[slug]` page; lists Restaurant items with ratings

Validate: paste page HTML into [Google Rich Results Test](https://search.google.com/test/rich-results).

### Metadata

- [ ] Canonical URLs on all pages (`alternates.canonical`)
- [ ] OpenGraph title + description on all pages
- [ ] Twitter card (`summary_large_image`) on home
- [ ] `metadataBase` set to `NEXT_PUBLIC_SITE_URL`

### Crawlability

- [ ] `sitemap.xml` — home (priority 1) + 5 best-pages (priority 0.8) — verify at `/sitemap.xml`
- [ ] `robots.txt` — `Allow: /`, sitemap reference — verify at `/robots.txt`
- [ ] `llms.txt` — GEO signal for LLM crawlers — verify at `/llms.txt`

### Performance (manual, after deploy)

- [ ] Run Lighthouse on live URL: target Performance ≥90, SEO 100, Accessibility ≥95
  ```bash
  npx serve out   # local preview
  # Open http://localhost:3000 in Chrome → DevTools → Lighthouse
  ```
- [ ] Check Core Web Vitals: LCP < 2.5s, CLS < 0.1, INP < 200ms

### AEO (Answer Engine Optimisation)

- [ ] FAQ answers are direct and complete (no "learn more" deflection)
- [ ] HowTo steps are self-contained
- [ ] `llms.txt` accurately describes RestroFinder's differentiator (no paid rankings)

---

## Architecture notes

- **`output: 'export'`** — fully static, no server runtime. All dynamic data (catalog) is fetched at build.
- **Tailwind v4** — `@theme` tokens in `app/globals.css`; no `tailwind.config.*` file needed.
- **Waitlist** — client-side POST to Supabase REST (`/rest/v1/restrofinder_waitlist`). RLS: anon insert only, no select.
- **MongoDB at build** — `lib/catalog.js` opens a single `MongoClient`, reuses it across all page renders, registers `process.on('exit')` for cleanup. The connection is closed when the Node process exits after static generation.
- **JsonLd** — XSS-safe: escapes `<` → `<` and U+2028/U+2029 in inline script context.
