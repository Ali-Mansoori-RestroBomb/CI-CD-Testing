// The alert bar (failed-print banner) sits at the top of the content area on
// every page — above the page itself, so it cannot scroll out of a long list.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';

const groups = [{ section: 'Live', links: [{ to: '/orders', label: 'Orders' }] }];

describe('AppLayout alertBar', () => {
  it('renders the alert bar before the page content', () => {
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <Routes>
          <Route element={<AppLayout sidebarGroups={groups} alertBar={<div>printer alert</div>} />}>
            <Route path="/orders" element={<div>orders page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    const alert = screen.getByText('printer alert');
    const page = screen.getByText('orders page');
    // DOCUMENT_POSITION_FOLLOWING: the page comes after the alert.
    expect(alert.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders nothing extra when no alert bar is given', () => {
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <Routes>
          <Route element={<AppLayout sidebarGroups={groups} />}>
            <Route path="/orders" element={<div>orders page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('orders page')).toBeInTheDocument();
  });
});
