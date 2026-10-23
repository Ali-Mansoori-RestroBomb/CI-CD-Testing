import { test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Camera-only, like the kiosk: a file input would let a saved photo stand in for a live one.
test('nothing under pages/staffApp can render a file input', () => {
  const root = join(__dirname, '..');
  const files = ['.', 'team'].flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith('.jsx') || f.endsWith('.js')).map((f) => join(d, f)));
  expect(files.length).toBeGreaterThan(5);
  for (const f of files) {
    expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/type=["']file["']|capture=/);
  }
});
