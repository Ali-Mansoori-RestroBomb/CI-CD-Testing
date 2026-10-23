import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/opsIncentives.js', () => ({
  listOpsRules: vi.fn(),
  createOpsRule: vi.fn(),
  updateOpsRule: vi.fn(),
}));
vi.mock('../../../api/ops.js', () => ({
  listOpsProcesses: vi.fn(),
  listOpsTaskTemplates: vi.fn(),
}));

import { listOpsRules, createOpsRule, updateOpsRule } from '../../../api/opsIncentives.js';
import { listOpsProcesses, listOpsTaskTemplates } from '../../../api/ops.js';
import RuleBuilder, { ruleSummary } from '../RuleBuilder.jsx';

const base = { effect: 'penalty', amount: 50, mode: 'escalate', items: { kind: 'any' }, roles: [] };

describe('ruleSummary', () => {
  it('writes a plain sentence for every condition kind', () => {
    expect(ruleSummary({ ...base, condition: { kind: 'missed_streak', n: 3 } }))
      .toBe('Not done 3 days in a row → ₹50 penalty · goes to manager and COO');
    expect(ruleSummary({ ...base, mode: 'auto', condition: { kind: 'missed_streak', n: 3 } }))
      .toBe('Not done 3 days in a row → ₹50 penalty · applied automatically');
    expect(ruleSummary({ ...base, effect: 'incentive', amount: 1200.5, condition: { kind: 'done_streak', n: 7 } }))
      .toBe('Done 7 days in a row → ₹1,200.5 incentive · goes to manager and COO');
    expect(ruleSummary({ ...base, condition: { kind: 'late_streak', n: 2 } }))
      .toBe('Done late 2 days in a row → ₹50 penalty · goes to manager and COO');
    expect(ruleSummary({ ...base, condition: { kind: 'missed_count', n: 4, days: 14 } }))
      .toBe('Not done 4 times in 14 days → ₹50 penalty · goes to manager and COO');
    expect(ruleSummary({ ...base, condition: { kind: 'rate_below', rate: 60, days: 30 } }))
      .toBe('Completion below 60% over 30 days → ₹50 penalty · goes to manager and COO');
    expect(ruleSummary({ ...base, effect: 'incentive', condition: { kind: 'rate_at_least', rate: 95, days: 30 } }))
      .toBe('Completion at least 95% over 30 days → ₹50 incentive · goes to manager and COO');
  });

  it('says what it applies to and who, only when narrowed', () => {
    expect(ruleSummary({ ...base, condition: { kind: 'missed_streak', n: 1 }, items: { kind: 'category', category: 'closing' }, roles: ['cashier', 'kitchen'] }))
      .toBe('Not done 1 day in a row on category "closing" → ₹50 penalty · goes to manager and COO · cashier, kitchen only');
  });
});

describe('RuleBuilder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listOpsRules.mockResolvedValue({ rules: [] });
    createOpsRule.mockResolvedValue({ rule: {} });
    updateOpsRule.mockResolvedValue({ rule: {} });
    listOpsProcesses.mockResolvedValue({ processes: [] });
    listOpsTaskTemplates.mockResolvedValue({ templates: [] });
  });

  it('shows an N field for the streak condition and posts the whole rule', async () => {
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText(/^when/i), 'missed_streak');
    await user.type(screen.getByLabelText(/days in a row/i), '3');
    await user.type(screen.getByLabelText(/amount/i), '50');
    expect(screen.getByText(/applies from tomorrow's judging/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(createOpsRule).toHaveBeenCalledTimes(1));
    expect(createOpsRule).toHaveBeenCalledWith({ restaurantId: 'r1' }, expect.objectContaining({
      condition: { kind: 'missed_streak', n: 3 },
      effect: 'penalty', amount: 50, mode: 'escalate', items: { kind: 'any' }, roles: [],
    }));
  });

  it('blocks a zero amount with an inline error', async () => {
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.type(screen.getByLabelText(/days in a row/i), '3');
    await user.type(screen.getByLabelText(/amount/i), '0');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/amount must be greater than 0/i);
    expect(createOpsRule).not.toHaveBeenCalled();
  });

  it('rejects days over 60 for a window condition', async () => {
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText(/^when/i), 'rate_below');
    await user.type(screen.getByLabelText(/percent/i), '60');
    await user.type(screen.getByLabelText(/over how many days/i), '90');
    await user.type(screen.getByLabelText(/amount/i), '50');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 to 60/i);
    expect(createOpsRule).not.toHaveBeenCalled();
  });

  it('lists each rule as a one-line summary', async () => {
    listOpsRules.mockResolvedValue({ rules: [{ _id: 'u1', name: 'Missed 3', isActive: true, ...base, condition: { kind: 'missed_streak', n: 3 } }] });
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    expect(await screen.findByText('Not done 3 days in a row → ₹50 penalty · goes to manager and COO')).toBeInTheDocument();
  });

  it('edits send the full condition and items, and shows a server error inline', async () => {
    listOpsRules.mockResolvedValue({ rules: [{ _id: 'u1', name: 'Missed 3', isActive: true, ...base, condition: { kind: 'missed_streak', n: 3 } }] });
    updateOpsRule.mockRejectedValue({ response: { data: { error: 'Give the rule a name.' } } });
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /edit missed 3/i }));
    const n = screen.getByLabelText(/days in a row/i);
    await user.clear(n);
    await user.type(n, '4');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(updateOpsRule).toHaveBeenCalledWith({ restaurantId: 'r1' }, 'u1', expect.objectContaining({
      condition: { kind: 'missed_streak', n: 4 }, items: { kind: 'any' },
    })));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the rule a name.');
  });

  it('switches a rule off with a PATCH of isActive', async () => {
    listOpsRules.mockResolvedValue({ rules: [{ _id: 'u1', name: 'Missed 3', isActive: true, ...base, condition: { kind: 'missed_streak', n: 3 } }] });
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /switch off missed 3/i }));
    await waitFor(() => expect(updateOpsRule).toHaveBeenCalledWith({ restaurantId: 'r1' }, 'u1', { isActive: false }));
  });

  it('is read-only without write access', async () => {
    listOpsRules.mockResolvedValue({ rules: [{ _id: 'u1', name: 'Missed 3', isActive: true, ...base, condition: { kind: 'missed_streak', n: 3 } }] });
    render(<RuleBuilder scope={{}} canWrite={false} />);
    expect(await screen.findByText(/not done 3 days in a row/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new rule/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /edit missed 3/i })).toBeNull();
  });

  it('chain rules: all branches by default; the picker lists only full-access branches', async () => {
    const user = userEvent.setup();
    const branches = [
      { restaurantId: 'a', name: 'Bhayandar', access: 'full' },
      { restaurantId: 'b', name: 'Mira Road', access: 'view' },
    ];
    render(<RuleBuilder scope={{}} canWrite branches={branches} />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.type(screen.getByLabelText(/days in a row/i), '3');
    await user.type(screen.getByLabelText(/amount/i), '50');
    await user.click(screen.getByLabelText(/chosen branches/i));
    expect(screen.getByLabelText('Bhayandar')).toBeInTheDocument();
    expect(screen.queryByLabelText('Mira Road')).toBeNull();
    await user.click(screen.getByLabelText('Bhayandar'));
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(createOpsRule).toHaveBeenCalledWith({}, expect.objectContaining({ restaurantIds: ['a'] })));
  });

  it('outlet: picks one checklist line by process and task id', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{ _id: 'p1', name: 'Opening', categories: [{ key: 'open', label: 'Open' }], tasks: [{ _id: 'k1', label: 'Unlock' }] }] });
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.type(screen.getByLabelText(/days in a row/i), '2');
    await user.type(screen.getByLabelText(/amount/i), '20');
    await user.selectOptions(screen.getByLabelText(/applies to/i), 'checklist_line');
    await user.selectOptions(await screen.findByLabelText(/checklist$/i), 'p1');
    await user.selectOptions(screen.getByLabelText(/line/i), 'k1');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(createOpsRule).toHaveBeenCalledWith({ restaurantId: 'r1' }, expect.objectContaining({
      items: { kind: 'checklist_line', processId: 'p1', lineKey: 'k1' },
    })));
  });

  // Pinned against the server: a checklist outcome's itemKey is String(run entry taskId)
  // (opsCompliance.service.js normaliseRunEntries -> key; opsJudge.service.js itemKey: item.key),
  // and the run entry's taskId is the process task's _id (opsRun.service.js buildEntries).
  // opsRules.service.js matchesItems compares it to items.lineKey. So lineKey = the task _id.
  it('pins lineKey to the process task _id and processId to the process _id', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{ _id: 'p9', name: 'Closing', categories: [], tasks: [{ _id: 'task77', label: 'Lock up' }] }] });
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.type(screen.getByLabelText(/days in a row/i), '2');
    await user.type(screen.getByLabelText(/amount/i), '20');
    await user.selectOptions(screen.getByLabelText(/applies to/i), 'checklist_line');
    await user.selectOptions(await screen.findByLabelText(/checklist$/i), 'p9');
    await user.selectOptions(screen.getByLabelText(/^line/i), 'task77');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(createOpsRule).toHaveBeenCalled());
    expect(createOpsRule.mock.calls[0][1].items).toEqual({ kind: 'checklist_line', processId: 'p9', lineKey: 'task77' });
  });

  // OpsOutcome.category is the run entry's `category` = the process category KEY
  // (opsRun.service.js buildEntries `category: key`; opsCompliance normaliseRunEntries
  // `category: e.category`; matchesItems compares it with ===). Send the key, never the label.
  it('pins the category to the process category key, not its label', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{ _id: 'p9', name: 'Closing', categories: [{ key: 'closing', label: 'Closing time' }], tasks: [] }] });
    const user = userEvent.setup();
    render(<RuleBuilder scope={{ restaurantId: 'r1' }} canWrite />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.type(screen.getByLabelText(/days in a row/i), '2');
    await user.type(screen.getByLabelText(/amount/i), '20');
    await user.selectOptions(screen.getByLabelText(/applies to/i), 'category');
    await user.selectOptions(await screen.findByLabelText(/^category/i), 'closing');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await waitFor(() => expect(createOpsRule).toHaveBeenCalled());
    expect(createOpsRule.mock.calls[0][1].items).toEqual({ kind: 'category', category: 'closing' });
  });
  it('chain category is free text with the default category keys suggested', async () => {
    const user = userEvent.setup();
    const { container } = render(<RuleBuilder scope={{}} canWrite branches={[]} />);
    await user.click(await screen.findByRole('button', { name: /new rule/i }));
    await user.selectOptions(screen.getByLabelText(/applies to/i), 'category');
    const input = await screen.findByLabelText(/^category/i);
    const listId = input.getAttribute('list');
    expect(listId).toBeTruthy();
    const options = [...container.querySelectorAll(`datalist#${listId} option`)].map((o) => o.getAttribute('value'));
    expect(options).toEqual(['opening', 'during', 'closing']);
  });
});
