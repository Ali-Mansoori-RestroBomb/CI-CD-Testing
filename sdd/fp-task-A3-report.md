
## Task A3: Palette Typo + Length-Cap Test

**Status:** DONE ✓

**Commit:** `74ee39fb fix(fastpos): correct category palette hex #14b8a6 + length-cap test`

**Fixes:**
1. `server/src/controllers/restaurant.controller.js` line 14: `CATEGORY_COLOR_PALETTE[6]` = `#14b8a0` → `#14b8a6`
2. `server/src/controllers/presentationSettings.test.js` line 8: `PALETTE[6]` = `#14b8a0` → `#14b8a6`
3. New test: `billLayout businessName length capped at 120` (input 200 chars, verified ≤120 saved)

**Test Results:**
```
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/presentationSettings.test.js
✓ tests 3, pass 3, fail 0 (duration: 6368ms)
```

**Concerns:** None. All tests pass, syntax valid, commit clean.

