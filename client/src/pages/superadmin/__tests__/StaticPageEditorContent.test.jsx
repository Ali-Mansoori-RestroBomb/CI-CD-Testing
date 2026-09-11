import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import StaticPageEditorPage from '../StaticPageEditorPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../../../api/cms.js', () => ({ uploadImage: vi.fn() }));

const SEO = { metaTitle: 'FAQ', metaDescription: 'Answers', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
const SCHEMA = { key: 'faq', version: 1, tokens: [], fields: { hero: { type: 'group', fields: { title: { type: 'text', max: 60, optional: false } } } } };
const LIVE = { hero: { title: 'Questions' } };
const PREVIEW_URL = 'https://preview.restrobomb.com/faq';

function pageWith(over = {}) {
  return {
    _id: 'pg1', route: '/faq', label: 'FAQ', draftStatus: 'none', draftRevision: 3,
    live: { seo: SEO, content: LIVE, schemaVersion: 1 }, draft: null,
    seoDefaults: SEO, draftSavedAt: null, previewBuildId: null,
    ...over,
  };
}
const inReview = (over = {}) => pageWith({ draftStatus: 'in_review', draft: { seo: SEO, content: { hero: { title: 'Answers' } }, schemaVersion: 1 }, ...over });

function renderEditor({ page = pageWith(), contentSource = 'cms', schema = SCHEMA, canPublish = false, previewBuild = null } = {}) {
  pagesApi.getPage.mockResolvedValue({ page, entry: { route: page.route, wave: 1, contentSource }, schema, previewBuild, previewUrl: PREVIEW_URL, viewer: { canPublish } });
  return render(
    <MemoryRouter initialEntries={['/superadmin/pages/pg1']}>
      <Routes>
        <Route path="/superadmin/pages/:id" element={<StaticPageEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StaticPageEditorPage — content', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('a page on the CMS edits its content in the schema form and saves it with the SEO', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4 }), advice: { errors: [], warnings: [] } });
    renderEditor();
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    const title = screen.getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Answers');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    const [id, body] = pagesApi.saveDraft.mock.calls[0];
    expect(id).toBe('pg1');
    expect(body.content).toEqual({ hero: { title: 'Answers' } });
    expect(body.seo.metaTitle).toBe('FAQ');
    expect(body.draftRevision).toBe(3);
  });

  test('a page still on code shows the wave note and never sends content', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4 }), advice: { errors: [], warnings: [] } });
    renderEditor({ contentSource: 'code' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    expect(screen.getByText(/becomes editable here in wave 1/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    expect('content' in pagesApi.saveDraft.mock.calls[0][1]).toBe(false);
  });

  test('a content problem shows under its field', async () => {
    pagesApi.saveDraft.mockRejectedValue({
      response: { data: { error: 'The content does not fit this page', violations: [{ rule: 'too_long', field: 'content.hero.title', message: 'hero.title is 70 characters; the limit is 60' }] } },
    });
    renderEditor();
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    const [, underField] = await screen.findAllByText('hero.title is 70 characters; the limit is 60');
    expect(within(screen.getByRole('group', { name: 'Hero' })).getByText(underField.textContent)).toBeInTheDocument();
  });

  test('the content form is read-only while the page is in review', async () => {
    renderEditor({ page: inReview() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    expect(screen.getByLabelText('Title')).toBeDisabled();
  });

  test('an approver sees the content changes field by field', async () => {
    renderEditor({ page: inReview(), canPublish: true });
    const table = await screen.findByRole('table', { name: 'Content changes waiting for approval' });
    expect(within(table).getByText('hero.title')).toBeInTheDocument();
    expect(within(table).getByText('Questions')).toBeInTheDocument();
    expect(within(table).getByText('Answers')).toBeInTheDocument();
  });

  test('a writer never sees the content changes table', async () => {
    renderEditor({ page: inReview() });
    await screen.findByRole('tab', { name: 'Content' });
    expect(screen.queryByRole('table', { name: 'Content changes waiting for approval' })).toBeNull();
  });
});

describe('StaticPageEditorPage — preview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('a draft with no preview offers to build one', async () => {
    pagesApi.requestPreview.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', previewBuildId: 'b1' }), build: { _id: 'b1', status: 'pending' } });
    renderEditor({ page: pageWith({ draftStatus: 'draft', draft: { seo: SEO, content: LIVE, schemaVersion: 1 } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Build preview' }));
    await waitFor(() => expect(pagesApi.requestPreview).toHaveBeenCalledWith('pg1'));
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });

  test('a preview that is building says so', async () => {
    renderEditor({ page: inReview(), previewBuild: { _id: 'b1', status: 'running', startedAt: '2026-09-11T10:01:00Z' } });
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });

  test('a ready preview is linked', async () => {
    renderEditor({
      page: inReview({ draftSavedAt: '2026-09-11T09:59:00Z' }),
      previewBuild: { _id: 'b1', status: 'succeeded', startedAt: '2026-09-11T10:00:00Z' },
    });
    expect(await screen.findByRole('link', { name: 'Open preview' })).toHaveAttribute('href', PREVIEW_URL);
  });

  test('a stale preview says so and can be rebuilt', async () => {
    pagesApi.requestPreview.mockResolvedValue({ page: inReview({ previewBuildId: 'b2' }), build: { _id: 'b2', status: 'pending' } });
    renderEditor({
      page: inReview({ draftSavedAt: '2026-09-11T10:05:00Z' }),
      previewBuild: { _id: 'b1', status: 'succeeded', startedAt: '2026-09-11T10:00:00Z' },
    });
    expect(await screen.findByText(/out of date/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rebuild preview' }));
    await waitFor(() => expect(pagesApi.requestPreview).toHaveBeenCalledWith('pg1'));
  });

  test('a failed preview says the live site is unaffected', async () => {
    renderEditor({ page: inReview(), previewBuild: { _id: 'b1', status: 'failed' } });
    expect(await screen.findByText(/preview build failed.*live site is unaffected/i)).toBeInTheDocument();
  });

  test('submitting shows the preview building', async () => {
    const draft = pageWith({ draftStatus: 'draft', draftRevision: 4, draft: { seo: SEO, content: LIVE, schemaVersion: 1 } });
    pagesApi.saveDraft.mockResolvedValue({ page: draft, advice: { errors: [], warnings: [] } });
    pagesApi.transitionPage.mockResolvedValue({ page: inReview({ draftRevision: 5 }), build: { _id: 'b1', status: 'pending' } });
    renderEditor({ page: draft });
    await userEvent.click(await screen.findByRole('button', { name: /submit for review/i }));
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });
});
