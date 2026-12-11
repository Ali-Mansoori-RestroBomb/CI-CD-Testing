import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ChatThread from '../ChatThread.jsx';

const msgs = [
  { _id: 'a', sender: 'owner', senderName: 'Ravi', body: 'my printer is stuck', createdAt: '2026-10-02T10:00:00Z' },
  { _id: 'b', sender: 'admin', senderName: 'Asha', body: 'looking now', createdAt: '2026-10-02T10:01:00Z' },
  { _id: 'c', sender: 'system', body: 'Asha joined', createdAt: '2026-10-02T10:01:00Z' },
];

describe('ChatThread', () => {
  it('owner viewer: owner messages are mine (right), admin is theirs and shows the name', () => {
    render(<ChatThread messages={msgs} viewer="owner" />);
    expect(screen.getByText('my printer is stuck').closest('[data-mine]').dataset.mine).toBe('true');
    const theirs = screen.getByText('looking now').closest('[data-mine]');
    expect(theirs.dataset.mine).toBe('false');
    expect(theirs.textContent).toContain('Asha');
  });

  it('admin viewer flips the sides', () => {
    render(<ChatThread messages={msgs} viewer="admin" />);
    expect(screen.getByText('looking now').closest('[data-mine]').dataset.mine).toBe('true');
    expect(screen.getByText('my printer is stuck').closest('[data-mine]').dataset.mine).toBe('false');
  });

  it('system messages are centred, not bubbles', () => {
    render(<ChatThread messages={msgs} viewer="owner" />);
    const s = screen.getByText('Asha joined');
    expect(s.closest('[data-mine]')).toBeNull();
    expect(s.className).toMatch(/text-center/);
  });

  it('renders attachments and pending/failed markers', () => {
    render(<ChatThread viewer="owner" messages={[
      { _id: 'x', sender: 'owner', body: 'see', attachments: [{ url: 'https://cdn/x.png', kind: 'image' }], pending: true },
      { _id: 'y', sender: 'owner', body: 'oops', failed: true },
    ]} />);
    expect(screen.getByAltText('attachment').getAttribute('src')).toBe('https://cdn/x.png');
    expect(screen.getByText(/sending/i)).toBeTruthy();
    expect(screen.getByText(/not sent/i)).toBeTruthy();
  });

  it('Load older shows only with a full page and calls back', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ _id: `m${i}`, sender: 'admin', body: `b${i}` }));
    const onLoadOlder = vi.fn();
    const { rerender } = render(<ChatThread messages={msgs} viewer="owner" onLoadOlder={onLoadOlder} />);
    expect(screen.queryByText(/load older/i)).toBeNull();
    rerender(<ChatThread messages={many} viewer="owner" onLoadOlder={onLoadOlder} />);
    fireEvent.click(screen.getByText(/load older/i));
    expect(onLoadOlder).toHaveBeenCalled();
  });
});
