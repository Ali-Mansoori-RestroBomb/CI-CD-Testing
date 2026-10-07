# SDD ledger — plan: docs/superpowers/plans/2026-08-19-inventory-redesign-slice-5-recipes-editor.md

Spec: docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md (Part A §2, §3)
Worktree: /Users/dashdub/Documents/SaaS/inventory-redesign, branch feat/inventory-redesign
Plan committed at 81f18596.

## Pre-flight conflict scan

### Pairs sharing a file or an interface

| A | B | Produces → consumes | Found |
|---|---|---|---|
| T1 | T2 | `coverageFor()` → `listRecipes` passes it through | OK — `{covered, uncovered:[{menuItemId,name,category}]}` matches both sides |
| T2 | T3 | same controller; `saveRecipe` delegates to `getRecipe` | **DEFECT** — no-op self-assignment `req.params.match = req.params.match` (fixed pre-flight) |
| T2/T3 | T8 | `getRecipe` response gains `variantOptions` | OK — additive, no consumer breaks |
| T4 | T6, T7 | API client names → imports | OK — listRecipes/getRecipe/saveRecipe/deleteRecipe all used as exported |
| T5 | T6 | `RecipeLineRow` props | OK — T6 passes all 7 props T5 declares |
| T6 | T7 | `RecipeEditorSheet` props | OK — T7 passes target/restaurantId/ingredients/onClose/onSaved |
| T7 | T9 | `RecipesV2` default export → route | OK |
| T5,T7 | T8 | `variantOptions` plumbing | KNOWN GAP — T7 passes `[]`, so the size control is absent until T8 supplies it from the server. Intentional and stated in T8's preamble. |
| T2,T3,T4,T8 | — | all append to `recipe.controller.test.js` | OK — sequential, additive |

### Per-task self-consistency

| Task | Its tests vs its code | Found |
|---|---|---|
| 1 | fixtures use `category: 'Drinks'` (String); impl compares strings | OK (was a defect in the draft; fixed before commit) |
| 2 | imports vs usage | OK after removing the non-existent `Category` model |
| 3 | 8 tests vs impl | one no-op statement — fixed |
| 4 | client encode vs server round-trip test | OK |
| 5 | testids `variant-qty-<key>`, `condition-order-type` | OK — emitted by the impl |
| 6 | vi.mock paths (5 levels from `__tests__/`) vs component imports (4 from `v2/`) | OK — both resolve to `client/src/api` |
| 7 | testids `uncovered-count`, `rule-lines-<id>` | OK |
| 8 | uses `priceVariants[].key` verbatim | OK (was a defect in the draft; fixed before commit) |
| 9 | no file deletion; legacy branch keeps StockLinkPage | OK |
| 10 | gate only | OK |

### Verified against real code before dispatch
- `MenuItem` requires restaurantId/category/name/price — every fixture supplies all four.
- `IngredientV2` requires restaurantId/name/unit — every fixture supplies all three.
- `SheetShell({ title, subtitle, onClose, children })` — T6's usage matches.
- The three `pre('validate')` messages contain "never fire" / "redundant" /
  "silently ignored"; T3's fallback regex covers all three.
- `MenuItem.category` is a required String; `orderScopes.js:102-110` keys category
  rules on it. No category model exists.
- `PriceVariantSchema` carries an explicit `key`; `orderScopes.js:53` compares
  `when.variantKey` against exactly that.

Ruling: pre-flight — removed a no-op self-assignment from Task 3's implementation text
rather than letting a reviewer flag it as dead code. Cost if wrong: none; the statement
had no effect.


## Task 1 — recipe coverage

Implementer: DONE_WITH_CONCERNS, commit 4901c17e, 5/5 tests pass.

Two brief defects it found, both verified by me independently:

Ruling: Task 1 — `MenuItem.isActive` does not exist; my brief invented it. Deletion is a
hard `findOneAndDelete` (menu.controller.js:531), and the only near-neighbour field is
`isAvailable`, which is the sold-out flag — a sold-out dish still sells tomorrow and still
needs a recipe, so it must NOT be filtered out either. Dropping the filter entirely is
correct, and the accompanying test rightly went with it (5 tests, not 6). Cost if wrong:
coverage would over-report by counting dishes that can never sell — but none exist, since
removal is a hard delete.

Ruling: Task 1 — my prescribed discrimination check was vacuous. The implementation filters
scope in TWO places (the Mongo `$in` and the identity-set build), so widening only the query
leaves the second filter intact and the test still passes. The implementer substituted a
mutation that bypasses identity matching and observed a real failure (`1 !== 0` on
`covered`). That is the correct response to a check that does not bite. Cost if wrong: the
scope-exclusion test could be vacuous — the task reviewer is explicitly asked to judge this.
Carry-forward: for later tasks, a discrimination check must name the BEHAVIOUR to break, not
the line to edit.

Task reviewer dispatched (sonnet) on review-2b5677e1..4901c17e.diff.

Task 1 review: Spec ✅, quality Approved, 1 Important + 1 Minor.
- Important: the scope-exclusion test is VACUOUS — fixture match values
  ('Extra cheese', '', 'delivery') can never collide with the dish's _id or its
  category 'Drinks', so removing scope filtering entirely still passes. Reviewer
  verified by mutation. Inherited from my brief's fixture.
- Minor (deferred): imports the model as `Recipe` where 3 of 4 sibling services/v2
  files alias it `RecipeV2`. Mixed convention already exists; no behaviour.
- Reviewer confirmed tests 1,2,3,5 DO discriminate (test 5 empirically fails against
  a mutant that drops the restaurantId filter), and that every factual claim in the
  code comments is true against the cited files.

Task 1: fix round 1/5 dispatched — resumed implementer with the vacuous-fixture finding.
Task 1: fix round 1/5 (1 addressed pending verification, 0 open; commits 4901c17e..64675961)
  — added a bill-scope rule matching the dish's category and an option-scope rule matching
    its _id, so the excluded scopes now COULD match if the filter were absent.
  — scoped re-review dispatched; asked to reproduce the mutation itself rather than trust
    the report, since the finding was that a test looked fine and wasn't.
Task 1: fix round 1/5 re-review — ADDRESSED, verified independently by mutation
  (mutant: 1 !== 0 on the target test only; unmutated 5/5). No new breakage.
Task 1: complete (commits 2b5677e1..64675961, review clean, 1 minor deferred)

## Task 2 — recipe read endpoints

Implementer: DONE, commit d7977d79, 6/6 tests pass. Three discrimination checks run,
each breaking a named behaviour and observing only that test fail (tenancy guard;
matchName item lookup; normaliseWhen defaulting).

Ruling: Task 2 — my brief's MenuItem fixtures omitted `category`, which is required with
no default, AND my dispatch text asserted the fixtures already satisfied the model's
requirements. Both wrong. The implementer added `category: 'Beverages'` to four fixtures.
I have propagated the fix to all 12 MenuItem fixtures across the plan (commit on docs), so
Tasks 3 and 8 do not hit the same wall. Cost if wrong: none — the field is inert w.r.t.
every assertion; the reviewer is asked to confirm that independently.

Step 6 verification (coverage vs engine agree on category keying): implementer confirms
both key on the raw MenuItem.category string with no ID indirection.

Task reviewer dispatched (sonnet) on review-64675961..d7977d79.diff, asked to verify the
route mounting itself and to reproduce at least one discrimination check.
Task 2 review: Spec ✅, quality Approved. Reviewer verified route mounting + guards itself,
reproduced discrimination check B by mutation, and confirmed the category fixture fix is
inert w.r.t. every assertion (reverting it reproduces 4/6 failures).
- Important: listRecipes has no scope filter → `production` rules leak in, rendering a raw
  ObjectId as their name (matchNames has no production branch). From my brief.
- Minor (deferred): "Deleted ingredient"/"Deleted dish" fallbacks untested; the `-` sentinel
  for bill/order_type untested; getRecipe reads the full doc while listRecipes uses .select().

Ruling: Task 2 ⚠️ — production rules must NOT appear in this editor's list. Verified before
deciding: nothing in v2 writes a production rule outside the migration (ingredient.controller
:167 and stockActions.controller:252 only READ them; ProduceSheet runs production rather than
editing its recipe), and the editor's three tabs cannot edit one — the Packaging tab exists to
attach a `when`, which RecipeSchema.pre('validate') refuses on production scope. Listing one
offers a door to a save the schema will reject. Cost if wrong: mixes stay invisible on this
screen — acceptable, because they are equally uneditable everywhere else in v2 today.

GAP FOR THE USER (not a slice-5 defect): production recipes / mixes are currently
UNEDITABLE in inventory v2. Migration is their only writer. Needs its own surface in a
later slice.

Task 2: fix round 1/5 dispatched — exclude production from listRecipes, with a
discriminating test.
Task 2: fix round 1/5 (1 addressed pending verification, 0 open; commits d7977d79..6c607735)
  — production excluded from listRecipes; 7/7 pass; implementer reports the new test fails
    (true !== false) when the filter is removed, and says it verified both ruling facts in
    source. Scoped re-review dispatched to reproduce rather than trust.
Task 2: fix round 1/5 re-review — ADDRESSED, reproduced independently (mutant fails only
  the new test, true !== false; unmutated 7/7). Reviewer also spot-checked the ruling's
  facts and confirmed the new comment's claims are true against source. No new breakage.
Task 2: complete (commits 64675961..6c607735, review clean, 3 minors deferred)

## Task 3 — recipe write path (highest-risk task in the slice)

Implementer: DONE, commit 5ad7452f, 16/16 pass, no deviations.
- Step 6 mutation performed: swapping .save() for updateOne({upsert:true}) makes the
  "REFUSES a variant condition on a bill rule" test fail 200 !== 400 — the impossible rule
  is silently stored. Reverted; 16/16.
- Verified the empty-save-deletes design: recipeCoverage selects only scope/match, never
  lines, so a zero-line rule WOULD falsely count as coverage. Brief's behaviour is correct.
- Non-blocking concern raised: findOne+mutate+.save() is not atomic against a concurrent
  write to the same (restaurantId, scope, match). Inherent to the .save() requirement.

Task reviewer dispatched on OPUS (highest-risk task), asked to reproduce the key mutation,
probe the tenancy count-check for a duplicate-id bypass, and say what a concurrent save
actually does — clean error, 500, or silent loss.
Task 3 review (opus): Spec ❌ (comment accuracy), Not approved. 6 Important:
 1. :175-176 comment FALSE — claims the ValidationError branch catches the hook; the hook
    throws a plain Error, so the regex at :181 is load-bearing. Deleting it on the comment's
    advice would turn all three refusals into 500s. FOURTH false comment on this project.
 2. :181 — 2 of 3 refusal branches untested; the 400 mapping depends on prose in Recipe.js.
 3. :170 — `yield` accepted on ANY scope; orderScopes.js:152 divides by it everywhere, so
    a 1-litre line with yield:5 deducts 0.2. Verified by the reviewer.
 4. :158-160 — variants[].qty bypasses the qty>0 guard; -5 and 0 stored with a 200 and then
    silently skipped at orderScopes.js:151. This task's own failure class.
 5. :125 — production rules are WRITABLE and DELETABLE here (reviewer set one to 999, then
    wiped it), falsifying the comment Task 2 shipped. My Task 2 ruling excluded production
    from the LIST only; the write path needs the same refusal.
 6. :198/:137 — no cross-tenant delete test; dropping restaurantId leaves the suite green,
    and scope:'bill', match:'' is an identical key on every outlet.
Minor (deferred): cross-family unit unvalidated (500 g on a piece ingredient deducts 500
 pieces); raw Mongoose enum text leaked as a 400 message; item match not checked to be a
 local dish; duplicate ingredientIds accepted; no cap on lines.length.

Reviewer answered both open questions: tenancy IS airtight (owned.length counts distinct
owned ids, so equality implies all owned; mixed-case hex fails closed). Concurrency: no
silent data loss — E11000 on create, VersionError on update, first writer's data intact;
both currently surface as 500. Asked for 409 as part of this round.

All 9 tests confirmed discriminating under 7 targeted mutations — no vacuous fixtures.

Task 3: fix round 1/5 dispatched (6 findings + the 409).
Task 3: fix round 1/5 (6 findings fixed + 409 added; commits 5ad7452f..477d0b3e; 23/23 pass)
  — implementer proved findings 2,4,5,6 bite by mutation, and verified finding 1's claim with
    a standalone probe (err.name === 'Error', not ValidationError).
  — IT RAISED ITS OWN ASYMMETRY: saveRecipe (PUT) now refuses production, deleteRecipe
    (DELETE) does not. Carried into the re-review as part of finding 5's verdict rather than
    accepted — the intent was that this editor must not touch production rules at all.
  — 409 race handling added but not test-covered; re-reviewer asked to judge it by inspection,
    specifically whether the error matching is precise enough not to swallow unrelated errors.
Task 3: fix round 1/5 re-review — 5 addressed, 1 open (finding 5).
  ADDRESSED and independently reproduced: 4 (variant-qty guard, 200 !== 400 when removed),
  6 (cross-tenant delete, 1 !== 0 when restaurantId dropped). Comment accuracy re-verified by
  probing BOTH error shapes. 409 judged correct by inspection AND empirically — only one
  unique index exists, so E11000 cannot misfire on an unrelated conflict.
  NOT ADDRESSED: 5 — deleteRecipe still removes a production rule (probe: 200 {ok:true},
  count 1 -> 0). Exposure: listRecipes excludes production, so a mix's BOM can be deleted
  with no way for the owner to notice or recover it.
Deferred (pre-existing, not ours): Recipe.js:70-71 comment cites a "sparse index below" that
  does not exist in the file.
Task 3: fix round 2/5 dispatched — production guard on deleteRecipe, with a discriminating test.
Task 3: fix round 2/5 (1 addressed pending verification; commits 477d0b3e..4f8eec82; 24/24)
  — deleteRecipe now carries the identical production guard and message as saveRecipe.
  — scoped re-review dispatched (haiku — small mechanical diff).
Task 3: fix round 2/5 re-review — ADDRESSED, reproduced (guard removed: 23/24, new test
  fails 200 !== 400; restored: 24/24). Message identical to saveRecipe's. Test asserts the
  document SURVIVES, not just the 400. No new breakage.
Task 3: complete (commits 6c607735..4f8eec82, review clean after 2 fix rounds, 5 minors deferred)

## Task 4 — recipe API client

Implementer (haiku): DONE, commit b7d2484a, 25/25, no deviations.
Task reviewer dispatched (haiku), asked one pointed question I suspect the answer to:
whether the new SERVER test can actually catch a CLIENT encoding bug, given the server
sees an already-decoded param. If it cannot, my brief mislabelled what that test proves.
Task 4 review: Spec ✅, Not approved. My suspicion was right.
- The server test CANNOT catch a client encoding bug: it calls the controller directly with
  an already-decoded match and never exercises HTTP routing, so it passes whether or not
  recipesV2.js encodes. My brief mislabelled it. Second mislabelled test in this slice.
- Comment accuracy re-verified by the reviewer: the '-' sentinel claim and the option-label
  claim are both true against source.

Ruling: Task 4 — fix by adding a CLIENT test asserting the URL axios receives, following the
existing convention in client/src/api/__tests__/ops.test.js (mock axiosInstance, assert the
path string). That catches the real bug class directly. KEEP the server test but rename it to
what it actually proves — that the server stores a slash-bearing label verbatim rather than
splitting it. An HTTP-level integration test would test Express, not our code. Cost if wrong:
a client encoding regression would still be caught, just one layer lower than an e2e test.

Task 4: fix round 1/5 dispatched.
Task 4: fix round 1/5 (1 addressed; commits b7d2484a..575604c9; client 8/8, server 25/25)
  — client test asserts %2F and %20 explicitly, covers the '-' sentinel for ''/null/undefined,
    follows the ops.test.js convention; server test renamed to claim only what it proves.
  — RE-REVIEWER WAS BLOCKED from running the mutation (permissions) and verified by
    inspection only, calling it "structurally sound". That is not observed evidence, and the
    whole finding was that a test can look right and not bite — so I ran the mutation MYSELF:
    encodeURIComponent removed -> 3 failed / 5 passed; restored -> 8/8. Repo left clean.
Task 4: complete (commits 4f8eec82..575604c9, review clean)

## Task 5 — recipe line row

Implementer: DONE, commit 232b6a91, 7/7 (full v2 client suite 102/102, no regressions).
It ran the required discrimination check AND two of its own, and found THREE weak spots in
my brief's tests — reporting them rather than letting them pass:
 (a) tests 4 and 5 never assert the toggle BUTTON disappears once a line is already open;
     removing the !hasVariants/!hasCondition guards leaves all 7 green.
 (b) the `|| line.when?._open` clause is entirely unexercised — removing it still passes 7/7,
     yet it is live-critical: without it, clicking "Only sometimes" in a real stateful parent
     makes the condition row vanish immediately (orderType and variantKey are both still null),
     silently defeating the button.
 (c) it refused to write my brief's comment citing RecipeEditorSheet.toPayload, because that
     file does not exist yet in this worktree, and stated it as a forward contract instead.
     Correct instinct — that is exactly how the five false comments on this project happened.

Task reviewer dispatched (sonnet), asked to verify all three independently and to judge the
component against the PRODUCT commitments (ask for nothing by default; never show a matrix),
not only against the tests.
Task 5 review: Spec ✅, quality Approved. All three self-reported gaps independently
reproduced and graded correct, including (c) — the reviewer confirmed RecipeEditorSheet.jsx
does not exist anywhere in the worktree, so refusing to cite it was right.
- Important: the four toggle/reset buttons (:98,:147,:161,:170) lack min-h-[44px] while every
  other interactive control in the file has it. Real touch-target miss.
Ruling: Task 5 ⚠️ — "end-to-end _open behaviour cannot be verified until RecipeEditorSheet
exists" resolves at Task 6, whose brief already contains a test that clicks "Only sometimes"
through a stateful parent and then saves. I am carrying that into Task 6's dispatch as an
explicit requirement rather than leaving it to chance. Cost if wrong: the _open mechanism
would be covered only by a wrapper test, not by the real editor.
Task 5: fix round 1/5 dispatched (44px targets + tests for gaps (a) and (b)).
Task 5: fix round 1/5 (3 addressed pending verification; commits 232b6a91..072fda8a;
  8/8 file, 103/103 v2 suite). Touch targets fixed with padding (inline-flex min-h-[44px]),
  visual weight unchanged; both toggle-hides gaps closed; _open now has a stateful re-render
  test. Implementer reports proof-of-bite output for all three and byte-identical reverts.
  Scoped re-review dispatched with an explicit instruction NOT to substitute inspection for
  observation — a previous re-reviewer on this project did exactly that.
Task 5: fix round 1/5 re-review — the dispatched re-reviewer STALLED (600s no progress) and
  its last line showed it about to mutate the real repo. Verified the tree was clean (it had
  not), then ran the verification MYSELF rather than re-dispatching:
    - no local useState in RecipeLineRow (0 occurrences) — stateless-by-prop preserved
    - 10 min-h-[44px] targets present
    - mutation A (remove !hasVariants guard): 1 failed / 7 passed
    - mutation B (remove `|| line.when?._open`): 1 failed with the exact live symptom —
      "Unable to find an element by: [data-testid=condition-order-type]", i.e. the condition
      row vanishes. That is the regression the test exists to catch.
    - restored: 8/8, file byte-identical
Task 5: complete (commits 575604c9..072fda8a, review clean)

Process note: two of five re-reviewers have now failed to actually run their verification
(one blocked by permissions, one stalled). Controller-side verification is the backstop.

## Task 6 — recipe editor sheet (highest-stakes client task)

Implementer: DONE, commit 66495822, 6/6 new, full v2 suite 109/109.
- REQUIRED CHECK HELD: toPayload(lines) -> toPayload(shown) breaks "keeps packaging lines
  intact" (2 lines -> 1, delivery box silently dropped). The bug this task must not ship
  cannot ship.
- Its check B also confirms Task 5's carried-forward requirement: the real parent (not a
  synthetic wrapper) round-trips RecipeLineRow's stateless _open mechanism end to end.
- FOURTH weak test found in my briefs, again by an implementer rather than a reviewer:
  the "surfaces a server refusal" test never asserts onClose was NOT called, so a regression
  where the sheet closes on a failed save would pass. User-facing consequence: the sheet
  closes as though the save worked while the server refused.

Task reviewer dispatched (sonnet) — asked to reproduce the defining mutation, grade the
self-reported blind spot, and rule on line-identity replacement (l === line) safety.
Task 6 review: Spec ✅, Approved. Defining mutation reproduced by the reviewer (toPayload
(shown) drops the delivery box). Line-identity (l === line) verified SAFE under every current
call path — two structurally identical lines edited independently — but fragile by design.
No false comments.
- Important 1: self-reported blind spot CONFIRMED — injecting onClose() into the failure
  catch still passes 6/6.
- Important 2 (NEW, my brief's design bug): isConditioned is scope-blind, contradicting my
  own routing table. Verified against Recipe.js:108-127 — an order_type-scope rule can never
  have a conditioned line (both fields refused there), so its Packaging tab is PERMANENTLY
  EMPTY; unconditioned bill-scope lines misfile to Ingredients. Only kind:'dish' was ever
  exercised by the suite, which is why it got through. No data loss (whole-array save).
Minor (deferred): duplicate DOM ids when two lines share an ingredient (id={ing-<id>} in
  RecipeLineRow); tab-aware add untested; partial ARIA tab pattern; line-identity fragility.
Ruling: Task 6 — tab routing must be scope-aware: for bill/order_type scope ALL lines are
Packaging (those scopes exist only to express packaging and cannot carry a condition); for
item/category/option keep the when-based split. Cost if wrong: a carry-bag-per-delivery rule
shows on the wrong tab; no stock consequence either way.
Task 6: fix round 1/5 dispatched.
Task 6: fix round 1/5 (2 addressed; commits 66495822..969a9214; 8/8 file, 111/111 v2 suite)

CORRECTION TO MY OWN RULING (found by the implementer, verified by me against
Recipe.js pre('validate')): I wrote that bill and order_type "cannot carry a condition".
That is wrong for bill. The hook refuses `variantKey` on BOTH bill and order_type, but
refuses `orderType` only on order_type — so a bill line CAN carry when.orderType. Only
order_type refuses both. The implementer declined to copy my shorthand into a comment and
wrote the narrower verified claim instead. Sixth time on this project a comment claim was
checked rather than copied, and the first time the false claim was MINE.
The scope-aware routing is unaffected: bill/order_type lines all belong to Packaging either
way. Only the justifying sentence changed.
Task 6: fix round 1/5 re-review — BOTH ADDRESSED, verified by running (not inferred):
  finding 1 mutation -> 1 failed/7 passed, "expected spy to not be called at all, but has
  been called 1 times"; finding 2 mutation -> 2 failed/6 passed with a DOM dump showing
  "Delivery box" misfiled onto Ingredients for BOTH bill and order_type targets.
  Reviewer read pre('validate') itself and confirmed the implementer's narrower comment is
  correct and MY wording was inaccurate for bill scope. No new breakage.
Task 6: complete (commits 072fda8a..969a9214, review clean, 4 minors deferred)

## Task 7 — recipes landing screen

Implementer: DONE, commit 3a48efa2, 5/5 file, 116/116 v2 suite.
Found TWO more vacuous tests in my brief (fifth and sixth in this slice, all six found by
implementers rather than reviewers):
 (a) toHaveTextContent('2') passes when the component renders coverage.covered (12) instead
     of uncovered.length (2) — substring match, "12" contains "2". Fixture coincidence.
 (b) "opens the editor on an uncovered dish" passes when the click hands the editor a
     hardcoded WRONG id and name — the tab bar is static and getRecipe is mocked regardless
     of args, so the test only proves SOME sheet opened, not the right one.
Both inherited verbatim from my brief's test code.

Task reviewer dispatched (sonnet) — asked to confirm both, prescribe the corrected
assertions, and judge whether the screen actually LEADS with what is uncovered rather than
burying it, which is the spec's stated highest-value property.
Task 7 review: Spec ✅, Approved. Screen genuinely leads with what is uncovered. Both
self-reported vacuous tests reproduced by mutation and corrected assertions prescribed
(exact-match regex; assert the sheet received the clicked dish). Other 3 tests confirmed
discriminating. One factual comment checked true.
- Important (NEW, my copy): RecipesV2.jsx:67-69 says "or put its whole category on one",
  but every click opens the editor with a fixed target.kind and there is no scope switcher
  anywhere on the screen. The sentence promises an action the screen cannot perform.
Minor (deferred): missing <SearchIcon/> in the search wrapper; category vs categoryName
  fixture naming (inert — the component reads neither); no search-filter test.

Ruling: Task 7 — fix the false promise by CORRECTING THE COPY, not by building a category
scope switcher. Adding an entry point for category-scope rules is a real feature and does
not belong in a review round. Cost if wrong: owners still cannot cover a whole category from
this screen — recorded below as a genuine product gap for the final review.

GAP FOR THE USER: there is no way to create a CATEGORY-scope rule from the recipes screen,
even though the engine, the API and the editor all support one. Covering a whole category in
one action is exactly what the uncovered list invites. Worth a follow-up.

Ruling: Task 7 ⚠️ — "RecipesV2 is not routed anywhere yet" is not a defect; Task 9 wires it
into App.jsx. Cost if wrong: nothing, Task 9 is in this same slice.

Task 7: fix round 1/5 dispatched.
Task 7: fix round 1/5 (3 addressed; commits 3a48efa2..647e5493; 5/5, 116/116)
  — exact-match regex; assertion on getRecipe call args (chosen over heading text because
    only call-args catch an id-only mutation); copy now reads "Tap one to give it a recipe".
  — I verified the key mutation MYSELF rather than dispatch a third re-reviewer after two
    prior failures: rendering `covered` (12) in place of `uncovered.length` (2) now fails
    (1 failed / 4 passed); restored 5/5; false-promise copy confirmed gone.
Task 7: complete (commits 969a9214..647e5493, review clean, 3 minors deferred)

## Task 8 — real variant options

Implementer: DONE, commit 9d5d765c. Server 28/28 (25+3), client v2 117/117 (116+1).
- Key-verbatim property proven by mutation (slugged label -> deepEqual fails).
- SEVENTH vacuous-test gap found and CLOSED, again by an implementer: the inherited
  recipeEditorSheet suite had no assertion distinguishing target.variantOptions from the
  server's, so broken Step-5 wiring would have passed all 8 existing tests silently. It
  added the missing test and proved it bites (variant-qty-sm not found).
- Caught an inconsistency in MY brief: the Task 8 Files header names RecipesV2.jsx while its
  own Step 5 names RecipeEditorSheet.jsx. CONFIRMED by me — the header at plan line 6 of that
  task is wrong. The implementer edited RecipeEditorSheet.jsx and reasoned that RecipesV2 has
  no priceVariants at target-construction time so it structurally cannot be the fix point.
  That reasoning is sound; the reviewer is asked to confirm it independently.
Task 8 review: Spec ✅, Approved — NO Critical or Important findings (first clean review of
  the slice). Reviewer reproduced BOTH mutations for real (server slugged-key: 27/28 with the
  deepEqual 'small'/'large' vs 'sm'/'lg' diff; client prop revert: 8/9 at variant-qty-sm) and
  ran both full suites (28/28, 117/117). Confirmed RecipesV2.jsx has a ZERO-line diff and that
  listRecipes selects only `scope match lines yield`, so it structurally cannot supply
  priceVariants — the implementer's deviation from my Files header was correct.
Minor (deferred): no test for category/option scope returning [] (same guard as the covered
  cases); the defensive filter(v => v?.key) is unreachable via Mongoose validation.
Task 8: complete (commits 647e5493..9d5d765c, review clean)

## Task 9 — route the editor, retire StockLinkPage from v2

Implementer: DONE, commit 11b9be78, 142/142 across v2 + components/inventory.
StockLinkPage.jsx / RecipesMixes.jsx / PackagingRules.jsx all correctly NOT deleted —
legacy branches still render them for the 51 flag-off outlets.

NINTH defect in my plan, and the most damaging one yet had it shipped: my brief's redirect
target was `/owner/inventory/recipes`. VERIFIED BY ME — App.jsx has no `/owner` prefix
anywhere; OwnerRoot mounts at path="/". That redirect would have hit the catch-all and
bounced the user to /login. The implementer used `/inventory/recipes`, corroborated against
InventoryHome.jsx's existing navigate() calls and routeWiring.test.jsx.

Reference check: 14 hits for StockLinkPage/stock-links, all either the edited route or
legacy-only files. No dangling references.
Task 9 review: Spec ✅, Approved — no Critical or Important. Reviewer traced the redirect
target itself (no /owner prefix; OwnerRoot at path="/"; the brief's path would hit the
catch-all at line 339 -> /login), confirmed RecipesV2 resolves AND that the redirected screen
can actually do the retired screens' job (RecipeEditorSheet has a working Packaging tab), and
ran routeWiring.test.jsx (11/11) plus the 142-test sweep.
Loading-window hazard: NONE — InventoryV2Gate returns null until restaurant resolves and only
picks a branch afterwards, so <Navigate> is inert JSX during the window. Distinct from the
historical DailyStockGate bug, and neither route uses that gate.
Minor (deferred): my brief cites "Spec §3" for the StockLinkPage quote, which actually lives
at 2026-08-11-rule-conditions-and-purchasing-design.md:107 under §2.5. Quote verbatim.
Task 9: complete (commits 9d5d765c..11b9be78, review clean)

## Task 10 — whole-slice gate (run by the controller; creates no code)
Step 1 — server v2 suite: 406/406 pass, 0 fail.
Step 2 — client v2 + components/inventory + recipesV2 api: 18 files, 150/150 pass.
Step 3 — no second mount point: all four v2 recipe routes live in routes/v2/stock.routes.js.
  The /inventory/recipes hits in inventory.routes.js are PRE-EXISTING LEGACY routes on the
  legacy inv.* controller; this branch's only addition to that file is the v2 router mount
  (5 lines, from slice 3). Verified against the merge base.
Step 4 — no update operators in recipe.controller.js: zero usages; the only match is the
  comment explaining why .save() is mandatory. pre('validate') still runs on every write.
Step 5 — manual pass on Sip & Kush: FOR THE USER, not run here.
Task 10: complete (gate green)

## Final whole-slice review (opus) — ready to merge, 3 Important

All six load-bearing properties verified BY MUTATION in a throwaway worktree (not by
reading): .save()->findOneAndUpdate RED; toPayload(lines)->toPayload(shown) RED; key
label-derived RED; production refused on write/delete/list all RED; PACKAGING_ONLY_SCOPES
emptied RED; tenancy on empty-save delete RED. Suites re-run: 406/406 and 150/150.

I1 RecipeEditorSheet.jsx:114-116 — addLine hardcodes when.orderType:'delivery' on the
  Packaging tab. On an order_type rule that is the ONLY tab that renders lines, and
  Recipe.js:119-122 refuses orderType on order_type scope as redundant — so the first save
  of every new line on an order_type rule 400s. From my brief.
I2 RecipesV2.jsx + App.jsx:274 — no create affordance for any non-item scope, while Task 9
  redirects /inventory/packaging to this screen. A v2 outlet with no migrated packaging rule
  can no longer express "one carry bag per delivery".
I3 RecipeEditorSheet.jsx:9,71-76 — the "Served with" tab is byte-identical to "Ingredients";
  `shown` branches only on 'packaging'. Zero tests; 'served' appears nowhere else.
M4 EIGHTH vacuous test, as predicted: recipeCoverage.test.js's scope-exclusion test passes
  when EITHER filter is dropped alone (they are redundant) — its comment claims it catches
  "either of these". Catches neither singly.
M5 recipeCoverage.js:16-20 false comment — "a dish that can no longer sell is simply not a
  document" is wrong; MenuItem.isAvailable:false persists, so 86'd dishes inflate the count.

CORRECTION TO MY OWN RULING (reviewer, and it is right): I recorded Task 7's missing
category/scope create affordance as a deferrable "product gap". Combined with Task 9's
redirect it is a REGRESSION, not a pre-existing gap — Slice 5 removes a capability that
legacy outlets have. Reclassified as I2 and being fixed in this wave.

Ledger triage accepted: must-fix-before-merge = Task 6's "tab-aware add untested" (it is
the exact missing test that produced I1). Must-fix before the flag is enabled anywhere
(NOT a merge blocker) = Task 3's cross-family unit check — the only deferred item that
yields a silently wrong stock number, and easy to hit because UnitPicker offers every unit
regardless of family. Everything else stands.

## Final fix wave — all 5 ADDRESSED (commits 11b9be78..85725bfc; 406/406, 153/153)

Re-review verified every one by mutation, not reading: probed the real Recipe model for fix 1
(old payload rejected with the exact redundancy error, new payload valid); confirmed fix 2 did
NOT revert the redirect and that nothing in v2 runtime reads models/PackagingRule.js;
reproduced all three filter-drop outcomes for fix 4 (each alone GREEN, both RED); traced
isAvailable's full lifecycle for fix 5. No new breakage. No false comments — every cited file
opened and checked.

Ruling: the empty-Ingredients-tab quirk is now IMPORTANT, not Minor, and I am fixing it
rather than surfacing it as a residual. Severity depends on reachability, and fix 2 changed
that answer: it is now the guaranteed first landing for every rule created with the new
"Every bill" / order-type buttons, where the tab is unconditionally empty and "Add ingredient"
produces no visible change (line lands outside `shown`, qty unfillable, toPayload drops it).
Shipping a create button whose first screen reads as broken would undermine the very
regression fix it belongs to. The change is one line — default the initial tab from the same
PACKAGING_ONLY_SCOPES constant that drives `shown`, so the two cannot drift. Cost if wrong:
a dish target could open on the wrong tab, which the new test pins.
