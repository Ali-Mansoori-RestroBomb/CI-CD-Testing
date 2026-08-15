/**
 * Comparison data for the /vs/ pages and the homepage comparison section.
 *
 * ── The rule this file now follows ────────────────────────────────────────
 *
 * We make claims about RestroBomb. We do not make claims about anybody else.
 *
 * Comparative advertising is lawful in India — s.30(1) of the Trade Marks Act
 * permits nominative use of a competitor's mark — but only where the use is
 * honest and does not denigrate. ASCI's code adds that every comparison must
 * be factual and capable of substantiation. The previous version of this file
 * failed both tests in ways worth writing down so they are not reintroduced:
 *
 *   - It asserted defects as fact: "Frequent crash complaints", "Long response
 *     times (documented)" — documented where? — and a row saying a named
 *     company "controls the relationship" and denies merchants their own
 *     customer data. That is a serious allegation with nothing behind it.
 *   - It graded competitors subjectively: "basic", "limited", "generic",
 *     "complex". None of that is substantiable, and all of it is denigration.
 *   - It quoted reviews attributed to "Industry analysis", "Multiple user
 *     reports" and "Restaurant owner, Mumbai" — sources that cannot be
 *     checked — while ComparisonDeepDive.jsx captioned the whole block "Real
 *     reviews from Capterra, SoftwareSuggest, and TrustRadius" and drew a
 *     one-star rating beside each. Presenting unverifiable quotes as verified
 *     one-star reviews on named platforms is the single most actionable thing
 *     a marketing site can do.
 *   - It named two other companies — Domino's and Barbeque Nation — as a
 *     competitor's customers, which we have no standing to state.
 *   - It made absolutes about us as well: "no crashes reported" is unprovable
 *     and one bad night makes it false.
 *
 * So the comparison table no longer has a column of assertions about them. It
 * has what we do, and the question to ask them. A buyer gets something more
 * useful than our opinion of a rival, and every cell is something we can
 * stand behind in front of a lawyer.
 *
 * Reviews are kept ONLY where the platform and year are real and the quote is
 * verbatim. Petpooja's four are. DotPe's and POSist's were not, and are gone
 * rather than replaced — an empty section is better than an invented one.
 */

/** Shown wherever quoted reviews appear, so nobody reads them as typical. */
export const REVIEW_DISCLAIMER =
  'Quoted verbatim from public review sites, with the platform and year as published. '
  + 'They are individual opinions, not a survey, and we do not claim they represent '
  + 'any vendor’s typical customer.';

/** Every capability below is one of ours, and every one is on this site. */
export const COMPARE_ROWS = [
  {
    feature: 'What it costs',
    restrobomb: 'Every plan and price published — ₹999 to ₹9,599 a month, monthly, no lock-in.',
    ask: 'What is the all-in cost for a year — licence, hardware, setup and any per-order fee?',
  },
  {
    feature: 'At the counter',
    restrobomb: 'Runs on a phone, tablet or laptop you already own.',
    ask: 'What hardware do I have to buy, and can I bill from my phone if the terminal dies?',
  },
  {
    feature: 'At the table',
    restrobomb: 'Guest scans the code and orders from their own phone. No app to install.',
    ask: 'Can a guest order and pay from their own phone without downloading anything?',
  },
  {
    feature: 'Your own delivery',
    restrobomb: 'Your link, your riders, your rider app. No commission on the way through.',
    ask: 'Do I pay a commission on orders that come through my own delivery link?',
  },
  {
    feature: 'At the counter, unattended',
    restrobomb: 'Self-order kiosk with upsell, tip and token — resets itself between guests.',
    ask: 'Is there a self-order kiosk mode, and is it extra?',
  },
  {
    feature: 'Who owns the customer',
    restrobomb: 'You do. Names, numbers and order history are exportable, and yours to message.',
    ask: 'Can I export my full customer list today, and who is allowed to market to it?',
  },
  {
    feature: 'When stock runs out',
    restrobomb: 'The dish switches itself off on the QR menu, the kiosk and the counter.',
    ask: 'When an ingredient hits zero, what happens to the dishes that use it?',
  },
  {
    feature: 'What the software tells you',
    restrobomb: 'Twelve brain skills that turn up during service with the fix attached.',
    ask: 'Does it tell me what to do, or do I have to go and read a report to find out?',
  },
  {
    feature: 'After the bill',
    restrobomb: 'Marketing Kit — Google reviews, WhatsApp campaigns, your own customer list.',
    ask: 'What does it do to bring a customer back, and is that a separate product?',
  },
  {
    feature: 'Getting out',
    restrobomb: 'Monthly. Export your data and go.',
    ask: 'What is the notice period, and what do I get back if I leave?',
  },
];

export const COMPETITORS = {
  petpooja: {
    name: 'Petpooja',
    slug: 'petpooja',
    tagline: 'RestroBomb compared with Petpooja',
    metaTitle: 'RestroBomb vs Petpooja 2026 — Petpooja Alternative for Indian Restaurants',
    metaDescription: 'RestroBomb vs Petpooja: published flat pricing from ₹999/mo, QR ordering, kitchen display, own-rider delivery, kiosk and an AI brain. See the list and the questions to ask.',
    heroHeadline: 'RestroBomb vs Petpooja',
    heroSubtitle: 'Published flat pricing, and the whole list in one system.',
    priceRange: 'Quoted per outlet',
    /* Verbatim, with the platform and year exactly as published. Do not add a
       quote here without both. */
    realComplaints: [
      {
        quote: 'The system is slow, unreliable, and full of glitches, which cause unnecessary delays during peak hours. Customer support has long response times and no proper resolution.',
        source: 'SoftwareSuggest verified review, 2025',
      },
      {
        quote: 'Many features were overpromised during sales but underdelivered in reality, making it difficult to manage day-to-day operations smoothly.',
        source: 'SoftwareSuggest verified review, 2025',
      },
      {
        quote: 'The online item on/off and add-on features sometimes do not work properly, causing frustration.',
        source: 'TrustRadius verified review',
      },
      {
        quote: 'Nothing. We used to be a genuine customer for many years but recent careless behaviour is pathetic. They take advance payment and do not respond.',
        source: 'Capterra verified review, 2025',
      },
    ],
    comparisonRows: COMPARE_ROWS,
    whySwitch: [
      {
        title: 'One system, not five bills',
        description: 'Counter billing, the guest\'s own phone, your own delivery with your own riders, a self-order kiosk, the kitchen screen, inventory, the brain and the Marketing Kit are one product on one plan.',
      },
      {
        title: 'The price is on the website',
        description: 'Every plan and every number is published, monthly, with no lock-in. You can work out your annual cost before anybody calls you.',
      },
      {
        title: 'Software that turns up during service',
        description: 'It tells you paneer will not last till dinner at 12:10, not in a report you open on the first of the month — and the button that reorders it is attached to the sentence.',
      },
      {
        title: 'Nothing to install',
        description: 'It runs on the phone, tablet or laptop you already own. Add your menu, print the QR codes, go live.',
      },
    ],
    migrationSteps: [
      'Export your menu as CSV',
      'We import it for you and check it line by line',
      'Print the QR codes for your tables',
      'Run both systems for a day if you want the comfort',
      'Go live — staff training takes about an hour',
    ],
  },

  dotpe: {
    name: 'DotPe',
    slug: 'dotpe',
    tagline: 'RestroBomb compared with DotPe',
    metaTitle: 'RestroBomb vs DotPe 2026 — DotPe Alternative With Flat Published Pricing',
    metaDescription: 'RestroBomb vs DotPe: flat published pricing, your own delivery link and riders, an exportable customer list, kitchen display, kiosk and an AI brain. See the list and the questions to ask.',
    heroHeadline: 'RestroBomb vs DotPe',
    heroSubtitle: 'Flat published pricing, and a customer list you can export.',
    priceRange: 'Quoted per outlet',
    // No verifiable published reviews on hand. An empty section is better than
    // an invented one — see the note at the top of this file.
    realComplaints: [],
    comparisonRows: COMPARE_ROWS,
    whySwitch: [
      {
        title: 'A flat fee you can plan around',
        description: 'One published monthly price per outlet, whatever volume you do. Work out the year before anybody calls you.',
      },
      {
        title: 'Your customer list is yours',
        description: 'Names, numbers and order history are exportable, and the Marketing Kit messages them from your own WhatsApp.',
      },
      {
        title: 'Your own delivery, end to end',
        description: 'Your link, your riders, your rider app — the order lands in your delivery lane and you assign it from your phone.',
      },
      {
        title: 'One system for all four channels',
        description: 'Counter, the guest\'s own phone, your delivery and a self-order kiosk, all billing into the same books.',
      },
    ],
    migrationSteps: [
      'Sign up and add your menu, or send us a CSV',
      'Print the QR codes for your tables',
      'Point your delivery link at RestroBomb',
      'Run both for a day if you want the comfort',
      'Go live — staff training takes about an hour',
    ],
  },

  posist: {
    name: 'POSist',
    slug: 'posist',
    tagline: 'RestroBomb compared with POSist',
    metaTitle: 'RestroBomb vs POSist 2026 — POSist Alternative for Cafes and Small Chains',
    metaDescription: 'RestroBomb vs POSist: published flat pricing from ₹999/mo, no hardware to buy, QR ordering, kiosk, own-rider delivery and an AI brain. See the list and the questions to ask.',
    heroHeadline: 'RestroBomb vs POSist',
    heroSubtitle: 'Published flat pricing, on hardware you already own.',
    priceRange: 'Quoted per outlet',
    realComplaints: [],
    comparisonRows: COMPARE_ROWS,
    whySwitch: [
      {
        title: 'Nothing to buy',
        description: 'It runs on the phone, tablet or laptop already behind your counter. The dashboard has a real phone layout, so the floor, the kitchen board and the cash register all work from a handset.',
      },
      {
        title: 'The price is on the website',
        description: 'Every plan and every number is published, monthly, with no lock-in.',
      },
      {
        title: 'Built for a cafe as well as a chain',
        description: 'Cafe and QSR modes are purpose-built — counter billing, batch-by-item on the kitchen screen, a kiosk at the till — and the chain features are there when you open the second outlet.',
      },
      {
        title: 'Live in a day, not a quarter',
        description: 'Menu, QR codes, printers and staff logins in one sitting, with our team on the call.',
      },
    ],
    migrationSteps: [
      'Export your menu and send it over',
      'We import and check it line by line',
      'Print the QR codes for your tables',
      'Run both for a day if you want the comfort',
      'Go live — staff training takes about an hour',
    ],
  },
};
