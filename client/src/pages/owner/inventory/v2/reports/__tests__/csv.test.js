import { describe, it, expect } from 'vitest';
import { toCsv } from '../csv.js';

describe('toCsv', () => {
  it('quotes a field containing a comma', () => {
    expect(toCsv(['A'], [['a,b']])).toBe('A\n"a,b"');
  });

  it('quotes a field containing a newline', () => {
    expect(toCsv(['A'], [['a\nb']])).toBe('A\n"a\nb"');
  });

  it('doubles internal quotes and wraps the field', () => {
    expect(toCsv(['A'], [['say "hi"']])).toBe('A\n"say ""hi"""');
  });

  it('prefixes a leading formula character so a spreadsheet cannot execute it', () => {
    expect(toCsv(['A'], [['=SUM(A1)']])).toBe("A\n'=SUM(A1)");
    expect(toCsv(['A'], [['+1']])).toBe("A\n'+1");
    expect(toCsv(['A'], [['-1']])).toBe("A\n'-1");
    expect(toCsv(['A'], [['@cmd']])).toBe("A\n'@cmd");
  });

  it('writes numbers as plain numbers, unquoted', () => {
    expect(toCsv(['A', 'B'], [[1, 2.5]])).toBe('A,B\n1,2.5');
  });

  it('joins rows with a single newline', () => {
    expect(toCsv(['A'], [['x'], ['y']])).toBe('A\nx\ny');
  });

  it('leaves a plain string untouched', () => {
    expect(toCsv(['A'], [['plain']])).toBe('A\nplain');
  });
});
