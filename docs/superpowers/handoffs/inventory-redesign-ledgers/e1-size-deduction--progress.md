# SDD ledger — plan: docs/superpowers/plans/2026-09-27-inventory-v2-e1-size-deduction.md

Worktree: ~/Desktop/restrobomb.worktrees/inv-e1-sizes, branch feat/inv-e1-sizes off feat/inventory-redesign@01c4bd77.
Plan+spec committed 942855d1. Baseline: server touched files 101/101 pass; client recipesV2+recipeEditorSheet 19/19 pass.
Test env: export MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod

## Preflight scan

| Pair / task | Produces vs consumes | Finding |
|---|---|---|
| T1 ↔ T3 | sizesFromDishes/NOT_SIZE_KEYS → coverage | consistent signatures |
| T1 ↔ T4 | same file recipe.controller.js; T1 may drop mongoose/MenuItem imports, T4 needs them | plan notes it; carry into T4 dispatch |
| T1 ↔ T5 | listRecipes.targets {categories[{name,dishCount}],options[{label,dishCount}]} | consistent |
| T3 ↔ T5 | coverage.sizeBlind/staleSizeKeys shapes | consistent |
| T4 ↔ T6 | POST /recipes-preview body {menuItemId,variantKey,orderType,quantity} → lines[{ingredientId,name,unit,qty}] | consistent |
| T2 ↔ others | orderScopes internal only; T4 preview uses collectOrderDeltas | no conflict |
| T5 ↔ T6 | both touch recipesV2.js api mocks in different test files | no conflict |
| T1 self | option-union expected order large,small,medium matches Map insertion | ok; L126 existing test must gain dishCount |
| T2 self | tests (a)(b) fail, (c) passes pre-change | ok |
| T3 self | existing coverage tests may deepEqual whole result | implementer must adapt if so (additive fields) |
| T4 self | ml→litre via toBaseQuantity assumed | ok if unitConvert supports; verify in run |
| T5 self | test mock names placeholder-ish ("mockList","Wrapped") | implementer adapts names to file |
| T6 self | DeductionPreview seeds `size` from sizes[0] via useState; sizes may arrive after mount | Ruling R2 |
| T7 self | concrete tests; migrateRecipes returns dropped/partial | ok |

Ruling R1: run implementers strictly sequentially (T1,T2,T7,T3,T4,T5,T6), not T1/T2/T7 in parallel as plan's table says — skill forbids parallel implementers (shared git index) — costs only wall-clock.
Ruling R2: T6 DeductionPreview must also sync `size` when `sizes` prop changes and current size is not in it (useEffect) — editor's variantOptions arrive async; without it preview silently runs sizeless — costs one extra effect if editor already renders post-load.

## Tasks
Task 1: dispatched (BASE 942855d1, implementer sonnet)
Task 1: ⚠️ union size order across dishes follows Mongo find order — resolved by controller: per-dish order is array order; cross-dish order is cosmetic only, not a gap.
Task 1: minor (deferred): sizesForScope category/option has no .sort() — cross-dish size order may drift.
Task 1: minor (deferred): ruleTargets.dishCount (all dishes) vs sizesFromDishes.dishCount (size-bearing dishes) differ in meaning — add a comment.
Task 1: complete (commits 942855d1..6c7e01fb, review clean)
Task 2: dispatched (BASE 6c7e01fb, implementer sonnet)
Task 2: ⚠️ test execution — controller re-ran orderScopes.test.js: pass, 0 fail.
Task 2: minor (deferred): componentVariant takes first comboItems[] match if a combo lists same component twice.
Task 2: complete (commits 6c7e01fb..c66da3dc, review clean)
Task 7: dispatched (BASE c66da3dc, implementer sonnet)
Ruling R3: Task 7 added 'variant_link' to RecipeV2.legacySource enum (plan said no schema change) — accepted: additive enum value, no shape change; reusing 'ingredient_link' would lose provenance — costs one enum entry to drop if wrong.
Ruling R4: Task 7 plan-mandated Important (option_generic_link_with_sizes partial pushed even when every sized link failed to map → report claims stock moved when option was dropped) — fix: push only when ≥1 sized line converted — spec wants an honest operator report — costs nothing if wrong.
Task 7: minor (deferred): legacySource collapses to 'preparation_link' when prepId + sized both present.
Task 7: fix round 1/5 (1 addressed, 0 open; commits 6312a2f7..29f0edd1)
Task 7: complete (commits c66da3dc..29f0edd1, review clean)
Task 3: dispatched (BASE 29f0edd1, implementer sonnet)
Task 3: ⚠️ test run — controller re-ran coverage+controller tests: see pass line, 0 fail.
Task 3: minor (deferred): no test for staleSizeKeys on an option-scope rule.
Task 3: minor (deferred): staleSizeKeys is O(rules × items) in memory.
Task 3: complete (commits 29f0edd1..e31a5f94, review clean)
Task 4: dispatched (BASE e31a5f94, implementer sonnet)
Task 4: minor (deferred): no preview test for quantity>1 or an unknown variantKey.
Task 4: minor (deferred): no upper bound on addOns array length.
Task 4: complete (commits e31a5f94..d3563473, review clean)
Task 5: dispatched (BASE d3563473, implementer sonnet)
Ruling R5: Task 5 plan-mandated Important (RecipeEditorSheet mock leaves category/option kind→scope with no end-to-end test) — fix: add kind 'category' and 'option' tests to recipeEditorSheet.test.jsx against the real sheet; also fold the 36px→44px touch-target minor into the same round — spec wants these rules usable; costs two small tests.
Task 5: minor (deferred): stale-key matchName→match fallback path untested.
Task 5: fix round 1/5 (2 addressed, 0 open; commits 746b35a0..f3ed3926)
Task 5: complete (commits d3563473..f3ed3926, review clean)
Task 6: dispatched (BASE f3ed3926, implementer sonnet, carries Ruling R2)
Task 6: review Needs fixes — Important: stale preview result survives size/order-type change and failed Show. Fix round 1 dispatched (FIX_BASE 91a2bbb9).
Task 6: minor (deferred): preview chips lack aria-pressed (pre-existing convention in directory).
Task 6: fix round 1/5 (2 addressed, 0 open; commits 91a2bbb9..04d4febb)
Task 6: minor (deferred): a Show request in flight when the user changes chips can still land and repopulate a result for the old choice (no request-id guard).
Task 6: complete (commits f3ed3926..04d4febb, review clean)
Task 8: client inventory regression 461/466 — 5 failures (logWaste, packagingRules, recipeUnitsEditor legacy tests) reproduce identically on base 01c4bd77 → pre-existing, not this branch.
Final review: With fixes — 3 Important (false stale warnings on ac/dinein keys; editor hides stale key; Fix sizes opens dish rule on category-covered dish → double cups) + minors.
Ruling R6: NOT_SIZE_KEYS filter applies only to sizeBlind ("is this dish sized"); editor options, preview chips and stale check use every real priceVariants key — spec says ac keys already work via when.variantKey and real orders carry dinein/takeaway/ac keys; plan's Global Constraint over-applied — costs: owners see AC/Dine-in chips in the size picker (labelled by menu label).
Ruling R7: final fix wave also includes Counter→Takeaway, label-not-key sizes + new copy, "1 dish" grammar, stale-request guard (deferred T6), label-fallback not flagged as stale; defers listRecipes triple read — small, user-visible; costs one extra fix pass.
Final fix wave: dispatched (FIX_BASE 04d4febb, opus) — findings file final-fix-findings.md
Task 8: server node:test (minus 5 hanging files) 5461/5480; all 15 failing files rerun serially on branch AND base 01c4bd77 → identical failures (aggregatorSync flaky, 2 fail base / 1 branch) → pre-existing. 5 hanging files (marketing.controller, marketingReview.routes, menuAddonsPersistence.repro, menuTaxExempt, menuZonePersistence) — marketing.controller also hangs on base (SIGALRM at 180s); rest of base check pending.
Task 8: server vitest half 330/343 — 13 failures in 5 files (expenses.integration, phonepeConfirm, publicKioskConfig, kot.guard, printer.guard) identical on base → pre-existing. Base hang check: marketing.controller, marketingReview.routes, menuAddonsPersistence.repro also hang on base (180s alarm); menuTaxExempt/menuZonePersistence pending.
Final fix wave: commits 04d4febb..8789f7ac (b5641cc2, 184286a8, d29d9901, 8789f7ac); focused 81/81 server, 54/54 client.
Ruling R8: F2 marks a variants[] row "(no longer sold)" only when neither key nor label is offered (ruling said key) — accepted: consistent with F1b and resolveLineQuantity's label fallback — costs: a renamed-key row with unchanged label shows no marker (it still deducts correctly).
Task 8: all 5 hanging files also hang on base 01c4bd77 (SIGALRM at 180s) → pre-existing. Server regression: no failure attributable to this branch.
Final fix wave: scoped re-review — all 10 items ADDRESSED, no new breakage. Client v2+components 271/271 after wave. Server focused 81/81.
Final review: complete (with fixes landed). Branch HEAD 8789f7ac, local only.

## Final-review deferred (can wait, per opus triage)
- listRecipes loads every MenuItem three times per load/save (coverageFor, ruleTargets, matchNames) — share one load.
- Saving closes the sheet, so "Save first" in Try-an-order means save + reopen.
- Preview has no add-on picker and ignores `unresolved`.
- Category-only packaging rules count as "covered" (spec §3 definition) — G2 makes these easier to create.
- sizeBlind cannot be dismissed (e.g. Regular/Jain variants that aren't sizes).
- Stale global-constraints.md line (superseded by R6) — scratch artifact, deleted with workspace.

## Owner walk (dev DB, Sip & Kush) — pending, user runs it
1. /inventory/recipes → "A whole category…" → Coffee → Packaging tab: Small cup "only on Small", Large cup "only on Large". Save.
2. Open Latte → "Try an order" → Large + Delivery → Show: 1 Large cup (+ delivery packaging), no Small cup.
3. Punch a Large Latte delivery order; check All stock history for Large cup: one consumption row matching the preview.
4. Rename a Coffee size key in the menu → Recipes shows "Size checks … never fires" → "Fix this rule" shows "(no longer sold)".
5. AC-priced dish with a `when: ac` line → no stale warning; preview shows AC / Non-AC chips.
6. Migration (before any cutover): run migrate-inventory-v2 on a copy with a modifier that has variantLinks; report lists option_generic_link_with_sizes where a generic link coexisted.

## Test health (not caused by this branch — identical on base 01c4bd77)
- Server node:test: 15 files fail, 5 hang (marketing.controller, marketingReview.routes, menuAddonsPersistence.repro, menuTaxExempt, menuZonePersistence).
- Server vitest: 5 files fail (expenses.integration, phonepeConfirm, publicKioskConfig, kot.guard, printer.guard).
- Client: logWaste, packagingRules, recipeUnitsEditor (legacy screens) fail.
