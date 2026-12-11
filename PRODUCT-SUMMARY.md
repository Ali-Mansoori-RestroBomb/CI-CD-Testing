# RestroBomb — End-to-End Product Summary

This document is a detailed, file-by-folder summary of the RestroBomb (formerly TableOS) monorepo: server, client dashboard, customer PWA, fleet PWA, E2E tests, and marketing website.

---

## 1. Repository Overview

| Directory    | Purpose                                      | Port (dev) | Stack                          |
|-------------|-----------------------------------------------|------------|--------------------------------|
| `server/`   | API, WebSockets, cron jobs                    | 5000       | Node.js, Express, Socket.IO, MongoDB |
| `client/`   | Owner/staff/superadmin dashboard              | 5173       | React, Vite, Tailwind, Zustand |
| `customer-pwa/` | Customer scan-to-order PWA (no install)   | 5174       | React, Vite, Tailwind          |
| `fleet-pwa/`   | Rider delivery app                        | 5175       | React, Vite, Tailwind          |
| `e2e/`      | Full-flow Playwright tests                   | —          | Playwright                      |
| `website/`  | Marketing/landing (Next.js)                   | —          | Next.js                         |

Root docs: `CLAUDE.md` (developer guide), `RestroBomb_PRD_v6.1.md` (product spec), `DEPLOYMENT-STEPS.md`, `SECURITY.md`.

---

## 2. Server (`server/`)

### 2.1 Entry & Config

- **`server.js`**  
  - Loads `.env`, creates HTTP server, attaches Socket.IO with CORS (CLIENT_URL, PWA_URL, localhost:517x, optional PWA_DOMAIN subdomains).  
  - Sets up Redis adapter for Socket.IO when running in cluster worker.  
  - Calls `attachOrderSocket(io)`, `connectDB()`, starts crons (only in main process or worker 1), then `server.listen(PORT)`.

- **`cluster.js`**  
  - Cluster mode entry: spawns workers, each running the same server (used with `npm run dev:cluster`).

- **`package.json`**  
  - `"type": "module"`, scripts: `start`, `start:cluster`, `dev` (node --watch), `dev:cluster`, `seed`.  
  - Dependencies: express, mongoose, socket.io, redis, @socket.io/redis-adapter, jsonwebtoken, bcryptjs, cors, helmet, express-rate-limit, dotenv, node-cron, nodemailer, pdfkit, qrcode, razorpay, cashfree-pg, web-push, @anthropic-ai/sdk, @aws-sdk/client-s3.

### 2.2 Express App (`src/app.js`)

- **Middleware:**  
  - `trust proxy: 1`, Helmet (CSP, HSTS, frameguard, etc.), CORS via `isAllowedOrigin` (same rules as server.js + PWA_DOMAIN).  
  - Raw body for webhook: `POST /api/v1/webhooks/:gateway/:restaurantId` before `express.json()`.  
  - JSON body: 1MB default, 10MB for `/upload-photo`.  
  - `sanitizeBody`, static `/uploads`, global rate limit, then route mounting.

- **Routes:**  
  - `GET /api/v1/health` — health check (DB status).  
  - `POST /api/v1/orders` — create order (public, no auth).  
  - `/api/v1/auth` — auth routes.  
  - `/api/v1/restaurants` — restaurant, table, waitlist, staff, menu, order, review, complaint, rider, analytics, banner, offer, mergedTable, roomService routes (all under same prefix).  
  - `/api/v1/rider` — rider app routes (login, deliveries).  
  - `/api/v1/superadmin` — superadmin routes.  
  - `/api/v1/public` — public limiter + payment routes + public routes (menu, session, group, orders status, review, complaint, lead, upload, waitlist, etc.).  

- **Error handling:** 404 → `{ error: 'Not found' }`; global error handler returns status and message (generic in production).

### 2.3 Config

- **`src/config/db.js`** — MongoDB connection (MONGODB_URI).  
- **`src/config/plans.js`** — Plan tiers (starter, growth, pro, enterprise), feature flags (mood, analytics, digest, delivery, waitlist, groupOrder, push, invoice, csvImport, onlinePayments, roomService), prices (INR), helpers: `getPlanFeatures`, `hasPlanFeature`, `isSubscriptionActive`, `getTableLimit`, `getAllowedStaffRoles`.  
- **`src/config/spaces.js`** — Digital Ocean Spaces (S3) config for uploads.

### 2.4 Middleware

- **`src/middleware/auth.middleware.js`**  
  - `authenticate`: Bearer JWT → `req.user = { id, email, role, restaurantId }`.  
  - `authorize(...roles)`, `requireRestaurantRole(...roles)`.  
  - Composed: `requireOwner`, `requireSuperadmin`, `requireOwnerOrManager`, `requireOrdersTableMap`, `requireKitchen`, `requireCaptain`, `requireBilling`, `requireTableMapOrBilling`, `requireRestaurant`, `requireRiderAuth`.  
  - `assertRestaurantAccess(req, allowedRoles)`, `authenticateRider`, `requireRider`.

- **`src/middleware/planFeatures.js`**  
  - `requireActivePlan`: block if subscription period ended.  
  - `requirePlanFeature(feature)`: ensure restaurant has feature, set `req.planFeatures`.

- **`src/middleware/sanitize.js`** — `sanitizeBody` (input sanitization).  
- **`src/middleware/validateObjectId.js`** — validate MongoDB ObjectIds in params.

### 2.5 Models (`src/models/`)

| Model | Purpose |
|-------|---------|
| **Admin.js** | Superadmin user (login for superadmin). |
| **Restaurant.js** | Restaurant profile, owner (name, email, phone, passwordHash, OTP fields), logo, address, GST, plan (tier, billingInterval, isActive, trialEndsAt, currentPeriodEndsAt, featureOverrides, tableLimitOverride), segment, settings (delivery, currency, timezone, printer, GST%, serviceSlots, roomService, upsell), complaintScore, digest/moodPresets. |
| **Table.js** | restaurantId, tableNumber, label, qrToken, qrUrl, qrImageUrl, isActive, isAc, capacity, orderingEnabled, tableType (dine_in | room), floorOrWing. |
| **TableSession.js** | restaurantId, tableId, startedAt, endedAt, closedBy, billRequestedAt, ownerTokenHash, payment (status, gateway ids, method, paidAt, amount). |
| **Order.js** | restaurantId, orderNumber, orderType (dine_in | delivery), tableId, tableNumber, sessionId, customerId, customerName, customerPhone, delivery (address, landmark, phone, riderId), items (menuItemId, name, price, quantity, instructions), subtotal, deliveryCharge, total, status (pending_approval → received → preparing → ready → served / out_for_delivery → delivered, etc.), tableType (dine_in | room), captainNote, payment (method, status, gateway fields), estimatedTime, moodSelected, appliedOffer, reviewPromptSentAt. |
| **MenuItem.js** | restaurantId, category, name, description, price, priceVariants (key, label, price), imageUrl, isVeg, isJain, isVegan, spiceLevel, prepTime, isAvailable, unavailableReason, isTodaysSpecial, isChefSpecial, availableInSlots, sortOrder, avgRating, reviewCount, ingredients, allergens, tasteProfile. |
| **Menu.js** | Restaurant menu container (categories, etc.). |
| **Customer.js** | Customer identity per restaurant (phone, name, etc.). |
| **Staff.js** | Staff members (restaurantId, role, email, etc.). |
| **Rider.js** | Delivery riders (restaurantId, phone, password hash, etc.). |
| **Review.js** | Customer reviews (order, ratings, dish-level, etc.). |
| **Complaint.js** | Complaints (status: open, escalated, etc.). |
| **WaitlistEntry.js** | Waitlist entries (restaurant, guestName, partySize, viewToken, etc.). |
| **Offer.js** | Discount/offer codes. |
| **MergedTable.js** | Logical grouping of tables (e.g. for large parties). |
| **Lead.js** | Marketing/website leads. |
| **PushSubscription.js** | Web Push subscription per order (customer notifications). |
| **MarketingPushSubscription.js** | Push subscription for marketing (per restaurant). |

*Note: Group cart is not a MongoDB model; it is stored in Redis (or in-memory) via `groupCart.service.js` (keyed by groupId).*

### 2.6 Routes (all under `/api/v1/`)

- **auth.routes.js** — Login (owner/staff), forgot-password, superadmin login; JWT in response.  
- **restaurant.routes.js** — CRUD restaurant, GET /me, plan activation (superadmin).  
- **table.routes.js** — Tables CRUD, QR generation, close session, bill request, session recovery.  
- **waitlist.routes.js** — Waitlist list, add, update, view (plan-gated).  
- **staff.routes.js** — Staff list, create, update, delete.  
- **menu.routes.js** — Menu items, categories, CSV import (plan-gated), service slots, upsell config.  
- **order.routes.js** — List orders, update status (received → preparing → ready → served), KDS filters, rider assign.  
- **review.routes.js** — List reviews, dish summary.  
- **complaint.routes.js** — List complaints, update status (owner + superadmin escalation).  
- **rider.routes.js** — Riders CRUD (dashboard).  
- **riderApp.routes.js** — Rider login, list deliveries, update delivery status.  
- **analytics.routes.js** — Analytics (plan-gated).  
- **banner.routes.js** — Banners for PWA.  
- **offer.routes.js** — Offers CRUD.  
- **mergedTable.routes.js** — Merged tables.  
- **roomService.routes.js** — Room service orders, captain approve/reject.  
- **superadmin.routes.js** — Restaurants, create restaurant, complaints queue, leads.  
- **public.routes.js** — See section 2.7 below.  
- **payment.routes.js** — Public: payment-config, create-order, verify (Razorpay/Cashfree/PhonePe/Paytm).

### 2.7 Public API (unauthenticated — used by Customer PWA)

- **Tables:** GET resolve (by token), POST start-session.  
- **Menu:** GET restaurants/:restaurantId/menu.  
- **Waitlist:** GET waitlist-view, POST join, GET entry/:entryId.  
- **Customer:** POST identify, GET suggestions.  
- **Mood/Chat:** POST mood-suggestions, POST menu-chat (AI).  
- **Session:** GET session-status, POST session-recover, POST bill-request.  
- **Group:** POST group/start, GET group/:groupId/cart, POST join/leave, POST group/:groupId/cart.  
- **Orders:** GET orders/status (by orderNumber + restaurantId).  
- **Push:** POST orders/:orderId/push-subscription, POST marketing-push-subscription.  
- **Review / Complaint / Lead:** POST reviews, complaints, leads.  
- **Upload:** POST upload-photo.  
- **Payment:** Under payment.routes (payment-config, create-order, verify).

### 2.8 Controllers (summary)

- **auth.controller.js** — Owner/staff login, superadmin login, forgot password (OTP email).  
- **restaurant.controller.js** — Get/update restaurant, get me, activate plan (superadmin).  
- **table.controller.js** — Tables CRUD, generate QR, start session, close session, bill request, recover session; emits `session:closed` on close.  
- **waitlist.controller.js** — Join waitlist, get view, get entry.  
- **staff.controller.js** — Staff CRUD.  
- **menu.controller.js** — Menu items, categories, CSV import, service slots, upsell.  
- **order.controller.js** — createOrder (POST /orders), updateStatus; emits `order:new` to restaurant room, `order:updated` to restaurant + customer order room.  
- **review.controller.js** — List reviews, dish summary.  
- **complaint.controller.js** — List, update, escalate.  
- **rider.controller.js** — Riders CRUD.  
- **riderAuth.controller.js** — Rider login (JWT with role rider).  
- **riderDelivery.controller.js** — List deliveries, update status; emits `order:updated`.  
- **analytics.controller.js** — Analytics (plan-gated).  
- **banner.controller.js** — Banners.  
- **offer.controller.js** — Offers.  
- **mergedTable.controller.js** — Merged tables.  
- **roomService.controller.js** — Room orders, approve/reject; emits `order:new`, `order:updated`.  
- **superadmin.controller.js** — Restaurants, create restaurant, complaints, leads.  
- **public.controller.js** — All public endpoints above; group cart updates emit `group:cart_updated` on customer namespace.  
- **payment.controller.js** — getPaymentConfig, createPaymentOrder, verify, gateway webhook; on success creates/updates order and emits `order:new`.  
- **upload.controller.js** — uploadPhoto (base64 to Spaces or local).

### 2.9 Sockets (`src/sockets/order.socket.js`)

- **Default namespace:** Authenticated connections (Bearer token); join `restaurant:${restaurantId}`. Used for KDS/dashboard to receive `order:new` and `order:updated`.  
- **`/customer` namespace:** No auth. Clients emit `join_order`, `join_table`, `join_group`; server joins rooms `order:${orderId}`, `table:${restaurantId}:${tableId}`, `group:${groupId}`. Emits: `order:updated`, `session:closed`, `payment:completed`, `group:cart_updated` (from controllers).

### 2.10 Services

- **auth.service.js** — JWT sign/verify.  
- **qr.service.js** — QR code generation (table URL).  
- **email.service.js** — Nodemailer (credentials, invoice, OTP).  
- **printer.service.js** — ESC/POS thermal receipt.  
- **invoice.service.js** — PDFKit GST invoice (plan-gated).  
- **push.service.js** — Web Push (VAPID), send to order or marketing subscribers.  
- **groupCart.service.js** — Group cart in Redis or in-memory (TTL 30 min); start, get, join, leave, update cart.  
- **eta.service.js** — Order ETA calculation.  
- **payment.service.js** — Razorpay/Cashfree/PhonePe/Paytm create order, verify, webhook handling.  
- **cron.service.js** — Complaint escalation (open > 48h → escalated, every 15 min); WhatsApp review nudge (Twilio, 15 min); weekly digest (Mon 8AM IST, Claude); mood presets refresh; payment timeout.  
- **digest.service.js** — Claude weekly digest (observation, analysis, action).  
- **moodPresets.service.js** — AI-generated mood presets for PWA.  
- **claudeClient.js** — Anthropic SDK for mood/chat/digest.  
- **claudeBudget.js** — Optional in-memory daily cap for Claude API.  
- **aiCache.service.js** — Caching for AI responses.  
- **heuristicRecommend.service.js** — Non-AI fallback recommendations.

### 2.11 Utils & Scripts

- **utils/slug.js** — Slug generation.  
- **utils/serviceSlots.js** — Service slot time windows, item availability.  
- **utils/menuForAI.js** — Menu formatting for AI.  
- **scripts/seedAdmin.js** — Create superadmin (SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD).  
- **load-test/run.js** — Load testing (optional).

---

## 3. Client Dashboard (`client/`)

### 3.1 Entry & Routing

- **`index.html`** — Root HTML.  
- **`src/main.jsx`** — React root, strict mode.  
- **`src/App.jsx`** — BrowserRouter; routes: `/landing`, `/login`, `/forgot-password`, `/superadmin/login`, `/` (OwnerLayout), `/superadmin` (SuperadminLayout), default redirect to `/login`.  
- **OwnerLayout** — Wraps owner routes; fetches `/restaurants/me`, shows nav (Dashboard, Analytics, Menu, Offers, Orders, Take order, Tables, Table map, Riders, Reviews, Complaints, Marketing, Payments, Setup, Kitchen, Room service, Rooms, Room orders, Team). Links filtered by role and plan features. PlanExpiryBanner, BillRequestAlert.  
- **SuperadminLayout** — Superadmin nav: Dashboard, Restaurants, Complaints, Leads.

### 3.2 Auth & API

- **`src/store/authStore.js`** — Zustand + persist (key `tableos-auth`). State: token, user (id, email, role, restaurantId). Actions: setAuth, setUserFromToken, logout. Helpers: isOwner, isSuperadmin.  
- **`src/api/axiosInstance.js`** — Axios instance with baseURL from VITE_API_BASE_URL; request interceptor adds Bearer token from authStore; 401 response → logout and redirect to /login or /superadmin/login.  
- **`src/config/plans.js`** — Client-side copy of plan features (for UI gating).

### 3.3 Context & Layouts

- **`src/context/RestaurantContext.jsx`** — Provides restaurant and refetch (used in OwnerLayout).  
- **`src/layouts/OwnerLayout.jsx`** — Sidebar + outlet; role-based redirect (kitchen → /kitchen, captain → /captain, cashier → tables/table-map).  
- **`src/layouts/SuperadminLayout.jsx`** — Superadmin shell.

### 3.4 Pages

**Owner:**  
- **Dashboard.jsx** — Overview, stats.  
- **OwnerLogin.jsx** — Login form (owner/staff).  
- **OwnerRegister.jsx** — Redirects to login.  
- **ForgotPasswordPage.jsx** — Forgot password flow.  
- **OnboardingWizard.jsx** — Restaurant name, tables count, initial setup.  
- **MenuManager.jsx** — Menu items, categories.  
- **UpsellConfig.jsx** — Waiter upsell priority.  
- **ServiceSlotsPage.jsx** — Service time slots.  
- **OffersPage.jsx** — Offer codes.  
- **OrdersPage.jsx** — Orders list.  
- **TakeOrderPage.jsx** — Take order (waiter).  
- **TablesPage.jsx** — Tables list.  
- **TableMapPage.jsx** — Table map (live status).  
- **RidersPage.jsx** — Riders (delivery).  
- **ReviewsPage.jsx** — Reviews.  
- **ComplaintsPage.jsx** — Complaints.  
- **AnalyticsPage.jsx** — Analytics (plan-gated).  
- **MarketingPage.jsx** — Marketing / push (plan-gated).  
- **PaymentSettingsPage.jsx** — Payment gateway config.  
- **StaffPage.jsx** — Team.  
- **RoomsPage.jsx** — Rooms (room service).  
- **RoomOrdersPage.jsx** — Room orders.  

**Kitchen / Captain:**  
- **KitchenDisplay.jsx** — KDS (socket join restaurant room, listen order:new, order:updated).  
- **CaptainQueue.jsx** — Room service approval queue.  

**Superadmin:**  
- **SuperadminLogin.jsx** — Superadmin login.  
- **SuperadminDashboard.jsx** — Platform overview.  
- **RestaurantsPage.jsx** — List restaurants, activate plan.  
- **CreateRestaurantPage.jsx** — Create restaurant + owner.  
- **ComplaintsQueue.jsx** — Escalated complaints.  
- **LeadsPage.jsx** — Website leads.  

**Other:**  
- **LandingPage.jsx** — Marketing/landing.  
- **SwitchGuidePage.jsx** — Help (e.g. switch to RestroBomb).

### 3.5 Components

- **ProtectedOwner.jsx** — Redirect to login if not authenticated (owner flow).  
- **ProtectedSuperadmin.jsx** — Redirect if not superadmin.  
- **PlanExpiryBanner.jsx** — Shows when plan expired.  
- **BillRequestAlert.jsx** — Bill request notification.  
- **ui/** — Button, Input, Card, Alert, Badge, EmptyState, PageHeader, PageLayout, AppLayout, StatCard, Skeleton.  
- **icons/index.jsx** — Shared icons.

### 3.6 Hooks

- **useSocket.js** — Socket.IO connection for dashboard (auth token), join restaurant room.

---

## 4. Customer PWA (`customer-pwa/`)

### 4.1 Entry & Routing

- **`src/main.jsx`** — React root.  
- **`src/App.jsx`** — BrowserRouter; routes: `/w/:restaurantId` (WaitlistViewPage), `/r/:restaurantId/t/:tableToken/*` (SessionRoutesDineIn), `/r/:restaurantId/delivery/*` (SessionRoutesDelivery), default LandingPage. Session routes lazy-loaded from SessionRoutes.jsx.  
- **`src/SessionRoutes.jsx`** — SessionRoutesDineIn and SessionRoutesDelivery; both wrap CustomerSessionLayout; nested routes: index → menu, menu, orders, cart, more.

### 4.2 Layout & Context

- **`src/layouts/CustomerSessionLayout.jsx`** — Session shell; BottomNav (Menu, Orders, Cart, More); provides session context (restaurantId, tableToken or delivery, session state).  
- **`src/context/CustomerSessionContext.jsx`** — Restaurant, table/session, customer info, cart state for PWA session.

### 4.3 Storage & API

- **`src/orderStorage.js`** — LocalStorage keys: tableos_order_*, tableos_session_*, tableos_table_session_id_*, tableos_owner_token_*, tableos_who_dining_done_*, tableos_customer_*. Functions: save/load order, session, tableSessionId, ownerToken, whoDiningDone, customer; clear on session close.  
- **`src/api.js`** — Axios instance (VITE_API_BASE_URL); all methods call `/api/v1/public/*` or `POST /orders`: resolveTable, startTableSession, recoverSession, getPublicMenu, waitlist, identifyCustomer, getCustomerSuggestions, getMoodSuggestions, menuChat, requestBill, getSessionStatus, startGroup, getGroupCart, joinGroup, leaveGroup, updateGroupCart, placeOrder, getOrderStatus, submitReview, submitComplaint, uploadPhoto, push subscriptions, payment (getPaymentConfig, createPaymentOrder, verify).

### 4.4 Real-time

- **`src/orderSocket.js`** — Socket.IO client for `/customer` namespace: subscribeOrderStatus(orderId), subscribeTableSession(restaurantId, tableId, onSessionClosed, onPaymentCompleted), subscribeGroupCart(groupId, onCartUpdated).

### 4.5 Pages

- **LandingPage.jsx** — Default when no table/delivery route.  
- **WaitlistViewPage.jsx** — Waitlist view and join.  
- **customer/MenuTab.jsx** — Menu browse (categories, mood, suggestions, chat).  
- **customer/OrdersPage.jsx** — Order status list (with socket updates).  
- **customer/CartPage.jsx** — Cart, checkout, payment.  
- **customer/MorePage.jsx** — More options (bill request, review, etc.).  

- **MenuPage.jsx** — Menu entry.  
- **BillView.jsx** — Bill display.

### 4.6 Menu Components (`src/components/menu/`)

- MenuHeader, MenuHeaderCompact, MenuCategoryTabs, MenuItemCard, ItemDetailSheet.  
- VegFilter, RecommendedStrip, SuggestionsView, CinematicSuggestionsView.  
- MoodView, CinematicMoodView (mood-based suggestions).  
- MenuChatDrawer, ChatMessageContent (AI menu chat).  
- WhoDiningView, CinematicWhoDiningView, WhoDiningModal.  
- CartFooter, OrderConfirmation, PaymentMethodSelector.  
- GroupOrderJoin, GroupOrderBanner, GroupCodeInstructionCollapsible.  
- WaiterWidget, BannerCarousel.  
- ReviewModal.  
- DeliverySection.  
- GoodbyeView (post-session).  
- BombIcon, useDraggable.  
- **index.js** — Re-exports.

### 4.7 Other Components & Utils

- **InstallPrompt.jsx** — PWA install prompt.  
- **BottomNav.jsx** — Bottom navigation.  
- **NotificationMarketingBanner.jsx** — Marketing push CTA.  
- **RouteErrorBoundary.jsx** — Error boundary for session routes.  
- **utils/device.js** — Device detection.  
- **utils/push.js** — Web Push subscription (customer).  
- **utils/readyNotify.js** — Order ready notification.  
- **constants/menu.js** — Menu constants.  
- **debug.js** — Debug logger (localStorage __rb_debug).  
- **hooks/useWaiterNudge.js**, **useTypewriter.js**, **usePaymentGateway.js**.

### 4.8 PWA & Build

- **vite.config.js** — Vite + vite-plugin-pwa (service worker, manifest).  
- **public/sw.js** — Service worker (if custom).  
- **index.css** — Global styles (Tailwind).

---

## 5. Fleet PWA (`fleet-pwa/`)

- **`src/main.jsx`** — React root.  
- **`src/App.jsx`** — Routes: `/login` (LoginPage), `/` (DeliveriesPage, protected), `/orders/:orderId` (OrderDetailPage, protected). Auth: localStorage `fleet_token`.  
- **`src/api.js`** — Axios for `/api/v1/rider` (login, list deliveries, update status).  
- **`src/pages/LoginPage.jsx`** — Phone + password → JWT, store token, redirect to /.  
- **`src/pages/DeliveriesPage.jsx`** — List delivery orders.  
- **`src/pages/OrderDetailPage.jsx`** — Order detail, update status (e.g. out_for_delivery, delivered).  
- **index.css** — Tailwind.  
- **vite.config.js**, **tailwind.config.js**, **postcss.config.js** — Build config.

---

## 6. E2E Tests (`e2e/`)

- **playwright.config.js** — Playwright config; base URLs from env; workers: 1 (sequential, shared DB).  
- **helpers/env.js** — E2E_BASE_URL_DASHBOARD, E2E_BASE_URL_PWA, E2E_API_BASE_URL.  
- **helpers/auth.js** — getSuperadminToken, getOwnerToken (API login).  
- **helpers/api.js** — createRestaurant, getTables, etc.  
- **auth.spec.js** — Auth flows.  
- **full-flow.spec.js** — Full E2E: Superadmin → create restaurant, activate plan → Owner login, onboarding, menu, tables → Customer PWA (scan table, who-dining, add item, place order) → Kitchen sees order, status updates → Session close; verifies end-to-end.  
- **.env.e2e.example** — Example env for E2E.  
- **README.md** — How to run E2E.

---

## 7. Marketing Website (`website/`)

- **Next.js** app: `app/layout.js`, `app/page.js`, `app/globals.css`.  
- **Components:** Hero, Navbar, Footer, Stats, Pricing, Solution, Problem, HowItWorks, FeatureShowcase, LeadForm, WaitlistSection, WaitlistDemo, ParallaxSection, ScrollReveal, PhoneMockup, Button.  
- **public/** — Screenshots (dashboard, menu, orders, chat, waiter), SVGs.  
- **jsconfig.json**, **next.config.mjs**, **postcss.config.mjs**, **eslint.config.mjs**.  
- Used for marketing landing and lead capture (leads likely sent to API or form backend).

---

## 8. End-to-End Data & Event Flow (Summary)

1. **Restaurant setup:** Superadmin creates restaurant → Owner logs in → Onboarding (name, tables) → Menu, tables, staff.  
2. **Table session:** Customer scans QR → PWA resolves table token → start-session → session stored (TableSession), order storage keyed by restaurantId + tableToken.  
3. **Order:** Customer adds items (cart in localStorage + optional group cart in Redis) → placeOrder POST /orders → Order created → Socket `order:new` to restaurant (KDS/dashboard), `order:updated` to customer order room.  
4. **Kitchen:** Dashboard/Kitchen joins socket with JWT → receives `order:new` / `order:updated` → updates status → order.controller updateStatus → emits `order:updated` to restaurant and customer.  
5. **Payment:** Customer may pay online (Razorpay/Cashfree/etc.) → webhook or verify → order created/updated, `order:new` if new order.  
6. **Session close:** Staff closes table session → table.controller → Socket `session:closed` to table room → PWA clears local session and shows goodbye.  
7. **Delivery:** Customer places delivery order → Rider app login → list deliveries → update status → `order:updated` to customer.  
8. **Group order:** startGroup → joinGroup/leaveGroup, updateGroupCart → groupCart.service (Redis) → `group:cart_updated` to group room.  
9. **Plan gating:** All Growth+ features (mood, analytics, digest, delivery, waitlist, group, push, invoice, room service, etc.) checked in server via hasPlanFeature(restaurant, feature) and optionally in client for nav/UI.

---

## 9. File Count Summary (Source Only)

| Area | Approx. files |
|------|----------------|
| server/src | ~87 (models, routes, controllers, services, middleware, config, sockets, utils, scripts) |
| client/src | ~58 (pages, components, layouts, store, api, context, config, hooks) |
| customer-pwa/src | ~59 (pages, components/menu, layouts, api, utils, hooks, context) |
| fleet-pwa/src | 7 |
| e2e | ~6 spec/helper files |
| website | ~35 (app, components, public) |

This document reflects the codebase as of the audit; for exact routes and env vars, refer to `CLAUDE.md` and `server/.env.example`.
