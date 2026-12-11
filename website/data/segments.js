/** Full copy for the two segment funnels. Consumed by components/site/SegmentPage.jsx. */

export const SEGMENTS = {
  cafes: {
    slug: 'cafes',
    sourcePage: 'for_cafes',
    meta: {
      title: 'Cafe & QSR Billing Software with Voice POS',
      description:
        'Fast counter POS for cafes, tea shops and QSRs: hotkey billing, voice orders, WhatsApp e-bills, cash register and daily reports. From ₹6,500 a year. Book a demo.',
    },
    hero: {
      headline: 'Bill faster than your barista can say ‘anything else?’',
      sub: 'Fast POS built for the counter: hotkeys, WhatsApp e-bills, cash register and a daily report on your phone. From ₹6,500 a year.',
    },
    pains: [
      { pain: 'Queue billing is slow at rush hour', answer: 'Hotkey POS punches an order in under 5 seconds — by touch or by voice.' },
      { pain: 'No idea what today actually made', answer: 'A daily report on your phone: sales, expenses, cash drawer and top items.' },
      { pain: 'Customers never come back', answer: 'WhatsApp e-bills, Google-review nudges and repeat-customer offers, built in.' },
    ],
    walkthrough: {
      title: 'A full counter, running in one screen',
      steps: [
        { title: 'Punch it on hotkeys', desc: 'Number keys and one-tap items ring up a bill in seconds. No hunting through menus at rush hour.' },
        { title: 'Capture the customer', desc: 'Name and phone in one row — so today’s walk-in becomes tomorrow’s regular.' },
        { title: 'Send the WhatsApp e-bill', desc: 'The receipt lands on the customer’s phone. No paper roll, no “can you email it?”' },
        { title: 'Track cash & expenses', desc: 'Opening float, cash in, UPI, petty expenses — the drawer reconciles itself at close.' },
        { title: 'Read today on your phone', desc: 'Sales, top items, payment split and dead hours — wherever you are, whenever you check.' },
      ],
    },
    voice: {
      title: 'Hands full? Just say it.',
      sub: 'Punch, settle and reprint without touching the screen — even mid-rush with wet hands.',
      commands: [
        'Chotu, do chai ek vada pav',
        'Chotu, bill settle karo — UPI',
        'Chotu, aaj ka sale kitna hua?',
      ],
    },
    proof: {
      title: '9 Teas runs 4 branches on RestroBomb',
      body: 'From a single counter to a growing chain, cafes across Mumbai bill, track and re-engage customers on RestroBomb every day.',
      logos: ['9 Teas', 'K-Town', 'Suto', 'Hira', 'Sip & Kush'],
    },
    pricingNote:
      'Starter includes the Marketing Kit — QR menu, Google-review booster and WhatsApp re-engagement — so a small counter goes digital without paying enterprise money.',
    faqs: [
      {
        q: 'Do I need to buy new hardware?',
        a: 'No. RestroBomb runs in any browser on the tablet, laptop or phone you already have. If you want a thermal printer or cash drawer, we help you pick one that works — but nothing is mandatory to start.',
      },
      {
        q: 'What happens if the internet drops mid-rush?',
        a: 'Billing keeps working through short drops and syncs the moment you’re back online, so the queue never stops. We’ll also help you set up a cheap 4G backup so a dead line is never a dead counter.',
      },
      {
        q: 'Does it understand Hindi and Hinglish?',
        a: 'Yes. The voice assistant is built for how Indian counters actually talk — “do chai ek vada pav” works out of the box. The whole interface stays simple enough for any staff member to pick up.',
      },
      {
        q: 'I already use Petpooja — can I switch mid-year?',
        a: 'Yes. We move your menu and set you up in about a day, and you can run both side by side until you’re confident. Most cafes switch over in a single quiet afternoon.',
      },
      {
        q: 'Will it print bills and KOTs like my current system?',
        a: 'Yes — thermal bills, kitchen tickets, and WhatsApp e-bills all work. You choose which printers handle which slips, and test prints confirm it before you go live.',
      },
      {
        q: 'How long does staff take to learn it?',
        a: 'About an hour. If your team can use WhatsApp, they can run RestroBomb — the counter screen is built around the few things a cashier does a hundred times a day.',
      },
    ],
  },

  restaurants: {
    slug: 'restaurants',
    sourcePage: 'for_restaurants',
    meta: {
      title: 'QR Ordering, KDS & Voice POS for Restaurants',
      description:
        'QR scan-to-order without app installs, kitchen display, live table map and inventory that auto-86s dishes. Voice-operated restaurant POS. Book a demo.',
    },
    hero: {
      headline: 'Every table, every order, every plate — under control.',
      sub: 'QR ordering without app installs, kitchen display, a live table map and inventory that turns off a dish the moment stock dies.',
    },
    pains: [
      { pain: 'Wrong orders reach the kitchen', answer: 'Customers order from their own phone — the kitchen sees exactly what they typed.' },
      { pain: 'Waiters run back and forth all night', answer: 'Orders fire straight to the kitchen screen; waiters serve, not shuttle.' },
      { pain: 'Dishes sell after the stock is gone', answer: 'Live inventory auto-86s a dish the moment its ingredients run out.' },
    ],
    walkthrough: {
      title: 'From scan to served, one connected flow',
      steps: [
        { title: 'Customer scans the table QR', desc: 'The menu opens in their browser — no app to download, no counter queue to join.' },
        { title: 'They order and track from their phone', desc: 'Every item is typed by the guest, so nothing is lost in translation on the way to the pass.' },
        { title: 'The kitchen screen fires the ticket', desc: 'Orders land on the KDS instantly, sequenced by station — no paper KOTs, no shouting across the line.' },
        { title: 'Inventory deducts and auto-86s', desc: 'Each order draws down stock; when an ingredient runs out, the dish flips unavailable on every screen automatically.' },
        { title: 'You watch it all, live, from anywhere', desc: 'Table map, live orders and today’s numbers on your phone — whether you’re at the pass or out of town.' },
      ],
    },
    voice: {
      title: 'Run the floor without a free hand.',
      sub: 'Settle a table, flag a stock-out or check the pass — all by voice, screen untouched.',
      commands: [
        'Chotu, table 4 settle karo',
        'Chotu, paneer tikka out of stock',
        'Chotu, kitchen mein kya pending hai?',
      ],
    },
    proof: {
      title: 'Busy dine-ins trust RestroBomb on the floor',
      body: 'From kebab houses to full-service kitchens, restaurants across Mumbai run their tables, tickets and stock on RestroBomb every service.',
      logos: ['Kebabji', 'K-Town', 'Zaatar', 'Vindhya'],
    },
    pricingNote:
      'QR ordering, KDS and inventory are plan-tier features — we’ll size the right plan on your demo call so you pay for exactly what your floor needs.',
    faqs: [
      {
        q: 'Do customers need to download an app to order?',
        a: 'No. They scan the table QR and the menu opens straight in their phone’s browser. No install, no login, no friction — which is exactly why guests actually use it.',
      },
      {
        q: 'Is the table QR secure — can someone order for another table?',
        a: 'Each QR is tied to its own table session, so orders and bills stay on the right table. Staff can open, transfer or close a session, and nothing settles without your team’s confirmation.',
      },
      {
        q: 'What hardware does the kitchen display need?',
        a: 'Any screen with a browser — a cheap Android TV, a tablet or a spare monitor. No special KDS box to buy; you point the screen at RestroBomb and tickets start flowing.',
      },
      {
        q: 'Can it print proper GST bills?',
        a: 'Yes. RestroBomb generates GST-compliant invoices with your tax details, and you can print or share them on WhatsApp. Split payments and part-bills are handled cleanly too.',
      },
      {
        q: 'We have multiple floors and a lot of tables — does that work?',
        a: 'Yes. The live table map handles multiple floors and sections, room service and counters, so a full house stays readable at a glance and no table gets lost.',
      },
      {
        q: 'What if the internet drops during service?',
        a: 'Core ordering and billing ride through short drops and sync on reconnect, so service doesn’t stall. We’ll help you add an inexpensive 4G backup so a flaky line never freezes the floor.',
      },
    ],
  },
};
