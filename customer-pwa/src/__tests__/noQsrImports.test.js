import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir, files = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (e !== 'node_modules') walk(p, files); }
    else if (/\.(jsx?|tsx?)$/.test(e)) files.push(p);
  }
  return files;
}

describe('QsrStage retired', () => {
  it('no source file imports components/qsr/*', () => {
    const root = join(process.cwd(), 'src');
    const selfPath = join(root, '__tests__/noQsrImports.test.js');
    const offenders = walk(root).filter((f) =>
      f !== selfPath &&
      !f.includes('/components/qsr/') &&
      /components\/qsr\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
