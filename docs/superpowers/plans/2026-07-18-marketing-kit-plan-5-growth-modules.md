# Marketing Kit — Plan 5 (Phase 2b): Growth Modules — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three growth-team departments productized: (A) monthly social content calendar generated from the restaurant's own menu, (B) Event Kit (template → AI invite + RSVP page + poster PDF + one-tap WhatsApp blast) with a catering/bulk-order lead form on the menu page, (C) Google Health Score (0–100 GMB audit with weekly fix).

**Spec basis:** category map agreed in-session 2026-07-18; extends `2026-07-15-marketing-kit-design.md`. Branch `feat/marketing-kit`.

## Slice A — Social Content Calendar
- `MarketingContentPlan` model: restaurantId, month `'YYYY-MM'` (unique per restaurant), posts[12] `{ week 1-4, dishName, caption, shotInstruction, hashtags[], bestTime, posted }`, generatedAt. 
- `marketingSocial.service.js`: `generateContentCalendar({ restaurant, menuItems, persona }, deps)` — ONE Claude call returning strict JSON (parse defensively, retry-light); persona voices captions.
- Owner endpoints: `GET /marketing/social` (current-month plan), `POST /marketing/social/generate` (budget-checked, upserts month), `PATCH /marketing/social/posts/:index` `{ posted }`.
- Weekly report: if a plan exists, append "This week's posts" (that week's captions, shortened).
- Client `/marketing-kit/social` "Content" page: generate CTA, week-grouped post cards (copy caption / copy hashtags buttons, shot instruction, best time, posted checkbox).

## Slice B — Event Kit + catering leads
- `MarketingEvent` model: restaurantId, template (`match_screening|quiz_night|kitty_party|live_music|custom`), title, eventDate, details, inviteText, rsvps[{name, phone, people, at}], status (`draft|announced|done`).
- `CateringLead` model: restaurantId, name, phone, people, eventDate, note, status (`new|contacted`).
- Service `marketingEvents.service.js`: `generateEventInvite({ restaurant, template, title, eventDate, details, persona }, deps)` → WhatsApp invite text incl. RSVP link placeholder; `generateEventPosterPdf(restaurant, event)` (pdfkit: title, date, details, QR → RSVP url).
- Public: `GET /public/.../events/:eventId` (event info), `POST /public/.../events/:eventId/rsvp` `{ name, phone, people }` (upserts customer + opt-in, pushes rsvp, dedup by phone); `POST /public/.../catering-lead` `{ name, phone, people?, eventDate?, note? }` (rate-limited, stores lead, best-effort platform-WhatsApp ping to owner).
- Owner: `POST /marketing/events` (create + AI invite), `GET /marketing/events`, `GET /marketing/events/:id/poster-pdf`, `POST /marketing/events/:id/announce` (creates broadcast audience=all with inviteText + RSVP link via existing caps/connected checks), `GET /marketing/catering-leads` + `PATCH /marketing/catering-leads/:id` `{ status }`.
- PWA: RSVP page `/e/:restaurantId/:eventId` (Lively-styled: event card + name/phone/people form → success); menu page footer button "Bulk order / party?" → slide-up catering form.
- Client: Events section added to Campaigns page (create form w/ template chips, list w/ RSVP counts, poster download, Announce button) + Catering leads list card.

## Slice C — Google Health Score
- `places.service`: FIELD_MASK += `photos,regularOpeningHours,websiteUri,nationalPhoneNumber,editorialSummary`; persist counts/flags into finder `sources.google` (photosCount, hasHours, hasWebsite, hasPhone, hasSummary).
- `computeGoogleHealth(restaurant)` in `marketingReport.service.js`: 0–100 from snapshot + our data (photos≥10 →20, hours →10, phone →10, website →10, summary →10, rating≥4.0 →15, reviews≥50 →15, review velocity last 30d ≥8 →10) + top-3 fixes list; null when never fetched.
- Owner: `GET /marketing/google-health`; Home card (score dial + this week's fix); weekly report line.

## Constraints
As Plans 1–4 (tests per slice, commits per slice, budget-checked AI, injectable deps, no emoji UI, builds green).
