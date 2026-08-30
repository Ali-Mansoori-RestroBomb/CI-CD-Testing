/**
 * The one price this site publishes.
 *
 * ── The rule ──────────────────────────────────────────────────────────────
 *
 * A starting price and nothing else. No plan table, no per-tier number, no
 * "from ₹X a month" anywhere on any page. Everything past the starting point
 * is quoted on a call.
 *
 * This is a reversal, and it is worth writing down that it is deliberate,
 * because the site used to argue the opposite loudly — "the price is on the
 * website", "no number you have to book a call to find out" — on the homepage,
 * on all three /vs pages and in the FAQ. Every one of those has been rewritten.
 * If you find copy that still boasts about published pricing, it is a leftover
 * and it is wrong, not a second opinion.
 *
 * `lib/pricing.test.js` enforces this across every data file: exactly one
 * rupee figure is permitted in copy about what we charge, and it is this one.
 *
 * ── The number ────────────────────────────────────────────────────────────
 *
 * ₹6,500 a year is a commercial decision and does not correspond to a template
 * in the product's own `server/src/config/plans.js` — the entry there is the
 * ₹1,500/year Marketing Kit, and the POS floor is ₹999/month. Sales quotes
 * against what someone actually runs, so the site states the floor and stops.
 */

/** The only price on the site. Compose sentences from these, never inline it. */
export const PRICE_FROM = '₹6,500';
export const PRICE_PERIOD = 'a year';
export const PRICE_LINE = `Starts at ${PRICE_FROM} ${PRICE_PERIOD}`;

/* What every restaurant gets, at every size. Stated in place of a plan table:
   the question a table answered was "what do I get for my money", and that
   question still deserves an answer even when the money is quoted privately. */
export const IN_EVERY_PLAN = [
  'Counter billing on a phone, tablet or laptop you already own',
  'QR ordering — the guest orders from their own browser, no app',
  'The kitchen display, on any screen with a browser',
  'Thermal printing through the print agent, over Bluetooth or your network',
  'GST-compliant bills, and the day’s cash register',
  'Your menu with photos, variants, add-ons and combos',
  'Reviews and complaints, with the complaint escalating if nobody answers',
  'Unlimited devices and unlimited staff logins',
  'No per-order commission on your own tables or your own delivery link',
];

/* Why the number is not on the page. Answered directly rather than left for
   the reader to assume the worst, which is what a missing price usually
   means. */
export const WHY_QUOTED = [
  {
    title: 'What you need is not what the place next door needs',
    line: 'A tea counter doing three hundred small bills and a forty-cover restaurant running courses are different products wearing the same name. A table would sell one of them something they will not use.',
  },
  {
    title: 'It is priced per outlet, not per device or per order',
    line: 'Put it on the counter, the kitchen screen, a kiosk and every manager’s phone without the number moving. Staff logins are unlimited. Nothing is charged per order.',
  },
  {
    title: 'The quote is the whole cost',
    line: 'No setup fee, no commission, no hardware you have to buy from us. If something would cost extra, you hear it on the call rather than on the invoice.',
  },
  {
    title: 'You are not locked in',
    line: 'If it is not doing what we said it does, you export your menu, orders, customers and stock, and go.',
  },
];

/**
 * The tiers, and what separates them — with no price against any of them.
 *
 * Every tick below was read off the product's own gating config
 * (`server/src/config/plans.js` — `PLAN_FEATURES` and
 * `SEGMENT_PLAN_TEMPLATES`), not off a sales deck. A comparison table is a
 * promise about what switches on when someone pays, so a wrong tick here is a
 * refund, and `lib/pricing.test.js` counts the columns against the tiers to
 * stop a row drifting out of alignment.
 *
 * Segmented because the product genuinely is: a cafe and a cloud kitchen do
 * not have the same tiers, and flattening them into one generic ladder would
 * mean inventing a plan nobody can buy. That was the mistake the old page made
 * with a "Pro Chain" cafe tier that has no template behind it.
 *
 * `cells` are `true`, `false`, or a string where the answer is a quantity
 * rather than a yes.
 */
export const TIERS = [
  {
    key: 'cafe',
    label: 'Cafe',
    blurb: 'Counter-led and drinks-heavy, with people waiting at the till rather than sitting down to a menu.',
    tiers: ['Starter', 'Growth'],
    groups: [
      {
        title: 'At the counter',
        rows: [
          { label: 'Fast POS with keyboard shortcuts', cells: [true, true] },
          { label: 'Frequent items pinned where your hand goes', cells: [true, true] },
          { label: 'Cafe kitchen board — same drink batched across tickets', cells: [true, true] },
          { label: 'Size nudge to the larger cup', cells: [true, true] },
          { label: 'Tables or spots', cells: ['Up to 10', 'Unlimited'] },
        ],
      },
      {
        title: 'Money',
        rows: [
          { label: 'Online payments', cells: [false, true] },
          { label: 'Split bills', cells: [false, true] },
          { label: 'Upsell suggestions at the till', cells: [false, true] },
        ],
      },
      {
        title: 'Knowing what happened',
        rows: [
          { label: 'Full analytics', cells: [false, true] },
          { label: 'Ask your restaurant — the brain, in plain language', cells: [false, true] },
          { label: 'Dead-hour offer suggestions', cells: [false, true] },
        ],
      },
      {
        title: 'Stock',
        rows: [
          { label: 'Recipe-linked inventory', cells: [false, true] },
          { label: 'Expected stock', cells: [false, true] },
          { label: 'Suggested reorder levels', cells: [false, true] },
          { label: 'CSV menu import', cells: [false, true] },
        ],
      },
      {
        title: 'Guests',
        rows: [
          { label: 'Repeat-customer detection', cells: [false, true] },
          { label: 'Loyalty programme', cells: [false, true] },
        ],
      },
    ],
    note: 'A cafe that opens a second outlet moves onto the Restaurant tiers, where the multi-outlet features live.',
  },

  {
    key: 'qsr',
    label: 'QSR',
    blurb: 'Order at the counter or the kiosk, take a token, sit anywhere. Speed is the product.',
    tiers: ['Starter', 'Growth', 'Pro'],
    groups: [
      {
        title: 'Counter and kiosk',
        rows: [
          { label: 'Counter flow — the punch screen built for a queue', cells: [true, true, true] },
          { label: 'Self-order kiosk, resets itself between guests', cells: [true, true, true] },
          { label: 'Token board for pickup', cells: [true, true, true] },
          { label: 'Guided “what goes with it” prompts', cells: [true, true, true] },
          { label: 'QSR kitchen board', cells: [true, true, true] },
          { label: 'Fast POS with keyboard shortcuts', cells: [false, true, true] },
        ],
      },
      {
        title: 'Combos',
        rows: [
          { label: 'Fixed combos', cells: [true, true, true] },
          { label: 'Build-your-own combos', cells: [false, true, true] },
          { label: 'Combo suggester', cells: [false, true, true] },
          { label: 'Combo analytics', cells: [false, false, true] },
        ],
      },
      {
        title: 'Money',
        rows: [
          { label: 'Online payments', cells: [true, true, true] },
          { label: 'GST invoice PDF', cells: [true, true, true] },
          { label: 'Your own delivery, with your riders', cells: [false, false, true] },
        ],
      },
      {
        title: 'Knowing what happened',
        rows: [
          { label: 'Full analytics', cells: [false, true, true] },
          { label: 'Menu insights', cells: [false, true, true] },
          { label: 'Peak-hour alerts', cells: [false, true, true] },
          { label: 'Ask your restaurant', cells: [false, true, true] },
          { label: 'Dead-hour offer suggestions', cells: [false, true, true] },
          { label: 'Expected stock and suggested reorder levels', cells: [false, true, true] },
          { label: 'Profitability analytics', cells: [false, false, true] },
          { label: 'Menu matrix', cells: [false, false, true] },
        ],
      },
      {
        title: 'The deeper brain',
        rows: [
          { label: 'Mood engine', cells: [false, false, true] },
          { label: 'Dynamic pricing hints', cells: [false, false, true] },
          { label: 'Decision-tree optimisation', cells: [false, false, true] },
          { label: 'Reorder intelligence', cells: [false, false, true] },
          { label: 'Kitchen narrator', cells: [false, false, true] },
        ],
      },
      {
        title: 'Guests',
        rows: [
          { label: 'Repeat-customer detection', cells: [false, true, true] },
          { label: 'Loyalty programme', cells: [false, true, true] },
          { label: 'Upsell suggestions', cells: [false, true, true] },
          { label: 'WhatsApp kitchen alerts', cells: [false, true, true] },
        ],
      },
    ],
  },

  {
    key: 'cloud_kitchen',
    label: 'Cloud kitchen',
    blurb: 'No dining room. A link, a kitchen, and riders — yours or an aggregator’s.',
    tiers: ['Starter', 'Growth', 'Pro'],
    groups: [
      {
        /* Delivery and money are one group rather than two because every money
           row here is ticked in all three tiers — as its own section it was a
           block of identical columns, which is padding in a table whose only
           job is showing the difference. Beside the rows that do vary, the same
           ticks read as "and this is in all of them", which is the point. */
        title: 'Delivery and money',
        rows: [
          { label: 'Your own ordering link, charge and minimum order', cells: [true, true, true] },
          { label: 'Assign a rider; the customer follows it', cells: [true, true, true] },
          { label: 'Rider app — a phone login, nothing to install', cells: [true, true, true] },
          { label: 'Online payments, split bills and GST invoice PDFs', cells: [true, true, true] },
          { label: 'Shift reports', cells: [true, true, true] },
          { label: 'Adaptive ETA that learns from your real times', cells: [false, true, true] },
        ],
      },
      {
        title: 'Stock',
        rows: [
          { label: 'Recipe-linked inventory', cells: [false, true, true] },
          { label: 'Expected stock', cells: [false, true, true] },
          { label: 'Suggested reorder levels', cells: [false, true, true] },
          { label: 'Purchase suggestions', cells: [false, false, true] },
        ],
      },
      {
        title: 'Knowing what happened',
        rows: [
          { label: 'Full analytics', cells: [false, true, true] },
          { label: 'Ask your restaurant', cells: [false, true, true] },
          { label: 'Dead-hour offer suggestions', cells: [false, false, true] },
          { label: 'Mood engine', cells: [false, false, true] },
          { label: 'Kitchen narrator', cells: [false, false, true] },
          { label: 'Profitability analytics', cells: [false, false, true] },
          { label: 'Menu matrix', cells: [false, false, true] },
        ],
      },
      {
        title: 'Guests and kitchen',
        rows: [
          { label: 'Repeat-customer detection', cells: [false, true, true] },
          { label: 'Loyalty programme', cells: [false, true, true] },
          { label: 'Upsell suggestions', cells: [false, true, true] },
          { label: 'WhatsApp kitchen alerts', cells: [false, true, true] },
          { label: 'CSV menu import', cells: [false, true, true] },
        ],
      },
    ],
  },

  {
    key: 'restaurant',
    label: 'Restaurant',
    blurb: 'Tables, a floor to run, courses to time. Includes bars, hotels and room service.',
    tiers: ['Starter', 'Growth', 'Pro'],
    groups: [
      {
        title: 'The floor',
        rows: [
          { label: 'Live floor map', cells: [true, true, true] },
          { label: 'Split bills', cells: [true, true, true] },
          { label: 'Tables', cells: ['Up to 15', 'Unlimited', 'Unlimited'] },
          { label: 'Waitlist', cells: [false, true, true] },
          { label: 'Group ordering — one shared cart', cells: [false, true, true] },
          { label: 'Room service', cells: [false, true, true] },
          { label: 'Captain app', cells: [false, false, true] },
        ],
      },
      {
        title: 'The kitchen',
        rows: [
          { label: 'Wave KDS — courses fired separately', cells: [false, true, true] },
          { label: 'Course tracking on the guest’s phone', cells: [false, true, true] },
          { label: 'Adaptive ETA', cells: [false, true, true] },
          { label: 'Kitchen narrator', cells: [false, false, true] },
          { label: 'WhatsApp kitchen alerts', cells: [false, false, true] },
        ],
      },
      {
        title: 'Money',
        rows: [
          { label: 'Marketing Kit — reviews and your customer list', cells: [true, true, true] },
          { label: 'Online payments', cells: [false, true, true] },
          { label: 'Invoice PDF', cells: [false, true, true] },
          { label: 'Profit and loss', cells: [false, true, true] },
          { label: 'Your own delivery, with your riders', cells: [false, true, true] },
          { label: 'Profitability analytics', cells: [false, false, true] },
        ],
      },
      {
        title: 'Stock',
        rows: [
          { label: 'Recipe-linked inventory', cells: [false, true, true] },
          { label: 'Expected stock', cells: [false, true, true] },
          { label: 'Suggested reorder levels', cells: [false, true, true] },
          { label: 'Purchase suggestions', cells: [false, false, true] },
        ],
      },
      {
        title: 'The brain',
        rows: [
          { label: 'Ask your restaurant', cells: [false, true, true] },
          { label: 'Mood engine', cells: [false, true, true] },
          { label: 'Weekly digest', cells: [false, true, true] },
          { label: 'Dead-hour offer suggestions', cells: [false, true, true] },
          { label: 'Menu matrix', cells: [false, false, true] },
        ],
      },
      {
        title: 'Guests and resilience',
        rows: [
          { label: 'Repeat-customer detection', cells: [false, true, true] },
          { label: 'Loyalty programme', cells: [false, true, true] },
          { label: 'Upsell suggestions', cells: [false, true, true] },
          { label: 'Offline mode', cells: [false, true, true] },
          { label: 'WhatsApp', cells: [false, true, true] },
          { label: 'CSV menu import', cells: [false, true, true] },
        ],
      },
    ],
    note: 'Bars, hotel restaurants and hotel bars all price as Restaurant. Beyond a handful of outlets there is an Enterprise arrangement — the same as Pro, quoted against what you actually run rather than off a list.',
  },
];

export const PRICING_FAQS = [
  {
    q: 'Why is the full price not on this page?',
    a: `Because the honest answer depends on what you run, and a table would have to guess. ${PRICE_LINE} is the floor, and the rest is fifteen minutes on a call where we look at your outlet, your menu and your channels and give you one number for the year. If that number is more than you want to spend, we will say so rather than sell you the tier down and watch it not work.`,
  },
  {
    q: 'Is it per outlet or per device?',
    a: 'Per outlet. Counter, kitchen screen, kiosk, every manager’s phone — the number does not move, and staff logins are unlimited.',
  },
  {
    q: 'Do you take a commission on orders?',
    a: 'No. Not on your tables, not on your counter, not on your own delivery link. What you are quoted is what the software costs.',
  },
  {
    q: 'Is there a setup fee, or hardware to buy?',
    a: 'No setup fee. It runs on the phone, tablet or laptop already behind your counter. If you want printed tickets you need a thermal printer, and if you already have one it very likely works.',
  },
  {
    q: 'Are we locked in?',
    a: 'No. If you leave, you export your menu, orders, customers and stock and take them with you. Leaving is a decision you make once, not a contract you wait out.',
  },
  {
    q: 'What if we grow, or open a second outlet?',
    a: 'Tell us and we move you — the features switch on the same day and nothing has to be set up again. A second outlet is quoted the same way the first one was.',
  },
];
