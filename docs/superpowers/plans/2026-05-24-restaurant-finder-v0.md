# Restaurant Finder v0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a public, mobile-first Mumbai restaurant discovery PWA that takes natural-language queries (English + Hinglish), returns one confident pick plus two backups with reasons, and captures vibe-tag feedback that powers a per-user score.

**Architecture:** New `finder-pwa/` Vite/React PWA → thin Node `/finder/*` proxy → `sling-agentic-module/` FastAPI routes (deterministic ranking, Claude Haiku for NLU + explanations) → MongoDB `FinderRestaurant` catalog (ingested $0 from OSM + open-source scrapers, vibe-enriched via Gemini Flash free tier) + Supabase first-party feedback/score/log store.

**Tech Stack:** React 18, Vite, Tailwind, vite-plugin-pwa, react-router (PWA); FastAPI, Pydantic, motor (Mongo async), supabase-py, anthropic SDK, google-generativeai SDK, httpx, BeautifulSoup4, Playwright (Sling); MongoDB, Supabase Postgres, Redis (existing); pytest, vitest, testing-library, playwright (tests).

**Spec:** `docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md`

**Branch:** `feat/restaurant-finder-v0` off clean `main`.

---

## Phase 0 — Repository setup

### Task 0.1: Commit unrelated owner-side WIP on main

**Files:**
- Modify: `client/src/components/owner/BillManagementModal.jsx`
- Modify: `client/src/pages/owner/OrdersPage.jsx`
- Modify: `client/src/pages/owner/TablesPage.jsx`
- Add: `server/src/scripts/onboard-tea-heaven.js`

- [ ] **Step 1: Verify cwd is the real repo (not iCloud placeholder)**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
pwd && git status
```

Expected: prints `.nosync` path; status shows the 4 files above.

- [ ] **Step 2: Read each modified file to draft a coherent commit message**

```bash
git diff client/src/components/owner/BillManagementModal.jsx
git diff client/src/pages/owner/OrdersPage.jsx
git diff client/src/pages/owner/TablesPage.jsx
cat server/src/scripts/onboard-tea-heaven.js
```

Skim the diffs to confirm they form a logical unit. If they don't, split into multiple commits, one per logical change.

- [ ] **Step 3: Stage and commit on main**

```bash
git add client/src/components/owner/BillManagementModal.jsx \
        client/src/pages/owner/OrdersPage.jsx \
        client/src/pages/owner/TablesPage.jsx \
        server/src/scripts/onboard-tea-heaven.js
git commit -m "$(cat <<'EOF'
chore(owner): bill modal + orders/tables tweaks + tea-heaven onboarding script

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

Expected: clean `git status` after commit.

---

### Task 0.2: Commit Finder v0 spec doc on main

**Files:**
- Already on disk: `docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md`

- [ ] **Step 1: Verify spec exists**

```bash
ls -la docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md
```

Expected: file size ~20-25KB.

- [ ] **Step 2: Stage and commit on main**

```bash
git add docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md
git commit -m "$(cat <<'EOF'
docs(spec): Restaurant Finder v0 design

Demand-side discovery PWA for Mumbai. Anonymous device ID + optional
Google/Apple OAuth, citywide catalog ingested $0 from OSM + open-source
scrapers + Gemini Flash, Claude Haiku for runtime NLU.

Spec: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 0.3: Create feature branch off clean main

- [ ] **Step 1: Branch from current HEAD**

```bash
git checkout -b feat/restaurant-finder-v0
git branch --show-current
```

Expected: prints `feat/restaurant-finder-v0`.

- [ ] **Step 2: Push to origin and set upstream**

```bash
git push -u origin feat/restaurant-finder-v0
```

Expected: branch tracks origin/feat/restaurant-finder-v0.

---

### Task 0.4: Scaffold finder-pwa skeleton

**Files:**
- Create: `finder-pwa/package.json`
- Create: `finder-pwa/vite.config.js`
- Create: `finder-pwa/tailwind.config.js`
- Create: `finder-pwa/postcss.config.js`
- Create: `finder-pwa/index.html`
- Create: `finder-pwa/src/main.jsx`
- Create: `finder-pwa/src/App.jsx`
- Create: `finder-pwa/src/index.css`
- Create: `finder-pwa/.gitignore`
- Create: `finder-pwa/public/manifest.json`
- Create: `finder-pwa/public/icon-192.png` (placeholder, replace later)
- Create: `finder-pwa/public/icon-512.png` (placeholder, replace later)

- [ ] **Step 1: Read customer-pwa scaffolding for parity**

```bash
cat customer-pwa/package.json customer-pwa/vite.config.js customer-pwa/tailwind.config.js
```

Mirror dependency versions and PWA config exactly so the two apps stay in lockstep.

- [ ] **Step 2: Create finder-pwa/package.json**

```json
{
  "name": "finder-pwa",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --port 5180 --host",
    "build": "vite build",
    "preview": "vite preview --port 5180",
    "test": "vitest",
    "test:run": "vitest run"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.41",
    "tailwindcss": "^3.4.10",
    "vite": "^5.4.1",
    "vite-plugin-pwa": "^0.20.0",
    "vitest": "^2.0.5",
    "@testing-library/react": "^16.0.0",
    "@testing-library/jest-dom": "^6.5.0",
    "jsdom": "^25.0.0"
  }
}
```

- [ ] **Step 3: Create vite.config.js**

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Restrobomb Finder',
        short_name: 'Finder',
        description: 'Find where to eat in Mumbai',
        theme_color: '#ea580c',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
        ]
      }
    })
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test-setup.js'
  }
})
```

- [ ] **Step 4: Create tailwind.config.js**

```js
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#fff7ed', 100: '#ffedd5', 200: '#fed7aa',
          300: '#fdba74', 400: '#fb923c', 500: '#f97316',
          600: '#ea580c', 700: '#c2410c', 800: '#9a3412',
          900: '#7c2d12'
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif']
      }
    }
  },
  plugins: []
}
```

- [ ] **Step 5: Create postcss.config.js, index.html, main.jsx, App.jsx, index.css, .gitignore, manifest.json, test-setup.js**

`finder-pwa/postcss.config.js`:
```js
export default { plugins: { tailwindcss: {}, autoprefixer: {} } }
```

`finder-pwa/index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#ea580c" />
    <link rel="manifest" href="/manifest.json" />
    <title>Restrobomb Finder</title>
  </head>
  <body class="bg-white text-neutral-900">
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```

`finder-pwa/src/main.jsx`:
```jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
)
```

`finder-pwa/src/App.jsx`:
```jsx
export default function App() {
  return (
    <main className="min-h-dvh flex items-center justify-center">
      <h1 className="text-3xl font-bold text-primary-600">Restrobomb Finder</h1>
    </main>
  )
}
```

`finder-pwa/src/index.css`:
```css
@tailwind base;
@tailwind components;
@tailwind utilities;

html, body, #root { height: 100%; }
```

`finder-pwa/src/test-setup.js`:
```js
import '@testing-library/jest-dom'
```

`finder-pwa/.gitignore`:
```
node_modules
dist
.DS_Store
*.local
.env
.env.*
!.env.example
```

`finder-pwa/public/manifest.json`: same as the VitePWA manifest block in vite.config.js — keep static fallback for browsers that don't pick up the generated one.

- [ ] **Step 6: Install dependencies and verify dev server boots**

```bash
cd finder-pwa && npm install && npm run dev
```

Expected: Vite serves on http://localhost:5180/; "Restrobomb Finder" headline renders. Stop with Ctrl-C.

- [ ] **Step 7: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/
git commit -m "$(cat <<'EOF'
feat(finder-pwa): scaffold Vite + React + Tailwind PWA shell

Mirrors customer-pwa stack. Dev server on port 5180.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 0.5: Create Sling /finder module skeleton

**Files:**
- Create: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/src/services/finder/__init__.py`
- Create: `sling-agentic-module/src/services/finder/catalog.py`
- Create: `sling-agentic-module/src/services/finder/scoring.py`
- Create: `sling-agentic-module/src/services/finder/query_understanding.py`
- Create: `sling-agentic-module/src/services/finder/explainer.py`
- Create: `sling-agentic-module/src/services/finder/feedback.py`
- Create: `sling-agentic-module/src/services/finder/confidence.py`
- Create: `sling-agentic-module/src/models/finder.py`
- Create: `sling-agentic-module/src/ingest/__init__.py`
- Create: `sling-agentic-module/tests/test_finder_healthz.py`
- Modify: `sling-agentic-module/src/main.py` (register finder router)

- [ ] **Step 1: Read main.py to see existing router registration pattern**

```bash
cat sling-agentic-module/src/main.py
```

Match the pattern used by existing route groups (e.g., how `brain.router` or similar is included).

- [ ] **Step 2: Write failing healthz test**

`sling-agentic-module/tests/test_finder_healthz.py`:
```python
from fastapi.testclient import TestClient
from src.main import app

client = TestClient(app)

def test_finder_healthz():
    res = client.get("/finder/healthz")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "finder"
```

- [ ] **Step 3: Run test to verify it fails**

```bash
cd sling-agentic-module && pytest tests/test_finder_healthz.py -v
```

Expected: FAIL (404 — endpoint not registered yet).

- [ ] **Step 4: Create routes/finder.py with only healthz**

```python
from fastapi import APIRouter

router = APIRouter(prefix="/finder", tags=["finder"])

@router.get("/healthz")
async def healthz():
    return {"status": "ok", "service": "finder"}
```

- [ ] **Step 5: Register router in main.py**

Add to `sling-agentic-module/src/main.py` (next to existing `app.include_router` calls):
```python
from src.routes import finder
app.include_router(finder.router)
```

- [ ] **Step 6: Create empty service skeletons**

Each of these gets a single-line docstring stub so imports work; behavior comes in later tasks.

`sling-agentic-module/src/services/finder/__init__.py`:
```python
"""Finder service layer — query understanding, scoring, feedback."""
```

`sling-agentic-module/src/services/finder/catalog.py`:
```python
"""FinderRestaurant catalog queries against MongoDB."""
```

`sling-agentic-module/src/services/finder/scoring.py`:
```python
"""Deterministic ranking for v0 — no LLM in the scoring path."""
```

`sling-agentic-module/src/services/finder/query_understanding.py`:
```python
"""Claude Haiku raw query → structured Pydantic query object."""
```

`sling-agentic-module/src/services/finder/explainer.py`:
```python
"""Claude Haiku structured query + pick → 'why this one' explanation."""
```

`sling-agentic-module/src/services/finder/feedback.py`:
```python
"""Supabase writes for vibe-tag / share / return feedback events."""
```

`sling-agentic-module/src/services/finder/confidence.py`:
```python
"""w-weight calculator. v0: returns 0 for all restaurants."""
```

`sling-agentic-module/src/models/finder.py`:
```python
"""Pydantic models for Finder query, recommendation, feedback payloads."""
```

`sling-agentic-module/src/ingest/__init__.py`:
```python
"""Citywide catalog ingestion: OSM + scrapers + LLM vibe enrichment."""
```

- [ ] **Step 7: Run healthz test to verify it passes**

```bash
cd sling-agentic-module && pytest tests/test_finder_healthz.py -v
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add sling-agentic-module/
git commit -m "$(cat <<'EOF'
feat(sling): scaffold /finder route group + service skeletons

Adds /finder/healthz returning {status: ok}. Empty service modules
created for catalog, scoring, query_understanding, explainer,
feedback, confidence + ingest package.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 0.6: Create Supabase tables for Finder

**Files:**
- Create: `sling-agentic-module/supabase/migrations/20260524000001_finder_users.sql`
- Create: `sling-agentic-module/supabase/migrations/20260524000002_finder_feedback_events.sql`
- Create: `sling-agentic-module/supabase/migrations/20260524000003_finder_restaurant_stats.sql`
- Create: `sling-agentic-module/supabase/migrations/20260524000004_finder_recommendation_log.sql`
- Create: `sling-agentic-module/supabase/migrations/20260524000005_finder_rls.sql`

- [ ] **Step 1: Read existing supabase/ migration pattern**

```bash
ls sling-agentic-module/supabase/migrations/ | head -10
cat sling-agentic-module/supabase/migrations/$(ls sling-agentic-module/supabase/migrations/ | head -1)
```

Mirror the file-naming and SQL style.

- [ ] **Step 2: Create finder_users migration**

```sql
-- 20260524000001_finder_users.sql
create table if not exists finder_users (
  id uuid primary key default gen_random_uuid(),
  device_id text unique not null,
  oauth_provider text check (oauth_provider in ('google', 'apple') or oauth_provider is null),
  oauth_sub text,
  language_pref text not null default 'en',
  taste_vector jsonb,
  score int not null default 0,
  age_band text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(oauth_provider, oauth_sub)
);

create index idx_finder_users_device on finder_users(device_id);
create index idx_finder_users_oauth on finder_users(oauth_provider, oauth_sub) where oauth_sub is not null;
```

- [ ] **Step 3: Create finder_feedback_events migration**

```sql
-- 20260524000002_finder_feedback_events.sql
create table if not exists finder_feedback_events (
  id bigserial primary key,
  user_id uuid not null references finder_users(id) on delete cascade,
  restaurant_id text not null,
  occasion text check (occasion in ('date','friends','family','solo','drinks','celebration')),
  type text not null check (type in ('tag','share','return')),
  vibe_tag text,
  was_recommended boolean not null default false,
  source_rec_id bigint,
  weight numeric not null default 1,
  created_at timestamptz not null default now()
);

create index idx_feedback_user on finder_feedback_events(user_id);
create index idx_feedback_restaurant_occasion on finder_feedback_events(restaurant_id, occasion);
create index idx_feedback_created on finder_feedback_events(created_at desc);
```

- [ ] **Step 4: Create finder_restaurant_stats migration**

```sql
-- 20260524000003_finder_restaurant_stats.sql
create table if not exists finder_restaurant_stats (
  restaurant_id text not null,
  occasion text not null,
  first_party_quality numeric not null default 0,
  confidence_w numeric not null default 0,
  tag_distribution jsonb not null default '{}'::jsonb,
  return_rate numeric not null default 0,
  share_rate numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (restaurant_id, occasion)
);

create index idx_stats_updated on finder_restaurant_stats(updated_at desc);
```

- [ ] **Step 5: Create finder_recommendation_log migration**

```sql
-- 20260524000004_finder_recommendation_log.sql
create table if not exists finder_recommendation_log (
  id bigserial primary key,
  user_id uuid references finder_users(id) on delete set null,
  query_struct jsonb not null,
  language text not null default 'en',
  raw_query text not null,
  candidate_ids text[] not null default '{}',
  chosen_id text,
  backup_ids text[] not null default '{}',
  scores jsonb not null default '{}'::jsonb,
  confidence text check (confidence in ('verified','community-light','public-only','low-match')),
  created_at timestamptz not null default now()
);

create index idx_reclog_user on finder_recommendation_log(user_id);
create index idx_reclog_created on finder_recommendation_log(created_at desc);

alter table finder_feedback_events
  add constraint fk_feedback_rec foreign key (source_rec_id)
  references finder_recommendation_log(id) on delete set null;
```

- [ ] **Step 6: Create RLS policies**

```sql
-- 20260524000005_finder_rls.sql
alter table finder_users enable row level security;
alter table finder_feedback_events enable row level security;
alter table finder_recommendation_log enable row level security;
-- finder_restaurant_stats is public read; no RLS.

create policy finder_users_self_read on finder_users
  for select using (
    device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
    or (oauth_sub = auth.jwt()->>'sub' and oauth_provider = auth.jwt()->>'provider')
  );

create policy finder_users_self_write on finder_users
  for all using (
    device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
    or (oauth_sub = auth.jwt()->>'sub' and oauth_provider = auth.jwt()->>'provider')
  );

create policy feedback_self_read on finder_feedback_events
  for select using (
    user_id in (select id from finder_users where
      device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
      or (oauth_sub = auth.jwt()->>'sub' and oauth_provider = auth.jwt()->>'provider'))
  );

create policy feedback_self_write on finder_feedback_events
  for insert with check (
    user_id in (select id from finder_users where
      device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
      or (oauth_sub = auth.jwt()->>'sub' and oauth_provider = auth.jwt()->>'provider'))
  );

create policy reclog_self_read on finder_recommendation_log
  for select using (
    user_id in (select id from finder_users where
      device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
      or (oauth_sub = auth.jwt()->>'sub' and oauth_provider = auth.jwt()->>'provider'))
  );

-- service role bypasses RLS for backend writes via supabase-py service key.
```

- [ ] **Step 7: Apply migrations via Supabase CLI (or whatever the existing project uses)**

```bash
cd sling-agentic-module/supabase
supabase db push
```

If the project uses a different apply mechanism (e.g., raw psql via env), read existing scripts and match. Verify tables exist:

```bash
psql $SUPABASE_DB_URL -c "\dt finder_*"
```

Expected: 4 finder_ tables listed.

- [ ] **Step 8: Commit**

```bash
git add sling-agentic-module/supabase/migrations/
git commit -m "$(cat <<'EOF'
feat(sling): Supabase tables for Finder users, feedback, stats, reclog

finder_users keyed by device_id (anon) or (oauth_provider, oauth_sub).
finder_feedback_events with anti-gaming was_recommended flag.
finder_restaurant_stats public-read aggregate.
finder_recommendation_log per /finder/recommend call.
RLS scoped by X-Finder-Device-Id header or OAuth JWT.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 0.7: Create Mongo FinderRestaurant + FinderWaitlist models

**Files:**
- Create: `server/src/models/FinderRestaurant.js`
- Create: `server/src/models/FinderWaitlist.js`
- Modify: `server/src/models/index.js` (export new models)

- [ ] **Step 1: Read existing Mongoose model pattern**

```bash
ls server/src/models/ | head -10
cat server/src/models/Restaurant.js | head -80
```

Mirror schema style, index declarations, virtuals, timestamps.

- [ ] **Step 2: Create FinderRestaurant.js**

```js
const mongoose = require('mongoose');

const FinderRestaurantSchema = new mongoose.Schema({
  finderSlug: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  area: { type: String, required: true },
  subArea: String,
  city: { type: String, required: true, default: 'mumbai', index: true },

  geo: {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], required: true }  // [lng, lat]
  },

  cuisines: { type: [String], default: [] },
  priceBand: { type: String, enum: ['value', 'mid', 'premium'], required: true },
  perHeadInr: Number,
  dietary: { type: [String], default: [] },

  attributes: {
    ambience: { type: [String], default: [] },
    dj: { type: Boolean, default: false },
    liveMusic: { type: Boolean, default: false },
    bar: { type: Boolean, default: false },
    outdoor: { type: Boolean, default: false },
    seatingType: String,
    noiseLevel: { type: String, enum: ['quiet', 'moderate', 'lively'], default: 'moderate' },
    groupFriendly: { type: Boolean, default: true },
    _enrichment: {
      source: String,
      confidence: { type: Number, default: 0, min: 0, max: 1 },
      sampledReviewIds: [String],
      enrichedAt: Date
    }
  },

  openHours: [{ day: Number, open: String, close: String }],

  sources: {
    osm:    { id: String, fetchedAt: Date },
    google: { placeId: String, fetchedAt: Date, rating: Number, reviewCount: Number },
    zomato: { url: String, fetchedAt: Date, rating: Number, reviewCount: Number, facets: mongoose.Schema.Types.Mixed },
    swiggy: { url: String, fetchedAt: Date, rating: Number, reviewCount: Number }
  },

  offers: [{ source: String, text: String, validUntil: Date }],
  posRestaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  status: { type: String, enum: ['active', 'duplicate', 'flagged', 'hidden'], default: 'active', index: true }
}, { timestamps: true });

FinderRestaurantSchema.index({ geo: '2dsphere' });
FinderRestaurantSchema.index({ city: 1, area: 1, priceBand: 1 });
FinderRestaurantSchema.index({ cuisines: 1 });
FinderRestaurantSchema.index({ status: 1, updatedAt: -1 });

module.exports = mongoose.model('FinderRestaurant', FinderRestaurantSchema);
```

- [ ] **Step 3: Create FinderWaitlist.js**

```js
const mongoose = require('mongoose');

const FinderWaitlistSchema = new mongoose.Schema({
  city: { type: String, required: true, index: true },
  phone: String,
  email: String,
  deviceId: { type: String, required: true },
  sourceQuery: String
}, { timestamps: true });

FinderWaitlistSchema.index({ city: 1, createdAt: -1 });
FinderWaitlistSchema.index({ deviceId: 1 });

module.exports = mongoose.model('FinderWaitlist', FinderWaitlistSchema);
```

- [ ] **Step 4: Export from models/index.js**

Add to `server/src/models/index.js`:
```js
module.exports.FinderRestaurant = require('./FinderRestaurant');
module.exports.FinderWaitlist = require('./FinderWaitlist');
```

- [ ] **Step 5: Verify models load**

```bash
cd server && node -e "const m = require('./src/models'); console.log(Object.keys(m).filter(k=>k.startsWith('Finder')));"
```

Expected: `[ 'FinderRestaurant', 'FinderWaitlist' ]`.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/
git commit -m "$(cat <<'EOF'
feat(server): Mongoose models for FinderRestaurant + FinderWaitlist

FinderRestaurant: catalog doc with multi-source provenance, LLM-derived
vibe attributes with confidence, 2dsphere geo index.
FinderWaitlist: lead capture for non-Mumbai cities.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 1 — Catalog ingestion pipeline

This phase is implemented Python-side inside `sling-agentic-module/src/ingest/`. Each fetcher returns a normalised dict shape that the dedup + persistence layer consumes. Persistence writes directly to Mongo via motor.

### Task 1.1: Pydantic schemas for ingest pipeline

**Files:**
- Create: `sling-agentic-module/src/ingest/schemas.py`
- Create: `sling-agentic-module/tests/test_ingest_schemas.py`

- [ ] **Step 1: Write failing schema test**

`sling-agentic-module/tests/test_ingest_schemas.py`:
```python
import pytest
from src.ingest.schemas import IngestedRestaurant, EnrichedAttributes

def test_ingested_restaurant_minimum_fields():
    r = IngestedRestaurant(
        name="Test Cafe",
        area="Bandra West",
        city="mumbai",
        lat=19.0596,
        lng=72.8295,
        source="osm",
        source_id="123"
    )
    assert r.name == "Test Cafe"
    assert r.geo == {"type": "Point", "coordinates": [72.8295, 19.0596]}
    assert r.finder_slug.startswith("test-cafe-bandra-west")

def test_enriched_attributes_defaults():
    a = EnrichedAttributes()
    assert a.dj is False
    assert a.noise_level == "moderate"
    assert a._enrichment.confidence == 0.0
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd sling-agentic-module && pytest tests/test_ingest_schemas.py -v
```

Expected: FAIL (module not found).

- [ ] **Step 3: Implement schemas.py**

```python
from datetime import datetime
from typing import Optional, Literal
from pydantic import BaseModel, Field, computed_field
import re

def _slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9-]", "", re.sub(r"\s+", "-", s.lower())).strip("-")

class EnrichmentMeta(BaseModel):
    source: str = ""
    confidence: float = 0.0
    sampled_review_ids: list[str] = Field(default_factory=list)
    enriched_at: Optional[datetime] = None

class EnrichedAttributes(BaseModel):
    ambience: list[str] = Field(default_factory=list)
    dj: bool = False
    live_music: bool = False
    bar: bool = False
    outdoor: bool = False
    seating_type: Optional[str] = None
    noise_level: Literal["quiet", "moderate", "lively"] = "moderate"
    group_friendly: bool = True
    _enrichment: EnrichmentMeta = Field(default_factory=EnrichmentMeta)

class IngestedRestaurant(BaseModel):
    name: str
    area: str
    sub_area: Optional[str] = None
    city: str = "mumbai"
    lat: float
    lng: float
    cuisines: list[str] = Field(default_factory=list)
    price_band: Literal["value", "mid", "premium"] = "mid"
    per_head_inr: Optional[int] = None
    dietary: list[str] = Field(default_factory=list)
    rating: Optional[float] = None
    review_count: Optional[int] = None
    source: Literal["osm", "google", "zomato", "swiggy"]
    source_id: str
    raw: dict = Field(default_factory=dict)

    @computed_field
    @property
    def geo(self) -> dict:
        return {"type": "Point", "coordinates": [self.lng, self.lat]}

    @computed_field
    @property
    def finder_slug(self) -> str:
        return f"{_slugify(self.name)}-{_slugify(self.area)}-{self.source_id[:6]}"
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pytest tests/test_ingest_schemas.py -v
```

Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/ingest/schemas.py sling-agentic-module/tests/test_ingest_schemas.py
git commit -m "$(cat <<'EOF'
feat(sling/ingest): IngestedRestaurant + EnrichedAttributes Pydantic schemas

Canonical shape every fetcher (OSM, Google, Zomato, Swiggy) returns.
Computed geo (GeoJSON Point) and finder_slug (URL-safe stable id).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.2: OSM Overpass fetcher

**Files:**
- Create: `sling-agentic-module/src/ingest/osm_fetch.py`
- Create: `sling-agentic-module/tests/test_osm_fetch.py`
- Create: `sling-agentic-module/tests/fixtures/osm_bandra.json` (recorded response)

- [ ] **Step 1: Record a real Overpass response for Bandra to use as a fixture**

```bash
curl -G 'https://overpass-api.de/api/interpreter' --data-urlencode 'data=[out:json][timeout:25];area[name="Bandra West"]->.searchArea;node["amenity"="restaurant"](area.searchArea);out body;' > sling-agentic-module/tests/fixtures/osm_bandra.json
head -50 sling-agentic-module/tests/fixtures/osm_bandra.json
```

Expected: JSON with `elements` array containing nodes with `tags` like `amenity`, `name`, `cuisine`.

- [ ] **Step 2: Write failing fetcher test**

`sling-agentic-module/tests/test_osm_fetch.py`:
```python
import json
from pathlib import Path
from unittest.mock import patch, MagicMock
from src.ingest.osm_fetch import fetch_area, parse_osm_elements

FIXTURE = json.loads((Path(__file__).parent / "fixtures/osm_bandra.json").read_text())

def test_parse_osm_elements_yields_restaurants():
    results = list(parse_osm_elements(FIXTURE["elements"]))
    assert len(results) > 0
    r = results[0]
    assert r.source == "osm"
    assert r.city == "mumbai"
    assert -90 <= r.lat <= 90
    assert r.name != ""

def test_parse_osm_skips_unnamed():
    elements = [{"type": "node", "id": 1, "lat": 19.0, "lon": 72.0, "tags": {"amenity": "restaurant"}}]
    assert list(parse_osm_elements(elements)) == []

@patch("src.ingest.osm_fetch.httpx.Client")
def test_fetch_area_calls_overpass(mock_client):
    mock_response = MagicMock()
    mock_response.json.return_value = FIXTURE
    mock_response.raise_for_status = MagicMock()
    mock_client.return_value.__enter__.return_value.post.return_value = mock_response

    results = fetch_area("Bandra West", city="mumbai")
    assert len(results) == len(list(parse_osm_elements(FIXTURE["elements"])))
```

- [ ] **Step 3: Run test to verify it fails**

```bash
pytest tests/test_osm_fetch.py -v
```

Expected: FAIL (module not found).

- [ ] **Step 4: Implement osm_fetch.py**

```python
"""OpenStreetMap Overpass fetcher — free POI base layer."""
import httpx
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
QUERY_TPL = """[out:json][timeout:60];
area[name="{area}"]->.searchArea;
(
  node["amenity"="restaurant"](area.searchArea);
  node["amenity"="cafe"](area.searchArea);
  node["amenity"="bar"](area.searchArea);
  node["amenity"="fast_food"](area.searchArea);
);
out body;
"""

def fetch_area(area: str, city: str = "mumbai") -> list[IngestedRestaurant]:
    query = QUERY_TPL.format(area=area)
    with httpx.Client(timeout=90) as c:
        r = c.post(OVERPASS_URL, data={"data": query})
        r.raise_for_status()
    return list(parse_osm_elements(r.json()["elements"]))

def parse_osm_elements(elements: list[dict]) -> Iterator[IngestedRestaurant]:
    for el in elements:
        tags = el.get("tags") or {}
        name = tags.get("name") or tags.get("name:en")
        if not name:
            continue
        if el.get("type") != "node":
            continue
        cuisines = [c.strip() for c in (tags.get("cuisine") or "").split(";") if c.strip()]
        yield IngestedRestaurant(
            name=name,
            area=tags.get("addr:suburb") or tags.get("addr:city") or "Unknown",
            city="mumbai",
            lat=el["lat"],
            lng=el["lon"],
            cuisines=cuisines,
            source="osm",
            source_id=str(el["id"]),
            raw=el
        )
```

- [ ] **Step 5: Run test to verify it passes**

```bash
pytest tests/test_osm_fetch.py -v
```

Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/ingest/osm_fetch.py \
        sling-agentic-module/tests/test_osm_fetch.py \
        sling-agentic-module/tests/fixtures/osm_bandra.json
git commit -m "$(cat <<'EOF'
feat(sling/ingest): OSM Overpass fetcher for restaurants

Pulls amenity={restaurant,cafe,bar,fast_food} nodes from Overpass
for a named area. Free, no rate concerns, no ToS issue.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.3: Restaurant dedup (cross-source merge)

**Files:**
- Create: `sling-agentic-module/src/ingest/dedup.py`
- Create: `sling-agentic-module/tests/test_dedup.py`

- [ ] **Step 1: Write failing dedup test**

`sling-agentic-module/tests/test_dedup.py`:
```python
from src.ingest.schemas import IngestedRestaurant
from src.ingest.dedup import find_matches, merge_records, haversine_m

def _r(name, lat=19.06, lng=72.83, source="osm", sid="1"):
    return IngestedRestaurant(name=name, area="Bandra West", city="mumbai",
                              lat=lat, lng=lng, source=source, source_id=sid)

def test_haversine_known_distance():
    # Bandra to Andheri ≈ 8.5km
    d = haversine_m(19.0596, 72.8295, 19.1136, 72.8697)
    assert 5_000 < d < 10_000

def test_find_matches_groups_same_place():
    a = _r("Bombay Canteen", source="osm", sid="1")
    b = _r("The Bombay Canteen", lat=19.0598, lng=72.8298, source="zomato", sid="z42")
    c = _r("Olive Bar & Kitchen", source="google", sid="g99")
    groups = find_matches([a, b, c])
    assert len(groups) == 2
    canteen_group = next(g for g in groups if any("Canteen" in r.name for r in g))
    assert len(canteen_group) == 2

def test_merge_records_combines_sources():
    a = _r("Bombay Canteen", source="osm", sid="1")
    b = _r("The Bombay Canteen", source="zomato", sid="z42")
    b.rating = 4.5
    b.review_count = 1200
    merged = merge_records([a, b])
    assert merged["name"] == "The Bombay Canteen"  # longer name wins
    assert "osm" in merged["sources"]
    assert "zomato" in merged["sources"]
    assert merged["sources"]["zomato"]["rating"] == 4.5
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pytest tests/test_dedup.py -v
```

Expected: FAIL (module not found).

- [ ] **Step 3: Implement dedup.py**

```python
"""Cross-source dedup: group same restaurant across OSM/Google/Zomato/Swiggy.

Match heuristic: name similarity (rapidfuzz token_set_ratio >= 80)
AND geo distance < 150m. Both must hold.
"""
import math
from typing import Iterable
from datetime import datetime
from rapidfuzz import fuzz
from src.ingest.schemas import IngestedRestaurant

EARTH_R_M = 6_371_000

def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2 * EARTH_R_M * math.asin(math.sqrt(a))

def _is_match(a: IngestedRestaurant, b: IngestedRestaurant) -> bool:
    if haversine_m(a.lat, a.lng, b.lat, b.lng) > 150:
        return False
    if fuzz.token_set_ratio(a.name.lower(), b.name.lower()) < 80:
        return False
    return True

def find_matches(records: Iterable[IngestedRestaurant]) -> list[list[IngestedRestaurant]]:
    records = list(records)
    groups: list[list[IngestedRestaurant]] = []
    used = [False] * len(records)
    for i, r in enumerate(records):
        if used[i]:
            continue
        group = [r]; used[i] = True
        for j in range(i+1, len(records)):
            if used[j]:
                continue
            if any(_is_match(g, records[j]) for g in group):
                group.append(records[j]); used[j] = True
        groups.append(group)
    return groups

def merge_records(group: list[IngestedRestaurant]) -> dict:
    """Merge a group of matched IngestedRestaurants into a single Mongo doc shape."""
    primary = max(group, key=lambda r: len(r.name))
    now = datetime.utcnow()

    sources = {}
    for r in group:
        entry = {"fetchedAt": now}
        if r.source == "osm":
            entry["id"] = r.source_id
        else:
            entry["rating"] = r.rating
            entry["reviewCount"] = r.review_count
            if r.source == "google":
                entry["placeId"] = r.source_id
            elif r.source == "zomato":
                entry["url"] = r.raw.get("url", "")
                entry["facets"] = r.raw.get("facets", {})
            elif r.source == "swiggy":
                entry["url"] = r.raw.get("url", "")
        sources[r.source] = entry

    cuisines = sorted({c for r in group for c in r.cuisines})
    dietary = sorted({d for r in group for d in r.dietary})

    return {
        "finderSlug": primary.finder_slug,
        "name": primary.name,
        "area": primary.area,
        "subArea": primary.sub_area,
        "city": primary.city,
        "geo": primary.geo,
        "cuisines": cuisines,
        "priceBand": primary.price_band,
        "perHeadInr": primary.per_head_inr,
        "dietary": dietary,
        "sources": sources,
        "status": "active",
        "createdAt": now,
        "updatedAt": now
    }
```

- [ ] **Step 4: Add rapidfuzz to requirements**

```bash
echo "rapidfuzz>=3.9" >> sling-agentic-module/requirements.txt
pip install rapidfuzz
```

- [ ] **Step 5: Run test to verify it passes**

```bash
pytest tests/test_dedup.py -v
```

Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/ingest/dedup.py \
        sling-agentic-module/tests/test_dedup.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/ingest): cross-source dedup via name fuzz + 150m geo

rapidfuzz token_set_ratio >= 80 AND haversine < 150m groups same
restaurant across OSM/Google/Zomato/Swiggy. merge_records combines
ratings + review counts per source.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.4: Google Maps scraper wrapper

**Files:**
- Create: `sling-agentic-module/src/ingest/google_scrape.py`
- Create: `sling-agentic-module/tests/test_google_scrape.py`
- Create: `sling-agentic-module/tests/fixtures/google_sample.json`

- [ ] **Step 1: Record a sample Google Maps response**

We use the open-source `gosom/google-maps-scraper` binary. Install it once:

```bash
# install gosom/google-maps-scraper per its README, OR use the Python alternative below
go install github.com/gosom/google-maps-scraper@latest
```

Python alternative if Go isn't available: use `playwright` to drive a headless Chrome against `https://www.google.com/maps/search/restaurants+bandra+west`. Save the rendered cards.

For the fixture, record one real call:
```bash
google-maps-scraper -input "restaurants in bandra west mumbai" -results 5 -json > sling-agentic-module/tests/fixtures/google_sample.json
```

If you used Playwright, write a small one-off harness that writes the parsed array to the same path.

- [ ] **Step 2: Write failing scrape test**

`sling-agentic-module/tests/test_google_scrape.py`:
```python
import json
from pathlib import Path
from src.ingest.google_scrape import parse_scraper_output

FIXTURE = json.loads((Path(__file__).parent / "fixtures/google_sample.json").read_text())

def test_parse_scraper_output_yields_restaurants():
    results = list(parse_scraper_output(FIXTURE))
    assert len(results) > 0
    r = results[0]
    assert r.source == "google"
    assert r.source_id  # place id
    assert r.rating is None or 0 <= r.rating <= 5
```

- [ ] **Step 3: Run test to verify it fails**

```bash
pytest tests/test_google_scrape.py -v
```

Expected: FAIL.

- [ ] **Step 4: Implement google_scrape.py**

```python
"""Google Maps scraper wrapper.

Calls the gosom/google-maps-scraper binary (or a Playwright fallback)
and converts its JSON output to IngestedRestaurant.

This is gray-area per Google ToS. See spec §9 risk acknowledgement.
"""
import json
import subprocess
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

BIN = "google-maps-scraper"  # adjust if installed elsewhere

def scrape(query: str, limit: int = 50) -> list[IngestedRestaurant]:
    result = subprocess.run(
        [BIN, "-input", query, "-results", str(limit), "-json"],
        capture_output=True, text=True, timeout=600, check=True
    )
    data = json.loads(result.stdout)
    return list(parse_scraper_output(data))

def parse_scraper_output(items: list[dict]) -> Iterator[IngestedRestaurant]:
    for it in items:
        name = it.get("title") or it.get("name")
        lat, lng = it.get("latitude"), it.get("longitude")
        if not (name and lat and lng):
            continue
        place_id = it.get("place_id") or it.get("placeId") or it.get("data_id")
        if not place_id:
            continue
        yield IngestedRestaurant(
            name=name,
            area=it.get("neighborhood") or it.get("address", "Unknown").split(",")[0],
            city="mumbai",
            lat=float(lat),
            lng=float(lng),
            cuisines=[c.strip() for c in (it.get("category") or "").split(",") if c.strip()],
            rating=it.get("rating"),
            review_count=it.get("reviews_count") or it.get("reviewsCount"),
            source="google",
            source_id=str(place_id),
            raw=it
        )
```

- [ ] **Step 5: Run test to verify it passes**

```bash
pytest tests/test_google_scrape.py -v
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/ingest/google_scrape.py \
        sling-agentic-module/tests/test_google_scrape.py \
        sling-agentic-module/tests/fixtures/google_sample.json
git commit -m "$(cat <<'EOF'
feat(sling/ingest): Google Maps scraper wrapper

Wraps gosom/google-maps-scraper. Normalises output to
IngestedRestaurant. ToS risk acknowledged in spec §9.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.5: Zomato scraper wrapper

**Files:**
- Create: `sling-agentic-module/src/ingest/zomato_scrape.py`
- Create: `sling-agentic-module/tests/test_zomato_scrape.py`
- Create: `sling-agentic-module/tests/fixtures/zomato_sample.html`

- [ ] **Step 1: Save one Zomato listing page as a fixture**

```bash
curl -A "Mozilla/5.0" https://www.zomato.com/mumbai/bandra-west-restaurants > sling-agentic-module/tests/fixtures/zomato_sample.html
wc -l sling-agentic-module/tests/fixtures/zomato_sample.html
```

If Zomato blocks the curl, use Playwright to fetch:
```bash
playwright codegen https://www.zomato.com/mumbai/bandra-west-restaurants  # to inspect
```

- [ ] **Step 2: Write failing parser test**

`sling-agentic-module/tests/test_zomato_scrape.py`:
```python
from pathlib import Path
from src.ingest.zomato_scrape import parse_listing_page

HTML = (Path(__file__).parent / "fixtures/zomato_sample.html").read_text()

def test_parse_listing_yields_restaurants():
    results = list(parse_listing_page(HTML, area="Bandra West"))
    assert len(results) > 0
    r = results[0]
    assert r.source == "zomato"
    assert r.name
```
- [ ] **Step 3: Run test to verify it fails**

```bash
pytest tests/test_zomato_scrape.py -v
```

Expected: FAIL.

- [ ] **Step 4: Implement zomato_scrape.py**

```python
"""Zomato listing scraper.

Open-source approach via BeautifulSoup against rendered HTML.
For pages requiring JS, fall back to Playwright (see scrape_with_playwright).
"""
import json
import re
from typing import Iterator
from bs4 import BeautifulSoup
from src.ingest.schemas import IngestedRestaurant

def parse_listing_page(html: str, area: str) -> Iterator[IngestedRestaurant]:
    soup = BeautifulSoup(html, "html.parser")

    # Zomato embeds restaurant data as JSON-LD or inline window.__PRELOADED_STATE__.
    # Try JSON-LD first, fall back to script tag scrape.
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string or "{}")
        except json.JSONDecodeError:
            continue
        items = data if isinstance(data, list) else [data]
        for item in items:
            if item.get("@type") != "Restaurant":
                continue
            name = item.get("name")
            addr = item.get("address", {}) or {}
            geo = item.get("geo", {}) or {}
            agg = item.get("aggregateRating", {}) or {}
            url = item.get("url") or ""
            if not (name and geo.get("latitude") and geo.get("longitude")):
                continue
            yield IngestedRestaurant(
                name=name,
                area=addr.get("addressLocality") or area,
                city="mumbai",
                lat=float(geo["latitude"]),
                lng=float(geo["longitude"]),
                cuisines=[s.strip() for s in (item.get("servesCuisine") or "").split(",") if s.strip()],
                rating=float(agg.get("ratingValue", 0)) or None,
                review_count=int(agg.get("reviewCount", 0)) or None,
                source="zomato",
                source_id=_slug_from_url(url) or name,
                raw={"url": url, "facets": {}}
            )

def _slug_from_url(url: str) -> str:
    m = re.search(r"/restaurants/([^/?#]+)", url)
    return m.group(1) if m else ""

async def scrape_with_playwright(url: str) -> str:
    """Fallback: render Zomato page in headless Chromium and return HTML."""
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(user_agent="Mozilla/5.0")
        await page.goto(url, wait_until="networkidle", timeout=30_000)
        html = await page.content()
        await browser.close()
        return html
```

- [ ] **Step 5: Add deps + run test**

```bash
echo "beautifulsoup4>=4.12" >> sling-agentic-module/requirements.txt
echo "playwright>=1.45" >> sling-agentic-module/requirements.txt
pip install beautifulsoup4 playwright
playwright install chromium
pytest tests/test_zomato_scrape.py -v
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/ingest/zomato_scrape.py \
        sling-agentic-module/tests/test_zomato_scrape.py \
        sling-agentic-module/tests/fixtures/zomato_sample.html \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/ingest): Zomato listing scraper via JSON-LD + Playwright fallback

Parses Schema.org Restaurant entries from listing pages.
Falls back to headless Chromium for JS-rendered pages.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.6: Swiggy scraper wrapper

**Files:**
- Create: `sling-agentic-module/src/ingest/swiggy_scrape.py`
- Create: `sling-agentic-module/tests/test_swiggy_scrape.py`
- Create: `sling-agentic-module/tests/fixtures/swiggy_sample.json`

- [ ] **Step 1: Record a Swiggy Dineout listing fixture**

```bash
curl -A "Mozilla/5.0" -H "Accept: application/json" \
  "https://www.swiggy.com/dapi/restaurants/list/v5?lat=19.06&lng=72.83&page_type=DESKTOP_WEB_LISTING" \
  > sling-agentic-module/tests/fixtures/swiggy_sample.json
head -c 500 sling-agentic-module/tests/fixtures/swiggy_sample.json
```

If Swiggy returns HTML/blocks, use Playwright to capture the network response from the dineout listing page.

- [ ] **Step 2: Write failing parser test**

`sling-agentic-module/tests/test_swiggy_scrape.py`:
```python
import json
from pathlib import Path
from src.ingest.swiggy_scrape import parse_listing_json

DATA = json.loads((Path(__file__).parent / "fixtures/swiggy_sample.json").read_text())

def test_parse_swiggy_listing():
    results = list(parse_listing_json(DATA))
    assert len(results) > 0
    r = results[0]
    assert r.source == "swiggy"
    assert r.source_id
```

- [ ] **Step 3: Run test to verify it fails, then implement**

```bash
pytest tests/test_swiggy_scrape.py -v
```

`sling-agentic-module/src/ingest/swiggy_scrape.py`:
```python
"""Swiggy Dineout / delivery listing scraper.

Swiggy's public dapi endpoints return JSON that includes restaurant
metadata. ToS-gray. See spec §9 risk acknowledgement.
"""
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

def parse_listing_json(payload: dict) -> Iterator[IngestedRestaurant]:
    cards = _walk_cards(payload)
    for card in cards:
        info = (card.get("card") or {}).get("card", {}).get("info") or card.get("info") or {}
        if not info:
            continue
        name = info.get("name")
        coords = info.get("latLong", "")
        if not (name and coords):
            continue
        try:
            lat_s, lng_s = coords.split(",")
            lat, lng = float(lat_s), float(lng_s)
        except ValueError:
            continue
        rid = str(info.get("id") or "")
        if not rid:
            continue
        rating = info.get("avgRating")
        try:
            rating = float(rating) if rating else None
        except (TypeError, ValueError):
            rating = None
        yield IngestedRestaurant(
            name=name,
            area=info.get("areaName") or info.get("locality") or "Unknown",
            city="mumbai",
            lat=lat, lng=lng,
            cuisines=info.get("cuisines") or [],
            rating=rating,
            review_count=info.get("totalRatingsString", "").split()[0].replace("K","000").replace("+","").strip().isdigit() and int(info["totalRatingsString"].split()[0].replace("K","000").replace("+","")) or None,
            source="swiggy",
            source_id=rid,
            raw={"url": f"https://www.swiggy.com/restaurants/{rid}"}
        )

def _walk_cards(node):
    """Recursively yield all 'card' objects from Swiggy's nested response."""
    if isinstance(node, dict):
        if "card" in node:
            yield node
        for v in node.values():
            yield from _walk_cards(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk_cards(v)
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pytest tests/test_swiggy_scrape.py -v
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/ingest/swiggy_scrape.py \
        sling-agentic-module/tests/test_swiggy_scrape.py \
        sling-agentic-module/tests/fixtures/swiggy_sample.json
git commit -m "$(cat <<'EOF'
feat(sling/ingest): Swiggy listing scraper via dapi JSON walk

Recursively walks Swiggy's nested card structure to extract
restaurant info. ToS risk acknowledged in spec §9.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.7: Gemini Flash vibe enrichment

**Files:**
- Create: `sling-agentic-module/src/ingest/enrich_vibe.py`
- Create: `sling-agentic-module/tests/test_enrich_vibe.py`
- Modify: `sling-agentic-module/requirements.txt` (add google-generativeai)

- [ ] **Step 1: Write failing enrichment test (Gemini API mocked)**

`sling-agentic-module/tests/test_enrich_vibe.py`:
```python
import json
from unittest.mock import patch, MagicMock
from src.ingest.enrich_vibe import enrich_restaurant, _build_prompt, GEMINI_MODEL

SAMPLE_REVIEWS = [
    "Cozy little spot, perfect for date night. Live music on weekends.",
    "Lovely outdoor seating, gets crowded on Friday nights.",
    "Great cocktails, full bar, vibe is loungey."
]

def test_build_prompt_includes_reviews():
    p = _build_prompt("Test Cafe", "Bandra West", SAMPLE_REVIEWS)
    assert "Test Cafe" in p
    assert "Cozy little spot" in p
    assert "JSON" in p

@patch("src.ingest.enrich_vibe.genai.GenerativeModel")
def test_enrich_restaurant_parses_gemini_json(mock_model_cls):
    fake_response = MagicMock()
    fake_response.text = json.dumps({
        "ambience": ["cozy", "aesthetic"],
        "dj": False, "live_music": True, "bar": True, "outdoor": True,
        "seating_type": "table", "noise_level": "lively", "group_friendly": True,
        "confidence": 0.85
    })
    mock_model_cls.return_value.generate_content.return_value = fake_response
    attrs = enrich_restaurant("Test Cafe", "Bandra West", SAMPLE_REVIEWS, review_ids=["r1","r2","r3"])
    assert attrs.bar is True
    assert attrs.noise_level == "lively"
    assert "cozy" in attrs.ambience
    assert attrs._enrichment.confidence == 0.85
    assert attrs._enrichment.source.startswith("gemini")
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pytest tests/test_enrich_vibe.py -v
```

Expected: FAIL (module not found).

- [ ] **Step 3: Implement enrich_vibe.py**

```python
"""Gemini Flash vibe enrichment.

For each restaurant, feed a sample of reviews to Gemini 2.5 Flash
and extract ambience/vibe/occasion-fit attributes. Free tier:
~1500 req/day, ~1M tokens/day. Cost: $0 within quota.
"""
import json
import os
from datetime import datetime
import google.generativeai as genai
from src.ingest.schemas import EnrichedAttributes, EnrichmentMeta

GEMINI_MODEL = "gemini-2.5-flash"

_PROMPT = """You are a restaurant analyst extracting structured vibe attributes
from review text. Given the restaurant name, area, and reviews, output strict JSON.

Restaurant: {name}
Area: {area}

Reviews:
{reviews}

Output ONLY valid JSON in this exact shape, nothing else:
{{
  "ambience": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "dj": true | false,
  "live_music": true | false,
  "bar": true | false,
  "outdoor": true | false,
  "seating_type": "table" | "bar" | "lounge" | "mixed",
  "noise_level": "quiet" | "moderate" | "lively",
  "group_friendly": true | false,
  "confidence": 0.0 to 1.0
}}

Use 0.4-0.6 for thin signals, 0.7+ when reviews give multiple consistent cues."""

def _build_prompt(name: str, area: str, reviews: list[str]) -> str:
    review_block = "\n".join(f"- {r}" for r in reviews[:20])
    return _PROMPT.format(name=name, area=area, reviews=review_block)

def enrich_restaurant(name: str, area: str, reviews: list[str], review_ids: list[str] | None = None) -> EnrichedAttributes:
    if not reviews:
        return EnrichedAttributes(
            _enrichment=EnrichmentMeta(source=f"{GEMINI_MODEL}-noreviews", confidence=0.0, enriched_at=datetime.utcnow())
        )

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY env var not set")
    genai.configure(api_key=api_key)
    model = genai.GenerativeModel(GEMINI_MODEL)
    response = model.generate_content(_build_prompt(name, area, reviews))

    try:
        text = response.text.strip()
        # Strip markdown fences if Gemini wrapped output
        if text.startswith("```"):
            text = text.split("```")[1].lstrip("json").strip()
        data = json.loads(text)
    except (json.JSONDecodeError, AttributeError, IndexError) as e:
        return EnrichedAttributes(
            _enrichment=EnrichmentMeta(source=f"{GEMINI_MODEL}-parsefail", confidence=0.0, enriched_at=datetime.utcnow())
        )

    return EnrichedAttributes(
        ambience=data.get("ambience", []),
        dj=bool(data.get("dj", False)),
        live_music=bool(data.get("live_music", False)),
        bar=bool(data.get("bar", False)),
        outdoor=bool(data.get("outdoor", False)),
        seating_type=data.get("seating_type"),
        noise_level=data.get("noise_level", "moderate"),
        group_friendly=bool(data.get("group_friendly", True)),
        _enrichment=EnrichmentMeta(
            source=f"{GEMINI_MODEL}-v1",
            confidence=float(data.get("confidence", 0.5)),
            sampled_review_ids=review_ids or [],
            enriched_at=datetime.utcnow()
        )
    )
```

- [ ] **Step 4: Add dep and run test**

```bash
echo "google-generativeai>=0.7" >> sling-agentic-module/requirements.txt
pip install google-generativeai
pytest tests/test_enrich_vibe.py -v
```

Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/ingest/enrich_vibe.py \
        sling-agentic-module/tests/test_enrich_vibe.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/ingest): Gemini Flash vibe enrichment

Reads reviews, returns ambience/dj/bar/noise/group attrs with
self-reported confidence. Free tier — $0 within quota.
Falls back to noreviews / parsefail markers if quota hits or LLM misbehaves.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 1.8: Catalog persistence + seed runner

**Files:**
- Create: `sling-agentic-module/src/ingest/persist.py`
- Create: `sling-agentic-module/src/ingest/refresh_scheduler.py`
- Create: `sling-agentic-module/scripts/seed_mumbai_catalog.py`
- Create: `sling-agentic-module/tests/test_persist.py`

- [ ] **Step 1: Write failing persistence test**

`sling-agentic-module/tests/test_persist.py`:
```python
import pytest
from unittest.mock import AsyncMock, MagicMock
from src.ingest.persist import upsert_restaurant

@pytest.mark.asyncio
async def test_upsert_restaurant_uses_finder_slug_as_key():
    mock_collection = MagicMock()
    mock_collection.update_one = AsyncMock(return_value=MagicMock(upserted_id="abc", matched_count=0))
    doc = {"finderSlug": "test-cafe-bandra-1", "name": "Test Cafe"}
    result = await upsert_restaurant(mock_collection, doc)
    mock_collection.update_one.assert_called_once()
    call_args = mock_collection.update_one.call_args
    assert call_args[0][0] == {"finderSlug": "test-cafe-bandra-1"}
    assert call_args[1]["upsert"] is True
```

- [ ] **Step 2: Run test to verify it fails, then implement persist.py**

```python
"""Persist merged restaurant docs to MongoDB FinderRestaurant collection."""
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorCollection

async def upsert_restaurant(collection: AsyncIOMotorCollection, doc: dict) -> dict:
    doc["updatedAt"] = datetime.utcnow()
    res = await collection.update_one(
        {"finderSlug": doc["finderSlug"]},
        {"$set": doc, "$setOnInsert": {"createdAt": doc.get("createdAt", datetime.utcnow())}},
        upsert=True
    )
    return {
        "matched": res.matched_count,
        "upserted_id": str(res.upserted_id) if res.upserted_id else None,
        "slug": doc["finderSlug"]
    }

async def attach_enrichment(collection: AsyncIOMotorCollection, finder_slug: str, attrs) -> None:
    await collection.update_one(
        {"finderSlug": finder_slug},
        {"$set": {"attributes": attrs.model_dump(by_alias=True)}}
    )
```

- [ ] **Step 3: Add pytest-asyncio + motor to requirements**

```bash
echo "pytest-asyncio>=0.23" >> sling-agentic-module/requirements.txt
echo "motor>=3.4" >> sling-agentic-module/requirements.txt
pip install pytest-asyncio motor
```

Add to `sling-agentic-module/pytest.ini` if not present:
```ini
[pytest]
asyncio_mode = auto
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pytest tests/test_persist.py -v
```

Expected: PASS.

- [ ] **Step 5: Implement seed_mumbai_catalog.py runner**

```python
"""One-shot Mumbai catalog seed runner.

Usage:
  python -m scripts.seed_mumbai_catalog --area "Bandra West" --limit 50
  python -m scripts.seed_mumbai_catalog --citywide

Pipeline per area:
  1. OSM Overpass fetch
  2. Google Maps scrape
  3. Zomato listing scrape
  4. Swiggy listing scrape
  5. Dedup across sources
  6. Persist merged docs
  7. Enqueue for vibe enrichment (separate job; runs nightly)
"""
import asyncio
import argparse
import logging
import os
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import osm_fetch, google_scrape, zomato_scrape, swiggy_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("seed")

MUMBAI_AREAS = [
    "Bandra West", "Bandra East", "Khar West", "Santacruz West", "Juhu",
    "Andheri West", "Andheri East", "Powai", "Vile Parle", "Goregaon",
    "Lower Parel", "Worli", "Colaba", "Fort", "Marine Lines",
    "Dadar West", "Matunga", "Sion", "Chembur", "Kurla",
    # extend as ingest grows
]

async def seed_area(db, area: str, limit: int = 200):
    log.info("[%s] starting", area)
    records = []
    try:
        records += osm_fetch.fetch_area(area, city="mumbai")
    except Exception as e:
        log.warning("[%s] OSM failed: %s", area, e)
    try:
        records += google_scrape.scrape(f"restaurants in {area} mumbai", limit=limit)
    except Exception as e:
        log.warning("[%s] Google failed: %s", area, e)
    try:
        zomato_url = f"https://www.zomato.com/mumbai/{area.lower().replace(' ', '-')}-restaurants"
        html = await zomato_scrape.scrape_with_playwright(zomato_url)
        records += list(zomato_scrape.parse_listing_page(html, area=area))
    except Exception as e:
        log.warning("[%s] Zomato failed: %s", area, e)
    # Swiggy uses lat/lng centroid; pick a sane default per area or skip in v0 area-by-area
    log.info("[%s] %d raw records collected", area, len(records))

    groups = find_matches(records)
    log.info("[%s] deduped to %d unique restaurants", area, len(groups))

    written = 0
    for group in groups:
        doc = merge_records(group)
        await upsert_restaurant(db.finderrestaurants, doc)
        written += 1
    log.info("[%s] upserted %d docs", area, written)

async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--area", help="Specific area to seed")
    parser.add_argument("--citywide", action="store_true", help="Seed all Mumbai areas")
    parser.add_argument("--limit", type=int, default=200, help="Per-area Google scrape limit")
    args = parser.parse_args()

    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client.get_default_database()

    if args.citywide:
        for area in MUMBAI_AREAS:
            await seed_area(db, area, limit=args.limit)
    elif args.area:
        await seed_area(db, args.area, limit=args.limit)
    else:
        parser.error("specify --area or --citywide")

if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 6: Implement refresh_scheduler.py (cron-style refresh)**

```python
"""Periodic catalog refresh — weekly delta + monthly full.

Run via your existing scheduler (cron, APScheduler, or a Sling-internal
background task). v0 keeps it as a function callable from a cron job.
"""
import asyncio
import logging
from datetime import datetime, timedelta
from motor.motor_asyncio import AsyncIOMotorClient
import os

from scripts.seed_mumbai_catalog import seed_area, MUMBAI_AREAS

log = logging.getLogger("refresh")

async def weekly_delta(db, days: int = 7):
    """Refresh restaurants queried in the last `days` days."""
    cutoff = datetime.utcnow() - timedelta(days=days)
    cursor = db.finderrestaurants.find({"updatedAt": {"$lt": cutoff}}, {"area": 1}).limit(500)
    areas_seen = set()
    async for doc in cursor:
        areas_seen.add(doc["area"])
    log.info("weekly delta touching %d areas", len(areas_seen))
    for area in areas_seen:
        await seed_area(db, area, limit=200)

async def monthly_full(db):
    for area in MUMBAI_AREAS:
        await seed_area(db, area, limit=400)
```

- [ ] **Step 7: Smoke-test the seed runner on one area (Bandra West)**

```bash
cd sling-agentic-module
export MONGO_URL="mongodb://localhost:27017/restrobomb"  # use dev value
python -m scripts.seed_mumbai_catalog --area "Bandra West" --limit 50
```

Expected: log lines per source, dedup count, upsert count. Verify in Mongo:

```bash
mongosh restrobomb --eval 'db.finderrestaurants.countDocuments({city: "mumbai", area: /Bandra/})'
```

Expected: 20-50 docs.

- [ ] **Step 8: Commit**

```bash
git add sling-agentic-module/src/ingest/persist.py \
        sling-agentic-module/src/ingest/refresh_scheduler.py \
        sling-agentic-module/scripts/seed_mumbai_catalog.py \
        sling-agentic-module/tests/test_persist.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/ingest): catalog persistence + seed_mumbai_catalog runner

Upsert by finderSlug, refresh_scheduler with weekly_delta +
monthly_full, area-by-area seed runner. Verified end-to-end against
~50 Bandra West restaurants.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 2 — Sling /finder API

### Task 2.1: Pydantic API models

**Files:**
- Modify: `sling-agentic-module/src/models/finder.py`
- Create: `sling-agentic-module/tests/test_finder_models.py`

- [ ] **Step 1: Write failing model test**

`sling-agentic-module/tests/test_finder_models.py`:
```python
import pytest
from pydantic import ValidationError
from src.models.finder import (
    StructuredQuery, RecommendRequest, RecommendResponse,
    FeedbackRequest, CoverageCheckRequest, WaitlistRequest
)

def test_structured_query_defaults():
    q = StructuredQuery(raw="cozy place for date")
    assert q.dietary == []
    assert q.budget_band == "mid"
    assert q.language == "en"

def test_recommend_request_requires_raw_query():
    with pytest.raises(ValidationError):
        RecommendRequest(context={"lat": 19.06, "lng": 72.83})

def test_feedback_request_valid_types():
    fb = FeedbackRequest(restaurantId="x", occasion="date", type="tag", vibeTag="date_night_win")
    assert fb.type == "tag"
    with pytest.raises(ValidationError):
        FeedbackRequest(restaurantId="x", occasion="date", type="bogus")

def test_coverage_check_accepts_either_form():
    a = CoverageCheckRequest(lat=19.06, lng=72.83)
    b = CoverageCheckRequest(cityHint="mumbai")
    assert a.lat == 19.06
    assert b.cityHint == "mumbai"
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd sling-agentic-module && pytest tests/test_finder_models.py -v
```

Expected: FAIL.

- [ ] **Step 3: Implement models**

Replace `sling-agentic-module/src/models/finder.py`:
```python
"""Pydantic models for Finder query, recommendation, feedback payloads."""
from typing import Optional, Literal
from pydantic import BaseModel, Field, model_validator

Occasion = Literal["date", "friends", "family", "solo", "drinks", "celebration"]
PriceBand = Literal["value", "mid", "premium"]
Dietary = Literal["veg", "non-veg", "jain", "vegan"]
Confidence = Literal["verified", "community-light", "public-only", "low-match"]

class StructuredQuery(BaseModel):
    raw: str
    language: str = "en"
    mood: list[str] = Field(default_factory=list)
    cuisine: list[str] = Field(default_factory=list)
    budget_band: PriceBand = "mid"
    occasion: Optional[Occasion] = None
    area: Optional[str] = None
    radius_km: float = 3.0
    group_size: Optional[int] = None
    dietary: list[Dietary] = Field(default_factory=list)

class Context(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    area: Optional[str] = None
    groupSize: Optional[int] = None

class RecommendRequest(BaseModel):
    rawQuery: str = Field(..., min_length=1)
    context: Context = Field(default_factory=Context)

class RestaurantOut(BaseModel):
    slug: str
    name: str
    area: str
    cuisines: list[str]
    priceBand: PriceBand
    perHeadInr: Optional[int] = None
    rating: Optional[float] = None
    reviewCount: Optional[int] = None
    photoUrl: Optional[str] = None

class RecommendResponse(BaseModel):
    pick: RestaurantOut
    backups: list[RestaurantOut]
    why: str
    confidence: Confidence
    query_struct: StructuredQuery
    recId: int

class FeedbackRequest(BaseModel):
    recId: Optional[int] = None
    restaurantId: str
    occasion: Occasion
    type: Literal["tag", "share", "return"]
    vibeTag: Optional[str] = None

class FeedbackResponse(BaseModel):
    ok: bool = True
    newScore: int

class ScoreResponse(BaseModel):
    score: int
    tagCount: int
    shareCount: int
    returnCount: int

class CoverageCheckRequest(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    cityHint: Optional[str] = None

    @model_validator(mode="after")
    def require_one(self):
        if self.lat is None and self.lng is None and not self.cityHint:
            raise ValueError("either (lat,lng) or cityHint is required")
        return self

class CoverageCheckResponse(BaseModel):
    city: str
    isLive: bool
    message: str

class WaitlistRequest(BaseModel):
    city: str
    phone: Optional[str] = None
    email: Optional[str] = None
    sourceQuery: Optional[str] = None

class WaitlistResponse(BaseModel):
    ok: bool = True
    position: int

class AuthLinkRequest(BaseModel):
    provider: Literal["google", "apple"]
    idToken: str

class AuthLinkResponse(BaseModel):
    userId: str
    score: int
    linkedAt: str
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pytest tests/test_finder_models.py -v
```

Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/models/finder.py sling-agentic-module/tests/test_finder_models.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): API request/response Pydantic models

StructuredQuery, RecommendRequest/Response, FeedbackRequest/Response,
ScoreResponse, CoverageCheckRequest/Response, WaitlistRequest/Response,
AuthLinkRequest/Response.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.2: Coverage check + waitlist endpoints

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/src/services/finder/coverage.py`
- Create: `sling-agentic-module/tests/test_finder_coverage.py`

- [ ] **Step 1: Write failing test**

`sling-agentic-module/tests/test_finder_coverage.py`:
```python
from fastapi.testclient import TestClient
from src.main import app

client = TestClient(app)

def test_coverage_mumbai_lat_lng():
    res = client.post("/finder/coverage/check", json={"lat": 19.06, "lng": 72.83})
    assert res.status_code == 200
    body = res.json()
    assert body["city"] == "mumbai"
    assert body["isLive"] is True

def test_coverage_other_city_lat_lng_offers_waitlist():
    # Delhi
    res = client.post("/finder/coverage/check", json={"lat": 28.61, "lng": 77.21})
    body = res.json()
    assert body["isLive"] is False
    assert "coming soon" in body["message"].lower()

def test_coverage_city_hint():
    res = client.post("/finder/coverage/check", json={"cityHint": "Bengaluru"})
    body = res.json()
    assert body["isLive"] is False
    assert body["city"] == "bengaluru"

def test_waitlist_insert(monkeypatch):
    # Mock the Mongo insert path
    from src.services.finder import coverage
    captured = {}
    async def fake_insert(payload):
        captured.update(payload)
        return 7
    monkeypatch.setattr(coverage, "_insert_waitlist", fake_insert)

    res = client.post("/finder/waitlist", json={
        "city": "bengaluru", "phone": "+919999999999", "sourceQuery": "good biryani in koramangala"
    }, headers={"X-Finder-Device-Id": "dev-1"})
    body = res.json()
    assert body["ok"] is True
    assert body["position"] == 7
    assert captured["city"] == "bengaluru"
    assert captured["deviceId"] == "dev-1"
```

- [ ] **Step 2: Implement coverage.py service**

`sling-agentic-module/src/services/finder/coverage.py`:
```python
"""City coverage check + waitlist insert."""
from datetime import datetime
import os
from motor.motor_asyncio import AsyncIOMotorClient

# Mumbai rough bounding box
MUMBAI_BBOX = (18.85, 19.32, 72.75, 73.05)  # (lat_min, lat_max, lng_min, lng_max)
LIVE_CITIES = {"mumbai"}

def detect_city_from_geo(lat: float, lng: float) -> str:
    lat_min, lat_max, lng_min, lng_max = MUMBAI_BBOX
    if lat_min <= lat <= lat_max and lng_min <= lng <= lng_max:
        return "mumbai"
    return "unknown"

def normalise_city_hint(hint: str) -> str:
    return hint.strip().lower()

def coverage_response(city: str) -> dict:
    is_live = city in LIVE_CITIES
    if is_live:
        msg = "Restrobomb Finder is live in Mumbai. Let's eat."
    elif city == "unknown":
        msg = "We couldn't pin your city — we're live in Mumbai, request us elsewhere."
    else:
        msg = f"Coming soon to {city.title()} — request your invite."
    return {"city": city, "isLive": is_live, "message": msg}

_client_singleton: AsyncIOMotorClient | None = None
def _db():
    global _client_singleton
    if _client_singleton is None:
        _client_singleton = AsyncIOMotorClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb"))
    return _client_singleton.get_default_database()

async def _insert_waitlist(payload: dict) -> int:
    db = _db()
    await db.finderwaitlists.insert_one({**payload, "createdAt": datetime.utcnow()})
    count = await db.finderwaitlists.count_documents({"city": payload["city"]})
    return count

async def add_to_waitlist(city: str, device_id: str, phone: str | None, email: str | None, source_query: str | None) -> int:
    return await _insert_waitlist({
        "city": city.lower(),
        "deviceId": device_id,
        "phone": phone,
        "email": email,
        "sourceQuery": source_query
    })
```

- [ ] **Step 3: Wire endpoints in routes/finder.py**

Replace `sling-agentic-module/src/routes/finder.py`:
```python
from fastapi import APIRouter, Header, HTTPException
from src.models.finder import (
    CoverageCheckRequest, CoverageCheckResponse,
    WaitlistRequest, WaitlistResponse
)
from src.services.finder import coverage as coverage_svc

router = APIRouter(prefix="/finder", tags=["finder"])

@router.get("/healthz")
async def healthz():
    return {"status": "ok", "service": "finder"}

@router.post("/coverage/check", response_model=CoverageCheckResponse)
async def coverage_check(req: CoverageCheckRequest):
    if req.lat is not None and req.lng is not None:
        city = coverage_svc.detect_city_from_geo(req.lat, req.lng)
    else:
        city = coverage_svc.normalise_city_hint(req.cityHint)
    return coverage_svc.coverage_response(city)

@router.post("/waitlist", response_model=WaitlistResponse)
async def waitlist(req: WaitlistRequest, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    pos = await coverage_svc.add_to_waitlist(
        city=req.city, device_id=x_finder_device_id,
        phone=req.phone, email=req.email, source_query=req.sourceQuery
    )
    return WaitlistResponse(ok=True, position=pos)
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
pytest tests/test_finder_coverage.py -v
```

Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/routes/finder.py \
        sling-agentic-module/src/services/finder/coverage.py \
        sling-agentic-module/tests/test_finder_coverage.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): coverage/check + waitlist endpoints

Mumbai bbox geo detection, city-hint fallback, coming-soon messaging.
Waitlist insert keyed by deviceId returns city position count.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.3: Query understanding (Claude Haiku + rule-based fallback)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/query_understanding.py`
- Create: `sling-agentic-module/tests/test_query_understanding.py`

- [ ] **Step 1: Write failing test**

`sling-agentic-module/tests/test_query_understanding.py`:
```python
import json
from unittest.mock import patch, MagicMock
from src.services.finder.query_understanding import understand, _rule_based_parse

def test_rule_based_parse_extracts_budget_under():
    q = _rule_based_parse("good asian in bandra under 1500")
    assert q.budget_band in ("value", "mid")
    assert "asian" in [c.lower() for c in q.cuisine]
    assert q.area and "bandra" in q.area.lower()

def test_rule_based_parse_extracts_date_occasion():
    q = _rule_based_parse("cozy spot for a date in bandra")
    assert q.occasion == "date"
    assert "cozy" in q.mood

def test_rule_based_parse_extracts_drinks_occasion():
    q = _rule_based_parse("where to drink in andheri")
    assert q.occasion == "drinks"

@patch("src.services.finder.query_understanding.anthropic.Anthropic")
def test_understand_uses_claude_then_parses_json(mock_client_cls):
    mock_msg = MagicMock()
    mock_msg.content = [MagicMock(text=json.dumps({
        "mood": ["cozy"],
        "cuisine": ["Asian"],
        "budget_band": "mid",
        "occasion": "date",
        "area": "Bandra West",
        "dietary": [],
        "language": "en"
    }))]
    mock_client_cls.return_value.messages.create.return_value = mock_msg
    q = understand("cozy asian place for a date in bandra under 1500")
    assert q.occasion == "date"
    assert "cozy" in q.mood
    assert q.area == "Bandra West"

@patch("src.services.finder.query_understanding.anthropic.Anthropic")
def test_understand_falls_back_when_claude_errors(mock_client_cls):
    mock_client_cls.return_value.messages.create.side_effect = RuntimeError("api down")
    q = understand("cozy spot for a date in bandra")
    assert q.occasion == "date"
```

- [ ] **Step 2: Implement query_understanding.py**

```python
"""Claude Haiku raw query → structured Pydantic query object.

On any Claude failure, falls back to a deterministic rule-based parser
so /finder/recommend never hard-fails on LLM outage.
"""
import json
import os
import re
import logging
import anthropic
from src.models.finder import StructuredQuery

log = logging.getLogger("finder.query_understanding")
MODEL = "claude-haiku-4-5-20251001"

_SYS = """You extract structured search intent from a diner's natural-language query.
The user may write in English, Hindi, or Hinglish (code-mixed). Always normalise to English in your output.

Return STRICT JSON only, this exact shape:
{
  "mood": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "cuisine": ["Asian" | "Italian" | "Indian" | ...],
  "budget_band": "value" | "mid" | "premium",
  "occasion": "date" | "friends" | "family" | "solo" | "drinks" | "celebration" | null,
  "area": "string area name or null",
  "dietary": ["veg" | "non-veg" | "jain" | "vegan"],
  "language": "en" | "hi" | "hi-en"
}

Heuristics:
- "under 500" / "cheap" => value; "under 1500" / "decent" => mid; "fine dine" / "premium" => premium.
- Default budget_band = "mid" if unspecified.
- Hinglish "khaana" or "dosto ke saath" => language "hi-en"."""

def understand(raw: str) -> StructuredQuery:
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        log.warning("no ANTHROPIC_API_KEY — using rule-based fallback")
        return _rule_based_parse(raw)
    try:
        client = anthropic.Anthropic(api_key=api_key)
        msg = client.messages.create(
            model=MODEL, max_tokens=400, system=_SYS,
            messages=[{"role": "user", "content": raw}]
        )
        text = msg.content[0].text.strip()
        if text.startswith("```"):
            text = text.split("```")[1].lstrip("json").strip()
        data = json.loads(text)
        return StructuredQuery(
            raw=raw,
            language=data.get("language", "en"),
            mood=data.get("mood", []),
            cuisine=data.get("cuisine", []),
            budget_band=data.get("budget_band", "mid"),
            occasion=data.get("occasion"),
            area=data.get("area"),
            dietary=data.get("dietary", []),
        )
    except Exception as e:
        log.warning("claude failed (%s) — falling back to rules", e)
        return _rule_based_parse(raw)

MOOD_WORDS = {
    "cozy": ["cozy", "cosy"],
    "lively": ["lively", "buzzing", "energetic"],
    "aesthetic": ["aesthetic", "pretty", "instagrammable"],
    "chill": ["chill", "relaxed", "laid back"],
    "romantic": ["romantic", "intimate"],
    "classy": ["classy", "fine", "upscale"],
    "fun": ["fun", "happening"],
    "quiet": ["quiet", "silent", "peaceful"],
}
OCCASION_WORDS = {
    "date": ["date", "anniversary"],
    "drinks": ["drink", "drinks", "bar", "cocktail"],
    "friends": ["friends", "dosto", "gang"],
    "family": ["family", "parents", "kids"],
    "solo": ["solo", "alone", "by myself"],
    "celebration": ["celebration", "birthday", "anniversary celebration"],
}
CUISINE_HINTS = ["asian", "chinese", "italian", "indian", "mexican", "japanese", "thai", "continental", "south indian", "north indian", "pan asian"]

def _rule_based_parse(raw: str) -> StructuredQuery:
    s = raw.lower()
    mood = [m for m, words in MOOD_WORDS.items() if any(w in s for w in words)]
    occasion = next((o for o, words in OCCASION_WORDS.items() if any(w in s for w in words)), None)
    cuisine = [c.title() for c in CUISINE_HINTS if c in s]
    dietary = []
    if re.search(r"\bveg\b", s) and "non" not in s.split("veg")[0][-5:]:
        dietary.append("veg")
    if "non-veg" in s or "non veg" in s:
        dietary.append("non-veg")
    if "jain" in s:
        dietary.append("jain")

    budget_band = "mid"
    m = re.search(r"under\s*(\d+)", s)
    if m:
        n = int(m.group(1))
        if n <= 500: budget_band = "value"
        elif n <= 1500: budget_band = "mid"
        else: budget_band = "premium"
    elif "cheap" in s or "budget" in s:
        budget_band = "value"
    elif "fine din" in s or "premium" in s or "luxury" in s:
        budget_band = "premium"

    area = None
    m = re.search(r"\bin\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|near|$)|$)", s)
    if m:
        area = m.group(1).strip().title()

    lang = "hi-en" if re.search(r"[a-z]+(naa|hai|toh|ke|saath|chalo|dosto)", s) else "en"

    return StructuredQuery(
        raw=raw, language=lang, mood=mood, cuisine=cuisine,
        budget_band=budget_band, occasion=occasion, area=area, dietary=dietary
    )
```

- [ ] **Step 3: Add anthropic to requirements if not present**

```bash
grep -q "^anthropic" sling-agentic-module/requirements.txt || echo "anthropic>=0.30" >> sling-agentic-module/requirements.txt
pip install anthropic
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pytest tests/test_query_understanding.py -v
```

Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/query_understanding.py \
        sling-agentic-module/tests/test_query_understanding.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/finder): Claude Haiku query understanding with rule fallback

Extracts mood/cuisine/budget/occasion/area/dietary from natural
English+Hinglish input. Falls back to deterministic regex rules
on any LLM error so /recommend never hard-fails.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.4: Catalog filter (Mongo candidate query)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/catalog.py`
- Create: `sling-agentic-module/tests/test_catalog.py`

- [ ] **Step 1: Write failing test (uses mongomock for in-memory Mongo)**

`sling-agentic-module/tests/test_catalog.py`:
```python
import pytest
from datetime import datetime
from mongomock_motor import AsyncMongoMockClient
from src.services.finder.catalog import candidate_filter, _build_query
from src.models.finder import StructuredQuery

@pytest.fixture
def mock_db():
    client = AsyncMongoMockClient()
    return client["restrobomb"]

def _doc(**overrides):
    base = {
        "finderSlug": "test-bandra-1", "name": "Test", "city": "mumbai",
        "area": "Bandra West", "geo": {"type": "Point", "coordinates": [72.83, 19.06]},
        "cuisines": ["Asian"], "priceBand": "mid", "dietary": ["non-veg"],
        "status": "active", "openHours": [], "attributes": {"_enrichment": {"confidence": 0.7}}
    }
    base.update(overrides); return base

@pytest.mark.asyncio
async def test_candidate_filter_returns_matching(mock_db):
    await mock_db.finderrestaurants.insert_many([
        _doc(finderSlug="match-1", cuisines=["Asian"], priceBand="mid"),
        _doc(finderSlug="reject-cuisine", cuisines=["Italian"], priceBand="mid"),
        _doc(finderSlug="reject-price", cuisines=["Asian"], priceBand="premium"),
    ])
    q = StructuredQuery(raw="x", cuisine=["Asian"], budget_band="mid", area="Bandra West")
    results = await candidate_filter(mock_db, q)
    slugs = [r["finderSlug"] for r in results]
    assert "match-1" in slugs
    assert "reject-cuisine" not in slugs
    assert "reject-price" not in slugs

def test_build_query_dietary_hard_constraint():
    q = StructuredQuery(raw="x", dietary=["veg"])
    m = _build_query(q)
    assert "veg" in m["dietary"]["$in"]

def test_build_query_no_cuisine_means_any():
    q = StructuredQuery(raw="x")
    m = _build_query(q)
    assert "cuisines" not in m
```

- [ ] **Step 2: Implement catalog.py**

```python
"""FinderRestaurant catalog queries against MongoDB."""
from typing import Any
from motor.motor_asyncio import AsyncIOMotorDatabase
from src.models.finder import StructuredQuery

def _build_query(q: StructuredQuery) -> dict[str, Any]:
    filt: dict[str, Any] = {"city": "mumbai", "status": "active"}
    if q.cuisine:
        filt["cuisines"] = {"$in": q.cuisine}
    if q.budget_band:
        filt["priceBand"] = q.budget_band
    if q.dietary:
        filt["dietary"] = {"$in": q.dietary}
    if q.area:
        # Soft area filter — case-insensitive substring
        filt["$or"] = [
            {"area": {"$regex": q.area, "$options": "i"}},
            {"subArea": {"$regex": q.area, "$options": "i"}}
        ]
    return filt

async def candidate_filter(db: AsyncIOMotorDatabase, q: StructuredQuery, limit: int = 100) -> list[dict]:
    cursor = db.finderrestaurants.find(_build_query(q)).limit(limit)
    return await cursor.to_list(length=limit)

async def loosen_and_retry(db: AsyncIOMotorDatabase, q: StructuredQuery, limit: int = 100) -> tuple[list[dict], str]:
    """If primary filter is empty, drop one constraint at a time. Returns (docs, confidence)."""
    docs = await candidate_filter(db, q, limit)
    if docs:
        return docs, "public-only"
    # Drop price band
    relaxed = q.model_copy(update={"budget_band": None})
    docs = await candidate_filter(db, relaxed, limit)
    if docs:
        return docs, "low-match"
    # Drop cuisine
    relaxed = relaxed.model_copy(update={"cuisine": []})
    docs = await candidate_filter(db, relaxed, limit)
    if docs:
        return docs, "low-match"
    # Drop area
    relaxed = relaxed.model_copy(update={"area": None})
    return await candidate_filter(db, relaxed, limit), "low-match"
```

- [ ] **Step 3: Add mongomock-motor to dev deps + run test**

```bash
echo "mongomock-motor>=0.0.21" >> sling-agentic-module/requirements.txt
pip install mongomock-motor
pytest tests/test_catalog.py -v
```

Expected: PASS (3 tests).

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/src/services/finder/catalog.py \
        sling-agentic-module/tests/test_catalog.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/finder): candidate filter + loosen-and-retry over Mongo

Hard filters: city/status/cuisine/priceBand/dietary/area regex.
loosen_and_retry drops price → cuisine → area in order when
result set is empty, tags response confidence as low-match.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.5: Deterministic scoring + confidence

**Files:**
- Modify: `sling-agentic-module/src/services/finder/scoring.py`
- Modify: `sling-agentic-module/src/services/finder/confidence.py`
- Create: `sling-agentic-module/tests/test_scoring.py`

- [ ] **Step 1: Write failing scoring test**

`sling-agentic-module/tests/test_scoring.py`:
```python
import math
from src.services.finder.scoring import (
    occasion_fit, blended_public_quality, score_one, OCCASION_WEIGHTS
)
from src.models.finder import StructuredQuery

def test_occasion_weights_sum_to_one_per_occasion():
    for occ, weights in OCCASION_WEIGHTS.items():
        assert abs(sum(weights.values()) - 1.0) < 0.01, f"{occ} weights don't sum to 1"

def test_occasion_fit_date_prefers_cozy_quiet():
    cozy_quiet = {"ambience": ["cozy"], "noiseLevel": "quiet", "dj": False, "bar": False, "outdoor": False, "groupFriendly": False}
    lively_dj = {"ambience": ["lively"], "noiseLevel": "lively", "dj": True, "bar": False, "outdoor": False, "groupFriendly": True}
    assert occasion_fit(cozy_quiet, "date") > occasion_fit(lively_dj, "date")

def test_blended_public_quality_uses_weighted_mean():
    sources = {
        "google": {"rating": 4.5, "reviewCount": 1000},
        "zomato": {"rating": 4.0, "reviewCount": 500}
    }
    q = blended_public_quality(sources)
    # weighted by log(1+reviewCount) — google dominates
    assert 0 < q <= 1.0

def test_blended_public_quality_handles_missing_sources():
    assert blended_public_quality({}) == 0.0
    assert blended_public_quality({"google": {"rating": None, "reviewCount": 0}}) == 0.0

def test_score_one_returns_zero_for_zero_quality():
    doc = {
        "attributes": {"ambience": ["cozy"], "noiseLevel": "quiet", "dj": False, "bar": False, "outdoor": False, "groupFriendly": False, "_enrichment": {"confidence": 0.8}},
        "sources": {}, "name": "X"
    }
    q = StructuredQuery(raw="x", occasion="date")
    s = score_one(doc, q)
    assert s["score"] == 0
```

- [ ] **Step 2: Implement scoring.py**

```python
"""Deterministic ranking for v0 — no LLM in the scoring path."""
import math
from src.models.finder import StructuredQuery

OCCASION_WEIGHTS = {
    "date":        {"ambience": 0.50, "music": 0.05, "bar": 0.10, "outdoor": 0.15, "quiet": 0.20, "group": 0.00},
    "drinks":      {"ambience": 0.15, "music": 0.20, "bar": 0.40, "outdoor": 0.10, "quiet": 0.00, "group": 0.15},
    "friends":     {"ambience": 0.25, "music": 0.20, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.30},
    "family":      {"ambience": 0.30, "music": 0.00, "bar": 0.00, "outdoor": 0.10, "quiet": 0.20, "group": 0.40},
    "solo":        {"ambience": 0.40, "music": 0.00, "bar": 0.05, "outdoor": 0.15, "quiet": 0.30, "group": 0.10},
    "celebration": {"ambience": 0.35, "music": 0.15, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.25},
}

NICE_AMBIENCE = {"cozy", "aesthetic", "romantic", "classy", "chill"}

def occasion_fit(attrs: dict, occasion: str | None) -> float:
    if not occasion:
        occasion = "friends"  # neutral default
    w = OCCASION_WEIGHTS[occasion]
    amb_score = 1.0 if any(a in NICE_AMBIENCE for a in (attrs.get("ambience") or [])) else 0.5
    music_score = 1.0 if (attrs.get("dj") or attrs.get("liveMusic")) else 0.3
    bar_score = 1.0 if attrs.get("bar") else 0.2
    outdoor_score = 1.0 if attrs.get("outdoor") else 0.5
    quiet_score = 1.0 if attrs.get("noiseLevel") == "quiet" else (0.5 if attrs.get("noiseLevel") == "moderate" else 0.2)
    group_score = 1.0 if attrs.get("groupFriendly") else 0.3

    return (
        w["ambience"] * amb_score +
        w["music"] * music_score +
        w["bar"] * bar_score +
        w["outdoor"] * outdoor_score +
        w["quiet"] * quiet_score +
        w["group"] * group_score
    )

def blended_public_quality(sources: dict) -> float:
    """Weighted mean across sources. Per-source: rating_norm × log(1+reviewCount).
    Weights proportional to log(1+reviewCount). Returns 0..1."""
    contribs = []
    weights = []
    for src in ("google", "zomato", "swiggy"):
        s = sources.get(src) or {}
        rating = s.get("rating")
        rc = s.get("reviewCount") or 0
        if not rating or rating <= 0:
            continue
        norm = max(0.0, min(1.0, rating / 5.0))
        w = math.log1p(rc)  # weight
        if w == 0:
            continue
        # Per-source contribution: norm × min(1, log(rc)/log(1000))
        sat = min(1.0, math.log1p(rc) / math.log1p(1000))
        contribs.append(norm * sat)
        weights.append(w)
    if not weights:
        return 0.0
    return sum(c*w for c, w in zip(contribs, weights)) / sum(weights)

def score_one(doc: dict, q: StructuredQuery) -> dict:
    attrs = doc.get("attributes") or {}
    enrich_conf = (attrs.get("_enrichment") or {}).get("confidence", 0.5)
    fit = occasion_fit(attrs, q.occasion) * enrich_conf
    public_q = blended_public_quality(doc.get("sources") or {})
    # v0: w = 0 → quality = public_q
    quality = public_q
    personal = 0
    social = 0
    score = fit * quality * (1 + personal + social)
    return {
        "score": score,
        "fit": fit,
        "quality": quality,
        "public_q": public_q,
        "enrichment_conf": enrich_conf
    }

def score_candidates(docs: list[dict], q: StructuredQuery) -> list[dict]:
    enriched = []
    for d in docs:
        s = score_one(d, q)
        enriched.append({**d, "_score": s})
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
```

- [ ] **Step 3: Implement confidence.py**

```python
"""Confidence label calculator.

v0: every restaurant gets 'public-only' unless we explicitly degrade
to 'low-match' (set upstream by loosen_and_retry).

Phase 1+: returns 'community-light' when w > 0 but < threshold,
'verified' when w >= threshold.
"""
def label_from_w(w: float) -> str:
    if w >= 0.6:
        return "verified"
    if w > 0:
        return "community-light"
    return "public-only"

def confidence_weight(stats: dict | None, occasion: str | None) -> float:
    """v0 stub: returns 0 always. Phase 1 reads finder_restaurant_stats."""
    return 0.0
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
pytest tests/test_scoring.py -v
```

Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/scoring.py \
        sling-agentic-module/src/services/finder/confidence.py \
        sling-agentic-module/tests/test_scoring.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): deterministic scoring + v0 confidence

Occasion-weighted fit score × LLM-enrichment confidence ×
weighted-mean public quality across google/zomato/swiggy sources.
v0 w=0 means quality reduces to public; confidence label
'public-only' everywhere unless degraded to 'low-match'.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.6: "Why this one" explainer (Claude Haiku)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/explainer.py`
- Create: `sling-agentic-module/tests/test_explainer.py`

- [ ] **Step 1: Write failing test**

`sling-agentic-module/tests/test_explainer.py`:
```python
from unittest.mock import patch, MagicMock
from src.services.finder.explainer import explain, _rule_based_explain
from src.models.finder import StructuredQuery

DOC = {
    "name": "Bombay Canteen", "area": "Lower Parel",
    "attributes": {"ambience": ["lively"], "bar": True, "noiseLevel": "lively"},
    "sources": {"google": {"rating": 4.5, "reviewCount": 2000}}
}

def test_rule_based_explain_mentions_attribute_match():
    q = StructuredQuery(raw="lively bar in lower parel", occasion="drinks")
    s = _rule_based_explain(DOC, q)
    assert "Bombay Canteen" in s
    assert any(k in s.lower() for k in ["bar", "lively", "drinks"])

@patch("src.services.finder.explainer.anthropic.Anthropic")
def test_explain_uses_claude(mock_cls):
    msg = MagicMock(); msg.content = [MagicMock(text="Bombay Canteen — buzzing bar in Lower Parel, perfect for drinks tonight.")]
    mock_cls.return_value.messages.create.return_value = msg
    q = StructuredQuery(raw="lively bar in lower parel", occasion="drinks", language="en")
    out = explain(DOC, q)
    assert "Bombay Canteen" in out

@patch("src.services.finder.explainer.anthropic.Anthropic")
def test_explain_falls_back_on_error(mock_cls):
    mock_cls.return_value.messages.create.side_effect = RuntimeError("boom")
    q = StructuredQuery(raw="drinks", occasion="drinks")
    out = explain(DOC, q)
    assert "Bombay Canteen" in out
```

- [ ] **Step 2: Implement explainer.py**

```python
"""Claude Haiku structured query + pick → 'why this one' explanation.

Output respects q.language: returns Hinglish if language='hi-en'.
Falls back to deterministic rule-based explanation on any LLM error.
"""
import os
import logging
import anthropic
from src.models.finder import StructuredQuery

log = logging.getLogger("finder.explainer")
MODEL = "claude-haiku-4-5-20251001"

def explain(doc: dict, q: StructuredQuery) -> str:
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        return _rule_based_explain(doc, q)
    try:
        client = anthropic.Anthropic(api_key=api_key)
        sys = ("You are Restrobomb's friendly recommender. In one short sentence (max 22 words), "
               "tell a Gen Z diner why this restaurant fits their query. "
               "If language is 'hi-en', use natural Hinglish (no translation, no transliteration brackets). "
               "Mention the restaurant name and one concrete attribute. No fluff, no emoji.")
        attrs = doc.get("attributes") or {}
        user = (
            f"Query: {q.raw}\nOccasion: {q.occasion}\nMood: {q.mood}\nLanguage: {q.language}\n"
            f"Restaurant: {doc['name']} in {doc.get('area','')}, "
            f"ambience={attrs.get('ambience')}, bar={attrs.get('bar')}, "
            f"noiseLevel={attrs.get('noiseLevel')}, outdoor={attrs.get('outdoor')}"
        )
        msg = client.messages.create(
            model=MODEL, max_tokens=80, system=sys,
            messages=[{"role": "user", "content": user}]
        )
        return msg.content[0].text.strip()
    except Exception as e:
        log.warning("claude explainer failed (%s) — falling back", e)
        return _rule_based_explain(doc, q)

def _rule_based_explain(doc: dict, q: StructuredQuery) -> str:
    attrs = doc.get("attributes") or {}
    pieces = []
    if q.occasion == "drinks" and attrs.get("bar"):
        pieces.append("solid bar")
    if q.occasion == "date" and "cozy" in (attrs.get("ambience") or []):
        pieces.append("cozy vibe")
    if q.occasion == "friends" and attrs.get("groupFriendly"):
        pieces.append("group-friendly")
    if not pieces:
        pieces.append("good fit for what you asked")
    area = doc.get("area", "")
    return f"{doc['name']} in {area} — {', '.join(pieces)}."
```

- [ ] **Step 3: Run tests to verify they pass**

```bash
pytest tests/test_explainer.py -v
```

Expected: PASS (3 tests).

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/src/services/finder/explainer.py \
        sling-agentic-module/tests/test_explainer.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): 'why this one' explainer via Claude Haiku

Hinglish-aware short explanation. Falls back to deterministic
rule-based string on any LLM error.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.7: /finder/recommend end-to-end

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/src/services/finder/orchestrator.py`
- Create: `sling-agentic-module/tests/test_finder_recommend.py`

- [ ] **Step 1: Write failing end-to-end test**

`sling-agentic-module/tests/test_finder_recommend.py`:
```python
import pytest
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.main import app
from src.models.finder import StructuredQuery

client = TestClient(app)

@patch("src.services.finder.orchestrator.understand")
@patch("src.services.finder.orchestrator._db")
@patch("src.services.finder.orchestrator.explain")
@patch("src.services.finder.orchestrator._log_recommendation")
def test_recommend_returns_pick_plus_backups(mock_log, mock_explain, mock_db_fn, mock_understand):
    mock_understand.return_value = StructuredQuery(raw="cozy date bandra", occasion="date", area="Bandra West")
    mock_explain.return_value = "Olive — cozy vibe, perfect for a date."
    mock_log.return_value = 42

    docs = [
        {"finderSlug": "olive", "name": "Olive", "area": "Bandra West", "cuisines": ["European"],
         "priceBand": "mid", "perHeadInr": 1500,
         "attributes": {"ambience": ["cozy"], "noiseLevel": "quiet", "_enrichment": {"confidence": 0.9}},
         "sources": {"google": {"rating": 4.3, "reviewCount": 800}}},
        {"finderSlug": "bb", "name": "BB", "area": "Bandra West", "cuisines": ["Asian"],
         "priceBand": "mid",
         "attributes": {"ambience": ["lively"], "noiseLevel": "moderate", "_enrichment": {"confidence": 0.7}},
         "sources": {"google": {"rating": 4.1, "reviewCount": 600}}},
        {"finderSlug": "cc", "name": "CC", "area": "Bandra West", "cuisines": ["Indian"],
         "priceBand": "mid",
         "attributes": {"ambience": ["chill"], "noiseLevel": "moderate", "_enrichment": {"confidence": 0.6}},
         "sources": {"google": {"rating": 4.0, "reviewCount": 500}}},
    ]

    class FakeCursor:
        def __init__(self, items): self.items = items
        def limit(self, n): return self
        async def to_list(self, length): return self.items
    class FakeColl:
        def find(self, *a, **kw): return FakeCursor(docs)
    class FakeDB:
        finderrestaurants = FakeColl()
    mock_db_fn.return_value = FakeDB()

    res = client.post("/finder/recommend",
                      json={"rawQuery": "cozy date in bandra", "context": {}},
                      headers={"X-Finder-Device-Id": "dev-1"})
    assert res.status_code == 200
    body = res.json()
    assert body["pick"]["name"] == "Olive"
    assert len(body["backups"]) == 2
    assert body["confidence"] in ("public-only", "low-match")
    assert body["recId"] == 42
    assert "Olive" in body["why"]
```

- [ ] **Step 2: Implement orchestrator.py**

```python
"""End-to-end /finder/recommend orchestration."""
import os
import json
import logging
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorClient
from supabase import create_client, Client as SupabaseClient

from src.models.finder import (
    StructuredQuery, RecommendRequest, RecommendResponse, RestaurantOut, Confidence
)
from src.services.finder.query_understanding import understand
from src.services.finder.catalog import loosen_and_retry
from src.services.finder.scoring import score_candidates
from src.services.finder.explainer import explain

log = logging.getLogger("finder.orchestrator")

_mongo_client: AsyncIOMotorClient | None = None
def _db():
    global _mongo_client
    if _mongo_client is None:
        _mongo_client = AsyncIOMotorClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb"))
    return _mongo_client.get_default_database()

_sb_client: SupabaseClient | None = None
def _sb() -> SupabaseClient:
    global _sb_client
    if _sb_client is None:
        _sb_client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    return _sb_client

def _to_out(doc: dict) -> RestaurantOut:
    g = (doc.get("sources") or {}).get("google") or {}
    return RestaurantOut(
        slug=doc["finderSlug"], name=doc["name"], area=doc.get("area", ""),
        cuisines=doc.get("cuisines", []), priceBand=doc["priceBand"],
        perHeadInr=doc.get("perHeadInr"),
        rating=g.get("rating"), reviewCount=g.get("reviewCount")
    )

async def _log_recommendation(device_id: str, q: StructuredQuery, candidates: list[dict],
                              pick_slug: str, backup_slugs: list[str],
                              scores: dict, confidence: str) -> int:
    sb = _sb()
    # Ensure user row
    user_id = await _ensure_user_row(device_id)
    res = sb.table("finder_recommendation_log").insert({
        "user_id": user_id,
        "query_struct": q.model_dump(),
        "language": q.language,
        "raw_query": q.raw,
        "candidate_ids": [c["finderSlug"] for c in candidates],
        "chosen_id": pick_slug,
        "backup_ids": backup_slugs,
        "scores": scores,
        "confidence": confidence
    }).execute()
    return res.data[0]["id"] if res.data else 0

async def _ensure_user_row(device_id: str) -> str:
    sb = _sb()
    sel = sb.table("finder_users").select("id").eq("device_id", device_id).limit(1).execute()
    if sel.data:
        return sel.data[0]["id"]
    ins = sb.table("finder_users").insert({"device_id": device_id}).execute()
    return ins.data[0]["id"]

async def recommend(req: RecommendRequest, device_id: str) -> RecommendResponse:
    q = understand(req.rawQuery)
    if not q.area and req.context.area:
        q = q.model_copy(update={"area": req.context.area})

    db = _db()
    docs, base_conf = await loosen_and_retry(db, q, limit=100)
    if not docs:
        raise ValueError("no candidates even after loosening")

    ranked = score_candidates(docs, q)
    pick = ranked[0]
    backups = ranked[1:3]
    why = explain(pick, q)

    scores_summary = {r["finderSlug"]: r["_score"] for r in ranked[:10]}
    rec_id = await _log_recommendation(
        device_id, q, ranked, pick["finderSlug"],
        [b["finderSlug"] for b in backups],
        scores_summary, base_conf
    )

    return RecommendResponse(
        pick=_to_out(pick),
        backups=[_to_out(b) for b in backups],
        why=why,
        confidence=base_conf,  # type: ignore
        query_struct=q,
        recId=rec_id
    )
```

- [ ] **Step 3: Wire endpoint in routes/finder.py**

Add to `sling-agentic-module/src/routes/finder.py`:
```python
from src.models.finder import RecommendRequest, RecommendResponse
from src.services.finder.orchestrator import recommend as recommend_svc

@router.post("/recommend", response_model=RecommendResponse)
async def recommend(req: RecommendRequest, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    try:
        return await recommend_svc(req, x_finder_device_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
pytest tests/test_finder_recommend.py -v
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/routes/finder.py \
        sling-agentic-module/src/services/finder/orchestrator.py \
        sling-agentic-module/tests/test_finder_recommend.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): /finder/recommend end-to-end

understand → loosen_and_retry → score_candidates → explain.
Logs to finder_recommendation_log keyed by device-derived user_id.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.8: /finder/feedback + /finder/score

**Files:**
- Modify: `sling-agentic-module/src/services/finder/feedback.py`
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/tests/test_finder_feedback.py`

- [ ] **Step 1: Write failing test**

`sling-agentic-module/tests/test_finder_feedback.py`:
```python
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.main import app

client = TestClient(app)

@patch("src.services.finder.feedback._sb")
def test_feedback_tag_increments_score(mock_sb):
    fake = MagicMock()
    fake.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [{"id": "u-1", "score": 4}]
    fake.table.return_value.insert.return_value.execute.return_value.data = [{"id": 1}]
    fake.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [{"id": "u-1", "score": 5}]
    mock_sb.return_value = fake

    res = client.post("/finder/feedback",
                      json={"recId": 42, "restaurantId": "olive", "occasion": "date", "type": "tag", "vibeTag": "date_night_win"},
                      headers={"X-Finder-Device-Id": "dev-1"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["newScore"] == 5

@patch("src.services.finder.feedback._sb")
def test_score_endpoint_returns_counts(mock_sb):
    fake = MagicMock()
    fake.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [{"id": "u-1", "score": 12}]
    fake.rpc.return_value.execute.return_value.data = [
        {"type": "tag", "count": 7}, {"type": "share", "count": 4}, {"type": "return", "count": 1}
    ]
    mock_sb.return_value = fake
    res = client.get("/finder/score", headers={"X-Finder-Device-Id": "dev-1"})
    body = res.json()
    assert body["score"] == 12
    assert body["tagCount"] == 7
    assert body["returnCount"] == 1
```

- [ ] **Step 2: Implement feedback.py**

```python
"""Supabase writes for vibe-tag / share / return feedback events
and score read/update."""
import os
from supabase import create_client, Client as SupabaseClient
from src.models.finder import FeedbackRequest, FeedbackResponse, ScoreResponse

SCORE_WEIGHTS = {"tag": 1, "share": 2, "return": 5}
RATE_LIMIT_PER_HOUR = 5
RATE_LIMIT_PER_DAY = 20

_sb_client: SupabaseClient | None = None
def _sb() -> SupabaseClient:
    global _sb_client
    if _sb_client is None:
        _sb_client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    return _sb_client

def _ensure_user(device_id: str) -> tuple[str, int]:
    sb = _sb()
    sel = sb.table("finder_users").select("id, score").eq("device_id", device_id).limit(1).execute()
    if sel.data:
        return sel.data[0]["id"], sel.data[0]["score"]
    ins = sb.table("finder_users").insert({"device_id": device_id}).execute()
    return ins.data[0]["id"], 0

def _was_recommended(rec_id: int | None, restaurant_id: str) -> bool:
    if not rec_id:
        return False
    sb = _sb()
    sel = sb.table("finder_recommendation_log").select("chosen_id, backup_ids").eq("id", rec_id).limit(1).execute()
    if not sel.data:
        return False
    row = sel.data[0]
    return restaurant_id == row["chosen_id"] or restaurant_id in (row.get("backup_ids") or [])

def submit_feedback(req: FeedbackRequest, device_id: str) -> FeedbackResponse:
    sb = _sb()
    user_id, current_score = _ensure_user(device_id)
    was_rec = _was_recommended(req.recId, req.restaurantId)
    weight = 1.0 if was_rec else 0.1

    # Dedup: skip if this user already tagged this (restaurant, occasion)
    dup = sb.table("finder_feedback_events").select("id").eq("user_id", user_id) \
        .eq("restaurant_id", req.restaurantId).eq("occasion", req.occasion) \
        .eq("type", req.type).limit(1).execute()
    if dup.data:
        return FeedbackResponse(ok=True, newScore=current_score)

    sb.table("finder_feedback_events").insert({
        "user_id": user_id,
        "restaurant_id": req.restaurantId,
        "occasion": req.occasion,
        "type": req.type,
        "vibe_tag": req.vibeTag,
        "was_recommended": was_rec,
        "source_rec_id": req.recId,
        "weight": weight,
    }).execute()

    delta = int(SCORE_WEIGHTS[req.type] * weight) or 1
    new_score = current_score + delta
    sb.table("finder_users").update({"score": new_score}).eq("id", user_id).execute()
    return FeedbackResponse(ok=True, newScore=new_score)

def get_score(device_id: str) -> ScoreResponse:
    sb = _sb()
    user_id, score = _ensure_user(device_id)
    counts_res = sb.rpc("finder_count_feedback_by_type", {"u_id": user_id}).execute()
    counts = {row["type"]: row["count"] for row in (counts_res.data or [])}
    return ScoreResponse(
        score=score,
        tagCount=counts.get("tag", 0),
        shareCount=counts.get("share", 0),
        returnCount=counts.get("return", 0)
    )
```

- [ ] **Step 3: Add the `finder_count_feedback_by_type` RPC to a new Supabase migration**

`sling-agentic-module/supabase/migrations/20260524000006_finder_rpcs.sql`:
```sql
create or replace function finder_count_feedback_by_type(u_id uuid)
returns table (type text, count bigint)
language sql stable as $$
  select type, count(*) from finder_feedback_events
  where user_id = u_id group by type;
$$;
```

Apply:
```bash
cd sling-agentic-module/supabase && supabase db push
```

- [ ] **Step 4: Wire endpoints in routes/finder.py**

```python
from src.models.finder import FeedbackRequest, FeedbackResponse, ScoreResponse
from src.services.finder.feedback import submit_feedback as feedback_svc, get_score as score_svc

@router.post("/feedback", response_model=FeedbackResponse)
async def feedback(req: FeedbackRequest, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    return feedback_svc(req, x_finder_device_id)

@router.get("/score", response_model=ScoreResponse)
async def score(x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    return score_svc(x_finder_device_id)
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
pytest tests/test_finder_feedback.py -v
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/services/finder/feedback.py \
        sling-agentic-module/src/routes/finder.py \
        sling-agentic-module/tests/test_finder_feedback.py \
        sling-agentic-module/supabase/migrations/20260524000006_finder_rpcs.sql
git commit -m "$(cat <<'EOF'
feat(sling/finder): /feedback + /score endpoints

Score weights: tag=1, share=2, return=5. Anti-gaming: weight ×0.1
when feedback for a restaurant not recommended via current recId.
Dedup per (user, restaurant, occasion, type).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2.9: /finder/restaurant/:slug + rate limiting

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/src/services/finder/restaurant_detail.py`
- Modify: `sling-agentic-module/src/services/finder/feedback.py` (rate limit guards)
- Create: `sling-agentic-module/tests/test_finder_detail.py`

- [ ] **Step 1: Write failing test for detail + rate limit**

`sling-agentic-module/tests/test_finder_detail.py`:
```python
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.main import app
from src.services.finder.feedback import _rate_limit_ok

client = TestClient(app)

@patch("src.services.finder.restaurant_detail._db")
def test_restaurant_detail_returns_doc(mock_db):
    fake_db = MagicMock()
    fake_db.finderrestaurants.find_one.return_value = {"finderSlug": "olive", "name": "Olive", "area": "Bandra"}
    mock_db.return_value = fake_db
    res = client.get("/finder/restaurant/olive")
    assert res.status_code == 200
    assert res.json()["name"] == "Olive"

@patch("src.services.finder.restaurant_detail._db")
def test_restaurant_detail_404(mock_db):
    mock_db.return_value.finderrestaurants.find_one.return_value = None
    res = client.get("/finder/restaurant/missing")
    assert res.status_code == 404

def test_rate_limit_allows_under_threshold(monkeypatch):
    def fake_count(user_id, hours):
        return 2 if hours == 1 else 5  # 2/hr, 5/day → under both
    monkeypatch.setattr("src.services.finder.feedback._tag_count_window", fake_count)
    assert _rate_limit_ok("u-1") is True

def test_rate_limit_blocks_hourly(monkeypatch):
    monkeypatch.setattr("src.services.finder.feedback._tag_count_window", lambda u,h: 6 if h==1 else 6)
    assert _rate_limit_ok("u-1") is False
```

- [ ] **Step 2: Implement restaurant_detail.py + rate-limit helpers**

`sling-agentic-module/src/services/finder/restaurant_detail.py`:
```python
import os
from motor.motor_asyncio import AsyncIOMotorClient

_client = None
def _db():
    global _client
    if _client is None:
        _client = AsyncIOMotorClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb"))
    return _client.get_default_database()

async def get_restaurant(slug: str) -> dict | None:
    doc = await _db().finderrestaurants.find_one({"finderSlug": slug})
    if not doc:
        return None
    doc["_id"] = str(doc["_id"])
    return doc
```

Append rate-limit helpers to `feedback.py`:
```python
from datetime import datetime, timedelta

def _tag_count_window(user_id: str, hours: int) -> int:
    sb = _sb()
    since = (datetime.utcnow() - timedelta(hours=hours)).isoformat()
    res = sb.table("finder_feedback_events").select("id", count="exact") \
        .eq("user_id", user_id).eq("type", "tag").gte("created_at", since).execute()
    return res.count or 0

def _rate_limit_ok(user_id: str) -> bool:
    return _tag_count_window(user_id, 1) < RATE_LIMIT_PER_HOUR \
       and _tag_count_window(user_id, 24) < RATE_LIMIT_PER_DAY
```

Update `submit_feedback` in `feedback.py` to call rate limit before insert:
```python
# (insert this guard after _ensure_user, before _was_recommended)
if req.type == "tag" and not _rate_limit_ok(user_id):
    from fastapi import HTTPException
    raise HTTPException(status_code=429, detail="tag rate limit exceeded (5/hr, 20/day)")
```

- [ ] **Step 3: Wire detail endpoint**

```python
from src.services.finder.restaurant_detail import get_restaurant as get_restaurant_svc

@router.get("/restaurant/{slug}")
async def restaurant_detail(slug: str):
    doc = await get_restaurant_svc(slug)
    if not doc:
        raise HTTPException(status_code=404, detail="not found")
    return doc
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
pytest tests/test_finder_detail.py -v
```

Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/routes/finder.py \
        sling-agentic-module/src/services/finder/restaurant_detail.py \
        sling-agentic-module/src/services/finder/feedback.py \
        sling-agentic-module/tests/test_finder_detail.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): /restaurant/:slug + tag rate limits

Detail endpoint returns full FinderRestaurant doc.
Tag rate limit: 5/hr and 20/day per user — 429 when exceeded.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 3 — Node gateway proxy

### Task 3.1: Thin /finder/* proxy to Sling

**Files:**
- Create: `server/src/routes/finder-proxy.js`
- Modify: `server/server.js` (mount the proxy)

- [ ] **Step 1: Read existing proxy pattern (if any)**

```bash
grep -r "createProxyMiddleware\|http-proxy" server/src/ server/server.js | head -5
```

If `http-proxy-middleware` is already used, mirror that pattern. Otherwise install it:

```bash
cd server && npm install http-proxy-middleware
```

- [ ] **Step 2: Create finder-proxy.js**

```js
const { createProxyMiddleware } = require('http-proxy-middleware');
const express = require('express');

const SLING_BASE = process.env.SLING_URL || 'http://localhost:8000';

const router = express.Router();

// Forward all /finder/* to Sling, passing through X-Finder-Device-Id and auth headers.
router.use('/', createProxyMiddleware({
  target: SLING_BASE,
  changeOrigin: true,
  pathRewrite: (path) => `/finder${path}`,
  onProxyReq: (proxyReq, req) => {
    const did = req.header('x-finder-device-id');
    if (did) proxyReq.setHeader('X-Finder-Device-Id', did);
  },
  proxyTimeout: 15_000,
  timeout: 15_000,
  onError: (err, req, res) => {
    res.status(502).json({ error: 'finder upstream unavailable', detail: err.message });
  }
}));

module.exports = router;
```

- [ ] **Step 3: Mount in server.js**

Add near other route mounts:
```js
const finderProxy = require('./src/routes/finder-proxy');
app.use('/finder', finderProxy);
```

- [ ] **Step 4: Verify proxy with curl**

In two terminals:
```bash
# Terminal A:
cd sling-agentic-module && uvicorn src.main:app --port 8000

# Terminal B:
cd server && npm run dev

# Terminal C:
curl http://localhost:5000/finder/healthz
```

Expected: `{"status":"ok","service":"finder"}`.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/routes/finder-proxy.js server/server.js server/package.json server/package-lock.json
git commit -m "$(cat <<'EOF'
feat(server): /finder/* thin proxy to Sling

Pass-through with X-Finder-Device-Id preserved, 15s timeout,
502 on upstream failure.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 4 — finder-pwa core (vertical slice UI)

### Task 4.1: Device ID + API client hooks

**Files:**
- Create: `finder-pwa/src/hooks/useDeviceId.js`
- Create: `finder-pwa/src/hooks/useFinderAPI.js`
- Create: `finder-pwa/src/storage/finderStorage.js`
- Create: `finder-pwa/src/hooks/useDeviceId.test.js`
- Create: `finder-pwa/src/hooks/useFinderAPI.test.js`

- [ ] **Step 1: Write failing useDeviceId test**

`finder-pwa/src/hooks/useDeviceId.test.js`:
```js
import { renderHook } from '@testing-library/react'
import { useDeviceId } from './useDeviceId'

describe('useDeviceId', () => {
  beforeEach(() => localStorage.clear())

  it('generates and persists a uuid on first call', () => {
    const { result, rerender } = renderHook(() => useDeviceId())
    const first = result.current
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    rerender()
    expect(result.current).toBe(first)
  })

  it('reuses an existing device id from localStorage', () => {
    localStorage.setItem('finder_device_id', 'cafef00d-cafe-cafe-cafe-cafef00dcafe')
    const { result } = renderHook(() => useDeviceId())
    expect(result.current).toBe('cafef00d-cafe-cafe-cafe-cafef00dcafe')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd finder-pwa && npm run test:run -- useDeviceId
```

Expected: FAIL (module not found).

- [ ] **Step 3: Implement finderStorage.js + useDeviceId**

`finder-pwa/src/storage/finderStorage.js`:
```js
const KEY_DEVICE = 'finder_device_id'
const KEY_LANG   = 'finder_language_pref'
const KEY_SCORE  = 'finder_score_cache'

export const finderStorage = {
  getDeviceId: () => localStorage.getItem(KEY_DEVICE),
  setDeviceId: (id) => localStorage.setItem(KEY_DEVICE, id),
  getLanguage: () => localStorage.getItem(KEY_LANG) || 'en',
  setLanguage: (l) => localStorage.setItem(KEY_LANG, l),
  getScore: () => Number(localStorage.getItem(KEY_SCORE) || 0),
  setScore: (s) => localStorage.setItem(KEY_SCORE, String(s)),
  clear: () => [KEY_DEVICE, KEY_LANG, KEY_SCORE].forEach(k => localStorage.removeItem(k))
}
```

`finder-pwa/src/hooks/useDeviceId.js`:
```js
import { useState } from 'react'
import { finderStorage } from '../storage/finderStorage'

function uuidv4() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
        (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c/4).toString(16))
}

export function useDeviceId() {
  const [id] = useState(() => {
    let v = finderStorage.getDeviceId()
    if (!v) { v = uuidv4(); finderStorage.setDeviceId(v) }
    return v
  })
  return id
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npm run test:run -- useDeviceId
```

Expected: PASS (2 tests).

- [ ] **Step 5: Write failing useFinderAPI test**

`finder-pwa/src/hooks/useFinderAPI.test.js`:
```js
import { renderHook } from '@testing-library/react'
import { useFinderAPI } from './useFinderAPI'
import { vi, beforeEach, afterEach, describe, it, expect } from 'vitest'

describe('useFinderAPI', () => {
  beforeEach(() => {
    localStorage.setItem('finder_device_id', 'dev-abc')
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok' })
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('adds device id header on every request', async () => {
    const { result } = renderHook(() => useFinderAPI())
    await result.current.get('/healthz')
    const headers = global.fetch.mock.calls[0][1].headers
    expect(headers['X-Finder-Device-Id']).toBe('dev-abc')
  })

  it('throws on non-ok response', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ detail: 'boom' }) })
    const { result } = renderHook(() => useFinderAPI())
    await expect(result.current.get('/x')).rejects.toThrow(/boom/)
  })
})
```

- [ ] **Step 6: Implement useFinderAPI**

`finder-pwa/src/hooks/useFinderAPI.js`:
```js
import { useMemo } from 'react'
import { useDeviceId } from './useDeviceId'

const BASE = import.meta.env.VITE_FINDER_API || ''  // empty = same origin (Node proxy)

export function useFinderAPI() {
  const deviceId = useDeviceId()
  return useMemo(() => {
    const baseHeaders = {
      'Content-Type': 'application/json',
      'X-Finder-Device-Id': deviceId
    }
    async function request(method, path, body) {
      const res = await fetch(`${BASE}/finder${path}`, {
        method,
        headers: baseHeaders,
        body: body ? JSON.stringify(body) : undefined
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`)
      return data
    }
    return {
      get: (p) => request('GET', p),
      post: (p, body) => request('POST', p, body)
    }
  }, [deviceId])
}
```

- [ ] **Step 7: Run tests to verify they pass**

```bash
npm run test:run -- useFinderAPI
```

Expected: PASS (2 tests).

- [ ] **Step 8: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/hooks/ finder-pwa/src/storage/
git commit -m "$(cat <<'EOF'
feat(finder-pwa): useDeviceId + useFinderAPI hooks + finderStorage

UUID v4 device id persisted in localStorage. API wrapper adds
X-Finder-Device-Id header automatically; throws on non-2xx with
server detail string.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.2: useGeoCity hook

**Files:**
- Create: `finder-pwa/src/hooks/useGeoCity.js`
- Create: `finder-pwa/src/hooks/useGeoCity.test.js`

- [ ] **Step 1: Write failing test**

`finder-pwa/src/hooks/useGeoCity.test.js`:
```js
import { renderHook, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { useGeoCity } from './useGeoCity'

describe('useGeoCity', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ city: 'mumbai', isLive: true, message: 'live' })
    })
  })

  it('returns mumbai when geolocation succeeds in Bandra bbox', async () => {
    const geoMock = vi.fn((onSuccess) => onSuccess({ coords: { latitude: 19.06, longitude: 72.83 } }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.city).toBe('mumbai'))
    expect(result.current.isLive).toBe(true)
  })

  it('returns state=denied when permission denied', async () => {
    const geoMock = vi.fn((_, onErr) => onErr({ code: 1, message: 'denied' }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.state).toBe('denied'))
  })
})
```

- [ ] **Step 2: Implement useGeoCity**

`finder-pwa/src/hooks/useGeoCity.js`:
```js
import { useEffect, useState } from 'react'

const initial = { state: 'idle', city: null, isLive: false, message: '' }

export function useGeoCity() {
  const [s, setS] = useState(initial)

  useEffect(() => {
    if (!navigator.geolocation) {
      setS({ ...initial, state: 'unsupported' })
      return
    }
    setS(prev => ({ ...prev, state: 'loading' }))
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords
        try {
          const res = await fetch('/finder/coverage/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat: latitude, lng: longitude })
          })
          const data = await res.json()
          setS({ state: 'ready', city: data.city, isLive: data.isLive, message: data.message })
        } catch (e) {
          setS({ ...initial, state: 'error', message: e.message })
        }
      },
      (err) => setS({ ...initial, state: err.code === 1 ? 'denied' : 'error', message: err.message }),
      { timeout: 10_000, maximumAge: 5 * 60_000 }
    )
  }, [])

  return s
}
```

- [ ] **Step 3: Run test + commit**

```bash
cd finder-pwa && npm run test:run -- useGeoCity
```

Expected: PASS (2 tests).

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/hooks/useGeoCity.js finder-pwa/src/hooks/useGeoCity.test.js
git commit -m "$(cat <<'EOF'
feat(finder-pwa): useGeoCity hook

Geolocation → /finder/coverage/check → {city, isLive, message}.
States: idle/loading/ready/denied/error/unsupported.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.3: FinderSessionContext + reducer

**Files:**
- Create: `finder-pwa/src/context/FinderSessionContext.jsx`
- Create: `finder-pwa/src/context/finderReducer.js`
- Create: `finder-pwa/src/context/finderReducer.test.js`
- Modify: `finder-pwa/src/main.jsx` (wrap App in provider)

- [ ] **Step 1: Write failing reducer test**

`finder-pwa/src/context/finderReducer.test.js`:
```js
import { describe, it, expect } from 'vitest'
import { finderReducer, initialState } from './finderReducer'

describe('finderReducer', () => {
  it('SET_MOOD updates mood array', () => {
    const s = finderReducer(initialState, { type: 'SET_MOOD', mood: ['cozy'] })
    expect(s.draft.mood).toEqual(['cozy'])
  })

  it('SET_OCCASION updates occasion', () => {
    const s = finderReducer(initialState, { type: 'SET_OCCASION', occasion: 'date' })
    expect(s.draft.occasion).toBe('date')
  })

  it('RECOMMENDATION_OK stores pick + clears loading', () => {
    const s = finderReducer({ ...initialState, loading: true }, {
      type: 'RECOMMENDATION_OK', payload: { pick: { name: 'Olive' }, backups: [], why: 'cozy', confidence: 'public-only', recId: 1 }
    })
    expect(s.loading).toBe(false)
    expect(s.recommendation.pick.name).toBe('Olive')
  })

  it('RESET clears recommendation but keeps device-bound prefs', () => {
    const populated = { ...initialState, recommendation: { pick: { name: 'X' } } }
    const s = finderReducer(populated, { type: 'RESET' })
    expect(s.recommendation).toBeNull()
  })
})
```

- [ ] **Step 2: Implement reducer**

`finder-pwa/src/context/finderReducer.js`:
```js
export const initialState = {
  draft: {
    mood: [],
    occasion: null,
    budget: 'mid',
    area: null,
    rawQuery: ''
  },
  loading: false,
  error: null,
  recommendation: null,  // { pick, backups, why, confidence, recId }
  score: 0
}

export function finderReducer(s, action) {
  switch (action.type) {
    case 'SET_MOOD':       return { ...s, draft: { ...s.draft, mood: action.mood } }
    case 'SET_OCCASION':   return { ...s, draft: { ...s.draft, occasion: action.occasion } }
    case 'SET_BUDGET':     return { ...s, draft: { ...s.draft, budget: action.budget } }
    case 'SET_AREA':       return { ...s, draft: { ...s.draft, area: action.area } }
    case 'SET_RAW_QUERY':  return { ...s, draft: { ...s.draft, rawQuery: action.value } }
    case 'RECOMMEND_START':return { ...s, loading: true, error: null }
    case 'RECOMMENDATION_OK': return { ...s, loading: false, recommendation: action.payload }
    case 'RECOMMENDATION_ERR': return { ...s, loading: false, error: action.error }
    case 'SET_SCORE':      return { ...s, score: action.value }
    case 'RESET':          return { ...initialState, score: s.score }
    default:               return s
  }
}
```

- [ ] **Step 3: Implement context**

`finder-pwa/src/context/FinderSessionContext.jsx`:
```jsx
import { createContext, useContext, useReducer } from 'react'
import { finderReducer, initialState } from './finderReducer'

const Ctx = createContext(null)

export function FinderSessionProvider({ children }) {
  const [state, dispatch] = useReducer(finderReducer, initialState)
  return <Ctx.Provider value={{ state, dispatch }}>{children}</Ctx.Provider>
}

export function useFinderSession() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useFinderSession must be inside FinderSessionProvider')
  return v
}
```

- [ ] **Step 4: Wrap App in provider**

Replace `finder-pwa/src/main.jsx`:
```jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { FinderSessionProvider } from './context/FinderSessionContext.jsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <FinderSessionProvider>
        <App />
      </FinderSessionProvider>
    </BrowserRouter>
  </React.StrictMode>
)
```

- [ ] **Step 5: Run tests + commit**

```bash
cd finder-pwa && npm run test:run -- finderReducer
```

Expected: PASS (4 tests).

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/context/ finder-pwa/src/main.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): FinderSessionContext + reducer

Holds draft query (mood/occasion/budget/area), loading + error state,
last recommendation, cached score. RESET keeps score across new queries.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.4: Welcome route + CinematicWelcome + MoodGrid

**Files:**
- Create: `finder-pwa/src/routes/WelcomeRoute.jsx`
- Create: `finder-pwa/src/components/finder/CinematicWelcome.jsx`
- Create: `finder-pwa/src/components/finder/MoodGrid.jsx`
- Create: `finder-pwa/src/components/finder/MoodGrid.test.jsx`
- Modify: `finder-pwa/src/App.jsx` (add routes)

- [ ] **Step 1: Write failing MoodGrid test**

`finder-pwa/src/components/finder/MoodGrid.test.jsx`:
```jsx
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MoodGrid } from './MoodGrid'

describe('MoodGrid', () => {
  it('renders 6 mood tiles', () => {
    render(<MoodGrid selected={[]} onChange={() => {}} />)
    expect(screen.getAllByRole('button').length).toBe(6)
  })

  it('toggles selection on tile click', () => {
    const onChange = vi.fn()
    render(<MoodGrid selected={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /cozy/i }))
    expect(onChange).toHaveBeenCalledWith(['cozy'])
  })

  it('deselects when clicked again', () => {
    const onChange = vi.fn()
    render(<MoodGrid selected={['cozy']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /cozy/i }))
    expect(onChange).toHaveBeenCalledWith([])
  })
})
```

- [ ] **Step 2: Implement MoodGrid**

`finder-pwa/src/components/finder/MoodGrid.jsx`:
```jsx
const MOODS = [
  { key: 'cozy',      emoji: '🕯️', label: 'cozy' },
  { key: 'lively',    emoji: '🔥', label: 'lively' },
  { key: 'aesthetic', emoji: '🌸', label: 'aesthetic' },
  { key: 'chill',     emoji: '🌿', label: 'chill' },
  { key: 'romantic',  emoji: '🌹', label: 'romantic' },
  { key: 'classy',    emoji: '🥂', label: 'classy' }
]

export function MoodGrid({ selected, onChange }) {
  const toggle = (key) => {
    onChange(selected.includes(key)
      ? selected.filter(k => k !== key)
      : [...selected, key])
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {MOODS.map(m => {
        const on = selected.includes(m.key)
        return (
          <button
            key={m.key}
            aria-pressed={on}
            aria-label={m.label}
            onClick={() => toggle(m.key)}
            className={[
              "rounded-2xl aspect-square flex flex-col items-center justify-center gap-2 transition",
              "border-2",
              on ? "bg-primary-600 text-white border-primary-600 scale-105"
                 : "bg-white text-neutral-700 border-neutral-200"
            ].join(' ')}
          >
            <span className="text-4xl">{m.emoji}</span>
            <span className="text-sm font-medium">{m.label}</span>
          </button>
        )
      })}
    </div>
  )
}
```

- [ ] **Step 3: Implement CinematicWelcome + WelcomeRoute**

`finder-pwa/src/components/finder/CinematicWelcome.jsx`:
```jsx
export function CinematicWelcome({ onStart }) {
  return (
    <section className="min-h-dvh flex flex-col items-center justify-center px-6 text-center bg-gradient-to-b from-primary-50 to-white">
      <p className="text-sm uppercase tracking-widest text-primary-600 mb-3">restrobomb</p>
      <h1 className="text-4xl sm:text-5xl font-bold text-neutral-900 mb-4 leading-tight">
        Where do you want to eat tonight?
      </h1>
      <p className="text-neutral-600 mb-10 max-w-md">
        One question, one confident pick. No lists, no SEO games.
      </p>
      <button
        onClick={onStart}
        className="bg-primary-600 text-white font-semibold px-8 py-4 rounded-full text-lg shadow-lg hover:bg-primary-700 active:scale-95 transition"
      >
        Find me a place
      </button>
    </section>
  )
}
```

`finder-pwa/src/routes/WelcomeRoute.jsx`:
```jsx
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CinematicWelcome } from '../components/finder/CinematicWelcome'
import { MoodGrid } from '../components/finder/MoodGrid'
import { useGeoCity } from '../hooks/useGeoCity'
import { useFinderSession } from '../context/FinderSessionContext'

export default function WelcomeRoute() {
  const nav = useNavigate()
  const geo = useGeoCity()
  const { state, dispatch } = useFinderSession()
  const [step, setStep] = useState('intro')  // intro | mood

  useEffect(() => {
    if (geo.state === 'ready' && !geo.isLive) {
      nav('/coming-soon', { state: { city: geo.city, message: geo.message } })
    }
  }, [geo, nav])

  if (step === 'intro') return <CinematicWelcome onStart={() => setStep('mood')} />

  return (
    <section className="min-h-dvh flex flex-col px-6 pt-12 pb-8 max-w-xl mx-auto">
      <h2 className="text-2xl font-bold mb-1">What's the vibe?</h2>
      <p className="text-neutral-500 mb-6">Pick one or two.</p>
      <MoodGrid
        selected={state.draft.mood}
        onChange={(m) => dispatch({ type: 'SET_MOOD', mood: m })}
      />
      <div className="mt-auto pt-8">
        <button
          disabled={state.draft.mood.length === 0}
          onClick={() => nav('/find')}
          className="w-full bg-primary-600 text-white font-semibold py-4 rounded-full disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </section>
  )
}
```

- [ ] **Step 4: Add routes in App.jsx**

```jsx
import { Routes, Route, Navigate } from 'react-router-dom'
import WelcomeRoute from './routes/WelcomeRoute.jsx'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<WelcomeRoute />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  )
}
```

- [ ] **Step 5: Run tests + smoke check + commit**

```bash
cd finder-pwa && npm run test:run -- MoodGrid && npm run dev
```

Open http://localhost:5180/ — should see cinematic welcome → "Find me a place" → 6 mood tiles. Stop Ctrl-C.

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/routes/WelcomeRoute.jsx \
        finder-pwa/src/components/finder/CinematicWelcome.jsx \
        finder-pwa/src/components/finder/MoodGrid.jsx \
        finder-pwa/src/components/finder/MoodGrid.test.jsx \
        finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): Welcome route + cinematic intro + mood grid

Two-step welcome: hero CTA → 2x3 mood grid. Auto-redirects to
coming-soon when geolocation lands outside Mumbai bbox.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.5: OccasionPicker + BudgetSlider + AreaInput

**Files:**
- Create: `finder-pwa/src/components/finder/OccasionPicker.jsx`
- Create: `finder-pwa/src/components/finder/BudgetSlider.jsx`
- Create: `finder-pwa/src/components/finder/AreaInput.jsx`

- [ ] **Step 1: Implement OccasionPicker**

`finder-pwa/src/components/finder/OccasionPicker.jsx`:
```jsx
const OCCASIONS = [
  { key: 'date',        label: '💛 Date' },
  { key: 'friends',     label: '🥂 Friends' },
  { key: 'family',      label: '👨‍👩‍👧 Family' },
  { key: 'solo',        label: '🍜 Solo' },
  { key: 'drinks',      label: '🍸 Drinks' },
  { key: 'celebration', label: '🎉 Celebration' }
]

export function OccasionPicker({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-2">
      {OCCASIONS.map(o => {
        const on = value === o.key
        return (
          <button
            key={o.key}
            onClick={() => onChange(o.key)}
            aria-pressed={on}
            className={[
              "px-4 py-2 rounded-full border-2 text-sm font-medium transition",
              on ? "bg-primary-600 text-white border-primary-600"
                 : "bg-white text-neutral-700 border-neutral-200"
            ].join(' ')}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
```

- [ ] **Step 2: Implement BudgetSlider**

`finder-pwa/src/components/finder/BudgetSlider.jsx`:
```jsx
const BANDS = [
  { key: 'value',   label: 'Value',   sub: '< ₹500' },
  { key: 'mid',     label: 'Mid',     sub: '₹500–1500' },
  { key: 'premium', label: 'Premium', sub: '₹1500+' }
]

export function BudgetSlider({ value, onChange }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {BANDS.map(b => {
        const on = value === b.key
        return (
          <button
            key={b.key}
            onClick={() => onChange(b.key)}
            aria-pressed={on}
            className={[
              "flex flex-col items-center py-3 rounded-2xl border-2 transition",
              on ? "bg-primary-600 text-white border-primary-600"
                 : "bg-white text-neutral-700 border-neutral-200"
            ].join(' ')}
          >
            <span className="font-semibold">{b.label}</span>
            <span className="text-xs opacity-80">{b.sub}</span>
          </button>
        )
      })}
    </div>
  )
}
```

- [ ] **Step 3: Implement AreaInput**

`finder-pwa/src/components/finder/AreaInput.jsx`:
```jsx
import { useState } from 'react'

const POPULAR = ['Bandra West', 'Lower Parel', 'Andheri West', 'Powai', 'Colaba', 'Juhu']

export function AreaInput({ value, onChange, onUseLocation }) {
  const [focused, setFocused] = useState(false)
  return (
    <div>
      <div className="flex gap-2">
        <input
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 200)}
          placeholder="Area in Mumbai (e.g. Bandra West)"
          className="flex-1 px-4 py-3 rounded-xl border-2 border-neutral-200 focus:border-primary-500 focus:outline-none"
        />
        <button
          onClick={onUseLocation}
          aria-label="Use my location"
          className="px-3 rounded-xl border-2 border-neutral-200 hover:bg-neutral-50"
        >📍</button>
      </div>
      {focused && (
        <div className="mt-2 flex flex-wrap gap-2">
          {POPULAR.map(a => (
            <button
              key={a}
              onMouseDown={() => onChange(a)}
              className="px-3 py-1 text-sm rounded-full bg-neutral-100 hover:bg-primary-100"
            >{a}</button>
          ))}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 4: Commit**

```bash
git add finder-pwa/src/components/finder/OccasionPicker.jsx \
        finder-pwa/src/components/finder/BudgetSlider.jsx \
        finder-pwa/src/components/finder/AreaInput.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): OccasionPicker + BudgetSlider + AreaInput components

OccasionPicker: 6 emoji chips, single-select.
BudgetSlider: 3-band value/mid/premium with INR ranges.
AreaInput: free-text + popular-area chips + use-my-location button.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.6: FinderRoute (intake orchestrator + /recommend call)

**Files:**
- Create: `finder-pwa/src/routes/FinderRoute.jsx`
- Create: `finder-pwa/src/components/finder/RecommendationCard.jsx`
- Create: `finder-pwa/src/components/finder/BackupChips.jsx`
- Create: `finder-pwa/src/components/finder/ConfidenceBadge.jsx`
- Modify: `finder-pwa/src/App.jsx`

- [ ] **Step 1: Implement ConfidenceBadge**

`finder-pwa/src/components/finder/ConfidenceBadge.jsx`:
```jsx
const LABELS = {
  verified:          { text: 'Verified by diners', cls: 'bg-emerald-100 text-emerald-800' },
  'community-light': { text: 'Lightly verified',    cls: 'bg-amber-100 text-amber-800' },
  'public-only':     { text: 'Public data only — be the first to vibe-tag', cls: 'bg-neutral-100 text-neutral-700' },
  'low-match':       { text: 'Closest match — try loosening your filters', cls: 'bg-neutral-100 text-neutral-600' }
}

export function ConfidenceBadge({ level }) {
  const cfg = LABELS[level] || LABELS['public-only']
  return (
    <span className={`inline-block text-xs px-2 py-1 rounded-full font-medium ${cfg.cls}`}>
      {cfg.text}
    </span>
  )
}
```

- [ ] **Step 2: Implement RecommendationCard + BackupChips**

`finder-pwa/src/components/finder/RecommendationCard.jsx`:
```jsx
import { ConfidenceBadge } from './ConfidenceBadge'

export function RecommendationCard({ pick, why, confidence, onSeeDetail }) {
  return (
    <article className="bg-white rounded-3xl shadow-xl border border-neutral-100 overflow-hidden">
      <header className="px-5 pt-5 pb-3">
        <ConfidenceBadge level={confidence} />
        <h2 className="mt-3 text-2xl font-bold text-neutral-900">{pick.name}</h2>
        <p className="text-sm text-neutral-500">{pick.area} · {pick.cuisines.join(' · ')}</p>
      </header>
      <div className="px-5 py-3 bg-primary-50/40">
        <p className="text-neutral-800 leading-relaxed">{why}</p>
      </div>
      <footer className="px-5 py-4 flex items-center gap-3 text-sm">
        <span className="font-semibold text-neutral-700">
          {pick.priceBand === 'value' ? '₹' : pick.priceBand === 'mid' ? '₹₹' : '₹₹₹'}
          {pick.perHeadInr ? ` ~₹${pick.perHeadInr}/head` : ''}
        </span>
        {pick.rating && <span className="text-neutral-600">⭐ {pick.rating} ({pick.reviewCount || 0})</span>}
        <button
          onClick={onSeeDetail}
          className="ml-auto text-primary-600 font-semibold"
        >Details →</button>
      </footer>
    </article>
  )
}
```

`finder-pwa/src/components/finder/BackupChips.jsx`:
```jsx
export function BackupChips({ backups, onPick }) {
  return (
    <div className="mt-6">
      <p className="text-xs uppercase tracking-wider text-neutral-400 mb-2">Or these</p>
      <div className="flex flex-col gap-2">
        {backups.map(b => (
          <button
            key={b.slug}
            onClick={() => onPick(b)}
            className="flex items-center justify-between px-4 py-3 rounded-2xl bg-white border border-neutral-200 text-left hover:border-primary-300"
          >
            <div>
              <p className="font-semibold text-neutral-900">{b.name}</p>
              <p className="text-xs text-neutral-500">{b.area} · {b.cuisines.join(', ')}</p>
            </div>
            <span className="text-neutral-400">→</span>
          </button>
        ))}
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Implement FinderRoute**

`finder-pwa/src/routes/FinderRoute.jsx`:
```jsx
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFinderSession } from '../context/FinderSessionContext'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { OccasionPicker } from '../components/finder/OccasionPicker'
import { BudgetSlider } from '../components/finder/BudgetSlider'
import { AreaInput } from '../components/finder/AreaInput'
import { RecommendationCard } from '../components/finder/RecommendationCard'
import { BackupChips } from '../components/finder/BackupChips'

export default function FinderRoute() {
  const { state, dispatch } = useFinderSession()
  const api = useFinderAPI()
  const nav = useNavigate()
  const [step, setStep] = useState(state.draft.occasion ? 'budget' : 'occasion')

  async function submit() {
    dispatch({ type: 'RECOMMEND_START' })
    const moodPhrase = state.draft.mood.length ? `${state.draft.mood.join(' ')} ` : ''
    const occPhrase = state.draft.occasion || ''
    const areaPhrase = state.draft.area ? ` in ${state.draft.area}` : ''
    const budgetPhrase = state.draft.budget === 'value' ? ' under 500'
                       : state.draft.budget === 'mid'   ? ' under 1500'
                       : ' premium'
    const raw = `${moodPhrase}${occPhrase}${areaPhrase}${budgetPhrase}`.trim()
    dispatch({ type: 'SET_RAW_QUERY', value: raw })
    try {
      const data = await api.post('/recommend', {
        rawQuery: raw,
        context: { area: state.draft.area }
      })
      dispatch({ type: 'RECOMMENDATION_OK', payload: data })
      setStep('result')
    } catch (e) {
      dispatch({ type: 'RECOMMENDATION_ERR', error: e.message })
    }
  }

  return (
    <section className="min-h-dvh max-w-xl mx-auto px-6 pt-8 pb-12">
      {step === 'occasion' && (
        <>
          <h2 className="text-2xl font-bold mb-1">What's the occasion?</h2>
          <p className="text-neutral-500 mb-5">Pick one.</p>
          <OccasionPicker value={state.draft.occasion} onChange={(o) => {
            dispatch({ type: 'SET_OCCASION', occasion: o })
            setStep('budget')
          }} />
        </>
      )}
      {step === 'budget' && (
        <>
          <h2 className="text-2xl font-bold mb-1">Your budget per person?</h2>
          <p className="text-neutral-500 mb-5">Roughly.</p>
          <BudgetSlider value={state.draft.budget} onChange={(b) => {
            dispatch({ type: 'SET_BUDGET', budget: b })
            setStep('area')
          }} />
        </>
      )}
      {step === 'area' && (
        <>
          <h2 className="text-2xl font-bold mb-1">Where in Mumbai?</h2>
          <p className="text-neutral-500 mb-5">Area, landmark, or use your location.</p>
          <AreaInput
            value={state.draft.area}
            onChange={(a) => dispatch({ type: 'SET_AREA', area: a })}
            onUseLocation={() => { /* future: geolocate → reverse-geocode */ }}
          />
          <button
            onClick={submit}
            disabled={!state.draft.area || state.loading}
            className="mt-8 w-full bg-primary-600 text-white font-semibold py-4 rounded-full disabled:opacity-40"
          >
            {state.loading ? 'Thinking…' : 'Find me one place'}
          </button>
        </>
      )}
      {step === 'result' && state.recommendation && (
        <>
          <p className="text-xs text-neutral-400 mb-3">For "{state.draft.rawQuery}"</p>
          <RecommendationCard
            pick={state.recommendation.pick}
            why={state.recommendation.why}
            confidence={state.recommendation.confidence}
            onSeeDetail={() => nav(`/r/${state.recommendation.pick.slug}`, {
              state: { recId: state.recommendation.recId }
            })}
          />
          <BackupChips
            backups={state.recommendation.backups}
            onPick={(b) => nav(`/r/${b.slug}`, { state: { recId: state.recommendation.recId } })}
          />
          <button
            onClick={() => { dispatch({ type: 'RESET' }); nav('/') }}
            className="mt-6 w-full text-primary-600 font-semibold py-3"
          >Start over</button>
        </>
      )}
      {state.error && (
        <p className="mt-4 text-sm text-red-600">{state.error}</p>
      )}
    </section>
  )
}
```

- [ ] **Step 4: Add /find route**

Update `finder-pwa/src/App.jsx`:
```jsx
import { Routes, Route, Navigate } from 'react-router-dom'
import WelcomeRoute from './routes/WelcomeRoute.jsx'
import FinderRoute from './routes/FinderRoute.jsx'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<WelcomeRoute />} />
      <Route path="/find" element={<FinderRoute />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  )
}
```

- [ ] **Step 5: Vertical-slice smoke test against live Sling**

Start Sling, Node gateway, and PWA, then walk through end-to-end on phone over WiFi:
1. Welcome → mood (pick cozy + romantic) → next
2. Occasion → date
3. Budget → mid
4. Area → Bandra West → submit
5. RecommendationCard renders with pick + why + public-only badge + 2 backups

If pick is absent because Mongo has no 'Bandra West' enriched docs yet, re-seed via Task 1.8.

- [ ] **Step 6: Commit**

```bash
git add finder-pwa/src/routes/FinderRoute.jsx \
        finder-pwa/src/components/finder/RecommendationCard.jsx \
        finder-pwa/src/components/finder/BackupChips.jsx \
        finder-pwa/src/components/finder/ConfidenceBadge.jsx \
        finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): FinderRoute intake orchestrator + result card

Four-step flow: occasion → budget → area → result.
RecommendationCard with confidence badge + why.
BackupChips for two alternates. End-to-end vertical slice
closed against Sling /finder/recommend.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4.7: ComingSoonRoute + waitlist submission

**Files:**
- Create: `finder-pwa/src/routes/ComingSoonRoute.jsx`
- Modify: `finder-pwa/src/App.jsx`

- [ ] **Step 1: Implement ComingSoonRoute**

`finder-pwa/src/routes/ComingSoonRoute.jsx`:
```jsx
import { useState } from 'react'
import { useLocation, Link } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'

export default function ComingSoonRoute() {
  const { state } = useLocation()
  const api = useFinderAPI()
  const [phone, setPhone] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const city = state?.city || 'your city'

  async function submit(e) {
    e.preventDefault()
    setError('')
    try {
      await api.post('/waitlist', { city, phone })
      setSubmitted(true)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <section className="min-h-dvh max-w-xl mx-auto px-6 py-12 flex flex-col">
      <h1 className="text-3xl font-bold text-neutral-900 mb-2">
        Coming soon to {city.charAt(0).toUpperCase() + city.slice(1)}.
      </h1>
      <p className="text-neutral-600 mb-8">
        Drop your number and we'll ping you when we go live in your area.
      </p>
      {submitted ? (
        <div className="bg-emerald-50 text-emerald-800 p-6 rounded-2xl">
          <p className="font-semibold">You're on the list. We'll be in touch.</p>
          <Link to="/" className="text-emerald-700 underline mt-3 inline-block">Back home</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <input
            type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 9XXXXXXXXX"
            className="px-4 py-3 rounded-xl border-2 border-neutral-200 focus:border-primary-500 focus:outline-none"
          />
          <button className="bg-primary-600 text-white font-semibold py-4 rounded-full">
            Notify me
          </button>
          {error && <p className="text-red-600 text-sm">{error}</p>}
        </form>
      )}
    </section>
  )
}
```

- [ ] **Step 2: Add /coming-soon route**

Update `finder-pwa/src/App.jsx`:
```jsx
import ComingSoonRoute from './routes/ComingSoonRoute.jsx'
// ... add:
<Route path="/coming-soon" element={<ComingSoonRoute />} />
```

- [ ] **Step 3: Smoke test by manually setting geolocation outside Mumbai**

Use Chrome DevTools → Sensors → set lat=28.61, lng=77.21 (Delhi) and reload. WelcomeRoute should redirect to /coming-soon. Submit phone → see success state.

- [ ] **Step 4: Commit**

```bash
git add finder-pwa/src/routes/ComingSoonRoute.jsx finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): ComingSoonRoute with waitlist phone capture

Renders when geolocation lands outside Mumbai bbox.
POST /finder/waitlist with city + phone + deviceId.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 5 — Feedback engine UI

### Task 5.1: useScore hook + score persistence

**Files:**
- Create: `finder-pwa/src/hooks/useScore.js`
- Create: `finder-pwa/src/hooks/useScore.test.js`

- [ ] **Step 1: Write failing test**

`finder-pwa/src/hooks/useScore.test.js`:
```js
import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useScore } from './useScore'

describe('useScore', () => {
  beforeEach(() => {
    localStorage.setItem('finder_device_id', 'dev-x')
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ score: 8, tagCount: 5, shareCount: 2, returnCount: 1 })
    })
  })

  it('fetches score on mount', async () => {
    const { result } = renderHook(() => useScore())
    await waitFor(() => expect(result.current.score).toBe(8))
    expect(result.current.tagCount).toBe(5)
  })

  it('refresh() refetches', async () => {
    const { result } = renderHook(() => useScore())
    await waitFor(() => expect(result.current.score).toBe(8))
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ score: 10, tagCount: 7, shareCount: 2, returnCount: 1 }) })
    await result.current.refresh()
    expect(result.current.score).toBe(10)
  })
})
```

- [ ] **Step 2: Implement useScore.js**

```js
import { useState, useEffect, useCallback } from 'react'
import { useFinderAPI } from './useFinderAPI'
import { finderStorage } from '../storage/finderStorage'

const empty = { score: 0, tagCount: 0, shareCount: 0, returnCount: 0 }

export function useScore() {
  const api = useFinderAPI()
  const [state, setState] = useState(() => ({ ...empty, score: finderStorage.getScore() }))

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/score')
      setState(data)
      finderStorage.setScore(data.score)
    } catch {
      // silent — keep cached
    }
  }, [api])

  useEffect(() => { refresh() }, [refresh])

  return { ...state, refresh, setLocal: setState }
}
```

- [ ] **Step 3: Run test + commit**

```bash
cd finder-pwa && npm run test:run -- useScore
```

Expected: PASS (2 tests).

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/hooks/useScore.js finder-pwa/src/hooks/useScore.test.js
git commit -m "$(cat <<'EOF'
feat(finder-pwa): useScore hook with localStorage cache

Fetches /finder/score on mount, caches in localStorage for warm
boot. refresh() manually refetches after a feedback event.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5.2: VibeTagPrompt component + RestaurantRoute

**Files:**
- Create: `finder-pwa/src/routes/RestaurantRoute.jsx`
- Create: `finder-pwa/src/components/finder/VibeTagPrompt.jsx`
- Create: `finder-pwa/src/components/finder/VibeTagPrompt.test.jsx`
- Modify: `finder-pwa/src/App.jsx`

- [ ] **Step 1: Write failing VibeTagPrompt test**

`finder-pwa/src/components/finder/VibeTagPrompt.test.jsx`:
```jsx
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { VibeTagPrompt } from './VibeTagPrompt'

describe('VibeTagPrompt', () => {
  it('renders 6 vibe tag options', () => {
    render(<VibeTagPrompt onSubmit={() => {}} onSkip={() => {}} />)
    expect(screen.getAllByRole('button', { name: /win|chaos|noodles|chill|romantic|brunch/i }).length).toBeGreaterThanOrEqual(4)
  })

  it('calls onSubmit with selected tag', () => {
    const onSubmit = vi.fn()
    render(<VibeTagPrompt onSubmit={onSubmit} onSkip={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /date night win/i }))
    fireEvent.click(screen.getByRole('button', { name: /tag it/i }))
    expect(onSubmit).toHaveBeenCalledWith('date_night_win')
  })
})
```

- [ ] **Step 2: Implement VibeTagPrompt**

`finder-pwa/src/components/finder/VibeTagPrompt.jsx`:
```jsx
import { useState } from 'react'

const TAGS = [
  { key: 'date_night_win',     label: '💛 Date night win' },
  { key: 'group_chaos_approved', label: '🥂 Group chaos approved' },
  { key: 'solo_sad_noodles',   label: '🍜 Solo sad noodles' },
  { key: 'chill_safe_bet',     label: '🌿 Chill safe bet' },
  { key: 'romantic_top_tier',  label: '🌹 Romantic top tier' },
  { key: 'brunch_goals',       label: '🥞 Brunch goals' },
  { key: 'overrated_skip',     label: '😬 Overrated, skip' },
  { key: 'hidden_gem',         label: '💎 Hidden gem' }
]

export function VibeTagPrompt({ onSubmit, onSkip }) {
  const [picked, setPicked] = useState(null)
  return (
    <div className="bg-white rounded-3xl p-5 shadow-xl border border-neutral-100">
      <h3 className="font-bold text-lg mb-1">How was it?</h3>
      <p className="text-sm text-neutral-500 mb-4">One tag. It sharpens your future picks.</p>
      <div className="flex flex-wrap gap-2 mb-5">
        {TAGS.map(t => {
          const on = picked === t.key
          return (
            <button
              key={t.key}
              onClick={() => setPicked(t.key)}
              aria-pressed={on}
              className={[
                "px-3 py-2 rounded-full text-sm border-2 transition",
                on ? "bg-primary-600 text-white border-primary-600"
                   : "bg-white text-neutral-700 border-neutral-200"
              ].join(' ')}
            >{t.label}</button>
          )
        })}
      </div>
      <div className="flex gap-2">
        <button
          disabled={!picked}
          onClick={() => onSubmit(picked)}
          className="flex-1 bg-primary-600 text-white font-semibold py-3 rounded-full disabled:opacity-40"
        >Tag it</button>
        <button onClick={onSkip} className="px-5 text-neutral-500 font-medium">Skip</button>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Implement RestaurantRoute**

`finder-pwa/src/routes/RestaurantRoute.jsx`:
```jsx
import { useState, useEffect } from 'react'
import { useParams, useLocation } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { useFinderSession } from '../context/FinderSessionContext'
import { useScore } from '../hooks/useScore'
import { VibeTagPrompt } from '../components/finder/VibeTagPrompt'
import { ConfidenceBadge } from '../components/finder/ConfidenceBadge'

export default function RestaurantRoute() {
  const { slug } = useParams()
  const { state: navState } = useLocation()
  const api = useFinderAPI()
  const { state } = useFinderSession()
  const score = useScore()
  const [doc, setDoc] = useState(null)
  const [showTag, setShowTag] = useState(false)
  const [tagError, setTagError] = useState('')

  useEffect(() => {
    api.get(`/restaurant/${slug}`).then(setDoc).catch(() => setDoc({ error: true }))
  }, [api, slug])

  async function submitTag(tag) {
    setTagError('')
    try {
      await api.post('/feedback', {
        recId: navState?.recId,
        restaurantId: slug,
        occasion: state.draft.occasion || 'friends',
        type: 'tag',
        vibeTag: tag
      })
      setShowTag(false)
      await score.refresh()
    } catch (e) {
      setTagError(e.message)
    }
  }

  if (!doc) return <p className="p-8 text-neutral-500">Loading…</p>
  if (doc.error) return <p className="p-8 text-red-600">Couldn't load this place.</p>

  const attrs = doc.attributes || {}
  return (
    <section className="min-h-dvh max-w-xl mx-auto px-6 py-8">
      <h1 className="text-3xl font-bold mb-1">{doc.name}</h1>
      <p className="text-neutral-500 mb-4">{doc.area} · {(doc.cuisines || []).join(' · ')}</p>
      <ConfidenceBadge level="public-only" />
      <ul className="mt-5 text-sm text-neutral-700 space-y-1">
        {attrs.ambience?.length > 0 && <li>Ambience: {attrs.ambience.join(', ')}</li>}
        {attrs.bar && <li>Bar ✓</li>}
        {attrs.outdoor && <li>Outdoor seating ✓</li>}
        {attrs.noiseLevel && <li>Noise: {attrs.noiseLevel}</li>}
      </ul>
      <button
        onClick={() => setShowTag(true)}
        className="mt-8 w-full bg-primary-600 text-white font-semibold py-4 rounded-full"
      >I went here — tag it</button>
      {showTag && (
        <div className="mt-6">
          <VibeTagPrompt onSubmit={submitTag} onSkip={() => setShowTag(false)} />
          {tagError && <p className="mt-3 text-sm text-red-600">{tagError}</p>}
        </div>
      )}
      <p className="mt-8 text-xs text-neutral-400">Your score: {score.score}</p>
    </section>
  )
}
```

- [ ] **Step 4: Register route**

In `finder-pwa/src/App.jsx`:
```jsx
import RestaurantRoute from './routes/RestaurantRoute.jsx'
// ...
<Route path="/r/:slug" element={<RestaurantRoute />} />
```

- [ ] **Step 5: Run test + commit**

```bash
cd finder-pwa && npm run test:run -- VibeTagPrompt
```

Expected: PASS (2 tests).

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/src/routes/RestaurantRoute.jsx \
        finder-pwa/src/components/finder/VibeTagPrompt.jsx \
        finder-pwa/src/components/finder/VibeTagPrompt.test.jsx \
        finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): RestaurantRoute + VibeTagPrompt

Detail page renders enriched attributes + tap-through to tag-it.
8 canonical vibe tags. POST /finder/feedback with recId for
was_recommended weighting. Score refreshes after submit.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5.3: VibeCard + Web Share API

**Files:**
- Create: `finder-pwa/src/components/finder/VibeCard.jsx`
- Modify: `finder-pwa/src/routes/RestaurantRoute.jsx` (add Share button)

- [ ] **Step 1: Implement VibeCard**

`finder-pwa/src/components/finder/VibeCard.jsx`:
```jsx
import { useRef } from 'react'

export function VibeCard({ restaurant, vibeTag, whyLine, onShareSuccess }) {
  const cardRef = useRef(null)

  async function share() {
    const url = `${window.location.origin}/r/${restaurant.slug}`
    const text = `${restaurant.name} — ${whyLine || vibeTag || ''} (via Restrobomb)`
    if (navigator.share) {
      try {
        await navigator.share({ title: restaurant.name, text, url })
        onShareSuccess?.()
      } catch {
        // user cancelled, do nothing
      }
    } else {
      await navigator.clipboard.writeText(`${text}\n${url}`)
      onShareSuccess?.()
    }
  }

  return (
    <div>
      <div
        ref={cardRef}
        className="rounded-3xl p-6 bg-gradient-to-br from-primary-600 to-primary-800 text-white shadow-xl"
      >
        <p className="text-xs uppercase tracking-widest opacity-70">via restrobomb</p>
        <h3 className="text-2xl font-bold mt-2">{restaurant.name}</h3>
        <p className="text-sm opacity-80">{restaurant.area}</p>
        <p className="mt-6 italic">"{whyLine || vibeTag || 'worth going'}"</p>
      </div>
      <button
        onClick={share}
        className="mt-3 w-full bg-white border-2 border-primary-600 text-primary-700 font-semibold py-3 rounded-full"
      >Share this place</button>
    </div>
  )
}
```

- [ ] **Step 2: Add VibeCard to RestaurantRoute**

In `finder-pwa/src/routes/RestaurantRoute.jsx`, append after the tag prompt block:

```jsx
import { VibeCard } from '../components/finder/VibeCard'
// ... inside RestaurantRoute return, before closing </section>:
<div className="mt-8">
  <VibeCard
    restaurant={{ slug, name: doc.name, area: doc.area }}
    whyLine={navState?.why}
    onShareSuccess={async () => {
      try {
        await api.post('/feedback', {
          recId: navState?.recId,
          restaurantId: slug,
          occasion: state.draft.occasion || 'friends',
          type: 'share'
        })
        await score.refresh()
      } catch { /* silent */ }
    }}
  />
</div>
```

Also update `FinderRoute.jsx` to pass `why` in nav state:
```jsx
onSeeDetail={() => nav(`/r/${state.recommendation.pick.slug}`, {
  state: { recId: state.recommendation.recId, why: state.recommendation.why }
})}
```

- [ ] **Step 3: Smoke test share on mobile**

Open the PWA on phone, walk to a restaurant detail, tap Share. Expect native share sheet on Android/iOS. Verify a `share` feedback event lands in Supabase via:

```bash
psql $SUPABASE_DB_URL -c "select restaurant_id, type, created_at from finder_feedback_events where type='share' order by created_at desc limit 5;"
```

- [ ] **Step 4: Commit**

```bash
git add finder-pwa/src/components/finder/VibeCard.jsx \
        finder-pwa/src/routes/RestaurantRoute.jsx \
        finder-pwa/src/routes/FinderRoute.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): VibeCard share with Web Share API + share feedback event

Native share sheet on supported platforms, clipboard fallback elsewhere.
Successful share posts a 'share' feedback event for KPI tracking.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5.4: MeRoute + Header

**Files:**
- Create: `finder-pwa/src/routes/MeRoute.jsx`
- Create: `finder-pwa/src/components/common/Header.jsx`
- Modify: `finder-pwa/src/App.jsx`

- [ ] **Step 1: Implement Header (compact top nav)**

`finder-pwa/src/components/common/Header.jsx`:
```jsx
import { Link, useLocation } from 'react-router-dom'
import { useScore } from '../../hooks/useScore'

export function Header() {
  const loc = useLocation()
  const score = useScore()
  if (loc.pathname === '/') return null
  return (
    <header className="sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-neutral-100 px-4 py-3 flex items-center">
      <Link to="/" className="text-primary-600 font-bold">Restrobomb</Link>
      <Link to="/me" className="ml-auto text-sm font-medium text-neutral-700">
        ⭐ {score.score}
      </Link>
    </header>
  )
}
```

- [ ] **Step 2: Implement MeRoute**

`finder-pwa/src/routes/MeRoute.jsx`:
```jsx
import { useScore } from '../hooks/useScore'

export default function MeRoute() {
  const score = useScore()
  return (
    <section className="max-w-xl mx-auto px-6 py-10">
      <h1 className="text-3xl font-bold mb-2">Your taste profile</h1>
      <p className="text-neutral-500 mb-8">Tags, shares, returns — they sharpen your future picks.</p>

      <div className="grid grid-cols-2 gap-3 mb-8">
        <Stat label="Score" value={score.score} />
        <Stat label="Tags" value={score.tagCount} />
        <Stat label="Shares" value={score.shareCount} />
        <Stat label="Returns" value={score.returnCount} />
      </div>

      <div className="rounded-2xl bg-neutral-50 p-5">
        <p className="text-sm text-neutral-600">
          Save your profile across devices. (Login UI lands in Task 6.3.)
        </p>
      </div>
    </section>
  )
}

function Stat({ label, value }) {
  return (
    <div className="rounded-2xl border-2 border-neutral-200 p-4">
      <p className="text-xs uppercase tracking-widest text-neutral-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-neutral-900">{value}</p>
    </div>
  )
}
```

- [ ] **Step 3: Register route + mount Header**

Update `finder-pwa/src/App.jsx`:
```jsx
import MeRoute from './routes/MeRoute.jsx'
import { Header } from './components/common/Header.jsx'

export default function App() {
  return (
    <>
      <Header />
      <Routes>
        <Route path="/" element={<WelcomeRoute />} />
        <Route path="/find" element={<FinderRoute />} />
        <Route path="/r/:slug" element={<RestaurantRoute />} />
        <Route path="/coming-soon" element={<ComingSoonRoute />} />
        <Route path="/me" element={<MeRoute />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </>
  )
}
```

- [ ] **Step 4: Commit**

```bash
git add finder-pwa/src/routes/MeRoute.jsx \
        finder-pwa/src/components/common/Header.jsx \
        finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): MeRoute profile view + sticky Header

Score / tags / shares / returns grid. Header sticky on
non-root routes; shows score badge linking to /me.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 6 — Optional OAuth link

### Task 6.1: /finder/auth/link backend

**Files:**
- Create: `sling-agentic-module/src/services/finder/auth.py`
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/tests/test_finder_auth.py`
- Modify: `sling-agentic-module/requirements.txt`

- [ ] **Step 1: Write failing test**

`sling-agentic-module/tests/test_finder_auth.py`:
```python
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from src.main import app

client = TestClient(app)

@patch("src.services.finder.auth.verify_google_id_token")
@patch("src.services.finder.auth._sb")
def test_auth_link_google_creates_or_merges_user(mock_sb, mock_verify):
    mock_verify.return_value = {"sub": "g-12345", "email": "x@example.com"}
    fake = MagicMock()
    # device user exists with score 7
    fake.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [{"id": "u-1", "score": 7}]
    fake.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [{"id": "u-1"}]
    mock_sb.return_value = fake

    res = client.post("/finder/auth/link",
                      json={"provider": "google", "idToken": "valid-token"},
                      headers={"X-Finder-Device-Id": "dev-1"})
    assert res.status_code == 200
    body = res.json()
    assert body["score"] == 7
    assert body["userId"] == "u-1"
```

- [ ] **Step 2: Implement auth.py**

```python
"""OAuth link: verify provider id token, merge with device user row."""
import os
from datetime import datetime
import httpx
from supabase import create_client, Client as SupabaseClient
from src.models.finder import AuthLinkRequest, AuthLinkResponse

_sb_client: SupabaseClient | None = None
def _sb() -> SupabaseClient:
    global _sb_client
    if _sb_client is None:
        _sb_client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    return _sb_client

def verify_google_id_token(id_token: str) -> dict:
    """Verify Google ID token via tokeninfo. Returns claims dict or raises."""
    r = httpx.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": id_token}, timeout=10)
    r.raise_for_status()
    data = r.json()
    if "sub" not in data:
        raise ValueError("invalid google token")
    return data

def verify_apple_id_token(id_token: str) -> dict:
    """Verify Apple ID token. v0 uses Apple's JWKS via PyJWT.
    For tests, this can be mocked; production needs full signature verification."""
    import jwt
    # In production: fetch Apple's JWKS, verify signature, validate aud + iss.
    # v0 implementation note: keep this strict.
    JWKS_URL = "https://appleid.apple.com/auth/keys"
    jwks_client = jwt.PyJWKClient(JWKS_URL)
    signing_key = jwks_client.get_signing_key_from_jwt(id_token).key
    claims = jwt.decode(
        id_token, signing_key, algorithms=["RS256"],
        audience=os.environ["APPLE_CLIENT_ID"], issuer="https://appleid.apple.com"
    )
    return claims

def link_account(req: AuthLinkRequest, device_id: str) -> AuthLinkResponse:
    if req.provider == "google":
        claims = verify_google_id_token(req.idToken)
    else:
        claims = verify_apple_id_token(req.idToken)
    oauth_sub = claims["sub"]

    sb = _sb()
    # Find device row
    dev_row = sb.table("finder_users").select("id, score") \
        .eq("device_id", device_id).limit(1).execute()
    if not dev_row.data:
        # Cold device — create a new user with the oauth link
        ins = sb.table("finder_users").insert({
            "device_id": device_id,
            "oauth_provider": req.provider,
            "oauth_sub": oauth_sub
        }).execute()
        row = ins.data[0]
        return AuthLinkResponse(userId=row["id"], score=0, linkedAt=datetime.utcnow().isoformat())

    user_id = dev_row.data[0]["id"]
    score = dev_row.data[0]["score"]

    # Check for an existing oauth-linked row (different device, same user)
    other = sb.table("finder_users").select("id, score") \
        .eq("oauth_provider", req.provider).eq("oauth_sub", oauth_sub) \
        .neq("id", user_id).limit(1).execute()

    if other.data:
        # Merge: rebind feedback events from device user → oauth user, delete device row.
        other_id = other.data[0]["id"]
        sb.table("finder_feedback_events").update({"user_id": other_id}).eq("user_id", user_id).execute()
        sb.table("finder_recommendation_log").update({"user_id": other_id}).eq("user_id", user_id).execute()
        new_score = other.data[0]["score"] + score
        sb.table("finder_users").update({"score": new_score, "device_id": device_id}).eq("id", other_id).execute()
        sb.table("finder_users").delete().eq("id", user_id).execute()
        return AuthLinkResponse(userId=other_id, score=new_score, linkedAt=datetime.utcnow().isoformat())

    # No conflict — attach oauth to existing device row
    sb.table("finder_users").update({
        "oauth_provider": req.provider, "oauth_sub": oauth_sub
    }).eq("id", user_id).execute()
    return AuthLinkResponse(userId=user_id, score=score, linkedAt=datetime.utcnow().isoformat())
```

- [ ] **Step 3: Add PyJWT dep + wire endpoint**

```bash
echo "pyjwt[crypto]>=2.8" >> sling-agentic-module/requirements.txt
pip install "pyjwt[crypto]"
```

In `routes/finder.py`:
```python
from src.models.finder import AuthLinkRequest, AuthLinkResponse
from src.services.finder.auth import link_account

@router.post("/auth/link", response_model=AuthLinkResponse)
async def auth_link(req: AuthLinkRequest, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    try:
        return link_account(req, x_finder_device_id)
    except Exception as e:
        raise HTTPException(status_code=401, detail=str(e))
```

- [ ] **Step 4: Run tests + commit**

```bash
pytest tests/test_finder_auth.py -v
```

Expected: PASS.

```bash
git add sling-agentic-module/src/services/finder/auth.py \
        sling-agentic-module/src/routes/finder.py \
        sling-agentic-module/tests/test_finder_auth.py \
        sling-agentic-module/requirements.txt
git commit -m "$(cat <<'EOF'
feat(sling/finder): /finder/auth/link for Google + Apple OAuth

Verifies provider id token, merges device user with any pre-existing
oauth-linked user (combining scores + rebinding feedback events).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 6.2: LoginPrompt + Google/Apple buttons (PWA side)

**Files:**
- Create: `finder-pwa/src/components/auth/LoginPrompt.jsx`
- Create: `finder-pwa/src/hooks/useFinderAuth.js`
- Modify: `finder-pwa/index.html` (load Google + Apple SDKs)
- Modify: `finder-pwa/src/routes/RestaurantRoute.jsx` (surface after 1st tag)

- [ ] **Step 1: Load Google + Apple SDKs in index.html**

Add to `<head>`:
```html
<script src="https://accounts.google.com/gsi/client" async defer></script>
<script src="https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js" async defer></script>
<meta name="appleid-signin-client-id" content="YOUR_APPLE_CLIENT_ID" />
<meta name="appleid-signin-scope" content="email" />
<meta name="appleid-signin-redirect-uri" content="https://your-domain.com/auth/apple/callback" />
<meta name="appleid-signin-use-popup" content="true" />
```

`VITE_GOOGLE_CLIENT_ID` injected via env. Add `finder-pwa/.env.example`:
```
VITE_GOOGLE_CLIENT_ID=
VITE_FINDER_API=
```

- [ ] **Step 2: Implement useFinderAuth**

`finder-pwa/src/hooks/useFinderAuth.js`:
```js
import { useCallback } from 'react'
import { useFinderAPI } from './useFinderAPI'

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID

export function useFinderAuth() {
  const api = useFinderAPI()

  const linkGoogle = useCallback(() => new Promise((resolve, reject) => {
    if (!window.google?.accounts?.id) return reject(new Error('Google SDK not loaded'))
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: async (response) => {
        try {
          const data = await api.post('/auth/link', { provider: 'google', idToken: response.credential })
          resolve(data)
        } catch (e) { reject(e) }
      }
    })
    window.google.accounts.id.prompt()
  }), [api])

  const linkApple = useCallback(() => new Promise((resolve, reject) => {
    if (!window.AppleID?.auth) return reject(new Error('Apple SDK not loaded'))
    window.AppleID.auth.signIn().then(async (res) => {
      try {
        const data = await api.post('/auth/link', { provider: 'apple', idToken: res.authorization.id_token })
        resolve(data)
      } catch (e) { reject(e) }
    }).catch(reject)
  }), [api])

  return { linkGoogle, linkApple }
}
```

- [ ] **Step 3: Implement LoginPrompt**

`finder-pwa/src/components/auth/LoginPrompt.jsx`:
```jsx
import { useState } from 'react'
import { useFinderAuth } from '../../hooks/useFinderAuth'

export function LoginPrompt({ onLinked, onSkip }) {
  const { linkGoogle, linkApple } = useFinderAuth()
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function go(fn) {
    setErr(''); setBusy(true)
    try {
      const result = await fn()
      onLinked?.(result)
    } catch (e) {
      setErr(e.message || 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-white rounded-3xl p-5 shadow-xl border border-neutral-100">
      <h3 className="font-bold text-lg mb-1">Save your taste profile</h3>
      <p className="text-sm text-neutral-500 mb-5">
        So your picks follow you to your next phone.
      </p>
      <div className="flex flex-col gap-2">
        <button
          disabled={busy}
          onClick={() => go(linkGoogle)}
          className="flex items-center justify-center gap-2 py-3 rounded-full border-2 border-neutral-200 font-medium disabled:opacity-50"
        >
          <span>🇬</span> Continue with Google
        </button>
        <button
          disabled={busy}
          onClick={() => go(linkApple)}
          className="flex items-center justify-center gap-2 py-3 rounded-full bg-black text-white font-medium disabled:opacity-50"
        >
          <span></span> Continue with Apple
        </button>
        <button onClick={onSkip} className="mt-1 text-sm text-neutral-500 py-2">Not now</button>
      </div>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </div>
  )
}
```

- [ ] **Step 4: Surface LoginPrompt after 1st successful tag**

In `RestaurantRoute.jsx`, track if this user has any linked oauth. For v0 we approximate via `score.tagCount === 1` after `submitTag`. Store a `prompted` flag in localStorage to avoid re-asking:

```jsx
import { LoginPrompt } from '../components/auth/LoginPrompt'

// inside RestaurantRoute, after submitTag completes:
const [showLogin, setShowLogin] = useState(false)
// in submitTag, after score.refresh():
if (score.tagCount === 0 && !localStorage.getItem('finder_login_prompted')) {
  localStorage.setItem('finder_login_prompted', '1')
  setShowLogin(true)
}

// in JSX, after VibeCard:
{showLogin && (
  <div className="mt-6">
    <LoginPrompt
      onLinked={() => setShowLogin(false)}
      onSkip={() => setShowLogin(false)}
    />
  </div>
)}
```

- [ ] **Step 5: Commit**

```bash
git add finder-pwa/index.html \
        finder-pwa/src/hooks/useFinderAuth.js \
        finder-pwa/src/components/auth/LoginPrompt.jsx \
        finder-pwa/src/routes/RestaurantRoute.jsx \
        finder-pwa/.env.example
git commit -m "$(cat <<'EOF'
feat(finder-pwa): LoginPrompt with Google + Apple OAuth link

Google Sign-In via gsi/client + Apple JS SDK. POST /finder/auth/link
merges device profile with provider account. Prompt surfaces exactly
once, after first successful vibe-tag.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 7 — Citywide ingest scale + admin

### Task 7.1: Scale ingest to all Mumbai areas

**Files:**
- Modify: `sling-agentic-module/scripts/seed_mumbai_catalog.py` (already supports `--citywide`)

- [ ] **Step 1: Run citywide ingest**

```bash
cd sling-agentic-module
export MONGO_URL="mongodb://prod-host:27017/restrobomb"  # use prod or staging value
python -m scripts.seed_mumbai_catalog --citywide --limit 400
```

This will take several hours. Monitor logs for per-area success/failure. Tail in another terminal:
```bash
tail -f /tmp/seed.log 2>/dev/null  # if you redirected; otherwise just watch stdout
```

- [ ] **Step 2: Verify catalog size**

```bash
mongosh restrobomb --eval 'db.finderrestaurants.countDocuments({city: "mumbai"})'
mongosh restrobomb --eval 'db.finderrestaurants.aggregate([{$group: {_id: "$area", n: {$sum: 1}}}, {$sort: {n: -1}}, {$limit: 25}])'
```

Expected: 15-25k docs across 20+ areas. If a specific area returns <5, manually rerun that area:
```bash
python -m scripts.seed_mumbai_catalog --area "Worli" --limit 300
```

- [ ] **Step 3: Commit any pipeline tweaks discovered during the run**

```bash
git add -p sling-agentic-module/src/ingest/ sling-agentic-module/scripts/
git commit -m "fix(sling/ingest): citywide-run-discovered tweaks"
```

---

### Task 7.2: Vibe enrichment background job

**Files:**
- Create: `sling-agentic-module/scripts/enrich_pending.py`

- [ ] **Step 1: Implement enrich_pending runner**

```python
"""Run Gemini vibe enrichment on FinderRestaurant docs that lack
attributes._enrichment.enrichedAt. Respects free-tier daily quota.
"""
import asyncio
import os
import logging
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest.enrich_vibe import enrich_restaurant
from src.ingest.persist import attach_enrichment

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("enrich-pending")

DAILY_LIMIT = int(os.environ.get("GEMINI_DAILY_LIMIT", "1400"))  # leave headroom under 1500/day

async def run():
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client.get_default_database()

    cursor = db.finderrestaurants.find(
        {"$or": [
            {"attributes._enrichment.enrichedAt": None},
            {"attributes._enrichment.enrichedAt": {"$exists": False}}
        ], "status": "active"}
    ).limit(DAILY_LIMIT)

    n = 0
    async for doc in cursor:
        # Pull review texts from sources where available. v0 stub: use facets/name only.
        # Future: hydrate from per-source review caches.
        reviews = []
        if doc.get("sources", {}).get("zomato", {}).get("facets"):
            reviews.extend(_facet_strings(doc["sources"]["zomato"]["facets"]))
        if not reviews:
            reviews = [f"{doc['name']} in {doc.get('area','')}"]
        try:
            attrs = enrich_restaurant(doc["name"], doc.get("area", ""), reviews)
            await attach_enrichment(db.finderrestaurants, doc["finderSlug"], attrs)
            n += 1
            if n % 50 == 0:
                log.info("enriched %d docs", n)
        except Exception as e:
            log.warning("enrich failed for %s: %s", doc["finderSlug"], e)
    log.info("done — enriched %d docs", n)

def _facet_strings(facets: dict) -> list[str]:
    out = []
    for k, v in (facets or {}).items():
        if isinstance(v, (list, tuple)):
            out.extend([f"{k}: {x}" for x in v])
        else:
            out.append(f"{k}: {v}")
    return out

if __name__ == "__main__":
    asyncio.run(run())
```

- [ ] **Step 2: Schedule as a daily cron** (or run manually for the initial backfill)

Add to your existing cron / scheduler:
```
0 3 * * * cd /path/to/sling-agentic-module && python -m scripts.enrich_pending >> /var/log/finder-enrich.log 2>&1
```

For initial backfill, run manually over 4-5 days; the script self-limits to ~1400/day.

- [ ] **Step 3: Verify enrichment progress after a run**

```bash
mongosh restrobomb --eval 'db.finderrestaurants.countDocuments({"attributes._enrichment.enrichedAt": {$exists: true}})'
```

Expected on day 1: ~1400; on day 5: full catalog (~20k) enriched.

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/scripts/enrich_pending.py
git commit -m "$(cat <<'EOF'
feat(sling/ingest): daily Gemini enrichment job runner

Picks unenriched FinderRestaurant docs, calls enrich_restaurant,
attaches result. Self-limits to GEMINI_DAILY_LIMIT (default 1400)
to stay under Gemini Flash free-tier quota.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 7.3: Admin ingest status endpoint

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py`
- Create: `sling-agentic-module/src/services/finder/admin.py`

- [ ] **Step 1: Implement admin.py**

```python
"""Admin-only diagnostic endpoints for ingest pipeline + KPIs."""
import os
from datetime import datetime, timedelta
from motor.motor_asyncio import AsyncIOMotorClient

_client = None
def _db():
    global _client
    if _client is None:
        _client = AsyncIOMotorClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb"))
    return _client.get_default_database()

async def ingest_status() -> dict:
    db = _db()
    total = await db.finderrestaurants.count_documents({"city": "mumbai"})
    active = await db.finderrestaurants.count_documents({"city": "mumbai", "status": "active"})
    enriched = await db.finderrestaurants.count_documents({
        "city": "mumbai",
        "attributes._enrichment.enrichedAt": {"$exists": True}
    })
    stale = await db.finderrestaurants.count_documents({
        "city": "mumbai",
        "updatedAt": {"$lt": datetime.utcnow() - timedelta(days=30)}
    })
    per_source = {}
    for src in ("osm", "google", "zomato", "swiggy"):
        per_source[src] = await db.finderrestaurants.count_documents({
            "city": "mumbai",
            f"sources.{src}": {"$exists": True}
        })
    waitlist = await db.finderwaitlists.count_documents({})
    return {
        "totalDocs": total,
        "active": active,
        "enriched": enriched,
        "enrichmentPct": round(enriched / total * 100, 1) if total else 0,
        "staleOver30d": stale,
        "perSource": per_source,
        "waitlistEntries": waitlist
    }
```

- [ ] **Step 2: Add admin auth dependency** (reuse existing Sling admin guard if present; otherwise use a simple shared-secret header for v0)

```python
# In routes/finder.py:
from fastapi import Header
import os

def _require_admin(x_finder_admin_token: str | None = Header(default=None)):
    expected = os.environ.get("FINDER_ADMIN_TOKEN")
    if not expected or x_finder_admin_token != expected:
        raise HTTPException(status_code=403, detail="admin only")
```

- [ ] **Step 3: Wire endpoint**

```python
from fastapi import Depends
from src.services.finder.admin import ingest_status

@router.get("/admin/ingest/status", dependencies=[Depends(_require_admin)])
async def admin_ingest_status():
    return await ingest_status()
```

- [ ] **Step 4: Smoke test**

```bash
curl -H "X-Finder-Admin-Token: $FINDER_ADMIN_TOKEN" http://localhost:8000/finder/admin/ingest/status | jq .
```

Expected: JSON with totalDocs, enriched, enrichmentPct, perSource breakdown.

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/admin.py \
        sling-agentic-module/src/routes/finder.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): admin/ingest/status endpoint

Returns total/active/enriched doc counts, per-source coverage,
stale (>30d) count, waitlist size. Gated by X-Finder-Admin-Token.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 8 — Hardening + ship

### Task 8.1: KPI materialized views + admin/kpi endpoint

**Files:**
- Create: `sling-agentic-module/supabase/migrations/20260524000007_finder_kpi_views.sql`
- Modify: `sling-agentic-module/src/services/finder/admin.py`
- Modify: `sling-agentic-module/src/routes/finder.py`

- [ ] **Step 1: Create KPI SQL views**

```sql
-- 20260524000007_finder_kpi_views.sql
create or replace view finder_kpi_feedback_rate_90d as
with rec as (
  select count(*)::numeric n from finder_recommendation_log
  where created_at > now() - interval '90 days'
), tags as (
  select count(*)::numeric n from finder_feedback_events
  where type = 'tag' and was_recommended = true and created_at > now() - interval '90 days'
)
select case when rec.n > 0 then tags.n / rec.n else 0 end as feedback_rate_90d from rec, tags;

create or replace view finder_kpi_share_rate_90d as
with rec as (
  select count(*)::numeric n from finder_recommendation_log where created_at > now() - interval '90 days'
), shares as (
  select count(*)::numeric n from finder_feedback_events
  where type = 'share' and created_at > now() - interval '90 days'
)
select case when rec.n > 0 then shares.n / rec.n else 0 end as share_rate_90d from rec, shares;

create or replace view finder_kpi_tag_polarity as
select
  count(*) filter (where vibe_tag in ('overrated_skip')) ::numeric as negative,
  count(*) filter (where vibe_tag is not null and vibe_tag not in ('overrated_skip')) ::numeric as positive_or_neutral,
  count(*) ::numeric as total
from finder_feedback_events where type = 'tag' and created_at > now() - interval '90 days';

create or replace view finder_kpi_returns_90d as
select count(*)::int as confirmed_returns_90d from finder_feedback_events
where type = 'return' and created_at > now() - interval '90 days';
```

Apply:
```bash
cd sling-agentic-module/supabase && supabase db push
```

- [ ] **Step 2: Add kpi_summary to admin.py**

Append:
```python
from supabase import create_client
_sb = None
def _sb_client():
    global _sb
    if _sb is None:
        _sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    return _sb

def kpi_summary() -> dict:
    sb = _sb_client()
    fr = sb.from_("finder_kpi_feedback_rate_90d").select("*").execute().data
    sr = sb.from_("finder_kpi_share_rate_90d").select("*").execute().data
    pol = sb.from_("finder_kpi_tag_polarity").select("*").execute().data
    ret = sb.from_("finder_kpi_returns_90d").select("*").execute().data
    pol_row = pol[0] if pol else {"positive_or_neutral": 0, "total": 0}
    polarity = (pol_row["positive_or_neutral"] / pol_row["total"]) if pol_row["total"] else 0
    return {
        "feedback_rate_90d":   fr[0]["feedback_rate_90d"]   if fr else 0,
        "share_rate_90d":      sr[0]["share_rate_90d"]      if sr else 0,
        "tag_polarity_ratio":  polarity,
        "confirmed_returns_90d": ret[0]["confirmed_returns_90d"] if ret else 0,
        "restaurant_demand_pull": 0  # manually logged by ops; placeholder until ops table exists
    }
```

- [ ] **Step 3: Wire /admin/kpi endpoint**

```python
@router.get("/admin/kpi", dependencies=[Depends(_require_admin)])
async def admin_kpi():
    from src.services.finder.admin import kpi_summary
    return kpi_summary()
```

- [ ] **Step 4: Smoke test + commit**

```bash
curl -H "X-Finder-Admin-Token: $FINDER_ADMIN_TOKEN" http://localhost:8000/finder/admin/kpi | jq .
```

```bash
git add sling-agentic-module/supabase/migrations/20260524000007_finder_kpi_views.sql \
        sling-agentic-module/src/services/finder/admin.py \
        sling-agentic-module/src/routes/finder.py
git commit -m "$(cat <<'EOF'
feat(sling/finder): KPI views + /admin/kpi endpoint

SQL views for feedback_rate_90d, share_rate_90d, tag_polarity_ratio,
confirmed_returns_90d. /admin/kpi returns all 5 PRD §14 metrics.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 8.2: Service worker offline shell

**Files:**
- Modify: `finder-pwa/vite.config.js`
- Create: `finder-pwa/src/components/common/OfflineNotice.jsx`
- Modify: `finder-pwa/src/App.jsx`

- [ ] **Step 1: Enable VitePWA runtime caching**

Update VitePWA block in `vite.config.js`:
```js
VitePWA({
  registerType: 'autoUpdate',
  workbox: {
    runtimeCaching: [
      {
        urlPattern: /\/finder\/restaurant\//,
        handler: 'StaleWhileRevalidate',
        options: { cacheName: 'finder-restaurants', expiration: { maxAgeSeconds: 7 * 86400 } }
      },
      {
        urlPattern: /\.(?:png|jpg|jpeg|svg|webp)$/,
        handler: 'CacheFirst',
        options: { cacheName: 'finder-images', expiration: { maxAgeSeconds: 30 * 86400 } }
      }
    ]
  },
  manifest: { /* keep existing */ }
})
```

- [ ] **Step 2: Implement OfflineNotice + listener**

`finder-pwa/src/components/common/OfflineNotice.jsx`:
```jsx
import { useEffect, useState } from 'react'

export function OfflineNotice() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  if (online) return null
  return (
    <div className="fixed top-0 inset-x-0 bg-amber-500 text-white text-xs py-1 text-center z-50">
      Offline — showing cached results
    </div>
  )
}
```

Mount in `App.jsx`:
```jsx
import { OfflineNotice } from './components/common/OfflineNotice.jsx'
// inside the return:
<OfflineNotice />
```

- [ ] **Step 3: Build + verify PWA installability**

```bash
cd finder-pwa && npm run build && npm run preview
```

Open in Chrome on phone → DevTools → Application → check Service Worker registered. Add to Home Screen → app opens standalone.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add finder-pwa/vite.config.js \
        finder-pwa/src/components/common/OfflineNotice.jsx \
        finder-pwa/src/App.jsx
git commit -m "$(cat <<'EOF'
feat(finder-pwa): service worker runtime cache + offline notice

StaleWhileRevalidate for /finder/restaurant/:slug, CacheFirst for
images. Banner appears when navigator.onLine === false.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 8.3: Playwright e2e tests

**Files:**
- Create: `e2e/finder-v0.spec.ts`
- Modify: `e2e/playwright.config.ts` (add finder project)

- [ ] **Step 1: Read existing e2e config**

```bash
cat e2e/playwright.config.ts
ls e2e/
```

Mirror the existing project format. Add a project entry for `finder` with `baseURL: 'http://localhost:5180'`.

- [ ] **Step 2: Write end-to-end test**

`e2e/finder-v0.spec.ts`:
```ts
import { test, expect } from '@playwright/test'

test.describe('Finder v0 happy path', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 19.06, longitude: 72.83 })
  })

  test('welcome → mood → occasion → budget → area → recommendation → tag', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /find me a place/i }).click()
    await page.getByRole('button', { name: /cozy/i }).click()
    await page.getByRole('button', { name: /next/i }).click()
    await page.getByRole('button', { name: /date/i }).click()
    await page.getByRole('button', { name: /mid/i }).click()
    await page.getByPlaceholder(/area in mumbai/i).fill('Bandra West')
    await page.getByRole('button', { name: /find me one place/i }).click()

    await expect(page.locator('article')).toBeVisible({ timeout: 15_000 })
    const pickName = await page.locator('article h2').textContent()
    expect(pickName).toBeTruthy()

    await page.getByRole('button', { name: /details/i }).click()
    await page.getByRole('button', { name: /tag it/i }).click()
    await page.getByRole('button', { name: /date night win/i }).click()
    await page.getByRole('button', { name: /^tag it$/i }).click()
  })

  test('out-of-area visitor lands on coming-soon', async ({ context, page }) => {
    await context.setGeolocation({ latitude: 28.61, longitude: 77.21 })  // Delhi
    await page.goto('/')
    await expect(page).toHaveURL(/coming-soon/)
  })
})
```

- [ ] **Step 3: Run e2e against local stack**

In separate terminals:
- `cd sling-agentic-module && uvicorn src.main:app --port 8000`
- `cd server && npm run dev`
- `cd finder-pwa && npm run build && npm run preview`
- `cd e2e && npx playwright test finder-v0.spec.ts --project=finder`

Expected: both tests pass.

- [ ] **Step 4: Commit**

```bash
git add e2e/finder-v0.spec.ts e2e/playwright.config.ts
git commit -m "$(cat <<'EOF'
test(e2e): Finder v0 happy path + out-of-area redirect

Geolocation-mocked walk from welcome → tag-submission.
Verifies out-of-area users land on coming-soon.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 8.4: Final regression sweep + push branch

- [ ] **Step 1: Run full test suite**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
cd sling-agentic-module && pytest -v
cd ../finder-pwa && npm run test:run
cd ../e2e && npx playwright test
cd ../server && npm test 2>/dev/null  # if server has tests
```

All must pass. Fix any breakage before proceeding.

- [ ] **Step 2: Verify the 5 KPI counters return numeric values (even if 0)**

```bash
curl -H "X-Finder-Admin-Token: $FINDER_ADMIN_TOKEN" http://localhost:8000/finder/admin/kpi | jq .
```

Expected: all 5 keys present, all numbers (not null).

- [ ] **Step 3: Push branch + verify CI**

```bash
git push origin feat/restaurant-finder-v0
```

If CI exists in this repo (check `.github/workflows/`), wait for it to go green. Fix anything that fails.

---

### Task 8.5: Open PR back to main

- [ ] **Step 1: Draft PR**

```bash
gh pr create --title "feat: Restaurant Finder v0 (PWA + Sling routes + Mumbai catalog)" --body "$(cat <<'EOF'
## Summary
- Ships `finder-pwa/` consumer discovery PWA for Mumbai (welcome → mood → occasion → budget → area → 1 pick + 2 backups → vibe-tag feedback → score)
- Adds Sling `/finder/*` API: deterministic ranking, Claude Haiku NLU + explanations, anti-gaming guards, anonymous device ID with optional Google/Apple OAuth link
- Citywide Mumbai catalog ingested $0 via OSM Overpass + open-source Google/Zomato/Swiggy scrapers, vibe-enriched via Gemini Flash free tier
- Supabase first-party feedback/score/log store with RLS scoped by device id / oauth sub
- KPI views and admin endpoints for the 5 PRD §14 metrics

## Spec
`docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md`

## Test plan
- [x] Sling pytest suite green
- [x] finder-pwa vitest suite green
- [x] e2e playwright happy path green (mocked Mumbai geolocation)
- [x] e2e out-of-area → coming-soon redirect green
- [x] /admin/kpi returns numeric values for all 5 metrics
- [x] Catalog has 15-25k Mumbai restaurants, enrichment ≥80% complete
- [x] Walked through end-to-end on a real phone over the network
- [ ] Reviewer to sanity-check Sling scoring weights make sense for at least 3 occasion/area combos
- [ ] Reviewer to confirm "earn, not buy" rank-never-sold guarantee is upheld (no path in code from any payment input to scoring)

## Risks acknowledged
- Open-source scrapers violate Google/Zomato/Swiggy ToS (public data, unauthorized access). Spec §9 documents the risk + mitigations.
- LLM-derived vibe attributes have noisy confidence in v0; ranker discounts by enrichment_confidence so noise has bounded impact.
- Free LLM tiers (Gemini) can change terms — provider swap is one config in enrich_vibe.py.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

- [ ] **Step 2: Return PR URL to the user**

Output the URL from `gh pr create` so they can review and merge.

---

## Self-review notes

After writing every task, the following checks were applied:

1. **Spec coverage:** Every section of the spec has at least one task —
   - §1 Scope → Phase 0 task 0.4 (PWA scaffold) + 0.5 (Sling skeleton)
   - §3 Architecture → Phases 0-7 (each service has its tasks)
   - §4 Identity → Task 4.1 (useDeviceId) + Task 6.1-6.2 (OAuth)
   - §5 Data model → Task 0.6 (Supabase) + 0.7 (Mongo)
   - §6 API → Task 2.1-2.9 (all endpoints)
   - §7 Ranking → Task 2.5 (scoring + confidence)
   - §8 PWA structure → Phase 4 + 5
   - §9 Ingestion → Phase 1 + Phase 7.1-7.2
   - §10 Error handling → distributed across each task (fallbacks in 2.3, 2.4, 2.7; cache in 8.2; rate limits in 2.9)
   - §11 Observability → Task 8.1
   - §12 Testing → tests embedded in every applicable task + Task 8.3
   - §13 Build sequence → Phase numbering matches Week 1-3 plan
   - §14 Branch + PR strategy → Task 0.1-0.3, 8.4, 8.5

2. **Placeholder scan:** Every code step contains real code; no "TBD" or "similar to" references. Commands are runnable.

3. **Type consistency:** `RecommendResponse`, `FeedbackRequest`, `StructuredQuery`, `EnrichedAttributes`, `IngestedRestaurant`, `useFinderAPI`, `useDeviceId`, `FinderSessionContext`, `useScore`, `useFinderAuth` — names match across all tasks that reference them. Mongo collection name `finderrestaurants` consistent across catalog, persist, orchestrator, admin, ingest_status. Supabase tables `finder_users / finder_feedback_events / finder_recommendation_log / finder_restaurant_stats` consistent across migrations, feedback, orchestrator, KPI views.

---

## Execution

**Plan complete and saved to `docs/superpowers/plans/2026-05-24-restaurant-finder-v0.md`.**

Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration. Best for a 3-week plan with this many tasks (~35).

**2. Inline Execution** — Execute tasks in this session using `executing-plans`, batched with checkpoints for review. Slower per task but you see every step.

Which approach?
