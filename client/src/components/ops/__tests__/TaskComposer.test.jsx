import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TaskComposer from '../TaskComposer.jsx';

const staff = [
  { _id: 's1', name: 'Ramesh' },
  { _id: 's2', name: 'Priya' },
];

const openIt = async () => userEvent.click(screen.getByRole('button', { name: /new task/i }));

describe('TaskComposer', () => {
  it('stays out of the way until asked for', () => {
    render(<TaskComposer staff={staff} onCreate={vi.fn()} />);
    expect(screen.getByRole('button', { name: /new task/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/what needs doing/i)).not.toBeInTheDocument();
  });

  it('will not assign a task with no title', async () => {
    const onCreate = vi.fn();
    render(<TaskComposer staff={staff} onCreate={onCreate} />);
    await openIt();
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/title/i);
  });

  it('assigns to a role by default, and sends the shape the server expects', async () => {
    const onCreate = vi.fn();
    render(<TaskComposer staff={staff} onCreate={onCreate} />);
    await openIt();
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Fix the signage');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    expect(onCreate).toHaveBeenCalledOnce();
    const body = onCreate.mock.calls[0][0];
    expect(body.title).toBe('Fix the signage');
    expect(body.assignee).toEqual({ kind: 'role', role: 'kitchen' });
    expect(body.proof).toBe('none');
    expect(body.dueYmd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('assigns to a named person when one is chosen', async () => {
    const onCreate = vi.fn();
    render(<TaskComposer staff={staff} onCreate={onCreate} />);
    await openIt();
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Deep clean the fryer');
    await userEvent.selectOptions(screen.getByLabelText(/who is it for/i), 'staff:s2');
    await userEvent.selectOptions(screen.getByLabelText(/what proof/i), 'photo');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    const body = onCreate.mock.calls[0][0];
    // Priya, not Ramesh — a fixture with one person could not tell them apart.
    expect(body.assignee).toEqual({ kind: 'staff', staffId: 's2' });
    expect(body.proof).toBe('photo');
  });

  it('offers roles even when the people list could not be loaded', async () => {
    // listStaffNames failing must not make the composer useless — roles alone
    // still assign work.
    render(<TaskComposer staff={[]} onCreate={vi.fn()} />);
    await openIt();
    const who = screen.getByLabelText(/who is it for/i);
    expect(who).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Ramesh' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Kitchen' })).toBeInTheDocument();
  });

  it('closes and forgets what was typed after assigning', async () => {
    render(<TaskComposer staff={staff} onCreate={vi.fn()} />);
    await openIt();
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Fix the signage');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    expect(screen.getByRole('button', { name: /new task/i })).toBeInTheDocument();
    await openIt();
    expect(screen.getByLabelText(/what needs doing/i)).toHaveValue('');
  });
});
