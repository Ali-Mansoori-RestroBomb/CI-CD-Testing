/**
 * Categories are the sections a checklist is grouped into. They replace the
 * old fixed `opening | during | closing` enum, which was the only thing
 * stopping an outlet describing its own day.
 *
 * A key is generated ONCE and never re-derived from the label, so renaming
 * "Closing" to "End of day" leaves every task in it pointing at the same
 * place. The three defaults deliberately keep the old enum's values as their
 * keys so the migration is a straight remap rather than a lookup.
 */

export const MAX_CATEGORIES = 12;

export const DEFAULT_CATEGORIES = [
  { key: 'opening', label: 'Opening', order: 0 },
  { key: 'during', label: 'During the day', order: 1 },
  { key: 'closing', label: 'Closing', order: 2 },
];

/** A URL-ish slug of the label, unique against `taken`. */
export function categoryKeyFor(label, taken = []) {
  const base =
    String(label ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      // A label of only punctuation or emoji slugs to '' — an empty key would
      // make every task in that category unreachable, so fall back.
      || 'section';
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}
