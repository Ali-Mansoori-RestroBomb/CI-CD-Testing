import { CharOwner, CharGuest, CharWaiter, CharCashier, CharCook, CharRider, CharKiosk } from '../components/site/characters';

/**
 * Who is doing what at each step of a frame sequence.
 *
 * Kept out of scripts/capture/shots.js on purpose: which screen to photograph
 * is a capture decision, but who the person is at that moment is a story
 * decision, and the two change for different reasons. Each entry lines up
 * positionally with that sequence's frames — the tests hold them to the same
 * length so a new shot cannot silently lose its character.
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
    { Char: CharOwner, label: 'You see the floor', cta: 'Tap Spot 4' },
    { Char: CharGuest, label: 'Guest sits down', enter: 'open', cta: 'Add an item' },
    { Char: CharWaiter, label: 'Order goes in', enter: 'fade', cta: 'Punch it' },
    { Char: CharCashier, label: 'Bill settled', enter: 'modal', cta: 'Settle & print' },
    { Char: CharCook, label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  guest: [
    { Char: CharGuest, label: 'They scan the table code', cta: 'Tap Add' },
    { Char: CharWaiter, label: 'It suggests the pairing', enter: 'modal', cta: 'Add the special' },
    { Char: CharGuest, label: 'Their cart, their bill', enter: 'push', cta: 'Place order' },
    { Char: CharCook, label: 'Straight to the kitchen', enter: 'fade', cta: 'Notify me' },
  ],

  /* Does not open on the menu. The delivery menu and the table-QR menu are the
     same screen bar one word, so leading with it made this read as a repeat of
     the section above. It starts where delivery actually differs — the address
     — and spends its middle on your own dispatch. */
  delivery: [
    { Char: CharGuest, label: 'Your link, your rules', cta: 'Place order' },
    // `cut` where the screen changes hands: nothing on the guest's phone gets
    // pressed to produce the owner's, and a finger landing on a confirmation
    // heading would be inventing an interaction.
    { Char: CharGuest, label: 'Confirmed, tracked live', enter: 'fade', cut: true },
    { Char: CharOwner, label: 'Your lane, your riders', enter: 'modal', cta: 'Pick a rider' },
    { Char: CharOwner, label: 'Assigned in one tap', enter: 'fade', cta: 'Send it out' },
    { Char: CharRider, label: 'Your rider, your app', enter: 'fade', cta: 'Open the run' },
    { Char: CharRider, label: 'One tap starts it', enter: 'open', cta: 'Picked up' },
  ],

  kiosk: [
    { Char: CharKiosk, label: 'It waits at the counter', cta: 'Tap to order' },
    { Char: CharGuest, label: 'They order it themselves', enter: 'open', cta: 'Add Pancakes' },
    { Char: CharCashier, label: 'It upsells, takes a tip', enter: 'push', cta: 'Checkout' },
    { Char: CharCook, label: 'Token up, queue gone', enter: 'push', cta: 'Done' },
  ],

  marketing: [
    { Char: CharOwner, label: 'Today’s move', cta: 'Use this' },
    { Char: CharGuest, label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { Char: CharOwner, label: 'Reviews in one place', enter: 'push', cut: true },
  ],

  /* Phone twins of the two desktop sequences. Same story, told on the screens
     the owner dashboard actually renders at that width — a 1600px capture
     scaled into a 360px column is unreadable, and cropping one would be
     showing a piece of a screen while claiming it is the screen. */
  'floor-m': [
    { Char: CharOwner, label: 'The floor, in hand', cta: 'Tap Spot 21' },
    { Char: CharGuest, label: 'The menu opens on it', enter: 'open', cta: 'Add Pancakes' },
    { Char: CharWaiter, label: 'It totals and upsells', enter: 'modal', cta: 'Punch it' },
    { Char: CharCook, label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  'marketing-m': [
    { Char: CharOwner, label: 'Today’s move', cta: 'Use this' },
    { Char: CharGuest, label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { Char: CharOwner, label: 'Reviews in one place', enter: 'push', cut: true },
  ],
};

/** Characters available to sequences built later (delivery, kiosk). */
export const CHARACTERS = { CharOwner, CharGuest, CharWaiter, CharCashier, CharCook, CharRider, CharKiosk };
