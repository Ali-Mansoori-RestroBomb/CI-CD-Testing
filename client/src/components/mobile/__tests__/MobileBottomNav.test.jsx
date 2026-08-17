import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileBottomNav from '../MobileBottomNav.jsx';

const tabs = [
  { to: '/dashboard', label: 'Home' },
  { to: '/orders', label: 'Orders' },
  { to: '/take-order', label: 'Take order' },
  { to: '/cash-register', label: 'Cash' },
];

const renderNav = (props) =>
  render(<MemoryRouter initialEntries={['/orders']}><MobileBottomNav {...props} /></MemoryRouter>);

describe('MobileBottomNav', () => {
  it('renders null when there are no tabs (kitchen/captain)', () => {
    const { container } = renderNav({ tabs: [], onMore: () => {} });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders each tab label plus a More button', () => {
    renderNav({ tabs, onMore: () => {} });
    tabs.forEach((t) => expect(screen.getByText(t.label)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument();
  });

  it('fires onMore when More is tapped', () => {
    const onMore = vi.fn();
    renderNav({ tabs, onMore });
    fireEvent.click(screen.getByRole('button', { name: /more/i }));
    expect(onMore).toHaveBeenCalledTimes(1);
  });

  it('marks the active route (aria-current)', () => {
    renderNav({ tabs, onMore: () => {} });
    expect(screen.getByRole('link', { name: /orders/i })).toHaveAttribute('aria-current', 'page');
  });
});
