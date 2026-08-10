import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import KitchenDisplayOff from '../KitchenDisplayOff.jsx';

describe('KitchenDisplayOff', () => {
  it('says why the screen is empty rather than redirecting somewhere else', () => {
    // /kitchen is bookmarked on counter tablets and bound to the `k` shortcut. A
    // silent bounce reads as a bug; this panel reads as a setting.
    render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    expect(screen.getByText(/kitchen display is off/i)).toBeInTheDocument();
  });

  it('points at the setting that turns it back on', () => {
    render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /settings/i });
    expect(link).toHaveAttribute('href', '/settings/kitchen');
  });

  it('reassures that tickets still print — the thing these outlets depend on', () => {
    render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    expect(screen.getByText(/print/i)).toBeInTheDocument();
  });

  it('uses an inline svg, never an emoji', () => {
    const { container } = render(<MemoryRouter><KitchenDisplayOff /></MemoryRouter>);
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
