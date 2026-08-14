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
 * `hotspotFrom` names the element the *next* step taps. The capture measures
 * that element's real position and stores it as a fraction of the frame, so
 * the on-screen tap indicator lands on the right control even after the app's
 * layout moves. Hardcoded pixel coordinates would silently drift.
 *
 * Two pre-actions repeat on every dashboard shot and are written out per shot
 * rather than hidden in the driver — a shot should be readable on its own:
 *   - "Not now" dismisses the cash-register nag, which otherwise covers the
 *     middle of any operational screen.
 *   - "Collapse sidebar" pins the nav to an icon rail. The expanded sidebar
 *     ends in the signed-in account's email; collapsing it keeps the frame
 *     about the product rather than about our capture tenant.
 */

// 16:9, not 4:3. A 1440x1080 frame rendered ~1050px tall inside the section
// container, which made the section taller than a screenful on its own.
const FLOOR_VIEWPORT = { width: 1600, height: 900 };
const FLOOR_CLIP = { x: 0, y: 0, width: 1600, height: 900 };
const FLOOR_WIDTH = 1280;

const DISMISS = [
  { type: 'click', target: 'role:button/Not now', optional: true },
  { type: 'click', target: 'role:button/Collapse sidebar' },
];

const OPEN_SPOT = [{ type: 'click', target: 'role:button/7 NON-AC FREE' }];

export const SHOTS = [
  {
    id: 'floor/01-map',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/7 NON-AC FREE',
    actions: [...DISMISS],
    hotspotFrom: 'role:button/7 NON-AC FREE',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'The live floor: takeaway token, seven delivery orders and thirteen spots, four of them running with their running totals',
    caption: 'Your whole floor on one screen — spots, delivery, takeaway',
  },
  {
    id: 'floor/02-spot',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/7 NON-AC FREE',
    actions: [...DISMISS, ...OPEN_SPOT, { type: 'wait', target: 'placeholder:Search items…' }],
    hotspotFrom: 'text:Cappuccino',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Spot 7 opened: the menu as hotkeyed tiles grouped by category, with an empty order panel',
    caption: 'Tap a spot — the menu opens against it',
  },
  {
    id: 'floor/03-order',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: FLOOR_VIEWPORT,
    dpr: 2,
    waitFor: 'role:button/7 NON-AC FREE',
    actions: [
      ...DISMISS,
      ...OPEN_SPOT,
      { type: 'wait', target: 'placeholder:Search items…' },
      { type: 'click', target: 'text:Cappuccino' },
      { type: 'click', target: 'text:Garlic Bread' },
      { type: 'click', target: 'text:Penne Arrabbiata' },
    ],
    hotspotFrom: 'role:button/Punch',
    clip: FLOOR_CLIP,
    width: FLOOR_WIDTH,
    alt: 'Three items on the Spot 7 order with a running total, ready to punch to the kitchen',
    caption: 'Three taps, totalled, one punch to the kitchen',
  },
];
