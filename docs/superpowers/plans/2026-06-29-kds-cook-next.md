# KDS AI Cook-Next Sequencing Implementation Plan

> Deterministic Phase-B feature. Built directly with TDD (overnight run), then independently reviewed.

**Goal:** Tell the line what to start next — batch identical items across orders and flag the single most-urgent ticket — surfaced on the board in Smart mode only.

**Architecture:** A pure `computeCookNext` groups identical menu items across active (received/preparing) orders into batches and ranks the most-urgent order (least predicted remaining, tie → oldest). The controller computes it in Smart mode and passes a per-order annotation map to `buildKdsPlan`, which adds `isNext`/`batchLabel` to tickets (additive; Simple mode unchanged). `KdsTicket` renders a MAKE-NEXT badge + batch tag.

## Global Constraints
- Smart-mode only; Simple mode (Release 1) and its tests unchanged (additive ticket fields).
- All sequencing math pure + `node --test`; DB only in the controller.
- No LLM (deterministic). ES modules. No emoji in UI (text/SVG).

## Tasks
1. **`server/src/services/kitchen/cookNext.js`** — `computeCookNext(orders, {predictedReadyById, now}) -> { byOrderId: {[id]:{isNext,batchLabel}}, batches, nextOrderId }`. Batches = menuItems in ≥2 active orders; next = min predicted remaining, tie oldest. + test.
2. **`buildKdsPlan`** — new optional `cookNextById = {}`; in Smart mode set ticket `isNext`/`batchLabel`. + test (backward compat).
3. **Controller + client** — `kds.controller.js` computes cookNext in Smart mode → `cookNextById`; `KdsTicket.jsx` renders MAKE-NEXT badge (when `isNext`) + batch tag (when `batchLabel`). + client test.
