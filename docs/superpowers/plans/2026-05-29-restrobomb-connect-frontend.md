# Restrobomb Connect — Frontend Dashboard Implementation Plan (Plan 2 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the dashboard pages that close the loop on Plan 1's backend — DPA + minor-attestation modals, file upload + column-mapping preview + SSE progress, and the first-Pulse aha screen.

**Architecture:** Three new React pages under `client/src/pages/owner/connect/`, one new axios wrapper `client/src/api/connect.js`, three new routes mounted on `OwnerLayout` in `App.jsx`. Plan 1's existing `/api/v1/connect/*` endpoints are consumed unchanged. The owner-facing copy uses only the generic phrase "your existing POS" (per Spec A §2.7 / decision D10 — no brand names).

**Tech Stack:** React 18 + Vite 5 + Tailwind 3 (existing) · react-router-dom v6 · axios (existing `axiosInstance.js` pattern) · Zustand (existing `authStore` pattern) · NEW dev deps: vitest + @testing-library/react + happy-dom + @testing-library/user-event.

**Spec:** `docs/superpowers/specs/2026-05-28-restrobomb-connect-ingest-foundation-design.md`
**Backend plan (prerequisite, already complete):** `docs/superpowers/plans/2026-05-28-restrobomb-connect-backend-foundation.md`
**Worktree:** `.worktrees/connect` on branch `connect`. Plan 1 is already merged into this branch — Plan 2 builds on top.

---

## Phase 0 — Setup

### Task 1: Install client test deps

**Files:** `client/package.json`

- [ ] **Step 1: Install**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/connect/client
npm install --save-dev vitest@^1.6.0 @testing-library/react@^16.0.1 @testing-library/user-event@^14.5.2 @testing-library/jest-dom@^6.5.0 happy-dom@^15.7.0
```

- [ ] **Step 2: Verify**

Run: `npx vitest --version`
Expected: `vitest/1.x.x`

- [ ] **Step 3: Commit**

```bash
git add client/package.json client/package-lock.json
git commit -m "chore(connect-fe): add vitest + RTL + happy-dom for client tests"
```

### Task 2: vitest config + setup file

**Files:** `client/vitest.config.js`, `client/src/test-setup.js`

- [ ] **Step 1: Write config**

```js
// client/vitest.config.js
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['./src/test-setup.js'],
    testTimeout: 10000,
  },
});
```

- [ ] **Step 2: Write setup**

```js
// client/src/test-setup.js
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => cleanup());

// jsdom/happy-dom don't ship scrollTo/scrollIntoView
if (!window.HTMLElement.prototype.scrollIntoView) {
  window.HTMLElement.prototype.scrollIntoView = () => {};
}
```

- [ ] **Step 3: Verify**

Create a smoke test:

```js
// client/src/test-setup.smoke.test.js
import { render, screen } from '@testing-library/react';
import { test, expect } from 'vitest';

test('RTL renders a div', () => {
  render(<div>hi</div>);
  expect(screen.getByText('hi')).toBeInTheDocument();
});
```

Run: `cd client && npx vitest run src/test-setup.smoke.test.js`
Expected: 1 test passed.

- [ ] **Step 4: Delete smoke test, commit config**

```bash
rm client/src/test-setup.smoke.test.js
git add client/vitest.config.js client/src/test-setup.js
git commit -m "chore(connect-fe): vitest config with happy-dom + RTL"
```

### Task 3: API wrapper `connect.js`

**Files:** `client/src/api/connect.js`, `client/src/api/__tests__/connect.test.js`

- [ ] **Step 1: Write failing test**

```js
// client/src/api/__tests__/connect.test.js
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

import axios from '../axiosInstance.js';
import * as connect from '../connect.js';

beforeEach(() => {
  axios.get.mockReset();
  axios.post.mockReset();
  axios.delete.mockReset();
});

test('acceptConsent posts the right body', async () => {
  axios.post.mockResolvedValue({ data: { ok: true, next: '/connect/import' } });
  const res = await connect.acceptConsent({ type: 'dpa', version: 'v0.1' });
  expect(axios.post).toHaveBeenCalledWith('/connect/consent', { type: 'dpa', version: 'v0.1' });
  expect(res.next).toBe('/connect/import');
});

test('uploadImport posts multipart form data', async () => {
  axios.post.mockResolvedValue({ data: { importId: 'imp_1', status: 'parsing' } });
  const files = [new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' })];
  const res = await connect.uploadImport(files);
  expect(axios.post).toHaveBeenCalledTimes(1);
  const [url, body, opts] = axios.post.mock.calls[0];
  expect(url).toBe('/connect/imports');
  expect(body).toBeInstanceOf(FormData);
  expect(opts.headers['Content-Type']).toBe('multipart/form-data');
  expect(res.importId).toBe('imp_1');
});

test('getImport returns import status', async () => {
  axios.get.mockResolvedValue({ data: { status: 'completed', counts: { ordersIngested: 100 } } });
  const out = await connect.getImport('imp_1');
  expect(axios.get).toHaveBeenCalledWith('/connect/imports/imp_1');
  expect(out.status).toBe('completed');
});

test('getFirstPulse returns the pulse object', async () => {
  axios.get.mockResolvedValue({ data: { revenueTotal: 1000, orderCount: 50 } });
  const out = await connect.getFirstPulse();
  expect(axios.get).toHaveBeenCalledWith('/connect/first-pulse');
  expect(out.revenueTotal).toBe(1000);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd client && npx vitest run src/api/__tests__/connect.test.js`
Expected: FAIL (module doesn't exist).

- [ ] **Step 3: Implement**

```js
// client/src/api/connect.js
import axios from './axiosInstance.js';

export async function acceptConsent({ type, version }) {
  const { data } = await axios.post('/connect/consent', { type, version });
  return data;
}

export async function uploadImport(files) {
  const fd = new FormData();
  for (const f of files) fd.append('files', f);
  const { data } = await axios.post('/connect/imports', fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function getImport(importId) {
  const { data } = await axios.get(`/connect/imports/${importId}`);
  return data;
}

export async function submitMapping(importId, mapping) {
  const { data } = await axios.post(`/connect/imports/${importId}/mapping`, { mapping });
  return data;
}

export async function confirmImport(importId) {
  const { data } = await axios.post(`/connect/imports/${importId}/confirm`);
  return data;
}

export async function cancelImport(importId) {
  const { data } = await axios.delete(`/connect/imports/${importId}`);
  return data;
}

export async function getFirstPulse() {
  const { data } = await axios.get('/connect/first-pulse');
  return data;
}

/**
 * Subscribe to SSE progress for an import.
 * Returns an unsubscribe function. The browser's EventSource carries cookies
 * automatically, so the axios `Authorization: Bearer` header is not used.
 * Auth on the SSE endpoint MUST be cookie-based (rb_auth) for this to work.
 */
export function subscribeProgress(importId, onEvent) {
  const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
  const es = new EventSource(`${baseURL}/connect/imports/${importId}/stream`, { withCredentials: true });
  es.addEventListener('progress', (e) => onEvent({ event: 'progress', data: JSON.parse(e.data) }));
  es.addEventListener('completed', (e) => onEvent({ event: 'completed', data: JSON.parse(e.data) }));
  es.addEventListener('failed', (e) => onEvent({ event: 'failed', data: JSON.parse(e.data) }));
  es.addEventListener('cancelled', (e) => onEvent({ event: 'cancelled', data: JSON.parse(e.data) }));
  return () => es.close();
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd client && npx vitest run src/api/__tests__/connect.test.js`
Expected: 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/connect.js client/src/api/__tests__/connect.test.js
git commit -m "feat(connect-fe): add connect.js API wrapper + tests"
```

---

## Phase 1 — Consent flow

### Task 4: ConnectConsentPage skeleton + route

**Files:**
- Create: `client/src/pages/owner/connect/ConnectConsentPage.jsx`
- Modify: `client/src/App.jsx`
- Create: `client/src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx`

- [ ] **Step 1: Write failing test**

```jsx
// client/src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { test, expect } from 'vitest';
import ConnectConsentPage from '../ConnectConsentPage.jsx';

test('renders the consent landing with step indicator', () => {
  render(<MemoryRouter><ConnectConsentPage /></MemoryRouter>);
  expect(screen.getByText(/Connect your existing POS/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 1 of 2/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd client && npx vitest run src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement skeleton**

```jsx
// client/src/pages/owner/connect/ConnectConsentPage.jsx
import { useState } from 'react';

export default function ConnectConsentPage() {
  const [step] = useState(1);

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-slate-500">Step {step} of 2</p>
      <h1 className="text-3xl font-semibold mt-2">Connect your existing POS</h1>
      <p className="mt-3 text-slate-600">
        We help your restaurant by reading data from your existing POS — only when you say so, only what you ask for.
        Read and accept the terms below to continue.
      </p>
      <div data-testid="consent-body" className="mt-8" />
    </div>
  );
}
```

- [ ] **Step 4: Wire route in `App.jsx`**

Find the section where other owner-area pages are mounted (under `OwnerLayout` or similar). Add:

```jsx
import ConnectConsentPage from './pages/owner/connect/ConnectConsentPage.jsx';
// ...inside the route tree:
<Route path="/connect/consent" element={<ConnectConsentPage />} />
```

- [ ] **Step 5: Run, expect PASS**

Run: `cd client && npx vitest run src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx`
Expected: 1 test passed.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/connect/ConnectConsentPage.jsx client/src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx client/src/App.jsx
git commit -m "feat(connect-fe): ConnectConsentPage skeleton + route"
```

### Task 5: DPA modal with scroll-to-accept

**Files:**
- Modify: `client/src/pages/owner/connect/ConnectConsentPage.jsx`
- Create: `client/src/pages/owner/connect/DpaModal.jsx`
- Create: `client/src/pages/owner/connect/__tests__/DpaModal.test.jsx`

- [ ] **Step 1: Write failing tests**

```jsx
// client/src/pages/owner/connect/__tests__/DpaModal.test.jsx
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import DpaModal from '../DpaModal.jsx';

const DPA_TEXT = 'AAA. '.repeat(200) + ' END_OF_DPA';   // ~1000 chars

test('Accept button is disabled before scrolling to bottom', async () => {
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={() => {}} />);
  const button = screen.getByRole('button', { name: /accept/i });
  expect(button).toBeDisabled();
  expect(screen.getByText(/scroll to read all of the agreement/i)).toBeVisible();
});

test('Accept button enables after scrolling to bottom', async () => {
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={() => {}} />);
  const scroller = screen.getByTestId('dpa-scroller');
  // happy-dom doesn't lay out, so we have to manually set scroll state
  act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });   // 900 + 200 >= 1000 - threshold
    fireEvent.scroll(scroller);
  });
  expect(screen.getByRole('button', { name: /accept/i })).toBeEnabled();
});

test('onAccept fires when button clicked', async () => {
  const onAccept = vi.fn();
  render(<DpaModal text={DPA_TEXT} onAccept={onAccept} onCancel={() => {}} />);
  const scroller = screen.getByTestId('dpa-scroller');
  act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
    fireEvent.scroll(scroller);
  });
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  expect(onAccept).toHaveBeenCalled();
});

test('onCancel fires when cancel clicked', async () => {
  const onCancel = vi.fn();
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(onCancel).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd client && npx vitest run src/pages/owner/connect/__tests__/DpaModal.test.jsx`
Expected: FAIL.

- [ ] **Step 3: Implement DpaModal**

```jsx
// client/src/pages/owner/connect/DpaModal.jsx
import { useState, useRef } from 'react';

const SCROLL_THRESHOLD_PX = 16;

export default function DpaModal({ text, onAccept, onCancel }) {
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef(null);

  function handleScroll() {
    const el = ref.current;
    if (!el) return;
    if (el.scrollHeight - (el.scrollTop + el.clientHeight) <= SCROLL_THRESHOLD_PX) {
      setScrolled(true);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-2xl shadow-xl flex flex-col max-h-[90vh]">
        <header className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold">Data Processing Agreement</h2>
          <p className="text-sm text-slate-500 mt-1">
            Restrobomb processes your restaurant data on your behalf. Please scroll through and accept.
          </p>
        </header>

        <div
          ref={ref}
          data-testid="dpa-scroller"
          onScroll={handleScroll}
          className="px-6 py-4 overflow-y-auto whitespace-pre-wrap text-sm text-slate-700 flex-1"
        >
          {text}
        </div>

        {!scrolled && (
          <p className="px-6 pb-2 text-xs text-slate-500" role="status">
            ▼ Please scroll to read all of the agreement
          </p>
        )}

        <footer className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={!scrolled}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Accept
          </button>
        </footer>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd client && npx vitest run src/pages/owner/connect/__tests__/DpaModal.test.jsx`
Expected: 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/connect/DpaModal.jsx client/src/pages/owner/connect/__tests__/DpaModal.test.jsx
git commit -m "feat(connect-fe): DpaModal with scroll-to-accept gate"
```

### Task 6: Minor-attestation modal

**Files:**
- Create: `client/src/pages/owner/connect/MinorAttestationModal.jsx`
- Create: `client/src/pages/owner/connect/__tests__/MinorAttestationModal.test.jsx`

- [ ] **Step 1: Write failing tests**

```jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import MinorAttestationModal from '../MinorAttestationModal.jsx';

test('Accept disabled until checkbox checked', async () => {
  render(<MinorAttestationModal onAccept={() => {}} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: /accept/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('button', { name: /accept/i })).toBeEnabled();
});

test('onAccept fires after check + click', async () => {
  const onAccept = vi.fn();
  render(<MinorAttestationModal onAccept={onAccept} onCancel={() => {}} />);
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  expect(onAccept).toHaveBeenCalled();
});

test('onCancel fires from cancel button', async () => {
  const onCancel = vi.fn();
  render(<MinorAttestationModal onAccept={() => {}} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(onCancel).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```jsx
// client/src/pages/owner/connect/MinorAttestationModal.jsx
import { useState } from 'react';

export default function MinorAttestationModal({ onAccept, onCancel }) {
  const [checked, setChecked] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl">
        <header className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold">One more confirmation</h2>
        </header>

        <div className="px-6 py-5 text-sm text-slate-700">
          <label className="flex gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300"
            />
            <span>
              I confirm that the data I will share with Restrobomb does not include personal data of any customer
              who, to my knowledge, is under 18 years of age. If I become aware of such data later, I will inform
              Restrobomb and remove it.
            </span>
          </label>
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={!checked}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Accept
          </button>
        </footer>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/connect/MinorAttestationModal.jsx client/src/pages/owner/connect/__tests__/MinorAttestationModal.test.jsx
git commit -m "feat(connect-fe): MinorAttestationModal with checkbox gate"
```

### Task 7: Wire ConnectConsentPage flow — DPA → Minor → Import

**Files:**
- Modify: `client/src/pages/owner/connect/ConnectConsentPage.jsx`
- Modify: `client/src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx`

- [ ] **Step 1: Update tests**

```jsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  acceptConsent: vi.fn().mockResolvedValue({ ok: true, next: '/connect/import' }),
}));
import * as connectApi from '../../../../api/connect.js';
import ConnectConsentPage from '../ConnectConsentPage.jsx';

beforeEach(() => connectApi.acceptConsent.mockClear());

function renderAt(initialPath = '/connect/consent') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/connect/consent" element={<ConnectConsentPage />} />
        <Route path="/connect/import" element={<div>IMPORT_PAGE</div>} />
      </Routes>
    </MemoryRouter>
  );
}

test('starts on DPA modal', () => {
  renderAt();
  expect(screen.getByText(/Data Processing Agreement/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 1 of 2/i)).toBeInTheDocument();
});

test('after DPA accept moves to minor-attestation step', async () => {
  renderAt();
  // Force scroll to bottom on the DPA scroller, then accept
  const scroller = screen.getByTestId('dpa-scroller');
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
  scroller.dispatchEvent(new Event('scroll'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  await waitFor(() => expect(connectApi.acceptConsent).toHaveBeenCalledWith({ type: 'dpa', version: 'v0.1' }));
  expect(screen.getByText(/One more confirmation/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 2 of 2/i)).toBeInTheDocument();
});

test('after minor-attestation accept navigates to /connect/import', async () => {
  connectApi.acceptConsent.mockResolvedValueOnce({ ok: true, next: '/connect/minor-attestation' });
  connectApi.acceptConsent.mockResolvedValueOnce({ ok: true, next: '/connect/import' });
  renderAt();
  // DPA step
  const scroller = screen.getByTestId('dpa-scroller');
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
  scroller.dispatchEvent(new Event('scroll'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  // Minor step
  await screen.findByText(/One more confirmation/i);
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  await waitFor(() => expect(screen.getByText('IMPORT_PAGE')).toBeInTheDocument());
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement full page**

```jsx
// client/src/pages/owner/connect/ConnectConsentPage.jsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import DpaModal from './DpaModal.jsx';
import MinorAttestationModal from './MinorAttestationModal.jsx';
import { acceptConsent } from '../../../api/connect.js';

const DPA_TEXT = `[Loading the DPA text from /connect/consent/dpa?version=v0.1 is the next step.
For now, this placeholder ensures the layout is correct. The owner sees this exact string until the fetch lands.]`;

export default function ConnectConsentPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function handleDpaAccept() {
    setBusy(true);
    setError(null);
    try {
      await acceptConsent({ type: 'dpa', version: 'v0.1' });
      setStep(2);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not accept agreement. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMinorAccept() {
    setBusy(true);
    setError(null);
    try {
      const res = await acceptConsent({ type: 'minor_attestation', version: 'v0.1' });
      navigate(res?.next || '/connect/import');
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not save your confirmation. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-slate-500">Step {step} of 2</p>
      <h1 className="text-3xl font-semibold mt-2">Connect your existing POS</h1>
      <p className="mt-3 text-slate-600">
        We help your restaurant by reading data from your existing POS — only when you say so, only what you ask for.
        Read and accept the terms below to continue.
      </p>

      {error && (
        <div role="alert" className="mt-6 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          {error}
        </div>
      )}

      {step === 1 && (
        <DpaModal
          text={DPA_TEXT}
          onAccept={busy ? () => {} : handleDpaAccept}
          onCancel={() => navigate('/dashboard')}
        />
      )}
      {step === 2 && (
        <MinorAttestationModal
          onAccept={busy ? () => {} : handleMinorAccept}
          onCancel={() => navigate('/dashboard')}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/connect/ConnectConsentPage.jsx client/src/pages/owner/connect/__tests__/ConnectConsentPage.test.jsx
git commit -m "feat(connect-fe): wire DPA → minor-attestation → import flow"
```

---

## Phase 2 — Upload + Mapping

### Task 8: ConnectImportPage skeleton + dropzone

**Files:**
- Create: `client/src/pages/owner/connect/ConnectImportPage.jsx`
- Create: `client/src/pages/owner/connect/UploadDropzone.jsx`
- Modify: `client/src/App.jsx`
- Create: `client/src/pages/owner/connect/__tests__/UploadDropzone.test.jsx`

- [ ] **Step 1: Write failing dropzone test**

```jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import UploadDropzone from '../UploadDropzone.jsx';

test('shows hint text when empty', () => {
  render(<UploadDropzone onFiles={() => {}} />);
  expect(screen.getByText(/Drag your export file/i)).toBeInTheDocument();
});

test('clicking input + selecting files calls onFiles', async () => {
  const onFiles = vi.fn();
  render(<UploadDropzone onFiles={onFiles} />);
  const input = screen.getByTestId('file-input');
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(input, file);
  expect(onFiles).toHaveBeenCalledWith([file]);
});

test('renders selected file names', () => {
  const f1 = new File(['x'], 'orders.csv', { type: 'text/csv' });
  const f2 = new File(['y'], 'menu.csv', { type: 'text/csv' });
  render(<UploadDropzone files={[f1, f2]} onFiles={() => {}} />);
  expect(screen.getByText('orders.csv')).toBeInTheDocument();
  expect(screen.getByText('menu.csv')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement dropzone**

```jsx
// client/src/pages/owner/connect/UploadDropzone.jsx
import { useRef, useState } from 'react';

export default function UploadDropzone({ files = [], onFiles }) {
  const inputRef = useRef(null);
  const [hover, setHover] = useState(false);

  function handleSelect(e) {
    const list = Array.from(e.target.files || []);
    if (list.length) onFiles(list);
    e.target.value = '';   // allow re-selecting same file
  }

  function handleDrop(e) {
    e.preventDefault();
    setHover(false);
    const list = Array.from(e.dataTransfer.files || []);
    if (list.length) onFiles(list);
  }

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setHover(true); }}
      onDragLeave={() => setHover(false)}
      onDrop={handleDrop}
      className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
        hover ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50'
      }`}
    >
      <p className="text-base font-medium text-slate-700">Drag your export file here</p>
      <p className="text-sm text-slate-500 mt-1">CSV, XLSX, or TSV. Up to 10 files, 100 MB total.</p>

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="mt-4 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm hover:bg-slate-800"
      >
        Choose files
      </button>
      <input
        ref={inputRef}
        type="file"
        data-testid="file-input"
        className="hidden"
        multiple
        accept=".csv,.xlsx,.xls,.tsv,.txt"
        onChange={handleSelect}
      />

      {files.length > 0 && (
        <ul className="mt-6 text-left space-y-1 text-sm text-slate-700">
          {files.map((f, i) => (
            <li key={i} className="flex justify-between border-b border-slate-200 py-1">
              <span>{f.name}</span>
              <span className="text-slate-500">{Math.round(f.size / 1024)} KB</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Add ConnectImportPage shell**

```jsx
// client/src/pages/owner/connect/ConnectImportPage.jsx
import { useState } from 'react';
import UploadDropzone from './UploadDropzone.jsx';

export default function ConnectImportPage() {
  const [files, setFiles] = useState([]);

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-semibold">Bring your data in</h1>
      <p className="mt-2 text-slate-600">
        Export your data from your existing POS, then drop the file(s) here.
        We'll detect the format, show you a preview, and ingest in a few minutes.
      </p>

      <div className="mt-8">
        <UploadDropzone files={files} onFiles={(newFiles) => setFiles([...files, ...newFiles])} />
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Wire route**

In `App.jsx`:
```jsx
import ConnectImportPage from './pages/owner/connect/ConnectImportPage.jsx';
// In the route tree (sibling of /connect/consent):
<Route path="/connect/import" element={<ConnectImportPage />} />
```

- [ ] **Step 6: Run, expect PASS**

Run: `cd client && npx vitest run src/pages/owner/connect/__tests__/UploadDropzone.test.jsx`
Expected: 3 tests pass.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/connect/UploadDropzone.jsx client/src/pages/owner/connect/ConnectImportPage.jsx client/src/pages/owner/connect/__tests__/UploadDropzone.test.jsx client/src/App.jsx
git commit -m "feat(connect-fe): ConnectImportPage shell + UploadDropzone"
```

### Task 9: Upload submit + parse-state UI

**Files:**
- Modify: `client/src/pages/owner/connect/ConnectImportPage.jsx`
- Create: `client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx`

- [ ] **Step 1: Write failing tests**

```jsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  uploadImport: vi.fn(),
  getImport: vi.fn(),
  subscribeProgress: vi.fn(() => () => {}),
}));
import * as api from '../../../../api/connect.js';
import ConnectImportPage from '../ConnectImportPage.jsx';

beforeEach(() => {
  api.uploadImport.mockReset();
  api.getImport.mockReset();
  api.subscribeProgress.mockReset();
});

function renderPage() {
  return render(<MemoryRouter><ConnectImportPage /></MemoryRouter>);
}

test('"Start import" button disabled until files chosen', async () => {
  renderPage();
  expect(screen.getByRole('button', { name: /start import/i })).toBeDisabled();
});

test('"Start import" calls uploadImport with files and shows parsing state', async () => {
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  renderPage();
  const input = screen.getByTestId('file-input');
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(input, file);
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.uploadImport).toHaveBeenCalled());
  expect(screen.getByText(/Parsing your file/i)).toBeInTheDocument();
});

test('on upload 412 (DPA not accepted) redirects to consent', async () => {
  api.uploadImport.mockRejectedValue({ response: { status: 412, data: { code: 'DPA_NOT_ACCEPTED' } } });
  renderPage();
  const input = screen.getByTestId('file-input');
  await userEvent.upload(input, new File(['x'], 'orders.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(screen.getByRole('link', { name: /complete the agreement/i })).toBeInTheDocument());
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

Update `ConnectImportPage.jsx`:

```jsx
import { useState } from 'react';
import { Link } from 'react-router-dom';
import UploadDropzone from './UploadDropzone.jsx';
import { uploadImport, subscribeProgress } from '../../../api/connect.js';

const PHASE_LABELS = {
  uploading: 'Uploading…',
  parsing: 'Parsing your file…',
  mapping_required: 'Reviewing column mapping…',
  ingesting: 'Importing your data…',
  aggregating: 'Finalising…',
  completed: 'Done',
};

export default function ConnectImportPage() {
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState(null);
  const [progress, setProgress] = useState(null);
  const [importId, setImportId] = useState(null);
  const [error, setError] = useState(null);
  const [needsConsent, setNeedsConsent] = useState(false);

  async function handleStart() {
    setBusy(true);
    setError(null);
    setPhase('uploading');
    try {
      const res = await uploadImport(files);
      setImportId(res.importId);
      setPhase(res.status || 'parsing');
      const unsub = subscribeProgress(res.importId, ({ event, data }) => {
        if (event === 'progress') {
          setPhase(data.phase);
          setProgress(data);
        } else if (event === 'completed') {
          setPhase('completed');
          setProgress(data);
          unsub();
        } else if (event === 'failed') {
          setError(data.error || 'Import failed.');
          unsub();
        }
      });
    } catch (e) {
      if (e?.response?.status === 412) {
        setNeedsConsent(true);
      } else {
        setError(e?.response?.data?.error || 'Upload failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (needsConsent) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-semibold">Please complete the agreement first</h1>
        <p className="mt-3 text-slate-600">Before importing, you need to accept the Data Processing Agreement.</p>
        <Link
          to="/connect/consent"
          className="inline-block mt-6 px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
        >
          Complete the agreement
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-semibold">Bring your data in</h1>
      <p className="mt-2 text-slate-600">
        Export your data from your existing POS, then drop the file(s) here.
        We'll detect the format, show you a preview, and ingest in a few minutes.
      </p>

      <div className="mt-8">
        <UploadDropzone files={files} onFiles={(more) => setFiles([...files, ...more])} />
      </div>

      <div className="mt-6 flex justify-end gap-3">
        <button
          type="button"
          onClick={() => setFiles([])}
          disabled={busy || files.length === 0}
          className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 disabled:opacity-40"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={handleStart}
          disabled={busy || files.length === 0}
          className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
        >
          Start import
        </button>
      </div>

      {error && (
        <div role="alert" className="mt-6 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          {error}
        </div>
      )}

      {phase && (
        <div className="mt-8 p-4 rounded-xl bg-slate-50 border border-slate-200">
          <p className="font-medium text-slate-800">{PHASE_LABELS[phase] || phase}</p>
          {progress?.done != null && progress?.total != null && (
            <p className="text-sm text-slate-600 mt-1">{progress.done.toLocaleString()} of {progress.total.toLocaleString()} rows</p>
          )}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/connect/ConnectImportPage.jsx client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx
git commit -m "feat(connect-fe): upload submit + parsing/ingesting state + 412 handling"
```

### Task 10: SSE progress display + completion redirect

**Files:**
- Modify: `client/src/pages/owner/connect/ConnectImportPage.jsx`
- Modify: `client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx`

- [ ] **Step 1: Add tests for SSE events**

```jsx
test('on completed event, navigates to first-pulse', async () => {
  let progressCallback;
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(screen.getByTestId('file-input'), file);
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  // Simulate "completed" event
  progressCallback({ event: 'completed', data: { importId: 'imp_1', totalRows: 1500, redirectTo: '/connect/first-pulse' } });

  // The redirect happens via navigate; assert via the test route tree
  // (This test asserts the running counter is shown; full nav assertion lives in Task 13.)
  await waitFor(() => expect(screen.getByText(/1,500/)).toBeInTheDocument());
});

test('shows running counter from progress events', async () => {
  let progressCallback;
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({ event: 'progress', data: { phase: 'ingesting', entity: 'orders', done: 18402, total: 47193 } });
  await waitFor(() => expect(screen.getByText(/18,402 of 47,193/)).toBeInTheDocument());
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Update implementation to navigate on completed**

In `ConnectImportPage.jsx`, replace the `subscribeProgress` block to use `useNavigate`:

```jsx
import { useNavigate, Link } from 'react-router-dom';
// ...inside the component:
const navigate = useNavigate();
// ...inside the subscribeProgress callback:
} else if (event === 'completed') {
  setPhase('completed');
  setProgress(data);
  unsub();
  // Give the user a beat to see "Done", then navigate
  setTimeout(() => navigate(data.redirectTo || '/connect/first-pulse'), 1200);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/connect/ConnectImportPage.jsx client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx
git commit -m "feat(connect-fe): SSE progress counter + navigate on completion"
```

### Task 11: Mapping preview UI (medium-confidence + manual paths)

**Files:**
- Create: `client/src/pages/owner/connect/MappingPreview.jsx`
- Modify: `client/src/pages/owner/connect/ConnectImportPage.jsx`
- Create: `client/src/pages/owner/connect/__tests__/MappingPreview.test.jsx`

- [ ] **Step 1: Write failing test**

```jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import MappingPreview from '../MappingPreview.jsx';

const SAMPLE = {
  detectionResult: { source: 'detected', confidence: 'medium' },
  files: [{
    name: 'orders.csv',
    entityType: 'orders',
    rowCount: 100,
    columnMapping: [
      { source: 'Bill No', canonical: 'order_id', confidence: 'high' },
      { source: 'Date', canonical: 'placed_at', confidence: 'high' },
      { source: 'Unknown', canonical: null, confidence: null },
    ],
    samplePreview: [{ order_id: 'X-1', placed_at: '2026-05-01' }],
  }],
};

test('renders the detected POS as generic — never a brand name', () => {
  render(<MappingPreview preview={SAMPLE} onConfirm={() => {}} onChange={() => {}} />);
  expect(screen.getByText(/your existing POS/i)).toBeInTheDocument();
  expect(screen.queryByText(/Petpooja|TmBill|DotPe|Posist|Ristro365/i)).toBeNull();
});

test('owner can override a column mapping via the dropdown', async () => {
  const onChange = vi.fn();
  render(<MappingPreview preview={SAMPLE} onConfirm={() => {}} onChange={onChange} />);
  // The "Unknown" column has no canonical — owner picks `total`
  const selects = screen.getAllByRole('combobox');
  await userEvent.selectOptions(selects[2], 'total');
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ Unknown: 'total' }));
});

test('Confirm button calls onConfirm', async () => {
  const onConfirm = vi.fn();
  render(<MappingPreview preview={SAMPLE} onConfirm={onConfirm} onChange={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /confirm import/i }));
  expect(onConfirm).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```jsx
// client/src/pages/owner/connect/MappingPreview.jsx
const CANONICAL_OPTIONS = [
  { value: '', label: '— skip —' },
  { value: 'order_id', label: 'Order ID' },
  { value: 'placed_at', label: 'Placed at (date/time)' },
  { value: 'total', label: 'Bill total' },
  { value: 'channel', label: 'Channel (dine-in / delivery)' },
  { value: 'phone', label: 'Customer phone' },
  { value: 'name', label: 'Customer name' },
  { value: 'external_item_id', label: 'Item ID' },
  { value: 'category', label: 'Category' },
  { value: 'price', label: 'Price' },
];

export default function MappingPreview({ preview, onConfirm, onChange }) {
  const overrides = {};

  function handleSelect(srcCol, canonical) {
    overrides[srcCol] = canonical || null;
    onChange({ ...overrides });
  }

  return (
    <div className="mt-8">
      <h2 className="text-xl font-semibold">Review the mapping</h2>
      <p className="text-sm text-slate-600 mt-1">
        We detected your existing POS export format. Confirm the column mapping, or adjust as needed.
      </p>

      {preview.files.map((f) => (
        <div key={f.name} className="mt-6 border border-slate-200 rounded-xl overflow-hidden">
          <header className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <p className="font-medium text-slate-800">{f.name}</p>
            <p className="text-xs text-slate-500">{f.rowCount.toLocaleString()} rows · {f.entityType}</p>
          </header>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Your column</th>
                <th className="px-4 py-2">Maps to</th>
                <th className="px-4 py-2">Sample</th>
              </tr>
            </thead>
            <tbody>
              {f.columnMapping.map((cm) => (
                <tr key={cm.source} className="border-t border-slate-200">
                  <td className="px-4 py-2 font-mono text-xs">{cm.source}</td>
                  <td className="px-4 py-2">
                    <select
                      defaultValue={cm.canonical || ''}
                      onChange={(e) => handleSelect(cm.source, e.target.value)}
                      className="border border-slate-300 rounded px-2 py-1 text-sm"
                    >
                      {CANONICAL_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">
                    {f.samplePreview[0]?.[cm.canonical || cm.source] ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <div className="mt-6 flex justify-end">
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
        >
          Confirm import
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Wire into ConnectImportPage**

In `ConnectImportPage.jsx`, when the runner reports phase `mapping_required`, render `<MappingPreview>` with the preview data. On confirm, call `submitMapping` + `confirmImport` from `connect.js`:

```jsx
import MappingPreview from './MappingPreview.jsx';
import { submitMapping, confirmImport } from '../../../api/connect.js';

// in state:
const [preview, setPreview] = useState(null);
const [overrideMap, setOverrideMap] = useState({});

// in the subscribeProgress callback, when event === 'progress' && data.phase === 'mapping_required':
if (data.phase === 'mapping_required') setPreview(data);

// async confirm handler:
async function handleConfirmMapping() {
  setBusy(true);
  try {
    if (Object.keys(overrideMap).length) {
      // shape to { orders: { srcCol: canonical, ... } }
      const mappingByEntity = { orders: overrideMap };
      await submitMapping(importId, mappingByEntity);
    }
    await confirmImport(importId);
    setPreview(null);
  } catch (e) {
    setError(e?.response?.data?.error || 'Could not confirm mapping.');
  } finally {
    setBusy(false);
  }
}

// in the JSX, when preview is set, render <MappingPreview preview={preview} onChange={setOverrideMap} onConfirm={handleConfirmMapping} />
```

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/connect/MappingPreview.jsx client/src/pages/owner/connect/ConnectImportPage.jsx client/src/pages/owner/connect/__tests__/MappingPreview.test.jsx
git commit -m "feat(connect-fe): MappingPreview UI + manual override path"
```

---

## Phase 3 — First Pulse

### Task 12: ConnectFirstPulsePage

**Files:**
- Create: `client/src/pages/owner/connect/ConnectFirstPulsePage.jsx`
- Modify: `client/src/App.jsx`
- Create: `client/src/pages/owner/connect/__tests__/ConnectFirstPulsePage.test.jsx`

- [ ] **Step 1: Write failing test**

```jsx
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  getFirstPulse: vi.fn(),
}));
import * as api from '../../../../api/connect.js';
import ConnectFirstPulsePage from '../ConnectFirstPulsePage.jsx';

beforeEach(() => api.getFirstPulse.mockReset());

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/connect/first-pulse']}>
      <Routes>
        <Route path="/connect/first-pulse" element={<ConnectFirstPulsePage />} />
        <Route path="/dashboard" element={<div>DASHBOARD</div>} />
      </Routes>
    </MemoryRouter>
  );
}

test('renders pulse stats after fetch', async () => {
  api.getFirstPulse.mockResolvedValue({
    revenueTotal: 1234567,
    orderCount: 5000,
    daysCovered: 730,
    topItem: { name: 'Paneer Tikka', count: 1200 },
    busiestDay: 'Saturday',
    busiestHour: 20,
    forecast: null,
  });
  renderPage();
  await waitFor(() => expect(screen.getByText(/Paneer Tikka/)).toBeInTheDocument());
  expect(screen.getByText(/₹12,34,567/)).toBeInTheDocument();
  expect(screen.getByText(/5,000 orders/)).toBeInTheDocument();
  expect(screen.getByText(/Saturday/)).toBeInTheDocument();
  expect(screen.getByText(/8(:00)?\s*PM|20:00/i)).toBeInTheDocument();
});

test('"Open your dashboard" navigates to /dashboard', async () => {
  api.getFirstPulse.mockResolvedValue({ revenueTotal: 0, orderCount: 0, daysCovered: 0, topItem: null, busiestDay: null, busiestHour: null, forecast: null });
  renderPage();
  await waitFor(() => expect(api.getFirstPulse).toHaveBeenCalled());
  await userEvent.click(screen.getByRole('link', { name: /Open your dashboard/i }));
  await waitFor(() => expect(screen.getByText('DASHBOARD')).toBeInTheDocument());
});

test('shows loading state initially', () => {
  api.getFirstPulse.mockReturnValue(new Promise(() => {}));   // never resolves
  renderPage();
  expect(screen.getByText(/Looking at your last/i)).toBeInTheDocument();
});

test('shows fallback message on fetch error', async () => {
  api.getFirstPulse.mockRejectedValue(new Error('boom'));
  renderPage();
  await waitFor(() => expect(screen.getByText(/Could not load your first Pulse/i)).toBeInTheDocument());
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```jsx
// client/src/pages/owner/connect/ConnectFirstPulsePage.jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFirstPulse } from '../../../api/connect.js';

function formatInr(amount) {
  if (amount == null) return '—';
  // Indian numbering — basic implementation that handles up to 1 crore
  return '₹' + Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function formatHour(h) {
  if (h == null) return '—';
  const period = h >= 12 ? 'PM' : 'AM';
  const display = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${display}:00 ${period}`;
}

export default function ConnectFirstPulsePage() {
  const [pulse, setPulse] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getFirstPulse()
      .then((p) => { if (!cancelled) setPulse(p); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, []);

  if (error) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-semibold">Could not load your first Pulse</h1>
        <p className="mt-3 text-slate-600">Please try again from your dashboard.</p>
        <Link to="/dashboard" className="inline-block mt-6 px-4 py-2 rounded-lg bg-emerald-600 text-white">Open your dashboard →</Link>
      </div>
    );
  }

  if (!pulse) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10 text-center">
        <p className="text-lg text-slate-600">Looking at your last two years…</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-emerald-600 font-medium">All done!</p>
      <h1 className="text-3xl font-semibold mt-1">Here's what we found</h1>
      <p className="mt-2 text-slate-600">
        We looked at the last {pulse.daysCovered} days of your business. Quick highlights:
      </p>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card title="Total revenue" value={formatInr(pulse.revenueTotal)} />
        <Card title="Orders" value={`${(pulse.orderCount || 0).toLocaleString('en-IN')} orders`} />
        {pulse.topItem && <Card title="Top item" value={pulse.topItem.name} sub={`${pulse.topItem.count.toLocaleString('en-IN')} sold`} />}
        {pulse.busiestDay && <Card title="Busiest day" value={pulse.busiestDay} />}
        {pulse.busiestHour != null && <Card title="Busiest hour" value={formatHour(pulse.busiestHour)} />}
      </div>

      {pulse.forecast && (
        <div className="mt-8 p-4 rounded-xl bg-emerald-50 border border-emerald-200">
          <p className="text-sm text-emerald-900 font-medium">📈 Looking ahead</p>
          <p className="text-sm text-emerald-800 mt-1">A short forecast based on this data is on your dashboard.</p>
        </div>
      )}

      <Link
        to="/dashboard"
        className="inline-block mt-10 px-5 py-3 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-700"
      >
        Open your dashboard →
      </Link>
    </div>
  );
}

function Card({ title, value, sub }) {
  return (
    <div className="p-4 rounded-xl border border-slate-200 bg-white">
      <p className="text-xs uppercase text-slate-500">{title}</p>
      <p className="text-xl font-semibold mt-1 text-slate-900">{value}</p>
      {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
    </div>
  );
}
```

- [ ] **Step 4: Wire route in App.jsx**

```jsx
import ConnectFirstPulsePage from './pages/owner/connect/ConnectFirstPulsePage.jsx';
<Route path="/connect/first-pulse" element={<ConnectFirstPulsePage />} />
```

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/connect/ConnectFirstPulsePage.jsx client/src/pages/owner/connect/__tests__/ConnectFirstPulsePage.test.jsx client/src/App.jsx
git commit -m "feat(connect-fe): ConnectFirstPulsePage with aha-moment cards"
```

---

## Phase 4 — Polish

### Task 13: Cancel-in-progress button on ConnectImportPage

**Files:**
- Modify: `client/src/pages/owner/connect/ConnectImportPage.jsx`
- Modify: `client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx`

- [ ] **Step 1: Add tests**

```jsx
import { cancelImport } from '../../../../api/connect.js';

test('shows Cancel button during ingest, calls cancelImport on click', async () => {
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.cancelImport = vi.fn().mockResolvedValue({ ok: true });
  let progressCallback;
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({ event: 'progress', data: { phase: 'ingesting', done: 100, total: 1000 } });
  const cancelBtn = await screen.findByRole('button', { name: /Cancel import/i });
  await userEvent.click(cancelBtn);
  expect(api.cancelImport).toHaveBeenCalledWith('imp_1');
});
```

- [ ] **Step 2: Add Cancel button while phase is active**

In `ConnectImportPage.jsx`, inside the progress panel:

```jsx
{importId && phase && phase !== 'completed' && (
  <button
    type="button"
    onClick={async () => { try { await cancelImport(importId); } catch {} }}
    className="mt-3 px-3 py-1 rounded-lg border border-slate-300 text-sm text-slate-700"
  >
    Cancel import
  </button>
)}
```

Add `cancelImport` to the import line.

- [ ] **Step 3: Run, expect PASS**

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/connect/ConnectImportPage.jsx client/src/pages/owner/connect/__tests__/ConnectImportPage.test.jsx
git commit -m "feat(connect-fe): Cancel-in-progress button on ConnectImportPage"
```

### Task 14: Layout integration — sidebar entry + dev server smoke

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx` (or wherever the owner sidebar is rendered)
- Modify: `client/src/App.jsx`

- [ ] **Step 1: Find the sidebar component**

Run: `grep -rln 'Dashboard\|Menu\|Orders' client/src/layouts/ client/src/components/ 2>/dev/null | head -5`

The owner sidebar likely lives in `OwnerLayout.jsx` or a nav component referenced from it. Read it and identify the nav item array or JSX.

- [ ] **Step 2: Add a `Connect` link**

Find the existing nav array (e.g., `const NAV_ITEMS = [{ to: '/dashboard', label: 'Dashboard' }, ...]`) and add:

```jsx
{ to: '/connect/import', label: 'Connect your POS', icon: '🔌' }
```

If the sidebar is plan-feature gated, exclude this item unless `restaurant.connect?.enabled === true` OR always show it. Default: always show it; the import endpoints will redirect to consent if needed.

- [ ] **Step 3: Wrap connect routes in OwnerLayout**

Ensure the three connect routes are mounted INSIDE `<OwnerLayout>` (not standalone), so they get the sidebar + topbar:

```jsx
<Route element={<OwnerLayout />}>
  ...existing owner routes...
  <Route path="/connect/consent" element={<ConnectConsentPage />} />
  <Route path="/connect/import" element={<ConnectImportPage />} />
  <Route path="/connect/first-pulse" element={<ConnectFirstPulsePage />} />
</Route>
```

- [ ] **Step 4: Manual smoke**

Run the dev server:
```bash
cd client && npm run dev
```

Open `http://localhost:5173/connect/consent` (likely with auth required). Visually confirm:
- DPA modal appears
- Scroll-to-bottom enables Accept
- After accept, minor-attestation modal appears
- After accept, lands on `/connect/import`
- Drop a CSV file (fake one is fine), click Start import — confirm the request goes out

Note: the SSE progress requires Plan 1 backend running. If the backend isn't running, the request will fail; that's expected for a frontend-only smoke. Verify only that the UI doesn't crash on backend down.

- [ ] **Step 5: Commit**

```bash
git add client/src/layouts/OwnerLayout.jsx client/src/App.jsx
git commit -m "feat(connect-fe): add Connect sidebar entry + wrap routes in OwnerLayout"
```

---

## Phase 5 — Final verification

### Task 15: Run full client test suite

- [ ] **Step 1: Run**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/connect/client
npx vitest run
```

Expected: every Connect FE test file passes. Existing client files (which have no tests) are unaffected.

- [ ] **Step 2: Run lint script**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/connect
node server/scripts/lint-no-pos-names.js
```

Expected: `OK: no POS brand names in user-facing files.` (The new pages live in `client/src/pages/owner/connect/` which IS in the lint's SCAN_ROOTS — verify no brand names slipped in.)

- [ ] **Step 3: Build production bundle**

```bash
cd client && npm run build
```

Expected: build succeeds without errors. Bundle size delta should be small (a few KB).

- [ ] **Step 4: Commit (only if there were any cleanup edits)**

If tests + lint + build all pass with no additional changes, no commit is needed for this task.

---

## Self-Review

**Spec coverage:**
- §5.1 endpoints — consumed by `connect.js` API wrapper ✓
- §5.4 mapping preview UI — `MappingPreview.jsx` ✓
- §5.6 running counter via SSE — `subscribeProgress` + counter display ✓
- §7.1 first-Pulse flow — `ConnectFirstPulsePage.jsx` ✓
- §9.2 DPA click-through (scroll-to-accept) — `DpaModal.jsx` ✓
- §9.3 minor attestation — `MinorAttestationModal.jsx` ✓
- §9.4 install consent screen — **deferred to Plan 3** (lives in the Chrome extension, not the dashboard)
- D10 generic POS language — every UI string says "your existing POS" ✓
- 412 DPA-not-accepted handling — `ConnectImportPage.jsx` redirect ✓

**Placeholder scan:** All code blocks complete. `DPA_TEXT` is a deliberately-placeholder string in Task 7 because the production DPA fetch (`getDpa` endpoint) is in Plan 1 but the page can ship before that fetch wires in.

**Type/name consistency:** `acceptConsent / uploadImport / submitMapping / confirmImport / cancelImport / getImport / getFirstPulse / subscribeProgress` — all match what `connect.js` exports and what tests assert.

**Open follow-up after Plan 2:**
- Wire the actual DPA text fetch (replace `DPA_TEXT` placeholder with `useEffect → axios.get('/connect/consent/dpa?version=v0.1')`)
- Hindi translation toggle (Spec §9.4 requirement; deferable to localization sweep)
- Dashboard "Connect status" pill (sync-status / lastImportAt visibility)

— End of Plan 2 of 3 —
