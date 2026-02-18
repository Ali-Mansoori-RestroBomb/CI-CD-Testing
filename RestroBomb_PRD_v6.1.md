**💥 RestroBomb**  Product Requirements Document v6.0

💥

**RestroBomb**

The All-in-One Smart Restaurant Platform

*Scan → Order → Cook → Serve → Grow. Powered by AI.*

|**Document**|Product Requirements Document (PRD)|
| :- | :- |
|**Product**|RestroBomb v1.0  (formerly TableOS)|
|**PRD Version**|6\.1 — Pricing Rebalanced for Indian Market|
|**Date**|February 2026|
|**Status**|🟢 In Development — Current Build State|
|**Architecture**|MERN + PWA (3 apps: Server · Dashboard · Customer PWA)|
|**Storage**|Digital Ocean Spaces — all file uploads|
|**Payments**|None — Manual activation via Super Admin|

|🆕|v6.1 Update: RestroBomb replaces TableOS. Feature distribution rebalanced for Indian market — AI, Delivery, Group Orders, Waitlist, Push Notifications, and Full Analytics moved to Growth (₹2,499). Starter (₹999) covers core digital operations. Zomato Sync marked Coming Soon. New features marked 🆕.|
| :-: | :- |



## **1. Executive Summary**
RestroBomb is a global SaaS platform for restaurants that drops a technology bomb on the old way of running a restaurant. Customers scan a QR code per table, experience an AI mood engine, order from their phone in real time, track their order live, and even split a group order with friends — while the kitchen gets live orders on a display screen, receipts auto-print, and the owner watches everything from a smart dashboard with AI-powered analytics.

No extra apps. No commission per order. No hardware needed. No annual lock-in. One subscription that replaces five tools and saves the restaurant ₹25,000+/month in Zomato commissions from Day 1.

|<p>**3 Apps**</p><p>Server + Dashboard + Customer PWA</p>|<p>**40+**</p><p>Customer PWA features built</p>|<p>**₹999/mo**</p><p>Starter — full QR ordering</p>|<p>**27x ROI**</p><p>vs Zomato delivery commission</p>|
| :-: | :-: | :-: | :-: |

## **2. Platform Architecture — 3 Apps, 1 Backend**
RestroBomb is a monorepo with three separate applications sharing one MongoDB database and one Socket.io server.

|**App**|**Tech**|**Purpose**|
| :- | :- | :- |
|**server/**|Node.js + Express + MongoDB + Socket.io|REST API (/api/v1), auth, real-time events, cron jobs, file uploads, AI calls|
|**client/**|React + Vite + Tailwind|Restaurant owner & staff dashboard — menu, orders, analytics, tables, KDS, staff, riders|
|**customer-pwa/**|React + Vite + Tailwind (PWA)|Customer ordering app — QR scan, mood, menu, group order, cart, tracking, bill, review|

Public API base: /api/v1/public — all unauthenticated customer flows. Authenticated routes: /api/v1/restaurants, /api/v1/auth, /api/v1/orders, /api/v1/superadmin.

## **3. User Roles**

|**Role**|**Auth**|**What They Can Do**|
| :- | :- | :- |
|**🏠 Owner**|JWT (email+pass)|Full dashboard access — all features, settings, billing status, staff management|
|**👔 Manager**|JWT (staff login)|Dashboard minus billing — orders, menu, tables, reviews, complaints, riders, analytics|
|**🔧 Supervisor**|JWT (staff login)|Orders, table map, take order, kitchen display — no menu edit, no analytics|
|**🍳 Kitchen**|JWT (kitchen login)|Kitchen Display only — see orders, update status (received → preparing → ready → served)|
|**📱 Customer**|No auth (session)|Customer PWA — scan QR, order, track, group order, bill, review, complaint|
|**🔐 Super Admin**|Separate JWT|Platform-wide — manage all restaurants, leads, complaints, warnings, plan activation|

## **4. Full Feature Specifications**
All features below reflect the current build state plus planned additions. Features marked 🆕 are newly added since PRD v5 (TableOS). Features marked 🔒 are plan-gated.

**Feature 1 — QR Per Table (Table-Linked Session System)**

Every table has a unique encrypted QR token. Scanning starts a TableSession that locks all orders to that table for the duration of the sitting. The session ends only when the owner closes it from the dashboard.

- Owner creates tables from dashboard — single or bulk create with auto-numbering
- System generates unique qrToken per table, stored in MongoDB Table document
- QR URL: /r/:restaurantId/t/:tableToken — encoded with restaurant + table identity
- On scan: token decoded → TableSession created (or existing session returned)
- All orders from that session tagged with tableId, tableNumber, sessionId automatically
- Table map: visual floor plan showing active/waiting/free status per table in real time
- Owner closes table session from dashboard → emits session:closed to customer PWA → customer sees goodbye screen
- QR PDF bulk download — all tables' QR codes in one printable PDF
- Regenerate QR: owner regenerates any table's token if QR is damaged or lost
- AC / non-AC table flag — affects price variants shown to customer

**Feature 2 — Customer PWA Entry Flow 🆕**

The customer journey from scan to order is now a complete multi-step flow with identity, returning customer detection, and session awareness.

**2a — Who's Dining**

- Customer optionally enters name and phone number on first entry
- Phone number used to identify returning customers — loads their order history at that restaurant
- Returning customer: 'Welcome back [Name]!' with personalised suggestions from their frequent dishes
- Customer identity stored in browser localStorage per restaurant — pre-fills on next visit
- Completely optional — customer can skip name/phone and browse anonymously

**2b — Session Awareness**

- Customer PWA shows live session status — orders placed in this sitting visible in 'View Bill'
- When owner closes session → Socket.io emits session:closed → customer sees goodbye view
- Goodbye view: 'Thanks for dining with us! Scan the QR again for your next order'
- Customer data persists across QR scans at the same restaurant — no re-entry needed

**Feature 3 — AI Mood Engine 🔒 Growth+**

Before seeing the full menu, customer selects their mood. Claude API reads the mood + full restaurant menu and returns 3–4 personalised dish suggestions. The killer differentiator — no competitor has this.

- Full-screen mood selector with 6 mood cards: 🥳 Celebratory · 😌 Light & Easy · 🔥 Adventurous · 🍲 Comfort Food · 💪 Healthy · ⚡ Quick Bite
- 'Skip, show me everything' button always visible — zero friction for impatient customers
- Claude receives: selected mood + full menu items with names, prices, categories
- Returns 3–4 dish suggestions: each with dish name, price, one-line AI reason ('Perfect for a celebration!')
- Customer can add directly from suggestion or tap 'See Full Menu' to explore
- moodSelected saved to Order document — owner can see mood distribution in analytics
- Rate-limited on backend — max 10 mood calls per table session

**Feature 4 — AI Menu Chat 🆕 🔒 Growth+**

A floating chat button on the menu page opens a drawer where the customer can ask natural-language questions about the menu. Claude answers from the restaurant's menu data and can suggest specific dishes.

- Floating chat button on menu page — bottom right — always accessible during browsing
- Chat drawer opens: 'Ask me anything about the menu!'
- Customer asks: 'What's good for someone who doesn't eat spicy food?' → Claude reads menu + spice levels → suggests appropriate dishes
- Customer asks: 'What's your bestseller?' → Claude reads avgRating and reviewCount from menu items → suggests top-rated dishes
- On AI response: optional suggestedItemIds returned → first suggestion auto-opens in item detail sheet
- Chat scroll auto-adjusts to bottom when new messages arrive or AI is typing
- Rate-limited: max 15 chat messages per table session — prevents abuse
- Language-aware: responds in the language the customer writes in

**Feature 5 — Menu System (Full)**

**5a — Menu Structure**

- Categories with sort order — owner drags to reorder categories
- Items: name, description, category, price, imageUrl, isVeg, spiceLevel, prepTime, isAvailable, sortOrder
- Price variants per item 🆕 — AC / non-AC pricing, or any custom variant (Half / Full, Regular / Large)
- Table zone detection: if customer's table is AC-flagged, AC price shown automatically
- Sold-out toggle: owner marks item unavailable → instantly hidden on customer menu
- avgRating and reviewCount per dish — denormalised from reviews, shown under each item

**5b — Menu Management (Owner Dashboard)**

- Full CRUD: create, edit, delete items and categories
- Image upload per item → Digital Ocean Spaces → CDN URL stored
- CSV template download + CSV import 🆕 — bulk upload entire menu from spreadsheet
- Zomato menu sync 🆕 — import menu directly from restaurant's Zomato listing (🔜 Coming Soon)
- Reorder categories by drag-and-drop

**5c — Customer Menu Experience**

- Category chips at top: All · [Category names] · Recommended (if returning customer)
- Client-side search: customer types → filters by name and description instantly
- Item cards: photo, name, price, veg/non-veg badge, add button, quantity badge when in cart
- Item detail sheet: opens on tap → quantity selector, special instructions field, add to cart
- Dish summary strip: star rating and review count shown under each item name

**Feature 6 — Group Ordering 🆕**

One of the most requested features in any restaurant ordering system — friends at the same table can all browse the menu on their own phones and add to a shared cart simultaneously. One person places the final order.

**6a — Starting a Group Order**

- Customer taps 'Start group order' on menu page
- Server creates a Group document: groupId, joinCode (6-digit), joinLink (full PWA URL with ?group=groupId)
- Initiator sees: group code (e.g. AB4729) and a copyable shareable link
- Initiator shares link via WhatsApp — friends click → join group immediately

**6b — Joining a Group**

- Friend opens share link → URL contains ?group=groupId → PWA fetches group cart, joins socket room
- Alternative: friend taps 'Join group order' → enters 6-digit code → joins group
- Group banner shown: 'You're in a group order · Code: AB4729 · [Copy link] [Leave group]'

**6c — Shared Cart**

- All group members see the same cart in real time — Socket.io broadcasts cart updates
- Any member adds/removes items → POST cart update → server broadcasts group:cart\_updated to all members
- Each item in cart attributed to who added it — visible in group cart summary
- One member (initiator or any) taps 'Place order' → shared cart submitted → order placed
- On order placed: group cart cleared, all members see order confirmation, Socket group dissolved
- Per-item instructions supported in group mode — each member adds their own notes

**Feature 7 — Ordering System**

**7a — Order Types**

- Dine-in: table token locked in session, customer never types table number
- Delivery: customer taps delivery toggle, enters address + landmark + phone. COD only.

**7b — Cart & Checkout**

- Add items with quantity control (+/-), special instructions per item
- Cart shows: items, quantities, instructions, subtotal, delivery charge (if delivery), GST, total
- Order review screen: all items, total, table number or delivery address, COD badge
- Order placement → ETA calculated → order confirmation screen

**7c — ETA Calculation**

- Base prep time = max prepTime of all ordered items (set per dish by owner)
- Queue load: +3 minutes per active order currently being prepared in kitchen
- ETA shown on customer confirmation screen: 'Your order will be ready in ~18 minutes'
- Live countdown timer updates as kitchen processes queue

**7d — Manual Order by Staff 🆕**

- Staff can place orders from the owner dashboard 'Take Order' page
- Select table from table map → choose items from full menu → place order
- Manual order hits same API as customer order — goes to kitchen display, prints receipt
- Useful for: walk-in customers without phones, large tables with elderly guests

**Feature 8 — Kitchen Display Screen (KDS)**

A dedicated kitchen-only view. Kitchen staff log in with kitchen credentials and see a live board of all active orders. Nothing else — no menu, no settings, just orders.

- Real-time order cards via Socket.io — new orders appear instantly without refresh
- Each card: order number (#ORD-0047), table number or 🛵 delivery badge, items with quantities and instructions
- Elapsed timer on each card — turns red after 15 minutes to flag delayed orders
- Orders sorted by time placed — oldest first, correct kitchen sequence
- Status buttons: Received → Preparing → Ready → Served (or Delivered for delivery)
- Status update emits Socket.io event → customer phone updates live
- Completed orders auto-archive from active board — screen stays clean and focused
- Kitchen login is a separate JWT — kitchen staff cannot access any other dashboard section

**Feature 9 — Receipts, Invoices & Printing 🆕**

**9a — Thermal Receipt**

- Auto-prints on every order placed — zero delay, zero manual action
- Receipt: restaurant name, order number, table or delivery address, items with qty and price, instructions, GST amount, grand total, ETA
- 80mm ESC/POS format — works with all standard thermal printers
- Printer types: none / local (USB) / network (TCP/IP) — configured in restaurant settings
- Test print button in settings — owner can verify printer connection

**9b — Invoice PDF 🆕**

- Full GST-compliant invoice PDF generated per table session/order
- Invoice contains: restaurant name, GSTIN, legal name, address, customer details, itemised bill with GST breakup, total
- Email invoice: owner sends PDF to customer's email address from dashboard
- Print invoice: send PDF to network printer from dashboard
- Download invoice: PDF download for owner's records

**Feature 10 — Real-Time & Push Notifications**

**10a — Socket.io Events**

|**Event**|**Room/Namespace**|**What Triggers It**|
| :- | :- | :- |
|**order:new**|restaurant:{id}|New order placed — kitchen display updates|
|**order:updated**|restaurant:{id} + order:{id}|Status change — customer phone updates live|
|**session:closed**|table:{restaurantId}:{tableId}|Owner closes table session — customer sees goodbye|
|**group:cart\_updated**|group:{groupId}|Any group member updates cart — all members sync|

**10b — Web Push Notifications (VAPID) 🔒 Growth+**

- Customer subscribes to push notifications after placing order
- Push sent when order status changes to 'Ready' — 'Your order is ready! 🍽️'
- Push sent when delivery order status changes to 'Out for delivery' — 'Your order is on the way! 🛵'
- VAPID keys configured in server .env — browser-native, no third-party service needed

**Feature 11 — COD Delivery System 🔒 Growth+**

|💡|A restaurant doing ₹1L/month in delivery on Zomato loses ₹25,000–30,000 in commission every month. RestroBomb delivery costs ₹2,499/month flat. They save ₹27,000+ from Day 1.|
| :-: | :- |

- Delivery toggle on menu page: Dine In / Delivery — customer switches mode
- Delivery: customer enters full address, landmark, phone. COD only — no online payment.
- Delivery orders appear on KDS with 🛵 badge — visually distinct from dine-in
- Owner dashboard Delivery tab: all active delivery orders listed
- Rider registry: owner adds riders (name + phone) — their personal fleet
- Assign rider: owner taps delivery order → selects rider → order card updates
- Delivery status: Preparing → Out for Delivery → Delivered
- Customer sees live delivery status on their phone via Socket.io
- Owner sets: delivery charge (flat), delivery radius (km), minimum order value
- Delivery toggle on/off: owner can disable delivery from settings

**Feature 12 — Waitlist Management 🆕 🔒 Growth+**

For busy restaurants where all tables are occupied. Staff adds waiting parties to a queue, tracks their position, and marks them seated when a table opens up.

- Waitlist entry: name, phone, party size, notes (e.g. 'birthday celebration, needs high chair')
- Waitlist list view: all waiting parties in order — status: waiting / seated / cancelled
- Update status: tap Seated when table is ready → entry archived from active list
- Waitlist count visible on table map — shows how many parties are waiting
- Owner dashboard sidebar shows waitlist count as a badge when parties are waiting

**Feature 13 — Reviews, Ratings & Complaint System**

**13a — Review Trigger**

- Review prompt fires after order is marked Served or Delivered
- Same browser tab — no new link, no friction, full-screen review prompt appears
- WhatsApp nudge sent 30 minutes after order close if customer gave phone number
- 'Leave a review' button stays visible on order confirmation for 7 days
- One review per order — isReviewed flag prevents duplicates

**13b — Review Form**

- Dish ratings: each ordered dish listed individually — 1–5 stars + 150-char comment
- Delivery rating (delivery orders only): Speed + Packaging + Rider Behaviour — each 1–5 stars
- Complaint section: category selector (10 categories), description, up to 3 photos

**13c — Complaint System**

- 10 complaint categories — 3 critical: foreign object, wrong charge, order never arrived
- Critical categories: auto-flagged to Super Admin immediately on submission
- 48-hour response timer on all complaints — cron runs every 15 min
- Unresponded after 48hrs → status: escalated → Super Admin alerted
- Three escalations in 30 days → restaurant account flagged for review
- Photo uploads go to Digital Ocean Spaces — CDN URLs stored in MongoDB

**13d — Owner Review Management**

- Reviews tab: all dish ratings — filter by dish, date, star rating
- Dish-level aggregate: each menu item shows average rating across all reviews
- Approve or hide any review — only approved reviews show publicly on menu
- Reply to any review — owner reply shown publicly below the review
- Complaints tab: 48hr countdown timers, Resolve / Investigate / Reply actions
- Public menu: approved reviews + star rating shown under each dish for future customers

**Feature 14 — Analytics Dashboard 🔒 Growth+**

**14a — Overview**

- Revenue today, this week, this month — with trend vs last period
- Order volume: total orders by day — bar chart
- Average Order Value (AOV): trending up or down vs last 30 days
- Peak hour heatmap: orders by hour and day of week — 24×7 grid

**14b — Dish Intelligence**

|**Category**|**Label**|**What It Means**|
| :- | :- | :- |
|**🌟**|Star|Top sellers — ordered most in 7/30 days. Feature prominently, never run out.|
|**📈**|Rising|Orders growing week-over-week. Potential stars — promote via AI suggestions.|
|**💤**|Slow|Less than 3 orders in 30 days. Discount, bundle, or remove.|
|**🚫**|Dead|Zero orders in 30 days. Remove — reducing menu complexity saves kitchen time.|
|**💰**|High Value|Highest revenue per order. Push via AI mood for high-spending customers.|
|**⚡**|Quick Win|Low prep time + high order count. Push during peak hours to clear queue fast.|

**14c — Customer Segments 🆕**

- New vs returning customer split — what % of orders are from returning customers
- Customer frequency: how many customers have ordered 1x / 2-3x / 4+ times
- Revenue by segment: how much revenue comes from loyal vs new customers

**14d — AI Weekly Digest 🔒 Growth+**

- Every Monday 8AM: Claude reads last 7 days of analytics data
- Returns 3–5 sentence plain English summary: 'Your Paneer Tikka is trending +40% but your Veg Soup has had zero orders in 3 weeks.'
- One specific actionable recommendation included every week
- Pushed as PWA notification to owner's phone and stored on restaurant record

**Feature 15 — Staff Management 🆕**

Restaurant owner can add staff with specific role-based access. Each staff member gets their own login — no shared passwords.

- Staff roles: Manager / Supervisor / Kitchen
- Manager: full dashboard except billing and owner settings
- Supervisor: orders, table map, take order, kitchen display — no menu or analytics
- Kitchen: kitchen display only — update order status, no other access
- Staff CRUD: owner creates, views, removes staff members
- Each staff member: name, phone, role, password (hashed) — email optional
- All staff actions scoped to the restaurant — no cross-restaurant access

**Feature 16 — Owner Dashboard (Full)**

The owner's command centre — accessible from any browser or phone. All operations in one sidebar navigation.

|**Section**|**What's Inside**|
| :- | :- |
|**Dashboard**|Live orders today, revenue, order count, table status summary, waitlist count badge|
|**Menu**|Full menu CRUD, categories, price variants, CSV import, Zomato sync, image upload|
|**Tables**|Table list, QR download, bulk create, AC flag, QR regenerate|
|**Table Map**|Visual floor plan — table status live, take order per table, waitlist count|
|**Take Order**|Staff manually selects table, builds cart, places order — prints + goes to KDS|
|**Orders**|Order history — filter by status, type, date. Status updates.|
|**Kitchen**|Kitchen Display Screen — live orders, status tap buttons, elapsed timers|
|**Delivery**|Active delivery orders, assign rider, status flow 🔒 Growth+|
|**Riders**|Rider CRUD — name, phone, active status 🔒 Growth+|
|**Waitlist**|Waiting parties list, add entry, mark seated|
|**Reviews**|All reviews — approve/hide/reply. Dish aggregate ratings.|
|**Complaints**|Complaint queue, 48hr timers, resolve/investigate/respond|
|**Analytics**|Revenue, dish intelligence, segments, heatmap 🔒 Growth+|
|**Staff**|Staff CRUD, roles, login management|
|**Settings**|Restaurant profile, GSTIN, delivery settings, printer config, GST %, logo|
|**Onboarding**|Setup wizard for new restaurants — guided first-time configuration|

**Feature 17 — India-Specific: GST, GSTIN & Compliance 🆕**

Built specifically for Indian restaurant compliance. All financial documents are GST-compliant.

- Restaurant profile: GSTIN, legal name, state, pincode — all stored and used in invoices
- GST % setting in restaurant settings (e.g. 5%, 12%, 18%) — applied to all orders
- GST amount shown separately on receipt and invoice: 'GST (5%): ₹24.75'
- Invoice PDF is GST-compliant — contains all required fields for B2B expense claims
- Phone normalization: +91 prefix, 10-digit validation across all forms
- Currency: INR throughout — no multi-currency confusion in India market

**Feature 18 — Super Admin Panel (Internal)**

Internal-only panel at /superadmin. Not visible to restaurant owners. Full platform control for the RestroBomb team.

- Login: separate JWT from owner auth — isolated admin credentials
- Create restaurant: superadmin creates new restaurant account → credentials emailed to owner
- Restaurants list: all tenants — name, city, plan, status, order volume, complaint score
- Plan activation: assign plan + activate account after offline payment confirmed
- Suspend / deactivate: one-click suspend — customer menu shows 'temporarily unavailable'
- Issue warning: formal warning logged to restaurant — 3 warnings in 90 days = auto-suspend
- Complaints queue: all auto-flagged + escalated complaints across all restaurants
- Override review approval: force approve or force hide any review on any restaurant
- Leads CRM: all demo form submissions — status pipeline (New → Contacted → Demo → Converted)
- Add notes to any lead — 'Called twice, try Thursday evening'
- Platform analytics: total restaurants, total orders, plan distribution, conversion rate

**Feature 19 — Landing Page + Demo Lead Form**

- Hero: 'Drop the paper. Drop the errors. Drop RestroBomb.' + 30-second product demo autoplay
- Pain section: order errors, Zomato commission, no data — bold and visual
- Product walkthrough: animated step-by-step of the full customer journey
- Delivery section: 'Zero commission delivery. Your riders. Your profit.'
- Pricing: 3 plan cards — all CTAs open demo form, no payment button anywhere
- Demo form: Restaurant Name, Owner Name, Phone, City, Tables, Email (optional)
- On submit: lead saved to MongoDB → appears in Super Admin leads panel instantly
- WhatsApp CTA in header and footer

## **5. Pricing Plans — Feature Distribution**

|💳|No payment gateway — ever. Subscriptions collected manually (cash/UPI/bank transfer). Super Admin activates plan from the panel after payment confirmed. This is a permanent product decision, not a v1 limitation.|
| :-: | :- |

|<p>**🌱  Starter   $12/mo**  /  ₹999/month</p><p>*Up to 15 tables · Go digital, replace paper*</p>|
| :- |
|<p>- QR code per table — unique encrypted token system</p><p>- Customer PWA — scan, browse, order from phone (no app download)</p><p>- In-app dine-in ordering — table auto-tagged, no typing needed</p><p>- Cart with quantity control + special instructions per item</p><p>- Item detail sheet with price variants (AC/non-AC)</p><p>- Kitchen Display Screen (KDS) — live real-time orders</p><p>- Auto-print thermal receipt — ESC/POS on every order</p><p>- Estimated time calculator — dynamic prep time + queue load</p><p>- Order status tracking — customer sees live updates on phone</p><p>- Who's Dining flow — optional name/phone entry</p><p>- Table session management — open/close sessions</p><p>- Session bill — customer views all orders in their sitting</p><p>- Table map — visual floor plan with live table status</p><p>- Owner dashboard — orders, tables, KDS, basic stats</p><p>- Menu management — CRUD, categories, sort order, availability toggle</p><p>- Menu image upload → Digital Ocean Spaces CDN</p><p>- Staff — 2 roles: Kitchen + Manager</p><p>- Onboarding wizard — guided first-time setup</p><p>- Reviews & ratings — dish-level stars, owner approve/reply</p><p>- Complaint system — 10 categories, photo upload, 48hr escalation</p><p>- GST support — GSTIN, GST %, compliant thermal receipts</p><p>- Basic stats — order count + revenue today/week/month</p><p>- OTP-based forgot password</p>|

|<p>**🚀  Growth   $29/mo**  /  ₹2,499/month</p><p>*Unlimited tables · Run a real business*</p>|
| :- |
|<p>- Everything in Starter, plus:</p><p>- 🤖 AI Mood Engine — 6 mood cards, 3–4 personalised dish suggestions per customer</p><p>- 🤖 AI Menu Chat — floating chat button, natural language menu assistant, auto-opens suggested dish</p><p>- 🤖 AI Weekly Digest — Claude reads your data every Monday, plain-English insight + 1 action</p><p>- 🛵 COD Delivery — own riders, zero commission (saves ₹25,000+/month vs Zomato)</p><p>- 🛵 Rider management — add your fleet, assign riders per order, track delivery status</p><p>- 👥 Group ordering — shared cart, 6-digit join code, shareable link, real-time sync</p><p>- 📋 Manual Take Order — staff places orders from table map or dashboard</p><p>- 📊 Full analytics — revenue trends, AOV, peak hour heatmap (24×7 grid)</p><p>- 📊 Dish intelligence — Star / Rising / Slow / Dead / High Value / Quick Win scoring</p><p>- 📊 Customer segments — new vs returning, frequency, revenue per segment</p><p>- 🧾 Invoice PDF — GST-compliant full invoice per table session</p><p>- 🧾 Email invoice — send PDF directly to customer email</p><p>- 🧾 Print invoice — send to network printer from dashboard</p><p>- 📲 Web Push notifications — order ready + delivery out-for-delivery alerts</p><p>- ⏳ Waitlist — add waiting parties, mark seated, count badge in dashboard</p><p>- 📥 CSV menu import — bulk upload entire menu from spreadsheet</p><p>- 🔜 Zomato menu sync — import menu from Zomato listing (Coming Soon)</p><p>- All 3 staff roles — Kitchen / Supervisor / Manager</p><p>- Unlimited tables (Starter is capped at 15)</p><p>- Priority complaint handling in Super Admin queue</p>|

|<p>**🏢  Pro Chain   $79/mo**  /  ₹6,999/month</p><p>*Up to 5 branches · For restaurant chains*</p>|
| :- |
|<p>- Everything in Growth, plus:</p><p>- Multi-branch support — up to 5 locations, one subscription</p><p>- White-label — your brand name, not RestroBomb, on customer PWA</p><p>- Cross-branch analytics — compare performance across all branches</p><p>- Priority support — direct WhatsApp line to RestroBomb team</p><p>- Custom domain for customer menu — menu.yourrestaurant.com</p><p>- Advanced staff roles — branch manager with cross-table access</p><p>- Bulk QR management — generate and download all branches at once</p><p>- Early access to new features before public release</p>|

|<p>**🌍  Enterprise   Custom**  /  Custom pricing</p><p>*For chains 5+ branches · Full API access*</p>|
| :- |
|<p>- Everything in Pro Chain, plus:</p><p>- Unlimited branches</p><p>- Custom API integration — connect your existing POS or ERP</p><p>- Dedicated infrastructure — no shared resources</p><p>- SLA guarantee — 99.9% uptime commitment</p><p>- Dedicated account manager</p><p>- Custom feature development</p><p>- On-site onboarding and training</p>|

**Plan Comparison — Features at a Glance**

|**Feature**|**🌱 Starter**|**🚀 Growth**|**🏢 Pro**|**🌍 Enterprise**|
| :- | :- | :- | :- | :- |
|**QR Ordering (Dine-in)**|✓|✓|✓|✓|
|**Kitchen Display (KDS)**|✓|✓|✓|✓|
|**Auto-Print Receipt (ESC/POS)**|✓|✓|✓|✓|
|**Reviews + Complaint System**|✓|✓|✓|✓|
|**GST Compliant Receipts**|✓|✓|✓|✓|
|**Table Map (visual floor plan)**|✓|✓|✓|✓|
|**Basic Stats (orders + revenue)**|✓|✓|✓|✓|
|**Staff Roles**|2 roles|3 roles|3 roles|3 roles|
|**Tables**|Up to 15|Unlimited|Unlimited|Unlimited|
|**AI Mood Engine**|✗|✓|✓|✓|
|**AI Menu Chat**|✗|✓|✓|✓|
|**AI Weekly Digest**|✗|✓|✓|✓|
|**COD Delivery (own riders)**|✗|✓|✓|✓|
|**Group Ordering**|✗|✓|✓|✓|
|**Full Analytics + Dish Intelligence**|✗|✓|✓|✓|
|**Invoice PDF + Email**|✗|✓|✓|✓|
|**Push Notifications**|✗|✓|✓|✓|
|**Waitlist Management**|✗|✓|✓|✓|
|**CSV Menu Import**|✗|✓|✓|✓|
|**Zomato Sync**|✗|🔜 Soon|🔜 Soon|🔜 Soon|
|**Branches**|1|1|Up to 5|Unlimited|
|**White-label + Custom Domain**|✗|✗|✓|✓|
|**Price (India)**|₹999/mo|₹2,499/mo|₹6,999/mo|Custom|

## **6. Technical Stack**

|**Layer**|**Technology**|**Purpose**|
| :- | :- | :- |
|**Backend**|Node.js + Express.js|REST API, all business logic, cron jobs, Socket.io server|
|**Database**|MongoDB + Mongoose|All persistent data — multi-tenant, restaurant-scoped|
|**Real-time**|Socket.io|Orders → kitchen, status → customer, group cart sync|
|**Frontend**|React + Vite + Tailwind|Owner dashboard (client/) — all owner/staff operations|
|**Customer App**|React + Vite + Tailwind (PWA)|customer-pwa/ — installable, offline-capable, no app store|
|**AI**|Claude API (Anthropic)|Mood suggestions, menu chat, weekly analytics digest|
|**Storage**|Digital Ocean Spaces|All file uploads — menu images, logos, complaint photos, QR PDFs. S3-compatible, CDN included.|
|**Auth**|JWT + bcrypt|Owner/staff/kitchen/superadmin — separate JWTs per role|
|**QR**|qrcode (npm)|Encrypted token per table — URL-embedded QR generation|
|**PDF**|pdfkit|QR code bulk PDF + GST invoice PDF generation|
|**Printer**|node-thermal-printer (ESC/POS)|Auto-print receipt on every order placed|
|**Scheduler**|node-cron|Complaint escalation (15min), review nudge (15min), weekly digest (Monday 8AM)|
|**Push**|Web Push API (VAPID)|Browser push notifications — order ready, delivery updates|
|**Email**|SMTP (Nodemailer)|Owner credentials, invoice delivery, password reset OTP|
|**Payments**|None|No payment gateway — manual activation by super admin|
|**Hosting**|Railway (API) + Vercel (PWA)|Railway for Express server, Vercel for React apps|

## **7. Background Jobs (node-cron)**

|**Schedule**|**Job**|**Logic**|
| :- | :- | :- |
|**Every 15 min**|Complaint Escalator|Find complaints: status=open AND createdAt < 48hrs ago → set status=escalated → notify super admin|
|**Every 15 min**|Review Nudge|Find orders: status=served/delivered AND isReviewed=false AND reviewPromptSentAt=null AND customerPhone exists AND 30min elapsed → send WhatsApp link → set reviewPromptSentAt|
|**Monday 8AM**|Weekly Digest|For each active Growth+ restaurant: run analytics aggregation → call Claude → store digestLastText → push notification to owner PWA|

## **8. MongoDB Collections Reference**

|**Collection**|**Key Fields**|
| :- | :- |
|**Restaurant**|name, slug, owner{name,email,phone,passwordHash}, logo, city, address, GSTIN, legalName, plan{tier,isActive,activatedAt,notes}, settings{delivery,printer,GST%,timezone}, complaintScore, warningCount, isSuspended, digestLastText|
|**Table**|restaurantId, tableNumber, label, qrToken, qrUrl, qrImageUrl, isActive, isAc|
|**TableSession**|restaurantId, tableId, tableNumber, status(open/closed), openedAt, closedAt|
|**MenuItem**|restaurantId, category, name, description, price, priceVariants[], imageUrl, isVeg, spiceLevel, prepTime, isAvailable, sortOrder, avgRating, reviewCount|
|**Order**|restaurantId, orderNumber, orderType(dine\_in/delivery), tableId, tableNumber, sessionId, customerName, customerPhone, customerId, delivery{address,landmark,phone,riderId}, items[], subtotal, deliveryCharge, GST, total, status, estimatedTime, moodSelected, isReviewed, reviewPromptSentAt|
|**Group**|restaurantId, tableId, groupId, joinCode, joinLink, items[], status(active/completed), createdBy, members[]|
|**Customer**|restaurantId, phone, name, orderCount, lastOrderAt, frequentItems[]|
|**Rider**|restaurantId, name, phone, isActive, totalDeliveries, avgRating|
|**WaitlistEntry**|restaurantId, name, phone, partySize, notes, status(waiting/seated/cancelled), createdAt|
|**Review**|orderId, restaurantId, sessionId, customerName, customerPhone, dishRatings[{menuItemId,stars,comment}], deliveryRating{speed,packaging,riderBehaviour,comment}, status(pending/approved/hidden), ownerReply, ownerRepliedAt|
|**Complaint**|orderId, restaurantId, category, description, photos[], status(open/investigating/resolved/escalated), autoFlagged, ownerResponse, ownerRespondedAt, adminNotes, escalatedAt, warningIssued|
|**Staff**|restaurantId, name, phone, role(manager/supervisor/kitchen), passwordHash, isActive|
|**PushSubscription**|orderId, subscription{}, createdAt|
|**Lead**|restaurantName, ownerName, phone, email, city, tableCount, whatsappOptIn, status, notes[], source|
|**Admin**|username, passwordHash, role(superadmin)|

## **9. 14-Day Build Roadmap (Updated)**
Updated roadmap reflects the full feature set including all new additions. Days 1–12 from PRD v5 are extended with new features distributed across the timeline.

|**Day 1**|<p>**🏗️ Foundation + Auth + Multi-Role Setup**</p><p>- Monorepo init: server/ + client/ + customer-pwa/ with shared config</p><p>- MongoDB Atlas connection, Mongoose schemas for all 15 collections</p><p>- JWT auth system: owner register/login, staff login, kitchen login, superadmin login — separate middleware per role</p><p>- OTP-based forgot password: generate OTP → store hashed → email via SMTP → verify → reset</p><p>- Restaurant onboarding wizard: name, logo upload to DO Spaces, city, GSTIN, GST %, tables, delivery toggle, printer config</p><p>- requireRole middleware: owner / manager / supervisor / kitchen / superadmin role checks on every protected route</p>|
| :-: | :- |

|**Day 2**|<p>**🗃️ Menu System + Price Variants + CSV Import**</p><p>- Menu CRUD API: categories + items with all fields (name, price, prepTime, isVeg, spiceLevel, sortOrder, isAvailable)</p><p>- Price variants schema: priceVariants[] with key, label, price — e.g. AC/non-AC, Half/Full</p><p>- Image upload endpoint: Multer → DO Spaces → return CDN URL</p><p>- CSV template download + CSV import endpoint: parse CSV → validate → bulk insert menu items</p><p>- Zomato menu sync stub: fetch Zomato public menu by restaurant URL → map to MenuItem schema</p><p>- Owner dashboard: Menu Manager page with full CRUD, image upload, variant editor, CSV import UI</p>|
| :-: | :- |

|**Day 3**|<p>**🪑 Tables + QR + Table Map + Waitlist**</p><p>- Table CRUD: single create, bulk create with auto-numbering, update (label, isAc, isActive), delete</p><p>- QR generation: crypto token → qrcode npm → PNG → upload to DO Spaces → store qrImageUrl</p><p>- Bulk QR PDF: pdfkit → 4 QR codes per A4 page with table number labels → DO Spaces → return download URL</p><p>- Table map: visual floor plan component — tables as draggable cards, live status (active/waiting/free) via Socket</p><p>- TableSession model: create on QR scan, close on owner action, emit session:closed to customer</p><p>- Waitlist CRUD: create entry, list, update status (waiting → seated → cancelled), count badge in sidebar</p>|
| :-: | :- |

|**Day 4**|<p>**📱 Customer PWA — Entry, Identity, Session**</p><p>- Customer PWA shell: Vite + React + Tailwind, manifest.json, Workbox service worker, install prompt</p><p>- Route: /r/:restaurantId/t/:tableToken → decode token → TableSession create/return → store in browser</p><p>- Who's Dining flow: optional name/phone entry — POST /public/customers/identify → return customer + isReturning</p><p>- Returning customer detection: load frequentItems, show 'Welcome back [Name]!' with personalised suggestions</p><p>- Customer data persisted in localStorage per restaurantId — pre-fills on next visit</p><p>- Session:closed Socket handler → show goodbye screen → 'Scan again to order'</p>|
| :-: | :- |

|**Day 5**|<p>**🤖 AI Mood + AI Menu Chat**</p><p>- Mood screen: 6 mood cards → POST /public/ai/mood-suggestions → Claude API → return 3-4 suggestions</p><p>- Claude prompt: mood + full menu items → structured JSON response (id, name, reason)</p><p>- Menu chat: floating button → drawer → POST /public/ai/menu-chat → Claude reads menu context → reply + suggestedItemIds</p><p>- Chat rate limiting: max 10 mood calls + 15 chat messages per session — stored in session middleware</p><p>- Suggested item from chat → auto-open item detail sheet for first suggestedItemId</p><p>- Plan-gate middleware: mood and chat only available if restaurant.plan.tier in ['growth','pro','enterprise']</p>|
| :-: | :- |

|**Day 6**|<p>**🛒 Menu Page + Cart + Group Ordering**</p><p>- Full menu page: category chips, search (client-side), item cards, item detail sheet with variants and instructions</p><p>- AC/non-AC zone detection: if table.isAc → show AC price variant automatically</p><p>- Dish summary: GET /public/menu/:restaurantId/dish-summary → avg stars + review snippets per dish</p><p>- Cart: local state (Zustand), add/remove/update quantity, per-item instructions, subtotal calc</p><p>- Group order: POST /public/groups → return groupId + joinCode + joinLink</p><p>- Group cart: GET/POST /public/groups/:groupId/cart — server stores cart, Socket broadcasts group:cart\_updated</p><p>- Group join by link (?group=groupId) or by code input — fetch cart, join socket room group:{groupId}</p><p>- Group banner: code display, copy link, leave group, member count</p>|
| :-: | :- |

|**Day 7**|<p>**📦 Order Placement + ETA + Push Notifications**</p><p>- POST /api/v1/orders (public): validate table/token or delivery fields, validate items + prices from DB snapshot</p><p>- ETA calculation: max(prepTime of items) + activeOrders \* 3 minutes</p><p>- Order number generation: ORD-0001 per restaurant (padded counter)</p><p>- Socket.io emit: order:new to restaurant:{restaurantId} room (kitchen display), order:updated to order:{orderId} room (customer)</p><p>- VAPID push: save PushSubscription on order, send 'Order ready!' push when status → ready</p><p>- Order confirmation page: order number, ETA, live status pills, Socket listener, polling fallback, install prompt</p><p>- Delivery toggle: address form, landmark, phone, COD badge on review screen</p>|
| :-: | :- |

|**Day 8**|<p>**🍳 Kitchen Display + Thermal Printer + Manual Orders**</p><p>- KDS page: Socket listener for order:new → append card, order:updated → update status pill</p><p>- Order cards: number, table/delivery badge, items, qty, instructions, elapsed timer (red after 15min)</p><p>- Status buttons: Received → Preparing → Ready → Served → emit order:updated</p><p>- node-thermal-printer: buildReceipt(order, restaurant) → ESC/POS commands → TCP or USB print</p><p>- Receipt: restaurant name, order number, table/delivery, items, GST, total, instructions, ETA</p><p>- Take Order page: table map → select table → menu categories → cart → place order → hits same POST /orders endpoint</p><p>- Manual order: same validation, same print, same Socket emit — indistinguishable from customer order</p>|
| :-: | :- |

|**Day 9**|<p>**🛵 Delivery System + Riders + Invoice PDF**</p><p>- Rider CRUD: list, create (name, phone), update, delete — scoped to restaurant</p><p>- Assign rider: PATCH /orders/:id/assign-rider → update order.delivery.riderId → Socket emit</p><p>- Delivery tab in dashboard: filter orders by orderType=delivery and status != delivered</p><p>- Delivery status flow: Preparing → Out for Delivery → Delivered — emits to customer</p><p>- Invoice PDF: pdfkit generates GST-compliant invoice with restaurant GSTIN, legal name, itemised bill, GST breakup</p><p>- Email invoice: Nodemailer sends PDF attachment to provided email</p><p>- Print invoice: POST PDF to configured network printer URL</p><p>- Invoice download: send buffer as application/pdf response</p>|
| :-: | :- |

|**Day 10**|<p>**⭐ Reviews + Complaints + WhatsApp Nudge**</p><p>- Review schema + Complaint schema — both reference Order collection</p><p>- Review trigger: order marked served/delivered → isReviewed flag check → show full-screen prompt in customer PWA</p><p>- Review form: dish ratings per ordered item (1-5 stars, 150-char comment), delivery rating (if delivery), complaint section</p><p>- Complaint form: category selector (10), description, photo upload → DO Spaces → store URLs</p><p>- Auto-flag: foreign\_object + wrong\_charge + order\_never\_arrived → autoFlagged=true pre-save hook</p><p>- WhatsApp nudge cron (15min): find eligible orders → POST to WhatsApp Business API with review link</p><p>- 48hr escalation cron (15min): complaints open > 48hrs → status=escalated → notify super admin</p><p>- Owner Reviews tab: all reviews, approve/hide/reply, per-dish aggregates shown on menu</p><p>- Owner Complaints tab: cards with countdown timers, resolve/investigate/respond actions</p>|
| :-: | :- |

|**Day 11**|<p>**📊 Analytics + AI Digest + Customer Segments**</p><p>- MongoDB aggregations: revenue by day/week/month, order volume, AOV trend</p><p>- Dish intelligence pipeline: 30-day orders unwind → group by menuItemId → calculate Star/Rising/Slow/Dead/High Value/Quick Win</p><p>- Customer segments: group customers by order count (1x / 2-3x / 4+), revenue per segment</p><p>- Peak hour heatmap: group orders by hour + dayOfWeek → 24×7 matrix</p><p>- Analytics dashboard React UI: revenue chart (recharts), dish leaderboard, heatmap grid, segment breakdown</p><p>- Weekly digest cron (Monday 8AM): for each active Growth+ restaurant → Claude API → store digestLastText → PWA push</p><p>- Plan-gate: analytics page and digest only render for Growth+ restaurants</p>|
| :-: | :- |

|**Day 12**|<p>**🔐 Super Admin Panel + Leads CRM**</p><p>- Separate superadmin JWT: login at /superadmin/login with env credentials</p><p>- Restaurants list: all tenants sortable by city, plan, status, complaint score, order volume</p><p>- Create restaurant: POST /superadmin/restaurants → create restaurant + staff Admin doc → email credentials to owner</p><p>- Plan activation: PATCH /superadmin/restaurants/:id/activate → set plan.isActive=true, plan.tier, plan.activatedAt</p><p>- Warning system: POST /superadmin/restaurants/:id/warning → warningCount++ → if 3 warnings in 90 days → isSuspended=true</p><p>- Complaints queue: all auto-flagged + escalated complaints across platform, admin notes, override review approval</p><p>- Leads CRM: all lead form submissions, status pipeline (New→Contacted→Demo→Converted→Not Interested), notes CRUD, CSV export</p><p>- Platform analytics: total restaurants, total orders, plan distribution, conversion rate, complaint resolution rate</p>|
| :-: | :- |

|**Day 13**|<p>**🌐 Landing Page + Demo Form + PWA Polish**</p><p>- Landing page: Hero ('Drop the paper. Drop the errors. Drop RestroBomb.'), Pain, Product Walkthrough, Delivery, Analytics, Pricing, FAQ, Footer</p><p>- Demo form modal: 5 fields → POST /api/v1/public/leads → success screen → WhatsApp opt-in checkbox</p><p>- Pricing cards: Starter / Growth / Pro — all CTAs open demo modal, no payment button anywhere</p><p>- PWA manifest.json: name, short\_name, theme\_color (#E05C10), display: standalone</p><p>- Workbox: StaleWhileRevalidate for menu, CacheFirst (30d) for DO Spaces images, NetworkFirst for API calls</p><p>- Install prompt: BeforeInstallPromptEvent → show 'Add to home screen' card in customer PWA</p><p>- Responsive QA: iPhone SE, iPhone 14, Pixel 7, iPad, Desktop — all 3 apps</p>|
| :-: | :- |

|**Day 14**|<p>**🚀 End-to-End QA + Deploy**</p><p>- Full customer flow: scan QR → who's dining → mood → AI chat → menu + search → group order → place order → KDS update → receipt print → status to customer → review + complaint</p><p>- Delivery flow: toggle → address → order → assign rider → status updates → delivered → review</p><p>- Group order: start → share link → 2 devices add items → place → all see confirmation</p><p>- Staff flows: manager login → take order manually. Kitchen login → status update only.</p><p>- Complaints: submit with photo → 48hr cron fires → escalated → super admin sees it → issue warning</p><p>- Invoice: place order → generate PDF → email to customer → print to network printer</p><p>- Super admin: create restaurant → email to owner → owner logs in → activate plan</p><p>- Deploy: Railway (server) + Vercel (client + customer-pwa) + MongoDB Atlas M0 → production go-live</p>|
| :-: | :- |


## **10. RestroBomb vs Petpooja — Competitive Position**

|**Feature / Dimension**|**Petpooja**|**RestroBomb**|
| :- | :- | :- |
|**Pricing model**|Contact Us (opaque)|✓ Public — ₹999/₹2,499/₹6,999|
|**Billing commitment**|Annual upfront|✓ Monthly, cancel anytime|
|**Customer QR ordering**|Basic|✓ Full — table-linked, session-locked|
|**AI Mood Engine (Growth+)**|✗|✓ Unique — no competitor has this|
|**AI Menu Chat (Growth+)**|✗|✓ Natural language menu assistant|
|**Group Ordering**|✗|✓ Shared cart, join code, live sync|
|**Own delivery (zero commission)**|✗|✓ Your riders, your profit|
|**Waitlist management**|✗|✓ Full queue with seated tracking|
|**GST-compliant invoices**|✓|✓ Full GSTIN support|
|**Staff roles (3 levels)**|✓|✓ Manager / Supervisor / Kitchen|
|**AI Weekly Digest**|✗|✓ Claude analyses your data Monday|
|**Dish intelligence scoring**|✗|✓ Star/Rising/Slow/Dead categories|
|**Customer identity/returning**|✗|✓ Phone-based, personalised suggestions|
|**Hardware required**|✓ Needs device|✓ Any phone — no hardware|
|**No app download (PWA)**|✗|✓ Opens instantly in browser|
|**Complaint escalation system**|✗|✓ 48hr timer, auto-escalation|
|**Price transparency**|✗ Hidden|✓ Fully public, no sales call|

## **11. Infrastructure Cost vs Revenue**

|**Service**|**20 Restaurants**|**100 Restaurants**|**500 Restaurants**|
| :- | :- | :- | :- |
|**Railway (Backend)**|₹420|₹1,680|₹1,680|
|**Vercel (Frontend)**|₹1,680|₹1,680|₹1,680|
|**MongoDB Atlas**|₹0 (M0 free)|₹0 (M0 free)|₹4,788 (M10)|
|**DO Spaces (Storage)**|₹420|₹420|₹420|
|**Claude API (AI)**|₹126|₹630|₹3,108|
|**Total Infra**|**₹2,646/month**|**₹4,410/month**|**₹11,676/month**|
|**Revenue (avg ₹2,499)**|**₹49,980**|**₹2,49,900**|**₹12,49,500**|
|**Gross Margin**|**94.7%**|**98.2%**|**99.1%**|

## **12. Immediate Next Steps**

1. Complete current build — cross-reference Full Feature List document against this PRD to confirm all 40+ customer PWA features are implemented and tested
1. WhatsApp Business API — apply for Meta Business approval now (takes 3–7 days). Needed for review nudges and future follow-ups.
1. Digital Ocean Spaces — create bucket (tableos-uploads or restrobomb-uploads), set CORS policy, configure CDN endpoint
1. Thermal printer QA — test ESC/POS receipt print on physical 80mm printer before first restaurant pilot
1. Identify 3–5 pilot restaurants — walk in with live phone demo by end of build. Show: QR scan → mood → group order → kitchen display lighting up.
1. Record the demo reel — 60 seconds. Customer scans QR, AI asks mood, group order with two phones, kitchen display updates live. Post it. This is the marketing.
1. Finalise product domain — restrobomb.com / restrobomb.app / restrobomb.in — register all three



**💥  RestroBomb — Drop it on every restaurant.**

*Scan. Order. Cook. Serve. Grow.*
RestroBomb PRD v6.0 | Confidential | February 2026
