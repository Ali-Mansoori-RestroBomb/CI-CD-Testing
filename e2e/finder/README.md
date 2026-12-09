# Finder E2E Tests

Playwright specs for the four critical screens of the Restaurant Finder PWA.

## Services required

All three must be running before executing the tests:

| Service | Port | Start command |
|---|---|---|
| finder-pwa (Vite dev) | 5180 | `cd finder-pwa && npm run dev` |
| Express proxy | 8000 | `cd server && npm run dev` (or the port configured in your `.env`) |
| Sling FastAPI (brain) | 8080 | `cd sling-agentic-module && source .venv/bin/activate && uvicorn src.app:app --host 0.0.0.0 --port 8080 --reload` |

## Running the tests

```bash
# From the worktree root:
npx playwright test e2e/finder/ --config e2e/finder/playwright.config.ts

# Single spec:
npx playwright test e2e/finder/home.spec.ts --config e2e/finder/playwright.config.ts

# Headed (useful for debugging):
npx playwright test e2e/finder/ --config e2e/finder/playwright.config.ts --headed
```

If Playwright browser binaries are missing:
```bash
npx playwright install chromium
```

## Spec overview

| File | What it covers |
|---|---|
| `home.spec.ts` | Landing page: search input placeholder, quick-prompt chips, chip → rec card |
| `results.spec.ts` | Typed query → rec card, why paragraph, "i'm going" CTA, refine deck, backup chips |
| `detail.spec.ts` | "i'm going" → `/r/<slug>`, restaurant name, tag flow → celebration sticker |
| `me.spec.ts` | Score page: points display, stat tiles, empty-state copy, disabled save button |

## Data dependencies

These tests are **not hermetic** — they hit live backend services and MongoDB. At least one enriched document must exist in the `restrobomb.finderrestaurants` collection for the `detail` and `results` specs to pass. The `me.spec.ts` spec is self-contained (reads localStorage only).
