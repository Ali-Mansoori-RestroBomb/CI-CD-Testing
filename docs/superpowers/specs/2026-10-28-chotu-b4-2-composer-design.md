# Chotu B4.2 (#208) — Composer: design

> Ticket: Track B B4.2, `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md`:
> "Composer: facts → text. LLM for morning/night/Monday (one call per person), templates for alerts; digit guard falls back to template. Test: any digit not in facts → template; Hinglish/English/Hindi variants."
> PRD (`~/Downloads/Chotu-PRD-v1.pdf`): §8 principles 4 and 8 (few words, real numbers, LLM only phrases; Hinglish default, no emoji), §10.1 touchpoint content, §15 (`services/chotu/composer.js`), §16 (correctness, cost, reliability, brand), Appendix B (sample WhatsApp day).
> Branch `feature/chotu-b4-2-composer`, stacked on B4.1 (`feature/chotu-b4-1-scheduler`, PR #250).
> Written from the spec without a Q&A round (product owner asked to skip questions). Every "builder's call" below is a decision made here, not by the product owner.

## 1. Intent

The composer turns one planned WhatsApp message (from `rules.js` `planDeliveries`) into the text a person reads. It is the last line of defence for PRD principle 4: **every number a person reads comes from a fact, never from a model**. An owner who catches Chotu inventing ₹38,000 when the till says ₹31,000 stops trusting every note after it.

So: the LLM may only *phrase*. Its output passes a digit guard; anything that fails, errors, times out, is over budget, or contains an emoji is replaced by a deterministic template built from the same facts. A template message is always available, so a touchpoint is never lost to the LLM (PRD §16 reliability).

## 2. Goals / non-goals / anti-goals

**Goals**
- `composeMessage(message, ctx)` → text for one person's message of kind `morning | night | monday | alert`.
- Templates for all four kinds in Hinglish, English and Hindi.
- LLM phrasing for `morning`, `monday` (whole message) and `night` (one gentle line only; the rest is template). Alerts are template only.
- Digit guard: LLM text whose digits are not all present in the facts → template.
- At most one LLM call per message (per person per touchpoint), charged to the existing per-restaurant LLM budget.

**Non-goals (other tickets)**
- Sending, delivery stamps, send log (B4.3). Wiring composer into the scheduler handlers (B4.3, together with sending).
- Producing facts or choosing items (sources, B9; `planDeliveries`, B3.1). The composer formats what it is given.
- Inbound replies, the 1–5 parser (B5).
- Per-store renaming of "Chotu" (PRD §8.1 mentions it; no setting exists yet).

**Anti-goals**
- Any digit in a sent message that no fact contains.
- A message with no text because the LLM failed.
- Emoji anywhere (PRD §8.8, §16 brand).
- More than one LLM call for one person's message, or a call when the store's LLM budget is spent.

## 3. Input and output

**Input** — a `planDeliveries` message plus context:

```js
composeMessage(
  { personKey, kind, items: [ /* planDeliveries items */ ] },
  {
    lang: 'hinglish' | 'en' | 'hi',      // the recipient's ChotuPrefs.lang
    audience: 'owner' | 'manager',
    name: string | null,                 // how to address them; null → "boss" (owner) / no name (manager), builder's call
    tz: string,                          // recipient's timezone, for rendering Date facts
    budget: { restaurantId, planTier },  // whose LLM budget is charged
    llm,                                 // injectable; default = claudeClient
    now: Date,
  },
) → Promise<{ text: string, via: 'llm' | 'template', reason: string | null, llmCalls: 0 | 1 }>
```

Each item carries what `ChotuNote` / `planEscalations` already carry: `title?`, `body` (already-worded line from its source, Hinglish/en/hi per `lang`), `facts` (object), `severity?`, `deepLink?`, `outletId`, `kind`. `reason` says why the template was used (`guard_digits`, `guard_emoji`, `guard_link`, `guard_length`, `llm_error`, `llm_timeout`, `budget`, `alert_kind`, `empty_llm`) so B4.3 can log it.

**Builder's call:** the composer does not invent content structure beyond what PRD §10.1 and Appendix B show. Morning facts that need a source (yesterday's sales, best-day, goal pace) arrive as items from B9 sources; until those exist, a morning message is whatever items `planDeliveries` hands it.

## 4. Templates (deterministic, always available)

`services/chotu/composer/templates.js` — one function per kind per language, pure, taking `{ items, audience, name }`. Shapes follow Appendix B. No emoji. Numbers appear only as they appear in item bodies or facts.

- **morning**: greeting line, then the items. One item → one sentence; several → "Aaj dhyaan do:" then numbered lines `1. … 2. …` (list markers are structural, see §5). Deep link of the first item that has one, at the end.
- **night**: the items' bodies (e.g. today's total), then the fixed question. Owner: "Aaj ka din kaisa raha? 1 se 5 bhejo." Manager: "Aaj ka shift kaisa raha? 1 se 5 bhejo." (PRD §10.2). English: "How was today? Reply 1 to 5." / "How was the shift today? Reply 1 to 5." Hindi: "आज का दिन कैसा रहा? 1 से 5 भेजो।" / "आज की शिफ्ट कैसी रही? 1 से 5 भेजो।"
- **monday**: "Is hafte ek kaam:" + the first item (PRD F-06: ONE move), then any remaining items as plain lines.
- **alert**: the item body as-is; several alerts in one bundle → one line each. Deep link appended.

Template text is never digit-guarded (it only repeats source text and fixed wording).

## 5. The digit guard

`services/chotu/composer/digitGuard.js`, pure.

`checkDigits(text, facts, { tz, maxListMarker = 0 }) → { ok: boolean, offending: string[] }`

1. Normalise Devanagari digits (०–९) to ASCII. Any other non-ASCII decimal digit (`\p{Nd}`, e.g. Bengali `৪৫`) left after that is offending.
2. **Strip list markers, and only the ones the caller expects**: line-start `1.`/`1)` up to `maxListMarker` (default 0, so none), and only in order — `1`, then `2`, then `3`. A `38.` at line start, a `3.` past the item count, or a `2.` before any `1.` stays and is checked like any other number. Stripping runs after normalisation, so `१.` counts as a marker. The composer passes `maxListMarker: items.length` only when there is more than one item and the kind is not night; the template property test passes the template's own item count. The fixed night question is never guarded (it is appended by template code after the guard, never generated — see §6). Nothing else is exempt.
3. Extract numeric tokens: maximal runs matching `\d[\d,.:]*\d|\d`, then trim trailing `.`/`,`.
4. Build the **allowed set** from facts (recursively through objects/arrays; keys ignored):
   - number `n`: `String(n)`, en-IN grouping (`38,420`), en-US grouping, rounded integer; thousands as `k` with 0–1 decimals (`38k`, `38.4k`); lakh as `L` with 0–2 decimals (`2.4L`, `2.41L`); crore as `Cr` with 0–2 decimals; percentages pass through as given (`6`, `6.5`). The bare numeric part of each form is what is stored (`38.4`, `2.41`), since the unit letters are not digits.
   - string: every numeric token found in it (so `toldAt: '17:10'` allows `17:10`, `17`, `10`; a body like `"Paneer 600 g bacha"` allows `600`).
   - `Date`: store-local `H:MM`, `HH:MM`, 12-hour `h:MM`, the hour alone (`7` for "7 baje"), day of month.
5. Every token (and, for `a:b` / `a.b` tokens, the whole token) must be in the allowed set. Any miss → `ok: false` with the offending tokens.

The item bodies are included in the facts the guard sees (a body is source text, its digits are facts). **Builder's call.**

Known gaps (accepted, written down): number *words* ("teesri baar", "three") are not digits and pass. Mitigation: the prompt tells the model to write every number as digits exactly as given, and never to add a number. Divisor forms (k / L / Cr) are emitted only once the fact reaches the divisor, so a 600 fact no longer allows a bare 1; they still make small numbers legal on their own (a 38,420 fact allows a bare 38, rounding allows 7 for 6.5, string facts allow each digit run); B9 sources should avoid facts whose fragments read as other counts.

A throw from the guard (e.g. an invalid `tz` with a `Date` fact) is treated as a fail: template, `guard_digits`.

## 6. LLM phrasing

`services/chotu/composer/llm.js` — builds the prompt, calls the model, returns raw text or throws.

- Model: existing `claudeClient` with `AI_MODELS.fast` (PRD §16 "use the cheap model"). No new client, no new env vars.
- **One call per message**, never per item. Timeout 10 s (`AbortSignal.timeout`); handlers must finish well under 15 min (B4.1 stale-claim rule).
- Budget: before the call, `checkAndIncrementBrainBudget(budget.restaurantId, budget.planTier, 'llm')` (PRD §16 "reuse the brain budget"). Not allowed → template, `reason: 'budget'`. A chain owner's roll-up is charged to the **first item's outlet** (builder's call).
- System prompt (static): Chotu's voice (warm teammate, few words, the language asked for, no emoji, no greeting beyond one short line, write every number exactly as given as digits, add no numbers, no lists unless items > 1, plain text, at most N lines). User content: the kind, audience, name, language and the items' bodies + facts as JSON.
- **morning / monday**: the model writes the whole message. Composer appends the deep link.
- **night**: the model writes ONE gentle line (PRD §10.1 "Template + one LLM line"). Composer builds template body + the model's line + the fixed 1–5 question. Only the model's line is guarded.
- Output post-check, in this order: trim; empty → template (`empty_llm`); any emoji (`[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3\uFE0F]`, so keycaps `1️⃣` and flags `🇮🇳` too) → template (`guard_emoji`); any link (`/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|app|net|org|io|co)\b/i`) → template (`guard_link`; the only link in a message is the deep link the composer appends); longer than 600 characters, or a night line with `\r`/`\n` → template (`guard_length`, builder's call); digit guard fails → template (`guard_digits`).
- The facts the digit guard sees for model text are the items' bodies and facts only — **not** their deep links. The model never sees the links, so their digits (ObjectIds, dates) could only excuse invented numbers.
- No items for morning/monday, or no restaurant to charge (neither `budget.restaurantId` nor `items[0].outletId`) → template, `reason: 'budget'`; the budget is not charged and the model is not called.
- Any thrown error → template (`llm_error` / `llm_timeout`). Errors are returned in `reason`, never thrown out of `composeMessage`.

## 7. Structure

```
server/src/services/chotu/composer.js              composeMessage (orchestration)
server/src/services/chotu/composer/templates.js    per-kind, per-language templates
server/src/services/chotu/composer/digitGuard.js   checkDigits + allowedNumbers
server/src/services/chotu/composer/llm.js          prompt + call (llm injectable)
server/src/services/chotu/__tests__/composer*.test.js
```

No DB access, no model changes, no new dependencies. The budget function is injected (default `checkAndIncrementBrainBudget`) so tests never touch Redis.

## 8. Tests

`digitGuard.test.js` (table):
- `Kal ₹38,420` with fact `38420` → ok; `₹38.4k`, `₹38k` → ok; `₹2.41L` with `241000` → ok; `₹39,000` with `38420` → offending `39,000`.
- `Manager ko 17:10 pe bataya tha` with `toldAt: '17:10'` → ok; `17:15` → offending.
- Date fact 19:40 IST → `7:40`, `19:40`, `7 baje` ok; `8 baje` offending.
- List markers `1.` `2.` at line start with `maxListMarker: 2` → ignored; `3.` past the count, `38.`/`45)` with the default, and `2` mid-sentence not in facts → offending.
- Devanagari `३८,४२०` with `38420` → ok; `३९` → offending.
- Body digits count: item body "Paneer 600 g bacha" → `600` ok.

`composer.test.js` (fake llm, fake budget, fixed `now`):
- Alert → template, `llmCalls: 0`, `reason: 'alert_kind'`.
- Morning with valid LLM text → `via: 'llm'`, exactly one llm call.
- Morning LLM adds `₹45,000` not in facts → template, `reason: 'guard_digits'`.
- LLM emoji → template `guard_emoji`; LLM throws → `llm_error`; LLM hangs past timeout → `llm_timeout`; budget denied → `budget` and llm never called; empty → `empty_llm`.
- Night: output = template body + LLM line + fixed question; a digit in the LLM line not in facts → whole night falls back to template (body + template gentle line + question).
- Manager night uses "shift" wording in all three languages.
- Each kind × each language renders a template with no emoji and no digits beyond the facts (run the guard over template output as a property check).
- A chain owner's roll-up charges the first item's outlet.

## 9. Left to the builder
- Exact template wording beyond the fixed lines above (follow Appendix B tone).
- Prompt wording within §6's rules; `max_tokens`.
- Line-count limit per kind.
