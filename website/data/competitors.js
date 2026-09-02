/**
 * Content for the /vs/ pages and the homepage comparison section.
 *
 * ── The rule this file follows ────────────────────────────────────────────
 *
 * We make claims about RestroBomb. We do not make claims about anybody else.
 *
 * Comparative advertising is lawful in India — s.30(1) of the Trade Marks Act
 * permits nominative use of a competitor's mark — but only where the use is
 * honest and does not denigrate, and ASCI's code adds that every comparison
 * must be factual and capable of substantiation. An earlier version of this
 * file failed both tests in ways worth keeping written down so they are not
 * reintroduced:
 *
 *   - It asserted defects as fact: "Frequent crash complaints", "Long response
 *     times (documented)" — documented where? — and a row saying a named
 *     company "controls the relationship" and denies merchants their own
 *     customer data. A serious allegation with nothing behind it.
 *   - It graded competitors subjectively: "basic", "limited", "generic",
 *     "complex". None of that is substantiable, and all of it is denigration.
 *   - It quoted reviews attributed to "Industry analysis", "Multiple user
 *     reports" and "Restaurant owner, Mumbai" — sources nobody can check —
 *     under a heading reading "Real reviews from Capterra, SoftwareSuggest and
 *     TrustRadius", each with a one-star rating drawn beside it. Presenting
 *     unverifiable quotes as verified one-star reviews on named platforms is
 *     the single most actionable thing a marketing page can do.
 *   - It named two other companies — Domino's and Barbeque Nation — as a
 *     competitor's customers, which we have no standing to state.
 *   - It made absolutes about us too: "no crashes reported" is unprovable, and
 *     one bad night makes it false.
 *
 * ── Why there are no competitor reviews at all now ────────────────────────
 *
 * A previous pass kept four Petpooja quotes on the grounds that the platform
 * and year were real. They are gone as well, and the reasoning is worth
 * stating because it is a judgement, not a rule someone handed down:
 *
 * Selecting which of a stranger's reviews to reprint IS a claim about that
 * company — the claim being "this is what their customers think" — and it is
 * a claim made by the act of choosing, no matter how verbatim each quote is.
 * We cannot substantiate that claim, we would not accept it aimed at us, and
 * "we quoted it accurately" is a defence to misquotation, not to the
 * impression the section as a whole creates.
 *
 * If we ever want reviews back, the bar is: the URL of each review on file,
 * the sample not cherry-picked, and someone who is comfortable defending the
 * selection. Until then the comparison stands on what we do.
 */

/** Every capability below is one of ours, and every one is elsewhere on this site. */
export const COMPARE_ROWS = [
  {
    feature: 'What it costs',
    restrobomb: 'From ₹6,500 a year, quoted per outlet. No setup fee, no per-order commission, no lock-in.',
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
    restrobomb: 'No lock-in. Export your menu, orders, customers and stock, and go.',
    ask: 'What is the notice period, and what do I get back if I leave?',
  },
];

/* Asked on every /vs/ page, because they are the questions a switcher actually
   has. Answers stay about us; the one question that is really about the other
   vendor is answered by saying we will not answer it. */
const SHARED_FAQS = (name) => [
  {
    q: `Why is there no column saying what ${name} does?`,
    a: `Because we would be characterising somebody else's product from the outside, and getting one line wrong would be both unfair and actionable. Their pricing, their roadmap and their limits are theirs to state. What we can do is state ours plainly and hand you the questions that expose a difference either way — including where the answer favours them. Put the same list to us on a call.`,
  },
  {
    q: 'Can we run both for a while?',
    a: 'Yes, and plenty of people do for a day or two. Take orders on both, compare the day\'s totals at close, and switch fully when the numbers match. Nothing about our side depends on you having cancelled anything first.',
  },
  {
    q: 'What happens to our data if we leave?',
    a: 'You export it — menu, orders, customers, stock — and go. We are monthly, so leaving is a decision you make once rather than a contract you wait out.',
  },
  {
    q: 'Do you charge per outlet or per device?',
    a: 'Per outlet. Add as many devices as you want — counter, kitchen screen, a manager\'s phone, a kiosk at the till — without the bill moving.',
  },
];

export const COMPETITORS = {
  petpooja: {
    name: 'Petpooja',
    slug: 'petpooja',
    tagline: 'RestroBomb vs Petpooja',
    metaTitle: 'RestroBomb vs Petpooja — A Petpooja Alternative for Indian Kitchens',
    metaDescription:
      'What RestroBomb does, and the questions to put to Petpooja. QR ordering, kitchen display, own-rider delivery, a kiosk and an AI brain, from ₹6,500 a year.',

    title: 'The whole list,',
    titleAccent: 'on one bill.',
    sub: 'Counter billing, the guest’s own phone, your own delivery with your own riders, a self-order kiosk, the kitchen screen, inventory, the brain and the Marketing Kit. One product and one number for the year, not a base plan with the useful parts sold separately.',

    rows: COMPARE_ROWS,

    whyTitle: 'Why people move',
    why: [
      {
        title: 'One system, not five bills',
        description: 'Every channel a restaurant sells through bills into the same books, under one subscription — the counter, the table, your delivery link and the kiosk.',
      },
      {
        title: 'One number, and it is the whole number',
        description: 'From ₹6,500 a year, quoted per outlet against what you actually run. No setup fee, no per-order commission, and no module you find out about after you have signed.',
      },
      {
        title: 'Software that turns up during service',
        description: 'It tells you paneer will not last till dinner at 12:10, not in a report you open on the first of the month — and the button that reorders it is attached to the sentence.',
      },
      {
        title: 'Nothing to install',
        description: 'It runs on the phone, tablet or laptop already behind your counter. Add your menu, print the QR codes, go live.',
      },
    ],

    migrationNote: 'Most cafes are taking live orders the same afternoon. A larger kitchen with a long menu and printers to pair takes a day.',
    migration: [
      'Export your menu as a CSV — we will tell you which columns we need.',
      'We import it and read it back to you line by line, prices and variants included.',
      'Print the QR codes for your tables and pair the kitchen printer.',
      'Run both systems for a service if you want the comfort of comparing the totals.',
      'Go live. Staff training is about an hour, because the counter screen is the whole job.',
    ],

    faqs: [
      {
        q: 'We have years of history in our current system. Does it come across?',
        a: 'Your menu, your items and your customer list do, and that is what you operate on from day one. Historical order-by-order data usually stays where it is — export it before you close the account, and keep it as the archive it is.',
      },
      ...SHARED_FAQS('Petpooja'),
    ],

    close: {
      title: 'Put the two side by side.',
      sub: 'Fifteen minutes on your own menu, and you can judge it on your own screens rather than on ours.',
    },
  },

  dotpe: {
    name: 'DotPe',
    slug: 'dotpe',
    tagline: 'RestroBomb vs DotPe',
    metaTitle: 'RestroBomb vs DotPe — A DotPe Alternative Without Per-Order Commission',
    metaDescription:
      'What RestroBomb does, and the questions to put to DotPe. A flat subscription, no per-order commission, your own riders, and a customer list you can export.',

    title: 'A flat subscription,',
    titleAccent: 'and a customer list that is yours.',
    sub: 'One price per outlet whatever volume you do, with nothing taken per order. Your own delivery link, your own riders, your own rider app — and names, numbers and order history you can export today and message from your own WhatsApp.',

    rows: COMPARE_ROWS,

    whyTitle: 'Why people move',
    why: [
      {
        title: 'A flat fee you can plan around',
        description: 'One subscription per outlet, whatever volume you do, with no cut taken per order. A busy December costs the same as a quiet August, so the number goes into your budget rather than into a spreadsheet of estimates.',
      },
      {
        title: 'Your customer list is yours',
        description: 'Names, numbers and order history are exportable, and the Marketing Kit messages them from your own WhatsApp number rather than from ours. The relationship is between you and the person who ate your food.',
      },
      {
        title: 'Your own delivery, end to end',
        description: 'Your link, your riders, your rider app. The order lands in your delivery lane, you assign it from your phone, and the customer follows it without an aggregator in the middle.',
      },
      {
        title: 'One system for all four channels',
        description: 'Counter, the guest’s own phone, your delivery and a self-order kiosk, all billing into the same books and the same reports.',
      },
    ],

    migrationNote: 'The delivery link is the piece that needs planning — everything else can be live before it.',
    migration: [
      'Sign up and add your menu, or send us a CSV and we will do it.',
      'Print the QR codes for your tables and set up the counter.',
      'Add your riders and get them onto the rider app — it is a phone login, nothing to install.',
      'Point your delivery link at RestroBomb when you are ready, not before.',
      'Go live. Staff training is about an hour.',
    ],

    faqs: [
      {
        q: 'We get orders from Swiggy and Zomato too. Where do those go?',
        a: 'Into the same order list and the same kitchen screen as everything else, so your staff work one queue instead of three tablets. That runs through a connector on the counter PC and is switched on per outlet — worth a conversation about your specific setup.',
      },
      ...SHARED_FAQS('DotPe'),
    ],

    close: {
      title: 'See your own delivery flow end to end.',
      sub: 'Fifteen minutes: your menu behind a link, an order placed, a rider assigned, the customer tracking it.',
    },
  },

  posist: {
    name: 'POSist',
    slug: 'posist',
    tagline: 'RestroBomb vs POSist',
    metaTitle: 'RestroBomb vs POSist — A POSist Alternative With No Hardware to Buy',
    metaDescription:
      'What RestroBomb does, and the questions to put to POSist. Runs on hardware you already own, with QR ordering, a kiosk and an AI brain, from ₹6,500 a year.',

    title: 'No terminal to buy,',
    titleAccent: 'and no quarter-long rollout.',
    sub: 'It runs on the phone, tablet or laptop already behind your counter. Cafe and QSR modes are purpose-built rather than a large-format system with the difficult parts turned off — and the chain features are waiting when you open the second outlet.',

    rows: COMPARE_ROWS,

    whyTitle: 'Why people move',
    why: [
      {
        title: 'Nothing to buy',
        description: 'The dashboard has a real phone layout, so the floor map, the kitchen board and the cash register all work from a handset. A tablet on a stand is the usual kitchen screen, and it is a browser tab.',
      },
      {
        title: 'Nothing to install and nothing to schedule',
        description: 'From ₹6,500 a year, quoted per outlet, with no setup fee and no implementation phase to book. Menu, QR codes, printers and staff logins go in during one sitting.',
      },
      {
        title: 'Built for a cafe as well as a chain',
        description: 'Counter billing, batch-by-item on the kitchen screen and a kiosk at the till are designed for a cafe rather than adapted down from a large-format system. The chain roles, the group reporting and the multi-outlet menu are there when you need them.',
      },
      {
        title: 'Live in a day, not a quarter',
        description: 'Menu, QR codes, printers and staff logins in one sitting, with our team on the call. There is no implementation phase to schedule.',
      },
    ],

    migrationNote: 'The longest part is usually reading the menu back to you, and that is worth doing slowly.',
    migration: [
      'Export your menu and send it over in whatever shape it comes out.',
      'We import it and check it with you line by line — prices, variants, add-ons, taxes.',
      'Print the QR codes and pair the printers you already have.',
      'Run both for a service if you want to compare the day’s totals.',
      'Go live. Staff training is about an hour.',
    ],

    faqs: [
      {
        q: 'We run more than one outlet. Does that work the same way?',
        a: 'Yes — outlets sit under a group, staff are scoped to the outlets they actually work at, and the reporting rolls up across all of them. You are billed per outlet, so a second one costs what the first one does rather than moving you onto a different product.',
      },
      ...SHARED_FAQS('POSist'),
    ],

    close: {
      title: 'Try it on the hardware you have.',
      sub: 'Fifteen minutes on your own menu, on your own phone. Nothing to buy to find out.',
    },
  },
};
