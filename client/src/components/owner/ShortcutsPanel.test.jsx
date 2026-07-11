import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ShortcutsPanel from './ShortcutsPanel.jsx';

const groups = [{ section: 'Main', links: [{ to: '/dashboard', label: 'Dashboard' }, { to: '/orders', label: 'Orders' }] }];
const dispatch = (key) => fireEvent.keyDown(window, { key });

describe('ShortcutsPanel', () => {
  beforeEach(() => localStorage.clear());

  it('lists each page with its default chord', () => {
    render(<ShortcutsPanel open onClose={() => {}} groups={groups} userId="u" onChange={() => {}} />);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Orders')).toBeInTheDocument();
    expect(screen.getByText('D')).toBeInTheDocument(); // dashboard chord
    expect(screen.getByText('O')).toBeInTheDocument(); // orders chord
  });

  it('capturing a free key rebinds and persists', () => {
    const onChange = vi.fn();
    render(<ShortcutsPanel open onClose={() => {}} groups={groups} userId="u" onChange={onChange} />);
    const dashRow = screen.getByText('Dashboard').closest('li');
    fireEvent.click(within(dashRow).getByText('Change'));
    dispatch('x');
    expect(onChange).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('rb_shortcuts_u'))).toMatchObject({ '/dashboard': 'x' });
  });

  it('warns and does not save when the key is already taken', () => {
    render(<ShortcutsPanel open onClose={() => {}} groups={groups} userId="u" onChange={() => {}} />);
    const dashRow = screen.getByText('Dashboard').closest('li');
    fireEvent.click(within(dashRow).getByText('Change'));
    dispatch('o'); // already Orders
    expect(screen.getByText(/already used by Orders/i)).toBeInTheDocument();
    expect(localStorage.getItem('rb_shortcuts_u')).toBeNull();
  });

  it('Reset to defaults clears overrides', () => {
    localStorage.setItem('rb_shortcuts_u', JSON.stringify({ '/dashboard': 'x' }));
    const onChange = vi.fn();
    render(<ShortcutsPanel open onClose={() => {}} groups={groups} userId="u" onChange={onChange} />);
    fireEvent.click(screen.getByText(/reset to defaults/i));
    expect(localStorage.getItem('rb_shortcuts_u')).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });
});
