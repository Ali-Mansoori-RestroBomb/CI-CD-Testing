/**
 * Every frame the homepage renders, declared as data.
 *
 * Anchors are roles, placeholders and visible text rather than CSS classes:
 * the app is Tailwind, so class strings churn with every restyle while an
 * accessible name is part of the app's contract with its users.
 *
 * `clip` is in CSS pixels of the declared viewport, before DPR. `width` is
 * the width the frame is finally delivered at.
 *
 * Every frame in a sequence MUST share a clip size and delivered width.
 * FrameSequence stacks them absolutely and cross-fades; mixed aspect ratios
 * would make the container jump on every step.
 *
 * `hotspotFrom` names the element the *next* step acts on. The capture
 * measures that element's real position and stores it as a fraction of the
 * frame — that fraction drives both the tap indicator and the zoom origin, so
 * the transition dives into the control that was actually pressed. Hardcoded
 * coordinates would drift the first time the app's layout moved.
 *
 * Two pre-actions repeat on every dashboard shot and are written out per shot
 * rather than hidden in the driver — a shot should be readable on its own:
 *   - "Not now" dismisses the cash-register nag, which otherwise covers the
 *     middle of any operational screen.
 *   - "Collapse sidebar" pins the nav to an icon rail. The expanded sidebar
 *     ends in the signed-in account's email; collapsing it keeps the frame
 *     about the product rather than about our capture tenant.
 *
 * Order matters. Shot 04 punches the Spot 4 order, so 01-03 (which show that
 * spot free and its order being built) must run first, and 05 depends on 04
 * having sent something to the kitchen. Re-runs need the reset documented in
 * README.md, otherwise the floor starts dirty.
 */

// 16:9, not 4:3. A 1440x1080 frame rendered ~1050px tall in the section
// container and the section ran longer than a screenful on its own.
const FLOOR_VIEWPORT = { width: 1600, height: 900 };
const FLOOR_CLIP = { x: 0, y: 0, width: 1600, height: 900 };
const FLOOR_WIDTH = 1180;

const DISMISS = [
  { type: 'click', target: 'role:button/Not now', optional: true },
  { type: 'click', target: 'role:button/Collapse sidebar' },
  // The notification ticker slides in whenever an order lands mid-capture, and
  // an amber "New PWA order ORD-0161 — delivery" bar across the top of an
  // inventory screen is noise about a different feature. Optional: on a quiet
  // run there is nothing to dismiss.
  { type: 'click', target: 'label:Dismiss', optional: true },
];

// The phone dashboard has a bottom nav instead of a sidebar, so there is
// nothing to collapse — and the live-order banner is the thing in the way.
const MOBILE_DISMISS = [
  { type: 'click', target: 'role:button/Not now', optional: true },
  { type: 'click', target: 'label:Dismiss', optional: true },
];

const OPEN_SPOT_4 = [
  { type: 'click', target: 'role:button/4 NON-AC FREE' },
  { type: 'wait', target: 'placeholder:Search items…' },
];

const ADD_TWO = [
  { type: 'click', target: 'text:Mushroom' },
  { type: 'click', target: 'text:Garlic Bread' },
];

// Guest surfaces are a phone, so they are captured as one. The rider app is a
// phone too, which is why a delivery sequence can run guest frames and rider
// frames back to back without the container jumping.
const PHONE_VIEWPORT = { width: 390, height: 844 };
const PHONE_CLIP = { x: 0, y: 0, width: 390, height: 844 };
const PHONE_WIDTH = 420;

// A counter kiosk is a portrait tablet, not a phone and not a desktop.
const KIOSK_VIEWPORT = { width: 900, height: 1200 };
const KIOSK_CLIP = { x: 0, y: 0, width: 900, height: 1200 };
const KIOSK_WIDTH = 520;

const GUEST_TABLE = '/r/{rid}/t/{table}';

// The rider app has its own auth, so every fleet shot signs in for itself.
// Credentials are the local seed's (`seedDemoData.js` hardcodes demo123) and
// resolve from .env.capture, so nothing real is committed here.
const RIDER_LOGIN = [
  { type: 'fill', target: 'placeholder:Your phone number', value: '{riderPhone}' },
  { type: 'fill', target: 'placeholder:Password', value: '{riderPassword}' },
  { type: 'click', target: 'role:button/Log in' },
  { type: 'wait', target: 'text:My deliveries' },
];

const ADD_TWO_KIOSK = [
  { type: 'click', target: 'label:Add Pancakes' },
  { type: 'click', target: 'label:Add Eggs Benedict' },
];

export const SHOTS = [
  {
    id: 'floor/01-map',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/4 NON-AC FREE',
    actions: [...DISMISS],
    hotspotFrom: 'role:button/4 NON-AC FREE',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The live floor grouped into AC and non-AC spots, with the delivery lane and takeaway token above and Free, Running and Bill filters',
    caption: 'Your whole floor on one screen',
  },
  {
    id: 'floor/02-spot',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/4 NON-AC FREE',
    actions: [...DISMISS, ...OPEN_SPOT_4],
    hotspotFrom: 'text:Mushroom',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Spot 4 opened: the menu as number-keyed tiles grouped by category, with an empty order panel and keyboard shortcuts along the bottom',
    caption: 'Tap a spot — the menu opens against it',
  },
  {
    id: 'floor/03-items',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/4 NON-AC FREE',
    actions: [...DISMISS, ...OPEN_SPOT_4, ...ADD_TWO],
    hotspotFrom: 'role:button/Punch',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Two items on the Spot 4 order with GST broken out and a running total, beside suggested add-ons for the customer',
    caption: 'Items, tax and total add themselves up — with an upsell suggested',
  },
  {
    id: 'floor/04-settle',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/4 NON-AC FREE',
    actions: [
      ...DISMISS,
      ...OPEN_SPOT_4,
      ...ADD_TWO,
      { type: 'click', target: 'role:button/Punch' },
      // Punching returns to the floor; the spot is now running.
      { type: 'wait', target: 'role:button/4 NON-AC MAKING' },
      { type: 'click', target: 'role:button/4 NON-AC MAKING' },
      { type: 'click', target: 'role:button/Bill' },
      { type: 'wait', target: 'text:PAYMENT' },
    ],
    hotspotFrom: 'role:button/Settle & print bill',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The settle sheet for Spot 4 itemising the bill with GST, offering cash, UPI, card or split payment and printed or WhatsApp bills',
    caption: 'Bill it — cash, UPI, card or split, printed or on WhatsApp',
  },
  {
    id: 'floor/05-kitchen',
    app: 'dashboard',
    route: '/kitchen',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:MAKE NOW',
    actions: [
      { type: 'click', target: 'role:button/Not now', optional: true },
      { type: 'click', target: 'role:button/Collapse sidebar', optional: true },
    ],
    hotspotFrom: 'role:button/DONE ALL',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The kitchen board showing the same order queued to make now, with each item tickable and a done-all action',
    caption: 'And the kitchen already has it',
  },

  // ── The guest's own phone, from the table QR ──
  {
    id: 'guest/01-menu',
    app: 'pwa',
    route: GUEST_TABLE,
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Curated for you',
    actions: [],
    hotspotFrom: 'role:button/Add',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The guest menu on a phone showing the cafe name, its rating, a live wait estimate, category chips and photo dish cards',
    caption: 'Scan the QR — the menu opens on the guest’s own phone',
  },
  {
    id: 'guest/02-added',
    app: 'pwa',
    route: GUEST_TABLE,
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:No thanks',
    actions: [{ type: 'click', target: 'role:button/Add' }],
    hotspotFrom: 'text:+ Add',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'An upsell sheet offering tonight’s special and two other dishes, each with its price and an add button, over the menu',
    caption: 'It upsells for you — every table, every order, without being asked',
  },
  {
    id: 'guest/03-cart',
    app: 'pwa',
    route: GUEST_TABLE,
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:Bill details',
    actions: [
      // Taking the upsell is also what clears the sheet off the bottom nav,
      // so the Cart tab is clickable again. Navigating to /cart directly does
      // not work: a full page load drops the cart and the route bounces back
      // to the menu.
      { type: 'click', target: 'text:+ Add' },
      { type: 'click', target: 'text:Cart' },
    ],
    hotspotFrom: 'text:Place order',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The guest cart itemising the order with a promo code field, bill details, a kitchen note and today’s recommendations',
    caption: 'Their cart, their promo code, their note for the kitchen',
  },
  {
    id: 'guest/04-placed',
    app: 'pwa',
    route: GUEST_TABLE,
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:Order confirmed',
    actions: [
      { type: 'fill', target: 'placeholder:Name', value: 'Ananya' },
      { type: 'fill', target: 'placeholder:Phone', value: '9820011122' },
      { type: 'click', target: 'text:Place order' },
    ],
    hotspotFrom: 'role:button/Notify me when ready',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The confirmation screen with the order number, a received-to-picked-up progress rail and a ready-in estimate',
    caption: 'Placed. They watch it cook — nobody has to ask a waiter',
  },

  /* ── Delivery you run yourself ──
     Shows no guest screens at all. The delivery menu, cart and confirmation are
     the table-QR ones with a different label on them, and the section above
     already spends four frames on that flow — running them again here made two
     consecutive sections open on near-identical pictures. What is actually
     yours about delivery is everything after the order arrives: your lane,
     your rider, your app. So the sequence starts at the dispatch.

     Needs an unassigned delivery order in the lane to photograph; see the
     reset in README.md. */
  {
    id: 'delivery/01-assign',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/Assign rider',
    actions: [
      ...MOBILE_DISMISS,
      { type: 'click', target: 'role:button/Assign rider' },
      // Anchored on the rider's number, not their name: the lane card behind
      // the sheet carries the same name, and that copy sits under the scrim
      // where it cannot be clicked. Only the sheet lists phone numbers.
      { type: 'wait', target: 'text:9876543210' },
    ],
    hotspotFrom: 'text:9876543210',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The delivery lane on the owner’s phone with a sheet open listing every rider on the team and their number',
    // Captions describe the frame; the journey label and the tap prompt carry
    // the narration. Repeating the label here just says it twice.
    caption: 'Every rider on your team, one tap away',
  },
  {
    id: 'delivery/02-sendout',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'role:button/Send out',
    actions: [{ type: 'click', target: 'text:9876543210' }],
    hotspotFrom: 'role:button/Send out',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The same lane with the rider’s name against the order and a send-out action beside it, next to the other runs already out',
    caption: 'Their name goes on the order, beside the runs already out',
  },
  {
    id: 'delivery/03-rider',
    app: 'fleet',
    route: '/login',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'placeholder:Your phone number',
    actions: [...RIDER_LOGIN],
    hotspotFrom: 'text:#ORD-',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The rider app listing runs to collect with their delivery addresses, above the ones already delivered',
    caption: 'Their runs to collect, and the ones already dropped',
  },
  {
    id: 'delivery/04-run',
    app: 'fleet',
    route: '/login',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:Delivery address',
    actions: [{ type: 'click', target: 'text:#ORD-' }],
    hotspotFrom: 'role:button/Picked up',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'A single delivery run showing the address, a call button, every item on the order and the total to collect',
    caption: 'The address, every item, and the total to collect',
  },

  // ── The counter kiosk ──
  {
    id: 'kiosk/01-attract',
    app: 'pwa',
    route: '/r/{rid}/kiosk',
    viewport: KIOSK_VIEWPORT,
    dpr: 2,
    waitFor: 'text:TAP ANYWHERE TO ORDER',
    actions: [],
    hotspotFrom: 'text:TAP ANYWHERE TO ORDER',
    clip: KIOSK_CLIP,
    width: KIOSK_WIDTH,
    alt: 'The kiosk attract screen carrying the cafe name and an invitation to tap anywhere to order',
    caption: 'A tablet at the counter, waiting',
  },
  {
    id: 'kiosk/02-menu',
    app: 'pwa',
    route: '/r/{rid}/kiosk',
    viewport: KIOSK_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'placeholder:Search the menu',
    actions: [
      { type: 'click', target: 'text:TAP ANYWHERE TO ORDER' },
      { type: 'click', target: 'role:button/Dine-in' },
    ],
    hotspotFrom: 'label:Add Pancakes',
    clip: KIOSK_CLIP,
    width: KIOSK_WIDTH,
    alt: 'The kiosk menu with category rails down the side, a search field, a suggest-me button and large dish cards',
    caption: 'They pick dine-in or takeaway, then order it themselves',
  },
  {
    id: 'kiosk/03-cart',
    app: 'pwa',
    route: '/r/{rid}/kiosk',
    viewport: KIOSK_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:Your cart',
    actions: [...ADD_TWO_KIOSK, { type: 'click', target: 'text:View order' }],
    hotspotFrom: 'role:button/Checkout',
    clip: KIOSK_CLIP,
    width: KIOSK_WIDTH,
    alt: 'The kiosk cart with per-item notes, an optional tip, further suggestions and the tax split out of the total',
    caption: 'It upsells, it takes a tip, it splits the tax',
  },
  {
    id: 'kiosk/04-token',
    app: 'pwa',
    route: '/r/{rid}/kiosk',
    viewport: KIOSK_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'text:YOUR TOKEN',
    actions: [
      { type: 'click', target: 'role:button/Checkout' },
      { type: 'fill', target: 'placeholder:Enter name', value: 'Ananya' },
      { type: 'click', target: 'role:button/Continue' },
    ],
    hotspotFrom: 'role:button/Done',
    clip: KIOSK_CLIP,
    width: KIOSK_WIDTH,
    alt: 'The kiosk token screen showing the order token, the amount to pay at the counter and a countdown before it resets',
    caption: 'Token up, order in the kitchen, queue gone',
  },

  // ── The Marketing Kit ──
  {
    id: 'marketing/01-move',
    app: 'dashboard',
    route: '/marketing-kit',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Your Marketing Kit',
    actions: [{ type: 'click', target: 'label:Dismiss', optional: true }, ...DISMISS],
    hotspotFrom: 'role:button/Use',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The Marketing Kit home with today’s move written against today’s weather, a ready-to-send WhatsApp message and the daily special field',
    caption: 'Every morning it hands you the one thing to post',
  },
  {
    id: 'marketing/02-campaigns',
    app: 'dashboard',
    route: '/marketing-kit/campaigns',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Send an offer',
    actions: [{ type: 'click', target: 'label:Dismiss', optional: true }, ...DISMISS],
    hotspotFrom: 'role:button/Write with AI',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The campaigns screen with audiences for everyone, regulars and lapsed customers, and a WhatsApp offer being written',
    caption: 'Your own customers, segmented — not an ad you rent',
  },
  {
    id: 'marketing/03-reviews',
    app: 'dashboard',
    route: '/marketing-kit/reviews',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Recent Google reviews',
    actions: [{ type: 'click', target: 'label:Dismiss', optional: true }, ...DISMISS],
    // Scrolled past the Google card on purpose. It is genuinely empty until an
    // owner connects a Place ID, and photographing a "not set up yet" message
    // would sell the feature short — the QR reviews below it are the half this
    // capture tenant actually has, and the half that is ours.
    scrollTo: 'text:QR reviews',
    hotspotFrom: 'text:Posted to Google',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The reviews screen listing reviews captured from table QR codes, each tagged with what the guest praised and whether they posted it to Google',
    caption: 'Every review your QR caught — and who took it to Google',
  },

  /* ── The same two surfaces, on a phone ──
     A 1600px-wide capture scaled into a 360px column renders its text at about
     five pixels. The answer is not to crop or to zoom: the owner dashboard has
     a real phone layout — bottom nav, cards, a slide-up cart — so the mobile
     page shows the product's own phone screens. Same story, same steps, and
     it happens to be what an owner reading this on their phone actually uses.

     `-m` sequences are picked up by FrameSequence at small viewports; nothing
     else on the site references them. */
  {
    id: 'floor-m/01-map',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/21 FREE',
    actions: [...MOBILE_DISMISS],
    hotspotFrom: 'role:button/21 FREE',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The floor on a phone: takeaway and delivery lanes above a grid of spots, each showing whether it is free or running',
    caption: 'Your whole floor, in your pocket',
  },
  {
    id: 'floor-m/02-spot',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    waitFor: 'placeholder:Search items',
    actions: [{ type: 'click', target: 'role:button/21 FREE' }],
    hotspotFrom: 'role:button/Pancakes',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'A spot opened on the phone with dine-in, takeaway and delivery tabs, category chips and photo tiles for each dish',
    caption: 'Tap a spot — the menu opens against it',
  },
  {
    id: 'floor-m/03-cart',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    continues: true,
    // Anchored on Punch, which only exists once the sheet is up. The
    // suggest-to-customer heading looked like the obvious anchor but the
    // desktop panel keeps its own hidden copy of it in the DOM.
    waitFor: 'role:button/Punch',
    actions: [
      { type: 'click', target: 'role:button/Pancakes' },
      { type: 'click', target: 'role:button/Iced Latte' },
      { type: 'click', target: 'label:Open cart' },
    ],
    hotspotFrom: 'role:button/Punch',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The order sheet sliding up over the menu with both dishes, a dish to suggest to the customer, the tax split out and a punch action',
    caption: 'It totals it, taxes it, and tells you what to upsell',
  },
  {
    id: 'floor-m/04-kitchen',
    app: 'dashboard',
    route: '/kitchen',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Make Next',
    actions: [...MOBILE_DISMISS],
    hotspotFrom: 'role:button/DONE ALL',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The kitchen board on a phone, filtered by channel, each ticket tickable item by item with a done-all action',
    caption: 'And the kitchen already has it',
  },

  /* ── The kitchen board, in its three shapes ──
     Not a journey — a comparison, so these are three independent shots rather
     than a `continues` chain. Order does not matter between them, but the flag
     does: 03 needs settings.kitchen.railModeEnabled on, and that same flag
     replaces the cafe board that 01 and 02 are of. Capture in two runs, one
     flag flip between them (see README). */
  {
    id: 'kds/01-make',
    app: 'dashboard',
    route: '/kitchen',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:MAKE NOW',
    actions: [...DISMISS, { type: 'click', target: 'role:button/Make Next', optional: true }],
    hotspotFrom: 'role:button/DONE ALL',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The kitchen board in make-next mode, each dish grouped across every ticket that needs it, with a done-all action per group',
    caption: 'Make next: every ticket that needs the same dish, in one group',
  },
  {
    id: 'kds/02-queue',
    app: 'dashboard',
    route: '/kitchen',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:MAKE NOW',
    actions: [...DISMISS, { type: 'click', target: 'role:button/Queue Board' }],
    hotspotFrom: 'role:button/Queue Board',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The same orders shown as a queue of tickets in the order they arrived, each with its items and a time on the pass',
    caption: 'Queue board: the tickets, in the order they came in',
  },
  {
    id: 'kds/03-rail',
    app: 'dashboard',
    route: '/kitchen',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    // Rail replaces the cafe board entirely, so MAKE NOW is not there to wait
    // on — the column headings are.
    waitFor: 'text:QUEUED',
    actions: [...DISMISS],
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The rail view with what is firing now, what is queued behind it and what is ready to go, filterable to one station',
    caption: 'Rail: firing now, queued, ready — filtered to one station if you want',
  },

  /* ── Inventory ──
     The redesigned inventory, not the tabbed page that /inventory still opens
     by default. `InventoryRouteGate` picks between three UIs: the legacy
     tabbed `InventoryPage`, the `UnifiedInventoryPage`, and the task-tile
     `InventoryHome` these frames photograph. `?home=true` reaches the last of
     those without touching the tenant, which `flags.inventoryHome` would.

     The job screens below it — /inventory/take, /restock, /recipes — are
     ordinary routes with no gate, so only the hub needs the parameter. */
  {
    id: 'inv/01-home',
    app: 'dashboard',
    route: '/inventory?home=true',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Enter opening counts',
    actions: [...DISMISS],
    hotspotFrom: 'text:Enter opening counts',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The inventory hub as a set of jobs — take today’s stock, restock, log waste, all stock, order supplies, recipes and reports — with the restock tile flagging six items running low',
    caption: 'Not ten tabs. The jobs, and which one needs you today',
  },
  {
    id: 'inv/02-take',
    app: 'dashboard',
    route: '/inventory/take',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Stock Take',
    actions: [...DISMISS],
    hotspotFrom: 'role:button/Submit stock take',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Today’s stock take part way through, grouped by category, each ingredient showing what the system has against a box to count into, with seven of twenty counted',
    caption: 'Count once a day — it tracks how far you got',
  },
  {
    id: 'inv/03-restock',
    app: 'dashboard',
    route: '/inventory/restock',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/Start order',
    actions: [...DISMISS],
    hotspotFrom: 'role:button/Start order',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The restock list: every ingredient below its par level with current stock, par, the shortfall and a suggested order quantity, above a list of what expires soonest',
    caption: 'What is short, by how much, and how much to buy',
  },
  {
    id: 'inv/04-recipes',
    app: 'dashboard',
    route: '/inventory/recipes',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Bills of materials',
    actions: [...DISMISS],
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Recipe cards for each dish showing what it is made of, what those ingredients cost and the margin left, with a low margin called out in amber',
    caption: 'And every dish knows what it costs you to make',
  },

  /* ── Analytics ── */
  {
    id: 'analytics/01-day',
    app: 'dashboard',
    route: '/analytics',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Selling well',
    actions: [...DISMISS],
    // Scrolled past the KPI tiles deliberately. Partly because "selling well /
    // needs a look" is the part of this page that no spreadsheet gives you and
    // the tiles are the part every product has — and partly because `money()`
    // in KpiRow.jsx is toLocaleString with no fraction-digit cap, so an average
    // bill renders as ₹1,523.379. That is a real bug in the product, and a
    // marketing frame is not the place to work around it or to show it.
    scrollPad: 36,
    scrollTo: 'text:Selling well',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The analytics page calling out which dishes are selling well and which need a look, with revenue day by day beneath',
    caption: 'Opens on what is selling and what is not',
  },
  {
    id: 'analytics/02-money',
    app: 'dashboard',
    route: '/analytics',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Selling well',
    actions: [...DISMISS],
    scrollTo: 'text:Your money-makers',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Dishes ranked by what they actually earn, with margin per dish rather than revenue alone',
    caption: 'Ranked by what they earn, not what they sell',
  },
  {
    id: 'analytics/03-who',
    app: 'dashboard',
    route: '/analytics',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Selling well',
    actions: [...DISMISS],
    // Deliberately NOT the "Who's coming in" or reorder sections further down,
    // even though the reorder card is the best thing on this page. Both sit
    // below a "Top customer" table listing people by name and by what they
    // spent — seeded and synthetic, but a marketing page showing a roster of
    // individuals reads as a leak whether or not it is one — and the page
    // bottoms out before that table can be scrolled off the top of the frame.
    // Profitability sits above it and carries the same argument: the number
    // that matters is what a dish leaves you, not what it takes.
    scrollTo: 'text:Profitability',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Every dish with what it sells for, what it costs to make and what is left over, ranked by the margin it actually earns',
    caption: 'And what is left after the dish costs you something',
  },

  {
    id: 'marketing-m/01-move',
    app: 'dashboard',
    route: '/marketing-kit',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Your Marketing Kit',
    actions: [...MOBILE_DISMISS],
    hotspotFrom: 'role:button/Use',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The Marketing Kit on a phone with today’s move written against today’s weather and a ready-to-send WhatsApp message',
    caption: 'Every morning it hands you the one thing to post',
  },
  {
    id: 'marketing-m/02-campaigns',
    app: 'dashboard',
    route: '/marketing-kit/campaigns',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Send an offer',
    actions: [...MOBILE_DISMISS],
    hotspotFrom: 'role:button/Write with AI',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'The campaigns screen on a phone with audiences for everyone, regulars and lapsed customers, and a WhatsApp offer being written',
    caption: 'Your own customers, segmented — not an ad you rent',
  },
  {
    id: 'marketing-m/03-reviews',
    app: 'dashboard',
    route: '/marketing-kit/reviews',
    viewport: PHONE_VIEWPORT,
    dpr: 2,
    waitFor: 'text:Recent Google reviews',
    actions: [...MOBILE_DISMISS],
    scrollTo: 'text:QR reviews',
    hotspotFrom: 'text:Posted to Google',
    clip: PHONE_CLIP,
    width: PHONE_WIDTH,
    alt: 'Reviews captured from table QR codes listed on a phone, each tagged with what the guest praised and whether they posted it to Google',
    caption: 'Every review your QR caught — and who took it to Google',
  },
];
