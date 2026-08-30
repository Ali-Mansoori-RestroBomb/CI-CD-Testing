# Capture pipeline

Every product visual on the marketing site is a real screenshot of the running
app. This directory holds the machinery that produces them.

**Spec:** `docs/superpowers/specs/2026-08-14-website-homepage-real-frames-design.md`

## Why a separate worktree

Two reasons, both of which have already bitten:

1. **The website branch is 568 commits behind `main`.** Capturing from it would
   photograph a product that no longer exists.
2. **The `main` checkout at `restrobomb.nosync` points `server/.env` at
   production Atlas.** Running `seedDemoData.js` there would write 150 orders,
   30 customers, 5 staff and 3 riders into the live database.

So capture runs from its own worktree with its own env, against its own local
database — isolation by construction rather than by remembering.

## One-time setup

### 1. Create the worktree

`main` is already checked out at `restrobomb.nosync`, so git will refuse a
second worktree on the same branch. Use a branch off it:

```bash
cd /Users/dashdub/Documents/SaaS/website
git worktree add -b capture/frames /Users/dashdub/Documents/SaaS/rb-capture main
```

### 2. Write the env files

Generate real keys — `PAYMENT_ENCRYPTION_KEY` must be exactly 64 hex chars or
the server refuses to boot.

```bash
node -e "const c=require('crypto');console.log('JWT='+c.randomBytes(48).toString('hex'));console.log('PEK='+c.randomBytes(32).toString('hex'))"
```

`rb-capture/server/.env`:

```
MONGODB_URI=mongodb://127.0.0.1:27017/restrobomb_capture
MONGODB_URI_DEV=mongodb://127.0.0.1:27017/restrobomb_capture
JWT_SECRET=<JWT from above>
PAYMENT_ENCRYPTION_KEY=<PEK from above>
PORT=5055
CLIENT_URL=http://localhost:5176
PWA_URL=http://localhost:5177
SUPERADMIN_USERNAME=capture-admin
SUPERADMIN_PASSWORD=capture-admin-pw
NODE_ENV=development
```

`MONGODB_URI_DEV` is not optional: `npm run dev` sets `USE_DEV_DB=1` and the
server refuses to start rather than fall back to whatever `MONGODB_URI` names.
That guard is the reason a mistyped capture setup can't reach production.

`rb-capture/client/.env`:

```
VITE_API_BASE_URL=http://localhost:5055/api/v1
VITE_SOCKET_URL=http://localhost:5055
VITE_CUSTOMER_PWA_URL=http://localhost:5177
```

`rb-capture/customer-pwa/.env`:

```
VITE_API_BASE_URL=http://localhost:5055/api/v1
VITE_SOCKET_URL=http://localhost:5055
```

`rb-capture/fleet-pwa/.env`:

```
VITE_API_BASE_URL=http://localhost:5055/api/v1
VITE_SENTRY_DSN=
```

### 3. Install and start

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture/server        && npm install && npm run dev
cd /Users/dashdub/Documents/SaaS/rb-capture/client        && npm install && npm run dev -- --port 5176 --strictPort
cd /Users/dashdub/Documents/SaaS/rb-capture/customer-pwa  && npm install && npm run dev -- --port 5177 --strictPort
cd /Users/dashdub/Documents/SaaS/rb-capture/fleet-pwa     && npm install && npm run dev -- --port 5178 --strictPort
```

### 4. Create and seed the tenant

`/auth/register` is deliberately 403'd — restaurants are created by superadmin
only — so the tenant comes from the superadmin API.

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture/server
node src/scripts/seedAdmin.js
```

Then log in at `POST /api/v1/auth/superadmin/login` with
`capture-admin` / `capture-admin-pw`, keep the session cookie, and
`POST /api/v1/superadmin/restaurants`:

```json
{
  "owner":      { "name": "Capture Owner", "email": "capture@restrobomb.local", "phone": "9999900000", "password": "capture1234" },
  "restaurant": { "name": "The Corner Cafe", "city": "Mumbai", "address": "1 Demo Street", "planTier": "pro", "segment": "cafe" }
}
```

With the returned id:

```bash
CAFE_NAME="The Corner Cafe" node src/scripts/seedCafeMenu.js
RESTAURANT_ID=<id> node src/scripts/seedDemoData.js
```

`seedDemoData.js` is what makes every surface reachable: it sets the tier to
`pro`, turns on every `featureOverrides` flag, activates the plan, and seeds
150 orders, 30 customers, 5 staff, 40 reviews, 8 complaints, 20 ingredients,
3 riders and 30 shift reports. All synthetic — no real customer can appear in
a frame. Rider logins are `demo123` against the seeded phone numbers.

Two surfaces are off by default and three sequences need them on:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  db.restaurants.updateOne({}, {$set: {
    "settings.deliveryEnabled": true, "settings.deliveryCharge": 30,
    "settings.minOrderValue": 150, "settings.takeawayEnabled": true,
    "settings.kiosk.enabled": true, "settings.kiosk.paymentMode": "counter",
    "settings.kiosk.askPhone": false, "settings.gstRatePercent": 5 }});
'
```

The rider sequence needs runs assigned to the rider it signs in as — the app
lists `delivery.riderId` matched orders in `ready`, `out_for_delivery` or
`delivered`, so an unassigned delivery is invisible to it.

The Marketing Kit renders zeros on a tenant that has never done any marketing,
which photographs as an unused feature. Give it a history:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --file scripts/capture/seed-marketing.js
```

Inventory has the same problem in three places at once: Recipes says "No
recipes created yet", the daily register shows every closing box empty under a
"fill in all closing stock values" banner, and Analytics → Profitability books
a 100% margin on every dish because nothing has a cost. Fill all three:

```bash
node scripts/capture/seed-inventory.mjs
```

Unlike `seed-marketing.js` this one goes over HTTP rather than into Mongo, so
the **server and dashboard must already be running**. Recipe cost is computed
server-side with unit conversion, and a seeder doing that arithmetic itself
would publish a number the product does not actually produce.

### 5. Point the pipeline at it

`website/scripts/capture/.env.capture` (gitignored):

```
CAPTURE_RESTAURANT_ID=<id>
CAPTURE_API=http://localhost:5055/api/v1
CAPTURE_DASHBOARD=http://localhost:5176
CAPTURE_PWA=http://localhost:5177
CAPTURE_OWNER_EMAIL=capture@restrobomb.local
CAPTURE_OWNER_PASSWORD=capture1234
CAPTURE_FLEET=http://localhost:5178
CAPTURE_TABLE_TOKEN=<qrToken of a real table, from db.tables>
CAPTURE_RIDER_PHONE=9876543210
CAPTURE_RIDER_PASSWORD=demo123
```

## Daily use

Every sequence dirties the tenant it photographs: the floor run punches and
settles a real order on Spot 4, and the guest run opens a table session and
places an order. On a second run Spot 4 is busy, and the table greets the
guest with "someone is already ordering at this table — join them?" instead of
the menu. So reset first:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  db.orders.updateMany({status:{$in:["received","preparing"]}, orderType:{$in:["dine_in","counter"]}}, {$set:{status:"served"}});
  db.tablesessions.deleteMany({$or:[{closedAt:null},{closedAt:{$exists:false}}]});
'
```

Note what that second line keys on. Table sessions carry **no `status`
field** — `{status:"open"}` matches nothing and deletes nothing, which is how
a spot once stayed stuck at `BILL ASKED ₹0` across three capture attempts. An
open session is one with no `closedAt`.

Keeping the live order count under five also matters: at five the guest menu
swaps its wait estimate for a red "high demand — your order may take a bit
longer" banner (`public.controller.js`, `rush`), which is a true thing to say
and a bad thing to photograph. Same for age badges — anything past ~20 minutes
goes red in the lanes, so freshen every live order before a run:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  const now = Date.now();
  db.orders.find({status:{$in:["received","preparing","ready","out_for_delivery"]}}).toArray()
    .forEach((o,i) => {
      const t = new Date(now - [4,7,11,15][i % 4]*60*1000);
      db.orders.updateOne({_id:o._id},{$set:{createdAt:t, updatedAt:t}});
    });
'
```

The delivery sequence photographs an order **waiting for a rider**, and nothing
else in the run creates one — it used to fall out of the guest frames that the
sequence no longer has. Seed one by handing a finished run back to the lane:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  const src = db.orders.findOne({orderType:"delivery", "delivery.address":{$exists:true}});
  const copy = Object.assign({}, src); delete copy._id;
  copy.orderNumber = "ORD-0201";
  copy.status = "ready";
  copy.customerName = "Ananya";
  copy.createdAt = copy.updatedAt = new Date(Date.now() - 3*60*1000);
  copy.delivery = Object.assign({}, src.delivery, { riderId: null, riderName: null });
  db.orders.deleteMany({orderNumber: "ORD-0201"});
  db.orders.insertOne(copy);
'
```

```bash
cd website
npm run capture:preflight   # asserts the stack is up and the tenant has data
npm run capture             # drives the apps, writes raw PNGs (gitignored)
npm run frames              # crops/encodes to public/frames/*.webp, enforces 60KB
npm test                    # manifest integrity, budget, aspect-ratio, no-PII
```

`npm run capture -- guest kiosk` re-takes just those sequences and leaves the
rest of the raw captures alone; `npm run frames` then rebuilds only what has a
fresh PNG and keeps every other manifest entry. Re-taking one sequence should
not mean resetting and re-warming state that was already right.

`npm run capture -- kds/03-rail` re-takes a single shot. That exists because
the KDS frames need two different tenant states — see below.

### The kitchen board

The three `kds` frames are alternatives, not a journey, and they cannot be
captured in one run: `settings.kitchen.railModeEnabled` decides which board
renders, and the rail replaces the cafe board the other two are of.

```bash
# tickets on the pass, freshly timestamped
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  const now = Date.now();
  db.orders.find({orderType:{$in:["dine_in","counter"]}}).sort({createdAt:-1}).limit(7).toArray()
    .forEach((o,i) => {
      const t = new Date(now - [3,5,8,11,14,17,21][i]*60*1000);
      db.orders.updateOne({_id:o._id},{$set:{status: i<4 ? "received" : "preparing", createdAt:t, updatedAt:t}});
    });
'

npm run capture -- kds/01-make kds/02-queue      # rail OFF

# rail on, with stations so the station filter is in the frame, and a couple
# of tickets in the firing lane so "Firing Now" is not zero
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  db.restaurants.updateOne({}, {$set: {
    "settings.kitchen.railModeEnabled": true,
    "settings.kitchen.stations": [{name:"Hot",chefCount:2},{name:"Cold",chefCount:1},{name:"Bar",chefCount:1}]
  }});
  db.orders.find({status:"preparing"}).limit(2).toArray()
    .forEach(o => db.orders.updateOne({_id:o._id},{$set:{activeWave:1}}));
'

npm run capture -- kds/03-rail
```

Turn `railModeEnabled` back off afterwards, or the next `floor` capture
photographs the rail instead of the spot map.

### Warm the floor

Four spots carrying real orders, so the map is not an empty room. Post to
`/restaurants/:rid/orders/manual` with `{ tableId, items: [{ menuItemId,
quantity, price }] }` for spots 2, 5, 9 and 11.

Demo delivery orders age out of `seedDemoData.js` at 60 days, which renders as
`1126h 57m` badges in red. Freshen them before capturing:

```bash
mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --eval '
  const now = Date.now();
  db.orders.find({orderType:"delivery", status:{$nin:["delivered","cancelled"]}}).toArray()
    .forEach((o, i) => {
      const t = new Date(now - [6,11,17,24,33,41,52][i % 7]*60*1000);
      db.orders.updateOne({_id:o._id},{$set:{createdAt:t, updatedAt:t}});
    });
'
```

Those stale badges are exactly what made `public/screens/*.jpg` unusable.

## Adding a shot

Anchors must be the app's real ones, so read them off the page rather than
guessing:

```bash
node scripts/capture/explore.mjs /brain
```

It logs in, dismisses the cash-register nag, and prints the route's headings,
placeholders, button labels and aria-labels, then writes a screenshot beside
itself. Use those strings in `shots.js` as `text:`, `placeholder:` or
`role:button/Name`. Prefer roles and placeholders over visible text — Tailwind
class names churn, and so does copy.

Every frame in a sequence must share a clip size and delivered width; the
tests fail if they don't, because `FrameSequence` cross-fades them stacked and
a ratio mismatch makes the container jump.

## Troubleshooting

**`dashboard not answering`** — the client dev server isn't up, or something
else took its port. Check with `lsof -nP -iTCP:5176 -sTCP:LISTEN`.

**Port 5000 gives 403 with no server running** — macOS ControlCenter (AirPlay
Receiver) listens on 5000. That's why the API runs on 5055. Either keep 5055 or
turn AirPlay Receiver off in System Settings → General → AirDrop & Handoff.

**Port 5173 in use** — another dev session owns it. Capture uses 5176/5177,
which are inside the server's `DEV_PORTS` allowlist (`src/cors_origin.js`);
picking a port outside 3000/5173–5181 will fail CORS instead.

**`USE_DEV_DB=1 but MONGODB_URI_DEV is not set`** — add `MONGODB_URI_DEV` to
`rb-capture/server/.env`. Do not work around this by unsetting `USE_DEV_DB`.

**`menu request failed (403)`** — the plan went inactive. Re-run
`seedDemoData.js`, which sets `plan.isActive` and extends the period.

**mongod not running** — `brew services start mongodb-community`.
