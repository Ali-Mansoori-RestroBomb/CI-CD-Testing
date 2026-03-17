-- RestroBomb Brain — Supabase Schema Migration
-- Date: 2026-03-14
-- From: docs/superpowers/specs/2026-03-14-sling-brain-design.md Section 3

-- ── Enums ──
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

-- ── Customer Intelligence ──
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

-- ── Restaurant Intelligence ──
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

-- ── Predictions & Forecasting ──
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

-- ── Inventory Intelligence ──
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

-- ── Operations Intelligence ──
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

-- ── Audit Trail ──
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

-- ── Row Level Security (Sling connects via service_role, bypasses RLS) ──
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
