# Marketing Kit — Plan 4 (Phase 2a): WhatsApp Re-engagement — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owner broadcasts (AI-drafted Hinglish offers to audience segments over the owner's connected WhatsApp) and the automatic 30-day win-back voucher — closing the capture → re-engage loop.

**Architecture:** New `MarketingBroadcast` model + `marketingCampaign.service.js` (audience resolution from `MarketingScan`×`WhatsappOptIn`, AI draft via the existing injectable-Claude pattern, async send loop through `whatsappGateway` on the restaurant's own instance — the gateway's anti-ban policy provides jittered throttling/caps). Win-back = daily cron reusing the same send path + `issueVoucher(source:'winback')` with a 45-day re-send guard. Owner UI = new Campaigns page in the marketing nav.

**Spec:** `docs/superpowers/specs/2026-07-15-marketing-kit-design.md` §scope items 11–12. Continues on `feat/marketing-kit`.

## Global Constraints
Same as Plans 1–3. Additional: broadcasts go ONLY to opted-in phones (`WhatsappOptIn status:'in'`); monthly broadcast cap per restaurant (`settings.marketing.broadcastMonthlyCap`, default 4); sends ride the owner's own WhatsApp instance (`instanceKeyFor(restaurant)`) and require it connected — clear 409 with "connect WhatsApp" guidance otherwise; win-back never re-messages a phone that got a winback voucher in the last 45 days.

### Task 1: `MarketingBroadcast` model + settings fields (+ tests)
- Model: restaurantId, audience (`all|regulars|lapsed`), message (max 1000), status (`sending|done|failed`), counts `{ targeted, sent, blocked }`, createdBy `{ userId, name }`, finishedAt. Index `{restaurantId, createdAt:-1}`.
- `settings.marketing.broadcastMonthlyCap` (default 4) + `winback { enabled:false, days:30, offerText:'' }`.

### Task 2: `marketingCampaign.service.js` (+ tests, memory-server + injectable deps)
- `resolveAudience(restaurantId, audience)` → `[{ phone, name?, lastScanAt, scans }]`: aggregate `MarketingScan` by phone (count, max createdAt), intersect with opted-in phones. regulars = scans>=3; lapsed = lastScan older than 30d.
- `audienceCounts(restaurantId)` → `{ all, regulars, lapsed }`.
- `generateBroadcastDraft({ restaurantName, goal, offerText }, deps)` → single Hinglish-forward WhatsApp message (<400 chars, no spammy caps, includes offer, warm sign-off) via `AI_MODELS.fast`, injectable claude.
- `runBroadcast(broadcastId, deps)` — async loop: for each recipient send via `deps.send || whatsappGateway.whatsappSend` with `instanceKey: instanceKeyFor(restaurant)`, `kind:'text'`; increments counts as it goes; final status done. Never throws out.
- `runWinbackSweep(deps)` — marketing-tier + winback.enabled restaurants with connected instance: lapsed customers (winback.days) minus phones with a winback `Voucher` in the last 45 days → `issueVoucher(source:'winback', rewardText: offerText, expiresInDays: 14)` + WhatsApp text with code. Returns `{ vouchers, sent, skipped }`.

### Task 3: owner endpoints + routes (+ controller tests)
- `GET  /:rid/marketing/broadcasts` → history + `audienceCounts` + `monthUsed/cap` + `whatsappConnected`.
- `POST /:rid/marketing/broadcasts/draft` body `{ goal?, offerText? }` → `{ message }` (budget-checked, test seam `_setBroadcastGenForTests`).
- `POST /:rid/marketing/broadcasts` body `{ audience, message }` → 409 `whatsapp_not_connected` when instance not connected; 429 when monthly cap reached; creates doc + fires `runBroadcast` without awaiting → 202 `{ broadcastId, targeted }`.
- `PATCH` winback settings ride the existing settings whitelist (add `winback` object handling: enabled bool, days 7–120, offerText ≤200).

### Task 4: win-back cron
`startMarketingWinbackCron` daily 11:00 IST in cron.service.js → `runWinbackSweep()`; wire in server.js.

### Task 5: client Campaigns page + nav
`/marketing-kit/campaigns`: WhatsApp-connection banner (links to existing WhatsApp settings when disconnected), audience picker with live counts, goal input + "Write it with AI", editable message textarea with char count, confirm-send (shows targeted count + monthly cap), history list with sent/blocked counts, win-back card (toggle + days + offer text, saved via marketing settings PATCH). Nav: add to MARKETING_NAV_GROUPS + full-plan Marketing Kit section + ICON_MAP (IconNotifications).

### Task 6: build + tests + verify (dry: fake send seam; live send optional on Sip&Kush-style guard — dev DB has no connected instance, so verify blocked-path UX) + commit per task.

## Deferred to next plans
Points thresholds + referral (Plan 5); radar + nudges + filter-detection (Plan 6); GBP v2.
