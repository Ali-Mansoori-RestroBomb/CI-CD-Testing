import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('ExpenseCategory model', () => {
  let ExpenseCategory, DEFAULT_EXPENSE_CATEGORIES;
  before(async () => {
    ({ default: ExpenseCategory, DEFAULT_EXPENSE_CATEGORIES } = await import('./ExpenseCategory.js'));
  });

  it('exports a non-empty default list with expense + withdrawal kinds', () => {
    assert.ok(Array.isArray(DEFAULT_EXPENSE_CATEGORIES));
    assert.ok(DEFAULT_EXPENSE_CATEGORIES.length >= 10);
    const names = DEFAULT_EXPENSE_CATEGORIES.map((c) => c.name);
    assert.ok(names.includes('Petty Cash / Miscellaneous'));
    assert.ok(names.includes('Owner Withdrawal / Drawings'));
    assert.ok(DEFAULT_EXPENSE_CATEGORIES.every((c) => c.kind === 'expense' || c.kind === 'withdrawal'));
  });

  it('requires name + kind and rejects a bad kind', () => {
    const bad = new ExpenseCategory({ name: 'X', kind: 'nope' });
    const err = bad.validateSync();
    assert.ok(err.errors.kind, 'kind enum enforced');
    const missing = new ExpenseCategory({ kind: 'expense' });
    assert.ok(missing.validateSync().errors.name, 'name required');
  });
});
