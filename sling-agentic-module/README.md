# RestroBomb Brain — Sling Agentic Module

AI brain microservice for RestroBomb. Runs at `127.0.0.1:8080` (internal only). Node.js proxies all requests.

## Chunk 1 Setup

1. **Supabase:** Create a project, run the migration:
   ```bash
   cd supabase
   supabase db push   # or execute migrations/00001_create_brain_tables.sql manually
   ```

2. **Environment:** Copy `.env.example` to `.env` and set:
   - `DATABASE_URL` — Supabase PostgreSQL (connection pooler URL)
   - `MONGODB_URI` — Same as RestroBomb server
   - `ANTHROPIC_API_KEY` — For LLM features

3. **Install deps:**
   ```bash
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```

4. **Run:**
   ```bash
   .venv/bin/uvicorn src.app:app --host 127.0.0.1 --port 8080
   ```

5. **Verify:** From Node.js server (with `BRAIN_URL` in `.env`):
   - `curl http://localhost:5000/api/v1/brain/health` → `{"status":"ok","service":"sling-brain"}`
   - Or `brain.health()` from server code
