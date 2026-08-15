/**
 * Content for the Platform pages under /features/*.
 *
 * Rewritten from the SEO deep-dive template these used to run on. Two rules
 * carried over from the homepage work, because the old copy broke both:
 *
 *   1. No invented numbers. The previous versions claimed QR ordering reduces
 *      wait times "by up to 70%" and that AI upselling lifts average order
 *      value "15-30%". Neither traces to anything we measured. Gone.
 *   2. No invented capabilities. The KDS page described Rail mode as
 *      "station-based routing — send items to the right station, each station
 *      sees only their items". RailView.jsx is a fire / queued / ready rail
 *      with a station FILTER on top; routing printed tickets to stations is a
 *      separate, flag-gated thing. Described as what it is.
 *
 * Every screen named here is a real captured frame in public/frames.
 */

export const PLATFORM = {
  'qr-ordering': {
    slug: 'qr-ordering',
    metaTitle: 'QR Ordering for Restaurants — Guests Order From Their Own Phone | RestroBomb',
    metaDescription:
      'A code on the table, the menu in their browser, the order on your kitchen screen. No app to install, no waiter relay. Real screens from the running product.',
    breadcrumb: 'QR ordering',

    eyebrow: 'At the table',
    title: 'No app. No waiter standing there.',
    titleAccent: 'No wrong order.',
    sub: 'The guest scans the code on the table and your menu opens in their browser — photos, prices, what is actually available right now. What they tap is what the kitchen gets, because nobody repeated it in between.',
    note: 'Demo data',

    sequence: { id: 'guest', shape: 'phone' },

    proofTitle: 'What is actually on their phone',
    proof: [
      { art: 'noapp', title: 'Nothing to install', line: 'It is a web page. It opens in whatever browser the phone already has, on a two-year-old Android as readily as a new iPhone.' },
      { art: 'note', title: 'Their own words on the order', line: 'Variants, add-ons, and a note for the kitchen — “no onions”, “extra spicy”, “it is her birthday”. Typed by the person who wants it.' },
      { art: 'stock', title: 'Only what you can actually cook', line: 'A dish whose stock has hit zero is already off the menu they are looking at. They never order the thing you have to apologise for.' },
      { art: 'pair', title: 'It suggests the pairing', line: 'The upsell sheet offers the drink or the special that goes with what they just added — every table, every order, without anybody having to remember.' },
      { art: 'clock', title: 'A real wait estimate', line: 'How long, based on what is actually on the pass right now, not a flat number somebody typed into a settings page once.' },
      { art: 'track', title: 'They watch it cook', line: 'Received, preparing, ready. Nobody has to catch a waiter’s eye to find out where their food is.' },
    ],

    howTitle: 'What it takes to switch it on',
    how: [
      { title: 'Print the codes', line: 'One per table, generated from your dashboard. Table tent, sticker, or on the bill — your call.' },
      { title: 'They scan', line: 'Phone camera, no app store, no download prompt. The menu is on screen in about a second.' },
      { title: 'The kitchen gets it', line: 'Straight to the kitchen board, and to the thermal printer too if you still want the paper.' },
      { title: 'You settle it', line: 'Cash, UPI, card or split, from the same spot on your floor map — or they pay online before you get there.' },
    ],

    alsoTitle: 'The same menu, four ways',
    also: [
      { art: 'table', name: 'At the table', line: 'A code per table, and the order lands against that table.' },
      { art: 'counter', name: 'Takeaway at the counter', line: 'One counter code, a token number instead of a table.' },
      { art: 'delivery', name: 'Delivery', line: 'Your own link, with address, delivery charge and minimum order.' },
      { art: 'kiosk', name: 'On a kiosk', line: 'The same menu on a tablet at the counter, with a tip and a token.' },
    ],

    faqs: [
      {
        q: 'What if the guest has no smartphone, or would rather not use it?',
        a: 'Your staff take the order the way they always did — the spot map on the dashboard is a full POS. QR ordering sits alongside it, not instead of it, and both land in the same place.',
      },
      {
        q: 'Do they have to pay online?',
        a: 'No. They can order and pay at the counter or on the table as usual. Online payment is there if you have it configured, and it is their choice either way.',
      },
      {
        q: 'What happens if the wifi drops mid-service?',
        a: 'The kitchen board keeps showing what it already has, and syncs when the connection returns. A guest with no signal cannot place a new order — that is when your staff punch it in for them.',
      },
      {
        q: 'Can two people at the same table order together?',
        a: 'Yes. A group cart with a six-digit join code lets everyone add to one order from their own phone, so it arrives and bills as one table.',
      },
    ],

    close: {
      title: 'See it on your own menu.',
      sub: 'Fifteen minutes. We put your menu behind a code and you order from your own phone.',
    },
  },

  'kitchen-display': {
    slug: 'kitchen-display',
    metaTitle: 'Kitchen Display System — Three Ways to Lay Out the Pass | RestroBomb',
    metaDescription:
      'Batch the same dish across tickets, work the queue in arrival order, or run a fire/queued/ready rail filtered to one station. Real screens from the running product.',
    breadcrumb: 'Kitchen display',

    eyebrow: 'On the pass',
    title: 'The paper never gets lost',
    titleAccent: 'if there is no paper.',
    sub: 'Orders land on a screen the moment they are placed — from the counter, the table code, the kiosk or your delivery link. How that screen is laid out is your choice, because a cafe making forty coffees an hour and a kitchen running courses do not want the same board.',
    note: 'Demo data',

    tabs: [
      {
        label: 'Make next',
        frame: 'kds/01-make',
        line: 'The same dish, grouped across every ticket that needs it. Four Pancakes is one job, not four.',
      },
      {
        label: 'Queue board',
        frame: 'kds/02-queue',
        line: 'Tickets in the order they arrived, each with its items and how long it has been on the pass.',
      },
      {
        label: 'Rail',
        frame: 'kds/03-rail',
        line: 'Firing now, queued behind it, ready to go — and a filter so a station sees only its own.',
      },
    ],

    proofTitle: 'What the board does for you',
    proof: [
      { title: 'Tick an item, not a ticket', line: 'Each line has its own tick, so a half-done order looks half-done. Done-all is there when the whole thing lands together.' },
      { title: 'Filtered by where it came from', line: 'All, dine-in, counter, delivery. A cafe at the counter and a rider waiting outside are not the same urgency.' },
      { title: 'The guest sees it move', line: 'Received, preparing, ready — the same status the kitchen sets is the one on the guest’s phone. No second system to update.' },
      { title: 'Age on every ticket', line: 'How long it has been sitting, going amber and then red, so the one that slipped is the one you notice.' },
      { title: 'Reject with a reason', line: 'When something genuinely cannot be made, it goes back with a reason attached instead of quietly never arriving.' },
      { title: 'Paper too, if you want it', line: 'Thermal KOTs print alongside the screen — station-tagged, prices stripped, special instructions in inverse. Screens fail; paper is a reasonable belt.' },
    ],

    howTitle: 'What it runs on',
    how: [
      { title: 'A browser', line: 'Any tablet, laptop or spare monitor. Most kitchens mount a cheap Android tablet and never think about it again.' },
      { title: 'No install', line: 'It is a URL. Log in once on the kitchen device and leave it open.' },
      { title: 'On a phone too', line: 'The board has a real phone layout, so the same view works from a handset when you are not at the pass.' },
      { title: 'Nothing to buy', line: 'No proprietary terminal, no per-screen licence.' },
    ],

    alsoTitle: 'If you cook in courses',
    also: [
      { name: 'Waves', line: 'Starters, then mains, then dessert — each wave fired and tracked separately rather than the whole ticket at once.' },
      { name: 'Stations', line: 'Name your stations and how many people work each, and the rail can be filtered down to one of them.' },
      { name: 'Station-tagged tickets', line: 'Printed KOTs carry the station tag, so the right slip reaches the right section.' },
    ],

    faqs: [
      {
        q: 'What hardware do we need?',
        a: 'Anything with a browser. A tablet on a stand is the usual choice. There is no dedicated terminal to buy and no per-screen charge.',
      },
      {
        q: 'Can we still print kitchen tickets?',
        a: 'Yes, and plenty of kitchens do both. Tickets print through a print agent on a Windows PC or an Android device, over Bluetooth or your network.',
      },
      {
        q: 'What if the kitchen screen goes down mid-service?',
        a: 'Orders keep arriving in the system and on the printer. When the screen comes back it shows everything that is still open — nothing is only ever on the screen.',
      },
      {
        q: 'Can different sections see different things?',
        a: 'Name your stations in settings and the rail can be filtered to one of them, so the person on cold prep is not reading the grill’s list. Printed tickets carry the station tag as well.',
      },
    ],

    close: {
      title: 'Put your menu on a board.',
      sub: 'Fifteen minutes. We load your dishes and you see how your pass would actually read.',
    },
  },
};
