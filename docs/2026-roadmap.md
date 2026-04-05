# RestroBomb 2026 Roadmap

**Last updated:** 2026-04-06
**Author:** Sahil Shah
**Status:** Active

---

## Mission

Build India's first AI brain for restaurants and get it into 400 restaurants by December 2026.

**North star metric:** Monthly Recurring Revenue (MRR)
**Target:** ₹10,00,000 MRR by December 2026

---

## Current State (April 2026)

| Metric | Value |
|--------|-------|
| Paying restaurants | 1 |
| MRR | ~₹2,500 |
| Warm leads/day (paid ads) | 20 |
| Sales team | Founder + 2 BDA interns (fresh) |
| Funding | Friends & Family |
| Product | Complete — QR ordering, KDS, AI brain, WhatsApp, website live |

**What's built and ready to sell:**
- QR scan-to-order (no app download, PWA)
- Kitchen Display System (3 modes: Wave, Rail, Cafe)
- AI Brain via Sling (daily pulse, mood engine, menu chat, AI waiter nudges)
- WhatsApp integration (daily pulse, review nudges, order updates)
- Owner dashboard (menu, tables, orders, analytics, staff, complaints, reviews)
- Customer PWA (cinematic onboarding, mood-based suggestions, live order tracking)
- Delivery engine + Fleet PWA
- Inventory management, combo deals, upsell pairings
- Super-admin panel
- Website redesigned (SEO/AEO optimized, lead form → 20 leads/day)

---

## Survival Math

### The Path to ₹10L MRR

| Month | Restaurants | MRR | Milestone |
|-------|------------|-----|-----------|
| Apr | 20 | ₹50K | First batch closed, BDAs trained |
| May | 45 | ₹1.1L | Repeatable sales motion |
| Jun | 80 | ₹2L | **Survival checkpoint** |
| Jul | 120 | ₹3L | Retention proven |
| Aug | 160 | ₹4L | City #2 active |
| Sep | 200 | ₹5L | **Series A conversations start** |
| Oct | 280 | ₹7L | AI model in staging |
| Nov | 340 | ₹8.5L | Investor meetings |
| Dec | 400 | ₹10L | **Target. Term sheet.** |

### Lead Funnel Math

```
20 leads/day = 600/month
× 30% demo rate = 180 demos/month
× 15% close rate = 27 new restaurants/month
```

27/month is enough to hit 400 by December — IF the funnel holds and churn stays under 10%.

### Burn vs Revenue

Key question: when does revenue cover monthly costs?

| | Monthly burn (est.) | MRR needed to cover |
|--|---|---|
| Server + infra | ₹15K | |
| Ads (lead gen) | ₹50K | |
| BDA stipends (2-4) | ₹40-80K | |
| Claude API | ₹10-20K | |
| Misc | ₹15K | |
| **Total** | **₹1.3-1.8L** | **~50-70 restaurants** |

Break-even at ~60 restaurants. After that, every new restaurant is margin.

---

## Pivot Triggers

Hard rules. Not feelings — numbers.

| Trigger | Deadline | Action |
|---------|----------|--------|
| <20 restaurants | End of June | Something fundamental is broken. Pause sales for 2 weeks. Talk to every churned restaurant. Diagnose: is it pricing? product? wrong market? Pivot or adjust. |
| Monthly churn >25% | Any month | Freeze all sales. Fix retention first. No point pouring water into a leaky bucket. |
| Demo-to-close <8% | After 60+ demos | Sales process problem. Re-record demos, change pitch, try field sales instead of remote. |
| <250 restaurants | End of November | Series A unlikely at target valuation. Switch to bridge round or path to profitability. |
| Own AI model quality < Claude | Before shipping | Don't ship it. Stay on Claude API. Pitch the data moat to investors, not the model. |

---

## Q2: April–June — "Prove You Can Sell"

**Theme:** Go from 1 to 80 paying restaurants. Build the sales machine.

### Key Results

| KR | Target | How to measure |
|----|--------|---------------|
| KR1 | 80 paying restaurants live | Superadmin dashboard count |
| KR2 | ₹2L MRR | Sum of active plan fees |
| KR3 | Demo-to-close >15% | Demos given vs restaurants onboarded |
| KR4 | Monthly churn <15% | Restaurants cancelled / total active |

### Time Split

| Activity | % of founder time |
|----------|-------------------|
| Sales (demos, calls, field visits) | 90% |
| Tech (bug fixes only) | 10% |

### Sales Execution

**Week 1 (April 6-12):**
- You personally close 5 restaurants. These become your case studies and demo recordings.
- Set up lead tracking (even a Google Sheet: lead name, phone, date, status, demo date, onboard date)
- Write the BDA training playbook from your own demo experience

**Week 2-3 (April 13-26):**
- BDA 4-day training program:
  - Day 1: Product deep-dive. They use the product as a customer (scan QR, order, see KDS).
  - Day 2: Sales playbook. Copy rules (say "brain" not "software"), objection handling, demo script.
  - Day 3: Shadow your live demos. Take notes.
  - Day 4: They do mock demos. You give feedback.
- After training: BDAs shadow your calls for 1 more week before going solo.

**Week 4+ (April 27 onwards):**
- BDAs handle inbound leads (WhatsApp response within 5 minutes of lead coming in)
- You handle high-value demos + field visits
- **BDA trial:** 3 closes each in first 14 days after training ends. If they can't, they're out.
- After proving: target 10-15 closes/month each

**Daily rhythm:**
- 9:00 AM: 5-min standup — how many leads yesterday, demos today, blockers
- Throughout day: demos, follow-ups, onboarding calls
- 7:00 PM: review — who demoed, who closed, who churned, why

**Sales script core:**
```
"Hey [name], saw you're interested in RestroBomb.
Can I show you a 15-min demo? Works best if you're at your restaurant."
→ Demo (show QR scan → order → KDS flow live)
→ "Let's get you live today. Takes 5 minutes."
→ Onboard on call → First QR scan same day
```

### Tech Work (Minimal)

- Only fix bugs that block onboarding or cause churn
- Optimize onboarding speed — if it takes >10 minutes, something's wrong
- WhatsApp production approval (Meta review should be through by mid-April)
- No new features. Zero.

### Monthly Checkpoints

| Date | Check | Expected |
|------|-------|----------|
| April 30 | Restaurants live | 20 |
| April 30 | BDAs trained and closing? | Yes |
| May 31 | Restaurants live | 45 |
| May 31 | Repeatable demo script? | Yes |
| May 31 | First case study published? | Yes |
| June 30 | Restaurants live | 80 |
| June 30 | MRR | ₹2L |

### What You DON'T Do in Q2

- No new features
- No AI model work
- No hiring engineers
- No redesigning anything
- No "improving" the product — sell what's built

---

## Q3: July–September — "Retain & Expand"

**Theme:** Go from 80 to 200 restaurants. Make them stick. Start upselling.

### Key Results

| KR | Target | How to measure |
|----|--------|---------------|
| KR1 | 200 paying restaurants live | Superadmin dashboard |
| KR2 | ₹5L MRR | Active plan fees |
| KR3 | Monthly churn <10% | Cancellations / total |
| KR4 | 30% on Growth+ tier | Growth + Pro count / total |

### Time Split

| Activity | % of founder time |
|----------|-------------------|
| Sales management + strategic deals | 60% |
| Retention & customer success | 20% |
| Tech (AI model + retention features) | 20% |

### Sales Expansion

- **Hire 2 more BDAs** (total: 4 + you). Only if Q2 BDAs proved the model works.
- Promote top Q2 performer to team lead — they handle daily standups, you handle weekly reviews
- You shift from closing to coaching: pipeline reviews, handling escalations, closing enterprise deals
- **City #2:** If first 80 are Mumbai-heavy, pick Pune, Bangalore, or Delhi
- **Referral program:** Existing restaurant owners refer others → 1 month free for both

### Retention Machine

- **Daily Pulse on WhatsApp** — live for all Growth+ customers. Owner gets value every morning without opening the app. This is your #1 stickiness feature.
- **Week 1 check-in:** BDA who closed them calls to make sure they're using it
- **Month 1 health check:** Are they still getting QR orders? If not, visit them.
- **Churn interviews:** Every restaurant that cancels, you personally call. Ask: "What would have made you stay?" Track reasons. Fix the top 3.

### Tech Work

- **WhatsApp Daily Pulse bulletproof** — this is now a revenue feature, treat it like production infrastructure
- **Fine-tune open-source model** on real data from 200 restaurants (menu items, orders, reviews, patterns). Start with Llama/Mistral. Target: match Claude quality at 10% of the cost.
- **"Ask Your Restaurant" MVP** — owner types "what was my best seller last week?" and gets an answer from their own data. This is the Growth → Pro upsell trigger.
- **Self-serve onboarding** — only if BDAs are the bottleneck. Otherwise skip.

### Monthly Checkpoints

| Date | Check | Expected |
|------|-------|----------|
| July 31 | Restaurants live | 120 |
| July 31 | Daily Pulse live on WhatsApp? | Yes |
| July 31 | Churn stabilized <10%? | Yes |
| Aug 31 | Restaurants live | 160 |
| Aug 31 | Fine-tuning started? | Yes |
| Aug 31 | City #2 active? | Yes |
| Sep 30 | Restaurants live | 200 |
| Sep 30 | MRR | ₹5L |
| Sep 30 | Series A deck v1 drafted? | Yes |

---

## Q4: October–December — "Scale & Raise"

**Theme:** Go from 200 to 400 restaurants. Ship the AI moat. Close Series A.

### Key Results

| KR | Target | How to measure |
|----|--------|---------------|
| KR1 | 400 paying restaurants live | Superadmin dashboard |
| KR2 | ₹10L MRR | Active plan fees |
| KR3 | Own AI model serving 50%+ brain requests | Brain service metrics |
| KR4 | Series A term sheet or advanced conversations | Investor pipeline |

### Time Split

| Activity | % of founder time |
|----------|-------------------|
| Strategic sales + enterprise | 40% |
| AI model & product | 30% |
| Series A fundraising | 20% |
| Team & ops | 10% |

### Sales at Scale

- **Sales team runs itself:** 4-6 BDAs, team lead from Q2 handles daily ops
- You do strategic sales: chains with 5+ outlets, cloud kitchen brands, hotel groups
- **Enterprise tier launch** (₹9,599/mo) — multi-outlet support, custom onboarding, dedicated success manager
- **3-4 cities active** — proven playbook replicated in each new city
- Start thinking about channel partners (restaurant consultants, kitchen equipment suppliers as referrers)

### AI Model — The Moat

- **Fine-tuned model goes production** — menu chat, mood engine, daily pulse generation move off Claude
- **"Ask Your Restaurant" full launch** — hero feature for demos. Owner says "how did I do last week?" and gets a real answer.
- **Cost drops dramatically** — own model vs Claude API means better margins per restaurant
- **Start predictive features:** demand forecasting, prep quantity prediction, churn risk scoring
- **The Series A pitch:** "We have a proprietary AI model trained on data from 400 Indian restaurants. Nobody else has this data. Nobody else can build this."

### Series A Prep

**Target raise:** ₹5-8Cr for 18-month runway

**Deck structure:**
1. Problem — Indian restaurants run blind. No data, no intelligence, no system.
2. Solution — RestroBomb: the brain. QR ordering + KDS + AI that thinks for the restaurant.
3. Market — 7.5M+ restaurants in India. ₹50,000Cr+ addressable market.
4. Product — live demo screenshots, Daily Pulse example, "Ask Your Restaurant" demo
5. Traction — 400 restaurants, ₹10L MRR, <10% churn, 15% month-over-month growth
6. AI moat — proprietary model trained on real restaurant data. Data flywheel.
7. Unit economics — CAC, LTV, payback period, margin per restaurant
8. Team — founder story, why you, domain expertise
9. Ask — ₹5-8Cr, 18 months to 2,000 restaurants and ₹50L MRR

**Key metrics investors will ask:**
- MRR and growth rate (month-over-month)
- Logo churn vs revenue churn
- CAC and payback period
- Net revenue retention (do restaurants upgrade over time?)
- Gross margin (especially with own AI model vs Claude)

**Timeline:**
- October: Deck v2, financial model, practice pitch
- November: Warm intros through F&F network, first 10 investor meetings
- December: Term sheet negotiations

### Monthly Checkpoints

| Date | Check | Expected |
|------|-------|----------|
| Oct 31 | Restaurants live | 280 |
| Oct 31 | Own model in staging? | Yes |
| Oct 31 | Series A deck ready? | Yes |
| Nov 30 | Restaurants live | 340 |
| Nov 30 | Own model in production for 2+ features? | Yes |
| Nov 30 | Investor meetings started? | Yes |
| Dec 31 | Restaurants live | 400 |
| Dec 31 | MRR | ₹10L |
| Dec 31 | Term sheet? | Yes (or close) |

---

## Tech Roadmap Summary

What to build and when. Ordered by what drives revenue, not what's cool.

### Q2 (Apr–Jun): Don't Build. Sell.
- Bug fixes only (things that block onboarding or cause churn)
- WhatsApp production approval
- Onboarding speed optimization

### Q3 (Jul–Sep): Retention + AI Foundation
- WhatsApp Daily Pulse (production-grade)
- Fine-tune open-source model on restaurant data (training starts)
- "Ask Your Restaurant" MVP
- Self-serve onboarding (if needed)

### Q4 (Oct–Dec): AI Moat + Scale
- Own model → production (replace Claude for menu chat, mood, pulse)
- "Ask Your Restaurant" full launch
- Multi-outlet support (for enterprise/chain sales)
- Predictive features: demand forecasting, prep predictions, churn scoring
- Platform reliability at 400+ restaurant scale

### Not in 2026 (Backlog)
These are designed and planned but explicitly deprioritized until revenue justifies them:
- Full Sling Brain 69-feature rollout (wait for data + revenue)
- Menu Doctor, Smart Offer Generation, Inventory Alerts AI (Q1 2027)
- Prep Quantity Predictor, Dead Hour auto-offers (after predictive model is trained)
- Customer Identity & Memory graph (needs scale data)
- Mobile app (PWA is enough for now)
- Multi-language support
- Payment gateway integration on website

---

## Team Plan

| When | Who | Why |
|------|-----|-----|
| April (now) | Founder + 2 BDA interns | Prove sales works |
| July | +2 BDAs, promote 1 to team lead | Scale what works |
| October | +1 engineer (full-stack or ML) | AI model + scale reliability |
| October | +1 customer success (part-time) | Retain 200+ restaurants |
| Post Series A | Sales manager, 2 more engineers | Build the company |

**Hiring rule:** Only hire when you have proof you need the role. Never hire ahead of demand.

---

## Weekly Founder Review (Every Sunday)

Answer these 5 questions every week:

1. **How many restaurants went live this week?** (Track cumulative)
2. **How many churned? Why?** (Track reasons — top 3 become priorities)
3. **What's the demo-to-close rate this week?** (If dropping, fix the pitch)
4. **What's the #1 thing blocking faster onboarding?** (Fix only this)
5. **Am I spending 80%+ of my time on sales?** (If no, recalibrate)

---

## The One Rule

**If it doesn't help close or retain the next 100 restaurants, don't do it.**

Every feature request, every "improvement", every idea — filter it through this question. The answer is almost always "not now."

You have the product. You have the leads. The only thing between you and ₹10L MRR is execution.

Ab tera restaurant sochta hai. Ab tujhe sirf bechna hai.
