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
];

const OPEN_SPOT_4 = [
  { type: 'click', target: 'role:button/4 NON-AC FREE' },
  { type: 'wait', target: 'placeholder:Search items…' },
];

const ADD_TWO = [
  { type: 'click', target: 'text:Mushroom' },
  { type: 'click', target: 'text:Garlic Bread' },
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
];
