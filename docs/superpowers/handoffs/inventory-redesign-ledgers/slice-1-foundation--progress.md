# SDD ledger — plan: docs/superpowers/plans/2026-08-06-inventory-redesign-slice-1-foundation.md

Worktree: /Users/dashdub/Documents/SaaS/inventory-redesign
Branch: feat/inventory-redesign (merge target: test)
Start HEAD: a2201322

Task 1: implementer DONE (commit 86f5575e), review found 1 Critical
Task 1: fix round 1/5 dispatched — selectors miss 13 vitest globals-mode files (403 total, 340+50=390); fix = grep -L complement
Task 1: PLAN DEFECT — plan Step 3 asserted 340+50 == total; actual total is 403. Controller-resolved (corrects a false premise, does not contradict plan intent).
Task 1: fix round 1/5 (1 addressed, 0 open; commit amended 86f5575e -> f23e0606)
Task 1: NOTE — implementer amended rather than adding a commit, rewriting a SHA the controller had built on. End state correct. Later dispatches instruct: add commits, never amend.
Task 1: complete (commits a2201322..5577814e, review clean)

Task 2: CONTROLLER SETUP ERROR — the isolated worktree had no node_modules (a worktree is a fresh checkout). Implementer could not run tests there and drifted to the MAIN worktree, committing aa63b75c onto branch `test`.
Task 2: recovery — cherry-picked aa63b75c into feat/inventory-redesign as f0e90cc3; `git reset --soft ce4bb89f` on `test` (index preserved, uncommitted staff-permissions work intact); removed stray server/src/models/v2 from main worktree.
Task 2: `npm ci` run in inventory-redesign/server (818 packages). Tests now pass in the worktree: 5/5.
Task 2: ALL FUTURE DISPATCHES must pin the worktree — cd absolute path first, and verify `git rev-parse --show-toplevel` before committing.
Task 2: review — spec OK, quality Approved. 1 Important labeled PLAN-MANDATED: sparse index on legacyId neutralized by `default: null` (explicit BSON null counts as present, so sparse excludes nothing). Same pattern is in Task 10's StockLogV2. Escalated to human per skill.
Task 2: minor (deferred): yieldPercent max:100 upper bound untested (Ingredient.test.js:141-152)
Task 2: minor (deferred): supplierId lacks `default: null` while sibling optional fields have it — inconsistent (Ingredient.js:65)
Task 2: HUMAN RULING on plan-mandated finding — fix it, drop `default: null` from legacyId. Plan corrected in a1da2752 for all three v2 models.
Task 2: fix round 1/5 dispatched (drop legacyId default + add raw-driver test (f) proving the key is absent, not null)
Task 2: fix round 1/5 (1 addressed, 0 open; commits f0e90cc3..1829d125)
Task 2: complete (commits 5577814e..1829d125, review clean)
Task 3: complete (commits 1829d125..136fd48f, review clean, zero findings)
Task 4: complete (commits 136fd48f..aa797953, review clean). Reviewer ⚠️ on TDD sequencing resolved by controller — report carries RED evidence ("Cannot find module './StockLog.js'"); invisible from a single-commit diff by design.
Task 4: minor (deferred): no positive test for referenceType 'opening_balance'/'migration' (the two new v2 values)
Task 5: review — spec OK, quality Needs fixes. 1 Important: stock $inc (no validators) committed before ledger insertMany (validates), so a bad referenceType/note moves stock with no ledger row — the invariant this task exists to hold.
Task 5: fix round 1/5 dispatched — validate ledger rows in memory first, then write LEDGER BEFORE STOCK (stock is the cache; the ledger must be the survivor). +2 tests (h)(i).
Task 5: PLAN DEFECT — plan's own code contradicted its own invariant. Controller-resolved (serves the plan's stated constraint, does not contradict it). Plan corrected.
Task 5: minor (deferred): intra-batch duplicate ingredientIds resolve `set` against a stale pre-batch snapshot (invariant still holds; only "converge to target" is unreliable)
Task 5: minor (deferred): `applied` reported as entries.length, not bulkWrite matchedCount
Task 5: minor (deferred): LEDGER_TYPES is a mutable array; Object.freeze would prevent consumer mutation
Task 5: fix round 1/5 (1 addressed, 0 open; commits 113ef993..da921eba)
Task 5: complete (commits aa797953..da921eba, review clean)
Task 6: review — spec OK, quality Approved. 2 Important.
Task 6:   (1) PLAN-MANDATED coverage gap: createIngredient sets doc.stock = opening in memory, but no test reads .stock on a non-zero path. Deleting that line would pass all 12 tests. Tasks 8-11 read this return value.
Task 6:   CONTROLLER RULING — not escalated to human: the plan made no decision here, it simply omitted two assertions. Fixing strengthens the plan's own invariant rather than reversing a choice. Plan corrected; fix folded into Task 7's dispatch (same test file, avoids a whole fix round).
Task 6:   (2) implementer report overstates coverage (claims tests confirm the returned doc's .stock; they confirm the DB value). Report-accuracy only, no code change.
Task 6: minor (deferred): doc.stock mutated in memory leaves Mongoose dirty-tracking inconsistent — a later .save() by a caller would $set a stale stock
Task 6: minor (deferred): Ingredient.create succeeding then applyStockChange throwing leaves a zero-stock orphan (consistent with the file's existing non-transactional tolerance)
Task 7: complete-pending-fix. Review — spec OK, quality Approved, 2 Important (both PLAN-MANDATED coverage gaps on the migration abort gate).
Task 7:   (1) no test for drift where ledgerSum > stock — a one-sided regression would pass all 16 and approve corrupt migrations
Task 7:   (2) no test for zero-ledger-rows + non-zero stock, which IS the legacy defect's shape
Task 7:   CONTROLLER RULING — not escalated: omissions, not decisions. Closed now rather than deferred because Tasks 8-11 use this as their abort gate.
Task 7: fix round 1/5 dispatched — tests (e) and (f), plus a revert sanity check proving (e) actually fails against a one-sided comparison
Task 7: minor (deferred): invalid restaurantId returns ambiguous { ok:false, mismatches:[] } — indistinguishable from "audit ran and found drift"
Task 7: minor (deferred): test (d) asserts only `checked === 1`, not also ok/mismatches for the scoped tenant
Task 7: fix round 1/5 (2 addressed, 0 open; commits a5aa6819..a1746b2c). Revert sanity check confirmed test (e) is the one pinning the two-sided comparison.
Task 7: complete (commits 8c8c7d0e..a1746b2c, review clean)
LAYER DONE: v2 models + stockLedger service. 18/18 tests on the service, 15 across the three models.
TODO before final review: sync plan doc with tests added during fix rounds (T2 test f; T5 h,i; T6 assertions; T7 e,f) and their expected counts.
Task 8: review — spec OK, quality Approved, 5/5 reproduced. 3 Important.
Task 8:   (1) interrupted run loses an opening balance permanently+silently: crash between createIngredient's doc write and ledger write leaves legacyId set + zero ledger rows; verifyLedgerInvariant reads 0===0 and passes it, and legacyId-only idempotency skips it forever.
Task 8:   (2) sparse index on legacyId lacks unique:true — concurrent invocation double-migrates and doubles stock.
Task 8:   (3) PLAN GAP (confirmed by grep): Preparation.ingredients[]/.yield dropped and never picked up by Tasks 9-11. Legacy deducts via BOTH option.preparationId and option.ingredientLink; Task 9 handled only the latter. Mixes would reach v2 with no BOM (unproducible) and prep-linked add-ons would deduct nothing.
Task 8: fix round 1/5 dispatched for (1)+(2) — completeness-based idempotency with a repair path, plus unique+sparse index. Tests (f) repair and (g) healthy-rerun-repairs-nothing.
Task 8: (3) fixed in the plan directly (741317f6) BEFORE Task 9 is dispatched — option.preparationId converts and merges with ingredientLink into one option rule; Preparation BOM becomes a production rule; Task 11's count check counts both.
Task 8: minor (deferred): migrated Preparation unit hardcoded 'piece' (legacy has no unit field) — needs manual correction for weight/volume mixes
Task 8: minor (deferred): Ingredient.offerEligible silently dropped (verified unread anywhere in server/src)
PLAN SYNC done: expected test counts resynced across all tasks after fix-round additions.
Task 8: fix round 1/5 (2 addressed, 0 open; commits f786ff6f..01e9637b) — BUT re-review found 1 NEW Important in the fix diff: the repair branch is itself check-then-act; two concurrent repairs on the same crashed row both pass the guard and double the opening balance. Same class finding 2 closed, reopened by the code that closed finding 1.
Task 8: fix round 2/5 dispatched — make "one opening balance per ingredient" a DB rule (partial unique index on StockLogV2, referenceType: 'opening_balance'), and treat 11000 in the repair branch as already-repaired. Test (h) also asserts other ledger types stay unconstrained.
Task 8: fix round 2/5 (1 addressed, 0 open; commit 42c3b27a). Implementer ALSO self-caught a production-breaking defect the CONTROLLER prescribed in round 1: `unique + sparse` on the compound {restaurantId, legacyId} index. Compound sparse exempts a doc only when ALL indexed fields are absent; restaurantId is always present, so the 2nd ordinary ingredient in any restaurant would have failed to insert. Switched to partialFilterExpression. Re-review CONFIRMED the reasoning independently.
Task 8: complete (commits a1746b2c..42c3b27a, review clean after 2 rounds)
Task 8: carried to Task 9 — add a purpose-built regression test pinning the compound-sparse fix (today it is only covered incidentally by stockLedger.service.test.js)
Task 8: Task 10 syncIndexes gap fixed in plan directly.
Task 8: out-of-scope (deferred): migrateIngredients' CREATION path has an analogous unguarded race, but it fails safe (11000 throws, aborts, no corruption) rather than corrupting.
Task 9: implementer DONE_WITH_CONCERNS (955d2f8a). Concern 3 (silent loss of an unresolved line on a merged option rule) was real — fixed pre-review with the `partial` bucket (91c107e8). Concerns 1-2 were controller's own (brief omitted MenuItem.category/PackagingRule.name; expected count off by one).
Task 9: review — spec FAILED, quality Needs fixes. 2 CRITICAL, both REPRODUCED against live code by the reviewer.
Task 9:   (C1) Recipe + stockLink + dish-scoped PackagingRule all collide on scope:'item'. Only the option case was told to merge, so a dish with a recipe AND a packaging rule silently loses the packaging line. Legacy runs those as SEPARATE ADDITIVE pipelines, so this is a behaviour change, not a faithful migration.
Task 9:   (C2) the gate compared RecipeV2 document counts to legacy link counts — structurally unable to survive many-to-one merging. An ordinary Recipe+PackagingRule dish would abort a healthy outlet. Two more instances: empty-BOM Preparation bucketed as dropped while countLegacyLinks excludes it; stockLink superseded by a deducting recipe counted in expected though legacy never executes it.
Task 9:   Both are CONTROLLER plan defects. Fix round 2/5 dispatched: merge-within-run in upsert, reconcile `converted` not documents, honour legacy stockLink precedence, skip empty-BOM preps. Tests (k)(l)(m).
Task 9: plan corrected in 8d9aabc7 (verifyMigration + countLegacyLinks + Task 11 assertions) BEFORE Task 11 is dispatched.
Task 9: minor (deferred): seenOptionLabels dedupes modifier labels restaurant-wide; two items sharing a label with different links keep only the first (matches the expected-count formula, so arithmetic stays balanced)
Task 9: fix round 2/5 (2 addressed, 0 open; commits 91c107e8..a803a26c). Re-review walked all 7 constructs and confirmed exactly-one-bucket holds on every reachable path; idempotency across runs preserved (fresh Map per invocation).
Task 9: complete (commits 484a6315..a803a26c, review clean after 2 rounds)
Task 9: deferred (for final review): merged rules keep only the FIRST construct's legacySource/legacyId — reduced audit traceability, not a correctness bug
Task 9: deferred (for final review): two idMap-miss `continue`s at migrate-inventory-v2.js:379-380 and :400-401 increment no bucket; pre-existing and unreachable while migrateIngredients always runs first
Task 10: review — spec OK, quality Needs fixes. 1 Important (PLAN-MANDATED): when legacy history over-explains stock, `needed` goes negative and is written as type 'purchase' — a negative number in the owner-facing Stock Report "Purchased" column — with nothing in the return value reporting it. Untested path. Reviewer verified the rest algebraically incl. post-go-live idempotency (converges to the same opening, does not clobber legitimate v2 movement).
Task 10: CONTROLLER RULING — not escalated: the plan never considered the negative case; this is an omission, not a decision.
Task 10: fix round 1/5 dispatched — type by sign ('adjustment' when negative), report via negativeOpenings, test (e) incl. invariant-survives-a-shortfall.
Task 10: minor (deferred): two reconcile queries omit restaurantId (safe: ingredient id already restaurant-scoped + globally unique)
Task 10: minor (deferred): no 11000 catch on the reconcile create, unlike migrateIngredients' repair path
Task 10: minor (deferred): Math.round(x*1000)/1000 duplicates round3 from stockLedger.service.js
Task 10: fix round 1/5 (1 addressed, 0 open; commits d4d68523..1122e2e7)
Task 10: complete (commits 8ddcd824..1122e2e7, review clean)
Task 11: implementer self-caught a PLAN DEFECT before review: the brief's call order (...->migrateLedger->verify) made the ledger check a TAUTOLOGY — migrateLedger recomputes every opening row as (stock - history), unconditionally restoring the invariant, so the gate could never fail. Reordered to verify BEFORE migrateLedger. Reviewer independently confirmed by tracing.
Task 11: review — 1 Important: the reorder stops halfway. The state that actually SHIPS (post-migrateLedger) is never verified on the success path. Safe today only because migrateLedger is deterministic-by-construction — the same reasoning that produced the tautology.
Task 11: fix round 1/5 dispatched — verify at BOTH points, roll back if the post-ledger check fails, record it as checks.finalLedger. Test (d) asserts checked >= 1 so a short-circuit cannot pass.
Task 11: minor (deferred): CLI prints ledger mismatches only inside the raw JSON, not as their own human-readable section
Task 11: minor (deferred): per-line silent loss untracked for 4 of 5 link categories (only the modifier-option path records `partial`); gate counts by link not line, so arithmetic is consistent but "nothing vanishes silently" holds at link level only
Task 11: fix round 1/5 (1 addressed, 0 open; commits 65fe9e42..01ffc0da)
Task 11: complete (commits 1253a2d0..01ffc0da, review clean)
ALL 11 TASKS COMPLETE. Proceeding to final whole-branch review.
FULL SUITE (controller-run): v2 suite 68/68 pass. Legacy inventory suites 49/51 — the 2 failures are the PRE-EXISTING quickPurchase mock failures present before this branch (menuitems.find() buffering timeout; recomputeAvailability queries MenuItem unconditionally and the test never stubbed it). NOT regressions.
PLAN COVERAGE GAP: plan section 9 (Testing) required "Fix the two broken quickPurchase tests". No task did it. Unmet plan requirement — handed to the final whole-branch review to triage.

=== FINAL WHOLE-BRANCH REVIEW (opus) ===
Verdict: Fix first, then merge. Service layer sound; seven-construct conversion verified faithful against inventory.service.js + packaging.service.js.
C1 CRITICAL (REPRODUCED): runMigration's rollback is an unconditional deleteMany({restaurantId}) across all three v2 collections, with no guard for an outlet already cut over. Reviewer reproduced 2 ingredients -> 0, including an organic ingredient with no legacyId. Realistic trigger is the ledger check itself, so the logic reads "we detected corruption in your live inventory, therefore delete all of your live inventory." Third inverted safety check on this branch, and the destructive one.
I2 IMPORTANT: per-line silent loss recorded for only 1 of 5 conversion paths. A recipe with 8 ingredients where 3 were deleted converts with 5 lines, counts as converted, balances the gate, records nothing. Deleted ingredients are the likeliest real-world condition.
FIX WAVE dispatched for C1 + I2 (must-fix). All other findings triaged to follow-up; see review output.
Notable follow-ups gated on Slice 2: I4 stockLink piece auto-parse (migration's own flag text tells owners to do something that BREAKS a working link); I3 duplicate option labels; intra-batch duplicate set (bites "Take today's stock" in Slice 4).
FIX WAVE re-review (opus): C1 ADDRESSED, I2 ADDRESSED. All 3 self-reported deviations ACCEPT WITH NOTE. Existing tests (a)(a2)(b)(c)(d) verified genuinely unmodified. 36/36 + 25/25 reproduced.
RESIDUAL 1 (Important, PARKED — no second fix wave): CLI crashes on Guard 1's refusal path. migrate-inventory-v2.js:777 dereferences result.recipes.flagged.length, but the refusal returns recipes: null. Running the script against a cut-over outlet prints the JSON (so `reason` IS visible) then throws TypeError, skips mongoose.disconnect(), exits via unhandled rejection instead of process.exit(1). RULING: real, no data at risk (the refusal already blocked every write), 2-line fix (`result.recipes?.flagged.length` + early return on result.refused). Load-bearing for SLICE 2, which will invoke this CLI. Surfaced to human, not silently parked.
RESIDUAL 2 (note, PARKED): Guard 2's narrowed scope leaves post-cutover ledger history protected only by flags.inventoryV2, which NOTHING in the repo currently writes. Latent only — verified no route/controller/service outside the migration imports models/v2 or services/v2, so no outlet can trade on v2 yet. RULING: acceptable for Slice 1; becomes a HARD PRECONDITION on Slice 2 — the cutover flow must set flags.inventoryV2 as its FIRST step, before any v2 traffic.
CONSTRAINT WAIVER: Restaurant.js modified to add flags.inventoryV2 (branch rule said package.json only). Necessary — Mongoose strict mode would silently drop the flag, making Guard 1 permanently inert. Additive, default false, no consumer elsewhere. Needs a conscious merge decision.
