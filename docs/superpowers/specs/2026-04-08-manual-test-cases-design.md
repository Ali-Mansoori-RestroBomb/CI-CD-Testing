# Manual Test Cases — Design Spec

## Goal

Create a comprehensive CSV of manual test cases covering every feature in RestroBomb, organized by app/role, for a manual tester to execute end-to-end.

## Deliverable

Single CSV file at `docs/test-cases/manual-test-cases.csv`.

### Columns

| Column | Description |
|--------|-------------|
| ID | Sequential `TC-XXX` |
| App | Owner Dashboard / Kitchen Display / Customer PWA / Fleet PWA / Superadmin / Cross-App / AI & Automation |
| Module | Feature group (Auth, Menu, Orders, etc.) |
| Sub-Module | Specific feature within module |
| Test Case | Short description of what is being tested |
| Pre-conditions | What must be true before running this test |
| Steps | Numbered steps to execute |
| Expected Result | What should happen |
| Priority | P0 (critical path) / P1 (important) / P2 (edge/nice-to-have) |
| Role | Which role performs this test (owner, manager, kitchen, customer, rider, superadmin, etc.) |
| Status | Blank — tester fills in Pass/Fail/Blocked/Skipped |

## Sections

### 1. Owner Dashboard (~120 cases)
Auth, onboarding, menu management, table management, orders, billing/invoicing, staff management, rider management, settings, inventory (ingredients, recipes, suppliers, purchase orders, waste, daily stock, alerts), offers/promotions, reviews, complaints, analytics, support tickets, shift reports, room service, waitlist, banners, payment config, marketing push.

### 2. Kitchen Display (~15 cases)
KDS view, order status transitions, wave/course management, cafe mode item tracking, print receipt.

### 3. Customer PWA (~80 cases)
QR scan and session start, menu browsing (categories, search, filters), cart management, checkout (dine-in), order tracking (real-time), bill request, reviews, complaints, delivery flow (address, payment, tracking), counter/QSR flow (token, queue position), waitlist (join, track, cancel), group ordering (start, join, shared cart, checkout), returning customer recognition, mood suggestions, menu chat, upsell prompts.

### 4. Fleet PWA (~12 cases)
Rider login, delivery list view, order detail, status updates (picked up, delivered), navigation.

### 5. Superadmin Panel (~40 cases)
Dashboard, restaurant management (list, create, warn, test-store, detail, timeline, notes), leads/pipeline (create, stage changes, assign, follow-ups, notes, lost reason, funnel metrics), support queue (complaints, tickets, replies, notes), alerts, payments (record, delete), revenue dashboard, admin management (create, deactivate, reset password, change own password).

### 6. Cross-App Flows (~15 cases)
Customer places order → Kitchen KDS receives → Owner dashboard shows → Rider gets assigned → Delivery completes. Session lifecycle (open → active → bill requested → closed). Socket events verification. Multi-device consistency.

### 7. AI & Automation (~40 cases)
Brain: pulse digest, ask your restaurant, menu doctor, offer suggestions, prep forecast, churn analysis. Customer AI: mood suggestions, menu chat, smart search, upsell (pairings, checkout, combos), decision tree flow. Cron jobs: complaint escalation, review nudge, dead hour offers, inventory alerts, stock reset, session cleanup, payment timeout, delay notifications, co-occurrence analysis, frequent items refresh, MRR snapshot, overdue detection. Push notifications: order updates, marketing, staff alerts. Auto-offers from inventory alerts.

## Priority Definitions

- **P0**: Blocks revenue or core operations — auth, ordering, payments, KDS, billing, session management
- **P1**: Core features that affect daily operations — inventory, analytics, reviews, staff, delivery, waitlist
- **P2**: Edge cases, AI features, cosmetic, cron job verification, marketing

## Total: ~320 test cases
