// The alert bar (failed-print banner) sits above the page content on every
// dashboard page and stays in view while the page scrolls.
//
// The page scrolls the DOCUMENT, not <main>: main has overflow-auto but no
// fixed height, so it grows with its content. A sticky element inside main
// would stick to main — which never scrolls — and scroll away with the page.
// So the bar is rendered OUTSIDE main, sticky against the document: under the
// fixed mobile app bar on phones (top-14), at the top on desktop, offset past
// the fixed sidebar.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AppLayout from '../AppLayout.jsx';

const groups = [{ section: 'Live', links: [{ to: '/orders', label: 'Orders' }] }];

function renderWith(extra) {
  return render(
    <MemoryRouter initialEntries={['/orders']}>
      <Routes>
        <Route element={<AppLayout sidebarGroups={groups} {...extra} />}>
          <Route path="/orders" element={<div>orders page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('AppLayout alertBar', () => {
  it('renders the alert bar before the page content', () => {
    renderWith({ alertBar: <div>printer alert</div> });
    const alert = screen.getByText('printer alert');
    const page = screen.getByText('orders page');
    expect(alert.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is sticky against the document: outside <main>, top-14 under the mobile bar, top-0 on desktop', () => {
    const { container } = renderWith({ alertBar: <div>printer alert</div> });
    const alert = screen.getByText('printer alert');
    const main = container.querySelector('main');
    expect(main.contains(alert)).toBe(false);
    const wrap = alert.parentElement;
    expect(wrap.className).toMatch(/\bsticky\b/);
    expect(wrap.className).toMatch(/\btop-14\b/);
    expect(wrap.className).toMatch(/\bmd:top-0\b/);
    // Offset past the fixed sidebar, whatever its width.
    expect(wrap.className).toMatch(/md:pl-\[var\(--rb-content-left\)\]/);
  });

  it('renders no wrapper when no alert bar is given', () => {
    const { container } = renderWith({});
    expect(screen.getByText('orders page')).toBeInTheDocument();
    expect(container.querySelector('.sticky.top-14')).toBeNull();
  });
});
