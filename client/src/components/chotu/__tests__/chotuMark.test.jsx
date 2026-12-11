/**
 * B8.1 (#217) — a mark opens its own note.
 */
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import ChotuMark from '../ChotuMark.jsx';

const note = (over = {}) => ({
  id: 'n1', kind: 'alert', topic: 'stock', severity: 'urgent', title: 'Paneer',
  body: '600 g bacha, 7:40 tak chalega.', status: 'unread',
  createdAt: new Date().toISOString(), deepLink: null, ...over,
});
const draw = (props) => render(<MemoryRouter><ChotuMark {...props} /></MemoryRouter>);

describe('ChotuMark', () => {
  it('a row with no note gets no mark at all', () => {
    for (const note_ of [null, undefined]) {
      const { container } = draw({ note: note_ });
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('shows a mark, closed, naming its note for a screen reader', () => {
    draw({ note: note() });
    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAccessibleName(/Paneer/);
    expect(screen.queryByText('600 g bacha, 7:40 tak chalega.')).not.toBeInTheDocument();
  });

  it('clicking it opens that note, in place', async () => {
    draw({ note: note() });
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByText('600 g bacha, 7:40 tak chalega.')).toBeInTheDocument();
    expect(screen.getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'true');
  });

  it('clicking it again closes it', async () => {
    draw({ note: note() });
    const button = screen.getByRole('button');
    await act(async () => { button.click(); });
    await act(async () => { button.click(); });
    expect(screen.queryByText('600 g bacha, 7:40 tak chalega.')).not.toBeInTheDocument();
  });

  it('the opened note carries its own actions', async () => {
    const onDone = vi.fn();
    draw({ note: note(), onDone });
    await act(async () => { screen.getByRole('button').click(); });
    await act(async () => { screen.getByRole('button', { name: 'Ho gaya' }).click(); });
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }));
  });

  it('a label can be given when the row already says what it is about', () => {
    draw({ note: note(), label: 'Chotu: Paneer ke baare mein' });
    expect(screen.getByRole('button')).toHaveAccessibleName('Chotu: Paneer ke baare mein');
  });

  it('no emoji — the mark is a coloured dot (C7)', () => {
    const { container } = draw({ note: note() });
    expect(container.textContent).not.toMatch(/[\p{Extended_Pictographic}]/u);
  });
});
