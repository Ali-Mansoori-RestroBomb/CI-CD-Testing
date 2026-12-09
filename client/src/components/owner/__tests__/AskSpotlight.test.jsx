/**
 * AskSpotlight — the persistent top "Ask your restaurant anything" bar.
 * Verifies the optional rightSlot (used to dock the notification bell on the right).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AskSpotlight from '../AskSpotlight.jsx';

describe('AskSpotlight', () => {
  it('renders the rightSlot alongside the ask input', () => {
    render(
      <MemoryRouter>
        <AskSpotlight onAsk={vi.fn()} rightSlot={<button>BELL</button>} />
      </MemoryRouter>,
    );
    expect(screen.getByText('BELL')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/ask your restaurant anything/i)).toBeInTheDocument();
  });

  it('renders without a rightSlot', () => {
    render(
      <MemoryRouter>
        <AskSpotlight onAsk={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByText('BELL')).toBeNull();
    expect(screen.getByPlaceholderText(/ask your restaurant anything/i)).toBeInTheDocument();
  });
});
