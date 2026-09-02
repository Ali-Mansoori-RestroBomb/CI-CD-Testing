/**
 * The homepage FAQ, and only the homepage FAQ.
 *
 * This file used to key FAQs by route for eleven pages. Every one of those
 * pages now carries its own — the Platform pages from data/platformPages.js,
 * the /vs pages from data/competitors.js, /pricing and /faq from their own
 * files — so the other ten keys were dead data that nothing rendered and
 * nobody re-read. Which mattered, because of what was sitting in them:
 *
 *   - "RestroBomb is cloud-native (no crashes during peak service)" — an
 *     absolute about our own uptime that one bad night makes false.
 *   - "café plans from ₹999/month vs Petpooja's ₹10,000+/year minimum",
 *     "DotPe charges ₹15,000+/year", "POSist is enterprise-tier pricing and
 *     complexity" — unsourced assertions about three named companies'
 *     pricing, of exactly the kind data/competitors.js exists to prevent.
 *   - "AI Brain included in Growth tier vs as an expensive add-on" — a claim
 *     about how a competitor packages their product.
 *
 * Rewritten to the site's rules: what we do, checkable, and no characterising
 * anybody else. The comparison question now sends the reader to the /vs pages,
 * which answer it in the only way we can defend.
 *
 * Prices: the site publishes one figure and quotes the rest. See the note at
 * the top of data/pricing.js.
 */
export const PAGE_FAQS = {
  '/': [
    {
      question: 'What is RestroBomb?',
      answer:
        'One system for running a restaurant: billing at the counter, the guest ordering from their own phone, the kitchen display, your own delivery, a self-order kiosk, inventory, analytics and an AI brain. It runs in a browser on hardware you already own.',
    },
    {
      question: 'How is it different from what we use now?',
      answer:
        'Mostly that it is one product rather than a base system with the useful parts sold as modules, and that the software turns up during service instead of in a report at month end. We have a page for each of the systems people ask us about, listing what we do and the questions worth putting to them — we do not fill in a column on anybody else’s behalf.',
    },
    {
      question: 'Do my customers need to download an app?',
      answer:
        'No. They scan the code on the table and your menu opens in whatever browser their phone already has — a two-year-old Android as readily as a new iPhone.',
    },
    {
      question: 'How long does setup take?',
      answer:
        'A cafe with a short menu is usually taking real orders the same afternoon. A larger kitchen with a long menu, variants and printers to pair takes a day. The slow part is reading your menu back to you line by line, and that is worth doing slowly.',
    },
    {
      question: 'What happens if the internet goes down?',
      answer:
        'The kitchen board keeps showing what it already has and syncs when the connection returns, and orders your staff punch in are queued rather than lost. A guest with no signal cannot place a new order from their own phone — that is when your staff punch it in for them.',
    },
    {
      question: 'Does it handle Swiggy and Zomato orders?',
      answer:
        'They can land in the same order list and the same kitchen board as everything else, so your staff work one queue instead of three tablets. That runs through a connector on the counter PC and is switched on per outlet, so it is worth a conversation about your setup.',
    },
    {
      question: 'How much does it cost?',
      answer:
        'It starts at ₹6,500 a year and is quoted per outlet against what you actually run — unlimited devices, unlimited staff logins, no setup fee and no per-order commission. Fifteen minutes and you leave with one figure for the year.',
    },
    {
      question: 'Can we print bills and kitchen tickets?',
      answer:
        'Yes. Thermal printers over Bluetooth or your network, through a print agent that runs on a Windows PC or an Android device. If you already have a printer it very likely works.',
    },
  ],
};
