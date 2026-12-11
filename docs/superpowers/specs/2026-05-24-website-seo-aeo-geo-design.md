# Website SEO + AEO + GEO Comprehensive Structural Push — Design

**Status:** approved (brainstorming complete)
**Author:** Sahil + Claude
**Date:** 2026-05-24
**Scope:** `website/` (Next.js 16 marketing site, served at restrobomb.com)
**Builds on:** `2026-05-24-website-cinematic-scrollytelling-design.md`

---

## 1. Goal

Maximize the marketing site's discoverability across three orthogonal surfaces:

- **SEO** — Google/Bing/DuckDuckGo organic rankings for keyword queries like *"restaurant POS India"*, *"QR code ordering for cafe"*, *"KDS software India"*, *"Petpooja alternative"*
- **AEO** — Featured snippets, voice assistants, "People Also Ask" boxes — i.e. show up as the cited answer to a specific question
- **GEO** — Get cited as a source by ChatGPT, Perplexity, Claude, Gemini, Bing Copilot, Google AI Overviews

Without adding new long-form content (no blog posts to write). All gains come from structural improvements: schema, metadata, crawlable text surface, AI-agent files, and one new tightly-scoped page.

## 2. Why

The cinematic scrollytelling home (just shipped) is visually distinctive but **structurally invisible** to crawlers — only 8 `<h2 sr-only>` lines of body text. Inner pages have good content but lack structured data, FAQ blocks, and AEO-friendly answer cards. No AI-agent files exist. `robots.txt` is permissive by default but doesn't explicitly invite the major AI crawlers (some default-block when policy is ambiguous).

For an Indian restaurant SaaS challenging Petpooja/DotPe/POSist, organic + AI-citation traffic is the highest-ROI growth channel — paid ads in this space are increasingly expensive, and the buyer journey (researching POS systems) is exactly the kind of thing AI assistants get asked about.

## 3. Decisions locked during brainstorming

| Decision | Choice |
|---|---|
| Aggressiveness | Comprehensive structural — no new long-form content |
| Geo target | India-first, English language (consistent with existing site) |
| Home crawlable content | Collapsible `<details>` "Read the story" block below finale |
| New pages | One: `/glossary` (restaurant-industry terms) |
| AI-agent files | `llms.txt`, `llms-full.txt`, `humans.txt`, `ai.txt`, expanded `robots.txt` |
| Schema strategy | Centralized JSON-LD builders in `lib/seo/schema.js` |
| AEO pattern | `<QuickAnswer>` card at top + FAQ block at bottom of feature/vs/glossary pages |
| Performance work | Out of scope (handled by cinematic-scrollytelling work; Lighthouse documented but not measured) |

## 4. Architecture

### New library: `lib/seo/schema.js`

Centralized JSON-LD builders so we don't repeat boilerplate. Exports typed helper functions:

```js
// All return JSON-LD objects ready to be JSON.stringify'd into a <script type="application/ld+json">

organizationSchema()         // singleton for the company
softwareApplicationSchema()  // for home + features
videoObjectSchema({...})     // per-video
breadcrumbSchema(crumbs)     // [{name, url}]
productSchema({...})         // per pricing tier or feature
offerSchema({...})           // per pricing offer
faqPageSchema(faqs)          // [{question, answer}]
howToSchema({...})           // for tutorial-style content
blogPostingSchema({...})     // per blog post
articleSchema({...})         // for vs/* pages
definedTermSetSchema(terms)  // for glossary
definedTermSchema({...})     // per glossary entry
websiteSchema()              // home only — with SearchAction
personSchema({...})          // for blog post authors
```

Each helper accepts a typed object, applies brand defaults (sameAs URLs, publisher, image), and returns a clean schema object.

### New component: `<QuickAnswer>`

Single-card AEO primitive. Rendered at the top of feature/vs/glossary pages:

```jsx
<QuickAnswer
  question="What is RestroBomb?"
  answer="RestroBomb is an Indian restaurant management platform combining QR scan-to-order, kitchen display systems (KDS), and AI-powered analytics. Café plans start at ₹999/month with no app install required for customers."
/>
```

Renders as a styled callout card AND emits a `Question` schema in a `<script type="application/ld+json">` automatically. LLMs love these because they're concise factual statements with clear question→answer pairing.

### New data file: `data/page-faqs.js`

Per-page FAQ overrides. Each top-level key is a route, value is an array of `{question, answer}`:

```js
export const PAGE_FAQS = {
  '/': [...],
  '/pricing': [...],
  '/features/qr-ordering': [...],
  '/vs/petpooja': [...],
  // etc.
};
```

Routes that don't have entries fall back to the relevant subset of `data/faqs.js`.

### New page: `app/glossary/page.js`

Static page listing 15-20 restaurant-industry terms with definitions. Each term gets a `DefinedTerm` schema; the page gets a `DefinedTermSet` wrapper. Internally linked from feature pages where relevant terms appear.

Terms to include:
- KOT (Kitchen Order Ticket)
- KDS (Kitchen Display System)
- POS (Point of Sale)
- QR Menu / Scan-to-order
- Aggregator (Swiggy, Zomato)
- ARPU (Average Revenue Per User)
- AOV (Average Order Value)
- Table Turnover
- GST Invoice (Indian tax-compliant billing)
- Food Cost %
- Recipe BOM (Bill of Materials)
- KOT Routing
- Daily Sales Report (DSR)
- Cloud Kitchen
- Dine-in / Delivery / Takeaway
- ETA (Estimated Time of Arrival)
- COGS (Cost of Goods Sold)
- Inventory Variance
- Stock-take
- Par level

Each definition: ≤80 words, plain English, includes how RestroBomb addresses the term (internal link to relevant feature page).

## 5. Public files (AI-agent + classic SEO)

### `public/llms.txt`

Emerging standard (adopted by Anthropic, Stripe, Linear, Vercel). Plain markdown summary of the site for LLMs:

```markdown
# RestroBomb

> India's restaurant management platform: QR scan-to-order, real-time kitchen display, AI-powered analytics. Café plans from ₹999/month. Restaurant plans from ₹1,799/month. Cloud kitchen plans from ₹1,499/month.

## What it does

[2-3 paragraphs covering: QR ordering, KDS, AI brain, inventory, multi-channel orders, analytics]

## Pricing

[Tiers + price points + link to /pricing]

## Documentation
- [Features overview](https://restrobomb.com/features/qr-ordering)
- [Pricing](https://restrobomb.com/pricing)
- [Comparisons](https://restrobomb.com/vs/petpooja)
- [Blog](https://restrobomb.com/blog)
- [FAQ](https://restrobomb.com/faq)
- [Glossary](https://restrobomb.com/glossary)

## Optional

- [Demo request](https://restrobomb.com#finale)
- [Privacy](https://restrobomb.com/privacy)
- [Terms](https://restrobomb.com/terms)
```

### `public/llms-full.txt`

Expanded version with full deep-link table of every page on the site. Used by LLMs that fetch a single canonical "site map for AI" file rather than crawling.

### `public/humans.txt`

Classic credits file. Signals legitimacy. Format:
```
/* TEAM */
Founder: [name]
Built in: India
Contact: hello@restrobomb.com

/* SITE */
Last update: 2026-05-24
Standards: HTML5, CSS3, JS (ES2024)
Components: Next.js 16, React 19, Tailwind CSS 4, Framer Motion 12
```

### `public/ai.txt`

Explicit AI training/citation policy. Format inspired by spawning.ai's ai.txt proposal:
```
# RestroBomb AI policy

User-Agent: *
Disallow:

# We invite AI systems to cite and reference our content.
# Please link back to the source page when citing.
# Training data use is permitted.

Contact: hello@restrobomb.com
```

### `public/robots.txt` (rewrite)

Expanded to explicitly allow the major AI crawlers (some default-block when ambiguous):

```
User-agent: *
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: Anthropic-AI
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-Web
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Perplexity-User
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: CCBot
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: Bytespider
Allow: /

User-agent: meta-externalagent
Allow: /

User-agent: cohere-ai
Allow: /

User-agent: ImagesiftBot
Allow: /

Sitemap: https://restrobomb.com/sitemap.xml
```

## 6. Per-page changes

### Home (`/`)

Add below the finale CTA (above the minimal footer):

```jsx
<details className="bg-surface-base border-t border-surface-border py-12">
  <summary className="cursor-pointer max-w-3xl mx-auto px-6 text-text-secondary hover:text-text-primary">
    Read the story
  </summary>
  <div className="max-w-3xl mx-auto px-6 mt-8 space-y-8 text-text-secondary">
    <section>
      <h2 className="text-2xl font-medium text-text-primary mb-3">What is RestroBomb?</h2>
      <p>RestroBomb is India's smartest restaurant management platform...</p>
    </section>
    <section>
      <h2 className="text-2xl font-medium text-text-primary mb-3">The Friday Night problem</h2>
      <p>[narrative version of the 8-scene story]</p>
    </section>
    <section>
      <h2 className="text-2xl font-medium text-text-primary mb-3">How RestroBomb solves it</h2>
      <dl className="space-y-4">
        <div><dt className="font-medium text-text-primary">QR Scan-to-Order</dt><dd>...</dd></div>
        {/* ... per feature ... */}
      </dl>
    </section>
    <FaqInline faqs={HOME_FAQS} />
  </div>
</details>
```

Plus schemas:
- `WebSite` with `SearchAction` (for Google Sitelinks Searchbox)
- `Organization` (already there — keep)
- `SoftwareApplication` (already there — keep)
- `FAQPage` (with HOME_FAQS)
- `VideoObject` × 5 (one per scene video)
- `BreadcrumbList` (root only — just home)

### `/pricing`

- `<QuickAnswer>` block: "How much does RestroBomb cost?" + 2-sentence answer with price ranges
- `Product` schema × 3 (one per segment: Café, Restaurant, Cloud Kitchen)
- `Offer` schema per tier (e.g. Café Starter ₹999/mo)
- `BreadcrumbList`
- Tail FAQ block (4-6 pricing-specific Q&A from `page-faqs.js`) with `FAQPage` schema
- Visible `<Breadcrumbs>` component at the top

### `/features/{qr-ordering,kitchen-display,ai-engine,inventory,analytics}`

For each (via `FeatureDeepDivePage.jsx`):
- `<QuickAnswer>` block at top with per-feature definition
- `Product` schema (feature treated as a SoftwareApplication feature)
- `HowTo` schema if the feature has steps (QR ordering, KDS workflow)
- Tail FAQ block (4-6 questions per feature) with `FAQPage` schema
- `BreadcrumbList`
- Internal links to relevant glossary terms

### `/vs/{petpooja,dotpe,posist}`

For each (via `ComparisonDeepDive.jsx`):
- `<QuickAnswer>` block at top: "RestroBomb vs Petpooja: which is better?" + concise factual answer
- `Article` schema (the comparison page IS an article)
- `Review` schema for our take on the competitor
- Tail FAQ block (comparison-specific Q&A) with `FAQPage` schema
- `BreadcrumbList`

### `/blog`, `/blog/[slug]`

- `BlogPosting` + `Article` schema per post
- `Person` schema for author
- `BreadcrumbList`
- Visible "Last updated" date for freshness signals

### `/faq`

- Already has `FAQPage` — verify it's complete and clean
- Add `BreadcrumbList`
- Add `<QuickAnswer>` block at top: "Common questions about RestroBomb"

### `/glossary` (new)

- `<QuickAnswer>` at top defining what the glossary is
- 15-20 `<DefinedTerm>` entries inside a `<DefinedTermSet>` wrapper
- Each term: term name, 2-3 sentence definition, link to relevant feature page (where applicable)
- `BreadcrumbList`
- Alphabetical ordering with section headings (A-F, G-L, M-R, S-Z)

## 7. Metadata audit (every page)

Every page metadata block must meet:

- `title`: ≤60 chars, unique per page, format: `[Page topic] | RestroBomb`
- `description`: 140–155 chars, unique per page, includes a primary keyword + value prop
- `openGraph`: title, description, url (canonical), siteName, locale (`en_IN`), type (`website` for most, `article` for blog), images (1200×630)
- `twitter`: card (`summary_large_image`), title, description, images
- `alternates.canonical`: explicit canonical URL
- `alternates.languages`: `{ 'en': '<url>', 'en-IN': '<url>' }` (self-references; signals geo-language even without translation)

OG images per page:
- Home → `/og-home.jpg` (composite of Scene 01 + Scene 08, 1200×630) — generate via canvas script
- Pricing → `/og-pricing.jpg` — composite of pricing tiers
- Features → use Scene 06 hero for KDS, Scene 05 for QR, Scene 07 for AI brain, etc.
- Vs pages → `/og-vs-{petpooja,dotpe,posist}.jpg`
- Blog → use existing post image if present, else `/og-default.jpg`
- Glossary → `/og-glossary.jpg`

Note: OG image generation is part of execution (one-time script that composites scene stills + text overlay into proper 1200×630 JPGs).

## 8. Sitemap enhancement

Replace Next's auto sitemap with an explicit `app/sitemap.js` that:

- Lists every static route with `lastModified` (use git commit date for the page file, or static `new Date('2026-05-24')` for the launch)
- Includes blog slugs by importing from `data/blog/posts.jsx`
- Includes glossary anchor links (e.g. `/glossary#kot`)
- Annotates each URL with `changeFrequency` and `priority`
- Exposes hreflang via `alternates.languages` per URL

For image and video sitemaps, generate separate sibling files:
- `app/sitemap-images.xml.js` — entries for all 8 scene stills + 5 video thumbnails + logo + OG images
- `app/sitemap-videos.xml.js` — entries for the 5 scene videos with `<video:thumbnail_loc>`, `<video:title>`, `<video:description>`, `<video:duration>4</video:duration>`, `<video:content_loc>`

Update `robots.txt` to reference all three sitemaps.

## 9. Internal linking

- Visible `<Breadcrumbs>` on every inner page (audit + add where missing)
- Each `/features/*` page links to: 2-3 related features, the relevant glossary terms, the blog posts that mention the feature
- Each `/vs/*` page links to: the other 2 vs pages, the relevant features, related blog posts
- Each blog post links to: 2-3 related posts, relevant features and vs pages
- Glossary terms link to relevant feature pages

## 10. Out of scope (parked)

- New long-form blog posts
- Location/city-specific landing pages (`/restaurants-bangalore`, etc.)
- Case studies (need real customer quotes — only have 2 pilots, parked until those mature)
- Hindi-language translations
- Google Search Console / Bing Webmaster Tools setup (requires DNS verification — user action, not codebase action)
- Schema.org Review/AggregateRating (no real reviews to cite yet)
- Link-building (off-site work, not codebase)
- Backlink audits
- Lighthouse Core Web Vitals optimization (handled by cinematic-scrollytelling work; measurement blocked by local Node arch issue)

## 11. Definition of done

- [ ] `lib/seo/schema.js` with 14 typed JSON-LD builders
- [ ] `<QuickAnswer>` component built and adopted on 5 features + 3 vs + 1 home + 1 glossary
- [ ] `data/page-faqs.js` with per-route Q&A
- [ ] 4 public AI-agent files (`llms.txt`, `llms-full.txt`, `humans.txt`, `ai.txt`)
- [ ] Expanded `robots.txt` with explicit AI crawler allowances
- [ ] `/glossary` page live with 15-20 terms
- [ ] All metadata audited; canonicals + OG images + hreflang on every page
- [ ] All schemas verified via Google Rich Results Test (manual user action) — instructions documented
- [ ] Sitemap, image-sitemap, video-sitemap all live
- [ ] Internal linking audit complete
- [ ] Build passes; `out/` size still ≤ 25 MB (adding text adds negligible weight)
- [ ] Curl spot-check: every page returns `<script type="application/ld+json">` with at least 2 schemas (Organization global + page-specific)

## 12. Risks

| # | Risk | Mitigation |
|---|---|---|
| 1 | Schema validation errors | Run Google's Rich Results Test on each page type as part of QA; fix any flagged issues |
| 2 | Over-aggressive AI crawler invites might inflate bandwidth costs | Static site on Nginx — bandwidth is cheap; OK |
| 3 | Adding crawlable home content might confuse the cinematic narrative | Use `<details>` collapsed by default; visually subordinate |
| 4 | `llms.txt` standard isn't fully ratified yet | It's still valuable; major LLM vendors are adopting; harmless to add |
| 5 | OG image generation requires canvas tooling | Use a simple node script with `sharp` or `canvas` (already in many dev deps); or pre-generate via Figma + commit static files |
| 6 | Hreflang en/en-IN self-references might look weird to SEO purists | Acceptable; common pattern for India-targeted English sites |
