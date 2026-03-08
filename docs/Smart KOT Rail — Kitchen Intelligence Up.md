Smart KOT Rail — Kitchen Intelligence Upgrade                                                                                         
                                                        
 Context

 A fine-dining restaurant owner on a busy Saturday has 30 tables. Paper KOT slips hang on a physical rail. The KOT operator pulls
 tickets off the rail one by one, using human judgment to sequence them (starters before mains, longest-waiting table first). Our
 current digital KDS requires 3 manual status taps per order — impractical during peak service. The ETA system also fails because prep
  times vary wildly (Paneer Tikka: 40 min estimate, 65 min actual on Saturday). This upgrade replaces the manual tap-heavy flow with a
  "Digital KOT Rail" — one tap per wave, AI-sequenced, chef-count-aware.

 Design: Digital KOT Rail

 Core Concept

 - Orders auto-advance to preparing immediately (remove the first manual step)
 - Items are grouped into waves by course: Starter → Main Course → Rice/Bread → Dessert
 - KDS shows only active slots = number of chefs on duty (configurable by owner)
 - Kitchen does ONE tap per wave: "Done" — like physically removing a ticket from the rail
 - When all waves for an order are done → order auto-marks as ready, customer notified
 - Queue is AI-sorted by: wait time + course logic (mains only fire after starters done)
 - Auto-delay message to customer if order goes overdue (no kitchen action needed)

 KDS Layout (new "Rail Mode")

 KITCHEN — Smart KOT Rail
 Chefs: 2   Active: 2/2   Queued: 6

 ACTIVE TICKETS (tap to complete)
 [T5 · STARTERS · 28 min]   [T3 · STARTERS · 22 min]
  Paneer Tikka x2              Chicken Tikka x2
  Hara Bhara Kebab x1          Seekh Kebab x1
  [DONE]                       [DONE]

 QUEUED (AI sequenced)
 #3 T8 · MAINS · 18min    #4 T1 · STARTERS · 12min ...

 - Active cards = full size, prominent DONE button
 - Queued cards = compact row, greyed out
 - Mains for T5 are queued BEHIND T5's starters — only move to active after starters are done
 - Red border = overdue, amber = <5 min remaining

 ---
 Data Model Changes

 1. MenuItem — add courseOrder

 File: server/src/models/MenuItem.js
 - Add field: courseOrder: { type: Number, default: 3, min: 1, max: 5 }
 - Meaning: 1=Starter/Appetizer, 2=Main Course, 3=Rice/Bread/Dal, 4=Dessert, 5=Beverage
 - Default 3 (main course) for backward compat
 - Expose in menu management dashboard so owner can set per item

 2. Restaurant — add kitchen settings with stations

 File: server/src/models/Restaurant.js

 Replace single chefCount with station-based config:
 kitchen: {
   stations: [
     { name: 'Tandoor',      courseOrders: [1],    chefCount: 2 },  // starters, kebabs, roti
     { name: 'Main Course',  courseOrders: [2, 3], chefCount: 3 },  // curries, rice, daal
     { name: 'Desserts',     courseOrders: [4],    chefCount: 1 },
     { name: 'Beverages',    courseOrders: [5],    chefCount: 1 },
   ]
 }
 - Each station has a name, which courseOrders it handles, and how many chefCount (active slots)
 - Owner configures stations from Dashboard > Kitchen Settings
 - Stations are fully customizable — a small cafe might have just 1 "All Rounder" station covering [1,2,3,4,5] with chefCount 2
 - A fine-dining restaurant splits into specialized stations

 MenuItem — add station assignment

 File: server/src/models/MenuItem.js
 - Add optional field: stationName: { type: String } (matches a station name from restaurant.kitchen.stations)
 - If not set, fallback to station inferred from courseOrder
 - This allows: Roti (courseOrder=3) assigned to Tandoor station instead of Main Course station

 KDS — station-aware view

 - KDS has a station filter at the top: [All] [Tandoor] [Main Course] [Desserts]
 - When a chef selects their station, they see ONLY waves assigned to their station
 - Active slots = that station's chefCount
 - Each station operator works independently on their own rail view

 3. New concept: KOT Wave (computed, not stored)

 A "wave" = all items of the same courseOrder for one order.
 - Computed on-the-fly from order items + courseOrder data
 - State: queued | active | done_cooking | served — stored on Order as waveProgress array:
 waveProgress: [
   { courseOrder: 1, status: 'served', completedAt, servedAt, autoServedAt },
   { courseOrder: 2, status: 'active', firedAt }
 ]
   - done_cooking: kitchen tapped Done, food at pass
   - served: auto-set by server 3 min after done_cooking (no manual action)
   - Next wave fires to Active automatically when previous wave becomes served
 - File: server/src/models/Order.js — add waveProgress array field

 ---
 Backend Changes

 4. Auto-advance received → preparing

 File: server/src/controllers/order.controller.js (createOrder / placeOrder)
 - After order is saved with status received, immediately call updateOrderStatus logic to set preparing
 - Or: set status to preparing directly at order creation time
 - Remove received from kitchen-visible statuses (or treat received/preparing as same)

 5. New endpoint: PATCH /orders/:orderId/wave-done

 File: server/src/routes/order.routes.js + server/src/controllers/order.controller.js
 - Body: { courseOrder: 1 } — which wave is done
 - Logic:
   a. Mark that wave as done in waveProgress
   b. Check if next wave exists → if yes, mark it active (fires to KDS)
   c. If all waves done → set order status to ready, emit socket events, notify customer
   d. Emit order:updated socket for real-time KDS refresh

 6. KDS data enrichment — wave-aware

 File: server/src/controllers/order.controller.js (enrichOrderForKitchen)
 - Attach waves computed field to each order: group items by courseOrder, annotate with wave status
 - Attach activeWave — the current wave to display
 - Priority scoring update: factor in courseOrder position and chef slot availability

 7. Auto-delay notification cron

 File: server/src/services/cron.service.js
 - Every 5 min: find orders in preparing where createdAt + estimatedTime + 10min < now and no delay message sent yet
 - Send customer push notification: "Your order is taking a little longer — thank you for your patience"
 - Set delayNotifiedAt on order to prevent repeat sends
 - File: server/src/models/Order.js — add delayNotifiedAt field

 ---
 Frontend Changes

 8. KitchenDisplay.jsx — Rail Mode

 File: client/src/pages/kitchen/KitchenDisplay.jsx
 - Add a "Rail Mode" toggle (or make it the default for fine-dining)
 - Layout: Active cards (large, N columns = chefCount) + Queued row (compact)
 - Each active card shows: table number, course label, items, wait time, DONE button
 - DONE button calls new wave-done endpoint
 - Queued row scrolls horizontally — shows upcoming waves in priority order
 - Real-time updates via existing socket (order:updated)
 - Remove "→ Preparing" button entirely (no longer needed)
 - Keep "✅ Ready" as fallback override only

 9. Dashboard — Kitchen Settings page

 File: client/src/pages/owner/Dashboard.jsx or new KitchenSettings.jsx
 - "Kitchen Stations" section in settings
 - Owner can add/edit/remove stations (name, which courses it handles, how many chefs)
 - Preset templates: "Cafe (1 station)", "Indian Fine Dining (Tandoor + Mains + Desserts)", "Custom"
 - Save to restaurant.kitchen.stations[]
 - Example UI:
 Station: Tandoor      Courses: Starters, Breads   Chefs: 2  [Edit] [Delete]
 Station: Main Course  Courses: Mains, Rice/Daal   Chefs: 3  [Edit] [Delete]
 Station: Desserts     Courses: Desserts            Chefs: 1  [Edit] [Delete]
 [+ Add Station]

 10. Menu management — courseOrder field

 File: client/src/pages/owner/ (menu management page)
 - Add "Course" dropdown to menu item create/edit form
 - Options: Starter (1), Main Course (2), Rice/Bread/Dal (3), Dessert (4), Beverage (5)
 - Default: Main Course

 ---
 Priority Scoring Algorithm (KDS queue sort)

 score = (waitMinutes * 10)          // longer wait = higher priority
       - (courseOrder * 5)           // starters before mains
       + (isOverdue ? 100 : 0)       // overdue = always first
       + (isSameTableAsActive * 20)  // tables already eating get continuity

 Queued waves are sorted DESC by score. Only top N (chefCount) are shown as Active.

 ---
 Cross-Table Item Batching

 Concept

 If T1, T5, and T8 all ordered Paneer Tikka (starter), the kitchen should cook all portions together — not three separate batches. The
  KDS merges identical items across tables into a single batch card.

 KDS Batch Card

 BATCH  STARTERS  — Paneer Tikka
   T1 × 2  |  T5 × 3  |  T8 × 2   =  7 portions
   Oldest wait: 28 min (T1)
                            [DONE — all 7]
 - One tap marks the item as wave-done for all three tables simultaneously
 - If tables have different urgency, the oldest wait time is shown on the batch card
 - Batching is per-courseOrder and per-item-name (exact match)

 Algorithm

 At render time (client-side, or in enrichOrderForKitchen):
 1. Collect all active Wave 1 (starter) items across all orders
 2. Group by menuItemId (exact item)
 3. For each group with 2+ tables: render as BatchCard, not individual cards
 4. Single "Done" tap calls wave-done for each order in the batch in parallel

 ---
 Cold-Food Timing Gate (Course Dependency)

 The Problem

 If an order has Starter + Main Course, firing the main course too early means it sits hot on the pass getting cold while the starter
 is still being cooked/served.

 The Real Sequence (as described by restaurant owner)

 Kitchen done with starters → starters at pass
 → Server/runner picks them up → walks to table → serves starters
 → NOW fire mains to kitchen

 Mains must NOT fire when starters are merely plated. They fire when starters are physically served to the table. This prevents mains
 from being cooked, plated, and going cold on the pass while starters are still on their way to the table.

 Single-Step Wave Completion — Fully Automatic

 Motto: The restaurant runs itself on a busy Saturday. No server ever touches a screen.

 Kitchen does ONE action: tap "Done" (food at the pass).
 Everything else is automatic.

 Auto-Fire Timer

 - Kitchen taps "Done" on starter wave → waveProgress[0].status = 'done_cooking', completedAt set
 - Server-side cron (runs every 30 seconds) or setTimeout on the server checks: any wave in done_cooking where completedAt +
 autoFireBuffer < now
 - autoFireBuffer = configurable per restaurant (default: 3 min — enough time for runner to walk food to table)
 - When timer fires: wave status becomes served, next wave fires to KDS as Active
 - Socket order:updated emitted → KDS refreshes in real time, mains appear in active slot

 No manual "Served" endpoint needed

 - wave-served endpoint is removed from scope
 - Only endpoint needed: wave-done (kitchen single tap)

 waveProgress states (simplified)

 queued → active → done_cooking → [auto after 3 min] → served

 waveProgress Gate Logic (server-side, runs every 30s in cron)

 for each order in 'preparing':
   for each wave in waveProgress where status == 'done_cooking':
     if wave.completedAt + autoFireBuffer < now:
       wave.status = 'served'
       nextWave = find next courseOrder wave in this order
       if nextWave: nextWave.status = 'active'
       if no nextWave: order.status = 'ready' → notify customer
       emit order:updated

 ---
 Revised KDS Layout (Full Pipeline View)

 Kitchen should see the FULL pipeline — not just N active slots. Active slots are highlighted, queued items are visible but greyed.
 This mirrors the physical rail where all tickets hang visibly.

 KITCHEN — Smart KOT Rail
 Chefs on duty: 2   |  Active: 2   |  Queued: 5   |  Done today: 34

 FIRE NOW (Active)
 ┌──────────────────────────────────┐  ┌─────────────────────────────────┐
 │ BATCH  STARTERS                  │  │ T3  STARTERS  #2  22 min wait   │
 │ Paneer Tikka ×7                  │  │ Chicken Tikka ×2                │
 │ T1×2 | T5×3 | T8×2               │  │ Seekh Kebab ×1                  │
 │ Oldest wait: 28 min              │  │                                 │
 │ [DONE — all 7]                   │  │ [DONE]                          │
 └──────────────────────────────────┘  └─────────────────────────────────┘

 QUEUED — Next to fire (tap active chef slot to pull)
 [ T1 MAINS · locked til starters done ]  [ T7 STARTERS · 12min ]  [ T2 STARTERS · 8min ] ...

 - "Locked" cards show WHY they are locked: "Waiting for T1 starters"
 - When starter DONE is tapped, locked main card instantly unlocks and can fill next active slot
 - Queued row scrolls horizontally — full visibility of all pending work

 ---
 Files to Modify

 ┌─────────────────────────────────────────────┬───────────────────────────────────────────────────────────────┐
 │                    File                     │                            Change                             │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/models/MenuItem.js               │ Add courseOrder field                                         │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/models/Restaurant.js             │ Add kitchen.chefCount field                                   │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/models/Order.js                  │ Add waveProgress[] and delayNotifiedAt fields                 │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/controllers/order.controller.js  │ Auto-advance to preparing; wave-done logic; enrich with waves │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/routes/order.routes.js           │ New PATCH wave-done route only                                │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ server/src/services/cron.service.js         │ Auto-delay notification job                                   │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ client/src/pages/kitchen/KitchenDisplay.jsx │ Rail Mode UI                                                  │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ client/src/pages/owner/ (menu edit form)    │ courseOrder dropdown + stationName                            │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ client/src/pages/owner/ (settings)          │ Kitchen stations config                                       │
 ├─────────────────────────────────────────────┼───────────────────────────────────────────────────────────────┤
 │ customer-pwa/src/ (order tracking)          │ Course progress timeline UI                                   │
 └─────────────────────────────────────────────┴───────────────────────────────────────────────────────────────┘

 ---
 ---
 Customer-Facing Live Course Tracking (Key Differentiator)

 Why restaurants will choose RestroBomb over PetPooja

 PetPooja shows: "Order placed → Preparing → Ready"
 RestroBomb shows: live course-by-course progress on the customer's phone — without any extra manual input.

 Customer PWA Status Messages (auto-generated from wave state)

 ┌────────────────────────────┬───────────────────────────────────────────────────┐
 │         Wave state         │              Customer sees on phone               │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Order placed               │ "Your order is confirmed! We're getting started." │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Wave 1 (starters) active   │ "Your starters are being prepared"                │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Wave 1 done_cooking        │ "Your starters are almost at your table!"         │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Wave 1 served (3 min auto) │ "Enjoy your starters! Main course coming next."   │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Wave 2 (mains) active      │ "Your main course is now cooking"                 │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Wave 2 done_cooking        │ "Main course is on its way!"                      │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ All waves served           │ "Enjoy your meal!"                                │
 ├────────────────────────────┼───────────────────────────────────────────────────┤
 │ Order ready (no waves)     │ "Your order is ready!"                            │
 └────────────────────────────┴───────────────────────────────────────────────────┘

 - Messages are sent as push notifications (existing push.service.js) at each wave transition
 - Customer PWA order tracking tab updates live via socket (order:updated)
 - No kitchen input needed — all triggered automatically by the wave engine
 - This gives customers a restaurant-quality experience even on a Saturday with 30 tables

 Customer PWA changes

 File: customer-pwa/src/ (order tracking components)
 - Show a course progress timeline: Starters → Mains → Desserts
 - Highlight which course is currently being prepared
 - Animated step indicator (similar to a delivery tracking bar)
 - "Starters ready in ~8 min" → "Mains cooking" → "All done — enjoy!"

 ---
 Verification

 1. Create a test order with both starters and mains → confirm KDS shows only starters as active
 2. Tap "DONE" on starter wave → confirm mains appear in active slot
 3. Tap "DONE" on mains wave → confirm order status becomes ready, customer socket fires
 4. Set chef count to 2, create 5 orders → confirm only 2 active slots shown, 3 queued
 5. Let an order go 10 min overdue → confirm auto-delay push notification fires
 6. Verify received status is skipped — orders go straight to preparing on creation