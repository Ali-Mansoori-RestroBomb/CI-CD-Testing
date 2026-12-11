# Restaurant Finder — B3 Group Decision — Design

**Date:** 2026-06-02 · **Status:** approved (brainstorm) → writing-plans next
**Builds on:** the existing recommend engine (`services/finder/orchestrator.py` — `build_base_filter`, `score_candidates`), session infra (`services/finder/session.py`), finder routes (`routes/finder.py`), the PWA finder app (`finder-pwa/src/`), and the v6 enrichment fields (`dietary_nuance`, `allergen_signals`).

## Goal

Let a group of friends jointly decide where to eat. One person creates a group, shares a 6-char WhatsApp link; friends tap in, each adds their constraints in ~10 seconds; the engine **intersects everyone's hard constraints and ranks by consensus** to return 3 picks that work for the whole table; the creator locks it (with optional voting) and the app drafts a WhatsApp "let's go" message. **Every use forces 4–6 app opens → the viral growth loop** (roadmap B3, "the #1 product unlock").

## Why now / why it's mostly reuse

The recommend engine already does exactly what group-matching needs: `build_base_filter` applies hard constraints (area, budget, dietary, seating, bar) and `score_candidates` does soft ranking. A group is just **one composed query** = the union of members' hard constraints + a consensus-weighted soft score. The hard work is the **constraint-merge rule + the group UX/state**, not new ranking.

## Locked product decisions (brainstorm, 2026-06-02)

- **Decision flow:** smart pick + optional vote. Engine returns 3 picks satisfying everyone; #1 is the suggested default; members CAN tap-vote to override; highest vote wins; works even if some never vote.
- **Solve is creator-only:** only the group creator can trigger "find our spot" (members join + add prefs; the creator decides when everyone's in).
- **Conflict handling:** honest + name the blocker. When no place satisfies everyone, say so, name the clash, offer to relax the softest constraint, re-solve.
- **Dietary + allergens:** dietary is HARD (union of all members'); allergens HARD-AVOID flagged places + show a "confirm with staff" note (our allergen signal is LLM-inferred, not certified).
- **Login:** never required to create/join/vote (keep the viral funnel friction-free). The **creator is softly nudged** to sign in (gets ownership + their saved "Plate" prefs auto-filled); login is also offered as the **post-decision save-hook**. (No login gates any group action.)
- **Username on join:** every joiner provides a username; if blank, auto-generate a friendly food-themed handle so everyone is identifiable in the member list, votes, and the WhatsApp draft.

## Constraint merge — the heart

Compose all members' inputs into one effective query, then reuse the engine.

**HARD constraints (every surviving venue must pass ALL):**
- **dietary** = **union** of every member's `dietary_strict` (1 Jain + 1 vegan ⇒ the venue's `attributes.dietary_nuance` must satisfy both; this is the existing `{"attributes.dietary_nuance": {"$all": [...]}}` filter with the unioned list).
- **allergens** = **avoid** any venue whose `attributes.allergen_signals` intersects ANY member's declared allergens (`{"attributes.allergen_signals": {"$nin": [...member allergens...]}}`), and surface a "confirm with staff" flag on the picks. Relaxable (it's inference) if it empties the pool — degrade to flag-only with a clear note.
- **budget ceiling** = **min** of members' `budgetMax` (most inclusive — nobody is priced out; a cheaper place never excludes a richer member). Applied as the existing budget-ceiling filter.
- **area** = the group's single area (creator-set). Never relaxed (same as today).

**SOFT (ranking):** each candidate scored by **how many members it pleases** — consensus-weighted over members' `mood` / `occasion` / cuisine. Reuse `score_candidates`; the group's effective soft signals = the multiset of members' soft prefs, and a candidate's score rises with the count of members whose mood/occasion it matches. (Implementation: build a synthetic `StructuredQuery` carrying the unioned hard constraints + a merged soft-signal set, run it through the normal pipeline; optionally post-weight by per-member match count.)

**Result:** a **ranked shortlist of ~9** venues (not just 3) that satisfy the whole table — `solve` stores the full shortlist; the UI shows the top 3 and reveals the rest on demand (see "Browsing more options"). Each pick is tagged with a per-member "works for you / heads-up" badge.

## Browsing more options ("show me more")

The engine ranks ALL surviving venues, so "more" is free — no re-compute.
- `solve` stores `solved.pickSlugs` = the top **~9** ranked survivors (3 pages of 3).
- The group screen shows the **top 3** with a **"show more options"** button that reveals the next 3, then the next 3, up to the stored shortlist. Pure client-side reveal (the GET already returns the shortlist).
- **Anyone** can browse more (viewing is harmless); **votes are valid on ANY shortlisted slug** (a member can vote for #5). Solve/decide stay creator-only.
- **If the whole shortlist is rejected** ("none of these"), route into the relax flow: offer to widen the area or relax the softest constraint → creator re-solves (reuses the blocker machinery). Never a dead end at 3.

## Conflict resolution (zero survivors)

When `build_base_filter` (with the unioned hard constraints) yields nothing:
1. Identify the **binding constraints** — re-run dropping one hard constraint at a time (allergen-avoid first, then dietary, then budget) to find which single relaxation unblocks the pool.
2. Return a `blocker` object: `{ reason: "no place satisfies both Jain food and a bar", relaxable: "bar", wouldYield: N }`.
3. UI shows the honest message + a "relax X and try again" button → `solve` re-runs without that constraint. Never silently violate a stated need.

## Changing preferences mid-flow

A member may change **their own** prefs (dietary/allergens/budget/mood) anytime — keyed on deviceId, never anyone else's. Behavior depends on stage:
- **Collecting (before solve):** `join` is idempotent on deviceId → just **updates that member's prefs live**; the member list reflects it. Nothing computed yet.
- **Solved (picks shown):** the picks were computed on the OLD constraints → now **stale**. Set `solved.stale = true` and surface *"<username> changed their prefs — re-find the spot?"* nudging the **creator to re-solve**. Old picks stay visible (marked stale); on re-solve, **votes reset**. Same mechanism as a late join (the existing "N joined after the pick — re-solve?" nudge).
- **Decided (locked):** changing prefs requires the creator to **reopen** (below).

Since only the creator can `solve`, a prefs change can never silently re-pick — it always surfaces as a creator nudge. This keeps the creator in control while letting anyone adjust.

## Reopen after decided + member nudges

The creator gets a **"reopen / decide again"** action after a group is `decided`: transitions `status` back to `solved` (or `collecting` if they want to re-gather), **resets `votes`**, and lets them re-solve with current members + prefs. Non-creator → 403. (A fresh `decide` re-locks it.)

**Member nudges:** since solve/decide/reopen are creator-only, any member can **request** one — a lightweight nudge the creator sees as a badge (*"2 friends want to reopen"*, *"<username> wants a re-find"*). A member taps "ask <creator> to reopen / re-find" → `POST /nudge {type: reopen|resolve}` accumulates into `pendingRequests`; the creator's corresponding action (reopen/solve) clears it. This keeps the creator in control while giving members a voice without leaving the app. (Generalizes the prefs-change/late-join nudges.)

## In-group chat — REAL-TIME (Node Socket.IO)

A real-time message thread on the group screen so the table coordinates **in-app** instead of bouncing to WhatsApp and back (keeping users in the finder is the whole point of the B3 loop). Real-time via the platform's **existing Node Socket.IO** (Redis adapter, rooms — the same layer the customer/kitchen apps use; there's already a no-auth `customerNs` namespace precedent).

- **Data:** `messages: [{deviceId, username, text (≤500 chars), ts}]` persisted on the group doc (shared Mongo), TTL'd with the group (24h), capped at the last ~100 — so late joiners load history.
- **Transport:** clients connect to Node Socket.IO and join room `group:<shortCode>`. Sending a message emits a socket event → Node validates (member? length?) → **persists to Mongo + broadcasts to the room instantly.** No polling for chat.
- **Username** attached to each message (same handle as the member list/votes).

## Real-time layer (Node Socket.IO) — architecture

Clean split: **Node owns the real-time transport; the brain owns the decision logic + authoritative state.** They share MongoDB.

- **New handler** `server/src/sockets/finder.socket.js` mounted in `server.js` (mirrors the no-auth `customerNs` pattern). Unauthenticated; identity = `deviceId` (+ membership checked against Mongo). Room = `group:<shortCode>`.
- **Socket events:**
  - `group:join {shortCode, deviceId}` → `socket.join('group:'+shortCode)` (+ optional presence broadcast).
  - `group:send {shortCode, deviceId, username, text}` → Node verifies membership + length, appends to `finder_groups.messages` (cap ~100), broadcasts `group:message {username, text, ts}` to the room. **Real-time chat.**
  - `group:touch {shortCode}` → Node broadcasts `group:updated {shortCode}` to the room. The acting client emits this **after** a successful brain HTTP mutation (join/solve/vote/decide/nudge/reopen); other clients re-fetch `GET /finder/group/:code` (brain = source of truth). This makes the member list / picks / votes feel live too, **with no brain→Node bridge** (the acting client relays the signal).
- **Fallback:** the group screen keeps a slow (~10s) `GET` poll as a safety net if the socket drops; chat degrades to that interval only when disconnected. Socket reconnection handled by socket.io-client.
- **Why this split:** the brain stays HTTP-only (no new Redis/WS deps); Node's mature Socket.IO (reconnect, rooms, Redis-adapter scaling) carries the real-time load; state stays authoritative in one place (brain/Mongo).

## Data model — Mongo `finder_groups` (TTL 24h)

```
{
  groupId: ObjectId,
  shortCode: "XXX-YYY",          // 6-char, Crockford base32 (no 0/O/1/I/L), URL-safe
  creatorDeviceId: str,
  area: str,
  occasion: str | null,          // date/friends/family/celebration/...
  members: [
    {
      deviceId: str,
      username: str,             // provided OR auto-generated (always populated)
      dietary: [str],            // dietary_nuance vocab subset
      allergens: [str],          // allergen vocab subset (nuts/dairy/...)
      budgetMax: int | null,     // per-head ceiling
      mood: [str],               // good_for_mood / occasion-ish soft prefs
      joinedAt: datetime
    }
  ],
  solved: {                      // null until creator solves
    pickSlugs: [str],            // ranked shortlist (~9); UI shows top 3 + "show more"
    blocker: { reason, relaxable, wouldYield } | null,
    relaxedConstraints: [str],   // what was dropped to get a result
    stale: bool,                 // true when a member's prefs/late-join changed after this solve
    solvedAt: datetime
  } | null,
  votes: { <deviceId>: <slug> }, // one vote per member
  pendingRequests: {             // member nudges to the creator (cleared on action)
    reopen: [str],               // usernames who asked to reopen
    resolve: [str]               // usernames who asked to re-find / re-solve
  },
  messages: [                    // in-group chat (last ~100, TTL'd with group)
    { deviceId: str, username: str, text: str, ts: datetime }
  ],
  status: "collecting" | "solved" | "decided",
  finalPick: str | null,         // slug, when decided
  createdAt: datetime,
  expiresAt: datetime            // createdAt + 24h; Mongo TTL index
}
```
Indexes: unique `shortCode`; TTL on `expiresAt`.

## Endpoints — `/finder/group/*` (reuse `_db()`, `X-Finder-Device-Id` header, mounted in `routes/finder.py`)

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/finder/group` | creator | Create `{area, occasion, creatorPrefs:{username,dietary,allergens,budgetMax,mood}}` → `{groupId, shortCode}`. Creator is auto-added as member 0. |
| GET | `/finder/group/{shortCode}` | anyone | Group state (members list, solved picks, votes, status) — PWA polls (~3s) for live member arrivals. |
| POST | `/finder/group/{shortCode}/join` | member | Add member `{username?, dietary, allergens, budgetMax, mood}`. Blank username → auto-generate. Idempotent on deviceId (re-join updates that member's prefs). 403 if group `decided`/expired; cap ~8 members. |
| POST | `/finder/group/{shortCode}/solve` | **creator only** | Compute picks from current members → write `solved`. Re-runnable (e.g. after a relax). `403` if caller ≠ `creatorDeviceId`. Accepts optional `relax:[constraint]`. |
| POST | `/finder/group/{shortCode}/vote` | member | `{slug}` → set `votes[deviceId]=slug`. Only among `solved.pickSlugs`. |
| POST | `/finder/group/{shortCode}/decide` | creator | Lock `finalPick` (highest vote, tie → suggested #1) → `status=decided`; returns the WhatsApp "let's go" draft (reuse the existing `_booking_urls` + share-text pattern). |
| POST | `/finder/group/{shortCode}/reopen` | **creator only** | From `decided` → back to `solved`; reset `votes`; clear `pendingRequests.reopen`; allow re-solve. 403 if caller ≠ creator. |
| POST | `/finder/group/{shortCode}/nudge` | member | `{type: reopen\|resolve}` → add caller's username to `pendingRequests[type]` (creator-visible badge). |

**Chat is NOT an HTTP endpoint** — it's the `group:send` Socket.IO event on the Node server (real-time). The brain's `GET` returns the persisted `messages` history (for initial load / late joiners). After any state-mutating HTTP call, the acting client emits `group:touch` so others live-refresh.

**Vote validity:** a vote is accepted for any slug in `solved.pickSlugs` (the full ~9 shortlist, not only the top 3), so votes on "show more" picks count.

All write endpoints log a first-party event (`group_created/joined/solved/voted/decided`) via the existing `/finder/events` pathway.

## Username generation

`username_or_generate(provided, existing_usernames) -> str`: if `provided` non-blank → trim + cap length + basic sanitize; else pick a friendly food-themed handle from an adjective × noun word list (e.g. "Hungry Tiger", "Chai Lover", "Spicy Dosa"), ensuring uniqueness within the group (append a digit on collision). Pure + testable (inject the random pick / use the member index as seed so tests are deterministic).

## PWA — `finder-pwa/src/`

- **Routes:** `/group/new`, `/group/:shortCode` (add to `App.jsx`).
- **`/group/new`:** area + occasion + "your prefs" (username, dietary, allergens, budget, mood) → create → **share sheet** (WhatsApp link `https://finder.restrobomb.com/g/<code>` via Web Share API, reusing the existing share pattern). Creator nudged (not forced) to sign in to own the group + auto-fill saved Plate prefs.
- **`/group/:shortCode`:** if not yet a member → join form (username + prefs); else → **live member list** (poll GET) with usernames + a per-member "ready" tick, **+ a real-time chat panel** (Socket.IO `group:message` stream; text input emits `group:send`). Creator sees the **"Find our spot"** button (others see "waiting for <creator>…" + a **"nudge <creator>"** button). On solve → top-3 pick cards (+ **"show more options"** revealing the ~9 shortlist), each with a per-member works-for-everyone / heads-up (allergen) badge + the consensus "why". Optional tap-vote (on any shortlisted pick); final pick card + **WhatsApp "let's go to X — 📞/🗺"** draft. After decided, members see a **"ask to reopen"** nudge; creator sees **"reopen"**. Post-decision login save-hook.
- Reuse: `useFinderAPI` (header-gated client), `finderStorage` (deviceId), the RecommendationCard + Action-Sheet components, the share/WhatsApp link generation.
- **New:** `finder-pwa/src/lib/groupSocket.js` — a `socket.io-client` wrapper (mirrors customer-pwa's `orderSocket.js`) that connects to `VITE_SOCKET_URL`, joins `group:<code>`, exposes `onMessage`/`send`/`onUpdated`, and emits `group:touch` after the acting client's HTTP mutations. Slow `GET` poll as fallback when disconnected.

## Error handling & degradation
- **Zero survivors** → the blocker flow (above); never crash, never silently violate.
- **Allergen-avoid empties the pool** → relax to flag-only with a clear "couldn't fully filter for allergies — confirm with staff" note.
- **<3 picks** → show what we have (1–2) honestly.
- **Solo group** (creator solves before anyone joins) → just their own recommend; fine.
- **Expired/decided group** → read-only "this group picked X" state; join/vote return 409.
- **Member cap (~8)** reached → friendly "group's full".
- **Non-creator hits solve/decide** → 403 with a clear message.

## Testing
- **Unit (Python):** constraint-merge composes the union dietary + allergen-avoid + min-budget into the right filter; consensus soft-ranking orders by member-match count; conflict detection identifies the binding constraint + relaxable suggestion; username generator (provided kept, blank → unique handle); solve is creator-gated (403 otherwise); vote/decide tally (highest wins, tie → #1). The **acceptance test:** 4 members (1 Jain + 2 non-veg + 1 vegan, ₹1200 ceiling) → 3 picks all satisfying the unioned dietary + budget, OR an honest blocker if none exists.
- **Endpoint tests:** create→join×N→solve→vote→decide happy path; TTL/expiry; cap; idempotent re-join; 403 paths; **solve stores ~9-shortlist** (show-more); **vote on a non-top-3 shortlisted slug is accepted**; **prefs change after solve sets `solved.stale`**; **reopen** (decided→solved, votes reset, creator-only); **member nudge** appends to `pendingRequests` + clears on creator action; **chat over Socket.IO** — `group:send` persists (length cap, member-only) + broadcasts `group:message` to the room; non-member send rejected; `GET` returns history.
- **PWA:** create → share → join (2nd device sim) → member list updates → creator solves → vote → decide → WhatsApp draft. Allergen badge renders; non-creator can't solve.

## Non-goals
- Chat IS real-time (Node Socket.IO). But we do NOT add WebSockets to the Python brain or a brain↔Node Redis bridge this iteration — group STATE freshness rides the `group:touch`→`group:updated` socket relay (acting client signals) + a slow GET fallback, while the brain stays HTTP-only and authoritative.
- No accounts/friends-graph/persistent groups beyond the 24h TTL (rejoin-after-expiry, group history → later). (Reopen works only within the 24h TTL window.)
- No infinite "show more" — the shortlist is bounded (~9); beyond it, the user relaxes a constraint or widens the area rather than paging endlessly.
- No cross-area groups (one area per group, like the rest of the engine).
- "Your Plate" profile + full login is its own work; B3 only *offers* login as a soft hook and consumes the profile if present.

## Risks / mitigations
- **Over-restrictive intersection** (group constraints too tight → frequent no-match) → the honest blocker + one-tap relax keeps it productive; allergen-avoid is the first relaxation.
- **Stale member list** (someone joins after solve) → "N joined after the pick — re-solve?" nudge to the creator.
- **Abuse (open endpoints)** → reuse the existing finder rate-limit at the Node proxy; cap members; short codes are unguessable (Crockford base32); TTL bounds exposure.
- **Empty/duplicate usernames** → always-populated + uniqueness-within-group.
