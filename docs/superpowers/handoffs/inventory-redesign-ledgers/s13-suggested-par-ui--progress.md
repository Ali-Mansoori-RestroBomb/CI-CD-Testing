# SDD ledger — plan: docs/superpowers/plans/2026-09-27-inventory-v2-suggested-par-ui.md

Spec: docs/superpowers/specs/2026-09-26-inventory-slice-8b-retire-outline.md (Follow-ups: S13). Start HEAD e16f3044.

## Pre-flight scan
| Rows | Produces vs consumes / self-consistency | Finding |
|---|---|---|
| T1 ↔ T2 (row fields) | T1 adds suggestedPar/At/Basis to listStock rows; T2 fixtures + parSuggestion.js read suggestedPar, par | Match |
| T1 ↔ T2 (single accept) | T1 POST /ingredients/:id/accept-suggested-par → {ok, par}; T2 axios.post(url) no body, reads data.par; test S1 asserts calledWith(url) only | Match |
| T1 ↔ T2 (bulk) | T1 POST /ingredients/accept-suggested-pars {onlyUnset} → {accepted}; T2 posts {onlyUnset:true}, reads data.accepted | Match |
| T1 self | tests (a)-(h) vs handlers: pipeline update via findOneAndUpdate/updateMany (mongoose 8.23 supports); mockReq in ingredient test takes params/body; `mongoose` already imported there; route regexes match Step 7 code verbatim | Consistent |
| T2 self | P1-P4 use existing renderScreen + top-level beforeEach reset; fmt(6)==='6'; P2 text exact via separator outside span; S1 requires onSaved called, sheet not closed | Consistent |
| Rubric check | no assertion-free tests; no duplicated logic (predicates shared in parSuggestion.js) | Clean |
Task 1: dispatched (base e16f3044, implementer sonnet)
Task 1: implementer DONE_WITH_CONCERNS 80c1fd1e — concern: marketingReview.routes.test.js hangs (pre-existing, unrelated; observation only)
Task 1: ⚠️ trailer check resolved by controller — Co-Authored-By present.
Task 1: minor (deferred): acceptSuggestedPar 404/400 fallback has a TOCTOU window (wrong error message only, no wrong write).
Task 1: minor (deferred): marketingReview.routes.test.js hangs in Step 9 regression (pre-existing, unrelated) — follow-up ticket.
Task 1: complete (commits e16f3044..80c1fd1e, review clean)
Task 2: dispatched (base 80c1fd1e, implementer sonnet)
Task 2: implementer DONE 407b1b82 (trailer verified); review dispatched (sonnet)
Task 2: minor (deferred): no unmount guard on setState after await in StockRowSheet/AllStockV2 accept handlers (matches existing sheets' pattern).
Task 2: minor (deferred): suggestedPar === 0 would render "suggested par 0" — par_suggester.py clamps max(1, ceil(raw)), so unreachable from the Brain today.
Task 2: minor (deferred): no test asserts buttons disabled while parBusy (double-submit guard untested).
Task 2: complete (commits 80c1fd1e..407b1b82, review clean)
Final review: dispatched over e16f3044..407b1b82 (opus)
Final review: clean (opus) — Ready to merge: Yes. No fix wave. Deferred minors all triaged "leave".
Final review: minor (follow-up): show suggestedParAt age next to basis; par_suggester.py never clears a suggestion it later skips (thin data) → stale suggestion looks fresh.
Final review: minor (follow-up): stockRoutesParGuard.test.js is source-regex; a supertest 403 would be sturdier.
Final review: minor: bulk "Par set on N" notice never clears; malformed :ingredientId → 500 CastError (same as other v2 routes).
