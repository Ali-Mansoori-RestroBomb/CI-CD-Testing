RestroBomb — Complete Feature Inventory                                       
                                                                                
  ---                                                                           
  CORE PLATFORM                                                                 

  1. QR Code Scan-to-Order (Customer PWA)

  Problem: Customers wait for a waiter to take their order, causing delays and
  missed orders during rush hours. No app install required.
  - Customer scans table QR → lands on PWA → browses menu → places order
  - No login, no app install — localStorage stores identity per restaurant

  2. Live Order Tracking (Socket.IO)

  Problem: Customers have no visibility once they place an order — they
  repeatedly call for the waiter to check status.
  - Real-time order:updated events push status changes (received → preparing →
  ready → served)
  - Delay notification push: if order is overdue by 10+ min, customer gets a
  push notification

  3. Kitchen Display System (KDS)

  Problem: Paper/verbal tickets get lost, misread, or out of order — kitchen
  chaos during peaks.
  - Real-time order queue on TV/tablet for kitchen staff
  - Order status update by kitchen team
  - Pipeline counts (received, preparing, ready)

  ---
  ORDERING MODES

  4. Dine-In Ordering

  Problem: Table service is slow and error-prone with manual order-taking.
  - QR per table → session created → orders linked to that session
  - Multiple orders per session (top-up ordering)
  - Table bill aggregation across all orders in session

  5. Delivery Ordering (Growth+)

  Problem: Restaurants managing delivery manually via calls — address mistakes,
  no tracking.
  - Customer places delivery order with address
  - Rider assignment by manager
  - Fleet PWA for rider to track and update delivery status
  - Rider auth with separate JWT

  6. Counter/Takeaway Orders

  Problem: Staff need to quickly enter walk-in counter orders without going
  through the full table flow.
  - isTakeaway flag on orders
  - Manual order creation by staff via Take Order page

  7. Manual Order Creation (Staff)

  Problem: Not all customers will use their phone — staff need to place orders
  on behalf of customers.
  - Staff dashboard Take Order page: browse menu, select table, place order
  - Supports price variants, modifiers, instructions

  8. Room Service (Growth+, Hotels)

  Problem: Hotel guests ordering room service have no digital interface — all
  calls go to a central desk.
  - Room QR → pending_approval order state
  - Captain App approves/rejects before kitchen sees it
  - Separate room service queue for captain

  ---
  MENU MANAGEMENT

  9. Full Menu CRUD

  Problem: Managing menu items across paper/POS systems is time-consuming and
  error-prone.
  - Categories, items, availability toggle, pricing
  - Images via Digital Ocean Spaces (S3)
  - Veg/Non-veg flag, tags, descriptions

  10. Price Variants & Modifiers

  Problem: Same dish has different prices (Half/Full, AC/Non-AC) — hard to
  manage without flexibility.
  - priceVariants[] per item: AC, non-AC, Half, Full, etc.
  - Modifier groups (e.g. spice level, add-ons) with price adjustments
  - PWA prices adjust automatically by table zone

  11. CSV Import/Export (Growth+)

  Problem: Restaurant owners with 100+ menu items can't manually enter them one
  by one.
  - Download CSV template, fill, re-upload
  - Also available for table bulk import

  12. Daily Stock Tracking

  Problem: "Sorry, that's not available" happens after customer orders — no
  system stops it at source.
  - Per item: dailyStock, stockRemaining, isAvailable
  - Automatic midnight reset via cron
  - Sold-out items blocked from ordering in PWA

  13. Menu Availability Toggle

  Problem: Seasonal items or temporarily unavailable dishes still show on menu.
  - Per item toggle with reason (unavailable reason stored)
  - Real-time reflection on customer PWA

  14. Zomato Menu Sync

  Problem: Restaurants maintain menus on Zomato and have to duplicate work for
  their own system.
  - syncZomato endpoint to pull menu from Zomato

  15. Service Slots

  Problem: Some items are breakfast-only or dinner-only but show all day on the
  menu.
  - Define time slots (breakfast, lunch, dinner)
  - Menu items linked to slots; shown only during active slot

  ---
  AI & SMART FEATURES (Growth+)

  16. Mood Engine

  Problem: Customers stare at a long menu with no guidance — decision paralysis,
   slower ordering.
  - Customer picks a mood (Adventurous, Light & Healthy, Indulgent, etc.)
  - Claude AI generates context-aware item suggestions
  - Presets cached nightly at 4 AM via cron to reduce latency

  17. AI Menu Chat (RestroChat)

  Problem: Customers can't ask "What's good for a couple?" or "Is this dish
  spicy?" without a waiter.
  - Conversational chat interface on the PWA
  - Claude AI answers questions about menu items using actual menu data
  - AI Waiter Widget with nudges: idle (25s), first-add (3s), pre-checkout (8
  items), post-order (3 min)

  18. Weekly AI Digest (Growth+)

  Problem: Owners have no time to analyze their week's data — they have no idea
  what's working.
  - Claude generates a 3-part briefing: Observation → Analysis → Action →
  Expected Lift
  - Runs every Monday 8 AM IST
  - Accessible from owner dashboard

  19. Smart Menu Search

  Problem: Long menus are hard to navigate; customers want to find items
  quickly.
  - Semantic/fuzzy search across menu items
  - Returns ranked results with categories

  20. Heuristic Recommendations

  Problem: New customers have no order history; showing nothing personal reduces
   basket size.
  - Bestsellers strip, curated sections
  - Co-occurrence based recommendations (items ordered together)
  - Co-occurrence map built daily at 2 AM via cron for restaurants with 50+
  orders

  ---
  UPSELL ENGINE (Growth+)

  21. Smart Upsell Pairings

  Problem: Restaurants lose upsell revenue because no one suggests "Would you
  like a drink with that?"
  - Co-occurrence map: items frequently ordered together
  - Custom pairings configurable by owner (triggerItemId → suggestItemId)
  - Priority item override list

  22. Upsell Cards (Mid-order + Checkout)

  Problem: Upsell suggestions feel pushy at checkout but are most effective
  during browsing.
  - Mid-order: UpsellCard shown when adding first item
  - Checkout: getUpsellCheckout endpoint returns last-minute suggestions
  - Configurable aggressiveness: subtle / moderate / active

  23. Size Nudge (Cafe Mode)

  Problem: Cafes lose revenue because customers don't know there's a larger size
   for just a small premium.
  - Size upgrade prompt shown on item detail when size variants exist
  - Tracked as sizeNudge feature flag

  24. Repeat Customer Recognition

  Problem: Returning customers get the same generic experience as new ones — no
  loyalty signal.
  - Phone number stored in localStorage per restaurant
  - identifyCustomer endpoint recognizes returning customers
  - Customer history shown; suggestions personalized from past orders

  ---
  TABLE MANAGEMENT

  25. Table Setup & QR Generation

  Problem: Printing QR codes and linking them to tables is operationally
  complex.
  - Create tables (single or bulk), assign table number, zone, seat count
  - Generate QR PDFs (single table, all tables, or waitlist counter)
  - QR tokens rotate via tableToken in URL

  26. Table Map (Visual Floor Plan)

  Problem: Staff have no at-a-glance view of which tables are occupied, pending,
   or available.
  - Drag-and-drop table map on dashboard
  - Shows active sessions, bill requests, occupancy
  - Active orders by table visible from same view

  27. Table Merging

  Problem: Large groups need tables merged — staff manually combine bills.
  - MergedTable model: merge 2+ physical tables into one logical session
  - Merged table bill consolidated

  28. Bill Request

  Problem: Customers wait forever to flag down a waiter to ask for the bill.
  - "Request Bill" button on PWA
  - Dashboard shows bill requests queue with acknowledge action

  29. Bill View & Session Close

  Problem: Cashier has to manually calculate the bill from paper tickets.
  - Full itemized bill from session with GST breakdown
  - Close session to free up the table
  - markBillDone flag for cashier confirmation

  30. Invoice PDF & Email (Growth+)

  Problem: Business customers need a GST-compliant invoice — restaurants have no
   way to generate one.
  - PDFKit GST invoice with GSTIN, legal name, state code
  - Email invoice directly to customer
  - Thermal print support (ESC/POS)

  31. Split Bill (Growth+)

  Problem: Groups of friends splitting by items is a nightmare — they end up
  rounding or arguing.
  - splitBill endpoint splits session bill across party members
  - Configurable per-person items

  ---
  WAITLIST (Growth+)

  32. Digital Waitlist

  Problem: Walk-in customers have no idea how long the wait is — they leave or
  crowd the entrance.
  - Customer scans waitlist QR → joins queue with name & party size
  - Real-time position updates via waitlist view page
  - WhatsApp notification when their turn is near (via review nudge hook)

  33. Waitlist Management (Staff)

  Problem: Staff manage a paper waiting list — entries get lost, estimates are
  guesswork.
  - Staff can view, add, update, seat waitlist entries
  - Engine calculates estimated wait time using avgDiningDurationMinutes +
  current occupied tables
  - Seating suggestions: which tables best fit the next party

  ---
  PAYMENTS (Growth+)

  34. Online Payments

  Problem: Cash-only restaurants lose customers who don't carry cash; no digital
   payment trail.
  - Razorpay, Cashfree, PhonePe, Paytm integration
  - Pre-pay (pay before kitchen sees order), Post-pay (pay at end), or Both
  modes
  - Gateway credentials stored encrypted
  - Webhook signature verification for payment confirmation
  - payment_pending orders auto-cancelled after 30 min via cron

  ---
  GROUP ORDERING (Growth+)

  35. Group / Shared Cart

  Problem: At a table, each person orders individually → multiple separate
  orders confuse the kitchen.
  - One person starts a group, shares 6-digit join code or link
  - Everyone adds to the same cart; real-time sync via group:cart_updated socket
   event
  - Final merged order placed as one

  ---
  REVIEWS & COMPLAINTS

  36. Post-Order Reviews

  Problem: Restaurants collect reviews only on Zomato/Google — no direct channel
   and no dish-level data.
  - Star rating + text review submitted by customer after order
  - Per-dish summary aggregated (getDishSummary)
  - Owner reviews page with filtering

  37. WhatsApp Review Nudge (Cron)

  Problem: Most customers forget to leave a review 5 minutes after eating.
  - 30 min after order served/delivered → WhatsApp message with review link sent
   automatically

  38. Complaint Management

  Problem: Customer complaints go verbally to staff and are never tracked —
  repeat issues go unnoticed.
  - Customer submits complaint (from PWA or directly)
  - Dashboard complaint queue for owner/manager
  - Complaints auto-escalate from open to escalated after 48h via cron
  - complaintScore on restaurant for platform health monitoring

  ---
  MARKETING & PUSH

  39. Web Push Notifications (Growth+)

  Problem: Restaurants have no direct channel to reach their customers between
  visits.
  - Customer subscribes to push at order confirmation
  - Owner can send marketing blasts from dashboard
  - Per-order push: order status, delay alert, course ready
  - MarketingPushSubscription for broader subscriber base

  40. Promotional Banners

  Problem: Restaurants can't promote specials or events on their menu page.
  - Banner carousel on customer PWA with image, title, link, schedule
  (startAt/endAt)
  - Owner manages banners from dashboard

  41. Offers & Discount Codes

  Problem: Restaurants can't run time-limited offers or promo codes without a
  POS upgrade.
  - Create offer codes with discount amount/percentage
  - Applied at checkout by customer, validated server-side
  - appliedOffer stored on order for analytics

  ---
  INVENTORY (Growth+)

  42. Ingredients & Supplier Management

  Problem: Owners have no system to track raw material stock — they over-order
  or run out mid-service.
  - Create ingredients with unit, cost, par level, reorder level
  - Supplier records with contact info
  - Low-stock dashboard

  43. Recipes & Cost Tracking

  Problem: No visibility into actual dish cost vs. selling price — owners set
  prices by feel.
  - Link menu items to recipes (ingredient + quantity)
  - Auto-calculate dish cost from recipe
  - Drives profitabilityAnalytics feature

  44. Purchase Orders

  Problem: Ordering from suppliers is done by phone/WhatsApp with no tracking or
   history.
  - Create PO → receive → stock auto-updated on receipt
  - PO status: draft → placed → received

  45. Waste Logging

  Problem: Food waste goes untracked — owners can't quantify or reduce it.
  - Log waste by ingredient with reason
  - Included in inventory dashboard

  ---
  ANALYTICS (Growth+)

  46. Revenue Analytics

  Problem: Owners track revenue in a notebook or look at yesterday's cash — no
  trend visibility.
  - Revenue over time with date range filters
  - Breakdown by order type (dine-in, delivery, counter)

  47. Dish Performance Analytics

  Problem: Owners don't know which dishes make money and which sit on the menu
  unused.
  - Top items by revenue and volume
  - Size breakdown (Half vs Full performance)

  48. Customer Segments

  Problem: No understanding of who the customers are — repeat vs. new, single
  vs. groups.
  - New vs. returning customer split
  - Group size distribution

  49. Upsell Analytics

  Problem: No way to measure if upsell nudges are working or just annoying
  customers.
  - Upsell events tracked (shown, accepted, rejected)
  - Conversion rate by item pair

  50. Profitability Analytics (Pro+)

  Problem: A best-selling dish might actually have the worst margin — no one
  checks.
  - Dish-level profitability using recipe cost vs. selling price
  - Sorted by margin %

  51. Menu Matrix (Pro+)

  Problem: BCG-style menu optimization is manual spreadsheet work for most
  restaurants.
  - 4-quadrant matrix: Stars (high sales + high margin), Plowhorses, Puzzles,
  Dogs
  - Action recommendation per quadrant

  52. Purchase Suggestions (Pro+)

  Problem: Knowing what to reorder and how much requires tracking sales velocity
   vs. stock.
  - Based on sales velocity + current stock + par levels
  - Suggested order quantities per ingredient

  ---
  SHIFT MANAGEMENT (Growth+)

  53. Shift Reports

  Problem: End-of-day reconciliation is done manually from cash register
  tallies.
  - Close shift → snapshot of orders, revenue, payment methods, top items
  - Historical shift log
  - Per-shift CSV-style breakdown

  ---
  STAFF MANAGEMENT

  54. Staff Accounts & Roles

  Problem: Owners share one login with all staff — no accountability or access
  control.
  - Roles: owner, manager, supervisor, kitchen, cashier, captain (Growth+)
  - Role-based API middleware: kitchen sees orders only, cashier sees billing,
  etc.
  - Staff created with auto-generated password emailed to them

  ---
  KDS ADVANCED FEATURES (Growth+)

  55. Wave KDS / Course Firing

  Problem: All courses arrive at the same time — starters are cold by the time
  mains come.
  - Items assigned courseOrder (1=Starters, 2=Main, etc.)
  - Kitchen fires next course automatically after buffer time
  - waveProgress tracks each course's state: queued → active → done_cooking →
  served

  56. Cafe Mode KDS

  Problem: Cafes with counter service need item-level quantity tracking, not
  full order management.
  - Items tracked by preparedQty (prepared so far vs. quantity ordered)
  - markCafeItemsDone endpoint increments per item
  - Different KDS view designed for speed of counter service

  57. Kitchen Stations (Pro+)

  Problem: Large kitchens have separate grill, cold, and dessert stations — all
  orders go to one screen.
  - Define stations with name and which course orders they handle
  - chefCount per station for ETA calculation

  58. Adaptive ETA (Growth+)

  Problem: "Your order will be ready in 15 minutes" is a lie — kitchen capacity
  varies wildly.
  - ETA calculated based on queue depth × avgPrepMinutes per station
  - eta.service.js adjusts estimate dynamically

  59. WhatsApp Kitchen Alerts (Pro+)

  Problem: Kitchen has a loud environment — they miss dashboard notifications.
  - WhatsApp message to kitchen number when new order arrives
  - Configurable whatsappOrderAlerts setting

  ---
  CAPTAIN APP (Pro+)

  60. Captain Queue

  Problem: Hotel front desk has no visibility into pending room service orders
  or floor captain activity.
  - Dedicated /captain route in dashboard
  - Room service approval queue
  - Captain-specific auth role

  ---
  SUPERADMIN PLATFORM

  61. Multi-Restaurant Management

  Problem: Platform operator needs to manage all restaurant accounts without
  logging into each.
  - Full restaurant CRUD (create, update, suspend)
  - Plan assignment: tier, billing interval, feature overrides, table limit
  override
  - Trial setup with table limit
  - Segment templates (Cafe Starter, Restaurant Growth, etc.)

  62. Complaint Escalation Monitoring

  Problem: Platform has no visibility into restaurants with chronic complaint
  problems.
  - complaintScore and warningCount per restaurant
  - Superadmin complaint queue aggregated across all restaurants

  63. Leads Management

  Problem: Restaurants inquiring about the platform need to be tracked for
  follow-up.
  - Lead capture from landing page
  - Superadmin leads dashboard

  64. Restaurant Suspension

  Problem: Non-paying or policy-violating restaurants need to be deactivated
  instantly.
  - isSuspended flag blocks all plan-gated features
  - Suspension timestamp recorded

  ---
  PWA & ONBOARDING

  65. Progressive Web App (Installable)

  Problem: Customers won't install an app for a restaurant they might visit
  once.
  - vite-plugin-pwa makes the customer PWA installable from browser
  - InstallPrompt.jsx shown contextually
  - Works offline (cached assets)

  66. Cinematic Onboarding Flow

  Problem: Generic "enter name" modals feel cold — first impressions affect
  ordering behavior.
  - Full-screen who-is-dining step → mood selection → AI suggestions
  - Returning customers recognized by localStorage → skip directly to menu
  - Cinematic CSS animations: cinematic-enter, mood-card-stagger, etc.

  67. Owner Onboarding Wizard

  Problem: New restaurants don't know what steps to complete to go live.
  - Step-by-step wizard: restaurant details → menu → tables → QR
  - Progress tracked

  ---
  INFRASTRUCTURE & SECURITY

  68. Rate Limiting

  Problem: Public QR endpoints can be scraped or abused.
  - Global 300 req/min limit; public routes 200 req/min (configurable via env)
  - Per-customer OTP lockout (3 attempts → locked)

  69. Plan Gating Middleware

  Problem: Enforcing feature access across 50+ endpoints manually would be
  error-prone.
  - requireActivePlan + requirePlanFeature('featureName') middleware chain
  - Single source of truth in plans.js

  70. Claude API Budget Cap

  Problem: AI features could rack up unexpected API costs if a restaurant goes
  viral.
  - In-memory daily counter (claudeBudget.js)
  - CLAUDE_DAILY_MAX_CALLS env var sets cap; resets on server restart

  71. AI Response Caching

  Problem: Same mood/chat queries fired repeatedly waste API calls and add
  latency.
  - aiCache.service.js caches Claude responses in-memory
  - Mood presets pre-generated nightly (cached per restaurant)

  ---
  PLAN TIERS SUMMARY

  ┌───────────────────────────┬─────────┬───────────┬───────────┬────────────┐
  │          Feature          │ Starter │  Growth   │    Pro    │ Enterprise │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Tables                    │ 15 max  │ Unlimited │ Unlimited │ Unlimited  │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ AI (Mood, Chat, Digest)   │ —       │ ✓         │ ✓         │ ✓          │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Analytics, Inventory,     │ —       │ ✓         │ ✓         │ ✓          │
  │ Shifts                    │         │           │           │            │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Delivery, Waitlist, Group │ —       │ ✓         │ ✓         │ ✓          │
  │  Order                    │         │           │           │            │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Online Payments, Invoice, │ —       │ ✓         │ ✓         │ ✓          │
  │  Push                     │         │           │           │            │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Room Service, Split Bill  │ —       │ ✓         │ ✓         │ ✓          │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Captain App, WhatsApp     │ —       │ —         │ ✓         │ ✓          │
  │ Alerts                    │         │           │           │            │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Profitability, Menu       │         │           │           │            │
  │ Matrix, Purchase          │ —       │ —         │ ✓         │ ✓          │
  │ Suggestions               │         │           │           │            │
  ├───────────────────────────┼─────────┼───────────┼───────────┼────────────┤
  │ Kitchen Stations,         │ —       │ —         │ ✓         │ ✓          │
  │ Narrator                  │         │           │           │            │
  └───────────────────────────┴─────────┴───────────┴───────────┴────────────┘

  ---
  71 discrete features across 4 apps, covering the full restaurant lifecycle:
  onboarding → menu → ordering → kitchen → billing → analytics → marketing →
  inventory → platform ops.