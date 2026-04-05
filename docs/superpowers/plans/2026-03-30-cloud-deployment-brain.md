# Cloud Deployment — Sling Brain + Node.js on Production Server

> **For agentic workers:** Run these steps sequentially over SSH. Each task is a shell session on the production server unless noted as "LOCAL".

**Goal:** Deploy the sling-agentic-module (Python/FastAPI brain) as a systemd service on the existing Ubuntu server running Node.js + Nginx. Brain runs internally on `127.0.0.1:8080` — never exposed to the public internet. Node.js talks to it via localhost. Nginx only proxies Node.js (no change needed for the brain). WhatsApp webhook is already publicly accessible at `https://app.restrobomb.com/api/v1/webhooks/whatsapp` via existing Nginx → Node.js proxy.

**Current server stack:**
- Ubuntu (20.04 or 22.04)
- Node.js running on port 5000 → Nginx proxies `/api/` to it
- MongoDB on `localhost:27017`
- Nginx serving `app.restrobomb.com` (dashboard) + PWA subdomains
- SSL via Let's Encrypt

**What's new:**
- Python 3.11 + sling-agentic-module running on `127.0.0.1:8080`
- Supabase PostgreSQL for brain-specific tables (hosted, no server setup needed)
- WhatsApp Meta Cloud API credentials in Node.js `.env`
- Brain systemd service (`restrobomb-brain`) auto-starts on reboot

---

## Pre-flight Checklist (LOCAL — do before SSH)

- [ ] **Confirm Supabase project exists** — you need `DATABASE_URL` (connection pooler URL from Supabase Dashboard → Settings → Database → Connection Pooling → Mode: Session)
- [ ] **Have your Meta WhatsApp credentials ready:**
  - `META_WA_TOKEN` — Permanent System User token
  - `META_WA_PHONE_ID` — `1055344997664920` (from your screenshot)
  - `META_WA_VERIFY_TOKEN` — pick any random string e.g. `rb-wh-2026-secret`
- [ ] **Have Anthropic API key ready** (`ANTHROPIC_API_KEY`)
- [ ] **Confirm server SSH access** works: `ssh user@your-server-ip`
- [ ] **Commit and push current branch to git** so the server can pull it

---

## Task 1: Push Code to Git (LOCAL)

- [ ] **Step 1: Stage and push all brain files**

```bash
# On your local machine
cd /Users/dashdub/Documents/SaaS/restrobomb
git add server/src/services/whatsapp.service.js
git add server/src/app.js
git add server/.env.example
git add sling-agentic-module/src/
git add sling-agentic-module/requirements.txt
git add sling-agentic-module/.env.example
git status  # verify only your files
git commit -m "feat: add sling brain service + Meta WhatsApp integration"
git push origin restrobomb-x-atikan-brain
```

---

## Task 2: Server — Install Python 3.11

```bash
ssh user@your-server-ip
```

- [ ] **Step 1: Check current Python version**

```bash
python3 --version
# If already 3.11+, skip to Task 3
```

- [ ] **Step 2: Install Python 3.11 (Ubuntu 22.04)**

```bash
sudo apt update
sudo apt install -y python3.11 python3.11-venv python3.11-dev
python3.11 --version   # should print Python 3.11.x
```

**For Ubuntu 20.04** (python 3.11 not in default repos):

```bash
sudo apt install -y software-properties-common
sudo add-apt-repository ppa:deadsnakes/ppa
sudo apt update
sudo apt install -y python3.11 python3.11-venv python3.11-dev
```

- [ ] **Step 3: Verify**

```bash
python3.11 -m venv --help | head -1
```

---

## Task 3: Pull Latest Code on Server

- [ ] **Step 1: Navigate to project root**

```bash
cd /var/www/restrobomb   # adjust to your actual deploy path
```

- [ ] **Step 2: Pull latest code**

```bash
git fetch origin
git checkout restrobomb-x-atikan-brain
git pull origin restrobomb-x-atikan-brain
```

- [ ] **Step 3: Verify sling-agentic-module is present**

```bash
ls sling-agentic-module/src/
# should show: app.py, orchestrator/, routes/, agent/, etc.
```

---

## Task 4: Set Up Python Virtual Environment for Brain

- [ ] **Step 1: Create venv (NOT inside the existing `.venv` from dev — fresh one)**

```bash
cd /var/www/restrobomb/sling-agentic-module
python3.11 -m venv .venv-prod
source .venv-prod/bin/activate
python --version   # should print 3.11.x
```

- [ ] **Step 2: Install dependencies**

```bash
pip install --upgrade pip
pip install -r requirements.txt
```

This will take 2-4 minutes the first time.

- [ ] **Step 3: Verify key packages installed**

```bash
python -c "import fastapi, motor, anthropic, langgraph; print('all ok')"
```

- [ ] **Step 4: Deactivate venv**

```bash
deactivate
```

---

## Task 5: Create Brain Environment File

- [ ] **Step 1: Copy example and fill in values**

```bash
cd /var/www/restrobomb/sling-agentic-module
cp .env.example .env
nano .env   # or use vim
```

Fill in these values:

```env
# Supabase — from Supabase Dashboard → Settings → Database → Connection Pooling (Session mode)
DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres

# Supabase project
SUPABASE_URL=https://[ref].supabase.co
SUPABASE_SERVICE_KEY=eyJ...

# MongoDB — same server, same DB as Node.js
MONGODB_URI=mongodb://localhost:27017/tableos

# Anthropic
ANTHROPIC_API_KEY=sk-ant-...

# Brain server config
BRAIN_PORT=8080
BRAIN_HOST=127.0.0.1

# Node.js internal write-back (brain calls Node for writes)
NODE_INTERNAL_URL=http://127.0.0.1:5000
NODE_INTERNAL_SECRET=change-to-strong-random-secret-min-32-chars

# Optional: LLM cost cap per session
LLM_SESSION_BUDGET_USD=0.50
```

- [ ] **Step 2: Lock down file permissions (no world read)**

```bash
chmod 600 .env
```

---

## Task 6: Update Node.js .env on Server

- [ ] **Step 1: Add brain + WhatsApp vars to server .env**

```bash
cd /var/www/restrobomb/server
nano .env
```

Add or update these lines:

```env
# Brain service
BRAIN_URL=http://127.0.0.1:8080
BRAIN_INTERNAL_SECRET=change-to-strong-random-secret-min-32-chars   # MUST match sling .env NODE_INTERNAL_SECRET

# Meta WhatsApp Cloud API
META_WA_TOKEN=your-permanent-system-user-token
META_WA_PHONE_ID=1055344997664920
META_WA_VERIFY_TOKEN=rb-wh-2026-secret
```

**IMPORTANT:** `BRAIN_INTERNAL_SECRET` must be the same value in both `server/.env` and `sling-agentic-module/.env`.

- [ ] **Step 2: Verify Node.js can still start**

```bash
cd /var/www/restrobomb/server
node --check src/app.js 2>&1 | head -5
```

---

## Task 7: Create Supabase Tables

Open your **Supabase Dashboard → SQL Editor** and run these in order:

- [ ] **Step 1: Run all brain table migrations**

```sql
-- Daily pulse (brain #1)
CREATE TABLE IF NOT EXISTS daily_pulses (
    restaurant_id TEXT NOT NULL,
    pulse_date    DATE NOT NULL,
    content       JSONB NOT NULL,
    created_at    TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (restaurant_id, pulse_date)
);

-- Menu doctor reports (brain #2)
CREATE TABLE IF NOT EXISTS menu_doctor_reports (
    restaurant_id TEXT PRIMARY KEY,
    generated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    content       JSONB NOT NULL
);

-- Customer memory (brain #4)
CREATE TABLE IF NOT EXISTS customer_memory (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   TEXT NOT NULL,
    phone           TEXT NOT NULL,
    name            TEXT,
    visit_count     INT DEFAULT 0,
    last_visit_at   TIMESTAMPTZ,
    last_order_items JSONB DEFAULT '[]',
    fav_items       JSONB DEFAULT '[]',
    fav_categories  JSONB DEFAULT '[]',
    preferred_mood  TEXT,
    allergens       JSONB DEFAULT '[]',
    notes           TEXT,
    updated_at      TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, phone)
);
CREATE INDEX IF NOT EXISTS customer_memory_lookup ON customer_memory (restaurant_id, phone);

-- Inventory alerts (brain #5)
CREATE TABLE IF NOT EXISTS inventory_alerts (
    restaurant_id TEXT PRIMARY KEY,
    generated_at  TIMESTAMPTZ DEFAULT now(),
    alerts        JSONB DEFAULT '[]'
);

-- Customer churn scores (brain #6)
CREATE TABLE IF NOT EXISTS customer_scores (
    id                BIGSERIAL PRIMARY KEY,
    restaurant_id     TEXT NOT NULL,
    phone             TEXT NOT NULL,
    name              TEXT,
    segment           TEXT,
    order_count       INT DEFAULT 0,
    avg_gap_days      FLOAT,
    last_order_at     TIMESTAMPTZ,
    days_since_last   INT,
    churn_score       FLOAT,
    fav_item_name     TEXT,
    updated_at        TIMESTAMPTZ DEFAULT now(),
    UNIQUE(restaurant_id, phone)
);
CREATE INDEX IF NOT EXISTS customer_scores_restaurant ON customer_scores(restaurant_id, segment);

-- Prep predictions (brain #9)
CREATE TABLE IF NOT EXISTS prep_predictions (
    restaurant_id TEXT NOT NULL,
    pred_date     DATE NOT NULL,
    content       JSONB NOT NULL,
    generated_at  TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (restaurant_id, pred_date)
);

-- WhatsApp campaigns (brain #10)
CREATE TABLE IF NOT EXISTS whatsapp_campaigns (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   TEXT NOT NULL,
    campaign_type   TEXT NOT NULL DEFAULT 'churn_recovery',
    launched_at     TIMESTAMPTZ DEFAULT now(),
    total_sent      INT DEFAULT 0,
    total_returned  INT DEFAULT 0,
    status          TEXT DEFAULT 'sending',
    messages        JSONB DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS campaigns_restaurant ON whatsapp_campaigns(restaurant_id, launched_at DESC);

-- Brain audit log
CREATE TABLE IF NOT EXISTS brain_audit_log (
    id            BIGSERIAL PRIMARY KEY,
    restaurant_id TEXT,
    action_type   TEXT NOT NULL,
    pipeline      TEXT,
    model_used    TEXT,
    metadata      JSONB,
    created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_restaurant ON brain_audit_log(restaurant_id, created_at DESC);
```

- [ ] **Step 2: Verify tables created**

```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
```

Should show: `brain_audit_log`, `customer_memory`, `customer_scores`, `daily_pulses`, `inventory_alerts`, `menu_doctor_reports`, `prep_predictions`, `whatsapp_campaigns`.

---

## Task 8: Create systemd Service for Brain

- [ ] **Step 1: Create service file**

```bash
sudo nano /etc/systemd/system/restrobomb-brain.service
```

Paste this (adjust `User` and paths to match your server):

```ini
[Unit]
Description=RestroBomb Brain (Sling FastAPI)
After=network.target mongod.service
Wants=mongod.service

[Service]
Type=simple
User=root
WorkingDirectory=/var/www/restrobomb/sling-agentic-module
Environment="PATH=/var/www/restrobomb/sling-agentic-module/.venv-prod/bin"
ExecStart=/var/www/restrobomb/sling-agentic-module/.venv-prod/bin/uvicorn \
    src.app:app \
    --host 127.0.0.1 \
    --port 8080 \
    --workers 2 \
    --log-level info \
    --access-log
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=restrobomb-brain

# Security hardening
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

- [ ] **Step 2: Set correct ownership on the app directory**

```bash
sudo chown -R www-data:www-data /var/www/restrobomb/sling-agentic-module
```

- [ ] **Step 3: Enable and start the service**

```bash
sudo systemctl daemon-reload
sudo systemctl enable restrobomb-brain
sudo systemctl start restrobomb-brain
```

- [ ] **Step 4: Verify it's running**

```bash
sudo systemctl status restrobomb-brain
# Should show: Active: active (running)

# Check logs
sudo journalctl -u restrobomb-brain -n 50 --no-pager
# Look for: INFO: Application startup complete.
```

- [ ] **Step 5: Test brain health endpoint (internal only)**

```bash
curl http://127.0.0.1:8080/health
# Should return: {"status": "ok"} or similar
```

---

## Task 9: Restart Node.js + Verify Brain Connection

- [ ] **Step 1: Restart Node.js (PM2 or systemd)**

```bash
# If using PM2:
pm2 restart restrobomb-server
pm2 logs restrobomb-server --lines 20

# If using systemd:
sudo systemctl restart restrobomb-server
sudo journalctl -u restrobomb-server -n 20 --no-pager
```

- [ ] **Step 2: Test brain health via Node.js proxy**

```bash
# This calls Node.js which calls the brain internally
curl https://app.restrobomb.com/api/v1/brain/health
# Should return: {"status": "ok", ...}
```

- [ ] **Step 3: Test pulse generation for a real restaurant**

```bash
# Get a restaurant ID from MongoDB
mongosh tableos --eval "db.restaurants.findOne({}, {_id:1, name:1})"

# Call pulse generate
curl -X POST http://127.0.0.1:8080/brain/pulse/generate \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id": "69a9a9afd8c7faa0e4f76bf3"}'
```

Should return JSON with `order_count`, `revenue`, `highlights`, `summary`.

---

## Task 10: Configure WhatsApp Webhook

- [ ] **Step 1: Verify webhook endpoint is live**

```bash
curl "https://app.restrobomb.com/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=073fb5e9-4636-47cf-b41a-adcf7a88a58f&hub.challenge=test123"
# Should return: test123
```

- [ ] **Step 2: Configure in Meta Developer Console**

Go to Meta Developer Console → Your App → WhatsApp → Configuration → Webhooks:

| Field | Value |
|-------|-------|
| Callback URL | `https://app.restrobomb.com/api/v1/webhooks/whatsapp` |
| Verify Token | `rb-wh-2026-secret` (matches your `META_WA_VERIFY_TOKEN`) |
| Webhook fields | Check: **messages** |

Click **Verify and Save**.

- [ ] **Step 3: Test WhatsApp send**

```bash
# Quick test from server — sends to your own number
node -e "
import('./src/services/whatsapp.service.js').then(m => {
  m.sendWhatsApp('919702686521', 'Test from RestroBomb Brain 🧠').then(ok => console.log('sent:', ok));
});
" 2>/dev/null || node --input-type=module <<'EOF'
import { sendWhatsApp } from '/var/www/restrobomb/server/src/services/whatsapp.service.js';
sendWhatsApp('919702686521', 'Test from RestroBomb Brain 🧠').then(ok => console.log('sent:', ok));
EOF
```

---

## Task 11: Build and Deploy Client

- [ ] **Step 1: Build dashboard client**

```bash
cd /var/www/restrobomb/client
npm install
npm run build
# Output goes to dist/ which Nginx serves
```

- [ ] **Step 2: Build customer PWA**

```bash
cd /var/www/restrobomb/customer-pwa
npm install
npm run build
```

- [ ] **Step 3: Verify nginx serves latest build**

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -I https://app.restrobomb.com
# Should return 200
```

---

## Task 12: Update Nginx Config for Brain (Optional — for monitoring only)

The brain does NOT need a public nginx entry — it's internal. But if you want a private health check endpoint for monitoring tools, skip this task.

**No nginx changes needed. Brain stays at 127.0.0.1:8080.**

---

## Task 13: Set Up Auto-Deploy Script (Optional but Recommended)

- [ ] **Step 1: Create deploy script**

```bash
sudo nano /var/www/restrobomb/deploy.sh
```

```bash
#!/bin/bash
set -e
cd /var/www/restrobomb

echo "=== Pulling latest code ==="
git pull origin restrobomb-x-atikan-brain

echo "=== Installing Node.js dependencies ==="
cd server && npm install --production && cd ..

echo "=== Building client ==="
cd client && npm install && npm run build && cd ..

echo "=== Building customer PWA ==="
cd customer-pwa && npm install && npm run build && cd ..

echo "=== Installing Python dependencies ==="
cd sling-agentic-module
source .venv-prod/bin/activate
pip install -r requirements.txt --quiet
deactivate
cd ..

echo "=== Restarting services ==="
sudo systemctl restart restrobomb-brain
sleep 3
sudo systemctl status restrobomb-brain --no-pager | head -5

pm2 restart restrobomb-server   # or: sudo systemctl restart restrobomb-server

echo "=== Deploy complete ==="
curl -s http://127.0.0.1:8080/health && echo " brain: ok"
curl -s http://127.0.0.1:5000/api/v1/health && echo " node: ok"
```

```bash
chmod +x /var/www/restrobomb/deploy.sh
```

Future deploys: just run `./deploy.sh`

---

## Smoke Test Checklist

After everything is deployed, verify each of these:

- [ ] `curl https://app.restrobomb.com/api/v1/health` → `{"status":"ok","db":"connected"}`
- [ ] `curl https://app.restrobomb.com/api/v1/brain/health` → brain status ok
- [ ] `curl http://127.0.0.1:8080/brain/pulse/generate -X POST -H 'Content-Type:application/json' -d '{"restaurant_id":"<ID>"}'` → pulse JSON
- [ ] WhatsApp webhook verify → returns challenge ✅
- [ ] WhatsApp test message sends to your number ✅
- [ ] `sudo systemctl status restrobomb-brain` → `active (running)` ✅
- [ ] Server reboot test: `sudo reboot` → both services come back up automatically ✅

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Brain won't start | `journalctl -u restrobomb-brain -n 50` — check for missing env vars or import errors |
| `ModuleNotFoundError` | `source .venv-prod/bin/activate && pip install -r requirements.txt` |
| Brain can't connect to MongoDB | Verify `MONGODB_URI` in `.env` matches Node.js `.env` exactly |
| Brain can't connect to Supabase | Verify `DATABASE_URL` — use Session mode pooler URL (port 6543), not Transaction mode |
| WhatsApp webhook 403 | Verify `META_WA_VERIFY_TOKEN` in Node.js `.env` matches what you entered in Meta console |
| WhatsApp messages fail | Check `META_WA_TOKEN` is a permanent System User token, not a temporary page token |
| Nginx serves old build | `cd client && npm run build` then `sudo systemctl reload nginx` |
| Permission denied on .venv-prod | `sudo chown -R www-data:www-data sling-agentic-module/` |
