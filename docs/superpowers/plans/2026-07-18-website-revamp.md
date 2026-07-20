# RestroBomb Website Revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild restrobomb.com around the voice-first claim ("India's first restaurant POS you can talk to") with a conversion funnel ending at `/book-demo`: new home, `/for/cafes`, `/for/restaurants`, `/pricing`, `/book-demo`, shared light design system; scrollytelling deleted.

**Architecture:** Next.js 16 static export (unchanged). New pages are server components composed from a new `components/site/` kit; all copy/config lives in `data/site.js` + `data/segments.js`. Legacy inner pages (`features/*`, `vs/*`, `blog/*`, etc.) keep their old components and dark theme untouched. One server-side change extends lead capture.

**Tech Stack:** Next 16, React 19, Tailwind 4, framer-motion (already installed — used sparingly), `node --test` for unit tests. No new runtime deps; `mongodb` added as website devDependency for the build-time stats script only.

**Spec:** `docs/superpowers/specs/2026-07-18-website-revamp-design.md` — read it first.

## Global Constraints

- **Branch:** all website work on `feat/website-revamp` (create from current main). Server change (Task 1) also goes on this branch. Push branch to its own remote name; **never push origin/main without explicit user OK**.
- **No emoji anywhere in UI — inline SVG icons only**, 1.5px stroke weight (standing user rule).
- **Banned copy words:** "empower", "seamless", "revolutionize" (any casing).
- **Category claim verbatim everywhere it appears:** "India's first restaurant POS you can talk to."
- **Promise calibration:** copy may only assert voice capabilities as live/demo-able ("watch it happen in your demo") — never "all our restaurants run on voice".
- **No scroll-hijacking:** no Lenis, no pinned scenes. Motion = IntersectionObserver reveals + CSS animations only, all gated by `prefers-reduced-motion`.
- **Static export:** nothing may fetch at runtime except the lead POST and Plausible. Stats are baked from `data/stats.json` at build.
- **Legacy pages must keep building and keep their current look.** Do not delete `components/Nav.jsx`, `components/Foot.jsx`, `components/LeadForm.jsx`, `context/SegmentContext.jsx`, or any `data/*` file used by legacy pages.
- **Anchor prices (user-confirmed 2026-07-18):** Starter **from ₹649/mo** · Growth **from ₹1,999/mo** · Enterprise **custom** ("Talk to us"). Use these everywhere; `data/pricing.js` legacy values are NOT the source of truth.
- **User input still needed (Task 2, Step 2):** WhatsApp business number.
- Verification commands run from `website/`: `npm run lint` and `npm run build` must pass at the end of every task.

---

### Task 1: Server — lead capture accepts segment, sourcePage, currentSoftware

**Files:**
- Modify: `server/src/models/Lead.js:35-39`
- Modify: `server/src/controllers/public.controller.js:2232-2252`
- Test: `server/src/models/lead.validation.test.js` (new)

**Interfaces:**
- Produces: `POST /api/v1/public/leads` accepts `{ name, restaurantName, city, phone, email, tableCount, segment, source, sourcePage, currentSoftware }`. `segment` must be one of `cafe|qsr|cloud_kitchen|restro|restro_hotel|bar_restro|bar_restro_hotel|other`; `source` gains enum value `website_v3`; `sourcePage` and `currentSoftware` are free strings (≤60/≤40 chars). Later tasks send `source: 'website_v3'` and `sourcePage` values: `home_hero`, `home_finale`, `for_cafes`, `for_restaurants`, `pricing`, `book_demo`.

- [ ] **Step 1: Write the failing validation test**

Create `server/src/models/lead.validation.test.js` (uses `validateSync` — no DB connection needed):

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Lead from './Lead.js';

test('accepts website_v3 source with sourcePage and currentSoftware', () => {
  const lead = new Lead({
    name: 'Test Owner',
    phone: '9876543210',
    segment: 'cafe',
    source: 'website_v3',
    sourcePage: 'for_cafes',
    currentSoftware: 'petpooja',
  });
  const err = lead.validateSync();
  assert.equal(err, undefined);
  assert.equal(lead.sourcePage, 'for_cafes');
  assert.equal(lead.currentSoftware, 'petpooja');
});

test('rejects unknown source values', () => {
  const lead = new Lead({ name: 'X', source: 'not_a_source' });
  const err = lead.validateSync();
  assert.ok(err?.errors?.source);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/lead.validation.test.js`
Expected: FAIL — first test fails with a `source` enum validation error (`website_v3` not allowed) and `lead.sourcePage` is `undefined`.

- [ ] **Step 3: Extend the Lead schema**

In `server/src/models/Lead.js`, replace the `source` field (lines 35–39) with:

```js
    source: {
      type: String,
      enum: ['website', 'website_v2', 'website_v3', 'manual', 'referral', 'event', 'social', 'other'],
      default: 'website',
    },
    sourcePage: { type: String },      // which page/CTA produced the lead (e.g. 'home_hero')
    currentSoftware: { type: String }, // what they use today (e.g. 'petpooja', 'none')
```

- [ ] **Step 4: Persist the new fields in submitLead**

In `server/src/controllers/public.controller.js`, replace the body of `submitLead` (lines 2232–2252) with:

```js
export async function submitLead(req, res, next) {
  try {
    const { name, restaurantName, city, phone, email, tableCount, segment, source, sourcePage, currentSoftware } = req.body;
    if (!name && !restaurantName && !email) {
      return res.status(400).json({ error: 'At least one of name, restaurantName, or email required' });
    }
    const SEGMENTS = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'];
    const lead = await Lead.create({
      name: name ? String(name).trim().slice(0, 100) : undefined,
      restaurantName: restaurantName ? String(restaurantName).trim().slice(0, 100) : undefined,
      city: city ? String(city).trim().slice(0, 80) : undefined,
      phone: phone ? String(phone).trim().slice(0, 20) : undefined,
      email: email ? String(email).trim().slice(0, 100) : undefined,
      tableCount: tableCount != null ? Number(tableCount) : undefined,
      segment: SEGMENTS.includes(segment) ? segment : undefined,
      source: source ? String(source).trim().slice(0, 50) : undefined,
      sourcePage: sourcePage ? String(sourcePage).trim().slice(0, 60) : undefined,
      currentSoftware: currentSoftware ? String(currentSoftware).trim().slice(0, 40) : undefined,
      status: 'new',
    });
    res.status(201).json(lead);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && node --test src/models/lead.validation.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git checkout -b feat/website-revamp
git add server/src/models/Lead.js server/src/controllers/public.controller.js server/src/models/lead.validation.test.js
git commit -m "feat(leads): accept segment, sourcePage, currentSoftware; add website_v3 source"
```

---

### Task 2: Website foundation — light tokens, site config, helpers, stats pipeline

**Files:**
- Modify: `website/app/globals.css` (append only — do not remove existing tokens)
- Create: `website/data/site.js`
- Create: `website/data/stats.json`
- Create: `website/lib/lead.js`
- Create: `website/lib/lead.test.js`
- Create: `website/scripts/fetch-stats.mjs`
- Modify: `website/package.json` (add `stats` script + `mongodb` devDependency + `test` script)

**Interfaces:**
- Produces: `data/site.js` exports `SITE` (all copy/config) — later tasks import `SITE.hero`, `SITE.customers`, `SITE.plans`, `SITE.whatsapp`, `SITE.claim`, `SITE.osGrid`, `SITE.howItWorks`, `SITE.finale`. `lib/lead.js` exports `isValidIndianPhone(raw) → boolean`, `waLink(number, text) → string|null`, `submitLead(payload) → Promise<void>` (throws Error with `.message` on failure), `trackEvent(name, props)` (Plausible custom event, never throws). `data/stats.json` shape: `{ outletsLive: number, ordersProcessed: number, billsGenerated: number, fetchedAt: string }`.
- New CSS utility classes: `bg-paper`, `text-ink`, `text-ink-soft`, `text-ink-faint`, `bg-ink`, `text-paper`, `border-line`, `bg-accent`, `text-accent`, `border-accent` (via Tailwind theme tokens `--color-paper`, `--color-ink`, `--color-ink-soft`, `--color-ink-faint`, `--color-line`, `--color-accent`, `--color-accent-strong`).

- [ ] **Step 1: Write failing tests for lib/lead.js**

Create `website/lib/lead.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidIndianPhone, waLink } from './lead.js';

test('validates 10-digit Indian mobiles', () => {
  assert.equal(isValidIndianPhone('9876543210'), true);
  assert.equal(isValidIndianPhone('+91 98765 43210'), true);
  assert.equal(isValidIndianPhone('91-9876543210'), true);
  assert.equal(isValidIndianPhone('1234567890'), false); // starts with 1
  assert.equal(isValidIndianPhone('98765'), false);
  assert.equal(isValidIndianPhone(''), false);
});

test('waLink builds wa.me URL, null when number empty', () => {
  assert.equal(
    waLink('919876543210', 'Hi RestroBomb'),
    'https://wa.me/919876543210?text=Hi%20RestroBomb'
  );
  assert.equal(waLink('', 'Hi'), null);
  assert.equal(waLink(undefined, 'Hi'), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd website && node --test lib/lead.test.js`
Expected: FAIL — `Cannot find module './lead.js'`.

Also **ask the user now** for the WhatsApp business number (digits with country code, e.g. `9198…`). If unanswered, ship `whatsapp.number: ''` (buttons self-hide). Prices are already confirmed: Starter ₹649/mo · Growth ₹1,999/mo · Enterprise custom.

- [ ] **Step 3: Implement lib/lead.js**

Create `website/lib/lead.js`:

```js
/** Lead + CTA plumbing shared by DemoForm, WhatsApp buttons, and CTA tracking. */

export function isValidIndianPhone(raw) {
  if (!raw) return false;
  const digits = String(raw).replace(/[^\d]/g, '').replace(/^91/, '');
  return /^[6-9]\d{9}$/.test(digits);
}

export function waLink(number, text) {
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function apiBase() {
  if (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'restrobomb.com' || host === 'www.restrobomb.com') {
      return 'https://app.restrobomb.com/api/v1';
    }
  }
  return 'http://localhost:5000/api/v1';
}

/** POST a lead. payload: { name, phone, city, segment, currentSoftware, sourcePage } */
export async function submitLead(payload) {
  const res = await fetch(`${apiBase()}/public/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, source: 'website_v3' }),
  });
  if (!res.ok) {
    let msg = 'Something went wrong. Please try again.';
    try { msg = (await res.json()).error || msg; } catch { /* keep default */ }
    throw new Error(msg);
  }
}

/** Fire a Plausible custom event if the script is loaded. Never throws. */
export function trackEvent(name, props) {
  try {
    if (typeof window !== 'undefined' && typeof window.plausible === 'function') {
      window.plausible(name, props ? { props } : undefined);
    }
  } catch { /* analytics must never break the page */ }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd website && node --test lib/lead.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Create data/stats.json with seed values**

Create `website/data/stats.json` (seed with conservative real values; Step 8's script refreshes them):

```json
{
  "outletsLive": 12,
  "ordersProcessed": 50000,
  "billsGenerated": 40000,
  "fetchedAt": "2026-07-18T00:00:00.000Z"
}
```

- [ ] **Step 6: Create data/site.js — every word of shared copy in one file**

Create `website/data/site.js`:

```js
import stats from './stats.json';

/** All copy + config for the revamped pages. Edit copy here, not in components. */
export const SITE = {
  claim: 'India’s first restaurant POS you can talk to.',
  whatsapp: {
    number: '', // digits incl. country code, e.g. '919876543210'. Empty = WhatsApp buttons hidden. ASK USER.
    prefill: 'Hi RestroBomb! I want a demo for my outlet.',
  },
  stats: [
    { label: 'outlets live', value: stats.outletsLive, suffix: '+' },
    { label: 'orders processed', value: stats.ordersProcessed, suffix: '+' },
    { label: 'bills generated', value: stats.billsGenerated, suffix: '+' },
  ],
  customers: [
    '9 Teas', 'K-Town', 'Kebabji', 'Suto', 'Hira', 'Zaatar', 'Vindhya', 'Sip & Kush',
  ],
  hero: {
    headline: 'India’s first restaurant POS you can talk to.',
    sub: 'Say it — order punched, KOT printed, kitchen fired. RestroBomb runs your whole restaurant: billing, QR ordering, kitchen screens, inventory and marketing. And now it listens.',
    command: 'Chotu, do chai aur ek vada pav — table 4',
    orderLines: [
      { name: 'Cutting Chai', qty: 2, price: 30 },
      { name: 'Vada Pav', qty: 1, price: 35 },
    ],
    ctaPrimary: 'Book a live demo',
    ctaSecondary: 'See how it works',
  },
  trustLine: 'Running live in Mumbai’s cafes and restaurants',
  osGrid: {
    title: 'Voice is just the beginning',
    sub: 'One system runs the whole operation — by voice, touch, or QR.',
    tiles: [
      { key: 'pos', title: 'Fast POS', desc: 'Counter billing with hotkeys. Punch an order in seconds, not taps.', href: '/for/cafes' },
      { key: 'qr', title: 'QR ordering', desc: 'Customers scan, order and track from their phone. No app installs.', href: '/features/qr-ordering' },
      { key: 'kds', title: 'Kitchen display', desc: 'Orders fire straight to a kitchen screen. No paper, no shouting.', href: '/features/kitchen-display' },
      { key: 'inventory', title: 'Live inventory', desc: 'Stock deducts per order. A dish that runs out turns itself off.', href: '/features/inventory' },
      { key: 'ai', title: 'AI insights', desc: 'Ask your restaurant anything — sales, dead hours, what to prep.', href: '/features/ai-engine' },
      { key: 'whatsapp', title: 'WhatsApp bills & marketing', desc: 'E-bills on WhatsApp, Google review nudges, repeat-customer offers.', href: '/features/analytics' },
    ],
  },
  howItWorks: {
    title: 'Switching is the easy part',
    steps: [
      { title: 'We set you up in a day', desc: 'Menu, QR codes, printers, staff logins — our team does it with you.' },
      { title: 'Staff learns it in an hour', desc: 'If they can use WhatsApp, they can use RestroBomb.' },
      { title: 'Run it your way', desc: 'Voice, touch, or QR — every order lands in one system, one report.' },
    ],
  },
  fork: {
    title: 'Built different for cafes and dine-ins',
    cafes: {
      title: 'I run a cafe / QSR / tea shop',
      pains: ['Queue billing is slow at rush hour', 'No idea what today actually made', 'Customers never come back'],
      href: '/for/cafes',
    },
    restaurants: {
      title: 'I run a dine-in restaurant',
      pains: ['Wrong orders reach the kitchen', 'Waiters run back and forth all night', 'Dishes sell after the stock is gone'],
      href: '/for/restaurants',
    },
  },
  pricingAnchor: {
    line: 'Plans from ₹649/month — less than a day of chai sales.',
    note: 'Exact quote on your demo call. No games.',
  },
  plans: [
    {
      key: 'starter', name: 'Starter', priceLine: 'from ₹649/mo',
      story: 'Get billing, QR menu and a Google-review booster — everything a counter needs to go digital.',
      bullets: ['Fast counter billing', 'QR menu + scan-to-order', 'WhatsApp e-bills', 'Google review nudges', 'Daily report on your phone'],
      cta: 'Book a demo', highlight: false,
    },
    {
      key: 'growth', name: 'Growth', priceLine: 'from ₹1,999/mo', badge: 'Most popular',
      story: 'The full OS: QR ordering, kitchen display, live inventory and AI insights.',
      bullets: ['Everything in Starter', 'Kitchen Display (KDS)', 'Inventory that auto-86s dishes', 'AI insights — ask your restaurant anything', 'Offers, repeat-customer marketing', 'Full analytics'],
      cta: 'Book a demo', highlight: true,
    },
    {
      key: 'enterprise', name: 'Enterprise', priceLine: 'Custom',
      story: 'Multi-branch, master reports, central menu — for 2 to 50 outlets.',
      bullets: ['Everything in Growth', 'Multi-branch dashboard', 'Master cash-register reports', 'Central menu control', 'Priority support'],
      cta: 'Book a demo', highlight: false,
    },
  ],
  finale: {
    title: 'Book a 15-minute demo.',
    sub: 'We’ll take an order by voice while you watch.',
  },
  demoForm: {
    outletTypes: [
      { value: 'cafe', label: 'Cafe / tea shop' },
      { value: 'qsr', label: 'QSR / counter service' },
      { value: 'restro', label: 'Dine-in restaurant' },
      { value: 'cloud_kitchen', label: 'Cloud kitchen' },
      { value: 'other', label: 'Something else' },
    ],
    softwareOptions: [
      { value: 'none', label: 'Pen & paper / none' },
      { value: 'petpooja', label: 'Petpooja' },
      { value: 'posist', label: 'POSist' },
      { value: 'dotpe', label: 'DotPe' },
      { value: 'other', label: 'Other' },
    ],
  },
};
```

- [ ] **Step 7: Append light-theme tokens to globals.css**

Append to the end of `website/app/globals.css` (do not touch existing content):

```css
/* ── Revamp (light) theme tokens — used only by components/site/* pages ── */
@theme {
  --color-paper: #fafaf8;
  --color-paper-raised: #ffffff;
  --color-ink: #111110;
  --color-ink-soft: #44443f;
  --color-ink-faint: #6b6b64;
  --color-line: #e5e5df;
  --color-accent: #f59e0b;        /* brand amber, carried over */
  --color-accent-strong: #d97706; /* hover / high-contrast on light bg */
}

/* Scroll-reveal used by components/site/Reveal.jsx */
.site-reveal { opacity: 0; transform: translateY(16px); transition: opacity 0.6s var(--ease-cinema), transform 0.6s var(--ease-cinema); }
.site-reveal.is-visible { opacity: 1; transform: none; }

/* Waveform bar pulse */
@keyframes wave-bounce {
  0%, 100% { transform: scaleY(0.3); }
  50% { transform: scaleY(1); }
}
.wave-bar { transform-origin: center; animation: wave-bounce 1.1s ease-in-out infinite; }

@media (prefers-reduced-motion: reduce) {
  .site-reveal { opacity: 1; transform: none; transition: none; }
  .wave-bar { animation: none; transform: scaleY(0.6); }
}
```

- [ ] **Step 8: Stats fetch script + package.json wiring**

Create `website/scripts/fetch-stats.mjs`:

```js
/**
 * Refresh data/stats.json from prod Mongo (READ-ONLY counts).
 * Usage: MONGODB_URI='mongodb+srv://…' npm run stats
 * Falls back to ../server/.env for MONGODB_URI if the env var is unset.
 */
import { MongoClient } from 'mongodb';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function getUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const env = readFileSync(resolve(here, '../../server/.env'), 'utf8');
  const m = env.match(/^MONGODB_URI=(.+)$/m);
  if (!m) throw new Error('MONGODB_URI not found in env or server/.env');
  return m[1].trim();
}

const client = new MongoClient(getUri());
await client.connect();
const db = client.db();
const [outletsLive, ordersProcessed, billsGenerated] = await Promise.all([
  db.collection('restaurants').countDocuments({ 'plan.isActive': true }),
  db.collection('orders').countDocuments({}),
  db.collection('orders').countDocuments({ status: { $in: ['served', 'delivered'] } }),
]);
const out = { outletsLive, ordersProcessed, billsGenerated, fetchedAt: new Date().toISOString() };
writeFileSync(resolve(here, '../data/stats.json'), JSON.stringify(out, null, 2) + '\n');
console.log('stats.json updated:', out);
await client.close();
```

In `website/package.json` add to `scripts`: `"stats": "node scripts/fetch-stats.mjs"` and `"test": "node --test lib/*.test.js"`, then run `cd website && npm install --save-dev mongodb`.

- [ ] **Step 9: Refresh stats from prod (read-only) and verify everything**

Run: `cd website && npm run stats` — expected: `stats.json updated: { outletsLive: <n>, … }` with real counts (read-only; allowed on prod).
Run: `cd website && npm test && npm run lint && npm run build`
Expected: tests PASS, lint clean, build succeeds (site unchanged visually so far).

- [ ] **Step 10: Commit**

```bash
git add website/app/globals.css website/data/site.js website/data/stats.json website/lib/lead.js website/lib/lead.test.js website/scripts/fetch-stats.mjs website/package.json website/package-lock.json
git commit -m "feat(website): revamp foundation — light tokens, site copy config, lead helpers, stats pipeline"
```

---

### Task 3: Site kit A — Reveal, Waveform, Button, SectionHeading, Nav, Footer, StickyDemoBar

**Files:**
- Create: `website/components/site/Reveal.jsx`
- Create: `website/components/site/Waveform.jsx`
- Create: `website/components/site/Button.jsx`
- Create: `website/components/site/SectionHeading.jsx`
- Create: `website/components/site/Nav.jsx`
- Create: `website/components/site/Footer.jsx`
- Create: `website/components/site/StickyDemoBar.jsx`
- Create: `website/components/site/icons.jsx`

**Interfaces:**
- Consumes: `SITE` from `data/site.js`, `waLink`/`trackEvent` from `lib/lead.js`, CSS classes from Task 2.
- Produces: `<Reveal>{children}</Reveal>` (IO-triggered fade-up, optional `delay` ms prop) · `<Waveform bars={n} className tone="accent"|"ink"|"paper" animate={bool}>` · `<Button href variant="primary"|"ghost"|"inverse" size="lg"|"md" track="cta_name">` (renders `next/link`, fires `trackEvent('cta_click', {cta: track})` on click) · `<SectionHeading eyebrow title sub align="center"|"left">` · `<SiteNav tone="dark"|"light">` (fixed header; Product dropdown → Voice `/#voice`, QR Ordering/Kitchen Display/Inventory/AI Engine/Analytics `/features/*`; links For Cafes `/for/cafes`, For Restaurants `/for/restaurants`, Pricing `/pricing`; primary button → `/book-demo`; mobile drawer) · `<SiteFooter>` (link columns incl. legacy pages: Compare `/vs/*`, Blog, FAQ, Glossary, ROI calculator, Privacy, Terms) · `<StickyDemoBar>` (mobile-only fixed bottom bar: "Book a Demo" → `/book-demo` + WhatsApp icon button when `SITE.whatsapp.number` set) · `icons.jsx` exports stroke-SVG components: `IconMic`, `IconQr`, `IconScreen`, `IconBox`, `IconSpark`, `IconChat`, `IconArrowRight`, `IconCheck`, `IconMenu`, `IconX`, `IconWhatsApp`, `IconPhone` — all `width/height 24`, `strokeWidth 1.5`, `fill="none"`, `stroke="currentColor"`.

- [ ] **Step 1: Create icons.jsx**

All icons follow this exact pattern (complete file — 12 exports; the remaining icons use the same wrapper with different paths, standard lucide-style geometry):

```jsx
const base = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' };

export function IconMic(props) {
  return (
    <svg {...base} {...props}>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
    </svg>
  );
}
export function IconArrowRight(props) {
  return (<svg {...base} {...props}><path d="M5 12h14M13 6l6 6-6 6" /></svg>);
}
export function IconCheck(props) {
  return (<svg {...base} {...props}><path d="M4.5 12.5l5 5 10-11" /></svg>);
}
export function IconMenu(props) {
  return (<svg {...base} {...props}><path d="M3 6h18M3 12h18M3 18h18" /></svg>);
}
export function IconX(props) {
  return (<svg {...base} {...props}><path d="M6 6l12 12M18 6L6 18" /></svg>);
}
export function IconQr(props) {
  return (<svg {...base} {...props}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h.01M20 17v.01M20 20v.01" /></svg>);
}
export function IconScreen(props) {
  return (<svg {...base} {...props}><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>);
}
export function IconBox(props) {
  return (<svg {...base} {...props}><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z" /><path d="M3 8l9 5 9-5M12 13v8" /></svg>);
}
export function IconSpark(props) {
  return (<svg {...base} {...props}><path d="M12 2l1.9 5.7L20 9.6l-5.4 3.3L15.8 19 12 15.6 8.2 19l1.2-6.1L4 9.6l6.1-1.9L12 2z" /></svg>);
}
export function IconChat(props) {
  return (<svg {...base} {...props}><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z" /></svg>);
}
export function IconWhatsApp(props) {
  return (<svg {...base} {...props}><path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z" /><path d="M8.8 9.2c.3 2.6 3.4 5.7 6 6l1.4-1.4-2-1.3-1 .7c-.9-.4-1.9-1.4-2.3-2.3l.7-1-1.3-2-1.5 1.3z" /></svg>);
}
export function IconPhone(props) {
  return (<svg {...base} {...props}><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>);
}
```

- [ ] **Step 2: Create Reveal.jsx and Waveform.jsx**

`website/components/site/Reveal.jsx`:

```jsx
'use client';
import { useEffect, useRef } from 'react';

export default function Reveal({ children, delay = 0, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.classList.add('is-visible');
          io.disconnect();
        }
      },
      { threshold: 0.15 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={`site-reveal ${className}`} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </div>
  );
}
```

`website/components/site/Waveform.jsx` (pure CSS animation, works in server components):

```jsx
const TONES = { accent: 'bg-accent', ink: 'bg-ink', paper: 'bg-paper' };

export default function Waveform({ bars = 24, tone = 'accent', animate = true, className = '' }) {
  return (
    <div aria-hidden className={`flex items-center gap-[3px] h-8 ${className}`}>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className={`${TONES[tone]} ${animate ? 'wave-bar' : ''} w-[3px] rounded-full`}
          style={{ height: `${30 + 60 * Math.abs(Math.sin((i * 2.4) + 1))}%`, animationDelay: `${(i % 8) * 90}ms` }}
        />
      ))}
    </div>
  );
}
```

- [ ] **Step 3: Create Button.jsx and SectionHeading.jsx**

`website/components/site/Button.jsx`:

```jsx
'use client';
import Link from 'next/link';
import { trackEvent } from '../../lib/lead';

const VARIANTS = {
  primary: 'bg-accent text-ink hover:bg-accent-strong hover:text-paper',
  ghost: 'border border-line text-ink hover:border-ink',
  inverse: 'bg-paper text-ink hover:bg-accent',
};
const SIZES = { lg: 'px-7 py-3.5 text-base', md: 'px-5 py-2.5 text-sm' };

export default function Button({ href, variant = 'primary', size = 'lg', track, className = '', children, ...rest }) {
  return (
    <Link
      href={href}
      onClick={track ? () => trackEvent('cta_click', { cta: track }) : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  );
}
```

`website/components/site/SectionHeading.jsx`:

```jsx
export default function SectionHeading({ eyebrow, title, sub, align = 'center' }) {
  const alignCls = align === 'center' ? 'text-center mx-auto' : 'text-left';
  return (
    <div className={`max-w-2xl ${alignCls} mb-12 md:mb-16`}>
      {eyebrow && <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-accent-strong">{eyebrow}</p>}
      <h2 className="font-heading text-3xl md:text-5xl font-bold text-ink tracking-tight">{title}</h2>
      {sub && <p className="mt-4 text-lg text-ink-faint">{sub}</p>}
    </div>
  );
}
```

(`font-heading` resolves to Instrument Sans via the existing `--font-heading` variable; body inherits DM Sans. Anton is not used by the new kit.)

- [ ] **Step 4: Create Nav.jsx, Footer.jsx, StickyDemoBar.jsx**

`website/components/site/Nav.jsx` — client component, `tone="light"` default (`bg-paper/90` header, ink text) and `tone="dark"` (`bg-ink/90`, paper text) for dark-hero pages. Structure mirrors the legacy `components/Nav.jsx` drawer pattern but with these links and no framer-motion (CSS transition drawer):

```jsx
'use client';
import Link from 'next/link';
import { useState } from 'react';
import { IconMenu, IconX } from './icons';

const PRODUCT_LINKS = [
  { href: '/#voice', label: 'Voice' },
  { href: '/features/qr-ordering', label: 'QR Ordering' },
  { href: '/features/kitchen-display', label: 'Kitchen Display' },
  { href: '/features/inventory', label: 'Inventory' },
  { href: '/features/ai-engine', label: 'AI Engine' },
  { href: '/features/analytics', label: 'Analytics' },
];
const TOP_LINKS = [
  { href: '/for/cafes', label: 'For Cafes' },
  { href: '/for/restaurants', label: 'For Restaurants' },
  { href: '/pricing', label: 'Pricing' },
];

export default function SiteNav({ tone = 'light' }) {
  const [open, setOpen] = useState(false);
  const dark = tone === 'dark';
  const bar = dark ? 'bg-ink/90 text-paper border-white/10' : 'bg-paper/90 text-ink border-line';
  const drop = dark ? 'bg-ink border-white/10' : 'bg-paper-raised border-line';
  const linkHover = dark ? 'hover:text-accent' : 'hover:text-accent-strong';

  return (
    <>
      <header className={`fixed top-0 inset-x-0 z-50 h-16 backdrop-blur border-b ${bar}`}>
        <nav className="mx-auto max-w-7xl h-full px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo-mark.svg" alt="RestroBomb" className="h-8 w-8" />
            <span className="font-heading font-bold tracking-wide text-lg hidden sm:inline">RestroBomb</span>
          </Link>
          <ul className="hidden md:flex items-center gap-7 text-sm">
            <li className="group relative">
              <button className={linkHover}>Product</button>
              <div className={`absolute top-full left-0 mt-2 w-56 rounded-lg border py-1 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all ${drop}`}>
                {PRODUCT_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} className={`block px-4 py-2 ${linkHover}`}>{l.label}</Link>
                ))}
              </div>
            </li>
            {TOP_LINKS.map((l) => (
              <li key={l.href}><Link href={l.href} className={linkHover}>{l.label}</Link></li>
            ))}
          </ul>
          <Link href="/book-demo" className="hidden md:inline-flex items-center px-4 py-2 rounded-lg bg-accent text-ink font-semibold text-sm hover:bg-accent-strong hover:text-paper transition-colors">
            Book a Demo
          </Link>
          <button onClick={() => setOpen(true)} className="md:hidden p-2" aria-label="Open menu"><IconMenu /></button>
        </nav>
      </header>

      {open && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-0 bottom-0 w-[85%] max-w-sm bg-paper text-ink p-6 flex flex-col">
            <button onClick={() => setOpen(false)} className="self-end p-2" aria-label="Close menu"><IconX /></button>
            <div className="flex-1 mt-6 space-y-1">
              {[...TOP_LINKS, ...PRODUCT_LINKS].map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block px-3 py-3 rounded-md hover:bg-line/50">{l.label}</Link>
              ))}
            </div>
            <Link href="/book-demo" onClick={() => setOpen(false)} className="block text-center px-4 py-3 rounded-lg bg-accent text-ink font-semibold">Book a Demo</Link>
          </div>
        </div>
      )}
    </>
  );
}
```

`website/components/site/Footer.jsx` — server component, `bg-ink text-paper`, four link columns (Product: the five feature pages + Voice anchor; Solutions: `/for/cafes`, `/for/restaurants`, `/pricing`, `/book-demo`; Compare: `/vs/petpooja`, `/vs/dotpe`, `/vs/posist`; Resources: `/blog`, `/faq`, `/glossary`, `/roi-calculator`, `/privacy`, `/terms`), the claim line under the wordmark, and a bottom row `© 2026 RestroBomb · Made in Mumbai`.

`website/components/site/StickyDemoBar.jsx`:

```jsx
import Button from './Button';
import { SITE } from '../../data/site';
import { waLink } from '../../lib/lead';
import { IconWhatsApp } from './icons';

export default function StickyDemoBar({ sourcePage }) {
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);
  return (
    <div className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-paper/95 backdrop-blur border-t border-line p-3 flex gap-2">
      <Button href="/book-demo" track={`sticky_${sourcePage}`} className="flex-1">Book a Demo</Button>
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp"
           className="inline-flex items-center justify-center w-12 rounded-lg border border-line text-ink">
          <IconWhatsApp />
        </a>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Verify build + lint**

Run: `cd website && npm run lint && npm run build`
Expected: clean (components not yet imported by any page — lint confirms syntax; build confirms no module errors).

- [ ] **Step 6: Commit**

```bash
git add website/components/site/
git commit -m "feat(website): site kit A — nav, footer, buttons, waveform, reveal, icons, sticky bar"
```

---

### Task 4: Site kit B — LogoBar, StatCounter, DeviceFrame, SegmentCard, PlanCard, Faq

**Files:**
- Create: `website/components/site/LogoBar.jsx`
- Create: `website/components/site/StatCounter.jsx`
- Create: `website/components/site/DeviceFrame.jsx`
- Create: `website/components/site/SegmentCard.jsx`
- Create: `website/components/site/PlanCard.jsx`
- Create: `website/components/site/Faq.jsx`

**Interfaces:**
- Consumes: `SITE` from `data/site.js`, kit A components/icons.
- Produces: `<LogoBar />` (renders `SITE.trustLine` + `SITE.customers` as styled wordmarks — text-based, uppercase tracking, `text-ink-faint`, no image assets needed) · `<StatCounter value suffix label />` (client component; counts 0→value over ~1.2s on IO-visible; renders final value directly under reduced motion; tabular-nums) · `<DeviceFrame kind="tablet"|"phone"|"tv" caption>{children}</DeviceFrame>` (rounded bezel `bg-ink` frame with inner `bg-paper-raised` screen area; children = any JSX, so mock UIs or `<img>` screenshots both work) · `<SegmentCard title pains href />` (large card, pains list with `IconX`-style pain markers flipping to `IconCheck` styling, arrow CTA) · `<PlanCard plan={SITE.plans[i]} />` (highlight ring for `plan.highlight`, badge, bullets with `IconCheck`, `Button` → `/book-demo` with `track={'plan_'+plan.key}`) · `<Faq items={[{q,a}]} />` (native `<details>/<summary>` accordion — no JS state).

- [ ] **Step 1: Create StatCounter.jsx** (the one non-trivial component — full code)

```jsx
'use client';
import { useEffect, useRef, useState } from 'react';

export default function StatCounter({ value, suffix = '', label }) {
  const ref = useRef(null);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { setDisplay(value); return; }
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min((now - start) / 1200, 1);
        setDisplay(Math.round(value * (1 - Math.pow(1 - t, 3)))); // ease-out cubic
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, [value]);

  return (
    <div ref={ref} className="text-center">
      <div className="font-heading text-4xl md:text-5xl font-bold text-ink tabular-nums">
        {display.toLocaleString('en-IN')}{suffix}
      </div>
      <div className="mt-1 text-sm uppercase tracking-widest text-ink-faint">{label}</div>
    </div>
  );
}
```

- [ ] **Step 2: Create the five remaining components**

Write `LogoBar.jsx`, `DeviceFrame.jsx`, `SegmentCard.jsx`, `PlanCard.jsx`, `Faq.jsx` per the Interfaces block above. Rules: server components (no `'use client'` — none needs state); `Faq` uses `<details className="group border-b border-line py-4">` with `<summary className="cursor-pointer list-none flex justify-between …">` and a chevron SVG rotated via `group-open:rotate-180`; `SegmentCard` pain rows use a small 16px stroke-cross SVG in `text-ink-faint`, and the card hover raises a shadow + moves `IconArrowRight` right; `PlanCard` highlight = `ring-2 ring-accent` + badge pill top-right. Every list check is `IconCheck` at 16px in `text-accent-strong`.

- [ ] **Step 3: Verify + commit**

Run: `cd website && npm run lint && npm run build` — expected clean.

```bash
git add website/components/site/
git commit -m "feat(website): site kit B — logo bar, counters, device frame, segment/plan cards, faq"
```

---

### Task 5: DemoForm + /book-demo page

**Files:**
- Create: `website/components/site/DemoForm.jsx`
- Create: `website/app/book-demo/page.js`

**Interfaces:**
- Consumes: `submitLead`, `isValidIndianPhone`, `waLink`, `trackEvent` from `lib/lead.js`; `SITE.demoForm`, `SITE.whatsapp`; kit components.
- Produces: `<DemoForm sourcePage="book_demo" tone="light"|"dark" />` — reused verbatim by home finale (Task 6). Fields: name (required), phone (required, validated with `isValidIndianPhone`), city, outlet type (segment buttons → enum values from `SITE.demoForm.outletTypes`), current software (select, optional). Submits `{ name, phone, city, segment, currentSoftware, sourcePage }` via `submitLead`; fires `trackEvent('lead_submitted', { sourcePage })` on success. Success state: headline "Done — we'll call you today." + WhatsApp button when configured.

- [ ] **Step 1: Create DemoForm.jsx**

```jsx
'use client';
import { useState } from 'react';
import { SITE } from '../../data/site';
import { submitLead, isValidIndianPhone, waLink, trackEvent } from '../../lib/lead';
import { IconWhatsApp, IconCheck } from './icons';

export default function DemoForm({ sourcePage, tone = 'light' }) {
  const [form, setForm] = useState({ name: '', phone: '', city: '', segment: 'cafe', currentSoftware: '' });
  const [state, setState] = useState({ loading: false, error: '', done: false });
  const dark = tone === 'dark';
  const input = `w-full rounded-lg border px-4 py-3 outline-none transition-colors focus:border-accent ${
    dark ? 'bg-white/5 border-white/15 text-paper placeholder-white/40' : 'bg-paper-raised border-line text-ink placeholder-ink-faint'
  }`;
  const label = `mb-1.5 block text-sm font-medium ${dark ? 'text-paper/80' : 'text-ink-soft'}`;
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);

  async function onSubmit(e) {
    e.preventDefault();
    if (!form.name.trim()) return setState((s) => ({ ...s, error: 'Please tell us your name.' }));
    if (!isValidIndianPhone(form.phone)) return setState((s) => ({ ...s, error: 'Please enter a valid 10-digit mobile number.' }));
    setState({ loading: true, error: '', done: false });
    try {
      await submitLead({
        name: form.name.trim(),
        phone: form.phone.trim(),
        city: form.city.trim() || undefined,
        segment: form.segment,
        currentSoftware: form.currentSoftware || undefined,
        sourcePage,
      });
      trackEvent('lead_submitted', { sourcePage });
      setState({ loading: false, error: '', done: true });
    } catch (err) {
      setState({ loading: false, error: err.message, done: false });
    }
  }

  if (state.done) {
    return (
      <div className="text-center py-10">
        <span className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full ${dark ? 'bg-accent/20 text-accent' : 'bg-accent/15 text-accent-strong'}`}>
          <IconCheck width={32} height={32} />
        </span>
        <h3 className={`text-2xl font-bold ${dark ? 'text-paper' : 'text-ink'}`}>Done &mdash; we&rsquo;ll call you today.</h3>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer"
             onClick={() => trackEvent('whatsapp_click', { sourcePage })}
             className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#25D366] px-6 py-3 font-semibold text-ink">
            <IconWhatsApp /> Can&rsquo;t wait? WhatsApp us now
          </a>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {state.error && <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-500">{state.error}</div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className={label}>Your name</label><input className={input} value={form.name} onChange={set('name')} placeholder="Ramesh Shah" /></div>
        <div><label className={label}>Mobile number</label><input className={input} type="tel" value={form.phone} onChange={set('phone')} placeholder="98765 43210" /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className={label}>City</label><input className={input} value={form.city} onChange={set('city')} placeholder="Mumbai" /></div>
        <div>
          <label className={label}>Currently using</label>
          <select className={input} value={form.currentSoftware} onChange={set('currentSoftware')}>
            <option value="">Select (optional)</option>
            {SITE.demoForm.softwareOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className={label}>I run a</label>
        <div className="flex flex-wrap gap-2">
          {SITE.demoForm.outletTypes.map((o) => (
            <button type="button" key={o.value} onClick={() => setForm((p) => ({ ...p, segment: o.value }))}
              className={`rounded-full border px-4 py-2 text-sm transition-colors ${
                form.segment === o.value ? 'border-accent bg-accent/15 font-semibold ' + (dark ? 'text-accent' : 'text-accent-strong')
                : dark ? 'border-white/15 text-paper/80' : 'border-line text-ink-soft'
              }`}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <button type="submit" disabled={state.loading}
        className="w-full rounded-lg bg-accent py-4 text-lg font-semibold text-ink transition-colors hover:bg-accent-strong hover:text-paper disabled:opacity-60">
        {state.loading ? 'Booking…' : 'Book my demo'}
      </button>
      <p className={`text-center text-xs ${dark ? 'text-paper/50' : 'text-ink-faint'}`}>15 minutes. No obligation. We call the same day.</p>
    </form>
  );
}
```

- [ ] **Step 2: Create app/book-demo/page.js**

Server component: `metadata` export (`title: 'Book a Demo'`, description "15 minutes. We'll take an order by voice while you watch. Book a free RestroBomb demo for your cafe or restaurant."), then `<SiteNav tone="light" />`, a two-column section (left: `SITE.finale.title` + `SITE.finale.sub` as h1/sub, three `IconCheck` reassurance bullets — "Live voice order during the call", "Pricing quote on the spot", "No obligation, no card"; right: `<DemoForm sourcePage="book_demo" />` in a `bg-paper-raised border border-line rounded-2xl p-6 md:p-8` card), `<SiteFooter />`. Page root: `<main className="bg-paper text-ink min-h-screen pt-16">`. Add a `WhatsApp us instead` link under the form when `waLink(...)` is non-null.

- [ ] **Step 3: Verify live against local server**

Run: `cd website && npm run dev` and `cd server && npm run dev` (separate shells). Open `http://localhost:3000/book-demo`, submit with name "Test Lead", phone `9876543210`, outlet type Cafe.
Expected: success state renders; server logs `POST /api/v1/public/leads 201`; the Lead doc in Mongo has `source: 'website_v3'`, `sourcePage: 'book_demo'`, `segment: 'cafe'`. Also verify invalid phone `12345` shows the inline error and no request fires.

- [ ] **Step 4: Commit**

```bash
git add website/components/site/DemoForm.jsx website/app/book-demo/
git commit -m "feat(website): DemoForm + /book-demo conversion page"
```

---

### Task 6: New home page (scrollytelling deleted)

**Files:**
- Delete: `website/app/(home)/` (entire directory), `website/components/scrollytelling/` (entire directory)
- Create: `website/components/site/VoiceHero.jsx`
- Modify: `website/app/page.js` (full rewrite)

**Interfaces:**
- Consumes: everything from Tasks 2–5.
- Produces: `/` renders: VoiceHero (dark) → LogoBar + StatCounters → OS grid (`id="voice"`) → How it works → Segment fork → Pricing anchor → Finale (dark, embeds `<DemoForm sourcePage="home_finale" tone="dark" />`) → SiteFooter → StickyDemoBar. Exports page `metadata` (title = claim).

- [ ] **Step 1: Delete the scrollytelling home**

```bash
git rm -r website/app/\(home\) website/components/scrollytelling
```

(`app/page.js` is rewritten next step, so the site stays buildable within this task.)

- [ ] **Step 2: Create VoiceHero.jsx**

Client component. Dark band (`bg-ink text-paper`), two columns on `lg`. Left: h1 `SITE.hero.headline` (font-heading, `clamp` via `text-4xl md:text-6xl`), `SITE.hero.sub`, `Button href="/book-demo" track="home_hero"` + ghost-inverse anchor button `href="#voice"`. Right: a mock POS card inside `<DeviceFrame kind="tablet">` that loops a 4-phase CSS/JS animation (phase state via `useEffect` + `setInterval` 1400ms, paused under reduced motion — render all phases complete instead):

1. command bubble types out `SITE.hero.command` (CSS `steps()` typewriter on a `overflow-hidden whitespace-nowrap` span),
2. `<Waveform tone="accent" bars={18} />` fades in beside a mic icon,
3. `SITE.hero.orderLines` rows slide in one by one (`translate-y` + opacity, staggered `transition-delay`), each `name ×qty ₹price`,
4. a "KOT sent to kitchen" pill with `IconCheck` pops in; hold, then loop back to 1.

Implementation detail: one `phase` state 0–3; each element gets `data-active={phase >= n}` and CSS classes toggle on it. Below the frame: caption `Live at Sip & Kush, Mumbai — watch it in your demo.` in `text-paper/50 text-sm`.

- [ ] **Step 3: Rewrite app/page.js**

Full structure (server component; every block wrapped in `<Reveal>` except the hero):

```jsx
import { SITE } from '../data/site';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import VoiceHero from '../components/site/VoiceHero';
import Reveal from '../components/site/Reveal';
import Waveform from '../components/site/Waveform';
import SectionHeading from '../components/site/SectionHeading';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import LogoBar from '../components/site/LogoBar';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';
import { IconMic, IconQr, IconScreen, IconBox, IconSpark, IconChat, IconArrowRight } from '../components/site/icons';

export const metadata = {
  title: 'RestroBomb — India’s First Restaurant POS You Can Talk To',
  description: 'Voice-operated POS, QR ordering, kitchen display, inventory and AI — one system for cafes, QSRs and restaurants. Live in Mumbai. Book a 15-minute demo.',
  alternates: { canonical: '/' },
};

const TILE_ICONS = { pos: IconMic, qr: IconQr, kds: IconScreen, inventory: IconBox, ai: IconSpark, whatsapp: IconChat };

export default function Home() {
  return (
    <main className="bg-paper text-ink">
      <SiteNav tone="dark" />
      <VoiceHero />

      <section className="py-16 border-b border-line">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><LogoBar /></Reveal>
          <Reveal delay={100}>
            <div className="mt-12 grid grid-cols-3 gap-6">
              {SITE.stats.map((s) => <StatCounter key={s.label} {...s} />)}
            </div>
          </Reveal>
        </div>
      </section>

      <section id="voice" className="py-24 scroll-mt-16">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading eyebrow="The full OS" title={SITE.osGrid.title} sub={SITE.osGrid.sub} /></Reveal>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SITE.osGrid.tiles.map((t, i) => {
              const Icon = TILE_ICONS[t.key];
              return (
                <Reveal key={t.key} delay={i * 80}>
                  <a href={t.href} className="group block h-full rounded-2xl border border-line bg-paper-raised p-6 transition-shadow hover:shadow-lg">
                    <Icon className="text-accent-strong" />
                    <h3 className="mt-4 font-heading text-xl font-bold">{t.title}</h3>
                    <p className="mt-2 text-ink-faint">{t.desc}</p>
                    <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-accent-strong">
                      Learn more <IconArrowRight width={16} height={16} className="transition-transform group-hover:translate-x-1" />
                    </span>
                  </a>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <section className="py-24 bg-paper-raised border-y border-line">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.howItWorks.title} /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div className="flex gap-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent font-heading font-bold text-ink">{i + 1}</span>
                  <div><h3 className="font-heading text-lg font-bold">{s.title}</h3><p className="mt-1 text-ink-faint">{s.desc}</p></div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="py-24">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.fork.title} /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...SITE.fork.cafes} /></Reveal>
            <Reveal delay={120}><SegmentCard {...SITE.fork.restaurants} /></Reveal>
          </div>
        </div>
      </section>

      <section className="py-20 text-center border-t border-line">
        <div className="mx-auto max-w-3xl px-6">
          <Reveal>
            <Waveform className="mx-auto mb-6 justify-center" animate={false} />
            <p className="font-heading text-2xl md:text-3xl font-bold">{SITE.pricingAnchor.line}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">See pricing</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="bg-ink py-24 text-paper">
        <div className="mx-auto max-w-2xl px-6">
          <Reveal>
            <h2 className="text-center font-heading text-3xl md:text-5xl font-bold">{SITE.finale.title}</h2>
            <p className="mt-3 mb-10 text-center text-lg text-paper/70">{SITE.finale.sub}</p>
          </Reveal>
          <DemoForm sourcePage="home_finale" tone="dark" />
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
```

- [ ] **Step 4: Verify**

Run: `cd website && npm run lint && npm run build && npm run dev` — open `http://localhost:3000/`:
- hero animation loops through all 4 phases; no horizontal scroll on 375px width; counters tick up on scroll; all CTAs land on `/book-demo`; legacy pages (`/pricing`, `/features/qr-ordering`, `/blog`) still render with the old design.
Expected: build clean; note bundle drop vs. before (scrollytelling gone).

- [ ] **Step 5: Commit**

```bash
git add -A website/app website/components
git commit -m "feat(website): voice-first home page; delete scrollytelling"
```

---

### Task 7: Segment pages — /for/cafes and /for/restaurants

**Files:**
- Create: `website/data/segments.js`
- Create: `website/components/site/SegmentPage.jsx`
- Create: `website/app/for/cafes/page.js`
- Create: `website/app/for/restaurants/page.js`

**Interfaces:**
- Consumes: kit + `SITE` + `faqPageSchema`/`jsonLd` from `lib/seo/schema.js`.
- Produces: `SEGMENTS.cafes` / `SEGMENTS.restaurants` objects with shape `{ slug, sourcePage, meta: {title, description}, hero: {headline, sub}, pains: [{pain, answer}×3], walkthrough: {title, steps: [{title, desc}×5]}, voice: {title, sub, commands: [string×3]}, proof: {title, body, logos: [names]}, pricingNote, faqs: [{q, a}×6] }`. `<SegmentPage data={...} />` renders the full template: SiteNav(light) → hero (light, h1 + sub + demo Button + Waveform divider) → pains (3 cards, pain in strike-through-styled `text-ink-faint` with cross icon, answer bold beneath with check icon) → walkthrough (numbered vertical steps, alternating `DeviceFrame` mock panels) → voice section (dark band: `IconMic`, animated `Waveform`, commands as chat bubbles in Hinglish) → proof (`LogoBar` subset + `StatCounter` row + one bold quote-style line) → pricing anchor (`SITE.pricingAnchor` + segment `pricingNote`) → demo band (`DemoForm sourcePage={data.sourcePage}` light card) → `<Faq items={data.faqs} />` with `faqPageSchema` JSON-LD script → SiteFooter → StickyDemoBar.

- [ ] **Step 1: Write data/segments.js with the full copy**

Cafes content (exact copy): hero `Bill faster than your barista can say ‘anything else?’` / sub `Fast POS built for the counter: hotkeys, WhatsApp e-bills, cash register and a daily report on your phone. From ₹649/month.`; pains→answers: (`Queue billing is slow at rush hour` → `Hotkey POS punches an order in under 5 seconds — by touch or by voice`), (`No idea what today actually made` → `Daily report on your phone: sales, expenses, cash drawer, top items`), (`Customers never come back` → `WhatsApp e-bills, Google-review nudges and repeat-customer offers built in`); walkthrough 5 steps (hotkey billing → customer capture → WhatsApp e-bill → cash register & expenses → today's report); voice commands: `‘Chotu, do chai ek vada pav’`, `‘Chotu, bill settle karo — UPI’`, `‘Chotu, aaj ka sale kitna hua?’`; proof: title `9 Teas runs 4 branches on RestroBomb`, body one factual sentence + logos `['9 Teas', 'K-Town', 'Suto', 'Hira', 'Sip & Kush']`; pricingNote about Marketing Kit inclusions; 6 FAQs (hardware? works offline-ish/internet drops? Hinglish? switching from Petpooja? printer support? staff training?) — write full 2–3 sentence answers, each ending with a factual reassurance, no banned words.

Restaurants content: hero `Every table, every order, every plate — under control.` / sub `QR ordering without app installs, kitchen display, live table map and inventory that turns off a dish the moment stock dies.`; pains→answers: (`Wrong orders reach the kitchen` → `Customers order from their own phone — the kitchen sees exactly what they typed`), (`Waiters run back and forth all night` → `Orders fire straight to the kitchen screen; waiters serve, not shuttle`), (`Dishes sell after the stock is gone` → `Live inventory auto-86s a dish the moment ingredients run out`); walkthrough 5 steps (scan table QR → order+track on phone → KDS fires ticket → inventory deducts/auto-86 → owner watches live from anywhere); voice commands: `‘Chotu, table 4 settle karo’`, `‘Chotu, paneer tikka out of stock’`, `‘Chotu, kitchen mein kya pending hai?’`; proof: logos `['Kebabji', 'K-Town', 'Zaatar', 'Vindhya']` + body line; pricingNote `QR ordering, KDS and inventory are plan-tier features — we’ll size the right plan on your demo call.`; 6 FAQs (QR ordering without app?, table QR security, KDS hardware, GST bills, multi-floor/table map, internet drops).

- [ ] **Step 2: Build SegmentPage.jsx template + the two thin pages**

`app/for/cafes/page.js`:

```jsx
import SegmentPage from '../../../components/site/SegmentPage';
import { SEGMENTS } from '../../../data/segments';

export const metadata = {
  title: 'Cafe & QSR Billing Software with Voice POS',
  description: 'Fast counter POS for cafes, tea shops and QSRs: hotkey billing, voice orders, WhatsApp e-bills, cash register and daily reports. From ₹649/month. Book a demo.',
  alternates: { canonical: '/for/cafes' },
};

export default function Page() {
  return <SegmentPage data={SEGMENTS.cafes} />;
}
```

`app/for/restaurants/page.js` mirrors it with `SEGMENTS.restaurants` and metadata title `QR Ordering, KDS & Voice POS for Restaurants` / matching description. `SegmentPage.jsx` renders the template per the Interfaces block, embedding `<script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(faqPageSchema(data.faqs.map(f => ({question: f.q, answer: f.a}))))} />`.

- [ ] **Step 3: Verify**

Run: `cd website && npm run lint && npm run build`, then in dev open `/for/cafes` and `/for/restaurants`:
- both render the full template with distinct copy; FAQ accordions toggle; JSON-LD script present in page source (`view-source` grep `FAQPage`); DemoForm submits with `sourcePage: 'for_cafes'` / `'for_restaurants'` (check server log/Mongo).

- [ ] **Step 4: Commit**

```bash
git add website/data/segments.js website/components/site/SegmentPage.jsx website/app/for/
git commit -m "feat(website): /for/cafes and /for/restaurants segment funnels"
```

---

### Task 8: Pricing page rebuild

**Files:**
- Modify: `website/app/pricing/page.js` (full rewrite)
- Modify: `website/app/pricing/layout.js` (keep; update metadata title/description to `Pricing — Plans from ₹649/month` / anchor-style description)
- Create: `website/data/page-faqs-pricing.js` (or extend existing `data/page-faqs.js` if it already exports per-page FAQ arrays — check first and follow its pattern)

**Interfaces:**
- Consumes: `SITE.plans`, `PlanCard`, kit, `faqPageSchema`.
- Produces: `/pricing` = SiteNav(light) → h1 `Simple plans. Exact quote on your call.` + `SITE.pricingAnchor.note` → 3 `PlanCard`s → compare table → honesty line → FAQ (6 items, schema'd) → demo band (`DemoForm sourcePage="pricing"`) → SiteFooter → StickyDemoBar.

- [ ] **Step 1: Rewrite pricing page**

Compare table: semantic `<table>` inside `overflow-x-auto` wrapper, ≤12 rows: Counter billing / QR menu / WhatsApp e-bills / Google review nudges / Voice ordering / KDS / Live inventory / AI insights / Offers & marketing / Analytics / Multi-branch / Priority support. Cells: `IconCheck` (text-accent-strong) or an em-dash in `text-ink-faint`. Starter/Growth/Enterprise columns. Header sticky on mobile scroll not required. FAQs: hidden charges?, hardware cost?, can I switch from Petpooja mid-year?, annual vs monthly?, what counts as a branch?, is voice extra? — full written answers. Honesty line verbatim: `Final price depends on outlets and hardware — you’ll get an exact quote on the call, no games.` The old `data/pricing.js` stays (legacy pages may import it) but `/pricing` no longer renders CAFE_PLANS/RESTRO_PLANS directly — note: the old pricing page's emoji feature strings ("📊 Full analytics…") must NOT appear anywhere on the new page.

- [ ] **Step 2: Verify + commit**

Run: `cd website && npm run lint && npm run build`; open `/pricing` in dev — three cards, table scrolls horizontally at 375px without page-level overflow, all CTAs → `/book-demo`.

```bash
git add website/app/pricing/ website/data/
git commit -m "feat(website): pricing page — value-story cards, compare table, demo funnel"
```

---

### Task 9: Legacy funnel alignment + dead code removal

**Files:**
- Modify: `website/components/Nav.jsx` (legacy — link updates only)
- Modify: `website/app/layout.js` (root metadata rewrite)
- Modify: `website/app/globals.css` (delete Lenis + scene-only CSS)
- Modify: `website/package.json` (remove `lenis`, `scrolly-video`)
- Delete: any now-orphaned scrollytelling leftovers

**Interfaces:**
- Produces: legacy pages' Nav now sends "Book Demo" to `/book-demo` and includes For Cafes / For Restaurants links; root metadata carries the claim.

- [ ] **Step 1: Update legacy Nav.jsx**

In `website/components/Nav.jsx`: change `const ctaHref = variant === "transparent" ? "#finale" : "#";` to `const ctaHref = "/book-demo";` and add to the desktop `<ul>` (after Features dropdown) + mobile drawer: `<li><Link href="/for/cafes" …>For Cafes</Link></li>` and `<li><Link href="/for/restaurants" …>For Restaurants</Link></li>` using the same classes as the existing Pricing link.

- [ ] **Step 2: Rewrite root metadata in app/layout.js**

Replace `metadata.title.default` with `RestroBomb — India’s First Restaurant POS You Can Talk To | Billing, QR Ordering & KDS`, `metadata.description` with `Voice-operated POS, QR scan-to-order, kitchen display, inventory and AI insights — one system for cafes, QSRs and restaurants across India. Plans from ₹649/month. Book a 15-minute demo.`, and mirror both into `openGraph` and `twitter`. Add `'voice POS India'` and `'voice ordering restaurant software'` to `keywords`. Keep fonts, SegmentProvider, and Plausible script untouched.

- [ ] **Step 3: Remove dead deps + CSS**

```bash
cd website && npm uninstall lenis scrolly-video
```

Then run `grep -rn "lenis\|scrolly-video\|scene-section\|particles" app components lib data --include=*.js --include=*.jsx -il` — expected: only `app/globals.css`. Delete from `globals.css`: the `.particles*` blocks + keyframes (`rainFall`, `steamDrift`, `dustFloat`, `lampFlicker`, `steamRise`), `.scene-section` rule + its comments, all `html.lenis` / `.lenis*` rules, and the body comment about scrollytelling sticky. Keep: tokens, `bounce-down`/`.scroll-chevron` and `fadeUp`/`.animate-fade-up` **only if** grep shows legacy components still use them (`grep -rn "scroll-chevron\|animate-fade-up" app components`) — delete if unused.

- [ ] **Step 4: Verify + commit**

Run: `cd website && npm run lint && npm run build` — expected clean, smaller build. Spot-check `/features/qr-ordering` and `/vs/petpooja` in dev: styling unchanged, nav shows new links.

```bash
git add -A website
git commit -m "chore(website): drop lenis/scrolly-video + scene CSS; legacy nav routes to /book-demo; voice claim in root metadata"
```

---

### Task 10: SEO — schema, sitemap, OG images

**Files:**
- Modify: `website/lib/seo/schema.js` (update org/software descriptions)
- Modify: `website/app/sitemap.js`
- Create: `website/lib/og.jsx`
- Create: `website/app/opengraph-image.js`, `website/app/for/cafes/opengraph-image.js`, `website/app/for/restaurants/opengraph-image.js`, `website/app/pricing/opengraph-image.js`, `website/app/book-demo/opengraph-image.js`
- Modify: `website/app/page.js` (inject org/website/software JSON-LD — check whether the old home injected these via `StructuredData.jsx`; if `app/layout.js` already does, skip the page-level injection)

**Interfaces:**
- Produces: `renderOg({ title, sub })` in `lib/og.jsx` returns an `ImageResponse` (1200×630, ink background, amber waveform bars strip, white title ≤2 lines, RestroBomb wordmark text bottom-left) used by every `opengraph-image.js`.

- [ ] **Step 1: Update schema descriptions**

In `lib/seo/schema.js`: `organizationSchema().description` → `India’s first restaurant POS you can talk to — voice-operated billing, QR scan-to-order, kitchen display, inventory and AI insights. Plans from ₹649/month.`; same sentence into `softwareApplicationSchema().description`. Also update softwareApplicationSchema offers lowPrice to "649".

- [ ] **Step 2: Sitemap**

In `app/sitemap.js` `staticRoutes`, add after the `/` entry:

```js
    { path: '/for/cafes', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/for/restaurants', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/book-demo', priority: 0.9, changeFrequency: 'monthly' },
```

and change `LAUNCH` handling for these three to `new Date('2026-07-18')` (add a `lastModified` per-route override field: `{ path, priority, changeFrequency, lastModified }`, defaulting to `LAUNCH`).

- [ ] **Step 3: OG images**

`lib/og.jsx`:

```jsx
import { ImageResponse } from 'next/og';

export const OG_SIZE = { width: 1200, height: 630 };

export function renderOg({ title, sub }) {
  const bars = [18, 34, 52, 70, 88, 70, 52, 34, 52, 70, 88, 96, 88, 70, 52, 34, 18];
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: '#111110', color: '#fafaf8', padding: 64 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 96 }}>
          {bars.map((h, i) => (
            <div key={i} style={{ width: 10, height: `${h}%`, background: '#f59e0b', borderRadius: 5 }} />
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 58, fontWeight: 700, lineHeight: 1.15, maxWidth: 980 }}>{title}</div>
          {sub && <div style={{ fontSize: 28, color: '#a3a39b' }}>{sub}</div>}
        </div>
        <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: 2 }}>RESTROBOMB</div>
      </div>
    ),
    OG_SIZE
  );
}
```

Each `opengraph-image.js` (example for home; others swap the strings):

```jsx
import { renderOg, OG_SIZE } from '../lib/og';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'RestroBomb — India’s first restaurant POS you can talk to';

export default function Image() {
  return renderOg({ title: 'India’s first restaurant POS you can talk to.', sub: 'Billing · QR ordering · KDS · Inventory · AI' });
}
```

Per-page titles: cafes `Cafe & QSR billing — with a POS that listens.`; restaurants `QR ordering, KDS and a POS you can talk to.`; pricing `Plans from ₹649/month. No games.`; book-demo `15 minutes. A voice order, live.` Adjust the relative import depth per route (`../lib/og` at app root, `../../../lib/og` under `app/for/cafes/`, `../../lib/og` under `app/pricing/` and `app/book-demo/`).

- [ ] **Step 4: Verify**

Run: `cd website && npm run build` — expected: `out/` contains `opengraph-image.png` under each of the five routes; `out/sitemap.xml` lists `/for/cafes`, `/for/restaurants`, `/book-demo`. Grep built home for schema: `grep -o 'first restaurant POS you can talk to' out/index.html | head -2` → present.

- [ ] **Step 5: Commit**

```bash
git add website/lib website/app
git commit -m "feat(website): voice claim in schema, sitemap additions, per-page OG images"
```

---

### Task 11: Final verification + checkpoint

**Files:** none new (fixes only if verification fails).

- [ ] **Step 1: Full test + build**

Run: `cd website && npm test && npm run lint && npm run build` and `cd server && node --test src/models/lead.validation.test.js`
Expected: all PASS/clean.

- [ ] **Step 2: End-to-end funnel drive (verify skill applies)**

With server + website dev running, walk the funnel in a browser at 375px and 1440px widths: `/` → segment card → `/for/cafes` → sticky bar → `/book-demo` → submit real form → confirm Lead in Mongo (`source: website_v3`, correct `sourcePage`), success state + WhatsApp button (if number configured). Repeat submit from home finale (`sourcePage: home_finale`). Screenshot each page at both widths for the user.

- [ ] **Step 3: Perf sanity**

Run Lighthouse (Chrome DevTools, mobile emulation, `npm run preview` production build) on `/`. Target ≥95 performance; investigate anything <90 (usual suspects: font loading, hero animation layout thrash).

- [ ] **Step 4: Banned-word + emoji sweep**

Run: `grep -rniE "empower|seamless|revolutioniz" website/data website/components/site website/app/page.js website/app/for website/app/book-demo website/app/pricing` → no matches. `grep -rnP "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" website/data/site.js website/data/segments.js website/components/site` → no matches.

- [ ] **Step 5: Checkpoint per standing rule**

```bash
git add -A && git commit -m "chore(website): revamp verification fixes" # only if fixes were needed
git push -u origin feat/website-revamp   # own-branch push allowed; origin/main push is NOT
```

Update memory (`project_website_revamp.md`): implementation status, branch, what's deployed/pending. Then invoke `superpowers:finishing-a-development-branch` to decide merge/PR with the user.

---

## Deferred / explicitly out of scope

- Real product screenshots inside `DeviceFrame`s beyond the HTML mock hero (capture from Sip & Kush later; frames accept `<img>` drop-ins).
- Restyling `features/*`, `vs/*`, `blog/*`, `faq`, `glossary`, `roi-calculator` (phase 2).
- Prod deploy (nginx `out/` swap) — separate step with user.
- Testimonials/photos collection; Hindi site variant; self-serve signup.
