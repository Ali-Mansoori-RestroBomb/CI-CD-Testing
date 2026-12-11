# RestroBombxSling: India's First AI Brain for Restaurants — Design Spec

**Date:** 2026-03-14
**Status:** Approved
**Author:** Human + Claude

---

## 1. Overview

RestoBomb is a restaurant SaaS with 40+ features and basic AI (mood engine, menu chat, weekly digest via direct Claude API calls). Alongside it sits `sling-agentic-module` — a production-grade Python agentic framework with supervisor agent (LangGraph), task orchestrator (95% deterministic), multi-provider LLM routing, memory, knowledge graphs, guardrails, and circuit breakers.

**Goal:** Integrate sling into RestoBomb as a FastAPI microservice ("the brain"), replacing direct Claude calls and adding 69 new AI features across the full restaurant lifecycle. Rebrand as an AI-first company — "India's first AI brain for restaurants."

**Architecture:** Approach C — Sling FastAPI microservice + Supabase PostgreSQL for brain data + existing MongoDB for business data.

---

## 2. System Architecture

```
CLIENTS
├── Customer PWA (scan → order → chat → mood → nudges)
├── Owner Dashboard (ask restaurant → pulse → menu doctor → analytics)
├── Kitchen KDS (smart sequencing → bottleneck alerts → prep predictions)
└── Fleet PWA (delivery intelligence → route optimization)
        │
        ▼
NODE.JS SERVER (Express) ─── Port 5000
│  Auth, CRUD, Socket.io, Payments, Printing, File Uploads
│  All existing 40+ features stay here untouched
│
│  ┌─────────────────────────────────┐
│  │  BRAIN CLIENT (brainClient.js)  │
│  │  Replaces claudeClient.js       │
│  │  Internal HTTP + SSE streaming   │
│  └─────────────────────────────────┘
│              │
│              │ HTTP (~5-20ms hop)
│              ▼
SLING BRAIN SERVICE (FastAPI) ─── Port 8000 (127.0.0.1 only)
│
├── SUPERVISOR AGENT (LangGraph) ─── Interactive paths
│   ├── Customer Menu Chat (memory + persona + context)
│   ├── Owner "Ask Your Restaurant" (tool calling + data queries)
│   └── Review Response Generator (empathy + context)
│
├── TASK ORCHESTRATOR ─── Batch/deterministic paths (95% no LLM)
│   ├── Mood Engine (deterministic-first, LLM fallback)
│   ├── Daily Pulse Generation
│   ├── Prep Quantity Predictions
│   ├── Customer Scoring (LTV, churn, segments)
│   ├── Menu Doctor Analysis
│   ├── Complaint Pattern Detection
│   └── Demand Forecasting
│
├── RESTAURANT TOOLS (callable by supervisor)
│   ├── query_orders ─── "orders last 7 days grouped by dish"
│   ├── query_revenue ─── "revenue breakdown by day/week/month"
│   ├── query_reviews ─── "reviews with sentiment for dish X"
│   ├── query_inventory ─── "ingredients expiring within N days"
│   ├── query_customers ─── "top customers, churning customers"
│   ├── query_complaints ─── "complaints by category/time pattern"
│   ├── query_menu_performance ─── "dish margins, order counts, ratings"
│   ├── suggest_offer ─── "generate offer for expiring/slow items"
│   ├── predict_demand ─── "forecast orders by dish/timeslot"
│   └── customer_memory ─── "recall/store customer preferences"
│
├── LLM ROUTER (No Ollama initially — pure cloud)
│   ├── Primary: Claude Haiku ─── cheap, fast, all interactive calls
│   └── Smart tasks: Claude Sonnet ─── digest, complex analysis
│
├── MEMORY & KNOWLEDGE GRAPH (Supabase PostgreSQL)
│   ├── Customer profiles (preferences, allergies, favorites, visit history)
│   ├── Restaurant intelligence (patterns, trends, seasonality)
│   ├── Interaction logs (every AI touchpoint)
│   └── Decision outcomes (what worked, what didn't → learning loop)
│
└── GUARDRAILS
    ├── Rate limiting per restaurant per tier
    ├── PII detection (customer phone/email never stored raw)
    ├── Circuit breaker (LLM failure → graceful fallback)
    ├── Budget enforcement (daily call limits by plan tier)
    └── Audit trail (every brain decision logged)

DATABASES
├── MongoDB (existing) ─── All business data (orders, menu, tables, etc.)
│   └── Brain reads via tools (read-only from sling)
├── Supabase PostgreSQL ─── Brain's own data
│   ├── LangGraph checkpoints (conversation state)
│   ├── Long-term memory (customer + restaurant)
│   ├── Knowledge graph (entities, patterns, relationships)
│   ├── Predictions cache (demand, prep, scores)
│   └── Audit logs (every AI decision)
└── Redis (existing) ─── Hot cache
    ├── Brain response cache (mood, chat, pulse)
    ├── Real-time counters (budget, rate limits)
    └── Session state (active conversations)
```

### Key Design Decisions

1. **Brain never writes to MongoDB** — reads business data via tools, stores intelligence in Supabase.
2. **Two pipelines:** Supervisor (LangGraph) for interactive/streaming, Orchestrator for batch/deterministic.
3. **Node.js stays the gateway** — all auth, CORS, rate limiting, Socket.io stays in Express. Brain is internal only.
4. **No Ollama at launch** — 100% Claude cloud. Add local models when data maturity justifies it.
5. **Supabase as brain database** — managed Postgres, pgvector ready, RLS, dashboard for inspection.

### Cold Start Strategy

No restaurants = no data. Initially ~90% cloud (Haiku), transitioning to deterministic as data accumulates:

| Data Point | When Useful | What It Unlocks |
|-----------|-------------|-----------------|
| 50 orders | Week 1-2 | Basic co-occurrence, top sellers |
| 200 orders | Month 1 | Day-of-week patterns, peak hours |
| 500 orders | Month 2-3 | Demand forecasting, prep guides |
| 10+ revisits | Month 2 | Personalization, "welcome back" |
| 30 days inventory | Month 1 | Depletion rates, reorder timing |
| 90 days data | Month 3 | Seasonal patterns, churn, menu doctor |

**Transition:** Month 1 (90% Haiku) → Month 3 (50/50) → Month 6 (20% Haiku) → Month 12 (5% Haiku, 95% deterministic).

**Cold start cost:** ~$0.06/day per restaurant on Haiku. Negligible.

**Confidence-aware routing:** `restaurant_maturity` table tracks data maturity per restaurant and determines whether to route to LLM or deterministic pipeline.

---

## 3. Supabase Schema

### Enums

```sql
CREATE TYPE customer_segment AS ENUM ('new', 'casual', 'regular', 'vip', 'at_risk', 'churned');
CREATE TYPE interaction_type AS ENUM ('order', 'chat', 'mood_select', 'review', 'complaint', 'nudge_click', 'reorder');
CREATE TYPE memory_type AS ENUM ('preference', 'allergy', 'favorite', 'dislike', 'context');
CREATE TYPE memory_source AS ENUM ('explicit', 'inferred', 'chat');
CREATE TYPE alert_type AS ENUM ('expiring', 'low_stock', 'cost_spike', 'waste_pattern', 'overstock');
CREATE TYPE alert_severity AS ENUM ('info', 'warning', 'critical');
CREATE TYPE alert_status AS ENUM ('pending', 'seen', 'acted', 'dismissed');
CREATE TYPE offer_trigger AS ENUM ('expiry', 'dead_hour', 'slow_item', 'churn_recovery', 'festival', 'weather', 'flash', 'birthday', 'bulk_pattern');
CREATE TYPE offer_status AS ENUM ('suggested', 'approved', 'active', 'expired', 'rejected');
CREATE TYPE prediction_type AS ENUM ('demand', 'prep', 'depletion', 'churn', 'revenue');
CREATE TYPE pipeline_type AS ENUM ('supervisor', 'orchestrator');
CREATE TYPE maturity_level AS ENUM ('cold', 'warming', 'moderate', 'mature');
CREATE TYPE pulse_delivery AS ENUM ('dashboard', 'push', 'whatsapp');
CREATE TYPE pattern_status AS ENUM ('active', 'resolved', 'monitoring');
```

### Customer Intelligence

```sql
CREATE TABLE customer_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    phone_hash TEXT NOT NULL,
    name TEXT,
    visit_count INT DEFAULT 1,
    first_seen TIMESTAMPTZ DEFAULT now(),
    last_seen TIMESTAMPTZ DEFAULT now(),
    segment customer_segment DEFAULT 'new',
    ltv_score FLOAT DEFAULT 0,
    churn_risk FLOAT DEFAULT 0,
    avg_order_value FLOAT DEFAULT 0,
    avg_visit_gap_days FLOAT,
    dietary JSONB DEFAULT '{}',
    taste_profile JSONB DEFAULT '{}',
    special_dates JSONB DEFAULT '{}',
    updated_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, phone_hash)
);
CREATE INDEX idx_cp_restaurant ON customer_profiles(restaurant_id);
CREATE INDEX idx_cp_segment ON customer_profiles(restaurant_id, segment);
CREATE INDEX idx_cp_churn ON customer_profiles(restaurant_id, churn_risk DESC);

CREATE TABLE customer_interactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_profile_id UUID REFERENCES customer_profiles(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL,
    type interaction_type NOT NULL,
    context JSONB DEFAULT '{}',
    sentiment FLOAT,
    session_id TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX idx_ci_customer ON customer_interactions(customer_profile_id, created_at DESC);
CREATE INDEX idx_ci_restaurant ON customer_interactions(restaurant_id, created_at DESC);

CREATE TABLE customer_memories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_profile_id UUID REFERENCES customer_profiles(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL,
    memory_type memory_type NOT NULL,
    content TEXT NOT NULL,
    confidence FLOAT DEFAULT 0.5,
    source memory_source DEFAULT 'inferred',
    created_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ
);
CREATE INDEX idx_cm_customer ON customer_memories(customer_profile_id);
CREATE INDEX idx_cm_restaurant ON customer_memories(restaurant_id);
```

### Restaurant Intelligence

```sql
CREATE TABLE restaurant_intelligence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT UNIQUE NOT NULL,
    segment TEXT,
    peak_hours JSONB DEFAULT '{}',
    avg_daily_orders JSONB DEFAULT '{}',
    seasonal_patterns JSONB DEFAULT '{}',
    kitchen_bottlenecks JSONB DEFAULT '{}',
    top_combos JSONB DEFAULT '[]',
    confidence_score FLOAT DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE restaurant_maturity (
    restaurant_id TEXT PRIMARY KEY,
    total_orders INT DEFAULT 0,
    total_customers INT DEFAULT 0,
    total_reviews INT DEFAULT 0,
    inventory_tracking_started TIMESTAMPTZ,
    days_of_data INT DEFAULT 0,
    maturity_level maturity_level DEFAULT 'cold',
    deterministic_rate FLOAT DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT now()
);
```

### Predictions & Forecasting

```sql
CREATE TABLE predictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    type prediction_type NOT NULL,
    target_date DATE NOT NULL,
    payload JSONB NOT NULL,
    actual JSONB,
    accuracy FLOAT,
    created_at TIMESTAMPTZ DEFAULT now(),
    model_version TEXT
);
CREATE INDEX idx_pred_restaurant ON predictions(restaurant_id, target_date DESC);
CREATE INDEX idx_pred_accuracy ON predictions(restaurant_id, type, accuracy) WHERE accuracy IS NOT NULL;
```

### Inventory Intelligence

```sql
CREATE TABLE inventory_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    ingredient_name TEXT NOT NULL,
    mongo_ingredient_id TEXT,
    alert_type alert_type NOT NULL,
    severity alert_severity DEFAULT 'info',
    details JSONB DEFAULT '{}',
    suggested_action TEXT,
    status alert_status DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT now(),
    acted_at TIMESTAMPTZ
);
CREATE INDEX idx_ia_restaurant ON inventory_alerts(restaurant_id, status, created_at DESC);

CREATE TABLE smart_offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    trigger offer_trigger NOT NULL,
    trigger_source_id UUID,
    title TEXT NOT NULL,
    description TEXT,
    items JSONB DEFAULT '[]',
    valid_from TIMESTAMPTZ,
    valid_until TIMESTAMPTZ,
    target_customers JSONB,
    status offer_status DEFAULT 'suggested',
    performance JSONB,
    created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX idx_so_restaurant ON smart_offers(restaurant_id, status, created_at DESC);
```

### Operations Intelligence

```sql
CREATE TABLE daily_pulses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    pulse_date DATE NOT NULL,
    content JSONB NOT NULL,
    delivered BOOLEAN DEFAULT false,
    delivered_via pulse_delivery,
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, pulse_date)
);

CREATE TABLE menu_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    analysis_date DATE NOT NULL,
    dishes JSONB DEFAULT '[]',
    gaps JSONB DEFAULT '[]',
    cannibalization JSONB DEFAULT '[]',
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE staff_insights (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    staff_mongo_id TEXT,
    period_start DATE,
    period_end DATE,
    metrics JSONB DEFAULT '{}',
    recommendations JSONB DEFAULT '[]',
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE complaint_patterns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    pattern_type TEXT NOT NULL,
    description TEXT,
    root_cause TEXT,
    suggested_fix TEXT,
    occurrences INT DEFAULT 1,
    first_detected TIMESTAMPTZ DEFAULT now(),
    last_seen TIMESTAMPTZ DEFAULT now(),
    status pattern_status DEFAULT 'active'
);
CREATE INDEX idx_cpat_restaurant ON complaint_patterns(restaurant_id, status);
```

### Audit Trail

```sql
CREATE TABLE brain_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id TEXT NOT NULL,
    action_type TEXT NOT NULL,
    input_hash TEXT,
    pipeline pipeline_type,
    model_used TEXT,
    tokens_in INT,
    tokens_out INT,
    cost_usd FLOAT,
    latency_ms INT,
    deterministic BOOLEAN DEFAULT false,
    metadata JSONB,
    created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX idx_bal_restaurant ON brain_audit_log(restaurant_id, created_at DESC);
CREATE INDEX idx_bal_cost ON brain_audit_log(restaurant_id, cost_usd) WHERE cost_usd > 0;
```

### Row Level Security

```sql
-- All tables get RLS enabled. Sling connects via service_role key (bypasses RLS).
ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_intelligence ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_maturity ENABLE ROW LEVEL SECURITY;
ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE smart_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_pulses ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaint_patterns ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_audit_log ENABLE ROW LEVEL SECURITY;
```

### LangGraph Tables

LangGraph's `AsyncPostgresSaver` and `AsyncPostgresStore` auto-create their own tables (`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `store`) when `setup()` is called.

---

## 4. Brain API Endpoints (FastAPI, internal only)

### Customer-Facing

```
POST /brain/chat
  Body: { restaurant_id, customer_phone_hash, message, cart, dietary, mood, session_id, language }
  Returns: SSE stream
  Pipeline: Supervisor

POST /brain/mood
  Body: { restaurant_id, mood_key_or_text, dietary, customer_phone_hash? }
  Returns: { suggestions: [...], personalized: bool }
  Pipeline: Orchestrator

POST /brain/customer/identify
  Body: { restaurant_id, phone_hash, name }
  Returns: { customer_profile_id, segment, visit_count, welcome_message?, favorites?, suggestions? }
  Pipeline: Orchestrator

POST /brain/nudge
  Body: { restaurant_id, customer_phone_hash, trigger, cart, idle_seconds, context }
  Returns: { nudge_text, nudge_type, suggested_items?, offer? }
  Pipeline: Orchestrator

POST /brain/reorder
  Body: { restaurant_id, customer_phone_hash }
  Returns: { last_orders, suggested_reorder }
  Pipeline: Orchestrator (pure DB lookup)
```

### Owner-Facing

```
POST /brain/ask
  Body: { restaurant_id, question, language }
  Returns: SSE stream
  Pipeline: Supervisor (with tools)

GET /brain/pulse/{restaurant_id}
  Returns: { date, predictions, alerts, actions, highlights, inventory_warnings }
  Pipeline: Pre-computed by cron

GET /brain/menu-doctor/{restaurant_id}
  Returns: { dishes, gaps, cannibalization }
  Pipeline: Pre-computed weekly

POST /brain/review-response
  Body: { restaurant_id, review_text, stars, customer_name }
  Returns: { drafted_response, tone, key_points_addressed }
  Pipeline: Supervisor
```

### Inventory & Pricing

```
GET /brain/inventory/alerts/{restaurant_id}
  Returns: { alerts: [...] }
  Pipeline: Pre-computed every 6 hours

POST /brain/offer/generate
  Body: { restaurant_id, trigger, trigger_data }
  Returns: { offer: { title, description, items, discount, valid_from, valid_until, target_customers } }
  Pipeline: Orchestrator

GET /brain/pricing/suggestions/{restaurant_id}
  Returns: { suggestions: [...] }
  Pipeline: Pre-computed weekly
```

### Kitchen & Operations

```
GET /brain/kitchen/prep/{restaurant_id}?date=YYYY-MM-DD
  Returns: { prep_guide: [...] }
  Pipeline: Pre-computed nightly

GET /brain/kitchen/bottlenecks/{restaurant_id}
  Returns: { bottlenecks: [...] }
  Pipeline: Pre-computed daily

POST /brain/kitchen/sequence
  Body: { restaurant_id, pending_orders: [...] }
  Returns: { optimized_sequence: [...] }
  Pipeline: Orchestrator (deterministic)
```

### Staff & Analytics

```
GET /brain/staff/insights/{restaurant_id}?period=last_30_days
GET /brain/complaints/patterns/{restaurant_id}
GET /brain/forecast/{restaurant_id}?days=7
```

### System

```
GET /brain/health
GET /brain/stats/{restaurant_id}
```

### Cron Schedule

| Job | Schedule | What |
|-----|----------|------|
| Daily Pulse | 6 AM IST | Morning briefing |
| Inventory Scan | Every 6 hours | Expiry, stock, waste |
| Demand Forecast | 11 PM IST | Next-day prep guide |
| Customer Scoring | 2 AM IST | LTV, churn, segments |
| Menu Doctor | Weekly Monday | Dish performance |
| Complaint Patterns | 3 AM IST | Pattern detection |
| Staff Insights | Weekly Sunday | Performance analysis |
| Prediction Accuracy | 1 AM IST | Compare predictions vs actuals |
| Smart Offers | Every 6 hours | Generate from triggers |
| Weather Forecast | Every 6 hours | Demand modifiers |
| Mandi Prices | 6 AM IST | Ingredient cost spikes |
| Competitor Scan | Weekly Monday | New restaurants nearby |
| Holiday Calendar | Weekly Sunday | Upcoming festivals |

---

## 5. Node.js Integration Layer

### brainClient.js (replaces claudeClient.js)

```javascript
// server/src/services/brainClient.js
const BRAIN_URL = process.env.BRAIN_URL || 'http://127.0.0.1:8000';

export const brain = {
  chat: (data) => streamPost('/brain/chat', data),
  mood: (data) => post('/brain/mood', data),
  identify: (data) => post('/brain/customer/identify', data),
  nudge: (data) => post('/brain/nudge', data),
  reorder: (data) => post('/brain/reorder', data),
  ask: (data) => streamPost('/brain/ask', data),
  pulse: (restaurantId) => get(`/brain/pulse/${restaurantId}`),
  menuDoctor: (restaurantId) => get(`/brain/menu-doctor/${restaurantId}`),
  reviewResponse: (data) => post('/brain/review-response', data),
  inventoryAlerts: (restaurantId) => get(`/brain/inventory/alerts/${restaurantId}`),
  generateOffer: (data) => post('/brain/offer/generate', data),
  pricingSuggestions: (restaurantId) => get(`/brain/pricing/suggestions/${restaurantId}`),
  prepGuide: (restaurantId, date) => get(`/brain/kitchen/prep/${restaurantId}?date=${date}`),
  bottlenecks: (restaurantId) => get(`/brain/kitchen/bottlenecks/${restaurantId}`),
  sequenceOrders: (data) => post('/brain/kitchen/sequence', data),
  staffInsights: (restaurantId) => get(`/brain/staff/insights/${restaurantId}`),
  complaintPatterns: (restaurantId) => get(`/brain/complaints/patterns/${restaurantId}`),
  forecast: (restaurantId, days) => get(`/brain/forecast/${restaurantId}?days=${days}`),
  health: () => get('/brain/health'),
  stats: (restaurantId) => get(`/brain/stats/${restaurantId}`),
};
```

### New Route File: brain.routes.js

Follows existing pattern: `import * as brainController`, middleware chain `auth → requireActivePlan → requirePlanFeature → controller`.

### Public Route Additions

Brain endpoints added to existing `public.routes.js` for unauthenticated PWA access:
```
POST /public/:restaurantId/brain/identify
POST /public/:restaurantId/brain/chat
POST /public/:restaurantId/brain/mood
POST /public/:restaurantId/brain/nudge
POST /public/:restaurantId/brain/reorder
GET  /public/:restaurantId/brain/offers/active
```

### Socket.io Events (New)

Follow existing pattern of exported `emitXxx(io, restaurantId, payload)` functions:

```javascript
// brain → dashboard
emitBrainAlert(io, restaurantId, { type, severity, message, suggestedAction })
emitPulseReady(io, restaurantId, { date, highlights })

// brain → KDS
emitKitchenAlert(io, restaurantId, { type, message, prepItems })

// brain → PWA (customer namespace)
emitBrainNudge(io, sessionId, { nudgeText, suggestedItems, nudgeType })
```

### brainBudget.js (replaces claudeBudget.js)

Reads limits from `restaurant.plan` via `getPlanFeatures()`. Same Redis counter pattern as existing `claudeBudget.js`.

---

## 6. Knowledge Seed Files + Live APIs

### Seed Directory

```
sling-agentic-module/knowledge/seeds/
├── indian_food_taxonomy.json      ─── 200+ dishes, cuisines, pairings, allergens
├── pricing_benchmarks.json        ─── avg prices by dish × city × segment
├── festival_calendar.json         ─── Indian festivals with food associations + dates
├── complaint_patterns.json        ─── known patterns with signals/root causes/fixes
├── kitchen_workflows.json         ─── station types, capacities, prep times
├── dietary_rules.json             ─── veg/jain/vegan/halal/gluten-free rules + hidden ingredients
├── segment_benchmarks.json        ─── KPIs by segment (cafe/qsr/bar/cloud kitchen)
└── food_pairings.json             ─── dish pairing recommendations
```

### Live Data APIs

```
sling-agentic-module/knowledge/live/
├── weather.py          ─── OpenWeatherMap (free tier, 1000 calls/day)
├── mandi_prices.py     ─── Agmarknet (government, free)
├── google_places.py    ─── Google Places ($200 free credit/mo)
└── holidays.py         ─── Calendarific (free tier, 1000 calls/mo)
```

**Weather → demand modifiers:** Rain = dine_in -20%, delivery +30%, hot_beverages +40%.
**Mandi → cost spike alerts:** Compare current vs 30-day avg for restaurant's ingredients.
**Google Places → competitor awareness:** New restaurants opened nearby.
**Holidays → seasonal planning:** Festival dates, dry days (critical for bars).

### Environment Variables

```bash
OPENWEATHER_API_KEY=xxxxx
GOOGLE_PLACES_API_KEY=xxxxx
CALENDARIFIC_API_KEY=xxxxx
AGMARKNET_ENABLED=true
```

---

## 7. MongoDB Model Changes

### Ingredient.js — Add expiry + supplier tracking

```javascript
expiryDate: Date,
batchNumber: String,
lastRestockedAt: Date,
avgDailyConsumption: Number,
daysUntilDepletion: Number,
supplierName: String,
supplierLeadDays: { type: Number, default: 1 },
priceHistory: [{ costPerUnit: Number, date: { type: Date, default: Date.now } }],
wastageLog: [{
  quantity: Number,
  reason: { type: String, enum: ['expired', 'spoiled', 'overproduction', 'damaged', 'other'] },
  date: { type: Date, default: Date.now }
}]
```

### MenuItem.js — Add brain metadata

```javascript
brainTags: [String],
stationType: String,
avgPrepTimeActual: Number,
marginPct: Number,
demandTrend: { direction: { type: String, enum: ['rising', 'stable', 'falling'] }, changePct: Number, updatedAt: Date },
bcgStatus: { type: String, enum: ['star', 'workhorse', 'puzzle', 'dog'] }
```

### Order.js — Add brain attribution

```javascript
items: [{
  // existing...
  source: { type: String, enum: ['manual', 'upsell', 'mood', 'waiter', 'reorder', 'brain_nudge', 'brain_offer'] }
}],
brainAttribution: { feature: String, offerId: String, customerProfileId: String },
kitchenTimestamps: { sentToKitchen: Date, startedPreparing: Date, readyAtPass: Date, pickedUpByStaff: Date }
```

### Restaurant.js — Add brain config

```javascript
brain: {
  enabled: { type: Boolean, default: false },
  maturityLevel: { type: String, enum: ['cold', 'warming', 'moderate', 'mature'], default: 'cold' },
  city: String,
  state: String,
  location: { lat: Number, lng: Number },
  preferences: {
    autoOffers: { type: Boolean, default: false },
    pulseTime: { type: String, default: '06:00' },
    pulseChannel: { type: String, enum: ['dashboard', 'push', 'whatsapp'], default: 'dashboard' },
    aggressiveness: { type: String, enum: ['conservative', 'moderate', 'aggressive'], default: 'moderate' }
  }
}
```

### Complaint.js + Review.js — Add brain analysis

```javascript
brainAnalysis: { detectedPattern: String, sentiment: Number, keywords: [String], suggestedResponse: String, analyzedAt: Date }
```

### New Model (Optional): IngredientBatch.js

For restaurants wanting batch-level inventory tracking (multiple batches per ingredient with separate expiry dates).

---

## 8. Complete Feature List (69 Features)

### Phase 1: Foundation (Weeks 1-3)

| # | Feature | Pipeline | Replaces |
|---|---------|----------|----------|
| 1 | Menu Chat 2.0 (memory + persona) | Supervisor | Direct Claude in public.controller.js |
| 2 | Smart Mood Engine (deterministic-first) | Orchestrator | moodPresets.service.js |
| 3 | Customer Identity & Memory | Orchestrator | NEW |
| 4 | Daily Pulse (replaces weekly digest) | Orchestrator | digest.service.js |
| 5 | Brain Client (Node.js integration) | — | claudeClient.js |
| 6 | Heuristic Fallback (preserved) | — | Stays as-is |
| 7 | Food Graph + Co-occurrence (preserved) | — | Stays as-is |

### Phase 2: Owner Intelligence (Weeks 4-6)

| # | Feature | Pipeline |
|---|---------|----------|
| 8 | "Ask Your Restaurant" | Supervisor | - done
| 9 | Revenue/Order Query Tools | Supervisor tools | 
| 10 | Complaint Intelligence | Orchestrator | - google reviews 
| 11 | Inventory Alerts (expiry, low stock, waste) | Orchestrator | - done
| 12 | Smart Offer Generation | Orchestrator | - done
| 13 | Menu Doctor | Orchestrator | - done
| 14 | Revenue Forecasting | Orchestrator | - done
| 15 | Review Response Generator | Supervisor | - 

### Phase 3: Customer Intelligence (Weeks 7-10)

| # | Feature | Pipeline |
|---|---------|----------|
| 16 | Welcome Back + Personalized Suggestions | Orchestrator |
| 17 | Persistent Memory (allergies, favorites) | Supervisor |
| 18 | Smart Reorder (one-tap repeat) | Orchestrator |
| 19 | Brain-Powered Nudges | Orchestrator |
| 20 | Cross-Visit Chat Memory | Supervisor |
| 21 | Churn Prediction + Recovery Offers | Orchestrator |  - done - recovery offers - automate whatsapp
| 22 | Customer LTV Scoring | Orchestrator | - Customer LTV(LifeTime Value ) 1.5k - 
| 23 | Birthday/Anniversary Detection | Orchestrator | - normal
| 24 | Allergy Guardian | Supervisor | - AI
| 25 | Taste Profile Evolution | Orchestrator | 
| 26 | Group Memory | Supervisor |
| 27 | Sentiment Tracker | Orchestrator | - 
| 28 | Cart Abandonment Recovery | Orchestrator | - Cloud - whatsapp 

### Phase 4: Kitchen & Operations (Weeks 11-14)

| # | Feature | Pipeline |
|---|---------|----------|
| 29 | Prep Quantity Predictor | Orchestrator | - done
| 30 | Kitchen Bottleneck Detection | Orchestrator | - not working in production 
| 31 | Smart Order Sequencing (KDS) | Orchestrator | - not working has a bug
| 32 | Peak Rush Forecast | Orchestrator | - half baked - 
| 33 | Staff Performance Scoring | Orchestrator | 
| 34 | Shift Optimization | Orchestrator | - 
| 35 | Training Recommendations | Orchestrator | 
| 36 | Demand Forecasting (7-day) | Orchestrator | - Done
| 37 | Station Load Balancing | Orchestrator | - 

### Phase 5: Smart Pricing & Marketing (Weeks 15-18)

| # | Feature | Pipeline |
|---|---------|----------|
| 38 | Dead Hour Offers | Orchestrator | -  Done
| 39 | Dynamic Happy Hour | Orchestrator | - Done
| 40 | Margin-Aware Pricing | Orchestrator | - Bug
| 41 | Combo Optimizer | Orchestrator | Done
| 42 | Festival Pricing Calendar | Orchestrator | - 
| 43 | Surge Pricing Suggestions | Orchestrator | - 
| 44 | Auto Campaign Triggers | Orchestrator | 
| 45 | Best Dish for Promotion | Orchestrator | - bestseller
| 46 | WhatsApp Campaign Intelligence | Orchestrator | 
| 47 | Ingredient Substitution | Orchestrator | - 
| 48 | Cost Spike Alerts | Orchestrator | 
| 49 | Cash Flow Predictor | Orchestrator | 

### Phase 6: Segment-Specific (Weeks 19-22)

| # | Feature | Pipeline | Segment |
|---|---------|----------|---------|
| 50 | Cocktail of the Day | Orchestrator | Bar |
| 51 | Drink-Food Pairing | Supervisor | Bar |
| 52 | Inventory-Driven Happy Hour | Orchestrator | Bar |
| 53 | Last Call Optimization | Orchestrator | Bar |
| 54 | Pour Cost Tracker | Orchestrator | Bar |
| 55 | ABC Compliance Alerts | Orchestrator | Bar |
| 56 | Pastry Expiry Flash Menu | Orchestrator | Cafe |
| 57 | Bean Freshness Window | Orchestrator | Cafe |
| 58 | Multi-Brand Optimizer | Orchestrator | Cloud Kitchen |
| 59 | Delivery Radius Intelligence | Orchestrator | Cloud Kitchen |
| 60 | Virtual Brand Suggestion | Supervisor | Cloud Kitchen |
| 61 | Platform Fee Optimizer | Orchestrator | Cloud Kitchen |
| 62 | Speed of Service Optimization | Orchestrator | QSR |
| 63 | Repeat Pattern Detection | Orchestrator | QSR |

### Phase 7: Platform Intelligence (Weeks 23+)

| # | Feature | Pipeline |
|---|---------|----------|
| 64 | Anonymized Benchmarking | Orchestrator |
| 65 | Trend Detection | Orchestrator |
| 66 | Area Pricing Intelligence | Orchestrator |
| 67 | New Dish Success Predictor | Supervisor |
| 68 | FSSAI Compliance Reminders | Orchestrator |
| 69 | Hygiene Score Predictor | Orchestrator |

---

## Phase 8: Staff Execution 
| # | Feature | 
| 70 | Automate Smart Payroll and Attendance 
| 71 | Selfie based Attendance System - With timestamp

## 9. Plan Gating

Brain features plug into the existing plan system. New feature flags are added to `PLAN_FEATURES` in `server/src/config/plans.js` and mirrored in `client/src/config/plans.js`.

### Feature Distribution by Tier

**Starter (taste the brain):**
- Basic chat (5 msgs/session, no memory), standard mood, basic pulse, 3 Ask questions/month, basic expiry alerts, manual offers
- Daily limits: 30 brain calls, 10 LLM calls

**Growth (brain works for you):**
- Full chat with memory, custom mood, pulse with actions, 20 Ask/day, menu doctor (monthly), inventory depletion + cost spikes, suggested offers (expiry + festival), KDS sequencing, complaint patterns, customer memory, nudges, reorder, allergy guard, welcome back, review response, margin analysis
- Daily limits: 200 brain calls, 80 LLM calls

**Pro (brain runs your business):**
- Personalized mood, unlimited Ask, weekly menu doctor, waste detection, smart reorder, substitution, mandi prices, dead hour + churn + weather offers, KDS bottleneck + prep guide + rush forecast, root cause analysis, churn prediction, LTV, cart abandonment, group intelligence, taste evolution, staff insights, forecast, dynamic pricing, combo optimizer, campaign intelligence
- Daily limits: 1000 brain calls, 400 LLM calls

**Enterprise (multiple brains):**
- Auto-approve offers, station load balancing, surge + competitor pricing, hygiene predictor, multi-brand, virtual brand, benchmarking, cash flow, API access
- Daily limits: 5000 brain calls, 2000 LLM calls

### Custom Plan Builder

Brain features are added as toggleable feature flags in the superadmin UI with per-feature pricing (base + add-ons). Feature groups in superadmin form:
- Brain: Customer (chat, memory, nudges, reorder, etc.)
- Brain: Owner (ask, pulse, menu doctor, forecast, etc.)
- Brain: Inventory (depletion, waste, reorder, mandi, etc.)
- Brain: Offers (expiry, dead hour, churn, weather, auto-approve)
- Brain: Kitchen (sequencing, bottleneck, prep guide, rush forecast)
- Brain: Pricing (margin, dynamic, combo, surge, competitor)
- Brain: Platform (staff, complaints, benchmarking, multi-brand, API)

### Budget Service

`brainBudget.js` replaces `claudeBudget.js`. Reads `brainDailyLimit` and `brainLlmLimit` from plan features. Same Redis counter pattern.

### Middleware

Uses existing `requirePlanFeature('brainFeatureName')` — no new middleware needed. Brain feature keys added to `ALLOWED_FEATURE_KEYS` in superadmin controller for validation.

### Segment Templates

All existing segment templates (cafe_starter, cloud_growth, restaurant_pro, etc.) updated with appropriate brain feature sets.

---

## 10. Dashboard UI Changes

### Phase 2: AI Brain Hub

New sidebar section "AI Brain" with pages:
- **AskRestaurant.jsx** — Chat-like NL query interface with SSE streaming
- **DailyPulse.jsx** — Morning briefing card with predictions + actions
- **InventoryIntelligence.jsx** — Expiry alerts, stock forecast, cost spikes, waste
- **SmartOffers.jsx** — Brain-suggested offers (approve/edit/reject) + active + performance
- **MenuDoctor.jsx** — BCG matrix, per-dish analysis, price gaps, cannibalization
- **ComplaintPatterns.jsx** — Pattern detection, root cause, timeline

Dashboard home additions: PulseCard, BrainAlertsBadge, BrainQuickAsk.

### Phase 4: KDS Updates

Smart sequencing toggle, bottleneck alert banner, rush forecast widget, prep guide overlay.

New page: StaffInsights.jsx (per-staff performance, shift optimization, training).

### Patterns

- Direct axios calls in pages (existing pattern, no wrapper API file)
- useState + useEffect + useCallback (standard hooks pattern)
- Three-state: loading/error/data
- Feature gating via `hasPlanFeature(restaurant, 'brainFeatureName')` in components and sidebar nav

---

## 11. Customer PWA UI Changes

### Phase 1: No Visible Change

Chat and mood use brain behind the scenes.

### Phase 3: Customer Intelligence

New components in `customer-pwa/src/components/brain/`:
- **WelcomeBack.jsx** — Returning customer greeting with favorites + suggestions
- **AllergyGuard.jsx** — Allergen warning banners on menu items
- **SmartReorder.jsx** — Floating reorder button for returning customers
- **PersonalizedNudge.jsx** — Brain-powered contextual nudges
- **BrainOffer.jsx** — Active smart offer display on menu

CustomerSessionLayout changes:
- Call `brain.identify()` on session start
- New `welcomeBack` view state for returning customers
- `useWaiterNudge.js` → `useBrainNudge.js` (same hook structure, brain-powered triggers)

### Phase 6: Segment-Specific

Bar: DrinkPairing, HappyHourBanner, LastCallNotice.
Cafe: QuickReorder (one-tap usual order).

### Patterns

- Brain API functions added to existing `customer-pwa/src/api.js` (not separate file)
- Socket events follow existing `subscribeXxx()` pattern in `orderSocket.js`
- localStorage for customer identity (existing pattern in `orderStorage.js`)

---

## 12. Infrastructure

### Supabase

- Project: restrobomb-brain, Region: Mumbai (ap-south-1)
- Free tier to start, Pro ($25/mo) when >500MB
- Connection: `postgresql://postgres.[ref]:[password]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`
- LangGraph connects via `AsyncPostgresSaver` / `AsyncPostgresStore` (built-in Supabase compatibility)

### Server (Single DigitalOcean Droplet)

```
4GB RAM / 2 vCPU / 80GB SSD — $24/mo, BLR1 region
├── Node.js (PM2) ─── :5000
├── Python/FastAPI (PM2) ─── :8000 (127.0.0.1 only)
├── Redis ─── :6379
└── Nginx ─── :80/:443
```

No Ollama at launch. Add when data maturity justifies it.

### Sling Environment

```bash
DATABASE_URL=postgresql://...@supabase.com:6543/postgres
SUPABASE_URL=https://[ref].supabase.co
SUPABASE_SERVICE_KEY=eyJ...
ANTHROPIC_API_KEY=sk-ant-xxxxx
PRIMARY_MODEL=claude-haiku-4-5-20251001
SMART_MODEL=claude-sonnet-4-6
BRAIN_PORT=8000
BRAIN_HOST=127.0.0.1
MONGODB_URI=mongodb://...
REDIS_URL=redis://localhost:6379
LLM_SESSION_BUDGET_USD=0.50
OPENWEATHER_API_KEY=xxxxx
GOOGLE_PLACES_API_KEY=xxxxx
CALENDARIFIC_API_KEY=xxxxx
```

### Cost

| Component | Monthly |
|-----------|---------|
| DigitalOcean Droplet (4GB) | $24 |
| Supabase Free → Pro | $0-25 |
| Claude Haiku (~50 calls/day) | ~$2 |
| Claude Sonnet (pulse, doctor) | ~$3 |
| **Total** | **$29-54** |

### Scaling Path

| Stage | Restaurants | Cost |
|-------|-------------|------|
| Start | 1-5 | ~$29 |
| Growing | 5-20 | ~$73 |
| Scaling | 20-100 | ~$150 |
| Serious | 100-500 | ~$300 |
| Big | 500+ | $500+ |

---

## 13. Brand Strategy

| Phase | Brand Action |
|-------|-------------|
| Phase 1 | No visible change (backend swap) |
| Phase 2 | "Powered by Sling" badge on AI features (dashboard) |
| Phase 3 | Sling badge on PWA brain features |
| Phase 4 | Landing page leads with AI story |
| Phase 5+ | Full rebrand evaluation |

Badge: subtle, non-intrusive. Only on brain-generated content. Never on basic CRUD.

---

## 14. Verification Plan

### Phase 1
1. Sling FastAPI health check passes
2. PWA mood suggestions come from sling (check logs)
3. Menu chat uses brain with memory
4. Response times comparable or better than direct Claude
5. Claude API call count drops
6. Customer interactions stored in Supabase

### Phase 2
1. "AI Brain" tab visible in dashboard
2. "What was my best seller last week?" returns accurate answer
3. Daily pulse arrives with relevant insights
4. Inventory alerts fire for test expiring ingredients
5. Smart offer generated from expiry trigger

### Phase 3
1. Returning customer sees "Welcome back" with personalized suggestions
2. Nudges reference customer history
3. Chat references previous visits
4. Allergy warnings appear for known allergens

### Phase 4
1. KDS ticket ordering changes with brain sequencing
2. Prep guide matches historical patterns
3. Staff insights correlate with order data

### Phase 5+
1. Demand forecast accuracy within 20%
2. Menu doctor correctly identifies underperformers
3. Offers show measurable redemption rates

---

## 15. Spec Review Fixes

Issues identified during spec review and their resolutions:

### Critical Fix 1: Plan Feature Key Registration

All brain feature keys must be added to `ALL_FALSE` in `server/src/config/plans.js` (since `ALLOWED_FEATURE_KEYS` is auto-derived from starter keys). Every brain key defaults to `false` in starter, then overridden per tier:

```javascript
// Add to ALL_FALSE (the starter base object):
brainChat: false, brainChatMemory: false, brainChatSessionLimit: null,
brainMood: false, brainMoodCustom: false, brainMoodPersonalized: false,
brainPulseBasic: false, brainPulseActions: false,
brainAsk: false, brainAskTeaser: false, brainAskDailyLimit: null,
brainMenuDoctor: false, brainMenuDoctorWeekly: false,
brainInventoryBasicAlerts: false, brainInventoryDepletion: false,
brainInventoryCostSpike: false, brainInventoryWaste: false,
brainInventoryReorder: false, brainInventorySubstitution: false,
brainInventoryMandi: false,
brainOffersSuggested: false, brainOffersManual: false, brainOffersExpiry: false,
brainOffersFestival: false, brainOffersDeadHour: false, brainOffersChurn: false,
brainOffersWeather: false, brainOffersAutoApprove: false,
brainKdsSequencing: false, brainKdsBottleneck: false,
brainKdsPrepGuide: false, brainKdsRushForecast: false,
brainKdsStationBalancing: false,
brainComplaintPatterns: false, brainComplaintRootCause: false,
brainComplaintHygiene: false,
brainCustomerMemory: false, brainCustomerChurn: false, brainCustomerLtv: false,
brainNudges: false, brainNudgesCartAbandonment: false,
brainReorder: false, brainAllergyGuard: false, brainWelcomeBack: false,
brainGroupIntelligence: false, brainTasteEvolution: false,
brainReviewResponse: false,
brainStaffInsights: false, brainStaffShiftOptimization: false,
brainForecast: false,
brainPricingMargin: false, brainPricingDynamic: false,
brainPricingCombo: false, brainPricingSurge: false,
brainPricingCompetitor: false,
brainCampaignIntelligence: false,
brainMultiBrand: false, brainVirtualBrand: false,
brainBenchmarking: false, brainCashFlow: false, brainApiAccess: false,
brainDailyLimit: 0, brainLlmLimit: 0,
```

Then each tier override object (starter, growth, pro, enterprise) sets the appropriate keys to `true` with limits. Every segment template override (CAFE_STARTER_OVERRIDES, etc.) must also include the brain keys they enable.

**IMPORTANT: `getPlanFeatures()` numeric-key allowlist must be expanded.** The existing function (line ~349 of `plans.js`) only allows numeric overrides for `tableLimit` and `orderLimit`. Brain limit keys (`brainDailyLimit`, `brainLlmLimit`, `brainChatSessionLimit`, `brainAskDailyLimit`) will be silently dropped for custom-tier restaurants unless the allowlist is expanded:

```javascript
// Update in getPlanFeatures():
const NUMERIC_KEYS = ['tableLimit', 'orderLimit', 'brainChatSessionLimit', 'brainAskDailyLimit', 'brainDailyLimit', 'brainLlmLimit'];
// Replace the hardcoded (key === 'tableLimit' || key === 'orderLimit') check
```

**IMPORTANT: Brain limit keys are checked via direct value access, NOT `hasPlanFeature()`.** Since `hasPlanFeature()` checks `=== true`, numeric keys like `brainDailyLimit: 200` would fail that check. Brain limit values must be read directly:

```javascript
// WRONG: hasPlanFeature(restaurant, 'brainDailyLimit') → false (it's 200, not true)
// RIGHT: const limit = getPlanFeatures(restaurant).brainDailyLimit || 30;
```

### Critical Fix 2: Order.items.source Enum — Append, Don't Replace

The existing enum is `['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter']`. Append to it:

```javascript
source: { type: String, enum: ['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter', 'brain_nudge', 'brain_offer'] }
```

Do NOT drop `checkout_upsell`.

### Critical Fix 3: Public Route Pattern — Match Existing Convention

Existing public routes use `/restaurants/:restaurantId/...`. Brain public routes must follow the same pattern:

```
POST /restaurants/:restaurantId/brain/identify
POST /restaurants/:restaurantId/brain/chat
POST /restaurants/:restaurantId/brain/mood
POST /restaurants/:restaurantId/brain/nudge
POST /restaurants/:restaurantId/brain/reorder
GET  /restaurants/:restaurantId/brain/offers/active
```

NOT `/public/:restaurantId/brain/...`.

### Important Fix 4: Phase 1 Migration Strategy

Phase 1 does NOT change PWA routes. Existing route handlers in `public.controller.js` are updated internally to call `brain.mood()` and `brain.chat()` via `brainClient.js`. The PWA continues calling the same endpoints (`/restaurants/:restaurantId/mood-suggestions` and `/restaurants/:restaurantId/menu-chat`). No PWA code changes needed in Phase 1.

### Important Fix 5: Customer Identify — Brain Wraps Existing

The existing `POST /restaurants/:restaurantId/customers/identify` stays as-is for basic session identification. The new `POST /restaurants/:restaurantId/brain/identify` is an additional call made AFTER the existing identify, specifically to load/create the Supabase customer profile with brain intelligence (welcome back, favorites, suggestions). The PWA calls both: existing identify first, then brain identify if brain is enabled for the restaurant.

### Important Fix 6: MongoDB Write Ownership — Node.js Controllers Write

The rule "brain never writes to MongoDB" means the Sling FastAPI service does not have write access to MongoDB. However, Node.js controllers DO write brain-related fields to MongoDB after receiving brain responses:

- `MenuItem.brainTags`, `marginPct`, `demandTrend`, `bcgStatus` — written by a Node.js cron job that calls `brain.menuDoctor()` and updates items
- `Order.brainAttribution` — written by the order controller when placing an order that was brain-influenced (source from request body)
- `Restaurant.brain.maturityLevel` — written by a Node.js cron that calls `brain.stats()` and syncs
- `Complaint.brainAnalysis`, `Review.brainAnalysis` — written by Node.js cron jobs that call brain analysis endpoints and update documents
- `Ingredient.avgDailyConsumption`, `daysUntilDepletion` — written by Node.js cron that calls `brain.inventoryAlerts()` and syncs

Pattern: Brain computes → Node.js receives → Node.js writes to MongoDB.

### Important Fix 7: Redis — Required for Brain, with In-Memory Fallback

Redis is a soft requirement. `brainBudget.js` follows the same pattern as existing `claudeBudget.js` and `aiCache.service.js`: attempt Redis, fall back to in-memory `Map()` if unavailable. The brain service (FastAPI) does NOT depend on Redis directly — all caching from the brain side goes through Supabase or its own in-memory cache. Redis is only used on the Node.js side for brain response caching and rate limiting.

### Important Fix 8: Brain Service Downtime — Fallback Strategy

`brainClient.js` must implement:

```javascript
const BRAIN_TIMEOUT_MS = 5000;       // 5s timeout for non-streaming calls
const BRAIN_STREAM_TIMEOUT_MS = 30000; // 30s for SSE streaming calls

async function post(path, data) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(BRAIN_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] Error:', err.message);
    return null; // caller handles null → fallback
  }
}
```

Fallback behavior per feature:
- **Chat:** If brain returns null → fall back to existing `intelligentChatFallback()` in `heuristicRecommend.service.js`
- **Mood:** If brain returns null → fall back to existing `heuristicMoodSuggestions()`
- **Pulse/MenuDoctor/Inventory:** If brain returns null → return last cached response from Redis/memory, or empty state
- **Ask Restaurant:** If brain returns null → return `{ error: 'Brain is temporarily unavailable. Please try again.' }`

### Important Fix 9: Restaurant ID Serialization

All `restaurant_id` values stored in Supabase are MongoDB ObjectId hex strings (24-char). Brain tools query MongoDB using `new ObjectId(restaurant_id)`. Documented convention: always pass `restaurant._id.toString()` from Node.js to brain, and brain stores/uses the string form.

### Important Fix 10: Cost Estimate Correction

Revised cost estimates for cold start phase (all Haiku):

| Restaurants | Daily Brain Calls | Est. Monthly Haiku Cost |
|-------------|-------------------|------------------------|
| 1 | ~50 | ~$2 |
| 5 | ~250 | ~$8 |
| 20 | ~1000 | ~$25-30 |
| 50 | ~2500 | ~$60-80 |

Updated total cost table:

| Stage | Restaurants | Monthly Cost |
|-------|-------------|-------------|
| Start | 1-5 | $24 droplet + $0-25 Supabase + ~$5-10 Haiku = **$29-59** |
| Growing | 5-20 | $24 + $25 + ~$25-30 Haiku = **$74-79** |
| Scaling | 20-100 | $48 droplet + $25 + ~$50-80 Haiku = **$123-153** |

### Suggestion Fix 11: SSE Streaming Proxy Pattern

For `/brain/chat` and `/brain/ask` SSE streaming, Node.js proxies the stream using chunked `res.write()`:

```javascript
async function streamPost(path, data, req, res) {
  const controller = new AbortController();

  // Abort upstream fetch if client disconnects
  req.on('close', () => controller.abort());

  try {
    const response = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(BRAIN_STREAM_TIMEOUT_MS),
      ]),
    });

    if (!response.ok) {
      res.status(502).json({ error: 'Brain service error' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    for await (const chunk of response.body) {
      if (res.writableEnded) break; // client gone
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    if (err.name === 'AbortError') return; // client disconnected, normal
    console.error('[brainClient] Stream error:', err.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Brain service unavailable' });
    }
  }
}
```

Must handle: (a) upstream fetch failure → 502, (b) client disconnect → abort upstream, (c) timeout via `AbortSignal.timeout()`.

PWA and Dashboard consume via `EventSource` or `fetch()` with `ReadableStream`. No direct PWA→Brain connection — Node.js always proxies.

### Suggestion Fix 12: Cron Location

All 13 brain-related cron jobs run in **Node.js** (`server/src/services/cron.service.js`). They call brain endpoints via `brainClient.js`. The existing weekly digest cron is replaced by the daily pulse cron. The existing mood presets cron is replaced by a brain mood refresh cron. Python-side has no crons — it only responds to requests.

### Suggestion Fix 13: Database Migrations

Use Supabase CLI for migrations:
```bash
supabase migration new create_brain_tables
# Writes SQL files to supabase/migrations/
supabase db push  # Apply to remote
```

Migration files stored in `sling-agentic-module/supabase/migrations/`. Enum changes require `ALTER TYPE ... ADD VALUE` (PostgreSQL supports adding values but not removing).

### Suggestion Fix 14: sling-agentic-module Location

`sling-agentic-module/` already exists in the monorepo root as a directory. Knowledge seed files and Supabase migrations are added inside it.

### Suggestion Fix 15: MenuItem stationType vs stationName

The existing `MenuItem.stationName` (free-text, used for KDS display) is different from the proposed `stationType` (enum matching `kitchen_workflows.json` station types for brain analysis). Both coexist:
- `stationName`: "Tandoor Station" (display name, owner-defined)
- `stationType`: "tandoor" (brain classification, auto-inferred or mapped from stationName)

Brain auto-maps `stationName → stationType` using keyword matching. No conflict.

### Suggestion Fix 16: Test Strategy

- **brainClient.js:** Unit tests with mocked fetch (test timeout, fallback, error handling)
- **Brain routes:** Integration tests calling Node.js endpoints with brain service mocked
- **FastAPI endpoints:** pytest with test MongoDB + test Supabase
- **E2E (Playwright):** Add brain-specific flows in Phase 2+ (ask restaurant, pulse display)
- Test files follow existing patterns in `e2e/` directory

### Suggestion Fix 17: brainAttribution Index

Add MongoDB index for offer performance queries:

```javascript
// In Order model
OrderSchema.index({ 'brainAttribution.offerId': 1 }, { sparse: true });
OrderSchema.index({ 'brainAttribution.feature': 1, restaurantId: 1 }, { sparse: true });
```

