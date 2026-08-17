# Marketing Kit — API Reference & Test Steps

Dev base URL used below: `http://localhost:8001/api/v1` (worktree server on the `restrobomb_test` DB).
Prod base: `https://api.restrobomb.com/api/v1`.

Demo restaurant: `6a57dde112cca5c7cdb5fe80` (owner `mk-demo@restrobomb.com` / `mk-demo-1234`).

---

## 1. Public APIs (no auth — what the customer's phone calls)

Rate limits: global public limiter + per-route limits noted below. All are plan-gated: 403 unless the restaurant's plan includes `marketingKit`.

| Endpoint | What it does |
|---|---|
| `GET /public/restaurants/:rid/marketing/config` | Menu page + review flow bootstrap: name, instagram, follow reward, theme, accent, today's special |
| `POST /public/restaurants/:rid/marketing/scan` | Records a QR scan; upserts the customer (phone) + WhatsApp opt-in. Body: `{ phone?, name?, surface: 'review'\|'menu', whatsappOptIn? }` |
| `POST /public/restaurants/:rid/marketing/review/generate` | AI review variants. Body: `{ aspects: ['food'\|'service'\|'ambience'], dishIds?, freeText?, phone?, name?, whatsappOptIn? }`. **5/hr/IP**, per-restaurant daily cap, Claude budget cap. Returns `{ reviewId, variants[2], offerGoogle, googleReviewUrl, instagramHandle, customerId }` |
| `POST /public/restaurants/:rid/marketing/review/:reviewId/submit` | Stores the chosen text + google click. Body: `{ selectedText?, googleClicked? }` |
| `POST /public/restaurants/:rid/marketing/follow/claim` | Instagram-follow voucher, one per phone. Body: `{ phone, name? }` → `{ code, rewardText, expiresAt }`. 409 on re-claim. **5/min/IP** |
| `GET /public/restaurants/:rid/marketing/vouchers?phone=` | Active vouchers for a phone |

### Test steps (copy-paste)

```bash
RID=6a57dde112cca5c7cdb5fe80
BASE=http://localhost:8001/api/v1

# 1. Config
curl -s $BASE/public/restaurants/$RID/marketing/config | python3 -m json.tool

# 2. Scan (captures customer + opt-in)
curl -s -X POST $BASE/public/restaurants/$RID/marketing/scan \
  -H 'Content-Type: application/json' \
  -d '{"phone":"9876512345","name":"Test Customer","surface":"review","whatsappOptIn":true}'

# 3. Generate AI review (real Claude call — costs paisas)
curl -s -X POST $BASE/public/restaurants/$RID/marketing/review/generate \
  -H 'Content-Type: application/json' \
  -d '{"aspects":["food","service"],"phone":"9876512345","name":"Test Customer"}' | python3 -m json.tool
# note the reviewId in the response

# 4. Submit the chosen review
curl -s -X POST $BASE/public/restaurants/$RID/marketing/review/<REVIEW_ID>/submit \
  -H 'Content-Type: application/json' \
  -d '{"selectedText":"Mast tha!","googleClicked":true}'

# 5. Claim follow reward (once per phone; run twice to see the 409)
curl -s -X POST $BASE/public/restaurants/$RID/marketing/follow/claim \
  -H 'Content-Type: application/json' -d '{"phone":"9876512345"}'

# 6. List vouchers
curl -s "$BASE/public/restaurants/$RID/marketing/vouchers?phone=9876512345"
```

---

## 2. Owner APIs (cookie auth: owner/manager login; Redeem also cashier/supervisor)

All require `requireActivePlan` + `requirePlanFeature('marketingKit')`.

| Endpoint | What it does |
|---|---|
| `GET /restaurants/:rid/marketing/stats` | Home dashboard: today/week scans, reviews, google clicks; totals; google snapshot; QR links |
| `GET /restaurants/:rid/marketing/qr-pdf` | Print-ready 2-page QR PDF (review + menu) |
| `GET /restaurants/:rid/marketing/reviews?page=` | Internal review feed + stored Google reviews |
| `POST /restaurants/:rid/marketing/reviews/reply-draft` | AI owner-reply drafts. Body: `{ reviewText, rating?, authorName? }` → `{ replies[2] }` |
| `GET /restaurants/:rid/marketing/vouchers/:code` | Voucher lookup (accepts `XXX-YYY` format) |
| `POST /restaurants/:rid/marketing/vouchers/:code/redeem` | Atomic redeem; 404 unknown, 409 used/expired |
| `PATCH /restaurants/:rid/marketing/settings` | Whitelisted keys: googleReviewUrl, googlePlaceId, instagramHandle, followRewardEnabled, followRewardText, dailyGoogleTarget, reviewDailyCap, menuTheme (`lively\|royal\|fresh`), menuAccent (`#RRGGBB`) |
| `PUT /restaurants/:rid/marketing/special` | Body `{ text }` (empty clears) |
| `POST /restaurants/:rid/marketing/google/refresh` | Places API fetch → upsert into linked FinderRestaurant (503 until `GOOGLE_PLACES_API_KEY` set; 400 without a Place ID) |
| `POST /restaurants/:rid/marketing/upgrade-request` | Creates a sales Lead (`source: 'upgrade_request'`) |

### Test steps

```bash
# Login once, save the cookie jar (owner creds; role tab = Owner)
curl -s -c /tmp/mk.jar -X POST $BASE/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"mk-demo@restrobomb.com","password":"mk-demo-1234","role":"owner"}' | head -c 200

# Stats
curl -s -b /tmp/mk.jar $BASE/restaurants/$RID/marketing/stats | python3 -m json.tool

# QR PDF
curl -s -b /tmp/mk.jar $BASE/restaurants/$RID/marketing/qr-pdf -o /tmp/my-qrs.pdf && open /tmp/my-qrs.pdf

# AI reply draft
curl -s -b /tmp/mk.jar -X POST $BASE/restaurants/$RID/marketing/reviews/reply-draft \
  -H 'Content-Type: application/json' \
  -d '{"reviewText":"Chai thandi thi aur service slow","rating":2,"authorName":"Rahul"}' | python3 -m json.tool

# Redeem a voucher (code from the public claim step)
curl -s -b /tmp/mk.jar -X POST $BASE/restaurants/$RID/marketing/vouchers/<CODE>/redeem

# Change theme + brand colour
curl -s -b /tmp/mk.jar -X PATCH $BASE/restaurants/$RID/marketing/settings \
  -H 'Content-Type: application/json' -d '{"menuTheme":"royal","menuAccent":"#00897B"}'

# Today's special
curl -s -b /tmp/mk.jar -X PUT $BASE/restaurants/$RID/marketing/special \
  -H 'Content-Type: application/json' -d '{"text":"Filter coffee + banana bread @ 129"}'
```

---

## 3. Superadmin APIs (cookie auth: superadmin login, `requirePermission('restaurants')`)

| Endpoint | What it does |
|---|---|
| `POST /superadmin/marketing-kits` | Provision a kit: creates restaurant (tier `marketing`, active 1 year), settings, credentials email. Body: `{ owner: {name,email,phone}, restaurant: {name, city?, area?, googleReviewUrl?, googlePlaceId?, instagramHandle?, followRewardText?} }` → restaurant + reviewUrl/menuUrl + temporaryPassword when SMTP unset. 409 duplicate email |
| `GET /superadmin/marketing-kits/:rid/readiness` | Ship checklist: menuSeeded (+count), googleLinked, placeIdSet, instagramSet, followRewardSet, ownerPhoneSet |
| `GET /superadmin/marketing-kits/:rid/qr-pdfs` | Same 2-page print PDF, superadmin-side |

### Test steps

```bash
# Login (username/password from server/.env SUPERADMIN_*)
curl -s -c /tmp/sa.jar -X POST $BASE/superadmin/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin@admin.com","password":"<SUPERADMIN_PASSWORD>"}' | head -c 200

# Create a kit
curl -s -b /tmp/sa.jar -X POST $BASE/superadmin/marketing-kits \
  -H 'Content-Type: application/json' \
  -d '{"owner":{"name":"Test Owner","email":"kit-api-test@example.com","phone":"9876500999"},
       "restaurant":{"name":"API Test Chai House","city":"Mumbai","area":"Andheri West",
       "instagramHandle":"apitestchai","followRewardText":"Free biscoot"}}' | python3 -m json.tool
# → note restaurant._id and temporaryPassword

# Readiness
curl -s -b /tmp/sa.jar $BASE/superadmin/marketing-kits/<NEW_RID>/readiness | python3 -m json.tool

# QR PDF
curl -s -b /tmp/sa.jar $BASE/superadmin/marketing-kits/<NEW_RID>/qr-pdfs -o /tmp/kit-qrs.pdf && open /tmp/kit-qrs.pdf
```

---

## 4. Preview URLs (no auth, handy in pitches)

- `/menu/:rid?theme=lively|royal|fresh` — theme preview without saving
- `/menu/:rid?accent=E23744` — brand colour preview (combinable with theme)
- `/menu-themes-demo.html?rid=<id>` — all three themes side-by-side in phone frames
- `/rev/:rid` — the review flow (T-stand QR target)

## 5. Automations (no API call needed)

- **Weekly WhatsApp report** — cron Mon 08:00 IST → active `marketing`-tier owners via the platform WhatsApp number
- **Low-star alert** — fires during `google/refresh` when a new ≤3-star review appears
- **Daily Google target** — `offerGoogle` flips false automatically once the day's target is met (IST midnight reset)
