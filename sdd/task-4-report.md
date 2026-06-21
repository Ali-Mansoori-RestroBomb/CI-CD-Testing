# Task 4 Report: PnlAdjustment Model

## TDD Workflow

### RED Phase: Verify Test Fails
Command executed:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/repairtree/server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/pnlAdjustment.test.js
```

**Output Summary:**
```
# getPath: MongoMemoryServer: Possible version conflict
#   SystemBinary version: "7.0.2"
#   Requested version:    "8.2.6"
#   Using SystemBinary!
# Subtest: PnlAdjustment model
...
error: "Cannot find module '/Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/repairtree/server/src/models/PnlAdjustment.js' imported from /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/repairtree/server/src/models/pnlAdjustment.test.js"
code: 'ERR_MODULE_NOT_FOUND'
# tests 3
# pass 0
# fail 0
# cancelled 3
```

**Result:** RED ✓ — test fails due to missing module as expected.

---

### GREEN Phase: Verify Test Passes

**Model Implementation** (`server/src/models/PnlAdjustment.js`):
- Created Mongoose schema with exact fields per brief:
  - `restaurantId` (ObjectId, ref Restaurant, required, indexed)
  - `occurredAt` (Date, required)
  - `label` (String, required, trimmed)
  - `amount` (Number, required, min 0.01)
  - `pnlGroup` (enum: 'cogs'|'labour'|'operating'|'other', required)
  - `note` (String, default empty)
  - `recordedBy` (subdoc: userId, name, role)
  - `timestamps: true` (createdAt/updatedAt auto-generated)
- Compound index on `{ restaurantId, occurredAt }` for efficient P&L timeline queries
- Guard pattern: `mongoose.models.PnlAdjustment || mongoose.model(...)`
- ES module export: `export default`

**Test Execution After Model Creation:**
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/repairtree/server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/pnlAdjustment.test.js
```

**Output Summary:**
```
# getPath: MongoMemoryServer: Possible version conflict
#   SystemBinary version: "7.0.2"
#   Requested version:    "8.2.6"
#   Using SystemBinary!
# Subtest: PnlAdjustment model
    # Subtest: rejects amount below 0.01
    ok 1 - rejects amount below 0.01
    # Subtest: rejects invalid pnlGroup
    ok 2 - rejects invalid pnlGroup
    # Subtest: accepts a valid depreciation adjustment
    ok 3 - accepts a valid depreciation adjustment
1..3
ok 1 - PnlAdjustment model
# tests 3
# suites 1
# pass 3
# fail 0
```

**Result:** GREEN ✓ — all 3 tests pass.

---

## Test Coverage

1. **Test 1:** `rejects amount below 0.01` — validates Mongoose min constraint
2. **Test 2:** `rejects invalid pnlGroup` — validates enum enforcement
3. **Test 3:** `accepts a valid depreciation adjustment` — ensures valid doc construction

---

## Files Modified

1. **Created:** `server/src/models/PnlAdjustment.js` (23 lines)
   - Defines Mongoose schema with all required fields
   - Implements proper indexing strategy
   - Uses guard pattern for singleton model

2. **Created:** `server/src/models/pnlAdjustment.test.js` (27 lines)
   - Node test runner with MongoDB Memory Server
   - Three validation test cases
   - Proper async/await with before/after hooks

---

## Commit

**Hash:** `5ae712da`
**Message:** `feat(pnl): add PnlAdjustment off-POS ledger model`
**Status:** Merged to `repairtree` branch

```
[repairtree 5ae712da] feat(pnl): add PnlAdjustment off-POS ledger model
 2 files changed, 51 insertions(+)
 create mode 100644 server/src/models/PnlAdjustment.js
 create mode 100644 server/src/models/pnlAdjustment.test.js
```

---

## Environment Notes

- **Worktree Setup:** symlinked `/node_modules` from main repo (`/Users/dashdub/Documents/SaaS/restrobomb.nosync/server/node_modules`) to enable test execution in isolated worktree
- **MongoDB Binary:** System mongod at `/opt/homebrew/bin/mongod` (v7.0.2) with `MONGOMS_SYSTEM_BINARY` env var required for mongodb-memory-server compatibility
- **Test Timeout:** 60s set per task brief (`--test-timeout=60000`)

---

## Self-Review

✅ **Schema correctness:** All fields match brief exactly; types validated
✅ **Validation:** min constraint on amount (0.01), enum on pnlGroup
✅ **Indexing:** Compound index on (restaurantId, occurredAt) for efficient queries
✅ **Model guard:** Singleton pattern prevents duplicate model registration
✅ **Test quality:** 3 focused cases covering validators + valid document
✅ **ES modules:** Proper `import`/`export` per project convention
✅ **Commit hygiene:** Single focused commit with clear message

---

## No Known Issues

- Tests pass cleanly with system mongod
- MongoDB version mismatch warning is expected (system 7.0.2 vs requested 8.2.6, using system as intended)
- All Mongoose validators working as expected
- Next task (Task 5) can consume this model without modifications
