/**
 * Journey characters — solid silhouettes.
 *
 * Single-fill figures with no interior detail, so they stay legible at the
 * ~30px the journey rail renders them at and against the dark page. Each
 * carries one prop that identifies the role (tray, chef's hat, scooter,
 * phone), because at silhouette scale the prop is the only thing that
 * distinguishes one person from another.
 *
 * `currentColor` throughout — the rail colours them by state, so they must
 * not carry their own palette. No emoji anywhere on this site; these are the
 * people.
 */

const base = { viewBox: '0 0 48 48', fill: 'currentColor', 'aria-hidden': 'true' };

/**
 * Owner surveying the floor — figure with a clipboard.
 * The clipboard's clip tab is what separates this from every other figure
 * holding a rectangle; without it, owner and guest are the same silhouette.
 */
export function CharOwner(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="18" cy="11" r="6.4" />
      <path d="M18 20c-6.2 0-11 4.3-11 10.4V41a1.6 1.6 0 0 0 1.6 1.6h18.8A1.6 1.6 0 0 0 29 41V30.4C29 24.3 24.2 20 18 20Z" />
      <rect x="32" y="20" width="12" height="16" rx="1.8" />
      <rect x="35.5" y="17.4" width="5" height="4" rx="1.2" />
    </svg>
  );
}

/**
 * Guest sitting down — seated figure in profile.
 * Seated rather than standing-with-a-phone: at this size a phone is a
 * rectangle, and the rail already has two figures holding rectangles.
 */
export function CharGuest(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="17" cy="9.6" r="5.8" />
      <path d="M17 17c-4.6 0-8.2 3.4-8.2 7.9V31a1.6 1.6 0 0 0 1.6 1.6h13.2A1.6 1.6 0 0 0 25.2 31v-6.1c0-4.5-3.6-7.9-8.2-7.9Z" />
      <rect x="20" y="26.4" width="19" height="6.4" rx="3.2" />
      <rect x="32.6" y="30.4" width="6.4" height="12.6" rx="3.2" />
    </svg>
  );
}

/** Waiter punching the order — figure with a raised tray. */
export function CharWaiter(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="19" cy="14" r="6.2" />
      <path d="M19 23c-6 0-10.6 4.2-10.6 10.1V41A1.6 1.6 0 0 0 10 42.6h18A1.6 1.6 0 0 0 29.6 41v-7.9C29.6 27.2 25 23 19 23Z" />
      <path d="M28 24.6a1.7 1.7 0 0 1 1-2.2l6-2.2 1.2 3.2-6 2.2a1.7 1.7 0 0 1-2.2-1Z" />
      <ellipse cx="38" cy="17.5" rx="9" ry="2.9" />
    </svg>
  );
}

/** Cashier settling the bill — figure behind a counter. */
export function CharCashier(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="24" cy="10" r="6.4" />
      <path d="M24 19c-6.2 0-11 4.3-11 10.4V32h22v-2.6C35 23.3 30.2 19 24 19Z" />
      <rect x="6" y="34" width="36" height="8.6" rx="2" />
    </svg>
  );
}

/** Cook at the pass — figure in a chef's hat. */
export function CharCook(props) {
  return (
    <svg {...base} {...props}>
      <path d="M15.4 12.6a6.6 6.6 0 1 1 13.2 0v1.9H15.4v-1.9Z" />
      <rect x="15.6" y="15.8" width="12.8" height="3.6" rx="1.2" />
      <circle cx="22" cy="24.6" r="5.6" />
      <path d="M22 31.6c-6 0-10.6 4-10.6 9.6v.8A1.6 1.6 0 0 0 13 43.6h18A1.6 1.6 0 0 0 32.6 42v-.8c0-5.6-4.6-9.6-10.6-9.6Z" />
    </svg>
  );
}

/** Rider on the road — figure on a scooter. */
export function CharRider(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="24" cy="8.6" r="5.4" />
      <path d="M20.4 15.4c-3.5 0-6.2 2.5-6.9 5.9l-1.6 8.2 5.2 1 1.2-6.1V31h13.6l-1.8-9.4c-.7-3.6-3.5-6.2-7.1-6.2h-2.6Z" />
      <path d="M31.6 20.2h7.2a1.5 1.5 0 0 1 0 3h-4.4l-.8-3Z" />
      <circle cx="12" cy="38.4" r="5.4" />
      <circle cx="36" cy="38.4" r="5.4" />
      <path d="M14.6 34.6h9.2l6.6-7h4.4v3.4h-3l-6.6 7H14.6v-3.4Z" />
    </svg>
  );
}

/** Kiosk — a standing terminal rather than a person; the guest serves themselves. */
export function CharKiosk(props) {
  return (
    <svg {...base} {...props}>
      <rect x="12" y="4" width="24" height="27" rx="2.6" />
      <rect x="21.4" y="31" width="5.2" height="7" />
      <rect x="13" y="38" width="22" height="4.4" rx="1.6" />
    </svg>
  );
}

/**
 * Head chef on the pass — figure with a tall toque and a ticket rail.
 * CharCook already wears the short cap, so the height of the hat is what
 * separates seniority at silhouette scale; the rail says "pass" rather than
 * "station".
 */
export function CharHeadChef(props) {
  return (
    <svg {...base} {...props}>
      <path d="M15.6 5.2c-3 0-5.4 2.4-5.4 5.4 0 1.5.6 2.8 1.6 3.8v2.2h11.6v-2.2c1-1 1.6-2.3 1.6-3.8 0-3-2.4-5.4-5.4-5.4a5.3 5.3 0 0 0-2-.4c-.7 0-1.4.1-2 .4Z" />
      <circle cx="17.6" cy="19.8" r="4.4" />
      <path d="M17.6 25.6c-5.6 0-10 3.9-10 9.4V41a1.6 1.6 0 0 0 1.6 1.6h16.8A1.6 1.6 0 0 0 27.6 41v-6c0-5.5-4.4-9.4-10-9.4Z" />
      <rect x="32" y="12" width="3" height="30" rx="1.5" />
      <rect x="36" y="16" width="9" height="11" rx="1.4" />
      <rect x="36" y="29" width="9" height="11" rx="1.4" />
    </svg>
  );
}

/**
 * Chotu himself — a waveform, not a face.
 *
 * Deliberately not a mascot. He is a voice in one ear, and both the product
 * specs and this site's icon rules point the same way: "no emoji in UI, inline
 * SVG only", and the website design spec picked a thin voice waveform as his
 * signature motif rather than a character. Giving him eyes would make him a
 * cartoon assistant, which is the category he is trying not to be in.
 *
 * Stroked rather than filled, so he reads as sound against the solid people.
 */
export function CharChotu(props) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true" {...props}>
      <path d="M6 24v0" />
      <path d="M13 18.5v11" />
      <path d="M20 12v24" />
      <path d="M27 15.5v17" />
      <path d="M34 20v8" />
      <path d="M41 23v2" />
    </svg>
  );
}
