import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import StaticPageEditorPage from '../StaticPageEditorPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../../../api/cms.js', () => ({ uploadImage: vi.fn() }));

const LIVE = { metaTitle: 'Live FAQ title', metaDescription: 'Live description', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };

function pageWith(overrides = {}) {
  return {
    _id: 'pg1', route: '/faq', label: 'FAQ', draftStatus: 'none', draftRevision: 3,
    live: { seo: LIVE, content: null, schemaVersion: 0 }, draft: null,
    seoDefaults: LIVE, lastAppliedAt: null,
    ...overrides,
  };
}

function renderEditor({ page = pageWith(), canPublish = false } = {}) {
  pagesApi.getPage.mockResolvedValue({ page, entry: { route: page.route, wave: 1, contentSource: 'code' }, viewer: { canPublish } });
  return render(
    <MemoryRouter initialEntries={['/superadmin/pages/pg1']}>
      <Routes>
        <Route path="/superadmin/pages/:id" element={<StaticPageEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StaticPageEditorPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('opens on SEO Settings with the live values', async () => {
    renderEditor();
    expect(await screen.findByDisplayValue('Live FAQ title')).toBeInTheDocument();
  });

  test('save sends the SEO and the revision it was read at', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4, draft: { seo: { ...LIVE, metaTitle: 'New' } } }), advice: { errors: [], warnings: [] } });
    renderEditor();
    const title = await screen.findByDisplayValue('Live FAQ title');
    await userEvent.clear(title);
    await userEvent.type(title, 'New');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    const [id, body] = pagesApi.saveDraft.mock.calls[0];
    expect(id).toBe('pg1');
    expect(body.draftRevision).toBe(3);
    expect(body.seo.metaTitle).toBe('New');
  });

  test('a writer never sees Approve or Reject', async () => {
    renderEditor({ page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, metaTitle: 'Proposed' } } }) });
    await screen.findByDisplayValue('Proposed');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reject/i })).not.toBeInTheDocument();
  });

  test('an editor sees the live → proposed diff above Approve', async () => {
    renderEditor({ canPublish: true, page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, metaTitle: 'Proposed FAQ title' } } }) });
    expect(await screen.findByRole('button', { name: /approve/i })).toBeInTheDocument();
    const diff = screen.getByRole('table', { name: /changes waiting/i });
    expect(diff).toHaveTextContent('Meta title');
    expect(diff).toHaveTextContent('Live FAQ title');
    expect(diff).toHaveTextContent('Proposed FAQ title');
    expect(diff).not.toHaveTextContent('Meta description');
  });

  test('approve and reject send the draftRevision the diff was built from', async () => {
    const inReview = pageWith({ draftStatus: 'in_review', draftRevision: 7, draft: { seo: { ...LIVE, metaTitle: 'Proposed' } } });
    pagesApi.transitionPage.mockResolvedValue({ page: inReview });
    renderEditor({ canPublish: true, page: inReview });

    await userEvent.click(await screen.findByRole('button', { name: /approve/i }));
    await waitFor(() => expect(pagesApi.transitionPage).toHaveBeenCalledTimes(1));
    expect(pagesApi.transitionPage).toHaveBeenLastCalledWith('pg1', 'approve', 7);

    await userEvent.click(await screen.findByRole('button', { name: /reject/i }));
    await waitFor(() => expect(pagesApi.transitionPage).toHaveBeenCalledTimes(2));
    expect(pagesApi.transitionPage).toHaveBeenLastCalledWith('pg1', 'reject', 7);
  });

  test('while in review the SEO form is read-only, for the approver and the writer alike', async () => {
    for (const canPublish of [true, false]) {
      const { unmount } = renderEditor({ canPublish, page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, metaTitle: 'Proposed' } } }) });
      expect(await screen.findByDisplayValue('Proposed')).toBeDisabled();
      expect(screen.getByDisplayValue('Live description')).toBeDisabled();
      expect(screen.getByRole('checkbox')).toBeDisabled();
      unmount();
    }
  });

  test('a draft page keeps the SEO form editable', async () => {
    renderEditor({ page: pageWith({ draftStatus: 'draft', draft: { seo: { ...LIVE, metaTitle: 'Working' } } }) });
    expect(await screen.findByDisplayValue('Working')).toBeEnabled();
  });

  test('a refused approve shows the violation under its field', async () => {
    pagesApi.transitionPage.mockRejectedValue({
      response: { status: 422, data: { error: 'Page does not meet publishing policy', violations: [{ rule: 'canonical_off_domain', field: 'canonical', message: 'Canonical must be on restrobomb.com.' }] } },
    });
    renderEditor({ canPublish: true, page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, canonical: 'https://evil.com/' } } }) });
    await userEvent.click(await screen.findByRole('button', { name: /approve/i }));
    // Listed in the error banner and again under the Canonical field.
    expect((await screen.findAllByText('Canonical must be on restrobomb.com.')).length).toBe(2);
  });

  test('a stale save shows the server’s message', async () => {
    pagesApi.saveDraft.mockRejectedValue({ response: { status: 409, data: { error: 'Someone else changed this page since you opened it.' } } });
    renderEditor();
    await screen.findByDisplayValue('Live FAQ title');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    expect(await screen.findByText(/someone else changed this page/i)).toBeInTheDocument();
  });

  test('the Content tab says which wave makes it editable', async () => {
    renderEditor();
    await screen.findByDisplayValue('Live FAQ title');
    await userEvent.click(screen.getByRole('tab', { name: /content/i }));
    expect(screen.getByText(/editable here in wave 1/i)).toBeInTheDocument();
  });
});
