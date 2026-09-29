# Photo → Menu Extraction — Design

**Date:** 2026-09-29
**Status:** Draft — review decisions recorded (§13)
**Branch:** `super-admin-rework`
**Issue:** #56 (follow-on 5 of #8)
**Depends on:** `2026-08-10-gemini-provider-slice-design.md` (built on this branch — `GeminiProvider`, `vision_extraction` route, tests)
**Relates to:** `2026-08-09-superadmin-shell-rework-design.md` (Non-goals §5, "What already exists"), `2026-07-25-gemini-primary-central-brain-design.md` (#6)

---

## 1. Goal

A superadmin onboarding a store uploads photos or a PDF of its paper menu, gets
back an editable draft of categories, items and prices, corrects it, and commits
it to that restaurant's catalog. Nothing reaches `MenuItem` without a human
approving it.

Today this is done by hand or with one-off scripts (`import_hk_menu.js`). The
shell-rework audit recorded it as the only true greenfield piece of #8.

### 1.1 Why now, and why it is not live yet

The Gemini slice exists to make this affordable: ~$0.023 per 10-page menu on
`gemini-3.5-flash-lite`, against ~$2–4 per store through `claudeClient.js`
(slice spec §4). The provider, the `vision_extraction` route and the vision
guards are built and tested. **This feature is the first caller of that route.**

**Blocker:** Gemini prepaid credits are exhausted (`402 RESOURCE_EXHAUSTED`).
Everything below can be built and unit-tested against the injected stub client;
nothing can be verified live until credits are restored. The feature ships
behind a flag (§10) that stays off until then.

---

## 2. Non-goals

| Not in this spec | Why |
|---|---|
| Owner-side self-serve upload | Superadmin-only first; quality and cost are unproven. Owner access is a later flag flip plus plan gating. |
| Modifier groups / add-ons | Rarely legible on paper menus and the deepest schema level (slice §9). Items + price variants only. |
| Item photos (`imageUrl`) | A menu photo is not a dish photo. |
| Recipes, stock links, stations, tax | Operational config, not on the menu card. |
| `replace` mode | Deleting a live catalog from a photo is not a superadmin action. Merge only. |
| Files API (>12 MB per call) | Slice §6.4 escape hatch. One call per file keeps us under the inline budget. |
| Moving the agent / orchestrators onto Gemini | That is #6. This touches `LLMRouter.generate()` only. |
| Background worker / queue | In-process job (§5.3). Revisit if volume demands it — see slice §10 tripwire. |

---

## 3. What already exists (reuse, do not rebuild)

| Existing | Where | Used for |
|---|---|---|
| `GeminiProvider` — inline images + PDF, `response_schema`, cost incl. thinking tokens, retries on 408/429/5xx | `sling-agentic-module/src/llm/gemini_provider.py` | The model call |
| `LLMRouter.generate(task_type="vision_extraction", attachments=, response_schema=)` — no fallback, vision guard on both call sites, circuit breaker | `src/llm/router.py` | Routing, budget, breaker |
| `Attachment`, `AttachmentTooLargeError`, `ResponseIncompleteError`, `ProviderInputError` | `src/llm/base.py` | Input + error contract |
| `importCsv` row → `MenuItem` mapping and merge-by-`(restaurantId, name, category)` | `server/src/controllers/menu.controller.js:607` | **Commit path** — extracted into a shared service (§7.2), not copied |
| `ConnectImport` job record + `rollbackImport(importId)` + `MenuItem.dataOrigin.importId` | `models/ConnectImport.js`, `services/connect/ingest.service.js` | Audit trail and undo of created items |
| `parser.service.js` pattern — typed parse result `{ rows, errors }` per file | `services/connect/parser.service.js` | Shape of the extraction result (§6.3) |
| Object storage (R2 → DO Spaces fallback) | `services/storage.service.js` | Keeping source images for review + retry |
| `multer` upload with `fileFilter` + `limits` | `routes/connect.routes.js:30` | Upload middleware |
| `requirePermission`, `req.audit(...)` | `middleware/auth.middleware.js`, `adminAudit.middleware.js` | Access + audit |
| Nav registry | `client/src/config/superadminNav.js` | Not needed — entry lives on `RestaurantDetailPage` |

**Not reusable, recorded so nobody looks:** `brain/inventory/scan` is a Mongo
aggregation, not an image scan. There is no existing path that moves binary
data from Node to the brain.

---

## 4. User flow

1. Superadmin opens **Restaurants → [store] → Menu → Import from photos**.
2. Drops up to 10 files (JPEG / PNG / WebP / HEIC / PDF). The client warns
   (does not block) on images under 1000 px on the short side, using
   `naturalWidth/naturalHeight` before upload.
3. Upload → `202` with a job id. The page polls; each file shows
   `queued → extracting → done | failed` independently.
4. **Review screen** (§8): the extracted draft, grouped by category, beside the
   source page. Low-confidence cells highlighted. Each row marked **New** or
   **Updates existing** against the live catalog.
5. Edit, untick rows, rename/merge categories, retry a failed page.
6. **Commit** → merge into the catalog. Summary: created / updated / skipped.
7. **Undo** on the job page removes the items that commit *created* (§7.3).

---

## 5. Architecture

```
client (superadmin)                 server (Node)                          brain (FastAPI)
───────────────────                 ─────────────                          ───────────────
upload files ──POST──▶ multer(memory) → validate type/size
                       store originals → object storage
                       MenuExtraction{status:'queued'}  ──202──▶
                       per file (concurrency 3):
                         brain.extractMenu({base64, mime}) ──POST──▶ /brain/menu/extract
                                                                      new LLMRouter(budget=$0.50)
                                                                      router.generate("vision_extraction",
                                                                         attachments=[…], response_schema=FLAT)
                                                                      validate + normalise + reassemble
                         ◀──────────────── { pages, items, variants, warnings, usage }
                       write result onto MenuExtraction.files[i]
poll GET ◀────────────
review + edit (client state, autosaved as draft PATCH)
commit ──POST──▶ menuImport.service.upsertMenuItems(mode:'merge')
                 ConnectImport{posSource:'photo'} + dataOrigin.importId on CREATED items only
```

### 5.1 Why one brain call per file, not one per job

- Stays under the 12 MB inline budget without the Files API.
- A failed or unreadable page fails alone; the rest of the menu survives, and
  the operator retries one page.
- Multi-column pages get the model's full attention.
- Cross-page structure (a category that continues onto page 2) is recovered in
  the reassembly step (§6.4), which is where it belongs anyway.

A multi-page **PDF** is one file and one call (flat 258 tokens/page). A PDF over
the byte budget is rejected at upload with "split this PDF or upload page
photos" — not silently truncated.

### 5.2 Binary transport Node → brain

Base64 inside the existing JSON `post()` in `brainClient.js`, one file per
request. Adds `brain.extractMenu` with a **120 s** timeout (same tier as
scan/churn/pulse). No new multipart handling on either side, and the brain
endpoint stays internal (loopback, as every other brain route).

Measured against the budget: 12 MB raw → ~16 MB base64 on the loopback hop.
FastAPI's default body handling accepts this; set an explicit 20 MB request
limit on the route so the ceiling is a decision, not an accident.

### 5.3 Job execution

In-process in Node: the upload handler returns `202` and kicks off an
un-awaited runner (`menuExtraction.runner.js`) that walks the files with
concurrency 3. **Restart safety:** a sweep on boot and every 5 min marks any
file stuck in `extracting` for > 10 min as `failed: 'interrupted'` — the
operator retries it. No partial work is lost because each file's result is
written as it lands.

### 5.4 Router budget — a new instance per job, deliberately

`LLMRouter`'s budget is **per instance** (`_DEFAULT_SESSION_BUDGET_USD`, default
$5, `router.py:113`), and the only live instance is the lazy singleton in
`routes/marketing.py:25`. That singleton's budget is therefore **per process
lifetime**. Reusing it would let extraction work for ~200 stores and then fail
every call with "budget exceeded" until a restart.

The extract route constructs `LLMRouter(session_budget_usd=0.50)` per request
and closes it after. $0.50 is ~20× the per-store estimate (slice §4); hitting
it means something is wrong, and it should fail.

---

## 6. Brain: `POST /brain/menu/extract`

New `src/routes/menu_extract.py` → `src/orchestrator/menu_extract.py`.

### 6.1 Request / response

```jsonc
// request
{ "restaurant_id": "…", "file_index": 0, "mime_type": "image/jpeg",
  "data_b64": "…", "hints": { "currency": "INR", "cuisine": "north_indian" } }

// response 200
{ "page_quality": { "legible": true, "issues": ["multi_column"] },
  "categories": [ { "ref": "c1", "name": "Starters", "source_page": 1 } ],
  "items":      [ { "ref": "i1", "category_ref": "c1", "name": "Paneer Tikka",
                    "description": null, "price": 280, "price_text": "280/-",
                    "is_veg": true, "confidence": 0.93, "source_page": 1 } ],
  "variants":   [ { "item_ref": "i4", "label": "Half", "price": 180 },
                  { "item_ref": "i4", "label": "Full", "price": 320 } ],
  "warnings":   [ { "item_ref": "i7", "code": "price_unreadable" } ],
  "usage":      { "model": "gemini-3.5-flash-lite", "tokens_in": 1032,
                  "tokens_out": 790, "cost_usd": 0.0023 } }
```

### 6.2 Schema — flat with parent refs (slice §9)

Three flat arrays joined by `ref`, not `category → item → variant` nesting. It
sidesteps Gemini's undocumented nesting limit, and keeps per-item `confidence`
simple. Python reassembles the tree. `price_text` preserves exactly what was
printed so the reviewer can see why a price was parsed the way it was.

`is_veg` is asked for explicitly: Indian menus mark it with the green/red dot
symbol, which is legible to a vision model and saves the reviewer a column of
clicks. `null` when there is no mark — never guessed.

### 6.3 Prompt rules (the ones that matter)

- Transcribe, do not invent. An item whose price cannot be read gets
  `price: null` plus a `price_unreadable` warning — **never** a plausible number.
- Read multi-column layouts column by column; a category header governs the
  items beneath it *in its column*.
- Size/portion columns (Half/Full, S/M/L, Regular/Large) become `variants`, not
  separate items.
- Ignore taxes/service-charge footers, phone numbers, addresses, offers.
- Report `page_quality` first — it drives the error path in §9.

### 6.4 Post-processing (deterministic Python, unit-tested without a model)

1. **Referential integrity** — drop variants whose `item_ref` is missing, and
   items whose `category_ref` is missing (→ category `"Uncategorised"`, warned).
2. **Price normalisation** — strip `₹`, `Rs.`, `/-`, commas; reject negatives;
   flag any price > 20× the page median as `price_outlier`.
3. **Variant sanity** — a single variant collapses into `price`; variant keys
   slugified from labels (`half`, `full`) to match `priceVariants[].key`.
4. **Confidence floor** — items under 0.6 get `low_confidence`.
5. **Within-file dedupe** by normalised `(category, name)`.

Cross-file work (a category continuing onto the next page, duplicate items
across photos of the same page) happens in **Node** when results are merged
for review, because only Node sees every file of the job.

---

## 7. Server (Node)

### 7.1 Model — `MenuExtraction`

```js
{ restaurantId, createdBy /* Admin */, status: 'extracting'|'review'|'committed'|'failed'|'undone',
  files: [{ name, mime, size, storageKey, status: 'queued'|'extracting'|'done'|'failed',
            error, result /* §6.1 response */, usage, attempts }],
  draft,                 // reviewer's edited rows — autosaved
  commit: { connectImportId, created, updated, skipped, committedAt, committedBy,
            updatedSnapshots: [{ menuItemId, before }] },
  totals: { costUsd, tokensIn, tokensOut } }
```

A separate collection, not `ConnectImport`: that model's status machine
(`parsing → mapping → ingesting → aggregating`) and `counts` are shaped for POS
exports. A `ConnectImport` is still written **at commit** so the existing undo
and audit tooling apply.

### 7.2 Commit — extract the mapping out of `importCsv`, reuse it

Move the row → payload mapping and the merge loop from `importCsv` into
`services/menuImport.service.js`:

- `buildMenuItemPayload(row, restaurantId)` — today's inline mapping, unchanged
- `upsertMenuItems(restaurantId, rows, { mode, importId })` → `{ created, updated, errors, updatedSnapshots }`

`importCsv` calls it with CSV rows and must behave identically. **`importCsv`
has no tests today**, so a golden-fixture test (CSV in → `MenuItem` documents
out, both modes) is written and passing *before* the code moves. The extraction commit converts reviewed rows to the
same row shape (`name`, `category`, `price`, `description`, `isVeg`, and
`price_small/medium/large` or a generic variants array) and calls the same
function with `mode: 'merge'`. Merge matches on `(restaurantId, name,
category)` exactly as today, so the review screen's New / Updates-existing label
is computed with that same rule.

Generic Half/Full-style variants need one addition to the shared mapping (today
it only knows AC/Non-AC and S/M/L): accept an explicit `priceVariants` array on
the row, `variantType: 'portion'`.

### 7.3 Undo — created items only

`rollbackImport` deletes every `MenuItem` carrying `dataOrigin.importId`. So the
commit stamps `importId` **only on items it created**. Stamping updated items
would make undo delete menu items that existed before the import.

Updated items store their pre-commit values in `commit.updatedSnapshots`; undo
restores them from there. Undo is refused once any created item has an order
against it (deleting it would orphan order lines) — the superadmin edits the
menu by hand instead.

### 7.4 Routes

Under `/api/v1/superadmin`, all `...requirePermission('restaurants')` (decision
§13.1), all `req.audit(...)`:

| Method | Path | |
|---|---|---|
| `POST` | `/restaurants/:id/menu-extractions` | multer memory, ≤ 10 files, ≤ 12 MB each, type allow-list → `202 { id }` |
| `GET` | `/restaurants/:id/menu-extractions/:jobId` | poll + review payload, with live-catalog match per row |
| `POST` | `/restaurants/:id/menu-extractions/:jobId/files/:i/retry` | re-run one file (max 3 attempts) |
| `PATCH` | `/restaurants/:id/menu-extractions/:jobId/draft` | autosave reviewer edits |
| `POST` | `/restaurants/:id/menu-extractions/:jobId/commit` | merge → `{ created, updated, skipped }` |
| `POST` | `/restaurants/:id/menu-extractions/:jobId/undo` | §7.3 |

Commit is idempotent on job status (`review → committed` conditional update):
a double-click commits once.

---

## 8. Review UI

`client/src/pages/superadmin/menuExtraction/` — reached from
`RestaurantDetailPage`; uses the shell's shared table/card/loader components.

- **Split view.** Left: the source page (from storage). Right: that page's rows.
  Selecting a row scrolls to its page. Mobile: tabs instead of split.
- **Rows grouped by category**, editable in place: name, category, price,
  variants, veg flag, description. Include checkbox per row, default ticked
  except rows with `price: null`.
- **Highlighted:** `low_confidence`, `price_unreadable`, `price_outlier`,
  `Uncategorised`. A counter of unresolved warnings sits by the Commit button.
  Commit is not blocked by warnings — the reviewer is the authority — but rows
  with no price cannot be committed ticked.
- **Match column:** New / Updates existing (shows current price → new price).
- **Category tools:** rename, merge two into one (fixes "STARTERS" vs "Starters"
  across pages).
- **Per-file status strip** with retry on failed files and the `page_quality`
  issues shown in plain language.
- **Cost line:** "Extraction cost ₹2.10" from `totals.costUsd` — visible so an
  anomaly gets noticed.

---

## 9. Error handling and limits

| Condition | Where caught | Outcome |
|---|---|---|
| Wrong type / > 12 MB / > 10 files | multer `fileFilter` + `limits` | 400 before anything is stored |
| Low resolution (< 1000 px short side) | client pre-check | Warning; upload allowed — the model decides legibility |
| Illegible (blur, glare, cropped, handwriting) | `page_quality.legible: false` | File marked `failed: 'unreadable'` with the issues listed and a "retake the photo" hint; no items kept from it |
| Multi-column layout | prompt rule + `page_quality.issues` | Extracted normally; issue shown so the reviewer checks category grouping on that page |
| Decorative / unreadable fonts | per-item `confidence` + `price_unreadable` | Rows highlighted; nothing invented |
| Non-Latin script (Hindi, regional) | prompt transcribes as printed | Kept as printed; reviewer may edit (decision §13.3) |
| `AttachmentTooLargeError` | provider, pre-network | `failed: 'too_large'` — split the PDF |
| `ResponseIncompleteError` (truncated / blocked) | provider | `failed: 'incomplete'`, retryable; very dense pages → advise splitting the photo |
| Schema-invalid JSON | brain validation | `failed: 'bad_output'`, retryable |
| 429 quota | provider retries 3× (backoff) | Then `failed: 'rate_limited'`, retryable |
| **402 / credits exhausted** | not in `_RETRYABLE_CODES` — fails fast | `failed: 'provider_unavailable'` — "AI extraction is unavailable; contact engineering". Does **not** fall back (slice §8) |
| Circuit breaker open | router | Same as above, all queued files fail fast |
| Per-job budget ($0.50) exceeded | router | Remaining files `failed: 'budget'`; logged at error level |
| Node restart mid-job | boot/5-min sweep | `failed: 'interrupted'`, retryable |

No failure path writes to `MenuItem`. A job that ends with zero usable items
simply sits in `review` with an empty draft.

---

## 10. Rollout and configuration

- **Server flag** `MENU_EXTRACTION_ENABLED` (env, default off). Off → the upload
  route returns 404 and the entry point is hidden. Stays off until Gemini
  credits are restored and §11's live check passes.
- `GEMINI_API_KEY` already in the brain `.env`. `GEMINI_DEFAULT_MODEL` override
  exists (slice §13) — confirm `gemini-3.5-flash-lite` via `models.list()`
  before switching the flag on.
- Retention: source images in storage under `menu-extractions/<rid>/<jobId>/`,
  deleted 30 days after commit or abandonment (added to the existing
  purge-cron pattern, cf. `selfiePurge.service.js`).
- No DB migration: new collection, and one new enum value `'photo'` on
  `MenuItem.dataOrigin.kind` (§13.2) — additive, existing rows unaffected.
  Commit writes `dataOrigin: { kind: 'photo', importId, importedAt }` on created
  items only (§7.3); updated items keep their existing origin.

---

## 11. Testing

**Brain (no network — stub client, as the slice's tests do):**
1. Post-processing (§6.4) table-driven: prices `"₹ 1,250"`, `"280/-"`, `"Rs.90"`,
   negative, outlier; orphan variant/item refs; single-variant collapse; dedupe.
2. Route builds its own `LLMRouter` with the $0.50 budget — never the
   `marketing.py` singleton (assert on construction).
3. Each error in §9 maps to its `failed` code; `402` is not retried.
4. `TASK_ROUTING` unchanged except by the slice (the slice's regression test
   already guards this).

**Server (node:test / vitest):**
5. `importCsv` golden-fixture test, written first against today's code, still
   passes after the move to `menuImport.service.js` (none exists today).
6. Commit stamps `importId` on created items only; undo deletes those and
   restores `updatedSnapshots`; undo refused when an order references a
   created item.
7. Double commit → one set of writes.
8. Permission: an admin without the chosen permission gets 403; the flag off
   gets 404.
9. Stale-job sweep marks `extracting` > 10 min as `interrupted`.

**Client:** review screen renders warnings, blocks committing ticked no-price
rows, category merge rewrites rows.

**Live (skipped unless `RUN_GEMINI_LIVE=1`; blocked by credits today):** a
fixture set of 5 real menus — single-column, two-column, Half/Full grid, low-res
phone photo, digital PDF — asserting item count within ±10% of a hand count
and cost per file under $0.01. This is the go/no-go for the flag.

---

## 12. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Extraction quality too low to save time | Medium | Mandatory review; live fixture set (§11) is the go/no-go |
| Invented prices | Medium | Prompt rule + `price_text` shown beside every price + no-price rows can't commit ticked |
| Credits stay exhausted | High (today) | Flag off; everything else built and tested against the stub |
| Router singleton budget reused by mistake | Medium | §5.4 + test 2 |
| Undo deletes pre-existing items | Low once built | Created-only `importId` stamping + test 6 |
| `importCsv` regression from the refactor | Low | Golden-fixture test before the move |
| Loopback body size | Low | Explicit 20 MB route limit |

---

## 13. Decisions (resolved in review, 2026-09-29)

1. **Permission — reuse `restaurants`.** No change to `ADMIN_PERMISSIONS` for
   v1 while the feature is superadmin-only and flagged. Add a dedicated
   `menu_import` key if sales admins are to get it without broader store access.
2. **`dataOrigin.kind` — add `'photo'`.** Checked before deciding: every guard
   that skips non-native records (`order.socket.js:648`, `kot.service.js:204`,
   `printer.service.js:1069`, `stockMutator.service.js:147`) reads an **order's**
   origin, never a menu item's. On `MenuItem` the kind is only part of the
   Connect ingest dedupe key alongside `externalItemId`, which photo items never
   carry, so they cannot collide with a POS import. `importCsv`'s merge key
   `(name, category)` ignores kind, so a later CSV import updates photo items
   normally.
3. **Non-Latin menus — keep as printed.** No transliterated field in v1; the
   reviewer can edit names. Revisit if PWA search on such stores proves weak.
4. **Standalone, not behind the onboarding wizard.** Ships as a restaurant-page
   action; the review screen is built as a self-contained component
   (`menuExtraction/ReviewPanel`) so the wizard (follow-on 2 of #8) can embed it.
