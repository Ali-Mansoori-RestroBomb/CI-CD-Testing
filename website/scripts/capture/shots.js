/**
 * Every frame the homepage renders, declared as data.
 *
 * Anchors are roles, placeholders and visible text rather than CSS classes:
 * the app is Tailwind, so class strings churn with every restyle while a
 * placeholder or an aria-label is part of the app's contract with its users.
 *
 * `clip` is in CSS pixels of the declared viewport, before DPR. `width` is
 * the width the frame is finally delivered at.
 *
 * Every frame in a sequence MUST share a clip size and delivered width.
 * FrameSequence stacks them absolutely and cross-fades; mixed aspect ratios
 * would make the container jump on every step.
 *
 * Two pre-actions repeat on every dashboard shot and are written out per
 * shot rather than hidden in the driver — a shot should be readable on its
 * own:
 *   - "Not now" dismisses the cash-register nag, which otherwise covers
 *     the middle of any operational screen.
 *   - "Collapse sidebar" pins the nav to an icon rail. The expanded sidebar
 *     ends in the signed-in account's email; collapsing it keeps the frame
 *     about the product rather than about our capture tenant.
 */

const POS_VIEWPORT = { width: 1440, height: 1080 };
const POS_CLIP = { x: 0, y: 0, width: 1440, height: 1080 };
const POS_WIDTH = 1000;

const DISMISS = [
  { type: 'click', target: 'role:button/Not now', optional: true },
  { type: 'click', target: 'role:button/Collapse sidebar' },
];

const PUNCH_THREE = [
  { type: 'click', target: 'role:button/Takeaway' },
  { type: 'click', target: 'text:Cold Brew' },
  { type: 'click', target: 'text:Avocado Toast' },
  { type: 'click', target: 'text:Pancakes' },
];

export const SHOTS = [
  {
    id: 'counter/01-menu',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: POS_VIEWPORT,
    dpr: 2,
    waitFor: 'placeholder:Search menu items…',
    actions: [...DISMISS],
    clip: POS_CLIP,
    width: POS_WIDTH,
    alt: 'Fast POS counter screen: the menu as a grid of priced tiles with an empty cart',
    caption: 'The whole menu is the keypad',
  },
  {
    id: 'counter/02-cart',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: POS_VIEWPORT,
    dpr: 2,
    waitFor: 'placeholder:Search menu items…',
    actions: [...DISMISS, ...PUNCH_THREE],
    clip: POS_CLIP,
    width: POS_WIDTH,
    alt: 'Three items in the cart with a running total, set to takeaway',
    caption: 'Three taps, three items, total already counted',
  },
  {
    id: 'counter/03-orders',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: POS_VIEWPORT,
    dpr: 2,
    waitFor: 'placeholder:Search menu items…',
    actions: [
      ...DISMISS,
      ...PUNCH_THREE,
      // Fast POS captures the customer by default (settings.fastPos.captureCustomer),
      // and placeOrder alerts rather than failing silently when it is missing.
      { type: 'fill', target: 'placeholder:Customer name', value: 'Rhea' },
      { type: 'click', target: 'role:button/Place Order' },
      // The cart emptying is the signal the order actually went through.
      { type: 'wait', target: 'text:No items yet' },
      { type: 'navigate', target: '/orders' },
      { type: 'wait', target: 'text:Settle / Pay' },
    ],
    clip: POS_CLIP,
    width: POS_WIDTH,
    alt: 'The Orders page listing the counter order just punched, with its items, total and a Settle button',
    caption: 'It lands in the day’s orders, priced and ready to settle',
  },
];
