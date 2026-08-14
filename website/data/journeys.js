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
};

/** Characters available to sequences built later (delivery, kiosk). */
export const CHARACTERS = { CharOwner, CharGuest, CharWaiter, CharCashier, CharCook, CharRider, CharKiosk };
