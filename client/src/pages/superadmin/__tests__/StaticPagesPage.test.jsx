import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import StaticPagesPage from '../StaticPagesPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../SiteBuildCard.jsx', () => ({ default: () => <div>build card</div> }));

const ROWS = [
  { _id: 's', route: '@shared', label: 'Shared blocks (nav, footer, demo form, templates)', group: 'Global', draftStatus: 'none', seoState: 'live', contentState: 'live', contentSource: 'code', wave: 3, lastAppliedAt: null },
  { _id: 'h', route: '/', label: 'Home', group: 'Core', draftStatus: 'draft', seoState: 'draft', contentState: 'draft', contentSource: 'code', wave: 3, lastAppliedAt: null },
  { _id: 'f', route: '/faq', label: 'FAQ', group: 'Resources', draftStatus: 'in_review', seoState: 'in_review', contentState: 'live', contentSource: 'code', wave: 1, lastAppliedAt: '2026-09-01T10:00:00Z' },
];

describe('StaticPagesPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listPages.mockResolvedValue({ pages: ROWS, viewer: { canPublish: true } });
  });

  test('lists pages under their groups, shared blocks first', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Global', 'Core', 'Resources']);
  });

  test('each row links to its editor and shows its state and source', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const faq = (await screen.findByText('FAQ')).closest('a');
    expect(faq).toHaveAttribute('href', '/superadmin/pages/f');
    expect(within(faq).getByText('In review')).toBeInTheDocument();
    expect(within(faq).getByText('/faq')).toBeInTheDocument();
    expect(within(faq).getByText(/from code/i)).toBeInTheDocument();
  });

  test('a page with no pending draft reads as Live', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const shared = (await screen.findByText(/shared blocks/i)).closest('a');
    expect(within(shared).getByText('Live')).toBeInTheDocument();
  });

  test('each row shows its SEO and its content state; shared blocks have no SEO chip', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const faq = (await screen.findByText('FAQ')).closest('a');
    expect(within(faq).getByText('SEO').nextSibling).toHaveTextContent('In review');
    expect(within(faq).getByText('Content').nextSibling).toHaveTextContent('Live');
    const shared = screen.getByText(/shared blocks/i).closest('a');
    expect(within(shared).queryByText('SEO')).toBeNull();
    expect(within(shared).getByText('Content').nextSibling).toHaveTextContent('Live');
  });
});
