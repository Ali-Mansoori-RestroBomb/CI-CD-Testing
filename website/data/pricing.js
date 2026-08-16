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
