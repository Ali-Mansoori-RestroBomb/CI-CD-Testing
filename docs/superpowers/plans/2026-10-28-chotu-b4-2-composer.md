# Chotu B4.2 Composer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn one planned Chotu WhatsApp message into text: templates always, LLM phrasing for morning/monday/night-line, with a digit guard that falls back to the template.

**Architecture:** Three pure modules (`digitGuard.js`, `templates.js`, `llm.js` with an injectable client) under `services/chotu/composer/`, orchestrated by `services/chotu/composer.js` `composeMessage`. No DB, no new dependencies; the LLM budget function is injected.

**Tech Stack:** Node ES modules, `@anthropic-ai/sdk` via existing `services/claudeClient.js`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-10-28-chotu-b4-2-composer-design.md` (section numbers below refer to it).

Worktree `~/Desktop/restrobomb.worktrees/chotu-b4-2`, branch `feature/chotu-b4-2-composer`. Paths relative to `server/`. Run tests with `node --test --test-force-exit <files>`.

## Global Constraints

- Kinds: `morning | night | monday | alert`. Languages: `hinglish | en | hi` (`NOTE_LANGS` from `models/ChotuNote.js`); unknown/missing → `hinglish`.
- No emoji in any output (`/\p{Extended_Pictographic}/u` must never match).
- Alerts never call the LLM. Morning/monday: LLM writes the whole message. Night: LLM writes ONE line; template body + that line + fixed question.
- Fixed night questions — owner: hinglish `Aaj ka din kaisa raha? 1 se 5 bhejo.`, en `How was today? Reply 1 to 5.`, hi `आज का दिन कैसा रहा? 1 से 5 भेजो।`; manager: hinglish `Aaj ka shift kaisa raha? 1 se 5 bhejo.`, en `How was the shift today? Reply 1 to 5.`, hi `आज की शिफ्ट कैसी रही? 1 से 5 भेजो।`
- Monday template opens `Is hafte ek kaam:` (hinglish) / `One thing this week:` (en) / `इस हफ्ते एक काम:` (hi). Morning multi-item list header `Aaj dhyaan do:` / `Today, watch:` / `आज ध्यान दो:`.
- Model `AI_MODELS.fast` from `services/claudeClient.js`; per-call timeout 10 000 ms; at most one LLM call per `composeMessage`.
- Budget: `checkAndIncrementBrainBudget(restaurantId, planTier, 'llm')` from `services/brainBudget.js`, injected; charged to the first item's outlet.
- Template-fallback reasons: `alert_kind | budget | llm_error | llm_timeout | empty_llm | guard_emoji | guard_digits | guard_length`; length limit 600 characters.
- `composeMessage` never throws for LLM/budget failures.

## Review Focus

1. **Facts with null/undefined/nested arrays** — guard must not crash and must collect numbers from nested values. Test in Task 1.
2. **Deep links and ids inside facts or bodies** (e.g. `restrobomb.app/c/x7k`) — echoed by the LLM must not trip the guard when they appear in facts/bodies. Test in Task 1.
3. **Missing or unknown `lang`** (`null`, `'fr'`) — renders Hinglish, never `undefined`. Tests in Task 2 and Task 4.
4. **Item with empty body or no facts** — no `undefined`/`null` text in output. Test in Task 2.
5. **Large bundle** (10 alert items) — every item rendered once, deep links not duplicated. Test in Task 2.

---

### Task 1: Digit guard

**Files:**
- Create: `src/services/chotu/composer/digitGuard.js`
- Test: `src/services/chotu/__tests__/digitGuard.test.js`

**Interfaces:**
- Produces: `allowedNumbers(facts: any, { tz: string }) → Set<string>`; `checkDigits(text: string, facts: any, { tz: string }) → { ok: boolean, offending: string[] }`. Facts may be any JSON-ish value plus `Date`s; keys are ignored, values walked recursively.

- [ ] **Step 1: Write failing table tests** (spec §5 and §8), IST:
  - `Kal ₹38,420` / `₹38.4k` / `₹38k` with `{ sales: 38420 }` → ok; `₹39,000` → offending `['39,000']`.
  - `₹2.41L` and `₹2.4L` with `{ week: 241000 }` → ok.
  - `Manager ko 17:10 pe bataya tha` with `{ toldAt: '17:10' }` → ok; `17:15` → offending.
  - Date fact `2026-10-27T14:10:00Z` (19:40 IST): `7:40`, `19:40`, `7 baje` ok; `8 baje` → offending `['8']`.
  - `"Aaj dhyaan do:\n1. Paneer\n2. Regulars"` with `{}` → ok (line-start markers stripped); `"Paneer 2 baar"` with `{}` → offending `['2']`.
  - Devanagari `३८,४२०` with `{ s: 38420 }` → ok; `३९` → offending.
  - Body string fact `'Paneer 600 g bacha'` → `600` ok.
  - Review Focus 1: `{ a: null, b: undefined, c: [{ d: [12] }] }` → `12` ok, no throw.
  - Review Focus 2: fact `'restrobomb.app/c/x7k'`, text containing `restrobomb.app/c/x7k` → ok.
  - `6% kam` with `{ pct: 6 }` → ok; `6.5%` with `{ pct: 6.5 }` → ok.
- [ ] **Step 2:** `node --test --test-force-exit src/services/chotu/__tests__/digitGuard.test.js` → FAIL (module not found).
- [ ] **Step 3:** Implement per spec §5 steps 1–5. Number forms: `String(n)`, `Math.round(n)`, en-IN and en-US grouping, `k` 0–1 decimals, `L` 0–2 decimals, `Cr` 0–2 decimals (store the numeric part only; also store with trailing zeros trimmed). Dates via `localParts`/`Intl` in `tz` (reuse `services/chotu/clock.js` `localParts`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(chotu): digit guard — no number a fact does not hold (B4.2, #208)`.

### Task 2: Templates

**Files:**
- Create: `src/services/chotu/composer/templates.js`
- Test: `src/services/chotu/__tests__/composerTemplates.test.js`

**Interfaces:**
- Consumes: `checkDigits` (Task 1) in tests only.
- Produces: `NIGHT_QUESTION: { owner: Record<lang,string>, manager: Record<lang,string> }`; `renderTemplate({ kind, lang, audience, name, items }) → string` (whole message incl. deep link and, for night, the template gentle line + question); `nightBody({ lang, items }) → string` and `nightGentleLine({ lang, audience }) → string` (used by Task 4 to splice the LLM line); `pickLang(lang) → 'hinglish'|'en'|'hi'`.

- [ ] **Step 1: Write failing tests:**
  - For every kind × lang × audience: output non-empty, no emoji, `checkDigits(output minus NIGHT_QUESTION, items' bodies+facts)` ok.
  - Morning, 1 item → no `Aaj dhyaan do:`; 2 items → header + lines starting `1. ` and `2. `; deep link of first item with one appended once.
  - Night owner hinglish ends with `Aaj ka din kaisa raha? 1 se 5 bhejo.`; manager en ends with `How was the shift today? Reply 1 to 5.`.
  - Monday hinglish starts with `Is hafte ek kaam:` and the first item body follows it.
  - Alert, 2 items → two lines, each body once.
  - Review Focus 3: `lang: null` and `'fr'` → identical to `'hinglish'`.
  - Review Focus 4: item `{ body: '', facts: undefined }` → output contains no `undefined`/`null`.
  - Review Focus 5: 10 alert items, each with the same deepLink → 10 body lines, link appears once.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Owner greeting: `Good morning ${name || 'boss'}.` (hinglish/en), `सुप्रभात ${name || 'बॉस'}।` (hi); manager greeting omits the name when null. Gentle night line (template) per lang, digit-free (e.g. `Kal subah baat karte hain.`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(chotu): message templates for morning, night, Monday and alerts (B4.2, #208)`.

### Task 3: LLM phrasing call

**Files:**
- Create: `src/services/chotu/composer/llm.js`
- Test: `src/services/chotu/__tests__/composerLlm.test.js`

**Interfaces:**
- Produces: `CHOTU_SYSTEM_PROMPT: string`; `phrase({ kind: 'morning'|'monday'|'night', lang, audience, name, items }, { llm = claudeClient, timeoutMs = 10000 } = {}) → Promise<string>` — returns the trimmed text of the first text block; throws `Error` with `code: 'llm_timeout'` on timeout, rethrows other errors.

- [ ] **Step 1: Write failing tests** with a fake `llm.messages.create(params, options)` recorder:
  - Called exactly once with `model: AI_MODELS.fast`, `system: CHOTU_SYSTEM_PROMPT`, a single user message whose content is JSON containing `kind`, `lang`, `audience`, `name`, each item's `body` and `facts`.
  - `options.timeout === 10000` (SDK request option).
  - Night request asks for ONE line (user content includes `"mode":"one_line"`); morning/monday `"mode":"message"`.
  - `CHOTU_SYSTEM_PROMPT` mentions: no emoji, write numbers exactly as given as digits, add no numbers, reply in the requested language.
  - Fake throws `APIConnectionTimeoutError`-shaped error (`name: 'APIConnectionTimeoutError'`) → `phrase` rejects with `code: 'llm_timeout'`; other error → rejects with that error.
  - Response `{ content: [{ type: 'text', text: '  hi  ' }] }` → `'hi'`; no text block → `''`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Load the `claude-api` skill before writing the SDK call to confirm the request-option name for timeouts and the timeout error class in `@anthropic-ai/sdk@^0.74`. `max_tokens` builder's choice (≤ 400).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(chotu): one phrasing call per message, cheap model, 10 s cap (B4.2, #208)`.

### Task 4: `composeMessage`

**Files:**
- Create: `src/services/chotu/composer.js`
- Test: `src/services/chotu/__tests__/composer.test.js`

**Interfaces:**
- Consumes: Task 1 `checkDigits`; Task 2 `renderTemplate`, `nightBody`, `nightGentleLine`, `NIGHT_QUESTION`, `pickLang`; Task 3 `phrase`; `checkAndIncrementBrainBudget`.
- Produces: `composeMessage(message: { personKey, kind, items }, ctx: { lang, audience, name, tz, budget: { restaurantId, planTier }, llm?, checkBudget?, now }) → Promise<{ text, via: 'llm'|'template', reason: string|null, llmCalls: 0|1 }>`. `checkBudget` defaults to `checkAndIncrementBrainBudget`; `budget.restaurantId` defaults to the first item's `outletId` when absent.

Flow: alert → template (`alert_kind`). Else budget check → denied: template (`budget`), llm not called. Else `phrase` once; map errors to `llm_timeout`/`llm_error`; empty → `empty_llm`; emoji → `guard_emoji`; length > 600 → `guard_length`; `checkDigits(llmText, { items: bodies+facts+deepLinks })` fails → `guard_digits`. Morning/monday success: llm text + first deep link. Night success: `nightBody + '\n' + llmLine + '\n' + NIGHT_QUESTION[audience][lang]`. Any template fallback for night: `renderTemplate` (template gentle line).

- [ ] **Step 1: Write failing tests** (spec §8 composer list) with fake llm and fake `checkBudget`:
  - alert → `{ via: 'template', reason: 'alert_kind', llmCalls: 0 }`, fake llm never called, budget never checked.
  - morning valid llm text (digits from facts) → `via: 'llm'`, `llmCalls: 1`, deep link appended.
  - llm adds `₹45,000` not in facts → template, `guard_digits`.
  - emoji → `guard_emoji`; throws → `llm_error`; timeout error code → `llm_timeout`; budget `{ allowed: false }` → `budget` and llm not called; `''` → `empty_llm`; 601 chars → `guard_length`.
  - Night success → text ends with the owner hinglish question, contains the template body and the llm line; night llm line with stray digit → template night.
  - Manager night en → ends `How was the shift today? Reply 1 to 5.`.
  - Budget charged to `items[0].outletId` when `ctx.budget.restaurantId` is absent (assert the fake's argument).
  - Review Focus 3: `lang: 'fr'` → hinglish template/question.
  - Never throws: fake `checkBudget` that throws → template, `reason: 'budget'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement per Flow.
- [ ] **Step 4:** Run `composer*.test.js digitGuard.test.js`, then full `node --test --test-force-exit src/services/chotu/__tests__/*.test.js src/models/chotu*.test.js src/routes/chotu*.test.js` (baseline 505) → all pass.
- [ ] **Step 5:** Commit `feat(chotu): composer — facts to text, template when the model strays (B4.2, #208)`.
