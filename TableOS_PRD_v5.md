**TableOS** — Product Requirements Document

🍽️

**TableOS**

The All-in-One Smart Restaurant Platform

*Scan → Order → Cook → Serve. Powered by AI.*

|**Document**|Product Requirements Document (PRD)|
| :- | :- |
|**Product**|TableOS v1.0|
|**Version**|5\.0 — DO Spaces + Manual Billing + Full Platform|
|**Date**|February 2026|
|**Status**|🟢 Ready to Build|
|**Target Launch**|7 Days from Start|



## **1. Executive Summary**
TableOS is a global SaaS platform for restaurants that replaces 5+ disconnected tools with a single $29/month subscription. Customers scan a unique QR code per table, discover dishes through an AI mood engine, order directly from their phone, and track their order in real time — while the kitchen receives live orders on a display screen and auto-prints receipts. No extra apps. No commission per order. No training needed.

The QR code is table-specific — every table has its own unique barcode that locks the order to that table number automatically, eliminating all manual errors and confusion.

|<p>**$3.93B**</p><p>QR Menu Market by 2033</p>|<p>**78%**</p><p>Customers prefer QR ordering</p>|<p>**16.9%**</p><p>Annual market growth (CAGR)</p>|
| :-: | :-: | :-: |

## **2. The Problem We're Solving**
Restaurant owners today are forced to juggle multiple tools, pay heavy commissions, and still deal with order errors caused by manual processes. Here is what the average restaurant faces:

- **Order Errors:** Waiter writes order wrong → kitchen makes wrong dish → customer complains
- **Table Tracking:** No tool exists to tell the kitchen which table ordered what automatically
- **Commission Drain:** Zomato/Swiggy charge 20–30% per order. A ₹500 meal earns the owner only ₹350
- **Tool Overload:** 5 separate subscriptions for menu, orders, analytics, booking, CRM = ₹8,000+/month
- **Zero AI:** No personality, no AI — every restaurant app feels identical

TableOS solves all of this in one product at ₹2,499/month — less than what a restaurant loses in order errors in a single weekend.

## **3. The Solution — How TableOS Works**
TableOS is built around a single, elegant customer journey that handles everything from first scan to last bite, while giving restaurant owners full control from their dashboard.

|<p>📱</p><p>Scan QR on table</p>|**→**|<p>🤖</p><p>AI reads mood</p>|**→**|<p>🛒</p><p>Browse & Order</p>|**→**|<p>🍳</p><p>Kitchen gets order</p>|**→**|<p>🧾</p><p>Receipt printed</p>|
| :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |

## **4. Feature Specifications**
**Feature 1 — QR Code Per Table (Table-Linked Barcode System)**

This is the backbone of the entire product. Every table has a unique QR code that permanently maps to that table number in the system. When a customer scans the QR, the system automatically captures the table identity — no manual input, no confusion, no errors.

- **Setup Flow:** Restaurant owner logs into dashboard and sets up tables (e.g., Table 1 to Table 30)
- **QR Generation:** System generates a unique QR code for each table automatically
- **Printing:** QR codes are downloadable as a PDF — owner prints and places them on each table
- **URL Structure:** The QR URL contains an encrypted table token: tableos.app/r/[restaurantID]/t/[tableToken]
- **On Scan:** On scan, system decodes token, identifies table, stores it in the session — invisible to customer
- **Order Tagging:** All orders from that session are tagged: { tableNumber: 7, restaurantId: 'abc123' }
- **Regeneration:** If QR is lost or damaged, owner regenerates it with one click from dashboard

**QR Generation Options (3 ways as requested):**

- Restaurant owner generates QR per table from dashboard (primary method)
- System pre-assigns QR codes (Table 1, 2, 3...) automatically on restaurant signup
- Owner manually sets table numbers and system generates matching QR codes

**Feature 2 — AI Mood Engine (The Killer Differentiator)**

Before the customer sees the menu, they are greeted by the TableOS AI mood screen — a beautiful, full-screen experience that asks how they're feeling. The AI then recommends dishes from that specific restaurant's menu based on the mood selected. This is completely unique. No competitor has this.

- **Welcome Screen:** Full-screen welcome animation with restaurant name and logo
- **Mood Selection:** 'What's your vibe today?' with 6 mood options displayed as large tap cards
- **Mood Options:** Moods: 🥳 Celebratory, 😌 Light & Easy, 🔥 Adventurous, 🍲 Comfort Food, 💪 Healthy, ⚡ Quick Bite
- **AI Engine:** Claude AI receives: selected mood + full restaurant menu → returns 3–4 personalised dish suggestions
- **Output:** Each suggestion shows: dish photo, name, price, and a one-line AI-written reason ('Perfect for celebrating!')
- **Action:** Customer can add directly from suggestions or tap 'See Full Menu' to explore everything
- **Optional:** Mood selection is optional — 'Skip, show me everything' button always visible

**Feature 3 — In-App Ordering with Table Auto-Tag**

Once past the mood screen, the customer sees the full menu organised by category with photos, prices, and descriptions. The table number is already locked — the customer never needs to type or select it. They simply browse and order.

- **Menu Layout:** Menu categories as horizontal scrollable tabs (Starters, Mains, Drinks, Desserts)
- **Item Details:** Each item shows: photo, name, description, price, veg/non-veg badge, spice level
- **Cart:** Add to cart with quantity control (+/-), cart icon shows running total in header
- **Customisation:** Special instructions field per item (e.g. 'no onion', 'extra sauce on the side')
- **Name Field:** Optional: Customer enters name for personalised order tracking (not required)
- **Review:** Order review screen before final placement — shows all items, total, table number
- **Submit:** 'Place Order' button — triggers real-time push to kitchen + receipt print

**Feature 4 — Kitchen Display + Auto-Print Receipt**

The moment an order is placed, two things happen simultaneously: the Kitchen Display Screen updates in real time showing the new order, and a receipt is automatically sent to the thermal printer. Zero delay. Zero human relay.

**Kitchen Display Screen (KDS):**

- Large tablet screen mounted in kitchen showing all active orders in real time
- Each order is a card showing: Order Number (#ORD-0047), Table Number (TABLE 7), items with quantities and notes, time placed, elapsed time counter (turns red after 15 min)
- Orders sorted by time placed — oldest first, so kitchen serves in correct sequence
- Staff taps order status: Received → Preparing → Ready → Served
- Completed orders auto-archive — screen stays clean and focused

**Auto-Print Receipt:**

- On order placement, receipt auto-prints on thermal printer connected to restaurant's system
- Receipt contains: Restaurant name + logo, Order Number, Table Number, Date & Time, itemised list with quantities and prices, special instructions per item, Grand Total, estimated ready time
- Print format: 80mm thermal roll (industry standard — works with all common printers)
- Duplicate print option: one for kitchen, one for customer if needed

**Feature 5 — Estimated Time Calculator**

Every order shows a real-time estimated preparation time, calculated dynamically based on kitchen load. The customer sees this on their phone and can track it live — no need to wave at a waiter.

- **Setup:** Restaurant owner sets base prep time per dish (e.g., Biryani = 20 min, Cold Coffee = 5 min)
- **Algorithm:** System calculates: Base prep time of ordered items + current kitchen queue load
- **Dynamic Load:** If 3 orders are currently being prepared, estimated time increases proportionally
- **Customer View:** Customer phone shows: 'Your order will be ready in ~18 minutes'
- **Live Update:** Live countdown timer updates on customer screen as kitchen processes orders
- **Notification:** When kitchen marks order as 'Ready', customer gets a notification: 'Your order is ready!'

**Feature 6 — Restaurant Owner Dashboard (All Plans)**

The owner's command centre — a clean, real-time dashboard accessible from any browser or phone.

- Today's live orders, revenue, and order count at a glance
- Table map — see which tables are active, waiting, or free
- Most popular dishes, average order value, peak hour charts
- Menu management — add/edit/remove items, update prices, toggle availability
- QR code management — view, download, or regenerate any table's QR code
- Printer settings — connect and test thermal printer, configure receipt template
- Staff accounts — add kitchen staff who can access KDS view only

## **5. Pricing Model**
Pricing is structured into clear tiers. There is no online payment gateway — not in v1.0, and not planned. This is a deliberate product decision. All subscriptions are sold and collected directly by the team (cash, UPI, bank transfer). The super admin activates the correct plan for each restaurant after payment is confirmed. This keeps the platform lean, avoids payment compliance overhead, and keeps full control with the team.

|**Plan**|**Price (Global)**|**Price (India)**|**What's Included**|**Tables**|
| :-: | :-: | :-: | :-: | :-: |
|**🌱 Starter**|**$12/mo**|₹999/mo|QR Menu + In-App Ordering + Kitchen Display + Auto-Print Receipt + Estimated Time|Up to 20|
|**🚀 Growth**|**$29/mo**|₹2,499/mo|All Starter + AI Mood Engine + Analytics Panel + AI Weekly Digest + Delivery (COD + Rider Assignment)|Unlimited|
|**🏢 Pro Chain**|**$79/mo**|₹6,999/mo|All Growth + Up to 5 Branches + White-label + Priority Support|Unlimited x5|
|**🌍 Enterprise**|**Custom**|Custom|All Pro + Custom API + Dedicated Infrastructure + SLA|Unlimited|

|⚠️|**v1.0 Billing Note:** No payment gateway in v1.0 — and none planned. Subscriptions are sold and collected manually (cash/UPI/transfer). The Super Admin panel activates the correct plan for each restaurant after payment is confirmed. This is intentional — payments stay off-platform permanently in this model.|
| :-: | :- |

Revenue Path: 100 restaurants on Growth = ₹2.5L/month. 500 restaurants = ₹12.5L/month (~₹1.5 crore/year). Path to ₹3 crore = 1,000 paying restaurants — entirely achievable within 12 months with zero ad spend.

## **6. Technical Stack — MERN + PWA**
The entire product is built on the MERN stack (MongoDB, Express.js, React, Node.js) with all apps delivered as Progressive Web Apps (PWA) — no app store required, installs directly from browser on any device. Claude API is the only external AI dependency.

|**Layer**|**Technology**|**Purpose**|
| :- | :- | :- |
|**Frontend**|React.js (PWA)|Customer menu, owner dashboard, kitchen display — all as installable PWA. No app store needed.|
|**Backend**|Node.js + Express.js|REST API for all business logic — orders, menus, tables, auth, analytics, printing|
|**Database**|MongoDB + Mongoose|Flexible schema for menus, orders, restaurants. Real-time via MongoDB Change Streams|
|**Real-time**|Socket.io|Orders push instantly from customer phone to kitchen display screen — true real-time|
|**AI Feature**|Claude API (Anthropic)|The only external AI service — powers mood-based dish suggestion engine|
|**Authentication**|JWT + bcrypt|Owner login, kitchen staff restricted access, secure session management|
|**QR Generation**|qrcode (npm)|Generates unique per-table QR codes — lightweight, zero extra dependencies|
|**Receipt Print**|node-thermal-printer / ESC-POS|Auto-prints formatted receipts to thermal printer on every order|
|**Payments**|None (Manual)|No payment gateway — ever. Subscriptions activated manually by super admin after offline payment. Intentional product decision.|
|**PWA Features**|Workbox (Service Worker)|Offline support, install-to-homescreen prompt, push notifications|
|**Hosting**|Railway (backend) + Vercel (frontend)|Backend API on Railway, React PWA on Vercel — free to start, auto-scale|
|**Photo Storage**|Digital Ocean Spaces|All file uploads — menu photos, logos, complaint photos, QR PDFs. S3-compatible, served via DO CDN. No Cloudinary.|
|**Dev Tools**|Vite + ESLint + Prettier|Fast dev server, code quality, consistent formatting across the team|

**PWA Architecture — Why This Is the Right Call**

- **No App Store:** Customer scans QR → menu opens instantly in browser → zero app download friction ever
- **Owner App:** Owner installs TableOS dashboard as PWA on phone — works exactly like a native app
- **KDS Tablet:** Kitchen Display runs as PWA on any cheap Android tablet mounted in the kitchen
- **Offline Mode:** Service Worker caches menu so it loads even with weak or dropped restaurant WiFi
- **Push Notifications:** Web Push API notifies customer on their phone when order status changes
- **Single Codebase:** One codebase serves iOS, Android, Desktop, and Kitchen tablet — zero duplication

**Feature 7 — Growth Analytics Panel [Growth Plan Exclusive]**

Available only on the Growth and Pro Chain plans, the Analytics Panel gives restaurant owners a full business intelligence dashboard — not just orders, but deep insights into what's working, what's failing, and where money is being left on the table. This is the feature that turns TableOS from a tool into a business advisor.

**7a — Account & Revenue Overview**

- **Revenue Trend:** Monthly Recurring snapshot: total revenue this month vs last month with percentage change
- **Order Volume:** Total orders today, this week, this month — with day-by-day bar chart
- **AOV Tracker:** Average Order Value (AOV) — trending up or down, compared to last 30 days
- **Time Slot Revenue:** Revenue by time slot — breakfast, lunch, dinner, late night — see your peak money window
- **Table Revenue:** Table performance — which tables generate the most revenue per session
- **Loyalty Metric:** Customer return rate — how many phone numbers have ordered more than once (if name/phone collected)
- **Account Panel:** Subscription status, billing date, plan tier, and upgrade/downgrade controls — all in one view

**7b — Dish Performance Intelligence**

This is the core insight engine. Every dish in the menu is automatically ranked and categorised based on real order data. The owner gets clear, actionable signals — not just raw numbers.

|**Category**|**Label**|**What It Means & What to Do**|
| :- | :- | :- |
|🌟 Star|**Top Sellers**|Ordered most in last 7/30 days. These are your money dishes — feature them prominently on the menu, never run out of ingredients.|
|📈 Rising|**Gaining Momentum**|Orders increasing week-over-week. Potential new stars — consider promoting these via the AI mood suggestions.|
|💤 Slow|**Low Performers**|Ordered less than 3x in 30 days. Either promote via a discount, bundle with a star dish, or consider removing.|
|🚫 Dead|**Zero Orders (30 days)**|Not ordered at all this month. Strong signal to remove from menu and free up kitchen complexity and ingredient costs.|
|💰 High Value|**Highest Revenue/Order**|May not be ordered most but generates most revenue per order. Highlight in AI suggestions for high-spending mood types.|
|⚡ Quick Win|**Fast + Popular**|Low prep time AND high order count. The perfect dish — promote during peak hours to clear kitchen queue faster.|

**7c — Analytics Dashboard Widgets**

- **Leaderboard:** Top 5 dishes this week — visual leaderboard with order count and revenue per dish
- **Category Split:** Category breakdown — which section (Starters / Mains / Drinks) drives most revenue
- **Hour Heatmap:** Heatmap by hour — which hours of the day are busiest, visualised as a 24-hour heatmap
- **Day Analysis:** Day-of-week performance — see that Thursday is slow and Saturday is your goldmine
- **AI Weekly Digest:** AI-generated weekly insight — Claude reads your data and gives a plain-English summary: 'Your Paneer Tikka is trending +40% but your Veg Soup has had zero orders for 3 weeks. Consider removing it.'
- **Export:** Export to PDF — owner can download a clean weekly/monthly report to review or share
- **Comparison:** Comparison mode — compare this month vs last month across any metric side by side

The AI Weekly Digest uses Claude to analyse the past 7 days of order data and return a 3–5 sentence plain English summary with one actionable recommendation. This runs automatically every Monday morning and is pushed as a notification to the owner's PWA.

**Feature 8 — COD Delivery System [Growth Plan Exclusive]**

Restaurants on the Growth plan can activate delivery directly through TableOS — no Zomato, no Swiggy, no 20–30% commission. Customers order from the same QR menu they already use, simply switching to delivery mode and entering their address. Payment is Cash on Delivery only. The restaurant owner assigns their own rider to each delivery order.

|💡|**Zero Commission.** A restaurant doing ₹1L/month in delivery on Zomato loses ₹25,000–30,000 in commission every single month. TableOS delivery costs them ₹2,499/month flat. They save ₹27,000+ per month from Day 1.|
| :-: | :- |

**8a — How Delivery Works (Customer Side)**

- Customer opens the restaurant's QR menu link (same link, works on any phone)
- A toggle at the top of the menu: 'Dine In' / 'Delivery' — customer taps Delivery
- Customer enters delivery address: full address + landmark + phone number
- Browses menu and adds items to cart exactly as normal — same experience
- Order review shows: items, total, delivery address, and 'Payment: Cash on Delivery'
- Customer confirms order — no payment taken, no card details, nothing online
- Order confirmation screen shows order number and estimated delivery time

**8b — How Delivery Works (Owner + Rider Side)**

- **Kitchen Display:** Delivery order appears on Kitchen Display with a 🛵 badge — visually distinct from dine-in
- **Receipt:** Receipt auto-prints with delivery address, phone number, and COD amount clearly shown
- **Owner Dashboard:** Owner dashboard shows a Delivery Orders tab — all active delivery orders listed
- **Assign Rider:** Owner taps 'Assign Rider' on any delivery order — selects from their saved rider list
- **Rider Registry:** Rider's name and phone number are saved in the system — owner builds their own fleet
- **Assignment:** Once assigned, the order card updates: 'Assigned to [Rider Name]' with their phone
- **Status Tracking:** Owner can mark order: Preparing → Out for Delivery → Delivered
- **Customer Tracking:** Customer sees live status on their phone: 'Your order is out for delivery'

**8c — Delivery Feature Rules & Constraints**

- COD only — absolutely no online payment of any kind in v1.0
- Delivery is activated by the restaurant owner in their dashboard settings (toggle on/off)
- Owner sets their own delivery radius and minimum order value in dashboard
- Owner sets flat delivery charge (e.g. ₹30 flat) — shown to customer before they order
- Riders are added manually by the owner — name + phone. No rider app needed in v1.0
- No GPS tracking in v1.0 — status updates are manual (owner marks as delivered)
- GPS tracking and rider app are planned features for v2.0

**Feature 9 — Reviews, Ratings & Complaint System**

A complete post-order feedback system that covers dish ratings, delivery experience, and formal complaints — with a structured moderation flow for the restaurant owner and escalation to the super admin. This builds trust with customers, gives owners actionable feedback, and gives you (the platform) quality control over every restaurant on the system.

**9a — When Reviews Are Triggered**

Reviews are only unlocked after an order is officially closed — meaning the restaurant owner or kitchen staff has marked the order as Served (dine-in) or Delivered (delivery). This prevents fake reviews on unserved orders and ensures feedback is always real.

- **Trigger:** Order marked Served / Delivered → customer's phone shows a full-screen 'How was your experience?' prompt
- **No Friction:** The review screen appears automatically on the same browser tab the customer already has open — no new link, no app, no friction
- **Grace Period:** Customer can dismiss and review later — a 'Leave a Review' button stays visible on their order confirmation page for 7 days
- **WhatsApp Nudge:** If customer gave their phone number at order time, a WhatsApp message is also sent after 30 minutes: 'Hi! How was your meal at [Restaurant]? Tap here to leave a quick review 👉 [link]'
- **One Per Order:** Each order can only be reviewed once — no duplicate submissions from the same session

**9b — The Review Form — What Customers Can Submit**

The review form is split into three distinct sections. Each section is optional — a customer can rate dishes without filing a complaint, or file a complaint without rating dishes. The form is clean, mobile-first, and completes in under 60 seconds.

||**Section**|**Details**|
| :-: | :-: | :-: |
|⭐|**Dish Ratings**|Every dish in the completed order is listed individually. Customer taps 1–5 stars per dish and can add a short comment (max 150 chars). Example: 'Butter Chicken ⭐⭐⭐⭐⭐ — best I've had!' or 'Naan ⭐⭐ — came cold.' Optional — can skip any dish they don't want to rate.|
|🚚|**Delivery Experience**|Only shown if the order was a delivery order. Customer rates 3 specific things: (1) Delivery Speed — was it on time? (2) Packaging — was food well packed, no spills? (3) Rider Behaviour — was the rider polite and professional? Each rated 1–5 stars. Optional short comment. This data feeds directly into the owner's delivery analytics.|
|📸|**Complaint (with Photo)**|Customer selects a complaint category, describes the issue, and can upload up to 3 photos. This is the formal escalation path. Once submitted, the complaint enters the owner's complaint queue and the 48-hour response timer starts immediately.|

**9c — Complaint Categories**

When a customer selects the complaint section, they first choose a category. This categorisation is critical — it determines who is responsible (restaurant vs rider vs platform) and how the complaint is routed.

||**Category**|**Responsible Party**|**Auto-Routed To**|
| :-: | :-: | :-: | :-: |
|🍽️|**Wrong item delivered**|Restaurant|Owner complaint queue — must respond in 48 hrs|
|🥶|**Food was cold / stale**|Restaurant|Owner complaint queue — must respond in 48 hrs|
|🐛|**Foreign object in food**|Restaurant|Owner queue + auto-flag to Super Admin immediately|
|📦|**Damaged / bad packaging**|Restaurant|Owner complaint queue — must respond in 48 hrs|
|⏱️|**Order took too long**|Restaurant|Owner complaint queue — must respond in 48 hrs|
|🛵|**Rider was late**|Rider / Owner|Owner complaint queue — owner must address with rider|
|😤|**Rider was rude / unprofessional**|Rider / Owner|Owner queue + flagged to Super Admin if repeat offence|
|💰|**Charged wrong amount**|Restaurant|Owner queue + auto-flag to Super Admin immediately|
|🚫|**Order never arrived**|Restaurant|Owner queue + auto-flag to Super Admin immediately|
|📋|**Other / General Feedback**|Restaurant|Owner complaint queue — no timer, informational only|

**9d — Owner Dashboard: Review & Complaint Management**

Restaurant owners see all reviews and complaints in a dedicated tab in their dashboard. Reviews are split into two views: Reviews (dish ratings and delivery ratings) and Complaints (formal issues with the response timer).

**Reviews Tab**

- All dish ratings listed per order — star score, customer name (or 'Anonymous'), comment, date
- Dish-level aggregate: each menu item shows its average rating across all reviews (e.g. Butter Chicken: 4.7⭐ from 43 reviews)
- Delivery ratings shown separately — Speed, Packaging, Rider Behaviour averages per rider and overall
- Approve or hide any review — only approved reviews are shown publicly on the customer menu page
- Reply to any review — owner's reply is shown publicly beneath the review on the menu page
- Filter reviews by dish, date range, star rating — find all 1-star reviews in the last 7 days instantly

**Complaints Tab**

- Each complaint shows: order number, customer name/phone, category, description, photos, date, and a countdown timer
- 48-hour countdown timer starts from complaint submission — shown in red as it approaches deadline
- Owner can: Mark as Resolved, Mark as Investigating, or Reply to Customer with an explanation
- If owner marks Resolved — customer gets a WhatsApp notification: 'Your complaint has been reviewed by [Restaurant]'
- If owner replies — the reply is visible to the customer on their order status page
- If 48 hours passes with no action — complaint auto-escalates to Super Admin and owner receives a warning notification
- Three unresolved escalations in 30 days → owner account flagged in Super Admin panel for review

**9e — Public Review Display on Menu Page**

Future customers browsing the menu see approved reviews — creating social proof that directly increases order conversion. This is the same mechanic that made Zomato powerful, but now the restaurant owns it entirely.

- Each menu item shows its star rating and review count below the item name and price (e.g. ⭐ 4.6 · 38 reviews)
- Tapping the rating opens a scrollable review sheet showing all approved text reviews for that dish
- Restaurant-level overall rating shown in the menu header — calculated from all dish ratings combined
- Only reviews the owner has approved appear publicly — owner has full control over public reputation
- Owner's replies are shown beneath each review — shows future customers the restaurant cares
- 'Verified Order' badge on every public review — customers know the review is from a real order on the platform, not fake

**9f — Super Admin: Platform-Wide Review & Complaint Control**

The super admin has visibility and control over every review and complaint across all restaurants. This is your quality control layer — the thing that keeps the platform trustworthy and gives you leverage to manage bad restaurants.

|**Capability**|**What It Does**|
| :- | :- |
|**Auto-Flagged Complaints**|Complaints in critical categories (wrong charge, never arrived, foreign object in food) auto-appear in a red-flagged queue in the super admin panel the moment they are submitted — before the owner even sees them|
|**Escalated Complaints**|All complaints the owner failed to respond to within 48 hours appear in a separate escalation queue with elapsed time shown. Admin can intervene, contact owner, or suspend the account|
|**Override Review Approval**|Admin can force-approve or force-hide any review on any restaurant — overrides owner's decision. Used when an owner is hiding legitimate negative reviews maliciously|
|**Restaurant Complaint Score**|Each restaurant has a complaint score: total complaints / total orders × 100. Restaurants above 5% complaint rate are flagged. Admin sees this score on the restaurant management table|
|**Pattern Detection**|If the same category of complaint (e.g. 'Food was cold') appears 3+ times for the same restaurant in 7 days, the system highlights this as a pattern — not a one-off incident|
|**Warning System**|Admin can issue a formal warning to any restaurant — visible in their dashboard. Three warnings in 90 days → account suspended automatically|
|**Complaint Resolution Notes**|Admin adds internal notes to any complaint — visible only to admin team, not to restaurant or customer. Used for tracking disputes and decisions|
|**Global Review Analytics**|Platform-wide: average restaurant rating, total reviews submitted this month, total complaints filed, complaint resolution rate, and which restaurants have the best and worst ratings|

**9g — MongoDB Schema: Review & Complaint Collections**

Two new Mongoose collections are added to the database: Review and Complaint. Both reference the Order collection so every piece of feedback is tied to a real, verified transaction.

- **Review Schema:** Review: { orderId, restaurantId, customerId (session), dishRatings: [{ dishId, stars, comment }], deliveryRating: { speed, packaging, riderBehaviour, comment }, status: 'pending|approved|hidden', ownerReply, createdAt }
- **Complaint Schema:** Complaint: { orderId, restaurantId, customerId, category, description, photos: [urls], status: 'open|investigating|resolved|escalated', ownerResponse, adminNotes, escalatedAt, resolvedAt, autoFlagged: bool, createdAt }
- **48hr Cron Job:** A cron job runs every 15 minutes checking all open complaints — any older than 48 hours with no owner response are auto-updated to status: 'escalated' and a notification is fired to the super admin
- **Photo Storage:** Photo uploads for complaints go to Digital Ocean Spaces — URLs stored in MongoDB. Served via DO CDN. No server disk storage needed

**Feature 10 — Super Admin Panel [Internal — TableOS Team Only]**

A private, password-protected admin dashboard accessible only to the TableOS team. Not visible to restaurant owners. Accessible at a secret URL (e.g. /superadmin) with hardcoded admin credentials. Gives full visibility and control over every restaurant, every lead, and the entire platform.

**9a — Restaurant Management**

|**Module**|**What You Can Do**|
| :- | :- |
|**All Restaurants**|Full list of every registered restaurant — name, owner, city, signup date, plan, status (active / inactive / suspended)|
|**Account Activation**|Manually activate any restaurant and assign their plan. This is the billing confirmation step — admin activates after receiving payment from owner|
|**Plan Management**|Upgrade or downgrade any restaurant's plan — instant effect on their dashboard features|
|**Order Volume per Restaurant**|Total orders per restaurant: today / week / month / all-time. Identify your most and least active customers|
|**Suspend / Deactivate**|One-click suspend — restaurant locked out, their customer menu shows 'temporarily unavailable'|
|**Restaurant Profile View**|Owner name, phone, email, city, number of tables, menu item count, delivery enabled or not|

**9b — Demo Signups & Leads CRM**

- Every demo form submission from the landing page appears here instantly
- Lead table: Name, Restaurant Name, City, Phone, Email, Date, Status
- Status pipeline: New → Contacted → Demo Done → Converted → Not Interested
- Admin adds notes to each lead ('Called twice, try Thursday evening')
- Filter by city, date range, status — find all new leads in Bangalore today
- Export all leads to CSV for bulk WhatsApp outreach

**9c — Platform-Wide Analytics**

- Live counters: total active restaurants, total orders processed across all restaurants, total leads
- Growth chart: new restaurant signups per week/month
- Plan distribution: how many Starter vs Growth vs Pro accounts are active
- Top 10 restaurants by order volume — your power users and best referral sources
- Demo conversion rate: what % of landing page leads converted to paid
- Geographic heatmap: which cities have most restaurants and most leads

**Feature 11 — Public Landing Page + Demo Signup**

The public-facing marketing website, built as part of the React PWA. Product name is TBD — a placeholder is used during build. The landing page has one job: convert a visiting restaurant owner into a demo signup lead in under 60 seconds.

**10a — Page Sections**

- **Hero:** Bold headline + subheadline + 'Book a Free Demo' CTA + 30-second autoplay product demo video/GIF
- **Pain:** '3 problems every restaurant owner knows' — order errors, Zomato commissions, no data. Bold and visual.
- **Product Demo:** Animated step-by-step walkthrough: Scan QR → Mood Screen → Order → Kitchen Display → Receipt
- **Delivery Feature:** 'Your own delivery. Zero commission.' — COD delivery flow, side-by-side with Zomato 30% cut
- **Analytics:** Analytics dashboard screenshot with 'Finally know which dishes to keep and which to cut'
- **Pricing:** 3 plan cards (Starter / Growth / Pro) — each with CTA that opens demo form, no payment button
- **Social Proof:** Placeholder section for first 3 pilot restaurant testimonials — filled after launch
- **FAQ:** 8 FAQ answers — 'No app download needed', 'How does COD delivery work?', 'How do I get my QR codes?'
- **Footer:** Product name, contact WhatsApp number, email, social links

**10b — Demo Signup Form**

- Triggered by every CTA button on the page — modal overlay or /demo route
- Fields: Restaurant Name, Owner Name, Phone Number, City, Number of Tables, Email (optional)
- On submit → lead saved to MongoDB → appears instantly in Super Admin leads panel
- Success screen: 'We will call you within 24 hours to set up your free demo'
- No password, no email verification, no friction — just 5 fields and submit
- WhatsApp opt-in checkbox: 'Send me updates on WhatsApp'

## **7. 12-Day Build Roadmap**
With Reviews, Complaints, Super Admin, and Landing Page added, the build is structured across 12 focused days. Each day ships a testable, complete module.

|**Day 1**|<p>**🏗️ MERN Foundation + Auth**</p><p>- Initialise monorepo: /server (Node.js + Express) and /client (React + Vite PWA)</p><p>- MongoDB Atlas — Mongoose schemas: Restaurant, Table, Menu, Order, Rider, Review, Complaint, Lead, Admin</p><p>- JWT auth system — owner registration, login, protected routes, role-based access (owner / kitchen / superadmin)</p><p>- Restaurant onboarding wizard — name, logo upload, city, number of tables, delivery on/off toggle</p><p>- QR code generation per table via qrcode npm — unique encrypted token per table stored in DB</p><p>- QR bulk download as printable PDF</p>|
| :-: | :- |

|**Day 2**|<p>**🍽️ Menu Builder + PWA Shell**</p><p>- Menu CRUD REST API (POST/GET/PUT/DELETE) for categories and items</p><p>- Owner dashboard React UI — add/edit/delete dishes, set photos, prices, prep time, veg badge</p><p>- Sold-out toggle per item — reflects immediately on customer menu</p><p>- PWA setup: manifest.json, Workbox service worker, install prompt, offline fallback</p><p>- Socket.io server + client setup — real-time namespace established</p>|
| :-: | :- |

|**Day 3**|<p>**📱 Customer PWA — QR to Menu**</p><p>- QR scan → URL decode table token → MongoDB lookup → session locked to table</p><p>- Delivery toggle on menu — 'Dine In' / 'Delivery' switch at top of menu</p><p>- If Delivery selected: address entry form (full address + landmark + phone)</p><p>- AI Mood Screen — 6 mood cards, full-screen animated welcome with restaurant branding</p><p>- Full menu display — categories, item photos, veg/non-veg badge, prices, descriptions</p>|
| :-: | :- |

|**Day 4**|<p>**🤖 Claude AI + Cart + Order Placement**</p><p>- Claude API integration — mood + restaurant menu context → 3 personalised dish suggestions</p><p>- Cart system — add items, quantity control (+/-), special instructions per item</p><p>- Order review screen — all items, total, table number or delivery address, COD badge</p><p>- Order POST to API → saved to MongoDB with type: dine-in or delivery → Socket.io emit to kitchen</p>|
| :-: | :- |

|**Day 5**|<p>**🍳 Kitchen Display + Thermal Receipt**</p><p>- Kitchen Display Screen (KDS) — React PWA, Socket.io listener, live order cards</p><p>- Order cards: #ORD number, Table or 🛵 Delivery badge, items, notes, elapsed timer (red after 15min)</p><p>- Status buttons: Received → Preparing → Ready → Served</p><p>- node-thermal-printer — auto-print ESC/POS receipt on every order placed</p><p>- Receipt format: restaurant name, order number, table or delivery address, items, total, estimated time</p>|
| :-: | :- |

|**Day 6**|<p>**📊 Analytics + Time Calculator + Notifications**</p><p>- MongoDB aggregation pipelines — top dishes, revenue by hour/day, category splits</p><p>- Dish intelligence categorisation: Star, Rising, Slow, Dead, High Value, Quick Win</p><p>- Analytics dashboard React UI — charts, leaderboard, heatmap, account overview</p><p>- Claude API weekly digest — aggregated data → plain-English Monday morning insight</p><p>- Estimated time algorithm — base prep time + kitchen queue load calculation</p><p>- Web Push notifications — customer alerted when order is Ready or Out for Delivery</p>|
| :-: | :- |

|**Day 7**|<p>**🛵 Delivery System + Rider Management**</p><p>- Delivery orders tab in owner dashboard — separate view showing all active deliveries</p><p>- Rider registry CRUD — owner adds rider name + phone to their fleet</p><p>- Assign Rider flow — tap any delivery order → pick rider from list → order card updates</p><p>- Delivery status flow: Preparing → Out for Delivery → Delivered</p><p>- Customer sees live delivery status on their phone</p><p>- Delivery settings: toggle on/off, set radius, minimum order value, flat delivery charge</p>|
| :-: | :- |

|**Day 8**|<p>**⭐ Reviews, Ratings & Complaints**</p><p>- Review schema + Complaint schema in MongoDB — both reference Order collection</p><p>- Review trigger: when order marked Served/Delivered → customer sees full-screen review prompt</p><p>- Dish rating UI — each ordered dish listed with 1–5 star tap + 150-char comment field</p><p>- Delivery rating UI (delivery orders only) — Speed, Packaging, Rider Behaviour ratings</p><p>- Complaint form — category selector (10 categories), description text, up to 3 photo uploads (Digital Ocean Spaces)</p><p>- WhatsApp nudge — 30 minutes after order closed, send review link if phone number was given</p><p>- Auto-flag logic: critical complaint categories instantly flagged to super admin</p><p>- 48-hour cron job — checks all open complaints every 15 min, auto-escalates unresponded ones</p>|
| :-: | :- |

|**Day 9**|<p>**📊 Analytics + Review Management (Owner)**</p><p>- MongoDB aggregation pipelines — top dishes, revenue by hour/day, category splits, dish intelligence</p><p>- Analytics dashboard React UI — charts, leaderboard, heatmap, account overview</p><p>- Claude API weekly digest — reads aggregated order + review data, returns plain-English insight</p><p>- Owner Reviews tab — all dish ratings with per-dish average, filter, approve/hide, reply</p><p>- Owner Complaints tab — complaint cards with 48hr countdown timers, Resolve / Investigate / Reply actions</p><p>- Estimated time algorithm + Web Push notifications for order status</p><p>- Public menu: approved reviews + star ratings shown under each dish</p>|
| :-: | :- |

|**Day 10**|<p>**🔐 Super Admin Panel**</p><p>- Secret /superadmin route with hardcoded credentials + JWT session</p><p>- Restaurant management — all restaurants, activate/deactivate/suspend, assign plan</p><p>- Leads CRM — all demo signups, status pipeline, notes, CSV export</p><p>- Auto-flagged complaints queue — critical complaints highlighted in red the moment submitted</p><p>- Escalation queue — all 48hr-breached complaints with elapsed time and owner contact button</p><p>- Warning system — issue formal warnings, 3 warnings = auto-suspend logic</p><p>- Restaurant complaint score, pattern detection, override review approval</p><p>- Platform analytics — total orders, restaurants, plan distribution, review stats, conversion rate</p>|
| :-: | :- |

|**Day 11**|<p>**🌐 Landing Page + Demo Form**</p><p>- Landing page React route — Hero, Pain, Demo Showcase, Delivery, Analytics, Pricing, FAQ, Footer</p><p>- Product name placeholder — easy one-line swap when name is finalised</p><p>- Animated feature walkthrough — step-by-step product demo section with review/rating showcase</p><p>- Pricing cards — Starter / Growth / Pro with feature comparison, no payment button anywhere</p><p>- Demo signup modal — 5 fields, submit saves lead to MongoDB + appears in Super Admin instantly</p><p>- WhatsApp CTA button in header and footer</p>|
| :-: | :- |

|**Day 12**|<p>**🚀 Full QA + Deploy**</p><p>- End-to-end test: scan QR → mood → order → kitchen → receipt → served → review prompt → owner approves → shows publicly</p><p>- Complaint test: submit complaint with photo → owner sees 48hr timer → escalation fires on timeout</p><p>- Delivery test: place delivery order → assign rider → status flow → customer notification</p><p>- Super admin test: auto-flag complaint appears → issue warning → restaurant flagged</p><p>- Landing page: fill demo form → lead appears in admin leads panel</p><p>- PWA install test: iOS Safari, Android Chrome, Desktop Chrome</p><p>- Deploy: Express API to Railway, React PWA to Vercel, MongoDB on Atlas — go live</p>|
| :-: | :- |


## **8. Go-To-Market Strategy**
**Phase 1 — Week 1–2: First 10 Restaurants (Free Trial)**

- Walk into local restaurants with a live phone demo — show the full flow in 3 minutes
- Offer 30-day free trial — no credit card required, no commitment
- Target: cafes, small restaurants, cloud kitchens, food courts in your city
- Get 5 restaurants live. Record the demo: customer scans QR, AI asks mood, kitchen gets order

**Phase 2 — Week 3–4: The Viral Reel**

- Record a 60-second reel showing the before/after: waiter writing on paper vs phone ordering
- Show the AI mood screen — this alone will make the reel go viral among restaurant owners
- Show the kitchen display lighting up with a new order — real, live footage
- Caption: 'We replaced 5 tools + waiter order errors for ₹2,499/month. Here's how.'

**Phase 3 — Month 2–3: Scale to 100+ Restaurants**

- Referral program: 1 month free for every restaurant you refer that signs up
- Restaurant owner WhatsApp groups — post the demo video directly
- Target global: UAE restaurant owners, UK Indian restaurant owners, Southeast Asia
- At 100 restaurants on Growth plan: ₹2.5 lakh/month recurring

## **9. Competitor Analysis — Why TableOS Wins**

|**Feature**|**Zomato**|**DotPe**|**MenuTiger**|**TableOS**|
| :-: | :-: | :-: | :-: | :-: |
|**QR Menu**|✓|✓|✓|**✓**|
|**Table-Linked QR**|✗|Partial|✗|**✓ Full**|
|**In-App Ordering**|✓|✓|✓|**✓**|
|**Kitchen Display**|✗|✓|✗|**✓**|
|**Auto-Print Receipt**|✗|✗|✗|**✓**|
|**AI Mood Suggestion**|✗|✗|✗|**✓ Unique**|
|**Dish Ratings + Reviews**|✗|✗|Partial|**✓ Verified**|
|**Complaint System (48hr)**|✗|✗|✗|**✓ Unique**|
|**Dish Analytics + AI Digest**|Basic|✗|✗|**✓ Deep AI**|
|**COD Delivery (Own Fleet)**|✗|✗|✗|**✓ Unique**|
|**Estimated Time**|✗|✗|✗|**✓**|
|**PWA (No App Download)**|✗|✗|Partial|**✓ Full**|
|**No Commission Per Order**|✗ 20–30%|✗|✓|**✓ Zero**|
|**Price**|Commission|Commission|$29+|**₹999–2,499/mo**|

## **10. Success Metrics — How We Know It's Working**

|**Metric**|**Month 1 Target**|**Month 3 Target**|**Month 6 Target**|
| :- | :- | :- | :- |
|**Restaurants Onboarded**|10|100|500|
|**Paying Subscribers**|5|50|300|
|**Monthly Recurring Revenue**|₹12,500|₹1.25L|₹7.5L|
|**Orders Processed**|500|10,000|75,000|
|**Churn Rate**|< 10%|< 7%|< 5%|

## **11. Immediate Next Steps**
You now have everything needed to build. Here is the exact sequence to follow starting today:

1. Register domain — finalise and purchase your product domain name
1. Set up MongoDB Atlas (free tier), Railway account, and Vercel account — all free to start
1. Initialise the MERN monorepo — /server and /client folders, connect to MongoDB
1. Get Claude API key from console.anthropic.com — needed for AI mood feature and weekly digest
1. Identify 3–5 local restaurants for free pilot — walk in with a live demo by Day 10
1. Finalise product name — update landing page placeholder before going live
1. After first 5 restaurants are live — record a 60-second demo reel and post it. This is your marketing.



**TableOS — Built to feed the world, smarter. 🍽️**

*One QR. One app. Zero errors. Infinite scale.*
Confidential — TableOS PRD v1.0
