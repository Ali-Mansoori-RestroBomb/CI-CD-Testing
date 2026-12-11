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

describe('TaskList — editing', () => {
  const people = [{ _id: 'p1', name: 'Rajesh Kumar', role: 'kitchen' }];

  it('shows no Edit control when the caller cannot edit', () => {
    render(<TaskList tasks={[task()]} canReview onSubmit={noop} onReview={noop} />);
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
  });

  it('offers Edit on work that has not been handed in', () => {
    const { rerender } = render(<TaskList tasks={[task({ status: 'open' })]} canReview onSubmit={noop} onReview={noop} onEdit={vi.fn()} people={people} />);
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();

    // A sent-back task is editable again on purpose — the ask may have been
    // the problem.
    rerender(<TaskList tasks={[task({ status: 'flagged' })]} canReview onSubmit={noop} onReview={noop} onEdit={vi.fn()} people={people} />);
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();
  });

  it('hides Edit once the work has been handed in', () => {
    // Editing after submission would rewrite what the record says was ASKED
    // for, after somebody already did it. Send it back instead.
    for (const status of ['submitted', 'accepted']) {
      const { unmount } = render(<TaskList tasks={[task({ status })]} canReview onSubmit={noop} onReview={noop} onEdit={vi.fn()} people={people} />);
      expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('sends only the changed fields, in the shape the server takes', async () => {
    const onEdit = vi.fn();
    render(<TaskList tasks={[task()]} canReview onSubmit={noop} onReview={noop} onEdit={onEdit} people={people} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));

    const title = screen.getByLabelText(/what needs doing/i);
    await userEvent.clear(title);
    await userEvent.type(title, 'Fix the signage out front');
    await userEvent.selectOptions(screen.getByLabelText(/who is it for/i), 'staff:p1');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(onEdit).toHaveBeenCalledOnce();
    const [id, body] = onEdit.mock.calls[0];
    expect(id).toBe('a1');
    expect(body.title).toBe('Fix the signage out front');
    expect(body.assignee).toEqual({ kind: 'staff', staffId: 'p1' });
  });

  it('will not save an edit that blanks the title', async () => {
    const onEdit = vi.fn();
    render(<TaskList tasks={[task()]} canReview onSubmit={noop} onReview={noop} onEdit={onEdit} people={people} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText(/what needs doing/i));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/title/i);
  });

  it('closes the editor without saving on cancel', async () => {
    const onEdit = vi.fn();
    render(<TaskList tasks={[task()]} canReview onSubmit={noop} onReview={noop} onEdit={onEdit} people={people} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/what needs doing/i)).not.toBeInTheDocument();
  });
});
