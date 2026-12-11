/**
 * Who is doing what at each step of a frame sequence.
 *
 * Kept out of scripts/capture/shots.js on purpose: which screen to photograph
 * is a capture decision, but who the person is at that moment is a story
 * decision, and the two change for different reasons. Each entry lines up
 * positionally with that sequence's frames — the tests hold them to the same
 * length so a new shot cannot silently lose its character.
 *
 * `char` names a component exported by components/site/characters.jsx and is
 * drawn by components/site/Character.jsx. It is a string, not the component,
 * so this file is plain data: node --test can import it and the homepage's
 * copy of it can live in the CMS.
 */
/**
 * `enter` is how this frame arrives, borrowed from real app navigation rather
 * than from slideshows:
 *   open  — container transform: the card that was tapped grows into the screen
 *   fade  — same screen, content changed underneath you
 *   modal — a sheet presents over what you were looking at
 *   push  — you navigated somewhere else
 * `cta` is the words on the marker before that step fires.
 */
export const JOURNEYS = {
  floor: [
    { char: 'CharOwner', label: 'You see the floor', cta: 'Tap Spot 4' },
    { char: 'CharGuest', label: 'Guest sits down', enter: 'open', cta: 'Add an item' },
    { char: 'CharWaiter', label: 'Order goes in', enter: 'fade', cta: 'Punch it' },
    { char: 'CharCashier', label: 'Bill settled', enter: 'modal', cta: 'Settle & print' },
    { char: 'CharCook', label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  guest: [
    { char: 'CharGuest', label: 'They scan the table code', cta: 'Tap Add' },
    { char: 'CharWaiter', label: 'It suggests the pairing', enter: 'modal', cta: 'Add the special' },
    { char: 'CharGuest', label: 'Their cart, their bill', enter: 'push', cta: 'Place order' },
    { char: 'CharCook', label: 'Straight to the kitchen', enter: 'fade', cta: 'Notify me' },
  ],

  /* No guest screens at all. The delivery menu, cart and confirmation are the
     table-QR ones with a different label, and `guest` above already spends
     four frames on that flow — so this starts after the order has arrived and
     shows only the half that is yours: your lane, your rider, your app. */
  delivery: [
    { char: 'CharOwner', label: 'It lands in your lane', cta: 'Pick a rider' },
    { char: 'CharOwner', label: 'Assigned in one tap', enter: 'fade', cta: 'Send it out' },
    // Sending it out is a real tap with a real consequence, but the
    // consequence shows up on somebody else's phone — so it arrives as a fade,
    // a cut between devices, rather than as a navigation.
    { char: 'CharRider', label: 'Your rider, your app', enter: 'fade', cta: 'Open the run' },
    { char: 'CharRider', label: 'One tap starts it', enter: 'open', cta: 'Picked up' },
  ],

  kiosk: [
    { char: 'CharKiosk', label: 'It waits at the counter', cta: 'Tap to order' },
    { char: 'CharGuest', label: 'They order it themselves', enter: 'open', cta: 'Add Pancakes' },
    { char: 'CharCashier', label: 'It upsells, takes a tip', enter: 'push', cta: 'Checkout' },
    { char: 'CharCook', label: 'Token up, queue gone', enter: 'push', cta: 'Done' },
  ],

  marketing: [
    { char: 'CharOwner', label: 'Today’s move', cta: 'Use this' },
    { char: 'CharGuest', label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { char: 'CharOwner', label: 'Reviews in one place', enter: 'push', cut: true },
  ],

  /* Phone twins of the two desktop sequences. Same story, told on the screens
     the owner dashboard actually renders at that width — a 1600px capture
     scaled into a 360px column is unreadable, and cropping one would be
     showing a piece of a screen while claiming it is the screen. */
  'floor-m': [
    { char: 'CharOwner', label: 'The floor, in hand', cta: 'Tap Spot 21' },
    { char: 'CharGuest', label: 'The menu opens on it', enter: 'open', cta: 'Add Pancakes' },
    { char: 'CharWaiter', label: 'It totals and upsells', enter: 'modal', cta: 'Punch it' },
    { char: 'CharCook', label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  'marketing-m': [
    { char: 'CharOwner', label: 'Today’s move', cta: 'Use this' },
    { char: 'CharGuest', label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { char: 'CharOwner', label: 'Reviews in one place', enter: 'push', cut: true },
  ],
};
