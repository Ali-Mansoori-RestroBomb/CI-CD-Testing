import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../menuExtraction/MenuImportTab.jsx', () => ({
  default: ({ restaurantId }) => <div data-testid="tab">{restaurantId}</div>,
}));
vi.mock('../quickCreate/ResetOwnerPasswordButton.jsx', () => ({
  default: ({ restaurantId }) => <div data-testid="reset">{restaurantId}</div>,
}));
import QuickMenuPage from '../QuickMenuPage.jsx';

describe('QuickMenuPage', () => {
  it('renders MenuImportTab for the :id param', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/restaurants/quick/r9/menu']}>
        <Routes><Route path="/superadmin/restaurants/quick/:id/menu" element={<QuickMenuPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('tab').textContent).toBe('r9');
    expect(screen.getByTestId('reset').textContent).toBe('r9');
  });
});
