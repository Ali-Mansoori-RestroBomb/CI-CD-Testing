# Mood AI – PWA Screens & Related Features (Study)

## Overview

**Mood AI** is a plan-gated feature (Growth and above) that asks the customer “What’s your vibe?” and returns AI-powered menu suggestions. It appears as a step in the session onboarding (after “Who’s dining?”) and can also be used from the main menu via mood chips and from the “Ask the menu” chat.

---

## 1. User flow (session onboarding)

When the restaurant has `moodEnabled` (from plan), the PWA runs a 3-step cinematic flow:

```
Who's dining?  →  What's your vibe? (Mood)  →  Picked for you (Suggestions)  →  Full menu
```

- **Entry:** After table/delivery session is started and menu is loaded, if `isFreshSessionEntry()` the layout shows **Who’s dining** (whoDining). After the user continues or skips, if `menu?.moodEnabled` then `view` is set to **mood**; otherwise the user goes straight to **menu**.
- **Mood step:** User picks a preset mood or types a custom mood (or skips). The app calls `getMoodSuggestions(restaurantId, { mood } | { customMood })` and then sets `view` to **suggestions** with the returned list.
- **Suggestions step:** User sees “Picked for you” (or “Perfect for &lt;mood&gt;”) with horizontal cards; they can add to cart, ask for more ideas (opens menu chat), or go to full menu.
- **Full menu:** Normal tabbed layout (Menu / Orders / Cart / More) with the full menu.

Flow logic lives in:

- [customer-pwa/src/layouts/CustomerSessionLayout.jsx](customer-pwa/src/layouts/CustomerSessionLayout.jsx) – table session (whoDining → mood → suggestions → menu).
- [customer-pwa/src/MenuPage.jsx](customer-pwa/src/MenuPage.jsx) – same mood/suggestions flow when used as a standalone menu page (e.g. delivery).

---

## 2. PWA screens and components

### 2.1 Mood selection (Step 2)

Two variants exist; the **cinematic** one is used in the onboarding flow.

| Component | File | When used |
|-----------|------|-----------|
| **MoodView** | [MoodView.jsx](customer-pwa/src/components/menu/MoodView.jsx) | Simpler, non-cinematic (e.g. if ever switched by feature flag). |
| **CinematicMoodView** | [CinematicMoodView.jsx](customer-pwa/src/components/menu/CinematicMoodView.jsx) | Default in layout: full-screen, step 2 of 3, grid of mood cards. |

**CinematicMoodView:**

- Progress dots: step 2 of 3.
- Title: “What’s your vibe?”; subtitle: restaurant name.
- **Preset moods** (from `MOOD_OPTIONS`): Celebratory, Light & Easy, Adventurous, Comfort Food, Healthy, Quick Bite. Each has emoji + short description (e.g. “Going all out tonight”).
- **“Something else?”** card opens an inline form: textarea (max 150 chars) + “Get suggestions” / “← Back”.
- **Skip:** “Skip, show me everything” → goes to full menu.
- On select: brief delay then `onSelectMood(value)` or `onCustomMood(text)`; parent calls `getMoodSuggestions` and switches to suggestions view.

**MoodView (simple):**

- Same presets as pills + “Or describe your mood” input + “Get suggestions” + “Skip, show me everything”.

### 2.2 Constants

- [constants/menu.js](customer-pwa/src/constants/menu.js): `MOOD_OPTIONS` – same six values as server `PRD_MOODS`: `celebratory`, `light_easy`, `adventurous`, `comfort_food`, `healthy`, `quick_bite`.

### 2.3 Suggestions (Step 3)

| Component | File | When used |
|-----------|------|-----------|
| **SuggestionsView** | [SuggestionsView.jsx](customer-pwa/src/components/menu/SuggestionsView.jsx) | Simpler list layout. |
| **CinematicSuggestionsView** | [CinematicSuggestionsView.jsx](customer-pwa/src/components/menu/CinematicSuggestionsView.jsx) | Default: horizontal scrollable cards, “Perfect for &lt;mood&gt;”, step 3 of 3. |

**CinematicSuggestionsView:**

- Progress dots: step 3 of 3.
- Title: “Perfect for &lt;moodDisplayText&gt;” or “Picked for you”; subtitle: restaurant name.
- Horizontal strip of suggestion cards (image, name, reason, price); tap to add to cart (checkmark overlay).
- **“Ask for more ideas”** → opens menu chat with a pre-filled message using the selected mood (e.g. “I’m in the mood for Light & Easy, suggest something else?”).
- **“See full menu →”** → switches to main menu.

---

## 3. API and backend

### 3.1 Client

- [api.js](customer-pwa/src/api.js): `getMoodSuggestions(restaurantId, { mood, customMood })`  
  - POST `/public/restaurants/:restaurantId/mood-suggestions`  
  - Body: either `{ mood }` (preset) or `{ customMood }` (string, trimmed, max 150 chars).

### 3.2 Server

- **Route:** [server/src/routes/public.routes.js](server/src/routes/public.routes.js): `POST /restaurants/:restaurantId/mood-suggestions` → `getMoodSuggestions`.
- **Controller:** [server/src/controllers/public.controller.js](server/src/controllers/public.controller.js) – `getMoodSuggestions`:
  - Validates `mood` (must be one of `PRD_MOODS`) or `customMood`.
  - Plan check: `hasPlanFeature(restaurant, 'mood')` (Growth+).
  - **Presets:** If not custom and restaurant has `moodPresets.generatedAt` for today (restaurant TZ), returns cached `moodPresets.presets[mood]` when available.
  - **Cache:** In-memory `moodCache` (presets: 2 min TTL; custom: 30 min by default).
  - **Rate limit:** Per restaurant, 10 requests per 60 s.
  - **Generation:** [moodPresets.service.js](server/src/services/moodPresets.service.js) – `generateSuggestionsForMood(restaurantId, moodLabel)`:
    - Loads available menu items; builds a short menu text.
    - Calls **Claude** (Anthropic) with a prompt to pick 3–4 items that match the mood; returns `{ menuItemId, name, price, imageUrl, reason }`.
    - On success, preset mood results can be written to `restaurant.moodPresets.presets.<mood>` and `moodPresets.generatedAt` for same-day reuse.

---

## 4. Gating and menu exposure

- **Plan:** Mood is enabled only for Growth and above (`server` and `client` plan configs: `mood: true`).
- **Menu response:** `getPublicMenu` includes `moodEnabled: planFeatures.mood === true`. The PWA uses this to decide whether to show the mood step after who-dining and whether to show mood chips on the menu.
- **Menu chips (MenuPage / session layout):** When `menu?.moodEnabled`, a “How are you today?” section with `MOOD_OPTIONS` chips is shown on the main menu. Selecting a chip sets `moodSelected`; that can be passed as context (e.g. to menu chat or future mood-based filtering) and is included in the order payload as `moodSelected` when placing an order.

---

## 5. Integration with “Ask the menu” chat

- **“Ask for more ideas”** (from CinematicSuggestionsView or SuggestionsView): Opens the menu chat drawer and sends a first message like “I’m in the mood for &lt;moodDisplayText&gt;, suggest something else?” with `moodContext` set so the chat AI can use the mood.
- **menuChat** API accepts `moodContext` (and cart/categories/diet); the backend uses this in the chat prompt.
- Chat responses can include `suggestedItemIds`; the PWA resolves them to full items from `menu.items` and shows them as horizontal “Chat Items” in [MenuChatDrawer.jsx](customer-pwa/src/components/menu/MenuChatDrawer.jsx) (with horizontal scroll).

---

## 6. File reference

| Area | Path |
|------|------|
| Mood constants | `customer-pwa/src/constants/menu.js` |
| MoodView | `customer-pwa/src/components/menu/MoodView.jsx` |
| CinematicMoodView | `customer-pwa/src/components/menu/CinematicMoodView.jsx` |
| SuggestionsView | `customer-pwa/src/components/menu/SuggestionsView.jsx` |
| CinematicSuggestionsView | `customer-pwa/src/components/menu/CinematicSuggestionsView.jsx` |
| getMoodSuggestions (client) | `customer-pwa/src/api.js` |
| Session flow (mood step) | `customer-pwa/src/layouts/CustomerSessionLayout.jsx` |
| MenuPage mood/suggestions | `customer-pwa/src/MenuPage.jsx` |
| getMoodSuggestions (server) | `server/src/controllers/public.controller.js` |
| Mood generation (Claude) | `server/src/services/moodPresets.service.js` |
| Plan features (mood flag) | `server/src/config/plans.js`, `client/src/config/plans.js` |

---

## 7. Summary

- **Mood AI** = “What’s your vibe?” step (preset or custom) → AI suggestions (Claude) → “Picked for you” cards → add to cart or go to full menu.
- **PWA screens:** CinematicMoodView (step 2) and CinematicSuggestionsView (step 3); simple variants MoodView and SuggestionsView exist.
- **Backend:** Plan-gated, rate-limited, cached; presets stored per restaurant per day; custom mood uses Claude each time (with cache).
- **Integration:** Mood is passed to menu chat as `moodContext`; menu shows “How are you today?” chips when `moodEnabled`; order can include `moodSelected`.
