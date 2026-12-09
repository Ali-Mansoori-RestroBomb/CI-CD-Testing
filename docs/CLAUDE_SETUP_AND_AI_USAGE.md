# Claude setup and AI usage

This document describes how Claude (Anthropic) is set up in RestroBomb and how AI is used across the product.

---

## 1. Setup

### 1.1 API key

The server uses the **Anthropic API** for all AI features. You must provide an API key via environment variables.

**Supported env vars (checked in this order):**

- `ANTHROPIC_API_KEY` — preferred (official name)
- `CLAUDE_API_KEY` — fallback alias

**Where to set:**

- **Local:** In `server/.env` (do not commit this file).
- **Production:** Set in your host’s environment (e.g. Railway, Render, Vercel, or your server’s env).

**Example `server/.env`:**

```env
# At least one of these (Anthropic API key from https://console.anthropic.com)
ANTHROPIC_API_KEY=sk-ant-api03-...
# or
CLAUDE_API_KEY=sk-ant-api03-...
```

**Getting a key:**

1. Go to [Anthropic Console](https://console.anthropic.com).
2. Sign up or log in.
3. Create an API key and copy it.
4. Put it in `ANTHROPIC_API_KEY` or `CLAUDE_API_KEY` in `server/.env`.

### 1.2 Dependency

The server already depends on the official SDK:

- **Package:** `@anthropic-ai/sdk` (see `server/package.json`).
- **Usage:** `import Anthropic from '@anthropic-ai/sdk';` then `new Anthropic({ apiKey })`.

No extra setup is required beyond installing server dependencies (`npm install` in `server/`).

### 1.3 Optional: model override

The app currently uses a **fixed model** in code: `claude-3-5-sonnet-20241022`.  
`server/.env.example` mentions `CLAUDE_MODEL`; the code does **not** read it yet. To use a different model you would need to add something like:

```js
const model = process.env.CLAUDE_MODEL || 'claude-3-5-sonnet-20241022';
// then pass `model` into anthropic.messages.create({ model, ... })
```

---

## 2. Where AI is used

There are **three** places that call Claude:

1. **Mood suggestions** (customer PWA)
2. **Menu Chat** (customer PWA)
3. **Monday digest / Business Analyst** (owner dashboard)

All run on the **server**; the client/PWA only call your REST API. No API key is exposed to the browser.

---

## 3. Mood suggestions (AI Mood Engine)

**Purpose:** Before seeing the full menu, the customer picks a mood. Claude suggests 3–4 dishes that match that mood.

**Flow:**

1. Customer selects a mood (e.g. “Light & easy”, “Comfort food”) on the PWA.
2. PWA calls: `POST /api/public/restaurants/:restaurantId/mood` with `{ mood: "light_easy" }`.
3. Server (`public.controller.js` → `getMoodSuggestions`):
   - Loads restaurant and menu (id, name, category, description, price, imageUrl).
   - If no API key: returns a simple fallback (first 4 items, generic reason).
   - If API key present: builds a text menu, calls Claude with a **single user message** (no system prompt) asking for a JSON array of 3–4 objects: `menuItemId`, `reason`.
   - Parses the first `[...]` in the reply, validates `menuItemId` against the menu, and returns `{ suggestions: [{ menuItemId, name, price, imageUrl, reason }, ...] }`.
4. PWA shows the suggestions; customer can add to cart or open full menu.

**Claude call:**

- **API:** `anthropic.messages.create()`
- **Model:** `claude-3-5-sonnet-20241022`
- **Input:** One user message containing the mood and the menu (one line per item with id, name, category, description). Instruction: respond with **only** a JSON array of 3–4 objects with `menuItemId` and `reason`.
- **Output:** Plain text; server extracts JSON with a regex and validates IDs.
- **Caching:** Results cached per `restaurantId:mood` for 2 minutes to reduce API calls.
- **Rate limit:** 10 mood requests per restaurant per 60 seconds.

**If key is missing:** Fallback suggestions (first 4 items, “Featured for your mood”) are returned so the flow still works.

---

## 4. Menu Chat (AI Menu Chat)

**Purpose:** Customer can ask natural-language questions about the menu (allergens, spice, recommendations, etc.). Claude answers using only the restaurant’s menu and can suggest dishes; optional upselling based on current cart.

**Flow:**

1. Customer opens the chat drawer on the menu page and sends a message.
2. PWA calls: `POST /api/public/restaurants/:restaurantId/menu-chat` with `{ message: "...", cartItemNames: ["Item A", "Item B"] }` (cart optional).
3. Server (`public.controller.js` → `menuChat`):
   - Loads restaurant and menu with **rich fields**: name, category, description, **ingredients, allergens, tasteProfile**, spiceLevel, isVeg, avgRating, reviewCount.
   - Builds a **menu summary** string (one line per item with all these fields when present).
   - Builds **cart context** from `cartItemNames`: “The customer currently has in cart: … When relevant, suggest complementary drinks, sides, or desserts.”
   - If no API key: returns a fixed message: “Suggestions are temporarily unavailable. Try browsing the menu by category.”
   - If API key present: calls Claude with a **system prompt** + one **user message** (the customer’s question).
4. System prompt tells Claude to:
   - Act as a helpful assistant for that restaurant.
   - Only suggest dishes from the provided menu.
   - Be brief and friendly.
   - **Respond in the same language the customer wrote in** (e.g. Hindi, Tamil, Telugu, English).
   - Use **ingredients, allergens, tasteProfile** to answer accurately.
   - If recommending, suggest 1–3 dishes and at the end add a line: `SUGGESTED_IDS: id1,id2,id3` (exact menu item `_id`s).
   - If cart context is present, suggest complementary drinks/sides/desserts when relevant.
5. Server strips the `SUGGESTED_IDS:` line from the reply, parses the IDs, validates them against the menu, and returns `{ reply, suggestedItemIds }`.
6. PWA shows the reply and can open the first suggested item in the item sheet.

**Claude call:**

- **API:** `anthropic.messages.create()`
- **Model:** `claude-3-5-sonnet-20241022`
- **System prompt:** Restaurant name, “only suggest from menu”, language matching, ingredients/allergens/taste, optional cart context, menu summary (full text).
- **User message:** The customer’s message only.
- **Output:** Plain text; server parses `SUGGESTED_IDS: ...` and validates IDs.
- **Rate limit:** 10 menu-chat requests per restaurant per 60 seconds.

**If key is missing:** User sees the “Suggestions are temporarily unavailable” message.

---

## 5. Monday digest (AI Business Analyst)

**Purpose:** Every Monday at 8 AM (Asia/Kolkata), the server generates a short “Monday Briefing” for each restaurant on a plan that includes digest. Claude gets last 7 days of orders + reviews and returns a structured briefing (Observation, Analysis, Recommended action, Expected lift).

**Flow:**

1. **Cron** (`cron.service.js`): Weekly job runs Monday 8 AM Asia/Kolkata; for each restaurant with `digest` plan feature, calls `generateAndSaveDigest(restaurantId)`.
2. **Digest service** (`digest.service.js`):
   - Fetches last 7 days of completed orders and approved reviews.
   - Computes: total revenue, order count, top dishes by revenue, low performers (< 3 orders), review highlights.
   - Builds a short **summary text** (restaurant name, orders, revenue, top dishes, low performers, review highlights).
   - If no API key: returns `{ rawText: fallbackText, briefing: null }` (fallback is a one-line summary).
   - If API key present: calls Claude with **one user message** containing instructions and the summary.
3. **Prompt:** Asks Claude to act as an analyst and produce a **structured Monday Briefing** with exactly these section headers and content under each:
   - **OBSERVATION** (e.g. “Paneer Tikka sales dropped 15%…”)
   - **AI ANALYSIS** (e.g. “It’s currently buried on page 3…”)
   - **RECOMMENDED ACTION** (e.g. “Move Paneer Tikka to Chef’s Special for 3 days.”)
   - **EXPECTED LIFT** (e.g. “+₹5,000 Revenue”)
4. Server **parses** the reply by splitting on section headers and builds a `briefing` object: `{ observation, analysis, action, expectedLift }`.
5. **Save:** `Restaurant` is updated with `digestLastText` (full raw text), `digestLastAt` (timestamp), and if parsing succeeded, `digestLastBriefing` (the four fields).
6. **Dashboard** (`Dashboard.jsx`): If `restaurant.digestLastBriefing` exists, the owner sees a “Monday Briefing” card with the four sections; otherwise the old plain `digestLastText` card is shown.

**Claude call:**

- **API:** `anthropic.messages.create()`
- **Model:** `claude-3-5-sonnet-20241022`
- **Input:** Single user message with the instruction and the 7-day summary text.
- **Output:** Plain text with section headers; server parses into sections and builds `briefing`.
- **Errors:** On API or parse error, digest service returns fallback text and `briefing: null`; only `digestLastText` and `digestLastAt` are saved.

**If key is missing:** Digest still runs; briefing is fallback text only, no structured briefing.

---

## 6. Summary table

| Feature           | Entry point                    | When it runs           | Needs API key? | If no key                          |
|------------------|--------------------------------|------------------------|----------------|-------------------------------------|
| Mood suggestions | `POST .../mood`               | On customer mood click | Optional       | Fallback: first 4 items              |
| Menu Chat        | `POST .../menu-chat`          | On each chat message   | Yes for AI     | “Suggestions temporarily unavailable” |
| Monday digest    | Cron (Mon 8 AM)               | Weekly per restaurant  | Optional       | Fallback text only, no briefing     |

---

## 7. Cost control and caching

To keep API usage and cost predictable, the server uses caches and optional limits:

- **Menu chat response cache:** Identical requests (same restaurant, menu version, normalized message, cart, mood context) are served from an in-memory cache for 30 minutes (configurable via `MENU_CHAT_CACHE_TTL_MS`). At most 100 entries per restaurant are kept; oldest are evicted when over limit.
- **Mood:** Preset moods use DB-stored daily presets (and a short in-memory cache). Custom mood text is cached for 30 minutes with a normalized key (`MOOD_CUSTOM_CACHE_TTL_MS`). Preset in-memory cache remains 2 minutes.
- **Digest:** Claude is not called when the last 7 days have fewer than 5 orders (`DIGEST_MIN_ORDERS`). If a digest was already generated for the same calendar day (restaurant timezone), the cron skips regeneration.
- **Daily budget (optional):** Set `CLAUDE_DAILY_MAX_CALLS` to a positive number to cap total Claude API calls per UTC day. When the cap is reached, mood and menu chat return fallbacks and digest returns fallback text. Counter resets at midnight UTC; in-memory only (resets on process restart).

| Env var | Default | Purpose |
|--------|---------|---------|
| `MENU_CHAT_CACHE_TTL_MS` | 1800000 (30 min) | Menu chat response cache TTL |
| `MOOD_CUSTOM_CACHE_TTL_MS` | 1800000 (30 min) | Custom mood in-memory cache TTL |
| `DIGEST_MIN_ORDERS` | 5 | Minimum orders in last 7 days to call Claude for digest |
| `CLAUDE_DAILY_MAX_CALLS` | (none) | Optional daily cap; omit for no cap |

---

## 8. Security and best practices

- **Key storage:** Never commit `ANTHROPIC_API_KEY` or `CLAUDE_API_KEY`; use `server/.env` locally and env vars in production.
- **Key usage:** Only the server uses the key; the PWA and client never see it.
- **Rate limits:** Mood and menu-chat are rate-limited per restaurant (10/min) to avoid abuse and control cost.
- **Caching:** Menu chat and mood use response caches to reduce duplicate API calls; digest skips when data is thin or already generated today.
- **Errors:** Digest and mood degrade gracefully when the key is missing or Claude errors; menu chat returns a user-friendly message. When the optional daily cap is set and exceeded, all features return fallbacks.

---

## 9. Files reference

| What                | File |
|---------------------|------|
| Mood + Menu Chat    | `server/src/controllers/public.controller.js` |
| Digest logic        | `server/src/services/digest.service.js` |
| Digest cron          | `server/src/services/cron.service.js` |
| Digest on Dashboard | `client/src/pages/owner/Dashboard.jsx` |
| Menu chat API call  | `customer-pwa/src/api.js` (`menuChat`) |
| Menu chat UI        | `customer-pwa/src/MenuPage.jsx` / menu chat drawer |
| Env example         | `server/.env.example` |
| Budget / cost cap   | `server/src/services/claudeBudget.js` |
