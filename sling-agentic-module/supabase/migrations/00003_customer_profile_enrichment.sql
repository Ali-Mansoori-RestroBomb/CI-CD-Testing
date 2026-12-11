-- Customer profile fields for identity memory (last order, favorites, mood)

ALTER TABLE customer_profiles
    ADD COLUMN IF NOT EXISTS last_order_items JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS fav_items JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS preferred_mood TEXT;
