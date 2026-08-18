import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TaskList from '../TaskList.jsx';

const task = (over = {}) => ({
  _id: 'a1', title: 'Deep clean the fryer', details: '', status: 'open',
  proof: 'none', dueYmd: '2026-08-16', dueTime: '', assignee: { kind: 'role', role: 'kitchen' },
  photoUrls: [], history: [], ...over,
});

const noop = () => {};

describe('TaskList', () => {
  it('shows a Submit control on an open task and not on an accepted one', () => {
    render(<TaskList
      tasks={[task(), task({ _id: 'a2', title: 'Fix signage', status: 'accepted' })]}
      canReview={false}
      onSubmit={vi.fn()}
      onReview={noop}
    />);
    // Two tasks, one submittable — different numbers so a length assertion
    // cannot pass by coincidence.
    expect(screen.getAllByRole('button', { name: /mark done/i })).toHaveLength(1);
  });

  it('lets a flagged task be submitted again, and says why it came back', () => {
    render(<TaskList
      tasks={[task({ status: 'flagged', flagReason: 'Missed the back panel' })]}
      canReview={false}
      onSubmit={vi.fn()}
      onReview={noop}
    />);
    expect(screen.getByText(/missed the back panel/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mark done/i })).toBeInTheDocument();
  });

  it('offers review controls only to someone who can review', () => {
    const { rerender } = render(<TaskList
      tasks={[task({ status: 'submitted' })]} canReview={false} onSubmit={noop} onReview={vi.fn()}
    />);
    expect(screen.queryByRole('button', { name: /send back/i })).not.toBeInTheDocument();

    rerender(<TaskList tasks={[task({ status: 'submitted' })]} canReview onSubmit={noop} onReview={vi.fn()} />);
    expect(screen.getByRole('button', { name: /send back/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument();
  });

  it('will not review an open task — there is nothing to review yet', () => {
    render(<TaskList tasks={[task({ status: 'open' })]} canReview onSubmit={noop} onReview={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /send back/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^accept$/i })).not.toBeInTheDocument();
  });

  it('requires a photo before submit when the task asks for one', async () => {
    const onSubmit = vi.fn();
    render(<TaskList tasks={[task({ proof: 'photo' })]} canReview={false} onSubmit={onSubmit} onReview={noop} />);
    await userEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/photo/i);
  });

  it('requires a note before submit when the task asks for one', async () => {
    const onSubmit = vi.fn();
    render(<TaskList tasks={[task({ proof: 'note' })]} canReview={false} onSubmit={onSubmit} onReview={noop} />);
    await userEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/note/i);
  });

  it('submits a no-proof task straight through', async () => {
    const onSubmit = vi.fn();
    render(<TaskList tasks={[task()]} canReview={false} onSubmit={onSubmit} onReview={noop} />);
    await userEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0]).toBe('a1');
  });

  it('will not send a task back without saying what is wrong', async () => {
    const onReview = vi.fn();
    render(<TaskList tasks={[task({ status: 'submitted' })]} canReview onSubmit={noop} onReview={onReview} />);
    await userEvent.click(screen.getByRole('button', { name: /send back/i }));
    expect(onReview).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/what is wrong|reason/i);
  });

  it('shows the timeline when asked, and keeps it out of the way until then', async () => {
    render(<TaskList
      tasks={[task({ history: [{ at: new Date('2026-08-16T09:00:00Z').toISOString(), actor: { kind: 'system', name: 'Schedule' }, action: 'created' }] })]}
      canReview={false} onSubmit={noop} onReview={noop}
    />);
    expect(screen.queryByRole('list', { name: /history/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^history$/i }));
    expect(within(screen.getByRole('list', { name: /history/i })).getByText(/schedule/i)).toBeInTheDocument();
  });

  it('offers no history control on a task that has none', () => {
    render(<TaskList tasks={[task({ history: [] })]} canReview={false} onSubmit={noop} onReview={noop} />);
    expect(screen.queryByRole('button', { name: /^history$/i })).not.toBeInTheDocument();
  });

  it('says so plainly when there is nothing due', () => {
    render(<TaskList tasks={[]} canReview onSubmit={noop} onReview={noop} />);
    expect(screen.getByText(/nothing due/i)).toBeInTheDocument();
  });
});
