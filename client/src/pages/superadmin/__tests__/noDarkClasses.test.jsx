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

const pages = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.jsx'));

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
      .map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')])
      .filter(([, src]) => /\bdark:/.test(src))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
