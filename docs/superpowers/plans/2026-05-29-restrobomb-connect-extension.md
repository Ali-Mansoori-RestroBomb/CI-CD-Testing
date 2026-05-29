# Restrobomb Connect — Chrome Extension Implementation Plan (Plan 3 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the MV3 Chrome extension that pairs with a restaurant, automates the owner's own Petpooja export, ships the file to Restrobomb, shows insights in a popup, and keeps data fresh via background sync — plus the one server change the extension needs (agent-token-authenticated upload).

**Architecture:** New top-level `connect-extension/` (Vite + TypeScript + `@crxjs/vite-plugin`, MV3). Three execution contexts — service worker (Socket-less; REST + alarms + job queue), content script (Petpooja automator + shadow-DOM chip), popup (React: pair / status / insights / settings). One per-POS automator (Petpooja) behind a registry. Server gains an `agentToken`-authenticated variant of the import upload so the extension can POST files without an owner JWT.

**Tech Stack:** Vite 5 + `@crxjs/vite-plugin` + TypeScript 5 + React 18 (popup) · vitest + happy-dom (unit) · Chrome MV3 (`storage`, `alarms`, `activeTab` + scoped host permissions). Server side: existing Express + the `connectAgents[]` model from Plan 1.

**Spec:** `docs/superpowers/specs/2026-05-28-restrobomb-connect-ingest-foundation-design.md` §8–§12
**Prereqs (done):** Plan 1 backend (`/connect/*`, `connectAgents[]`, pair/claim), Plan 2 dashboard (pairing UI lives there in a follow-up; not required for this plan).
**Worktree:** `.worktrees/connect` on branch `connect`.

> **Internal doc.** Names Petpooja for engineering clarity. Per Spec §2.7 / D10, the popup + store listing + any owner-facing string says only "your existing POS". The lint (`server/scripts/lint-no-pos-names.js`) scans `connect-extension/src/popup` — keep brand names out of there.

---

## Phase 0 — Server prerequisite (agent-authenticated upload)

The extension holds an `agentToken`, not an owner JWT. Plan 1's `POST /connect/imports` requires `requireOwnerOrManager`. This phase adds an agent-token auth path so the extension can upload.

### Task 1: `requireConnectAgent` middleware

**Files:**
- Create: `server/src/middleware/connectAgent.middleware.js`
- Create: `server/src/middleware/__tests__/connectAgent.middleware.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/middleware/__tests__/connectAgent.middleware.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll } from 'vitest';
import Restaurant from '../../models/Restaurant.js';
import { requireConnectAgent } from '../connectAgent.middleware.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

function app() {
  const a = express();
  a.get('/x', requireConnectAgent, (req, res) => res.json({ rid: String(req.restaurant._id), agentId: req.connectAgentId }));
  return a;
}

test('rejects missing token with 401', async () => {
  const res = await request(app()).get('/x');
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_TOKEN_MISSING');
});

test('rejects unknown token with 401', async () => {
  const res = await request(app()).get('/x').set('X-Connect-Agent-Token', 'nope');
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_REVOKED');
});

test('accepts a valid token and sets req.restaurant + req.connectAgentId', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-abc', agentId: 'agent-1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const res = await request(app()).get('/x').set('X-Connect-Agent-Token', 'tok-abc');
  expect(res.status).toBe(200);
  expect(res.body.rid).toBe(String(r._id));
  expect(res.body.agentId).toBe('agent-1');
});

test('updates lastSeenAt on the matched agent', async () => {
  const old = new Date(Date.now() - 3600_000);
  const r = await Restaurant.create({
    name: 'R2', owner: { name: 'n', email: 'a2@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-xyz', agentId: 'agent-2', platform: 'chrome', installedAt: old, lastSeenAt: old }],
  });
  await request(app()).get('/x').set('X-Connect-Agent-Token', 'tok-xyz');
  const fresh = await Restaurant.findById(r._id);
  expect(fresh.connectAgents[0].lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/middleware/__tests__/connectAgent.middleware.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

```js
// server/src/middleware/connectAgent.middleware.js
import Restaurant from '../models/Restaurant.js';

export async function requireConnectAgent(req, res, next) {
  const token = req.headers['x-connect-agent-token'];
  if (!token) return res.status(401).json({ error: 'Agent token required', code: 'AGENT_TOKEN_MISSING' });

  const restaurant = await Restaurant.findOne({ 'connectAgents.token': token });
  if (!restaurant) return res.status(401).json({ error: 'Agent revoked or unknown', code: 'AGENT_REVOKED' });

  const agent = restaurant.connectAgents.find((a) => a.token === token);
  req.restaurant = restaurant;
  req.connectAgentId = agent?.agentId;
  // Fire-and-forget lastSeenAt bump; never block the request.
  Restaurant.updateOne(
    { _id: restaurant._id, 'connectAgents.token': token },
    { $set: { 'connectAgents.$.lastSeenAt': new Date() } }
  ).catch(() => {});
  next();
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/connectAgent.middleware.js server/src/middleware/__tests__/connectAgent.middleware.test.js
git commit -m "feat(connect): requireConnectAgent middleware (X-Connect-Agent-Token auth)"
```

### Task 2: Agent-authenticated import upload route

**Files:**
- Modify: `server/src/routes/connect.routes.js`
- Modify: `server/src/controllers/connect.controller.js`
- Create: `server/src/controllers/__tests__/connect.agentImport.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/controllers/__tests__/connect.agentImport.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';

vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';
import connectRoutes from '../../routes/connect.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); await ConnectImport.deleteMany({}); });

function app() {
  const a = express();
  a.use('/api/v1/connect', connectRoutes);
  return a;
}

async function makeRestaurantWithAgentAndConsent() {
  return Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connect: { dpa: { acceptedAt: new Date(), version: 'v0.1' }, minorAttestation: { acceptedAt: new Date(), version: 'v0.1' } },
    connectAgents: [{ token: 'tok-1', agentId: 'agent-1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
}

test('agent upload without token → 401', async () => {
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(401);
});

test('agent upload with valid token → 200 + creates ConnectImport for that restaurant', async () => {
  const r = await makeRestaurantWithAgentAndConsent();
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .set('X-Connect-Agent-Token', 'tok-1')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(200);
  expect(res.body.importId).toBeTruthy();
  const ci = await ConnectImport.findById(res.body.importId);
  expect(String(ci.restaurantId)).toBe(String(r._id));
});

test('agent upload before DPA accepted → 412', async () => {
  await Restaurant.create({
    name: 'R3', owner: { name: 'n', email: 'a3@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-3', agentId: 'agent-3', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .set('X-Connect-Agent-Token', 'tok-3')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(412);
  expect(res.body.code).toBe('DPA_NOT_ACCEPTED');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement controller handler**

In `server/src/controllers/connect.controller.js`, add a new handler that reuses the existing import logic but reads the restaurant from `req.restaurant` (set by the agent middleware) instead of `req.user`:

```js
// server/src/controllers/connect.controller.js — add this export
export async function postAgentImport(req, res) {
  const r = req.restaurant; // set by requireConnectAgent
  if (!r?.connect?.dpa?.acceptedAt) return res.status(412).json({ error: 'DPA not accepted', code: 'DPA_NOT_ACCEPTED' });
  if (!r?.connect?.minorAttestation?.acceptedAt) return res.status(412).json({ error: 'Minor attestation required', code: 'MINOR_ATTESTATION_REQUIRED' });

  const files = (req.files || []).map((f) => ({
    name: f.originalname,
    size: f.size,
    mime: f.mimetype,
    localPath: f.path,
    sha256: sha256OfFile(f.path),
    entityType: inferEntityType(f.originalname),
  }));
  if (files.length === 0) return res.status(400).json({ error: 'No files', code: 'NO_FILES' });

  const existing = await ConnectImport.findOne({
    restaurantId: r._id, status: 'completed', 'files.sha256': { $in: files.map((f) => f.sha256) },
  }).sort('-uploadedAt');
  if (existing) return res.json({ importId: existing._id, code: 'IMPORT_DUPLICATE_FILE', alreadyImportedAt: existing.completedAt });

  const ci = await ConnectImport.create({
    restaurantId: r._id,
    uploadedByUserId: null,
    files,
    status: 'uploading',
  });
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ importId: ci._id, status: 'parsing' });
}
```

`sha256OfFile` and `inferEntityType` already exist in this file (added in Plan 1 Task 34). Reuse them — do not redefine. If they're not exported/in-scope, they are module-level functions already; this new handler is in the same module so they're accessible.

- [ ] **Step 4: Wire the route**

In `server/src/routes/connect.routes.js`:

```js
import { requireConnectAgent } from '../middleware/connectAgent.middleware.js';
// ...near the other import routes:
router.post('/agent/imports', requireConnectAgent, upload.array('files', 10), auditMiddleware('import.start'), ctrl.postAgentImport);
```

(`upload` multer instance + `auditMiddleware` are already imported at the top of this file from Plan 1.)

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/connect.routes.js server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.agentImport.test.js
git commit -m "feat(connect): agent-authenticated POST /connect/agent/imports"
```

### Task 3: Agent SSE + status endpoints (agent-auth variants)

**Files:**
- Modify: `server/src/routes/connect.routes.js`
- Modify: `server/src/controllers/connect.controller.js`
- Create: `server/src/controllers/__tests__/connect.agentStatus.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/controllers/__tests__/connect.agentStatus.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';
import connectRoutes from '../../routes/connect.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); await ConnectImport.deleteMany({}); });

function app() {
  const a = express();
  a.use('/api/v1/connect', connectRoutes);
  return a;
}

test('GET /agent/imports/:id returns status for the agent’s own restaurant', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-1', agentId: 'a1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const ci = await ConnectImport.create({ restaurantId: r._id, status: 'ingesting' });
  const res = await request(app()).get(`/api/v1/connect/agent/imports/${ci._id}`).set('X-Connect-Agent-Token', 'tok-1');
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ingesting');
});

test('GET /agent/imports/:id for another restaurant’s import → 404', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-1', agentId: 'a1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const otherCi = await ConnectImport.create({ restaurantId: new mongoose.Types.ObjectId(), status: 'completed' });
  const res = await request(app()).get(`/api/v1/connect/agent/imports/${otherCi._id}`).set('X-Connect-Agent-Token', 'tok-1');
  expect(res.status).toBe(404);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

Add to `connect.controller.js`:

```js
export async function getAgentImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.restaurant._id)) {
    return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  }
  res.json({
    importId: ci._id, status: ci.status, posSource: ci.posSource,
    counts: ci.counts, errors: (ci.errors || []).slice(0, 100),
    uploadedAt: ci.uploadedAt, completedAt: ci.completedAt,
  });
}
```

Wire in `connect.routes.js`:

```js
router.get('/agent/imports/:id', requireConnectAgent, ctrl.getAgentImport);
```

(SSE for the agent path is optional — the extension polls `getAgentImport` every 2s instead of holding an EventSource open from a service worker, which MV3 kills after ~30s idle. Polling is the correct MV3 pattern, so we do NOT add an agent SSE route.)

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/connect.routes.js server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.agentStatus.test.js
git commit -m "feat(connect): agent-authenticated GET /connect/agent/imports/:id (poll)"
```

---

## Phase 1 — Extension scaffold

### Task 4: Vite + CRXJS + TS scaffold

**Files:**
- Create: `connect-extension/package.json`
- Create: `connect-extension/vite.config.ts`
- Create: `connect-extension/tsconfig.json`
- Create: `connect-extension/src/manifest.config.ts`
- Create: `connect-extension/.gitignore`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "restrobomb-connect-extension",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@crxjs/vite-plugin": "^2.0.0-beta.26",
    "@types/chrome": "^0.0.270",
    "@types/react": "^18.3.5",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.3",
    "happy-dom": "^15.7.0",
    "typescript": "^5.5.4",
    "vite": "^5.4.10",
    "vitest": "^1.6.0"
  }
}
```

- [ ] **Step 2: Install**

```bash
cd connect-extension && npm install
```

- [ ] **Step 3: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["chrome", "vite/client"],
    "noEmit": true
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Create manifest.config.ts**

```ts
// connect-extension/src/manifest.config.ts
import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Restrobomb Connect',
  description: 'Bring intelligence to your restaurant — your data, your choice.',
  version: '1.0.0',
  permissions: ['storage', 'alarms', 'activeTab'],
  host_permissions: [
    'https://*.petpooja.com/*',
    'https://api.restrobomb.com/*',
  ],
  background: { service_worker: 'src/background/serviceWorker.ts', type: 'module' },
  action: { default_popup: 'src/popup/index.html', default_icon: 'icons/icon-48.png' },
  content_scripts: [
    {
      matches: ['https://*.petpooja.com/*'],
      js: ['src/content/petpoojaEntry.ts'],
      run_at: 'document_idle',
    },
  ],
  icons: { 16: 'icons/icon-16.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
});
```

- [ ] **Step 5: Create vite.config.ts**

```ts
// connect-extension/vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './src/manifest.config';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  test: {
    globals: true,
    environment: 'happy-dom',
  },
});
```

- [ ] **Step 6: Create .gitignore**

```
node_modules/
dist/
*.crx
*.pem
.env
```

- [ ] **Step 7: Create placeholder icons + entry files so the build doesn't fail**

```bash
mkdir -p connect-extension/icons connect-extension/src/background connect-extension/src/content connect-extension/src/popup
# 1x1 transparent PNG placeholders (replace with real icons later)
printf '\x89PNG\r\n\x1a\n' > connect-extension/icons/icon-16.png
cp connect-extension/icons/icon-16.png connect-extension/icons/icon-48.png
cp connect-extension/icons/icon-16.png connect-extension/icons/icon-128.png
```

Create minimal entry stubs:

```ts
// connect-extension/src/background/serviceWorker.ts
console.log('[connect] service worker booted');
```

```ts
// connect-extension/src/content/petpoojaEntry.ts
console.log('[connect] content script loaded');
```

```html
<!-- connect-extension/src/popup/index.html -->
<!doctype html>
<html><head><meta charset="utf-8" /><title>Restrobomb Connect</title></head>
<body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>
```

```tsx
// connect-extension/src/popup/main.tsx
import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')!).render(<div>Restrobomb Connect</div>);
```

- [ ] **Step 8: Build to verify scaffold**

Run: `cd connect-extension && npm run build`
Expected: `dist/` produced with a `manifest.json`, no errors.

- [ ] **Step 9: Commit**

```bash
git add connect-extension/
git commit -m "chore(connect-ext): MV3 scaffold — Vite + CRXJS + TS + React popup"
```

### Task 5: Shared types + config + message protocol

**Files:**
- Create: `connect-extension/src/shared/types.ts`
- Create: `connect-extension/src/shared/config.ts`
- Create: `connect-extension/src/shared/messages.ts`
- Create: `connect-extension/src/shared/__tests__/messages.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/shared/__tests__/messages.test.ts
import { test, expect } from 'vitest';
import { MSG, isMessage } from '../messages';

test('MSG constants are stable strings', () => {
  expect(MSG.EXPORT_CAPTURED).toBe('connect.export.captured');
  expect(MSG.SYNC_NOW).toBe('connect.sync.now');
  expect(MSG.STATUS_REQUEST).toBe('connect.status.request');
});

test('isMessage type-guards a known message', () => {
  expect(isMessage({ type: MSG.SYNC_NOW })).toBe(true);
  expect(isMessage({ type: 'random' })).toBe(false);
  expect(isMessage(null)).toBe(false);
  expect(isMessage({})).toBe(false);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd connect-extension && npx vitest run src/shared/__tests__/messages.test.ts`

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/shared/types.ts
export interface AgentConfig {
  token: string;
  serverUrl: string;   // e.g. https://api.restrobomb.com
  agentId: string;     // stable UUID
  pairedAt: number;
}

export interface ExportEnvelope {
  entity: 'orders' | 'menu' | 'customers' | 'inventory';
  filename: string;
  mime: string;
  bytesBase64: string;
  capturedAt: number;
}

export type ConnState = 'unpaired' | 'idle' | 'syncing' | 'error';

export interface SyncStatus {
  lastSyncedAt: number | null;
  lastResult: { ok: boolean; count?: number; errorCode?: string } | null;
}
```

```ts
// connect-extension/src/shared/config.ts
export const SYNC_ALARM = 'connect.sync';
export const DEFAULT_SYNC_INTERVAL_MIN = 4 * 60;
export const MIN_SYNC_GAP_MS = 30 * 60 * 1000;   // min 30 min between auto-syncs
export const STORAGE_KEYS = {
  config: 'connect.config',
  syncStatus: 'connect.syncStatus',
  paused: 'connect.paused',
  consentAcceptedAt: 'connect.consentAcceptedAt',
} as const;
```

```ts
// connect-extension/src/shared/messages.ts
export const MSG = {
  EXPORT_CAPTURED: 'connect.export.captured',
  SYNC_NOW: 'connect.sync.now',
  STATUS_REQUEST: 'connect.status.request',
  STATUS_UPDATE: 'connect.status.update',
  POS_TAB_FOCUSED: 'connect.pos.focused',
} as const;

export type MsgType = (typeof MSG)[keyof typeof MSG];

export function isMessage(x: unknown): x is { type: MsgType } {
  return !!x && typeof x === 'object' && 'type' in x &&
    Object.values(MSG).includes((x as { type: string }).type as MsgType);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/shared/
git commit -m "feat(connect-ext): shared types + config + message protocol"
```

---

## Phase 2 — Service worker core

### Task 6: Auth/config storage helper

**Files:**
- Create: `connect-extension/src/background/auth.ts`
- Create: `connect-extension/src/background/__tests__/auth.test.ts`

- [ ] **Step 1: Write failing test (with a chrome.storage mock)**

```ts
// connect-extension/src/background/__tests__/auth.test.ts
import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: vi.fn(async (keys: string[]) => {
        const out: Record<string, unknown> = {};
        for (const k of keys) if (k in store) out[k] = store[k];
        return out;
      }),
      set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(store, obj); }),
      remove: vi.fn(async (k: string) => { delete store[k]; }),
    },
  },
});

import { saveConfig, loadConfig, clearConfig, isPaired } from '../auth';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('loadConfig returns null when unpaired', async () => {
  expect(await loadConfig()).toBeNull();
  expect(await isPaired()).toBe(false);
});

test('saveConfig then loadConfig round-trips', async () => {
  await saveConfig({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 123 });
  const cfg = await loadConfig();
  expect(cfg?.token).toBe('t');
  expect(await isPaired()).toBe(true);
});

test('clearConfig removes the config', async () => {
  await saveConfig({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 123 });
  await clearConfig();
  expect(await loadConfig()).toBeNull();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/background/auth.ts
import type { AgentConfig } from '../shared/types';
import { STORAGE_KEYS } from '../shared/config';

export async function saveConfig(cfg: AgentConfig): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.config]: cfg });
}

export async function loadConfig(): Promise<AgentConfig | null> {
  const out = await chrome.storage.local.get([STORAGE_KEYS.config]);
  return (out[STORAGE_KEYS.config] as AgentConfig) ?? null;
}

export async function clearConfig(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEYS.config);
}

export async function isPaired(): Promise<boolean> {
  return (await loadConfig()) !== null;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/background/auth.ts connect-extension/src/background/__tests__/auth.test.ts
git commit -m "feat(connect-ext): config storage helper (chrome.storage.local)"
```

### Task 7: REST API client (pair claim + upload + poll)

**Files:**
- Create: `connect-extension/src/background/api.ts`
- Create: `connect-extension/src/background/__tests__/api.test.ts`

- [ ] **Step 1: Write failing test (mock global fetch)**

```ts
// connect-extension/src/background/__tests__/api.test.ts
import { vi, test, expect, beforeEach } from 'vitest';
import { claimPairing, uploadExport, pollImport } from '../api';

beforeEach(() => { vi.restoreAllMocks(); });

test('claimPairing posts code + agentId, returns token + serverUrl', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ token: 'tok', serverUrl: 'https://api.x' }),
  });
  vi.stubGlobal('fetch', fetchMock);

  const res = await claimPairing('https://api.x', { code: 'ABC-DEF', agentId: 'a1', version: '1.0.0' });
  expect(res.token).toBe('tok');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect-agent/pair/claim');
  expect(JSON.parse(opts.body)).toMatchObject({ code: 'ABC-DEF', agentId: 'a1', platform: 'chrome' });
});

test('claimPairing throws on non-ok', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ code: 'AGENT_PAIRING_INVALID' }) }));
  await expect(claimPairing('https://api.x', { code: 'X', agentId: 'a', version: '1' })).rejects.toThrow(/AGENT_PAIRING_INVALID/);
});

test('uploadExport posts multipart with the agent token header', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ importId: 'imp1', status: 'parsing' }) });
  vi.stubGlobal('fetch', fetchMock);

  const env = { entity: 'orders', filename: 'orders.csv', mime: 'text/csv', bytesBase64: btoa('a,b\n1,2'), capturedAt: 1 };
  const res = await uploadExport({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 0 }, [env]);
  expect(res.importId).toBe('imp1');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect/agent/imports');
  expect(opts.headers['X-Connect-Agent-Token']).toBe('t');
  expect(opts.body).toBeInstanceOf(FormData);
});

test('pollImport GETs status with the agent token header', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'completed', counts: { ordersIngested: 5 } }) });
  vi.stubGlobal('fetch', fetchMock);
  const out = await pollImport({ token: 't', serverUrl: 'https://api.x', agentId: 'a', pairedAt: 0 }, 'imp1');
  expect(out.status).toBe('completed');
  const [url, opts] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.x/api/v1/connect/agent/imports/imp1');
  expect(opts.headers['X-Connect-Agent-Token']).toBe('t');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/background/api.ts
import type { AgentConfig, ExportEnvelope } from '../shared/types';

export async function claimPairing(
  serverUrl: string,
  { code, agentId, version }: { code: string; agentId: string; version: string }
): Promise<{ token: string; serverUrl: string }> {
  const res = await fetch(`${serverUrl}/api/v1/connect-agent/pair/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, agentId, platform: 'chrome', version }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.code || `pair_claim_failed_${res.status}`);
  }
  return res.json();
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadExport(cfg: AgentConfig, envelopes: ExportEnvelope[]): Promise<{ importId: string; status: string }> {
  const fd = new FormData();
  for (const e of envelopes) {
    fd.append('files', base64ToBlob(e.bytesBase64, e.mime), e.filename);
  }
  const res = await fetch(`${cfg.serverUrl}/api/v1/connect/agent/imports`, {
    method: 'POST',
    headers: { 'X-Connect-Agent-Token': cfg.token, 'X-Connect-Source': 'extension' },
    body: fd,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.code || `upload_failed_${res.status}`);
  }
  return res.json();
}

export async function pollImport(cfg: AgentConfig, importId: string): Promise<{ status: string; counts?: Record<string, number> }> {
  const res = await fetch(`${cfg.serverUrl}/api/v1/connect/agent/imports/${importId}`, {
    headers: { 'X-Connect-Agent-Token': cfg.token },
  });
  if (!res.ok) throw new Error(`poll_failed_${res.status}`);
  return res.json();
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/background/api.ts connect-extension/src/background/__tests__/api.test.ts
git commit -m "feat(connect-ext): REST client — pair claim, agent upload, poll"
```

### Task 8: Job queue (serialize uploads, survive worker restarts)

**Files:**
- Create: `connect-extension/src/background/jobQueue.ts`
- Create: `connect-extension/src/background/__tests__/jobQueue.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/background/__tests__/jobQueue.test.ts
import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
  }},
});

import { enqueue, drainOnce, peekQueue } from '../jobQueue';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('enqueue persists envelopes', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const q = await peekQueue();
  expect(q.length).toBe(1);
});

test('drainOnce calls the uploader with queued envelopes and clears on success', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const uploader = vi.fn().mockResolvedValue({ importId: 'imp1', status: 'parsing' });
  const result = await drainOnce(uploader);
  expect(uploader).toHaveBeenCalledTimes(1);
  expect(result?.importId).toBe('imp1');
  expect((await peekQueue()).length).toBe(0);
});

test('drainOnce keeps the queue on uploader failure', async () => {
  await enqueue([{ entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 }]);
  const uploader = vi.fn().mockRejectedValue(new Error('network'));
  await expect(drainOnce(uploader)).rejects.toThrow('network');
  expect((await peekQueue()).length).toBe(1);
});

test('drainOnce with empty queue returns null without calling uploader', async () => {
  const uploader = vi.fn();
  expect(await drainOnce(uploader)).toBeNull();
  expect(uploader).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/background/jobQueue.ts
import type { ExportEnvelope } from '../shared/types';

const QUEUE_KEY = 'connect.queue';

export async function peekQueue(): Promise<ExportEnvelope[]> {
  const out = await chrome.storage.local.get([QUEUE_KEY]);
  return (out[QUEUE_KEY] as ExportEnvelope[]) ?? [];
}

export async function enqueue(envelopes: ExportEnvelope[]): Promise<void> {
  const q = await peekQueue();
  await chrome.storage.local.set({ [QUEUE_KEY]: [...q, ...envelopes] });
}

async function setQueue(q: ExportEnvelope[]): Promise<void> {
  await chrome.storage.local.set({ [QUEUE_KEY]: q });
}

/**
 * Upload the currently-queued envelopes via `uploader`. On success, clears the
 * queue and returns the upload result. On failure, leaves the queue intact and
 * rethrows. Returns null if the queue was empty.
 */
export async function drainOnce(
  uploader: (envelopes: ExportEnvelope[]) => Promise<{ importId: string; status: string }>
): Promise<{ importId: string; status: string } | null> {
  const q = await peekQueue();
  if (q.length === 0) return null;
  const result = await uploader(q);   // throws on failure → queue stays
  await setQueue([]);
  return result;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/background/jobQueue.ts connect-extension/src/background/__tests__/jobQueue.test.ts
git commit -m "feat(connect-ext): persistent job queue for export uploads"
```

### Task 9: Sync orchestrator (the decideAndSync function)

**Files:**
- Create: `connect-extension/src/background/sync.ts`
- Create: `connect-extension/src/background/__tests__/sync.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/background/__tests__/sync.test.ts
import { vi, test, expect, beforeEach } from 'vitest';
import { shouldSync } from '../sync';
import { MIN_SYNC_GAP_MS } from '../shared/config';

beforeEach(() => { vi.restoreAllMocks(); });

test('shouldSync true when never synced', () => {
  expect(shouldSync({ lastSyncedAt: null, lastResult: null }, Date.now(), 'alarm')).toBe(true);
});

test('shouldSync false when synced less than MIN_SYNC_GAP_MS ago for an alarm trigger', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - 1000, lastResult: { ok: true } }, now, 'alarm')).toBe(false);
});

test('shouldSync true when last sync older than the gap', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - MIN_SYNC_GAP_MS - 1, lastResult: { ok: true } }, now, 'alarm')).toBe(true);
});

test('manual trigger always syncs regardless of gap', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - 1000, lastResult: { ok: true } }, now, 'manual')).toBe(true);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement (just the pure decision fn — wiring is Task 10)**

```ts
// connect-extension/src/background/sync.ts
import type { SyncStatus } from '../shared/types';
import { MIN_SYNC_GAP_MS } from '../shared/config';

export type SyncTrigger = 'alarm' | 'startup' | 'tab_focus' | 'manual';

export function shouldSync(status: SyncStatus, now: number, trigger: SyncTrigger): boolean {
  if (trigger === 'manual') return true;
  if (status.lastSyncedAt == null) return true;
  return now - status.lastSyncedAt >= MIN_SYNC_GAP_MS;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/background/sync.ts connect-extension/src/background/__tests__/sync.test.ts
git commit -m "feat(connect-ext): sync decision logic (shouldSync with min-gap + manual override)"
```

### Task 10: Service worker wiring (alarms + message router)

**Files:**
- Modify: `connect-extension/src/background/serviceWorker.ts`
- Create: `connect-extension/src/background/__tests__/serviceWorker.test.ts`

- [ ] **Step 1: Write failing test**

The service worker registers listeners; test the exported `handleMessage` + `runSync` functions directly (don't try to test `chrome.runtime.onInstalled` registration).

```ts
// connect-extension/src/background/__tests__/serviceWorker.test.ts
import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
    remove: vi.fn(async (k: string) => { delete store[k]; }),
  }},
  alarms: { create: vi.fn(), onAlarm: { addListener: vi.fn() } },
  runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() } },
});

import { MSG } from '../shared/messages';
import { handleMessage } from '../serviceWorker';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('STATUS_REQUEST returns unpaired when no config', async () => {
  const reply = await handleMessage({ type: MSG.STATUS_REQUEST });
  expect(reply.state).toBe('unpaired');
});

test('EXPORT_CAPTURED enqueues the envelope', async () => {
  const reply = await handleMessage({
    type: MSG.EXPORT_CAPTURED,
    envelope: { entity: 'orders', filename: 'o.csv', mime: 'text/csv', bytesBase64: 'x', capturedAt: 1 },
  });
  expect(reply.queued).toBe(true);
});

test('unknown message returns { ignored: true }', async () => {
  const reply = await handleMessage({ type: 'garbage' } as never);
  expect(reply.ignored).toBe(true);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/background/serviceWorker.ts
import { MSG, isMessage } from '../shared/messages';
import { SYNC_ALARM, DEFAULT_SYNC_INTERVAL_MIN, STORAGE_KEYS } from '../shared/config';
import { loadConfig, isPaired } from './auth';
import { enqueue, drainOnce, peekQueue } from './jobQueue';
import { uploadExport, pollImport } from './api';
import { shouldSync, type SyncTrigger } from './sync';
import type { SyncStatus } from '../shared/types';

async function getStatus(): Promise<SyncStatus> {
  const out = await chrome.storage.local.get([STORAGE_KEYS.syncStatus]);
  return (out[STORAGE_KEYS.syncStatus] as SyncStatus) ?? { lastSyncedAt: null, lastResult: null };
}
async function setStatus(s: SyncStatus): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.syncStatus]: s });
}

export async function runSync(trigger: SyncTrigger): Promise<{ ran: boolean; importId?: string; error?: string }> {
  const cfg = await loadConfig();
  if (!cfg) return { ran: false };
  const status = await getStatus();
  if (!shouldSync(status, Date.now(), trigger)) return { ran: false };
  if ((await peekQueue()).length === 0) return { ran: false };
  try {
    const result = await drainOnce((envs) => uploadExport(cfg, envs));
    await setStatus({ lastSyncedAt: Date.now(), lastResult: { ok: true, count: result ? 1 : 0 } });
    return { ran: true, importId: result?.importId };
  } catch (e) {
    await setStatus({ ...status, lastResult: { ok: false, errorCode: (e as Error).message } });
    return { ran: false, error: (e as Error).message };
  }
}

export async function handleMessage(msg: unknown): Promise<Record<string, unknown>> {
  if (!isMessage(msg)) return { ignored: true };
  switch (msg.type) {
    case MSG.STATUS_REQUEST: {
      const paired = await isPaired();
      const status = await getStatus();
      return { state: paired ? (status.lastResult?.ok === false ? 'error' : 'idle') : 'unpaired', status };
    }
    case MSG.EXPORT_CAPTURED: {
      const envelope = (msg as { envelope?: unknown }).envelope;
      if (envelope) { await enqueue([envelope as never]); return { queued: true }; }
      return { queued: false };
    }
    case MSG.SYNC_NOW:
      return runSync('manual');
    case MSG.POS_TAB_FOCUSED:
      return runSync('tab_focus');
    default:
      return { ignored: true };
  }
}

// --- Registration (not exercised by unit tests) ---
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: DEFAULT_SYNC_INTERVAL_MIN });
});
chrome.runtime.onStartup.addListener(() => { runSync('startup'); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SYNC_ALARM) runSync('alarm'); });
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg).then(sendResponse);
  return true;   // keep the channel open for the async reply
});
```

Note: `pollImport` is imported but used by the popup, not the worker; if the linter flags unused, remove the import from this file (the popup imports it directly from `api.ts`).

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/background/serviceWorker.ts connect-extension/src/background/__tests__/serviceWorker.test.ts
git commit -m "feat(connect-ext): service worker — alarms + message router + runSync"
```

---

## Phase 3 — Petpooja automator

### Task 11: Automator contract + registry

**Files:**
- Create: `connect-extension/src/content/automators/types.ts`
- Create: `connect-extension/src/content/automators/registry.ts`
- Create: `connect-extension/src/content/automators/__tests__/registry.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/content/automators/__tests__/registry.test.ts
import { test, expect } from 'vitest';
import { resolveAutomator } from '../registry';

test('resolves petpooja for a petpooja.com host', async () => {
  const factory = resolveAutomator('app.petpooja.com');
  expect(factory).not.toBeNull();
});

test('returns null for an unknown host', () => {
  expect(resolveAutomator('example.com')).toBeNull();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/content/automators/types.ts
import type { ExportEnvelope } from '../../shared/types';

export interface ExportRequest {
  entities: Array<'orders' | 'menu' | 'customers' | 'inventory'>;
  from: Date;
  to: Date;
}

export interface Automator {
  meta: { name: string; version: string };
  detect(): boolean;
  isAuthenticated(): boolean;
  triggerExport(req: ExportRequest): Promise<ExportEnvelope[]>;
  destroy(): void;
}

export type AutomatorFactory = () => Promise<Automator>;
```

```ts
// connect-extension/src/content/automators/registry.ts
import type { AutomatorFactory } from './types';

const REGISTRY: Record<string, AutomatorFactory> = {
  'petpooja.com': () => import('./petpooja').then((m) => m.createPetpoojaAutomator()),
  // Spec B adds: 'tmbill.com', 'dotpe.com', 'posist.com', 'ristro365.com'
};

export function resolveAutomator(hostname: string): AutomatorFactory | null {
  for (const [domain, factory] of Object.entries(REGISTRY)) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) return factory;
  }
  return null;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/automators/
git commit -m "feat(connect-ext): automator contract + host registry"
```

### Task 12: Shared DOM helpers

**Files:**
- Create: `connect-extension/src/content/automators/_shared/waitFor.ts`
- Create: `connect-extension/src/content/automators/_shared/__tests__/waitFor.test.ts`

- [ ] **Step 1: Write failing test (happy-dom)**

```ts
// connect-extension/src/content/automators/_shared/__tests__/waitFor.test.ts
import { test, expect } from 'vitest';
import { waitForElement, sleep, jitter } from '../waitFor';

test('waitForElement resolves when the element appears', async () => {
  setTimeout(() => {
    const el = document.createElement('button');
    el.setAttribute('data-test-id', 'export-btn');
    document.body.appendChild(el);
  }, 30);
  const found = await waitForElement('[data-test-id="export-btn"]', 1000);
  expect(found).not.toBeNull();
});

test('waitForElement returns null after timeout', async () => {
  const found = await waitForElement('[data-test-id="never"]', 100);
  expect(found).toBeNull();
});

test('jitter returns a number within range', () => {
  const v = jitter(100, 200);
  expect(v).toBeGreaterThanOrEqual(100);
  expect(v).toBeLessThanOrEqual(200);
});

test('sleep resolves', async () => {
  await expect(sleep(10)).resolves.toBeUndefined();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/content/automators/_shared/waitFor.ts
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Deterministic-enough jitter without Math.random dependency issues in tests:
// derive from current time but clamp to [min, max].
export function jitter(min: number, max: number): number {
  const span = max - min;
  const frac = (Date.now() % 1000) / 1000;
  return Math.round(min + frac * span);
}

export function waitForElement(selector: string, timeoutMs: number): Promise<Element | null> {
  return new Promise((resolve) => {
    const existing = document.querySelector(selector);
    if (existing) return resolve(existing);

    const deadline = Date.now() + timeoutMs;
    const obs = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) { obs.disconnect(); resolve(el); }
      else if (Date.now() > deadline) { obs.disconnect(); resolve(null); }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    // Fallback poll in case the mutation never fires before timeout
    const timer = setTimeout(() => { obs.disconnect(); resolve(document.querySelector(selector)); }, timeoutMs);
    // Ensure timer doesn't keep the event loop alive in tests
    if (typeof timer === 'object' && 'unref' in timer) (timer as { unref: () => void }).unref();
  });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/automators/_shared/
git commit -m "feat(connect-ext): shared DOM wait/jitter helpers"
```

### Task 13: Petpooja automator (framework + selectors-as-config)

**Files:**
- Create: `connect-extension/src/content/automators/petpooja/index.ts`
- Create: `connect-extension/src/content/automators/petpooja/selectors.ts`
- Create: `connect-extension/src/content/automators/petpooja/__tests__/petpooja.test.ts`

> **Implementation reality:** the real DOM selectors are discovered Day 1 of execution by logging into a Petpooja test account. This task ships the FRAMEWORK with the selector chain in `selectors.ts` (easy to update) and a `detect`/`isAuthenticated` that work against the test DOM. The capture-strategy code is structured but the live selectors are placeholders flagged with `// TODO(petpooja-dom): verify against live account`.

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/content/automators/petpooja/__tests__/petpooja.test.ts
import { test, expect, beforeEach } from 'vitest';
import { createPetpoojaAutomator } from '../index';

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });

test('detect() true when an export-capable marker is present', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div>';
  const a = createPetpoojaAutomator();
  expect(a.detect()).toBe(true);
});

test('detect() false on an unrelated page', () => {
  document.body.innerHTML = '<div>nothing here</div>';
  const a = createPetpoojaAutomator();
  expect(a.detect()).toBe(false);
});

test('isAuthenticated() false when a login form is present', () => {
  document.body.innerHTML = '<form><input type="password" /></form>';
  const a = createPetpoojaAutomator();
  expect(a.isAuthenticated()).toBe(false);
});

test('isAuthenticated() true when no login form and a user menu is present', () => {
  document.body.innerHTML = '<div data-test-id="user-menu"></div>';
  const a = createPetpoojaAutomator();
  expect(a.isAuthenticated()).toBe(true);
});

test('meta has name petpooja', () => {
  expect(createPetpoojaAutomator().meta.name).toBe('petpooja');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement selectors + automator**

```ts
// connect-extension/src/content/automators/petpooja/selectors.ts
// TODO(petpooja-dom): verify every selector against a live Petpooja account on Day 1.
// Each lookup is a fallback chain ordered most-stable → most-fragile.
export const SELECTORS = {
  exportArea: ['[data-test-id="reports-export-area"]', '#reports-export', '.export-panel'],
  exportButton: ['[data-test-id="export-orders-btn"]', 'button[aria-label="Export orders"]', 'button.export'],
  dateFrom: ['[data-test-id="date-from"]', 'input[name="from"]'],
  dateTo: ['[data-test-id="date-to"]', 'input[name="to"]'],
  loginForm: ['form input[type="password"]'],
  userMenu: ['[data-test-id="user-menu"]', '.user-avatar', '#account-menu'],
  downloadLink: ['a[download]', '[data-test-id="download-export"]'],
};

export function firstMatch(chain: string[]): Element | null {
  for (const sel of chain) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}
```

```ts
// connect-extension/src/content/automators/petpooja/index.ts
import type { Automator, ExportRequest } from '../types';
import type { ExportEnvelope } from '../../../shared/types';
import { SELECTORS, firstMatch } from './selectors';

export function createPetpoojaAutomator(): Automator {
  return {
    meta: { name: 'petpooja', version: '1.0.0' },

    detect(): boolean {
      return firstMatch(SELECTORS.exportArea) !== null;
    },

    isAuthenticated(): boolean {
      const loginForm = firstMatch(SELECTORS.loginForm);
      if (loginForm) return false;
      return firstMatch(SELECTORS.userMenu) !== null;
    },

    async triggerExport(_req: ExportRequest): Promise<ExportEnvelope[]> {
      // TODO(petpooja-dom): the live export flow is implemented against the real
      // DOM on Day 1. The structure is: locate export button → click → wait for
      // download link → fetch the blob (credentials: 'include') → base64-encode.
      // Until then this throws a typed "needs live DOM" signal so the worker
      // falls back to the CSV-upload path and reports telemetry.
      throw new Error('fallback_to_csv');
    },

    destroy(): void {
      // no observers retained in this version
    },
  };
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/automators/petpooja/
git commit -m "feat(connect-ext): Petpooja automator framework (detect/auth + selector config)"
```

### Task 14: Capture helper (base64 a fetched export)

**Files:**
- Create: `connect-extension/src/content/automators/_shared/capture.ts`
- Create: `connect-extension/src/content/automators/_shared/__tests__/capture.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/content/automators/_shared/__tests__/capture.test.ts
import { vi, test, expect } from 'vitest';
import { captureViaFetch, isAllowedPetpoojaUrl } from '../capture';

test('isAllowedPetpoojaUrl accepts petpooja domains only', () => {
  expect(isAllowedPetpoojaUrl('https://app.petpooja.com/export/123.csv')).toBe(true);
  expect(isAllowedPetpoojaUrl('https://evil.com/x.csv')).toBe(false);
  expect(isAllowedPetpoojaUrl('https://petpooja.com.evil.com/x')).toBe(false);
});

test('captureViaFetch rejects a cross-origin URL', async () => {
  await expect(captureViaFetch('https://evil.com/x.csv', 'orders')).rejects.toThrow(/cross_origin/);
});

test('captureViaFetch returns a base64 envelope for an allowed URL', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    headers: { get: (h: string) => (h === 'content-type' ? 'text/csv' : null) },
    arrayBuffer: async () => new TextEncoder().encode('a,b\n1,2').buffer,
  }));
  const env = await captureViaFetch('https://app.petpooja.com/export/o.csv', 'orders');
  expect(env.entity).toBe('orders');
  expect(env.mime).toBe('text/csv');
  expect(atob(env.bytesBase64)).toBe('a,b\n1,2');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/content/automators/_shared/capture.ts
import type { ExportEnvelope } from '../../../shared/types';

const PETPOOJA_URL_RE = /^https:\/\/([a-z0-9-]+\.)*petpooja\.com\//i;

export function isAllowedPetpoojaUrl(url: string): boolean {
  return PETPOOJA_URL_RE.test(url);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function captureViaFetch(url: string, entity: ExportEnvelope['entity']): Promise<ExportEnvelope> {
  if (!isAllowedPetpoojaUrl(url)) throw new Error('cross_origin_url_rejected');
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`capture_fetch_failed_${res.status}`);
  const buf = await res.arrayBuffer();
  return {
    entity,
    filename: url.split('/').pop() || `${entity}.csv`,
    mime: res.headers.get('content-type') || 'text/csv',
    bytesBase64: arrayBufferToBase64(buf),
    capturedAt: Date.now(),
  };
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/automators/_shared/capture.ts connect-extension/src/content/automators/_shared/__tests__/capture.test.ts
git commit -m "feat(connect-ext): capture helper — same-origin fetch + base64 envelope"
```

---

## Phase 4 — Chip + content entry

### Task 15: Shadow-DOM chip

**Files:**
- Create: `connect-extension/src/content/chip/chip.ts`
- Create: `connect-extension/src/content/chip/__tests__/chip.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/content/chip/__tests__/chip.test.ts
import { test, expect, beforeEach } from 'vitest';
import { mountChip, unmountChip } from '../chip';

beforeEach(() => { document.body.innerHTML = ''; unmountChip(); });

test('mountChip attaches a shadow host as a body sibling, not inside POS DOM', () => {
  const posRoot = document.createElement('div');
  posRoot.id = 'pos-app';
  document.body.appendChild(posRoot);

  mountChip({ onClick: () => {} });

  const host = document.getElementById('restrobomb-connect-chip-host');
  expect(host).not.toBeNull();
  expect(host?.shadowRoot).not.toBeNull();
  // The chip host is NOT a descendant of the POS app root
  expect(posRoot.contains(host)).toBe(false);
});

test('chip badge count renders inside the shadow root', () => {
  mountChip({ onClick: () => {}, badge: 3 });
  const host = document.getElementById('restrobomb-connect-chip-host')!;
  expect(host.shadowRoot!.textContent).toContain('3');
});

test('unmountChip removes the host', () => {
  mountChip({ onClick: () => {} });
  unmountChip();
  expect(document.getElementById('restrobomb-connect-chip-host')).toBeNull();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/content/chip/chip.ts
const HOST_ID = 'restrobomb-connect-chip-host';

export function mountChip({ onClick, badge = 0 }: { onClick: () => void; badge?: number }): void {
  unmountChip();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;';
  document.body.appendChild(host);   // sibling of POS content, not inside it

  const shadow = host.attachShadow({ mode: 'open' });
  const btn = document.createElement('button');
  btn.textContent = badge > 0 ? `RB ${badge}` : 'RB';
  btn.style.cssText =
    'width:48px;height:48px;border-radius:9999px;border:none;background:#059669;color:#fff;font-weight:600;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.2);';
  btn.addEventListener('click', onClick);
  shadow.appendChild(btn);
}

export function unmountChip(): void {
  document.getElementById(HOST_ID)?.remove();
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/chip/
git commit -m "feat(connect-ext): shadow-DOM chip (branded surface, never injected into POS DOM)"
```

### Task 16: Content-script entry

**Files:**
- Modify: `connect-extension/src/content/petpoojaEntry.ts`
- Create: `connect-extension/src/content/__tests__/petpoojaEntry.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/content/__tests__/petpoojaEntry.test.ts
import { vi, test, expect, beforeEach } from 'vitest';

const sent: unknown[] = [];
vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn((m: unknown) => { sent.push(m); return Promise.resolve({}); }) },
});

import { initContent } from '../petpoojaEntry';
import { MSG } from '../../shared/messages';

beforeEach(() => { sent.length = 0; document.body.innerHTML = ''; });

test('initContent mounts the chip on a petpooja-like page', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div><div data-test-id="user-menu"></div>';
  initContent('app.petpooja.com');
  expect(document.getElementById('restrobomb-connect-chip-host')).not.toBeNull();
});

test('initContent does nothing on an unknown host', () => {
  initContent('example.com');
  expect(document.getElementById('restrobomb-connect-chip-host')).toBeNull();
});

test('focus event sends POS_TAB_FOCUSED to the worker', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div>';
  initContent('app.petpooja.com');
  window.dispatchEvent(new Event('focus'));
  expect(sent.some((m) => (m as { type?: string }).type === MSG.POS_TAB_FOCUSED)).toBe(true);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/content/petpoojaEntry.ts
import { resolveAutomator } from './automators/registry';
import { mountChip } from './chip/chip';
import { MSG } from '../shared/messages';

export function initContent(hostname: string): void {
  const factory = resolveAutomator(hostname);
  if (!factory) return;

  mountChip({
    onClick: () => { chrome.runtime.sendMessage({ type: MSG.SYNC_NOW }); },
  });

  window.addEventListener('focus', () => {
    chrome.runtime.sendMessage({ type: MSG.POS_TAB_FOCUSED });
  });
}

// Auto-init on load (not exercised by the unit test, which calls initContent directly)
if (typeof window !== 'undefined' && window.location?.hostname) {
  initContent(window.location.hostname);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/content/petpoojaEntry.ts connect-extension/src/content/__tests__/petpoojaEntry.test.ts
git commit -m "feat(connect-ext): content-script entry — mount chip + tab-focus sync trigger"
```

---

## Phase 5 — Popup

### Task 17: agentId generation + popup state hook

**Files:**
- Create: `connect-extension/src/popup/useAgentId.ts`
- Create: `connect-extension/src/popup/__tests__/useAgentId.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// connect-extension/src/popup/__tests__/useAgentId.test.ts
import { vi, test, expect, beforeEach } from 'vitest';

const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: { local: {
    get: vi.fn(async (k: string[]) => { const o: Record<string, unknown> = {}; for (const key of k) if (key in store) o[key] = store[key]; return o; }),
    set: vi.fn(async (o: Record<string, unknown>) => { Object.assign(store, o); }),
  }},
});
vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-1111-1111-111111111111' });

import { getOrCreateAgentId } from '../useAgentId';

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

test('generates and persists an agentId on first call', async () => {
  const id = await getOrCreateAgentId();
  expect(id).toBe('11111111-1111-1111-1111-111111111111');
});

test('returns the same agentId on subsequent calls', async () => {
  const a = await getOrCreateAgentId();
  const b = await getOrCreateAgentId();
  expect(a).toBe(b);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```ts
// connect-extension/src/popup/useAgentId.ts
const AGENT_ID_KEY = 'connect.agentId';

export async function getOrCreateAgentId(): Promise<string> {
  const out = await chrome.storage.local.get([AGENT_ID_KEY]);
  const existing = out[AGENT_ID_KEY] as string | undefined;
  if (existing) return existing;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [AGENT_ID_KEY]: id });
  return id;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add connect-extension/src/popup/useAgentId.ts connect-extension/src/popup/__tests__/useAgentId.test.ts
git commit -m "feat(connect-ext): stable agentId generation + persistence"
```

### Task 18: Pair screen + consent gate (React)

**Files:**
- Create: `connect-extension/src/popup/PairScreen.tsx`
- Create: `connect-extension/src/popup/ConsentScreen.tsx`
- Create: `connect-extension/src/popup/__tests__/ConsentScreen.test.tsx`
- Create: `connect-extension/src/popup/__tests__/PairScreen.test.tsx`

- [ ] **Step 1: Write failing tests**

```tsx
// connect-extension/src/popup/__tests__/ConsentScreen.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import ConsentScreen from '../ConsentScreen';

test('Continue disabled until both policy links clicked', async () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: /continue/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('link', { name: /privacy policy/i }));
  await userEvent.click(screen.getByRole('link', { name: /terms of service/i }));
  expect(screen.getByRole('button', { name: /continue/i })).toBeEnabled();
});

test('uses generic POS phrasing, never a brand name', () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByText(/your existing POS/i)).toBeInTheDocument();
  expect(screen.queryByText(/Petpooja|TmBill|DotPe|Posist|Ristro365/i)).toBeNull();
});
```

```tsx
// connect-extension/src/popup/__tests__/PairScreen.test.tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../background/api', () => ({ claimPairing: vi.fn() }));
vi.mock('../useAgentId', () => ({ getOrCreateAgentId: vi.fn().mockResolvedValue('agent-1') }));
import { claimPairing } from '../../background/api';
import PairScreen from '../PairScreen';

beforeEach(() => { (claimPairing as ReturnType<typeof vi.fn>).mockReset(); });

test('submitting a code calls claimPairing and onPaired on success', async () => {
  (claimPairing as ReturnType<typeof vi.fn>).mockResolvedValue({ token: 'tok', serverUrl: 'https://api.x' });
  const onPaired = vi.fn();
  render(<PairScreen defaultServerUrl="https://api.x" onPaired={onPaired} />);
  await userEvent.type(screen.getByLabelText(/pairing code/i), 'ABC-DEF');
  await userEvent.click(screen.getByRole('button', { name: /pair/i }));
  await waitFor(() => expect(onPaired).toHaveBeenCalledWith({ token: 'tok', serverUrl: 'https://api.x', agentId: 'agent-1' }));
});

test('shows an error when the code is invalid', async () => {
  (claimPairing as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('AGENT_PAIRING_INVALID'));
  render(<PairScreen defaultServerUrl="https://api.x" onPaired={() => {}} />);
  await userEvent.type(screen.getByLabelText(/pairing code/i), 'WRONG');
  await userEvent.click(screen.getByRole('button', { name: /pair/i }));
  await waitFor(() => expect(screen.getByText(/code .*(invalid|not).*?/i)).toBeInTheDocument());
});
```

You'll need `@testing-library/react` + `user-event` + `jsdom`/happy-dom in the extension's devDeps. Add them:
```bash
cd connect-extension && npm install --save-dev @testing-library/react@^16.0.1 @testing-library/user-event@^14.5.2 @testing-library/jest-dom@^6.5.0
```
And create `connect-extension/src/test-setup.ts` with `import '@testing-library/jest-dom/vitest';` then add `setupFiles: ['./src/test-setup.ts']` to the `test` block in `vite.config.ts`. Commit that infra in this task too.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement ConsentScreen**

```tsx
// connect-extension/src/popup/ConsentScreen.tsx
import { useState } from 'react';

export default function ConsentScreen({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  const [privacyViewed, setPrivacyViewed] = useState(false);
  const [termsViewed, setTermsViewed] = useState(false);

  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Restrobomb Connect</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>
        We help your restaurant by reading data from your existing POS — only when you're signed in, only when you ask us to.
      </p>
      <ul style={{ fontSize: 13, color: '#334155', marginTop: 8, paddingLeft: 18 }}>
        <li>Read order data from the POS you're signed into</li>
        <li>Trigger the POS's own Export, the same as if you clicked it</li>
        <li>Send the data to Restrobomb securely</li>
      </ul>
      <p style={{ fontSize: 12, color: '#64748b', marginTop: 12 }}>
        We never store your POS login, never change your POS data, never sell your data.
      </p>
      <p style={{ fontSize: 12, marginTop: 12 }}>
        <a href="https://restrobomb.com/legal/privacy" target="_blank" rel="noreferrer" onClick={() => setPrivacyViewed(true)}>Privacy Policy</a>
        {' · '}
        <a href="https://restrobomb.com/legal/terms" target="_blank" rel="noreferrer" onClick={() => setTermsViewed(true)}>Terms of Service</a>
      </p>
      <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
        <button onClick={onCancel}>Cancel</button>
        <button onClick={onContinue} disabled={!privacyViewed || !termsViewed}>Continue</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Implement PairScreen**

```tsx
// connect-extension/src/popup/PairScreen.tsx
import { useState } from 'react';
import { claimPairing } from '../background/api';
import { getOrCreateAgentId } from './useAgentId';
import type { AgentConfig } from '../shared/types';

export default function PairScreen({
  defaultServerUrl,
  onPaired,
}: {
  defaultServerUrl: string;
  onPaired: (cfg: Omit<AgentConfig, 'pairedAt'>) => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePair() {
    setBusy(true);
    setError(null);
    try {
      const agentId = await getOrCreateAgentId();
      const res = await claimPairing(defaultServerUrl, { code: code.trim(), agentId, version: '1.0.0' });
      onPaired({ token: res.token, serverUrl: res.serverUrl, agentId });
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg.includes('INVALID') ? 'That code is invalid or expired. Get a fresh code from your dashboard.' : 'Could not pair. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Pair this device</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>
        Open Restrobomb on your computer, go to Connect, and enter the 6-character code shown there.
      </p>
      <label style={{ display: 'block', fontSize: 12, marginTop: 12 }}>
        Pairing code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXX-YYY"
          style={{ display: 'block', width: '100%', marginTop: 4, padding: 8, fontSize: 16, letterSpacing: 2 }}
        />
      </label>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: 12, marginTop: 8 }}>{error}</p>}
      <button onClick={handlePair} disabled={busy || code.trim().length < 6} style={{ marginTop: 12 }}>
        Pair
      </button>
    </div>
  );
}
```

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add connect-extension/src/popup/ConsentScreen.tsx connect-extension/src/popup/PairScreen.tsx connect-extension/src/popup/__tests__/ connect-extension/src/test-setup.ts connect-extension/vite.config.ts connect-extension/package.json connect-extension/package-lock.json
git commit -m "feat(connect-ext): popup ConsentScreen + PairScreen + RTL test infra"
```

### Task 19: Home/status screen + popup router

**Files:**
- Create: `connect-extension/src/popup/HomeScreen.tsx`
- Modify: `connect-extension/src/popup/main.tsx`
- Create: `connect-extension/src/popup/__tests__/HomeScreen.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// connect-extension/src/popup/__tests__/HomeScreen.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import HomeScreen from '../HomeScreen';

test('shows connected state + last synced', () => {
  render(<HomeScreen status={{ lastSyncedAt: Date.now() - 3600_000, lastResult: { ok: true, count: 47 } }} onSyncNow={() => {}} onDisconnect={() => {}} />);
  expect(screen.getByText(/connected/i)).toBeInTheDocument();
  expect(screen.getByText(/last synced/i)).toBeInTheDocument();
});

test('Sync now button fires onSyncNow', async () => {
  const onSyncNow = vi.fn();
  render(<HomeScreen status={{ lastSyncedAt: null, lastResult: null }} onSyncNow={onSyncNow} onDisconnect={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /sync now/i }));
  expect(onSyncNow).toHaveBeenCalled();
});

test('Disconnect button fires onDisconnect', async () => {
  const onDisconnect = vi.fn();
  render(<HomeScreen status={{ lastSyncedAt: null, lastResult: null }} onSyncNow={() => {}} onDisconnect={onDisconnect} />);
  await userEvent.click(screen.getByRole('button', { name: /disconnect/i }));
  expect(onDisconnect).toHaveBeenCalled();
});

test('shows last error when present', () => {
  render(<HomeScreen status={{ lastSyncedAt: Date.now(), lastResult: { ok: false, errorCode: 'fallback_to_csv' } }} onSyncNow={() => {}} onDisconnect={() => {}} />);
  expect(screen.getByText(/couldn.t sync automatically/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement HomeScreen**

```tsx
// connect-extension/src/popup/HomeScreen.tsx
import type { SyncStatus } from '../shared/types';

function relative(ts: number | null): string {
  if (!ts) return 'never';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

export default function HomeScreen({
  status, onSyncNow, onDisconnect,
}: {
  status: SyncStatus;
  onSyncNow: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Connected</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>Last synced: {relative(status.lastSyncedAt)}</p>
      {status.lastResult?.ok === false && (
        <p role="alert" style={{ color: '#b45309', fontSize: 12, marginTop: 8 }}>
          We couldn't sync automatically last time. Open Restrobomb to upload your file instead.
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button onClick={onSyncNow}>Sync now</button>
        <button onClick={onDisconnect}>Disconnect</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Implement the popup router (main.tsx)**

```tsx
// connect-extension/src/popup/main.tsx
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ConsentScreen from './ConsentScreen';
import PairScreen from './PairScreen';
import HomeScreen from './HomeScreen';
import { loadConfig, saveConfig, clearConfig } from '../background/auth';
import { MSG } from '../shared/messages';
import type { AgentConfig, SyncStatus } from '../shared/types';

const DEFAULT_SERVER_URL = 'https://api.restrobomb.com';

function App() {
  const [phase, setPhase] = useState<'loading' | 'consent' | 'pair' | 'home'>('loading');
  const [status, setStatus] = useState<SyncStatus>({ lastSyncedAt: null, lastResult: null });

  useEffect(() => {
    loadConfig().then((cfg) => setPhase(cfg ? 'home' : 'consent'));
    chrome.runtime.sendMessage({ type: MSG.STATUS_REQUEST }).then((r) => { if (r?.status) setStatus(r.status); }).catch(() => {});
  }, []);

  async function handlePaired(partial: Omit<AgentConfig, 'pairedAt'>) {
    await saveConfig({ ...partial, pairedAt: Date.now() });
    setPhase('home');
  }
  async function handleDisconnect() {
    await clearConfig();
    setPhase('consent');
  }

  if (phase === 'loading') return <div style={{ padding: 16 }}>…</div>;
  if (phase === 'consent') return <ConsentScreen onContinue={() => setPhase('pair')} onCancel={() => window.close()} />;
  if (phase === 'pair') return <PairScreen defaultServerUrl={DEFAULT_SERVER_URL} onPaired={handlePaired} />;
  return <HomeScreen status={status} onSyncNow={() => chrome.runtime.sendMessage({ type: MSG.SYNC_NOW })} onDisconnect={handleDisconnect} />;
}

createRoot(document.getElementById('root')!).render(<App />);
```

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add connect-extension/src/popup/HomeScreen.tsx connect-extension/src/popup/main.tsx connect-extension/src/popup/__tests__/HomeScreen.test.tsx
git commit -m "feat(connect-ext): popup HomeScreen + consent→pair→home router"
```

---

## Phase 6 — Final verification

### Task 20: Full extension test suite + build

- [ ] **Step 1: Run all extension tests**

```bash
cd connect-extension && npx vitest run
```

Expected: all test files pass (auth, api, jobQueue, sync, serviceWorker, registry, waitFor, capture, petpooja, chip, petpoojaEntry, useAgentId, ConsentScreen, PairScreen, HomeScreen).

- [ ] **Step 2: Build the extension**

```bash
cd connect-extension && npm run build
```

Expected: `dist/manifest.json` present, no errors. Verify the manifest has only the 3 permissions + 2 host permissions (no `<all_urls>`, no `tabs`, no `webRequest`).

- [ ] **Step 3: Run the POS-name lint**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/connect
node server/scripts/lint-no-pos-names.js
```

Expected: OK. (`connect-extension/src/popup` is in the lint's SCAN_ROOTS — confirm no brand names leaked into popup UI strings. The automator + selectors files are under `content/`, not `popup/`, so they're allowed to name Petpooja.)

- [ ] **Step 4: Run the server-side tests for Phase 0**

```bash
cd server && npx vitest run src/middleware/__tests__/connectAgent.middleware.test.js src/controllers/__tests__/connect.agentImport.test.js src/controllers/__tests__/connect.agentStatus.test.js
```

Expected: all pass.

- [ ] **Step 5: Commit any final cleanup**

If nothing changed, no commit. Otherwise commit fixes with a clear message.

---

## Self-Review

**Spec coverage:**
- §8.2/§10.2 manifest — Task 4 (MV3, minimal permissions) ✓
- §8.4/§10.3 three contexts — worker (Tasks 6-10), content (Tasks 15-16), popup (Tasks 17-19) ✓
- §8.5/§10.5 pairing reuse — Task 7 `claimPairing` + Task 18 PairScreen ✓
- §8.6/§10.6 one extension, modular content scripts — Task 11 registry ✓
- §10.4 shadow-DOM chip — Task 15 ✓
- §11 Petpooja automator (contract, owner-as-agent, capture strategies, selector fallback) — Tasks 11-14 ✓
- §11.2 owner-as-agent (same-origin fetch only) — Task 14 `isAllowedPetpoojaUrl` ✓
- §12 background sync (alarms + tab-focus + min-gap) — Tasks 9-10 ✓
- §9.4 install consent screen (plain language, policy links, generic POS) — Task 18 ConsentScreen ✓
- D10 no brand names in popup — Task 18 test asserts it + Task 20 lint ✓
- Agent-auth upload (the missing server piece) — Tasks 1-3 ✓

**Placeholder scan:** The Petpooja `triggerExport` deliberately throws `fallback_to_csv` with a `// TODO(petpooja-dom)` marker — this is NOT a plan placeholder, it's an explicit design decision documented in the spec (§11.10): the live DOM flow is discovered against a real account on execution Day 1, and until then the extension degrades to the CSV path. Every other step has complete code.

**Type consistency:** `AgentConfig` / `ExportEnvelope` / `SyncStatus` / `SyncTrigger` consistent across worker, api, jobQueue, sync, popup. `claimPairing(serverUrl, {code, agentId, version})` signature matches between api.ts and PairScreen.tsx. `MSG.*` constants consistent between messages.ts, serviceWorker.ts, petpoojaEntry.ts, main.tsx.

**Open follow-ups after Plan 3:**
- Live Petpooja DOM selectors + `triggerExport` body (Day 1 of execution, against a test account)
- QR-scan pairing (popup currently takes typed code only; QR is a nice-to-have)
- Hindi toggle on ConsentScreen (localization sweep)
- Real PNG icons (placeholders shipped)
- Background `pollImport` loop to surface "import completed" in the popup badge
- Chrome Web Store listing + screenshots + privacy disclosure
- TmBill/DotPe/Posist/Ristro365 automators (Spec B — new files in `automators/`, new manifest host entries)

— End of Plan 3 of 3 —
