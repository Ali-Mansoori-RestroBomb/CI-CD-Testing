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

  delivery: [
    { Char: CharGuest, label: 'They open your link', cta: 'Tap Add' },
    { Char: CharGuest, label: 'Your address rules', enter: 'push', cta: 'Place order' },
    // `cut` because nothing on this screen gets pressed to produce the next
    // one — the next screen is a different person's phone. Showing a finger
    // landing on the confirmation heading would be inventing an interaction.
    { Char: CharCook, label: 'Confirmed, tracked live', enter: 'fade', cut: true },
    { Char: CharRider, label: 'Your rider, your phone', enter: 'fade', cta: 'Open the run' },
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
};

/** Characters available to sequences built later (delivery, kiosk). */
export const CHARACTERS = { CharOwner, CharGuest, CharWaiter, CharCashier, CharCook, CharRider, CharKiosk };
