# RestroBomb — Feature Reference (Cafe & QSR)

## Segments

| Segment | ID | Typical Use |
|---------|-----|-------------|
| Cafe | `cafe` | Coffee shops, bakeries, quick-serve counters |
| QSR | `qsr` | Burger joints, pizza chains, fast food kiosks |
| Restro | `restro` | Full-service dine-in restaurants (default) |
| Restro + Hotel | `restro_hotel` | Hotel restaurants with room service |
| Bar + Restro | `bar_restro` | Bar-restaurants |
| Bar + Restro + Hotel | `bar_restro_hotel` | Hotel bars |

Segment is set in `Restaurant.segment` and drives labels, KDS mode, AI persona, food graph pairings, plan templates, and onboarding flow.

---

## 1. Plan Tiers & Pricing

### Cafe Plans

| Feature | Cafe Starter (₹999/mo) | Cafe Growth (₹2,499/mo) |
|---------|------------------------|--------------------------|
| Table/spot limit | 10 | Unlimited |
| Cafe Mode KDS | Yes | Yes |
| Size Nudge | Yes | Yes |
| Push Notifications | Yes | Yes |
| Shift Reports | Yes | Yes |
| Upsell (menu + checkout) | No | Yes |
| Analytics | No | Yes |
| Online Payments | No | Yes |
| CSV Import | No | Yes |
| Inventory | No | Yes |
| Repeat Customer | No | Yes |
| Split Bill | No | Yes |
| Mood Engine (AI) | No | No |
| Delivery | No | No |
| Waitlist | No | No |
| Invoice PDF | No | No |
| Group Orders | No | No |
| Wave KDS | No | No |
| Kitchen Narrator | No | No |
| Room Service | No | No |

Cafe plans do not include AI features (Mood, Menu Chat, Digest), Delivery, Waitlist, Invoice PDF, or Group Orders. Prices from `server/src/config/plans.js` SEGMENT_PLAN_TEMPLATES.

### QSR / Restaurant Plans

| Feature | Starter (₹1,799/mo) | Growth (₹4,799/mo) | Pro (₹9,599/mo) |
|---------|---------------------|---------------------|-------------------|
| Table limit | 15 | Unlimited | Unlimited |
| KDS | Basic | Wave + Rail + Cafe | Wave + Rail + Cafe + Narrator |
| Mood Engine (AI) | No | Yes | Yes |
| Menu Chat (AI) | No | Yes | Yes |
| Weekly Digest (AI) | No | Yes | Yes |
| Upsell | No | Yes | Yes |
| Size Nudge | No | Yes | Yes |
| Analytics | No | Yes | Yes + Profitability |
| Delivery | No | Yes | Yes |
| Waitlist | No | Yes | Yes |
| Group Orders | No | Yes | Yes |
| Inventory | No | Yes | Yes |
| Online Payments | No | Yes | Yes |
| CSV Import | No | Yes | Yes |
| Push Notifications | No | Yes | Yes |
| Invoice PDF + Email | No | Yes | Yes |
| Shift Reports | No | Yes | Yes |
| Split Bill | No | Yes | Yes |
| Room Service | No | Yes | Yes |
| Captain App | No | No | Yes |
| Kitchen Narrator | No | No | Yes |
| WhatsApp Kitchen Alerts | No | No | Yes |
| Menu Matrix | No | No | Yes |
| Purchase Suggestions | No | No | Yes |
| Dish Profitability | No | No | Yes |

Prices from `server/src/config/plans.js` PLAN_PRICES_INR.

---

## 2. Labels (Cafe vs Default)

| Concept | Cafe Label | Default Label |
|---------|-----------|---------------|
| Table / Tables | Spot / Spots | Table / Tables |
| Tables map | Spot map | Tables map |
| Kitchen | Pickup Board | Kitchen |
| Take order | New order | Take order |
| Served | Picked up | Served |
| Preparing | Making | Preparing |
| Received | Open | Received |
| Starters | Snacks | Starters |
| Main Course | Mains | Main Course |
| Rice/Bread | Sides | Rice/Bread |
| Waiter upsell | Counter upsell | Waiter upsell |
| Service slots | Shift hours | Service slots |
| AOV | Avg. spend | AOV |
| Prep time | Make time | Prep time |
| Course | Queue position | Course |
| Kitchen settings | Board settings | Kitchen settings |

Labels are defined in `client/src/utils/labels.js` and `customer-pwa/src/utils/labels.js`.

---

## 3. Kitchen Display System (KDS)

### Cafe — Make Next Mode

When `segment === 'cafe'` or `settings.kitchen.cafeMode === true`:

- **Batch view**: Groups identical items across multiple orders (e.g., "Cappuccino x4" from 3 different orders)
- **Singles view**: One-off items sorted by creation time
- **Queue**: Upcoming items capped by `CAFE_MAKE_NEXT_SINGLES_CAP`
- **Done today counter**: Running count of items completed in the shift
- Title: "Pickup Board"
- Status labels: Open → Making → Picked up

### QSR / Default — Wave + Rail Mode

- **Wave mode** (Growth+): Course-based cooking stages (Starters → Mains → Desserts → Drinks) fired in sequence
- **Rail mode** (Growth+): Continuous service — all items visible at once, no wave gating
- **Station-based**: Items routed to specific stations (Grill, Fryer, Bar, etc.) by `courseOrder`
- Auto-fire buffer configurable (default 3 min between waves)
- Title: "Kitchen"
- Status labels: Received → Preparing → Ready → Served

---

## 4. AI Persona (Segment-Specific)

### Cafe — Friendly Barista
- Warm, coffee-shop language
- Pairs beverages with pastries/snacks
- Nudge examples:
  - On starters: "Would you like something to drink alongside?"
  - On mains: "Sweet treat or warm drink?"
  - On beverages: "Fresh croissant with that?"

### QSR — Quick Counter Assistant
- Fast, value-focused language
- Emphasizes meal completion and combos
- Nudge examples:
  - On starters: "Make it a meal? Add a drink or side!"
  - On mains: "Add fries or drink to complete!"
  - On beverages: "Grab a snack with your drink!"

### Default — Knowledgeable Waiter
- Professional, informative tone
- Course-aware recommendations
- No preset nudge messages (uses general AI context)

Used in: Menu Chat, Mood Engine, Waiter Widget, Weekly Digest.

---

## 5. Food Graph Pairings

### Cafe Pairings
| If cart has... | Suggest... |
|---------------|-----------|
| Hot beverage | Bakery, fried snack, dessert |
| Cold beverage | Bakery, fried snack, dessert |
| Bakery | Hot beverage, cold beverage |
| Dessert | Hot beverage, cold beverage |

### QSR Pairings
| If cart has... | Suggest... |
|---------------|-----------|
| Burger/sandwich | QSR sides (fries, wedges), cold beverage, dessert |
| QSR sides | Burger/sandwich, cold beverage |
| Cold beverage | Burger/sandwich, pizza, QSR sides |
| Pizza | Cold beverage, QSR sides |

### Default — Universal Pairings
Standard Indian food taxonomy: starters → mains → rice/bread → beverages → desserts.

Defined in `server/src/data/foodGraph.js`. Used as fallback when co-occurrence data (30-day order history) is insufficient.

---

## 6. Menu Display (Customer PWA)

### Cafe Category Priority
1. Specials
2. Hot Coffee
3. Cold Coffee
4. Tea
5. Cold Drinks
6. Breakfast
7. Pastries
8. Sandwiches
9. Combos
10. Snacks

Short labels: "Hot Coffee" → "Coffee", "Cold Coffee" → "Cold", "Cold Drinks" → "Drinks"

### QSR / Default
Standard category order as configured by the restaurant owner. No special sorting or short labels.

Defined in `customer-pwa/src/constants/menu.js`.

---

## 7. Menu Intelligence (Dashboard)

### Cafe Validations
- Checks beverage variety: warns if fewer than 2 beverage types (hot, cold, specialty)
- Validates cafe-optimized category balance
- Suggests: "Only X beverage type(s) found. Cafes typically need hot beverages, cold beverages, and specialty coffee."

### QSR Validations
- Checks for sides category: warns if no fries/wedges/sides detected
- Suggests: "No sides (fries, wedges, etc.) detected. QSR menus benefit from sides."

### Default
Standard category balance checks and performance analysis.

---

## 8. Queue & Rush Info (Customer PWA)

### Cafe / Counter
- Average wait time (minutes)
- Position in queue
- Token number for counter pickup

### QSR / Default
- Active order count
- No token system

---

## 9. Onboarding Wizard (Dashboard)

### Cafe (5 steps)
1. "Your cafe" — name, logo, segment confirmation
2. "Ordering spots" — counter QR setup, numbered spots
3. "Printer" — thermal printer configuration
4. "Download QR" — QR codes for spots
5. "Try it yourself" — test scan flow

Auto-enables: `takeawayEnabled = true`, `cafeMode = true`

### Default (4 steps)
1. "Restaurant details" — name, logo, location
2. "Tables" — table setup with zones
3. "Printer" — thermal printer configuration
4. "Download QR" — QR codes for tables

---

## 10. Navigation (Dashboard Sidebar)

### Hidden for Cafe
- Room Service / Captain mode
- Rooms management
- Room orders

### Label Overrides for Cafe
- "Waiter upsell" → "Counter upsell"
- "Kitchen" → "Pickup Board"
- "Tables" → "Spots"
- "Table map" → "Spot map"
- "Kitchen settings" → "Board settings"

---

## 11. Upsell & Suggestions System

### Three-Tier Suggestion Strategy (all segments)

1. **Co-occurrence data** — 30-day order history, item-pair counts, cached 24h. Requires 50+ orders.
2. **Food graph** — Segment-specific pairing rules (see Section 5). Day-1 fallback.
3. **Custom rules** — Owner-configured: priority items, custom pairings, exclusions, `pushSlowMovers`.

### Pairing Strength Classification
| Strength | Condition |
|----------|-----------|
| `popular` | 3+ orders this hour AND 3+ co-occurrences |
| `trending` | 10+ orders this week AND 1+ this hour |
| `slow_mover` | 2 or fewer orders this week AND `pushSlowMovers` enabled |
| `chef_pick` | Everything else |

### Upsell Touchpoints
1. **Add-to-cart** — Suggestion modal (8s auto-dismiss) with context-aware heading
2. **Checkout page** — Horizontal card row (3-6 items based on aggressiveness)
3. **Sticky CTA** — "One more thing?" bar at bottom of cart
4. **Waiter Widget** — AI nudge triggers: idle 25s, first-add 3s, pre-checkout 8s (1 item), post-order 3min
5. **Combo prompt** — "Make it a combo?" inline card with price comparison

### Category-Aware Filtering (new)
Checkout suggestions now exclude items whose category matches any cart item's category. If you have a drink, no more drinks are suggested.

### Aggressiveness Levels
| Level | Max suggestions shown |
|-------|----------------------|
| `subtle` | 3 |
| `moderate` | 4 |
| `active` | 6 |

---

## 12. Combo Flow (BK/McD Kiosk Style)

When a cart item is part of an active combo offer:

1. **Inline prompt card** appears at top of cart page
   - "Make it a combo?"
   - Shows combo name, all included items, combo price
   - "Just ₹X more" — price difference from current cart
   - "Save ₹Y" badge
2. **"Yes, upgrade"** — Adds all missing items to cart, auto-applies combo offer
3. **"No thanks"** — Dismisses card, won't reappear for that combo this session
4. **Applied combos** — Green confirmation: "Combo applied — ₹Y saved"

---

## 13. Order Flow

### Dine-in (all segments)
1. Customer scans table/spot QR
2. Session starts (or recovers)
3. Browse menu → Add items → Cart
4. Combo prompt if applicable
5. Checkout suggestions
6. Place order
7. Kitchen receives via Socket.IO
8. Status updates: Received → Preparing → Ready → Served
9. Customer can reorder
10. Bill request → Close session

### Counter (cafe typical)
1. Customer scans counter QR
2. Browse menu → Add items → Cart
3. Choose: Dine here / Take away
4. Place order → Get token number
5. Pickup board shows status
6. Picked up (served)

### Delivery (Growth+)
1. Customer opens delivery link
2. Browse menu → Add items → Cart
3. Enter address + landmark + phone
4. Min order check + delivery charge
5. Place order (online payment or COD)
6. Rider assigned
7. Status updates: Received → Preparing → Ready → Out for delivery → Delivered

### Group Order (Growth+)
1. First person starts group
2. Share 6-digit code or link
3. Members join and add items to shared cart
4. Real-time sync via Socket.IO
5. Group creator places order
6. Single order, all items together

---

## 14. Customer PWA Features (Full List)

### Core
- QR scan → session start
- Menu browsing with categories, search, bestsellers
- Item detail sheet with variants, modifiers, instructions
- Cart with quantity controls
- Order placement (dine-in, counter, delivery)
- Real-time order tracking via Socket.IO
- Bill request
- Session recovery
- PWA installable

### AI-Powered (Growth+)
- Mood Engine — emotion-based suggestions
- Menu Chat — conversational AI recommendations
- Waiter Widget — proactive AI nudges
- Cinematic onboarding — mood → suggestions → menu

### Personalization
- Returning customer detection (localStorage)
- Order history-based suggestions
- "You loved X last time" prompts
- Skip onboarding for returning customers

### Social
- Group ordering with shared cart
- Waitlist with queue position
- Reviews with dish-level ratings
- Complaints

### Notifications
- Push notifications for order status
- Marketing push opt-in

---

## 15. Dashboard Features (Full List)

### Menu
- CRUD menu items with variants, modifiers, pricing
- Stock tracking with low-stock alerts
- Dietary tags, spice level, prep time
- Today's special / Chef's special / Limited-time marking
- Availability by service slots
- Image upload (DO Spaces)
- CSV import (Growth+)
- Zomato sync
- Menu Intelligence (Growth+)
- Upsell configuration (pairings, priority items, exclusions)

### Tables / Spots
- CRUD tables with zones and capacity
- Bulk create via CSV
- Table map with real-time occupancy
- QR code PDF generation
- Merge tables
- Waitlist QR (Growth+)

### Orders & KDS
- Order pipeline with status management
- Take Order (manual order creation)
- KDS modes: Basic, Wave, Rail, Cafe/Make Next
- Station routing by courseOrder
- Auto-fire timing
- Batch wave completion
- Split bill (Growth+)
- Invoice PDF + email (Growth+)
- Print bill (thermal)

### Analytics (Growth+)
- Revenue trends by period
- Top performing dishes
- Customer segments
- Size breakdown (Half vs Full)
- Upsell conversion stats
- Dish profitability (Pro+)
- Menu matrix (Pro+)
- Purchase suggestions (Pro+)

### Operations
- Staff management with role-based access
- Rider management (Growth+)
- Shift reports (Growth+)
- Inventory: ingredients, suppliers, recipes, POs, waste logs (Growth+)
- Room service with captain queue (Growth+)
- Marketing push notifications (Growth+)
- Review management with owner replies
- Complaint tracking with auto-escalation

### Settings
- Restaurant profile, logo, timezone
- Delivery settings (charge, radius, min order)
- GST configuration
- Payment gateway setup (Razorpay, Cashfree, PhonePe, Paytm)
- Printer configuration (local/network)
- Kitchen settings (wave, rail, cafe, stations, auto-fire)
- Service slots
- Banner management
- Takeaway toggle

---

## 16. Background Services

| Service | Frequency | Description |
|---------|-----------|-------------|
| Complaint escalation | Every 15 min | Auto-escalate open complaints after 48h |
| WhatsApp review nudge | Every 15 min | Send review link to customers post-service |
| Weekly AI digest | Mon 8 AM IST | Claude-powered weekly briefing (Growth+) |
| Mood presets refresh | Daily | Generate AI mood suggestions per restaurant |
| Wave fire interval | Every second | Auto-progress cooking waves (Growth+) |
| Delay notification | Every minute | Push notify customers if order exceeds ETA |
| Payment timeout | Every minute | Cancel stuck payment orders after 5 min |
| Co-occurrence build | Hourly | Analyze order history for upsell pairings |
| Stock reset | Daily | Reset daily stock counts |

---

## 17. Socket.IO Events

| Event | Direction | Room | Description |
|-------|-----------|------|-------------|
| `order:new` | Server → Kitchen | `restaurant:{id}` | New order placed |
| `order:updated` | Server → Customer | `order:{id}` | Status change |
| `session:closed` | Server → Customer | `table:{rid}:{tid}` | Table session closed |
| `group:cart_updated` | Server → Group | `group:{id}` | Shared cart changed |
| `waitlist:updated` | Server → Waitlist | `waitlist:{rid}` | Queue changed |
| `waitlist:status` | Server → Entry | `waitlist-entry:{id}` | Individual status |
| `menu:stock_update` | Server → All | `restaurant:{id}` | Stock level changed |

---

## 18. Data Models (26 total)

Admin, Complaint, Customer, Ingredient, Lead, MarketingPushSubscription, Menu, MenuItem, MergedTable, Offer, Order, PurchaseOrder, PushEvent, PushSubscription, Recipe, Restaurant, Review, Rider, ShiftReport, Staff, Supplier, Table, TableSession, UpsellEvent, WaitlistEntry, WasteLog

---

## 19. Fleet PWA (Rider App)

- Phone + password login → JWT
- List assigned deliveries
- Order detail with customer address/landmark
- Call customer button
- Mark delivered
- Real-time order updates
