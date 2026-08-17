import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * tailwind.config.js has no `darkMode` key, so Tailwind falls back to its
 * `media` default: a `dark:` class fires off the OPERATING SYSTEM's colour
 * scheme inside a shell that is light-only. A superadmin on a dark-mode Mac
 * got white text on white panels.
 *
 * `__dirname` does not exist in an ESM test file — resolve from import.meta.
 */
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Recursive: `finderInsights/` and any future sub-folder are pages too, and a
 * guard that only reads the directory root would wave them through. Its own
 * `__tests__` folder is skipped — this file necessarily contains the string
 * it is searching for.
 */
function pages(dir = DIR, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      return e.name === '__tests__' ? [] : pages(path.join(dir, e.name), `${prefix}${e.name}/`);
    }
    return e.name.endsWith('.jsx') ? [`${prefix}${e.name}`] : [];
  });
}

describe('superadmin pages carry no dark: classes', () => {
  it('finds the pages it is meant to be checking', () => {
    // Without this the guard passes vacuously if the directory ever moves —
    // an empty file list has no offenders.
    const files = pages();
    expect(files.length).toBeGreaterThan(5);
    expect(files).toContain('GroupsPage.jsx');
  });

  it('has no dark: variant in any superadmin page', () => {
    const offenders = pages()
      .filter((f) => /\bdark:/.test(fs.readFileSync(path.join(DIR, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
