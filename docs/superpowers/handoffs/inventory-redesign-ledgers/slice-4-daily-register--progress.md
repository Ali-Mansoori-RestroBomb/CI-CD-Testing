# SDD ledger — plan: docs/superpowers/plans/2026-08-06-inventory-redesign-slice-4-daily-register.md

Worktree: /Users/dashdub/Documents/SaaS/inventory-redesign
Branch: feat/inventory-redesign
Start commit: f62b5372 (merge of origin/test — branch 0 behind; test == main == d4d72a55)

11 tasks. The end-of-day register: only what is due today, grouped by location,
variance as a percentage with 3/5 bands, stock applied once at close, and a reopen
that reverses its own rows instead of destroying the ledger.

Pre-merge state at start: v2 surface 398/400 (the 2 failures are pre-existing
quickPurchase harness timeouts, verified identical at the merge-base in an earlier
session); v2 client 66/66.

Merge note: origin/test brought 108 files and one conflict, in
server/src/controllers/inventory.controller.js — both sides added at the same import
spot (mine: isInventoryV2 + the refuseIfInventoryV2 helper; theirs: staffRoom).
Resolved by keeping both; verified staffRoom is used and all five v2 guards survive.

Pre-flight scan: clean. Two things noted, neither a plan/rubric conflict:
- Task 5 forbids a stock write in patchRegister. A reviewer could read "no write" as
  an omission; it is the headline fix of the slice (legacy wrote on every keystroke).
  Every reviewer dispatch must carry it as a stated REQUIREMENT with its reason.
- Task 7's reopen deliberately does NOT delete ledger rows and does NOT recompute
  stock from the whole ledger, both of which legacy does. Same treatment.

Environment facts carried forward:
- Node v22.12.0: `node --test <dir>` does NOT recurse — pass explicit globs.
- If a suite stalls, re-run that file alone with --test-concurrency=1.
- Client: `npx vitest run <path>` from client/.
- Known pre-existing failures: quickPurchase (2), expenses.controller summary (2).

---

S4 Task 1: implemented 5894f72b (10/10 target, 39/39 v2 models).
S4 Task 1: review — SPEC ✅, QUALITY Approved. NO FINDINGS.
  Reviewer compared the variance-reason enum character-by-character against legacy
  DailyStock.js:14 — exact match. counted defaults to null not 0. Collection pinned
  explicitly as the third mongoose.model() arg, matching all three sibling v2 models.
  Nothing existing reads the new collection or field (grepped) — inert.
  submissions[] shape judged sound for exact-generation reversal; reversedAt defaults
  null so "not yet reversed" is unambiguous.
S4 Task 1: complete (commits f62b5372..5894f72b, review clean)

S4 Task 2: implemented 1afa3f99 (13/13, ~0.9s, no DB).
S4 Task 2: review — SPEC ✅, QUALITY Approved. No Critical/Important.
  MY BRIEF WAS WRONG and the implementer caught it. Test (e)'s title says "3% is amber"
  while its second assertion expected green for counted:3 — which works out to exactly
  -3%, i.e. the amber boundary, and its own third assertion asserts amber for the mirror
  +3% case. The reviewer re-derived the arithmetic independently and confirmed: the
  implementation is a byte-for-byte transcription of the brief and only the wrong
  expected value was corrected. Legitimate, not a test bent to fit broken code.
  Deferred minor: the red threshold is pinned at exactly +5% but not at exactly -5%.
    bandFor uses Math.abs uniformly so an asymmetry bug is unlikely; amber IS pinned
    on both signs.
  Deferred minor: a JSDoc line reads "the signed absolute variance", which is
    self-contradictory phrasing. Does not misdescribe behaviour.
S4 Task 2: complete (commits 5894f72b..1afa3f99, review clean)

S4 Task 3: implemented cc60de2d (11/11 countDue, 306/306 v2 surface).
S4 Task 3: review — SPEC ✅, QUALITY changes requested.
  MY BRIEF WAS WRONG AGAIN, twice over, and both were caught:
  1. The implementer found dateRangeInTZ(now, tz, 'day') is buggy — `raw` must be a
     'YYYY-MM-DD' string; the daily branch does raw.split('-') and a Date throws. It
     added ymdInTZ and called dateRangeInTZ(ymd, tz) with period undefined. The reviewer
     confirmed against TEN other call sites in the repo, all of which pass a string and
     leave period undefined, and verified empirically under TZ=UTC and TZ=Asia/Kolkata
     that ymdInTZ resolves in the OUTLET's zone, not the server's.
  2. Important: MY TIMEZONE TEST PROVES NOTHING. The reviewer implemented three naive
     alternatives (24h subtraction, UTC-day equality, server-local-day equality) and ran
     them against the suite — ALL THREE PASS ALL FOUR isDue cases under both TZ settings.
     Case (d)'s lastCountedAt (18:00Z) is chronologically AFTER NOW (14:30Z), so every
     naive form trivially answers "not due" and the disagreement window is never entered.
     Code is correct; the assertion the task rests on is vacuous. → fix round 1.
  CARRY INTO TASK 4 (the reviewer's cannot-verify): countDue never reads the Restaurant
    document — its timeZone parameter merely defaults to 'Asia/Kolkata'. The
    "timezone is not optional" guarantee is only as good as Task 4's call site actually
    resolving restaurant.settings.timezone and passing it in. Task 4 must do that, and
    a test should pin it.
S4 Task 3: fix round 1/5 (PARTIAL — 1 of 3 naive forms caught; commits cc60de2d..46afcff5)
  Implementer added case (d2) and honestly reported verifying only the 24h form.
  Re-reviewer wrote a scratch script implementing all three naive predicates and ran
  them under BOTH TZ=Asia/Kolkata and TZ=UTC. (d2) catches form (1) only. Form (2)
  (UTC-day equality) and form (3) (server-local-day) still pass the whole suite.
  Why: (d2)'s two moments fall on different UTC dates as well as different IST business
  days, so the UTC-day check agrees for the wrong reason. And under an IST host, form (3)
  is LITERALLY EQUIVALENT to the correct rule — no daily case can catch it there. That is
  exactly why this bug class survives a developer's machine and shows up in production.
  → fix round 2, adding the mirror case: lastCountedAt 2026-08-10T20:00:00Z (01:30 IST,
    still inside the same IST business day as NOW) expecting NOT due. Its UTC date differs
    from NOW's, so form (2) wrongly says due. Verified empirically by the re-reviewer.
S4 Task 3: fix round 2/5 (addressed — case (d3), the mirror; commits 46afcff5..5306d865)
  Discrimination table, run empirically under BOTH host TZs:
    form (1) 24h subtraction      — caught by (d2), both TZs
    form (2) UTC-day equality     — caught by (d3), both TZs
    form (3) server-local-day     — caught by (d3) under TZ=UTC; UNCATCHABLE under IST
  Form (3)'s uncatchability was VERIFIED as a mathematical identity, not an excuse:
  India has no DST, so under an IST host toDateString and the Intl-based business-day
  boundary apply the identical constant +05:30 offset to the same instants — they are
  literally the same function there. No (last, now) pair can force divergence. Recorded
  as a property rather than papered over, which is the right outcome.
  Real isDue matched expectations under both host TZs, confirming ymdInTZ ignores
  process.env.TZ and uses the explicit zone.
S4 Task 3: complete (commits 1afa3f99..5306d865, review clean)

S4 Task 4: implemented f462cff6 (11/11 register, 319/319 v2 surface).
S4 Task 4: review — SPEC ✅, QUALITY changes requested.
  Timezone gap from Task 3 CLOSED and genuinely pinned: the reviewer recomputed both
  zone boundaries by hand and confirmed test (k)'s lastCountedAt sits strictly between
  Kolkata's and New York's business-day starts, so reverting to the hardcoded default
  really does flip it. Implementer verified the same empirically.
  Restaurant.js deviation VERIFIED NECESSARY on both halves: flags is an implicit strict
  sub-schema (no strict:false anywhere), and set-store-flag.js builds its known-name list
  from Restaurant.schema.paths and hard-exits on anything else — so without the
  declaration no tooling could ever switch the flag on. A gap in MY plan.
  Also verified clean: waste/adjustment excluded from both buckets; production rows are
  positive-delta by construction so summing them into purchases is safe; opening written
  only in the creation branch; every query restaurantId-scoped; guard ordering means the
  tenant check precedes the flag lookup.
  - Important: register creation is a check-then-act against a unique index. Two staff
    opening at once → the loser gets an unhandled E11000 as a bare 500 instead of the
    register the winner just made. The existing idempotency test is sequential and cannot
    catch it. orderStockClaim.js already has the right first-to-ack pattern.
  - Minor (folded in — returns a WRONG answer, not an error): parseRegisterDate accepts
    2026-02-30, which rolls over to March 2 rather than becoming Invalid Date, so a
    malformed date silently resolves to a DIFFERENT valid register. From my brief.
  - Minor (folded in): requireDailyRegisterV2 has no test of its own, though its sibling
    requireInventoryV2 does — and in slice 3 the absence of exactly that coverage was
    raised as Important, since the gate is the sole thing keeping a feature dark.
  → fix round 1.
S4 Task 4: fix round 1/5 (3 addressed, 0 open — findOneAndUpdate upsert with $setOnInsert;
  parseRegisterDate now round-trips y/m/d and rejects 2026-02-30; dedicated 6-case
  requireDailyRegisterV2 suite; 11->13 register tests + 6 new; commits f462cff6..fb7ea260)
  Concurrency test (m) verified to GENUINELY overlap — fire() is called twice with no
  await between, so both invocations reach the null check before either resolves. Not a
  fixture that serialises.
  Implementer reverted each fix and reproduced its bug before re-applying (E11000 seen).
  RULING on upsert vs catch-11000: plain upsert accepted. Reviewer's reasoning —
  MongoDB has documented server-side dedup-and-retry for concurrent upserts on a unique
  index since 4.2, this is a single-document upsert on a non-sharded deployment against
  the very index being raced, retryable writes on by default, and 200 concurrent trials
  produced zero errors on the target 8.2.6. A catch-and-retry would be another path to
  test for a failure mode backed by a server guarantee rather than luck. Would revisit
  only for a sharded cluster or an older Mongo.
S4 Task 4: complete (commits 5306d865..fb7ea260, review clean)

S4 Task 5: implemented 256a5e34 (22/22 register, 330/330 v2 surface).
S4 Task 5: review — SPEC ✅, QUALITY changes requested.
  HEADLINE REQUIREMENT CONFIRMED: no stock write on the patch path. Reviewer grepped the
  whole file — the only .stock reference is a read. Test (b) reproduces the literal
  "type 4, then 4.2" scenario and proves StockLog.countDocuments is unchanged.
  buildRegisterBody extraction verified behaviour-neutral field-by-field; the one real
  change (totalActive's countDocuments moving into the same Promise.all) has no
  observable effect and the implementer flagged it rather than hiding it.
  - Important: tests (c)-(h) mutate stock via openRegisterWith without assertInvariant().
    FIFTH task across this project with this exact gap, and it keeps coming from my
    brief's own test code.
  - Minor: reviewer called the variance/band clearing block a no-op and test (c)'s
    band===null assertion vacuous. RULING — right about today, wrong about Task 6:
    submit FREEZES variance/variancePercent/band onto the document, and after a reopen a
    patch clearing `counted` must clear them too or the register shows a band for an
    uncounted row. Block stays, with a comment saying when it goes live. Cross-task
    context the reviewer could not have had.
  - Minor (folded in): validation ran over entries that will be silently skipped, so a
    garbage row for a foreign ingredientId could 400 an otherwise-valid patch. Ruled:
    resolve matching entries first, validate those only — consistent with the brief's
    "ignored, not an error" rule, while keeping validate-all-before-write for real rows.
  - Minor (folded in): varianceNote has maxlength 200 but no pre-save check, so an
    over-length note surfaces as a 500 rather than a clean 400.
  → fix round 1.
S4 Task 5: fix round 1/5 (4 addressed, 0 open — invariant asserts on (c)-(h); validation
  narrowed to matched entries with validate-all-before-write preserved for real rows;
  varianceNote length check returning a clean 400; clearing block kept with its
  when-it-goes-live comment and no unfalsifiable test; 22->24 tests; commits
  256a5e34..462810b4)
  NOTE: the implementer's first attempt was killed by a watchdog mid-sweep with the work
  uncommitted. I verified both suites myself (24/24 and 344/344) and resumed the agent to
  commit and report rather than committing for it — a controller commit would skip the
  scoped re-review. The report records which run belonged to whom.
S4 Task 5: complete (commits fb7ea260..462810b4, review clean)

S4 Task 6: implemented d013eb3a (64/64 register+actions, 343/343 v2, 18/18 dependents).
S4 Task 6: review — SPEC ✅, QUALITY Approved. No Critical/Important.
  MY BRIEF WAS WRONG AGAIN: tests (b) and (j) used openWith(10,5)+count(4), which the
  reviewer re-derived as opening 10, purchases 0, theoretical 5, counted 4 → variance +1
  → 20% → RED, and red demands a reason under the brief's own gate two paragraphs later.
  Self-contradictory as written. Implementer added varianceReason; reviewer ruled it the
  minimal fix, noting that changing `counted` to a green value would have zeroed the
  delta and defeated (b)'s whole purpose. Gate confirmed unweakened.
  Per-submission id CONFIRMED: submitId minted fresh per call, used as referenceId, and
  doc._id is never used as a ledger reference anywhere. Task 7 has an unambiguous key.
  Reviewer praised the single-buildRegisterBody design: one computation feeds the reason
  gate, the changes array, the frozen doc fields and the response summary, so the frozen
  figures cannot skew from what was reported.
  THE STANDING INSTRUCTION WORKED — the implementer added invariant assertions BEYOND
  what the brief showed, the first task where that gap did not have to be caught.
  Deferred minor: no atomic guard against two concurrent submits (largely self-healing —
    `set` semantics zero the second delta, and Mongoose __v versioning throws on the
    second save). Deferred minor: the lastCountedAt updateMany runs after doc.save(), so
    a failure there submits the register without the cadence stamp.
S4 Task 6: complete (commits 462810b4..d013eb3a, review clean)

S4 Task 7: implemented 072043ec (43/43 register, 352/352 v2, legacy dailyStock diff empty).
S4 Task 7: review (opus) — SPEC ✅, QUALITY changes requested.
  All three legacy destructive behaviours confirmed ABSENT: no deleteMany anywhere in
  controllers/v2, no whole-ledger aggregation, and $inc on stock appears exactly once in
  the entire v2 tree (inside stockLedger.service.js). Role-check ordering verified
  load-bearing — requireInventoryAccess admits manager and cashier, so the controller
  check is what actually stops them, and test (i) would catch a regression because it
  creates no register at all. Reversal rows typed `adjustment`, which movementSince
  excludes, so a reopened register's figures are not polluted by its own reversals.
  - IMPORTANT: two concurrent reopens both read the pre-reversal set and both apply,
    leaving stock one register-delta too high. AND verifyLedgerInvariant CANNOT SEE IT —
    both reversal sets are in the ledger so stock === Σ(quantity) still holds. The
    slice's whole safety net is blind to this corruption. Fixing with the same
    first-to-ack claim getRegister already uses. → fix round 1.
  - Minor: the "queried at most once" comment is false — a save() failure after the
    stock change re-queries the same submission. Harmless (the row set is self-cancelling
    so negating it applies zero net delta) but for a different reason than stated.
  - Minor, MY DEFECT: test (c) does not catch what it is named for. Rice has cadence
    'never' so it never enters doc.entries, and legacy reopen only recomputes what IS in
    doc.entries — the test passes against the very algorithm it guards against. (b)'s row
    count is currently the ONLY test between this and legacy behaviour. Fix: movement
    between submit and reopen, assert 12; a whole-ledger recompute gives 11.
  - Minor: (d), (e), (h) mutate stock without assertInvariant().
  - Minor: `reversed` reports rows found, not deltas applied.
  - Minor, MY ERROR FROM TASK 5: the patchRegister clearing comment claims it stops a
    stale band showing after reopen. False — buildRegisterBody recomputes all three on
    every read and never reads the stored values. The clearing is still right as
    document hygiene; my stated reason was wrong. Correcting it.
  RULINGS: the missing {restaurantId, referenceType, referenceId} index is deferred —
    reopen is rare and owner-initiated, so cost not correctness. lastCountedAt NOT
    restored on reopen is accepted and documented: someone physically counted that shelf,
    and reopening corrects the number rather than the fact that a count happened.
S4 Task 7: fix round 1/5 (6 addressed, 2 NEW from the fix itself; commits 072043ec..2453c84b)
  Atomic claim confirmed real: findOneAndUpdate on {_id, status:'submitted',
  submissions:$elemMatch{submitId, reversedAt:null}} with positional $, before any
  StockLog read; loser 409s having touched nothing. Test (j) judged deterministic —
  both calls dispatch their findOne in the same synchronous tick, Mongo serialises the
  claim at document level, and the only wobble (the loser's status code) would FAIL
  loudly rather than silently pass.
  (c) arithmetic verified: recompute sums 10-5-1+7 = 11, test asserts 12. Reviewer also
  noted (c) alone still would not catch a DELETE-then-resum (which also gives 12) —
  (b)'s row-count assertion is what covers that. (b)+(c) together are sufficient.
  TWO NEW ITEMS, both consequences of the fix I MANDATED → fix round 2:
  - The release/retry path is correct but entirely untested. Untested error-recovery
    code is the kind that turns out not to work when it finally runs.
  - Claim-before-work moved the status flip AHEAD of the reversal, so a submit landing
    in that window proceeds against un-reversed stock and the compensating delta lands
    on top — a closed register reading one register-delta below actual stock. Invariant
    still holds, so semantic drift not corruption. Fixing with a symmetric claim in
    submitRegister, which ALSO closes the Task 6 deferred minor about concurrent submits.
    Instructed to place the claim AFTER the gates, so a submit refused for a missing
    reason does not first take the register out of draft.
S4 Task 7: fix round 2/5 (2 addressed, 0 open — release path tested by mocking
  StockLog.insertMany, which is applyStockChange's FIRST write so the real path fails
  genuinely; the test also proves the RETRY, not just the restored state. submitRegister
  gained the same atomic claim, placed AFTER the gates as instructed. 44->46 tests,
  5 consecutive clean runs; commits 2453c84b..947fb173)
  ACCEPTED LIMITATION, with a pre-launch gate: submit's claim closes submit-vs-submit and
  submit-before-reopen's-claim, but a submit landing DURING an in-flight reopen can still
  compute against not-yet-reversed stock. Closing that needs a transaction or a lock
  spanning both handlers. Reviewer agreed this is the right stopping point given the
  invariant holds throughout (wrong number, not broken ledger), reopen is owner-only and
  rare, and both flags are false on all 49 outlets — BUT explicitly requires revisiting
  it with a transaction BEFORE those flags are ever switched on in production.
  >>> CUTOVER GATE: do not enable flags.dailyRegisterV2 on any outlet until the
  >>> submit/reopen interleaving is closed with a transaction or a shared lock. <<<
S4 Task 7: complete (commits d013eb3a..947fb173, review clean)

S4 Task 8: implemented 1d0b3d58 (12/12 new, 57/57 related).
S4 Task 8: review — SPEC ✅, QUALITY changes requested.
  CLI deviation verified correct: migrate-inventory-v2.js genuinely uses the
  import.meta.url guard, reads process.env.MONGODB_URI directly, and imports no dotenv.
  Pre-existing convention, not a gap introduced here.
  - Important: A FALSE CITATION, and the most consequential one yet. The comment says
    dry-run-by-default matches "every other script in this repo (see migrate-inventory-v2.js)"
    — but that script has NO --apply gate and ALWAYS writes. Someone trusting the citation
    could run a live production migration expecting a preview.
  - Important: the percentile pool includes items that can never be daily/weekly.
    score-0, isPackaging and never items are ranked BEFORE being force-overridden to
    monthly, so they consume slots and push real fast-movers down a band. Reviewer's
    worked case: packaging at 20000 + Paneer at 300 → Paneer lands monthly despite being
    the only real candidate. MY BRIEF'S reference algorithm ranked everything.
    RULING: partition first. isPackaging / score<=0 / currently-never are set aside and
    take monthly (or keep never); n and both cutoffs are computed over the REMAINING
    candidates only. The intent is "the top 20% of what is worth counting", and an item
    forced to monthly regardless is not a candidate. At scale this is the difference
    between a cloud kitchen counting food daily and counting carry bags daily.
  - Minor (folded in): brief test (f) asserts only the packaging item's own cadence,
    never the co-existing real candidate's — exactly where the dilution surfaces.
  → fix round 1.
S4 Task 8: fix round 1/5 (3 addressed, 0 open — citation corrected to backfill-order-gst.js
  and the reviewer VERIFIED that script genuinely has the --apply gate, so the replacement
  is not itself wrong; partition covers all three categories with `never` checked first so
  the opt-out wins even for packaging, and cutoffs computed from candidates.length only;
  extended test (f) arithmetic verified — old code gives Paneer monthly (n=2, cutoff=1,
  index 1), new code gives daily (n=1, cutoff=1, index 0), so it genuinely discriminates;
  commits 1d0b3d58..f1adcf01)
S4 Task 8: complete (commits 947fb173..f1adcf01, review clean)

S4 Task 9: implemented 4a9b47a3 (7/7 new, 60/60 sibling v2 client suites).
S4 Task 9: review — SPEC ✅, QUALITY changes requested.
  Verified clean: no .sort() in the component; "see all" target confirmed a real live
  route in App.jsx; the 403 wording matched verbatim against requireDailyRegisterV2.js;
  fmt imported not copied; no App.jsx or existing-screen edits; no comment overclaiming.
  - Important, MY FIXTURE'S DEFECT and the THIRD time in this slice: the "renders in
    server order" test cannot catch a client sort. Two compounding reasons — the server
    ALWAYS returns locations alphabetically (countDue localeCompare + controller .sort()),
    and the fixture's list is already alphabetical, so [...locations].sort() renders
    identically; and every fixture location holds exactly one row, so a within-group
    name sort is equally invisible. Fix: non-alphabetical location order plus two rows
    in one location in non-name order, with BOTH discrimination checks run.
  - Minor: the report justified py-1 on the "see all" link as meeting the 44px tap
    target; it adds ~8px, landing near 24px, and an inline caption link is WCAG-exempt
    anyway. Claim exceeds what the CSS delivers — same pattern, smaller stakes.
    min-h-[44px] on the rows judged warranted and kept.
  → fix round 1.
S4 Task 9: fix round 1/5 (2 addressed, 0 open — fixture reworked to locations
  ['walk-in','bar','dry-store'] (non-alphabetical) with walk-in holding Zinfandel before
  Absinthe (non-name order); both group order and within-group order asserted in the same
  block; reviewer traced both injections by hand and confirmed each would now fail. Link
  padding dropped for the WCAG inline exception and the report's overclaim corrected
  IN PLACE rather than contradicted later; commits 4a9b47a3..4d4a268c)
S4 Task 9: complete (commits f1adcf01..4d4a268c, review clean)

S4 Task 10: implemented 672eed7a (18/18 target, 71/71 sibling v2 client suites).
S4 Task 10: review — SPEC ✅, QUALITY Approved. NO FINDINGS.
  THE RECURRING-FIXTURE LESSON LANDED: the implementer PROACTIVELY replaced three of my
  fixtures whose variancePercent/band pairs agreed with what bandFor() would independently
  produce — so a client ignoring row.band and re-deriving from the percentage would have
  passed all three. Reviewer traced bandFor() by hand and confirmed the replacements
  genuinely disagree with re-derivation, including a null-percent case that has no
  percent-based derivation at all. First task where this was caught before review.
  It also added a zero-vs-null test the brief's own null check could not catch: '' -> null
  passes under both the correct `next === '' ? null : Number(next)` and a buggy
  `Number(next) || null`; typing '0' distinguishes them.
  Reason list verified character-identical to VARIANCE_REASONS, and the component's
  citation of the legacy enum verified accurate. Band rendered as given, no variance.js
  import, no threshold re-implementation. Tap targets are real min-h-[44px], not padding
  — explicitly checked against the Task 9 padding defect.
  Cannot-verify resolved by me: patchRegister DOES return recomputed band/variancePercent
  per row (Task 5 returns { ok, ...buildRegisterBody(...) }), so saveEntry's merge is correct.
S4 Task 10: complete (commits 4d4a268c..672eed7a, review clean)

S4 Task 11: implemented be28e023 (12 files / 101 tests green).
S4 Task 11: review — SPEC ✅, QUALITY changes requested.
  Route safety verified individually: InventoryRouteGate.jsx zero diff; legacyQuery and
  newQuery preserved verbatim; alsoRequiresFlag genuinely optional with the 13-case gate
  suite passing UNCHANGED; owner-gate comment matches the server's real check ordering;
  tap targets are real min-h-[44px].
  MY BRIEF SHIPPED A TIME BOMB: the submit test asserted a hardcoded URL containing
  '2026-08-11', but DailyRegisterV2 derives its date from the real clock via todayKey(),
  not from the mocked payload — so it only ever passed on that literal calendar day and
  was ALREADY FAILING. The implementer caught it; the reviewer confirmed by running the
  original against the real component and watching it fail. The replacement derives the
  URL from the component's own first request and is structurally clock-independent,
  since registerV2.js builds both URLs from the same base(rid, date) helper.
  - Important: the DARK-SHIP GATE HAS NO TEST. The logic is correct, but the only two
    files mentioning dailyRegisterV2 hardcode it true and mock useRestaurant directly on
    the screen, bypassing the gate; routeWiring renders screens directly and never
    exercises /daily-stock. So the one behaviour keeping this feature off — v2 outlet
    WITHOUT the register flag still gets legacy — is unverified. → fix round 1.
S4 Task 11: fix round 1/5 (1 addressed, 0 open — two mirrored dark-ship cases added to
  inventoryV2Gate.test.jsx: v2-on/register-flag-absent renders LEGACY, both-on renders V2.
  The pair is load-bearing; either alone would pass a component stuck on one branch.
  13 -> 15 cases, the original 13 untouched, component unmodified; commits be28e023..136ab782)
S4 Task 11: complete (commits 672eed7a..136ab782, review clean)

=== ALL 11 TASKS COMPLETE. Whole-slice review next. Range f62b5372..136ab782 ===

=== FINAL WHOLE-SLICE REVIEW (opus, 20 commits f62b5372..136ab782) ===
SHIP WITH FIXES. 11 findings. Fix wave ran as 1a69e7b9 + 7185e94c + dd654018 (754
insertions / 15 files) — it completed despite the dispatch being interrupted.

=== SCOPED RE-REVIEW OF THE FIX WAVE (opus, 136ab782..dd654018) ===
ALL 12 ADDRESSED. Verified by me first: 386/386 server, 109/109 client.
  Finding 1's new-component choice judged sound — InventoryV2Gate has a LITERAL zero
  diff so every Slice 3 call site is untouched, and DailyStockGate is referenced only by
  the /daily-stock route.
  Finding 4's ordering: the submissions entry is $pushed in the SAME atomic write that
  $sets status:'submitted', after the gates and before applyStockChange. Safe both ways —
  if applyStockChange throws, the claim is released AND the submitId $pulled, conditioned
  on status:'submitted' so it cannot stamp over a concurrent op; if the freeze throws
  AFTER stock moved, the claim is deliberately NOT released so the movement stays
  reachable through submissions. Both paths have non-vacuous tests.
  Cutover gate confirmed in BOTH durable places, each naming what is closed, what remains
  open, and that verifyLedgerInvariant is blind to it.

TWO NEW BREAKAGES INTRODUCED BY THE FIX WAVE:
  - HIGH: DailyStockGate returns `legacy` while restaurant is null, and on this route
    legacy is InventoryRouteGate, which with no ?tab redirects to /owner/inventory.
    OwnerLayout starts restaurant null on EVERY mount, so any refresh/bookmark/direct hit
    of /owner/daily-stock redirects a fully-flagged outlet away BEFORE its flags arrive —
    the v2 register is reachable only by warm in-app navigation. Reviewer verified
    empirically. Zero live impact (flags false everywhere) but defeats the feature at
    cutover. → one more fix round, scoped to this alone.
  - LOW (deferred, unreachable from the UI): a PATCH carrying the same ingredientId twice
    now 500s on an arrayFilters conflict; the old doc.save() was last-wins.
RESIDUALS RECORDED, not regressions:
  - Finding 5's fix INVERTS the phantom-variance window rather than eliminating it: an
    order landing between openedAt and the stock read is now counted in BOTH opening and
    theoretical. Same magnitude, opposite sign.
  - A patch landing between submit's read and submit's claim leaves the closed register
    showing Y while the ledger moved X — same family as the documented cutover race; the
    gate comment names only submit-vs-reopen.
  - applyStockChange writes ledger before stock, so a failure between them still orphans
    rows when the release path $pulls the submission. Pre-existing, not introduced.
