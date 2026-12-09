/**
 * The homepage in the shape of the "home" schema
 * (server/src/cms/pure/schemas/home.js): what getPage('/') serves while the
 * route is on code, and what `seed-site-pages.mjs --wave 1` copies into the
 * CMS. The homepage-only keys that used to live in data/site.js, the homepage
 * FAQ (data/page-faqs.js) and the copy that was inline in app/page.js,
 * Hero.jsx and SegmentCard.jsx live here now.
 *
 * Plain data: it must load in plain Node, so it cannot import data/site.js
 * (which imports JSON). The live numbers — outlets, orders, bills — are not
 * copy and stay generated in data/site.js.
 */

import { JOURNEYS } from '../journeys.js';

/* The rail's labels, and the only list of the page's sections. Every id here
   must be an id rendered by app/page.js — lib/integrity.js and
   lib/homepage.test.js hold them together. */
const sections = [
  { id: 'counter-flow', label: 'At the counter' },
  { id: 'guest-order', label: 'At the table' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'kiosk', label: 'Kiosk' },
  { id: 'brain', label: 'The brain' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'compare', label: 'Compare' },
  { id: 'finale', label: 'Book a demo' },
];

/* A locked value may not be absent (Plan 3, Global Constraints): a step with
   no `enter` or `cut` today carries null / false explicitly, and a step with
   no marker carries ''. FrameSequence reads '' as "no marker". */
const journeys = Object.fromEntries(Object.entries(JOURNEYS).map(([id, steps]) => [
  id,
  steps.map((s) => ({ char: s.char, label: s.label, cta: s.cta ?? '', enter: s.enter ?? null, cut: s.cut ?? false })),
]));

export const HOME_PAGE = {
  sections,
  hero: {
    eyebrow: 'The restaurant brain · 23 skills, always on',
    headline: 'Every other POS\nhands you a report.\nOurs hands you',
    headlineAccent: 'the fix.',
    sub: 'Ranked by the rupees at stake, written the way your manager would say it — with the button that does it already attached.',
    ctaPrimary: 'Book a demo',
    ctaSecondary: 'Watch the brain work',
    panelTitle: 'Aaj kya karna hai',
    panelTitleHindi: 'आज क्या करना है',
    panelSample: 'Sample day · Sip & Kush',
    panelNote: 'Illustrative advice in the brain’s own words. Hover to pause, scroll to step through.',
  },
  /* The same line as SITE.trustLine, which the segment pages still read —
     see the note there on re-reading it against data/customers.json. */
  trustLine: 'Running live across Mumbai and up the western line',
  counterFlow: {
    eyebrow: 'One order, end to end',
    title: 'Tap a spot. Take the order. Done.',
    sub: 'Real screens from the running product — every pixel captured, none of it drawn.',
    note: 'Demo data',
  },
  /* The four ways an order arrives — counter, table QR, delivery, kiosk —
     read as one run. Every claim here has a frame behind it; if a sentence
     cannot be pointed at on a captured screen, it does not belong. */
  guestOrder: {
    eyebrow: 'The order takes itself',
    title: 'The guest orders from their own phone.',
    sub: 'They scan the code on the table. No app to install, no waiter standing there waiting, nothing lost between the table and the kitchen.',
    note: 'Demo data',
  },
  delivery: {
    eyebrow: 'Delivery you own',
    title: 'Your delivery. Your rider. Your margin.',
    // Says out loud that the ordering half is the same screens as the section
    // above, which is why this one does not show them again.
    sub: 'They order from a link of your own — the same menu as the table QR. Everything after that is yours too: it lands in your delivery lane, you assign your own rider from your phone, and they run it in your app. No marketplace account, no commission on the way through, and the customer stays yours to message.',
    note: 'Demo data',
  },
  kiosk: {
    eyebrow: 'The counter that runs itself',
    title: 'A tablet takes the order while you make it.',
    sub: 'Self-order at the counter — with the upsell, the tip and the token built in. It resets itself between guests and locks behind a PIN so nobody wanders out of it.',
    note: 'Demo data',
  },
  brain: {
    eyebrow: 'The brain',
    title: 'You don’t check on it. It checks in with you.',
    sub: 'Every POS has a reports tab. You open it on the first of the month, if you remember. This one turns up during service, in the order the day happens, with the button already attached — which is the difference between software that has AI in it and software that changes how the day runs.',
    /* The honest boundary, and more interesting than a blanket "it never acts
       on its own" — which would also have been false, since auto-86 is the
       whole point of moment four. */
    caveat: 'It reads your own data and it does not invent numbers. Low-risk moves it makes itself, on a countdown you can stop. Anything that touches your prices or your menu waits for you.',
    /* The day, not a feature list. Six real moments, in the order they happen,
       each one a capability that ships — a habit is the only way to explain
       why this is different from a competitor who also says "AI". */
    dayTitle: 'A Tuesday.',
    day: [
      { time: '07:40', label: 'Before you open', line: 'It has already read yesterday. One line, ranked by the rupees at stake.', skill: 'Pulse' },
      { time: '12:10', label: 'Mid-service', line: 'Paneer will not last till dinner. One tap puts it on the order.', skill: 'Inventory Alerts' },
      { time: '16:20', label: 'The dead hour', line: 'An offer, written for the regulars who have gone quiet. You approve it from your phone.', skill: 'Offer Engine · Churn' },
      { time: '19:05', label: 'Stock hits zero', line: 'The dish switches itself off — on the QR menu, the kiosk and the counter — before a guest can order it.', skill: 'Auto-86' },
      { time: '22:40', label: 'After close', line: '“Aaj kitna hua?” Asked in your own words, answered off your own numbers.', skill: 'Ask' },
      { time: 'Mon', label: 'Every Monday', line: 'Last week in a paragraph, waiting before you get to the shop.', skill: 'Weekly digest' },
    ],
    /* The twelve are still named, because the question "what is it actually
       doing?" deserves an answer — but as one scannable line rather than a
       grid of cards. The day above is the argument; this is the receipt. */
    skillsTitle: 'Twelve skills running underneath that day',
    skillsNote: 'Each has a screen of its own in the dashboard.',
    /* Name and line only. The bento these once filled read a `size` per skill
       and Ask's `examples`; nothing has read either since the skills became
       one line, so they did not move here (Plan 3, Decision 8). Keep the
       `line` to one short sentence. */
    skills: [
      { name: 'Ask', line: 'Anything, in your own words. It reads your own data to answer.' },
      { name: 'Pulse', line: 'The day so far, in a sentence — and what to do about it.' },
      { name: 'Menu Doctor', line: 'Which dishes earn, which just take up space on the menu.' },
      { name: 'Offer Engine', line: 'The offer worth running in a dead hour — and who to send it to.' },
      { name: 'Inventory Alerts', line: 'What runs out before service does.' },
      { name: 'Churn', line: 'The regulars who quietly stopped coming.' },
      { name: 'Prep Predictor', line: 'How much to prep today, from how the last four weeks went.' },
      { name: 'Bottlenecks', line: 'Where the kitchen loses its minutes.' },
      { name: 'Pricing', line: 'What a dish should cost, given what it costs you.' },
      { name: 'Staff Insights', line: 'Who is carrying the shift, and who is not.' },
      { name: 'Complaint Patterns', line: 'The same complaint, for the third time this week.' },
      { name: 'Revenue Forecast', line: 'Where this week ends if nothing changes.' },
    ],
    cta: 'See how the brain works',
  },
  marketing: {
    eyebrow: 'It doesn’t stop at the bill',
    title: 'The part a billing machine doesn’t do.',
    sub: 'Reviews, WhatsApp and your own customer list — the marketing you keep meaning to get to. Every morning it hands you the one thing worth doing today, already written.',
    note: 'Demo data',
  },
  /* No column of claims about anybody else — see the note at the top of
     components/site/CompetitorPeek.jsx. The point lands harder this way: ten
     things we do, and the ten questions that get an evasive answer from a
     system built when a POS only had to print a bill. */
  compare: {
    eyebrow: 'Before you sign anything',
    title: 'Compare the list, not the pitch.',
    sub: 'Everything above this line is one system on one plan. We have not filled in anyone else’s column for them — take these ten questions to whoever you are paying now, and to us, and see which answers need a follow-up call.',
  },
  howItWorks: {
    title: 'Switching is the easy part',
    steps: [
      { title: 'We set you up in a day', desc: 'Menu, QR codes, printers, staff logins — our team does it with you.' },
      { title: 'Staff learns it in an hour', desc: 'If they can use WhatsApp, they can use RestroBomb.' },
      { title: 'Run it your way', desc: 'Voice, touch, or QR — every order lands in one system, one report.' },
    ],
  },
  fork: {
    title: 'Built different for cafes and dine-ins',
    prompt: 'Sound familiar?',
    cta: 'See how it works',
    cafes: {
      title: 'I run a cafe / QSR / tea shop',
      pains: ['Queue billing is slow at rush hour', 'No idea what today actually made', 'Customers never come back'],
      href: '/for/cafes',
    },
    restaurants: {
      title: 'I run a dine-in restaurant',
      pains: ['Wrong orders reach the kitchen', 'Waiters run back and forth all night', 'Dishes sell after the stock is gone'],
      href: '/for/restaurants',
    },
  },
  /* One figure and a conversation — see the note at the top of
     data/pricing.js. The price is a token so it can never go stale here. */
  pricingAnchor: {
    line: '{priceLine}, quoted per outlet.',
    note: 'Unlimited devices and staff. No setup fee, no commission. Your exact number takes fifteen minutes.',
    pricingCta: 'What it costs',
    demoCta: 'Book a demo',
  },
  finale: {
    title: 'Book a 15-minute demo.',
    sub: 'We’ll take an order by voice while you watch.',
  },
  /* Rewritten to the site's rules (see the history that was at the top of
     data/page-faqs.js): what we do, checkable, and nothing said on anybody
     else's behalf. */
  faqs: [
    { question: 'What is RestroBomb?', answer: 'One system for running a restaurant: billing at the counter, the guest ordering from their own phone, the kitchen display, your own delivery, a self-order kiosk, inventory, analytics and an AI brain. It runs in a browser on hardware you already own.' },
    { question: 'How is it different from what we use now?', answer: 'Mostly that it is one product rather than a base system with the useful parts sold as modules, and that the software turns up during service instead of in a report at month end. We have a page for each of the systems people ask us about, listing what we do and the questions worth putting to them — we do not fill in a column on anybody else’s behalf.' },
    { question: 'Do my customers need to download an app?', answer: 'No. They scan the code on the table and your menu opens in whatever browser their phone already has — a two-year-old Android as readily as a new iPhone.' },
    { question: 'How long does setup take?', answer: 'A cafe with a short menu is usually taking real orders the same afternoon. A larger kitchen with a long menu, variants and printers to pair takes a day. The slow part is reading your menu back to you line by line, and that is worth doing slowly.' },
    { question: 'What happens if the internet goes down?', answer: 'The kitchen board keeps showing what it already has and syncs when the connection returns, and orders your staff punch in are queued rather than lost. A guest with no signal cannot place a new order from their own phone — that is when your staff punch it in for them.' },
    { question: 'Does it handle Swiggy and Zomato orders?', answer: 'They can land in the same order list and the same kitchen board as everything else, so your staff work one queue instead of three tablets. That runs through a connector on the counter PC and is switched on per outlet, so it is worth a conversation about your setup.' },
    { question: 'How much does it cost?', answer: 'It starts at {priceFrom} {pricePeriod} and is quoted per outlet against what you actually run — unlimited devices, unlimited staff logins, no setup fee and no per-order commission. Fifteen minutes and you leave with one figure for the year.' },
    { question: 'Can we print bills and kitchen tickets?', answer: 'Yes. Thermal printers over Bluetooth or your network, through a print agent that runs on a Windows PC or an Android device. If you already have a printer it very likely works.' },
  ],
  journeys,
};
