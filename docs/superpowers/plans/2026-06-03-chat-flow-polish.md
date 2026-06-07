# Chat Flow Polish — Implementation Plan (3 tiers)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.
> **App:** `finder-pwa/` (mostly); one small brain status-event option. **Branch:** `feat/restaurant-finder-v0`.

**Goal:** Make the concierge chat flow feel continuous + alive — from the home hero into the chat and throughout — matching 2026 AI-chat baselines, tailored to our friendly Gen-Z food-concierge brand (keep bubbles; not a ChatGPT clone).

**Research basis (decided):** View Transitions API (Baseline Oct-2025, zero-dep) for the home→chat morph; AbortController for stop; rAF token-batching; at-bottom scroll formula + IntersectionObserver anchor; visualViewport/dvh for keyboard; Web Speech API for voice. Bubbles retained (brand fit).

**Files (consumer chat):** `src/routes/ConciergeRoute.jsx`, `src/hooks/useConciergeStream.js`, `src/routes/WelcomeRoute.jsx`, `src/components/finder/CinematicWelcome.jsx`, `src/components/finder/ConciergeCard.jsx`, `src/components/finder/ChipRow.jsx`, new `src/lib/voice.js`, `src/lib/conciergeStorage.js`, `src/index.css`. Brain (optional): `src/services/finder/concierge.py` (status event).

> **Order:** Tier 1 first (the "feels alive" core: hook refactor → status/stop/live-input → transition → scroll). Then Tier 2, then Tier 3. Each task: TDD where testable (vitest), `npm run build` clean, commit. The chat is consent-gated (`aiConsentGranted`) — keep that wrapper.

---

## TIER 1 — the "feels alive" core

### Task 1.1: Streaming hook refactor — AbortController + rAF token batching + status
**Files:** `src/hooks/useConciergeStream.js`; Test `src/hooks/useConciergeStream.test.js` (extend/create).

READ the current `useConciergeStream` (the SSE `send({message,history,context}, handlers)` loop — how it reads the stream + dispatches token/card/chips/error/done).

- [ ] **Stop support:** create an `AbortController` per `send`, store in a ref; pass `signal` to the `fetch`. Export a `stop()` that calls `controller.abort()`. In the read loop, break cleanly on abort; in catch, swallow `AbortError` (don't surface as an error). On unmount, abort + release the reader.
- [ ] **rAF token batching:** accumulate incoming token text in a buffer; flush to the `token` handler once per animation frame (`requestAnimationFrame`), not per chunk — one React render/frame. Flush any remainder on done/stop.
- [ ] **Status:** expose `streaming` (already) + a `status` string ('idle'|'sending'|'streaming'|'stopped'|'error'). Set 'sending' immediately on send (before first byte), 'streaming' on first token/card, 'stopped' on abort. (If the brain emits a `status` SSE event — see 1.2 optional — surface its text too.)
- [ ] Tests: mock fetch/stream; assert `stop()` aborts (handler stops receiving), AbortError is swallowed, tokens batch (multiple chunks → flushed). Keep light if the stream mock is heavy — at minimum test stop()/AbortError handling + that `status` transitions.
- [ ] Commit `feat(finder-pwa): concierge stream — stop/abort + rAF token batching + status state`.

### Task 1.2 (optional, small brain): `status` SSE event when searching
**File:** `src/services/finder/concierge.py`. READ the SSE loop. When the turn calls `find_restaurants` (before results), emit `sse_event("status", {"text": "searching for spots…"})`. The PWA shows it. SKIP if it complicates the loop — Tier-1 client-side status (1.3) is sufficient; this just makes it honest ("searching" vs "thinking"). If done, `PYTEST tests/ -k concierge` green; commit `feat(finder): concierge emits a 'searching' status event`.

### Task 1.3: Live input during streaming + Stop button + status cue (UI)
**Files:** `src/routes/ConciergeRoute.jsx`; Test extend.

- [ ] **Live input:** remove `disabled={streaming}` from the chat `<input>` so the user can type while it responds. Keep the send button enabled only when there's input.
- [ ] **Stop button:** while `streaming`, the send `→` button becomes a **Stop ⏹** button that calls the hook's `stop()`. After stop/complete, it reverts to Send.
- [ ] **Status cue (replace the bare "…"):** while a turn is in-flight with no content yet, render a status bubble with a rotating/contextual cue — `status === 'sending'` → "🔍 finding the perfect spot…" / "tasting the options…"; on `'streaming'` keep a subtle blinking caret at the end of the streaming bubble. Use the brain `status` text if present (1.2), else a client cue. A small shimmer/pulse on the placeholder bubble (per research's "queued" state).
- [ ] Commit `feat(finder-pwa): live input + Stop button + real status cue (not a bare …)`.

### Task 1.4: Seamless home→chat transition (View Transitions API)
**Files:** `src/routes/WelcomeRoute.jsx`, `src/components/finder/CinematicWelcome.jsx`, `src/routes/ConciergeRoute.jsx`, `src/index.css`; small `src/lib/viewTransition.js` helper.

READ how WelcomeRoute navigates (`nav('/chat', {state:{initialQuery}})`) + the hero input markup + the chat composer markup.

- [ ] **`startViewTransition` wrapper:** `src/lib/viewTransition.js` → `withViewTransition(fn)` = `document.startViewTransition ? document.startViewTransition(fn) : fn()` (graceful fallback). Wrap the home→chat `navigate` in it (the hero submit). (react-router doesn't need its built-in flag if we wrap the navigate call directly.)
- [ ] **Shared element morph:** give the home hero input and the chat composer the SAME `style={{ viewTransitionName: 'concierge-input' }}` so the hero box visually MORPHS into the chat composer across the navigation. (Only one element with a given name can be visible at a time — fine across a route change.)
- [ ] **Message enter:** CSS keyframe (`@keyframes msgIn { from {opacity:0; transform: translateY(6px)} to {opacity:1} }`) on new message bubbles + the first assistant turn, ~180ms — so messages slide in rather than pop.
- [ ] **Fallback:** if `startViewTransition` is absent (older browser), the navigate still works (no morph). Test the helper's fallback branch.
- [ ] Commit `feat(finder-pwa): seamless home→chat morph (View Transitions API) + message enter`.

### Task 1.5: Smart auto-scroll + "↓ latest" pill
**Files:** `src/routes/ConciergeRoute.jsx`; small hook `src/hooks/useStickToBottom.js`; `src/index.css`.

READ the current scroll (`endRef.current?.scrollIntoView` on every `msgs` change).

- [ ] **At-bottom discipline:** track `isAtBottom` via the scroll container: `scrollTop + clientHeight >= scrollHeight - 80`. Auto-scroll to bottom on new content ONLY when `isAtBottom` (so a user reading scroll-up isn't yanked). Add `overflow-anchor: auto` on the message list as a backstop.
- [ ] **"↓ latest" pill:** when NOT at bottom and new content arrives, show a floating "↓ latest" pill (bottom-center) that scrolls to bottom on tap; hide when at bottom. (IntersectionObserver on the end anchor, or the scroll formula.)
- [ ] Commit `feat(finder-pwa): smart auto-scroll (no yank on scroll-up) + ↓latest pill`.

---

## TIER 2 — value, medium effort

### Task 2.1: Rich empty-state (time-aware greeting + starter prompts)
**Files:** `src/routes/ConciergeRoute.jsx`; maybe `src/components/finder/StarterPrompts.jsx`.
- [ ] When the chat opens with NO initial query and no messages yet (or just the greeting), render a **time-aware greeting** (`new Date().getHours()` → "Hungry this evening?" / "Late-night cravings?" / "Brunch o'clock?") + 3-4 **tappable starter prompt cards** ("romantic dinner in Bandra", "cheap eats near me", "best biryani", "rooftop drinks") → tapping sends it. (Pre-fill from the user's vibe profile if present — nice-to-have.) Hide once the conversation starts.
- [ ] Commit `feat(finder-pwa): rich chat empty-state — time-aware greeting + starter prompts`.

### Task 2.2: "👎 not this / show me others" on the pick card (+ first-party signal)
**Files:** `src/components/finder/ConciergeCard.jsx`, `src/routes/ConciergeRoute.jsx`.
- [ ] On the pick card, add a subtle **"👎 not this → show others"** action. Tapping sends a refinement message to the concierge (e.g. "show me other options, not <name>") so it re-picks, AND fires `track('concierge_reject', {slug})`. (If logged-in / a finder_feedback path exists, record a negative signal — reuse the existing feedback API if present; else just track. Keep it anonymous-safe.)
- [ ] Optional: a "👍 love it" that fires positive track/feedback. Keep minimal.
- [ ] Commit `feat(finder-pwa): card 'not this / show others' refinement + reject signal`.

### Task 2.3: Voice input in the chat composer
**Files:** `src/lib/voice.js`, `src/routes/ConciergeRoute.jsx`.
- [ ] `src/lib/voice.js` — wrap Web Speech API (`window.SpeechRecognition || webkitSpeechRecognition`): `startDictation(onResult, onEnd)` returns a stop fn; resolves transcripts; no-op (returns null) when unsupported. lang `en-IN`.
- [ ] Add a **mic button** to the chat composer (mirror the home hero's mic if it has one). Tapping starts dictation → fills the input with the transcript → user can edit/send. Visual "listening" state. Hidden when unsupported.
- [ ] Commit `feat(finder-pwa): voice input (Web Speech API) in the chat composer`.

### Task 2.4: Specific error states + one-tap retry
**Files:** `src/routes/ConciergeRoute.jsx`, `src/hooks/useConciergeStream.js`.
- [ ] Map errors to specific, friendly copy (network → "Lost connection — tap to retry"; rate/budget → the degraded message; generic → a clear fallback). The error bubble carries a **"↻ retry"** that resends the last user turn. Never a bare "Something went wrong".
- [ ] Commit `feat(finder-pwa): specific concierge errors + one-tap retry`.

---

## TIER 3 — polish / depth

### Task 3.1: Conversation persistence (survive refresh)
**Files:** `src/lib/conciergeStorage.js`, `src/routes/ConciergeRoute.jsx`.
- [ ] Persist the `msgs` (and the session id) to localStorage (keyed per device, cap last ~20 turns + cards-as-slugs to keep it small) on change (debounced). On mount, restore so a refresh doesn't nuke the conversation. A "🗑 new chat" clears it. (Backend `finder_sessions` exists 7d TTL — localStorage is enough for the PWA; don't over-build a server restore.)
- [ ] Respect consent (don't persist if analytics/ai consent revoked — keep it minimal/local-only anyway).
- [ ] Commit `feat(finder-pwa): persist the concierge conversation across refresh (+ new chat)`.

### Task 3.2: Mobile keyboard composer (visualViewport) + header polish
**Files:** `src/routes/ConciergeRoute.jsx`, `src/index.css`, small `src/hooks/useViewportKeyboard.js`.
- [ ] **Composer rises with keyboard:** `useViewportKeyboard` reads `window.visualViewport` (resize/scroll) → sets a `--kb-inset` CSS var = `innerHeight - visualViewport.height - offsetTop` (0 when no keyboard). The composer/`stage` uses it (`padding-bottom` or translate) so the input sits above the keyboard without the layout jumping. Keep `safe-area-inset-bottom`. We already use `h-[100dvh]` (good). Graceful when `visualViewport` absent.
- [ ] **Header polish:** add a subtle back/"new chat" affordance to the chat header (currently just a sticker) — a small ← (to home) + the 🗑 new-chat (from 3.1). Keep on-brand + minimal.
- [ ] Commit `feat(finder-pwa): composer rises with keyboard (visualViewport) + chat header back/new-chat`.

---

## Final: verification
- `npm run build` clean; `npm run test:run` green (don't break the existing ~116; add light tests for the hook stop/batching, the viewTransition fallback, voice unsupported→null, scroll at-bottom formula).
- **Manual (phone + desktop):** home hero → submit → MORPHS into chat (supported browsers); status cue shows "searching…" then streams with a caret; you can type + Stop mid-stream; scroll-up doesn't yank, "↓latest" appears; empty chat shows greeting + starters; "not this" re-picks; voice fills input; refresh restores the chat; keyboard pushes the composer up cleanly; errors are specific + retryable.
- Graceful degradation everywhere (View Transitions / SpeechRecognition / visualViewport absent → still works).

## Self-review notes
- **Bubbles kept** (brand fit) — we are NOT adopting the "full-width tool" look; we're a friendly food concierge.
- **Tier 1 = the core** ("feels alive"): status cues, live-input+stop, the morph, smart scroll. Build first.
- **View Transitions API** (zero-dep, Baseline) over Framer Motion — keeps bundle small; graceful fallback.
- **The "not this" signal (2.2)** doubles as ranking signal + the contribute loop — high value for a recommendation product.
- Chat stays **consent-gated**; persistence is local-only + minimal (DPDP-clean).
- Honest: chat polish ≠ answer quality — the answers still need v7 enrichment to be sharp (separate track).
