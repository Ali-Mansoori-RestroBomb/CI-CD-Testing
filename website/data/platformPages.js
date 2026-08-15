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
    metaTitle: 'QR Ordering for Restaurants — No App, No Waiter Relay',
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
    metaTitle: 'Kitchen Display System — Three Ways to Lay Out the Pass',
    metaDescription:
      'Batch the same dish across tickets, work the queue in arrival order, or run a fire/queued/ready rail filtered to one station. Real screens, real product.',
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

  inventory: {
    slug: 'inventory',
    metaTitle: 'Restaurant Inventory That Counts Itself as You Sell',
    metaDescription:
      'Link a dish to what it is made of and every sale takes the ingredients out for you. A dish you cannot cook leaves the menu on its own. Real screens.',
    breadcrumb: 'Inventory',

    eyebrow: 'In the store',
    title: 'Stock that moves when you sell,',
    titleAccent: 'not when someone remembers.',
    sub: 'Tell it once what a dish is made of. After that, every order — table, counter, kiosk, delivery — takes the ingredients out on its way to the kitchen. You count once a day to check the books against the shelf, not to build them.',
    note: 'Demo data',

    sequence: { id: 'inv', shape: 'wide' },

    proofTitle: 'What it actually does between counts',
    proof: [
      { art: 'drawdown', title: 'Sales take stock out', line: 'A recipe links a dish to its ingredients, and every order that goes to the kitchen deducts them. Nobody has to key the same thing twice.' },
      { art: 'stock', title: 'A dish you cannot cook removes itself', line: 'When an ingredient runs out, every dish that needed it goes unavailable — on the guest’s menu, on the dashboard, on the kitchen board — in the same moment. No apology at the table.' },
      { art: 'ledger', title: 'Every movement is written down', line: 'Purchase, consumption, waste, adjustment, production. Each one is a signed line in a log that only ever gets appended to, so “where did it go” has an answer.' },
      { art: 'gauge', title: 'Told before it runs out, not after', line: 'Set the level you never want to drop below and the low-stock list is waiting when you open the page.' },
      { art: 'rupee', title: 'What the plate costs you', line: 'Ingredient prices roll up into a cost per dish and a margin beside it, so a menu price is a decision rather than a guess.' },
      { art: 'switch', title: 'Override it when the day calls for it', line: 'Mark a dish off by hand — for the evening, or until you turn it back on — and your decision sticks. Automatic goes back to automatic when you say so.' },
    ],

    howTitle: 'What the day looks like',
    how: [
      { title: 'Count once', line: 'Open the register, walk the store, type what is there. Grouped the way the store is — dairy, produce, dry goods — not in one alphabetical list.' },
      { title: 'Sell all day', line: 'Nobody touches inventory again. Orders deduct as they are punched, from every channel.' },
      { title: 'Check the two numbers', line: 'What the system expected against what you counted. They agree or they do not, and the gap is the thing worth five minutes.' },
      { title: 'Order what is short', line: 'The low-stock list is already made. Raise a purchase order against a supplier, receive it, and the stock goes back up.' },
    ],

    alsoTitle: 'The rest of the store',
    also: [
      { name: 'Suppliers and purchase orders', line: 'Who you buy each thing from, at what price, and a receiving step that puts it back on the shelf.' },
      { name: 'Waste log', line: 'Spoiled, dropped, comped. Logged as waste rather than quietly vanishing into a variance nobody can explain.' },
      { name: 'Preparations', line: 'The chutney, the sauce, the base — made from ingredients, then used by dishes. Costed the same way.' },
      { name: 'Stock take', line: 'A full physical count when you want one, separate from the daily register.' },
    ],

    faqs: [
      {
        q: 'Do we have to write a recipe for every dish before this is useful?',
        a: 'No. Start with the dozen items that move the most and the ingredients that cost the most — that is where the money and the stock-outs are. Dishes without a recipe simply do not deduct; nothing breaks, and you can add the rest whenever.',
      },
      {
        q: 'What happens when the count and the system disagree?',
        a: 'The register shows both numbers side by side and asks you to say why — wastage, a delivery short, a free pour. That reason is what makes next month’s numbers mean something. A gap on its own tells you nothing.',
      },
      {
        q: 'We buy in kilos but cook in grams. Does that work?',
        a: 'Yes. An ingredient carries the unit you buy it in and its price against that unit; a recipe line can be in the smaller unit and the cost converts.',
      },
      {
        q: 'Will it take a dish off the menu at the worst possible moment?',
        a: 'It takes off dishes it cannot make, which is the moment you would rather find out. If you would rather decide yourself, switch that dish to manual and it stays exactly where you put it.',
      },
    ],

    close: {
      title: 'Bring your top ten dishes.',
      sub: 'Fifteen minutes. We link them to ingredients and you watch an order pull stock out.',
    },
  },

  analytics: {
    slug: 'analytics',
    metaTitle: 'Restaurant Analytics — What Sold, What It Cost, What To Do',
    metaDescription:
      'What is selling, what has gone quiet, what each dish leaves after it costs you something, and what to order before it runs out. Real screens, real product.',
    breadcrumb: 'Analytics',

    eyebrow: 'At the end of the day',
    title: 'Reports are easy.',
    titleAccent: 'Knowing what to do is not.',
    sub: 'Every till gives you a sales total. This page opens on what has started selling and what has gone quiet, tells you what a dish leaves after it costs you something, and closes on a list of what to buy before it runs out.',
    note: 'Demo data',

    sequence: { id: 'analytics', shape: 'wide' },

    proofTitle: 'The questions it answers without being asked',
    proof: [
      { art: 'movers', title: 'What moved, and which way', line: 'Selling well and needs a look, side by side, against the same period last time — so a dish that quietly halved is not something you notice in three months.' },
      { art: 'clock', title: 'When the room actually fills', line: 'Breakfast, lunch and dinner as revenue, and the day hour by hour. Rostering is a different conversation once you can see it.' },
      { art: 'rupee', title: 'Revenue is not profit', line: 'Once a dish has a recipe, it carries what it cost to make. The bestseller and the money-maker are frequently not the same dish.' },
      { art: 'pair', title: 'Whether the upsell landed', line: 'How many suggestions were shown, how many were taken, and what the bill did when one was. A number you can act on rather than a feeling about the staff.' },
      { art: 'people', title: 'New against returning', line: 'How many came back, and how often. A busy month of first-timers and a busy month of regulars are different businesses.' },
      { art: 'list', title: 'It ends on a list, not a chart', line: 'What runs out first, roughly how many days you have, and what to order. That is the part of a report anybody uses.' },
    ],

    howTitle: 'How to read it in two minutes',
    how: [
      { title: 'Pick the period', line: 'Today, yesterday, this week, this month, or any two dates. Everything below re-reads at once.' },
      { title: 'Start at the movers', line: 'Selling well on the left, needs a look on the right. If nothing surprises you, you are done.' },
      { title: 'Check what it earned, not what it sold', line: 'Money-makers first, then the full dish table with cost and margin against every line.' },
      { title: 'Leave with the reorder list', line: 'The last card is what to buy. Take it to the supplier or raise the purchase order from it.' },
    ],

    alsoTitle: 'Things people ask it for',
    also: [
      { name: 'Export to PDF', line: 'The whole period as a document — for a partner, an accountant, or a landlord who wants numbers.' },
      { name: 'Revenue by table', line: 'Which spots earn and which are decoration. Awkward reading for most floor plans.' },
      { name: 'Every dish, labelled', line: 'Star, rising, quick win, high value — the whole menu ranked rather than a top five.' },
      { name: 'Channel by channel', line: 'Dine-in, counter, delivery and room service kept apart, because they do not cost the same to serve.' },
    ],

    faqs: [
      {
        q: 'How is this different from the sales report our current billing software prints?',
        a: 'A sales report tells you what came in. This tells you what it cost to earn, which dishes moved against last week, whether the suggested add-on was taken, and what to order tomorrow. The total is the least useful number on the page.',
      },
      {
        q: 'Do we need inventory set up for the profit numbers to work?',
        a: 'For cost and margin, yes — a dish knows what it costs because a recipe says what it is made of. Everything else on the page works from the orders alone, so it is useful from day one and gets sharper as you fill recipes in.',
      },
      {
        q: 'Can our manager see this without seeing everything else?',
        a: 'Yes. Roles decide which screens a person opens, so a manager can be given the numbers without the settings, the staff records or the bank details.',
      },
      {
        q: 'Is it live, or yesterday’s data?',
        a: 'Live. Pick “today” and it is counting the orders you are taking right now.',
      },
    ],

    close: {
      title: 'See a month of your own numbers.',
      sub: 'Fifteen minutes. Bring last month’s sales and we will show you the same page reading your menu.',
    },
  },
};
