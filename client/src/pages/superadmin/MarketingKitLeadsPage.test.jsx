// client/src/pages/superadmin/MarketingKitLeadsPage.test.jsx
//
// F1 regression guard: the spec (§1.2) says the two "create" actions leave the
// sidebar and become primary buttons on their list pages. RestaurantsPage got
// its "Add Restaurant" button; this page didn't, leaving
// /superadmin/marketing-kits/new reachable only by typing the URL.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const mockAxiosGet = vi.fn();
vi.mock('../../api/axiosInstance.js', () => ({
  default: { get: (...args) => mockAxiosGet(...args) },
}));

import MarketingKitLeadsPage from './MarketingKitLeadsPage.jsx';

describe('MarketingKitLeadsPage', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockAxiosGet.mockReset().mockResolvedValue({ data: { leads: [] } });
  });

  it('renders a primary button that navigates to /superadmin/marketing-kits/new', async () => {
    render(<MemoryRouter><MarketingKitLeadsPage /></MemoryRouter>);
    const button = await screen.findByRole('button', { name: /new marketing kit/i });
    fireEvent.click(button);
    expect(mockNavigate).toHaveBeenCalledWith('/superadmin/marketing-kits/new');
  });
});
