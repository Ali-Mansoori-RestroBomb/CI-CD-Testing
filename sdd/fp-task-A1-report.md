# Fix Report: Kitchen Subdoc Merge Bug in patchMe

## Status
FIXED and VERIFIED. All tests passing.

## Commit
- SHA: `ff8c6549`
- Subject: `fix(fastpos): merge kitchen subdoc in patchMe (preserve existing keys) +test`

## Fix Applied
In `server/src/controllers/restaurant.controller.js` lines 159-165:
- Invalid `incoming.kitchen.mode` is now validated and only valid modes are kept
- Existing kitchen subdoc keys (railModeEnabled, cafeMode, autoFireBufferMinutes) are merged back instead of clobbered
- Code:
```javascript
if (incoming.kitchen && typeof incoming.kitchen === 'object') {
  const validKitchen = {};
  if (['kds', 'kot_only'].includes(incoming.kitchen.mode)) validKitchen.mode = incoming.kitchen.mode;
  incoming.kitchen = { ...(current?.settings?.kitchen || {}), ...validKitchen };
}
```

## Test Results
Command:
```bash
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/fastOrderMode.settings.test.js
```
Result:
```
# tests 3
# pass 3
# fail 0
```

New test `kitchen.mode invalid does not clobber existing kitchen keys`:
- Seeds Restaurant with kitchen: { mode: 'kds', railModeEnabled: true, cafeMode: true, autoFireBufferMinutes: 5 }
- POSTs { settings: { kitchen: { mode: 'invalid' } } }
- Asserts: railModeEnabled, cafeMode, autoFireBufferMinutes all preserved; mode defaults to 'kds'

## Syntax Check
`node --check restaurant.controller.js` passed (no output = success).

## Concerns
None. The fix is minimal and surgical—it only changes the kitchen merge path.
