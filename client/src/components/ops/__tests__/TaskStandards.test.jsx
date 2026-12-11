import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  listOpsTaskTemplates: vi.fn(),
  saveOpsTaskTemplate: vi.fn(),
  deleteOpsTaskTemplate: vi.fn(),
}));
vi.mock('../../../api/staff.js', () => ({ listStaffNames: vi.fn() }));

import { listOpsTaskTemplates, saveOpsTaskTemplate, deleteOpsTaskTemplate } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import TaskStandards from '../TaskStandards.jsx';

const tpl = (over = {}) => ({
  _id: 'x1', title: 'Deep clean the fryer', details: '', proof: 'photo', dueTime: '18:00',
  isActive: true, assignee: { kind: 'role', role: 'kitchen' },
  recurrence: { kind: 'weekly', daysOfWeek: [0] }, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  listOpsTaskTemplates.mockResolvedValue({ templates: [] });
  saveOpsTaskTemplate.mockResolvedValue({ template: tpl() });
  deleteOpsTaskTemplate.mockResolvedValue({ ok: true });
  listStaffNames.mockResolvedValue({ data: [{ _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' }] });
});

describe('TaskStandards', () => {
  it('says plainly when there are none', async () => {
    render(<TaskStandards restaurantId="r1" />);
    expect(await screen.findByText(/no repeating jobs yet/i)).toBeInTheDocument();
  });

  it('lists an existing standard in words, not raw data', async () => {
    listOpsTaskTemplates.mockResolvedValue({ templates: [tpl()] });
    render(<TaskStandards restaurantId="r1" />);
    expect(await screen.findByText('Deep clean the fryer')).toBeInTheDocument();
    // The recurrence has to read as English — "weekly/[0]" tells an owner nothing.
    expect(screen.getByText(/every sunday/i)).toBeInTheDocument();
    expect(screen.getByText(/kitchen/i)).toBeInTheDocument();
    expect(screen.getByText(/photo/i)).toBeInTheDocument();
  });

  it('creates one, sending the shape the server expects', async () => {
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /new repeating job/i }));
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Deep clean the fryer');
    await userEvent.selectOptions(screen.getByLabelText(/who is it for/i), 'role:kitchen');
    await userEvent.selectOptions(screen.getByLabelText(/what proof/i), 'photo');
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));

    expect(saveOpsTaskTemplate).toHaveBeenCalledOnce();
    const [rid, body] = saveOpsTaskTemplate.mock.calls[0];
    expect(rid).toBe('r1');
    expect(body.title).toBe('Deep clean the fryer');
    expect(body.assignee).toEqual({ kind: 'role', role: 'kitchen' });
    expect(body.proof).toBe('photo');
    expect(body.recurrence.kind).toBe('daily');   // the default until narrowed
  });

  it('choosing "every week" picks a day, so a standard cannot silently never run', async () => {
    // RecurrenceEditor sets a fireable default the moment a kind is chosen —
    // a weekly rule with no day matches NO day, and the standard would sit
    // there looking configured and never once produce a task. Asserting the
    // shape that reaches the server is what proves the reuse is wired up.
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /new repeating job/i }));
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Deep clean');
    await userEvent.selectOptions(screen.getByLabelText(/repeats/i), 'weekly');
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));

    expect(saveOpsTaskTemplate).toHaveBeenCalledOnce();
    const [, body] = saveOpsTaskTemplate.mock.calls[0];
    expect(body.recurrence.kind).toBe('weekly');
    expect(body.recurrence.daysOfWeek.length).toBeGreaterThan(0);
  });

  it('still refuses an empty weekly rule that arrived from elsewhere', async () => {
    // The UI cannot produce this, but the API can — a standard created by
    // script, or an older record. Re-saving it must not push a rule that
    // never fires back to the server.
    listOpsTaskTemplates.mockResolvedValue({
      templates: [tpl({ recurrence: { kind: 'weekly', daysOfWeek: [] } })],
    });
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /edit/i }));
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));

    expect(saveOpsTaskTemplate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/day of the week/i);
  });

  it('will not save without a title', async () => {
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /new repeating job/i }));
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));
    expect(saveOpsTaskTemplate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/title/i);
  });

  it('offers named people as well as roles', async () => {
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /new repeating job/i }));
    const who = screen.getByLabelText(/who is it for/i);
    expect(within(who).getByRole('option', { name: 'Rajesh Kumar' })).toBeInTheDocument();
    expect(within(who).getByRole('option', { name: 'Kitchen' })).toBeInTheDocument();
  });

  it('edits an existing standard in place, passing its id', async () => {
    listOpsTaskTemplates.mockResolvedValue({ templates: [tpl()] });
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /edit/i }));
    const title = screen.getByLabelText(/what needs doing/i);
    await userEvent.clear(title);
    await userEvent.type(title, 'Deep clean the fryer and the hood');
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));

    const [, body, tplId] = saveOpsTaskTemplate.mock.calls[0];
    expect(tplId).toBe('x1');
    expect(body.title).toBe('Deep clean the fryer and the hood');
  });

  it('surfaces a server refusal rather than failing silently', async () => {
    saveOpsTaskTemplate.mockRejectedValue({ response: { data: { error: 'Pick at least one day of the week.' } } });
    render(<TaskStandards restaurantId="r1" />);
    await userEvent.click(await screen.findByRole('button', { name: /new repeating job/i }));
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'X');
    await userEvent.click(screen.getByRole('button', { name: /save standard/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/day of the week/i);
  });
});
