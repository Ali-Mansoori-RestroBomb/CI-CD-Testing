# Chotu — Track B (Brain) detailed tasks

> Source: "Chotu — Timeline and Detailed Tasks" (Google Doc, 9 Oct 2026, branch voice-engine), section 2.1 contracts + section 4 Track B, copied verbatim as plain text so plans can cite it from the repo.
> https://docs.google.com/document/d/1hC7gHyyjwYCDLdXykmkwhL2ZGpAHharAsEMkALZbVEs

```text
	2.1 Day-one contracts (first morning, all four tracks)
ID
	Contract
	C1
	The device is dumb; the server decides everything. Device sends { deviceId, audio|transcript }, receives { speak: [...] }
	C2
	Whisper envelope unchanged; new lineIds namespaced floor_* / kitchen_*; every mode: device line named by end of week 1
	C3
	Role is the surface: owner/manager/supervisor/captain/cashier → floor, kitchen → kitchen
	C4
	onOrderPunched keeps its signature (F up to the call, K after it)
	C5
	One flag per slice, default false: posVoiceServerDraft, posVoiceGuestAssist, posVoiceBilling, posVoiceKitchenQueue
	C6
	The Chotu note: one note type for every surface (WhatsApp, character, strip, mark, notebook, later voice). Owned by B
	C7
	One face: the SVG character replaces the emoji orb in SlingBubble.jsx; same component in the Android WebView
	C9
	One scope: every track asks scope.js before answering or acting (F lands it with C3 in week 1); no hardcoded role checks in voice handlers
	C8
	B owns services/chotu/**, the notebook page, the sidebar change, the look of SlingBubble.jsx; B uses only mode: tts lines; flag chotuNotes
	4. Detailed tasks — Track B (Brain)
Estimates are working days for one developer. Must = required for the dark week; Should = target, may spill to Phase 2 without blocking anything.
ID
	Task
	Days
	Week
	Depends on
	Done when
	Flag / notes
	B1.1
	Mongoose models ChotuNote, ChotuGoal, ChotuDay, ChotuPrefs with indexes (restaurantId+createdAt, dedupeKey unique per day, staffId)
	1
	1
	Contracts
	Models + index tests pass on mongodb-memory-server
	Must
	B1.2
	Flag flags.chotuNotes + plan feature chotuFull in plans.js; requireChotu middleware (404 when flag off, like requireHrFlag)
	0.5
	1
	B1.1
	Route returns 404 with flag off, 200 on; tier helper unit-tested
	Must
	B1.3
	Read API: GET /chotu/notes, /today, POST /notes/:id/read|snooze|done, prefs GET/PATCH
	1
	1
	B1.2
	Supertest suite green; cross-tenant access refused
	Must
	B2.1
	dayScore.js pure: inputs (sales vs 4-week weekday median, late close, complaints, absences, top-dish stock-outs) → score 1–5 + top 2 reasons
	1
	1
	B1.1
	Table tests for 12 day profiles; reasons always present
	Must
	B2.2
	Day-score data adapter reading orders, ShiftReport, reviews, DailyAttendance, availability log per business day
	1
	1
	B2.1
	Fixture store yields expected scores for 7 seeded days
	Must
	B3.1
	rules.js pure: audience routing (owner roll-up across group, manager per outlet), per-person daily cap, quiet hours, dedupe 24 h, read-in-app suppression
	1.5
	1
	B1.1
	Table tests: cap never exceeded, quiet hours honoured, chain owner gets one message
	Must
	B3.3
	Notes routing uses scope.js: a note is delivered only to people whose scope includes its topic (leak watch never to the cashier concerned)
	0.5
	1
	F1b, B3.1
	Routing tests per role
	Must
	B3.2
	Escalation: manager first, owner after 60 min if note not done, follow-through wording
	0.5
	1
	B3.1
	Fake-clock test of the 60-min path
	Must
	B4.1
	Scheduler: morning, night (business-day close + 30 min), 15-min sweep, Monday review; per store timezone and businessDayStart
	1.5
	2
	B3
	Fake-clock test fires each slot once per store; restart-safe (no double send)
	Must
	B4.2
	Composer: facts → text. LLM for morning/night/Monday (one call per person), templates for alerts; digit guard falls back to template
	1.5
	2
	B4.1
	Guard test: any digit not in facts → template; Hinglish/English/Hindi variants
	Must
	B4.3
	WhatsApp out through gateway.js with consent + anti-ban; mark delivered.whatsapp
	0.5
	2
	B4.2
	Send log rows; no send when read in app
	Must
	B5.1
	Inbound: messages.upsert handler on the platform session; map sender phone → staff via phone.js; ignore groups and self
	1
	2
	B1.3
	Handler test with recorded Baileys payload shapes
	Must
	B5.2
	Parser: 1–5 / ek…paanch, stop / band karo, kam / less, else help line; writes ChotuDay.reply or prefs
	1
	2
	B5.1
	Table test of 30 replies incl. Hinglish variants
	Must
	B6.1
	<Chotu> SVG component with 6 states (idle, alert, happy, think, listen, sleep), reduced-motion support
	1
	2
	Contracts
	Vitest snapshot per state; no emoji anywhere
	Must
	B6.2
	Follower: peek (8 s bubble, one per screen visit), edge tuck on punch/scroll/focus, open mini chat wired to existing Ask with screen context; replaces orb in SlingBubble.jsx
	2
	2
	B6.1, B1.3
	Never peeks while a POS order is open; drag position persisted
	Must
	B7.1
	ChotuNotebook.jsx replaces BrainPage.jsx: hero (line + score circles), goals rings, ABHI DHYAAN DO (max 3), KYA HUA stream + filter chips, Ask bar (bottom on phone), mood calendar
	2.5
	3
	B1.3, B6.1
	Renders from /today + /notes; phone layout verified at 390 px
	Must
	B7.2
	Sidebar: new "Chotu" section right after Live (Notebook with unread badge, Ask Chotu, Chotu settings); Brain removed from Business; old Brain tabs reachable as topic pages
	0.5
	3
	B7.1
	OwnerLayout test: section order, role gating
	Must
	B7.3
	Goals UI (owner): create/edit up to 3, types revenue / weak period / regulars / custom; progress job
	1
	3
	B1.3
	Goal progress recomputes nightly; pace number correct
	Must
	B8.1
	<ChotuStrip screen> + <ChotuMark>; GET /chotu/strip?screen= server side
	1
	3
	B1.3
	Strip hidden when nothing to say; mark opens its note
	Must
	B8.2
	Wire strips + marks on Reports (sales), Inventory, Cash Register, Menu, Waitlist / Table map
	1.5
	3
	B8.1
	Each screen shows its own strip only; POS/KDS untouched
	Must
	B9.1
	Source: review radar (Marketing Kit reviews + drafted reply link)
	0.5
	3
	B4
	New 1–2 star review produces one alert within one sweep
	Must
	B9.2
	Source: Mohalla — Finder data lookup by store location/area (new brain endpoint via brainClient), new openings and price comparisons
	1.5
	3
	B4
	Fixture area yields "naya cafe" note; stores outside coverage get none
	Must
	B9.3
	Source: advice follow-up from advice_ledger.py (HUA / NAHI / DEKH RAHA with measured result)
	1
	3
	B4
	Ledger note shows before/after number
	Must
	B9.4
	Sources: owner rest nudges, staff shout-outs, wins and milestones
	1
	3
	B4
	Each fires on fixture data, owner-only
	Must
	B9.5
	Source: goals / target pace in morning note
	0.5
	3
	B7.3
	Pace line appears when a revenue goal exists
	Must
	B9.6
	Source: Monday review (one move) composed from orchestrators
	1
	4
	B4
	Monday replaces the morning note; one recommendation only
	Should
	B9.7
	Source: leak watch (discount / void / cancel spikes per shift and cashier, drawer gap)
	1.5
	4
	B4
	Fixture shift with 6 discounts triggers; normal shift does not
	Should
	B9.8
	Source: stock and prep alerts to manager with escalation
	0.5
	4
	B3.2
	Manager gets it; owner only after 60 min unacted
	Should
	B9.9
	Source: waitlist — walk-away cost (cancelReason customer_left/no_show × avg bill × party size), quote accuracy (quoted vs actual), peak wait pattern; night note + Monday review
	1.5
	3
	B4
	Fixture day with 7 walk-aways yields the cost note; owner-only
	Must
	B10
	Tiers: light vs full filter, first-30-day full trial from signup date, end-of-trial note
	1
	4
	B1.2
	Tier tests for base / growth / trial / expired
	Must
	B11
	Dark week on restrobomb_test (Sip & Kush), WhatsApp to product owner's number only; fix what it finds
	4
	4
	All Must
	7 days: zero wrong numbers, zero cap breaches, every day scored
	Must
	Track B total: about 36 working days (Must about 33, Should 3). Split for two people: person B-a takes server (B1–B5, B9, B10), person B-b takes client (B6–B8) and joins B9 and B11 from week 3. If anything slips, B9.6–B9.8 move to Phase 2 first.
```
