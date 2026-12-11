# Testing on Production

Guide for running E2E tests or manual test cases against your production environment.

---

## Important: Production Data

**Automated E2E tests create real data:**
- New restaurant with owner account
- Tables, menu items, staff
- Orders, table sessions

Use one of these approaches:

| Approach | Use case | Data impact |
|----------|----------|-------------|
| **Manual testing** | Verify production flows | You control what you create; can use existing restaurant |
| **Automated E2E** | Full smoke test after deploy | Creates test restaurant + orders; plan cleanup |

---

## Option 1: Manual Testing (Recommended for Production)

Use the manual test case documents without running Playwright. Point your browser at production URLs.

1. **Set your production URLs:**
   - Dashboard: `https://app.restrobomb.com` (or your domain)
   - Customer PWA: `https://order.restrobomb.com` (or your domain)
   - Fleet PWA: `https://fleet.restrobomb.com` (if applicable)

2. **Use existing test data:**
   - Create a dedicated "E2E Test" restaurant in production (or use a sandbox tenant)
   - Note owner email, password, restaurant ID for reuse
   - Follow **`TEST-CASES-FULL-PROJECT.md`** and **`TEST-CASES-PRICING-PLAN-GATING.md`**

3. **Superadmin access:**
   - Log in at `https://app.restrobomb.com/superadmin/login`
   - Use production superadmin credentials

---

## Option 2: Automated E2E Against Production

If you want to run Playwright against production:

### 1. Create production env file

```bash
cp e2e/.env.e2e.example e2e/.env.e2e.production
```

Edit `e2e/.env.e2e.production`:

```env
# Production URLs - replace with your actual domains
E2E_BASE_URL_DASHBOARD=https://app.restrobomb.com
E2E_BASE_URL_PWA=https://order.restrobomb.com
E2E_API_BASE_URL=https://api.restrobomb.com

# Superadmin credentials (must match production)
E2E_SUPERADMIN_USERNAME=your_superadmin_username
E2E_SUPERADMIN_PASSWORD=your_superadmin_password
```

### 2. CORS

Production server must allow your test runner’s origin. If tests run locally, `localhost` may need to be in CORS. For CI, the CI origin may need to be added to `CLIENT_URL` / `PWA_URL` or `PWA_DOMAIN`.

### 3. Run with production env

```bash
cd e2e
cp .env.e2e.production .env.e2e
npm test
```

Or load without overwriting local config:

```bash
cd e2e
E2E_BASE_URL_DASHBOARD=https://app.restrobomb.com \
E2E_BASE_URL_PWA=https://order.restrobomb.com \
E2E_API_BASE_URL=https://api.restrobomb.com \
E2E_SUPERADMIN_USERNAME=xxx \
E2E_SUPERADMIN_PASSWORD=xxx \
npm test
```

### 4. What the automated test does on production

- Creates restaurant: `E2E Restaurant {timestamp}`
- Owner email: `e2e-owner-{timestamp}@test.com`
- Adds 1 table, 1 menu item, Manager, Kitchen staff
- Places 1 order, updates status, closes session

### 5. Cleanup

After automated tests, you can:

- Delete the test restaurant from Superadmin
- Or add a `--cleanup` or post-test script to remove `E2E Restaurant *` restaurants

---

## Option 3: Staging (Best Practice)

Prefer a **staging** environment that mirrors production:

- Same config as production
- Separate DB (or tenant)
- Safe for automated runs and data creation

Use staging URLs in `.env.e2e`:

```env
E2E_BASE_URL_DASHBOARD=https://app-staging.restrobomb.com
E2E_BASE_URL_PWA=https://order-staging.restrobomb.com
E2E_API_BASE_URL=https://api-staging.restrobomb.com
```

---

## Checklist Before Production Testing

- [ ] Superadmin credentials verified
- [ ] CORS allows test origin (if using Playwright)
- [ ] Plan for cleanup if running automated tests
- [ ] SMTP: test restaurant creation may send emails; use a test inbox
- [ ] Do not use production for destructive or high-volume tests
