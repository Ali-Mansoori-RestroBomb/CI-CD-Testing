
Step-by-step setup:

---

## Step 1: Run Supabase migrations

### Option A: Supabase CLI

1. **Install Supabase CLI** (if needed):
   ```bash
   npm install -g supabase
   ```
   Or: `brew install supabase/tap/supabase` (macOS)

2. **Link your project:**
   ```bash
   cd /Users/dashdub/Documents/SaaS/restrobomb/sling-agentic-module
   supabase link --project-ref YOUR_PROJECT_REF
   ```
   - `YOUR_PROJECT_REF` is in your project URL:  
     `https://app.supabase.com/project/YOUR_PROJECT_REF`  
   - Or: Dashboard → Project Settings → General → Reference ID

3. **Apply migrations:**
   ```bash
   supabase db push
   ```
   - If asked, log in to Supabase.

4. **Confirm:** In Supabase Dashboard → Table Editor, you should see 13 tables (`customer_profiles`, `restaurant_intelligence`, etc.).

---

### Option B: Supabase SQL Editor (no CLI)

1. Open [Supabase Dashboard](https://app.supabase.com).
2. Select your project.
3. Go to **SQL Editor**.
4. Copy the contents of:
   ```
   sling-agentic-module/supabase/migrations/00001_create_brain_tables.sql
   ```
5. Paste into a new query and click **Run**.
6. Confirm: Table Editor should show all new tables.

---

## Step 2: Set env vars

### A. Add `BRAIN_URL` to `server/.env`

Add (or uncomment):
```
BRAIN_URL=http://127.0.0.1:8000
```

If you copy from `server/.env.example`:
```bash
# Uncomment or add:
BRAIN_URL=http://127.0.0.1:8000
```

### B. Create `sling-agentic-module/.env`

From the example:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/sling-agentic-module
cp .env.example .env
```

Edit `.env` and set:

1. **DATABASE_URL** – Supabase PostgreSQL pooler URL:
   - Dashboard → Project Settings → Database
   - "Connection string" → URI
   - Use the **“Transaction pooler”** URI (port `6543` for pooled connections).

2. **MONGODB_URI** – Same as RestroBomb, e.g.:
   ```
   MONGODB_URI=mongodb://localhost:27017/tableos
   ```

3. **ANTHROPIC_API_KEY** – From [Anthropic Console](https://console.anthropic.com) → API Keys.

Minimal `.env`:
```
DATABASE_URL=postgresql://postgres.YOUR_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
MONGODB_URI=mongodb://localhost:27017/tableos
ANTHROPIC_API_KEY=sk-ant-api03-...
```

**DATABASE_URL troubleshooting:**
- **"missing = after..." or "failed to resolve host 'postgres'"** — Usually a bad URL. Check:
  1. Scheme is `postgresql://` (not `ppostgresql` or `postgres://`).
  2. Password with `/`, `!`, `@`, `#` must be URL-encoded. Encode with:
     `python3 -c "import urllib.parse; print(urllib.parse.quote('YOUR_PASSWORD', safe=''))"`
  3. Pooler format: `postgresql://postgres.PROJECT_REF:ENCODED_PASSWORD@REGION.pooler.supabase.com:6543/postgres`
  4. Get the pooler URL from Supabase Dashboard → Settings → Database (use Transaction or Session pooler).

---

## Step 3: Start the brain service

1. **Ensure Python deps are installed:**
   ```bash
   cd /Users/dashdub/Documents/SaaS/restrobomb/sling-agentic-module
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```

2. **Start the brain:**
   ```bash
   cd /Users/dashdub/Documents/SaaS/restrobomb/sling-agentic-module
   .venv/bin/uvicorn src.app:app --host 127.0.0.1 --port 8080
   ```

   Leave this terminal running. You should see something like:
   ```
   INFO:     Uvicorn running on http://127.0.0.1:8080
   INFO:     Application startup complete.
   ```

---

## Step 4: Verify

### A. Direct brain check
```bash
curl http://127.0.0.1:8080/brain/health
```
Expected: `{"status":"ok","service":"atikan-brain"}` (or similar).

### B. Via Node.js (full stack)

1. Start the Node.js server in another terminal:
   ```bash
   cd /Users/dashdub/Documents/SaaS/restrobomb/server
   npm run dev
   ```

2. With both brain and server running:
   ```bash
   curl http://localhost:5000/api/v1/brain/health
   ```
   Expected: `{"status":"ok","service":"atikan-brain"}` (or similar).

3. If you get `503` or `status: "unavailable"`:
   - Ensure the brain service is running on port 8000.
   - Ensure `BRAIN_URL=http://127.0.0.1:8000` is in `server/.env`.

---

## Checklist

| Step | Action | Status |
|------|--------|--------|
| 1 | Run Supabase migration (CLI or SQL Editor) | [ ] |
| 2a | Add `BRAIN_URL` to `server/.env` | [ ] |
| 2b | Create `sling-agentic-module/.env` with DATABASE_URL, MONGODB_URI, ANTHROPIC_API_KEY | [ ] |
| 3 | Start brain: `uvicorn src.app:app --host 127.0.0.1 --port 8080` | [ ] |
| 4 | Verify: `curl http://localhost:5000/api/v1/brain/health` (with both servers running) | [ ] |