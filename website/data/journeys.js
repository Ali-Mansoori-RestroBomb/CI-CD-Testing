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
export const JOURNEYS = {
  floor: [
    { Char: CharOwner, label: 'You see the floor' },
    { Char: CharGuest, label: 'Guest sits down' },
    { Char: CharWaiter, label: 'Order goes in' },
    { Char: CharCashier, label: 'Bill settled' },
    { Char: CharCook, label: 'Kitchen fires' },
  ],
};

/** Characters available to sequences built later (delivery, kiosk). */
export const CHARACTERS = { CharOwner, CharGuest, CharWaiter, CharCashier, CharCook, CharRider, CharKiosk };
