import * as CHARACTERS from './characters';

/**
 * Draws the character that characters.jsx exports under `name` — how a
 * journey step (data/journeys.js), which names its character as a string,
 * gets its drawing. An unknown name draws nothing; the prebuild's integrity
 * check (lib/integrity.js) and lib/journeys.test.js refuse one before it
 * ships.
 */
export default function Character({ name, ...props }) {
  const Drawing = Object.hasOwn(CHARACTERS, name) ? CHARACTERS[name] : null;
  return Drawing ? <Drawing {...props} /> : null;
}
