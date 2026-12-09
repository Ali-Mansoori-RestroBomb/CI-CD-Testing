// A reload or a click away used to throw unsaved edits away silently — found
// in the end-to-end run, and the SEO team works in these forms all day.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import { useUnsavedChangesWarning, stableStringify } from '../useUnsavedChanges.js';
import StaticPageEditorPage from '../editor/StaticPageEditorPage.jsx';
import BlogEditorPage from '../editor/BlogEditorPage.jsx';
import * as pagesApi from '../api/sitePages.js';
import * as cmsApi from '../api/cms.js';

vi.mock('../api/sitePages.js');
vi.mock('../api/cms.js');

let confirmSpy;
beforeEach(() => {
  vi.resetAllMocks();
  confirmSpy = vi.spyOn(window, 'confirm');
});
afterEach(() => confirmSpy.mockRestore());

function Harness({ dirty }) {
  useUnsavedChangesWarning(dirty);
  return (
    <>
      <Link to="/elsewhere">Leave</Link>
      <a href="https://example.com/preview" target="_blank" rel="noreferrer">Open preview</a>
    </>
  );
}
const renderHarness = (dirty) => render(
  <MemoryRouter initialEntries={['/here']}>
    <Routes>
      <Route path="/here" element={<Harness dirty={dirty} />} />
      <Route path="/elsewhere" element={<div>left the page</div>} />
    </Routes>
  </MemoryRouter>,
);

describe('useUnsavedChangesWarning', () => {
  test('with nothing unsaved, links just navigate', async () => {
    renderHarness(false);
    await userEvent.click(screen.getByText('Leave'));
    expect(await screen.findByText('left the page')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  test('with unsaved changes, cancelling the question keeps you on the page', async () => {
    confirmSpy.mockReturnValue(false);
    renderHarness(true);
    await userEvent.click(screen.getByText('Leave'));
    expect(confirmSpy).toHaveBeenCalledWith('You have unsaved changes. Leave this page and lose them?');
    expect(screen.queryByText('left the page')).toBeNull();
  });

  test('with unsaved changes, confirming lets you leave', async () => {
    confirmSpy.mockReturnValue(true);
    renderHarness(true);
    await userEvent.click(screen.getByText('Leave'));
    expect(await screen.findByText('left the page')).toBeInTheDocument();
  });

  test('a reload or tab close is held while there are unsaved changes', () => {
    renderHarness(true);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  test('a reload is not held when everything is saved', () => {
    renderHarness(false);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  test('links that open a new tab (Open preview) are never interrupted', async () => {
    renderHarness(true);
    screen.getByText('Open preview').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe('stableStringify', () => {
  test('ignores key order, so an edit undone counts as saved', () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } })).toBe(stableStringify({ b: { d: 3, c: 2 }, a: 1 }));
  });
});

const LIVE = { metaTitle: 'Live FAQ title', metaDescription: 'Live description', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
const page = (o = {}) => ({
  _id: 'pg1', route: '/faq', label: 'FAQ', draftStatus: 'none', draftRevision: 3,
  live: { seo: LIVE, content: null, schemaVersion: 0 }, draft: null, seoDefaults: LIVE, lastAppliedAt: null, ...o,
});

describe('the page editor', () => {
  function renderPageEditor() {
    pagesApi.getPage.mockResolvedValue({ page: page(), entry: { route: '/faq', wave: 1, contentSource: 'code' }, viewer: { canPublish: false } });
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
    return render(
      <MemoryRouter initialEntries={['/pages/pg1']}>
        <Routes>
          <Route path="/pages/:id" element={<StaticPageEditorPage />} />
          <Route path="/pages" element={<div>pages list</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  test('asks before leaving with an unsaved edit', async () => {
    confirmSpy.mockReturnValue(false);
    renderPageEditor();
    await userEvent.type(await screen.findByDisplayValue('Live FAQ title'), ' edited');
    await userEvent.click(screen.getByText('← Back to pages'));
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.queryByText('pages list')).toBeNull();
  });

  test('does not ask once the edit is saved', async () => {
    pagesApi.saveDraft.mockResolvedValue({
      page: page({ draftStatus: 'draft', draftRevision: 4, draft: { seo: { ...LIVE, metaTitle: 'Live FAQ title edited' }, content: null } }),
      advice: { errors: [], warnings: [] },
    });
    renderPageEditor();
    await userEvent.type(await screen.findByDisplayValue('Live FAQ title'), ' edited');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    await screen.findByText(/Draft saved/);
    await userEvent.click(screen.getByText('← Back to pages'));
    expect(await screen.findByText('pages list')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

const POST = {
  _id: 'p1', slug: 'how-to-reduce-wrong-orders', title: 'How to Reduce Wrong Orders',
  metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods', metaDescription: 'Wrong orders cost money.',
  body: '## Heading\n\nWords.', category: 'Operations', date: '2026-03-10', keywords: [], relatedSlugs: [],
  status: 'draft', policyHold: { held: false, reason: '' },
};

describe('the blog editor', () => {
  function renderBlogEditor() {
    cmsApi.getPost.mockResolvedValue({ post: POST, viewer: { canPublish: false } });
    cmsApi.listRevisions?.mockResolvedValue?.({ revisions: [] });
    return render(
      <MemoryRouter initialEntries={['/blog/p1']}>
        <Routes>
          <Route path="/blog/:id" element={<BlogEditorPage />} />
          <Route path="/blog" element={<div>posts list</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  test('asks before leaving with an unsaved edit', async () => {
    confirmSpy.mockReturnValue(false);
    renderBlogEditor();
    await userEvent.type(await screen.findByDisplayValue('How to Reduce Wrong Orders'), ' fast');
    await userEvent.click(screen.getByText(/Back to posts/));
    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.queryByText('posts list')).toBeNull();
  });

  test('does not ask once the edit is saved', async () => {
    cmsApi.updatePost.mockImplementation(async (_id, body) => ({ post: { ...POST, ...body }, viewer: { canPublish: false } }));
    renderBlogEditor();
    await userEvent.type(await screen.findByDisplayValue('How to Reduce Wrong Orders'), ' fast');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    await userEvent.click(screen.getByText(/Back to posts/));
    expect(await screen.findByText('posts list')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  test('an untouched post leaves without asking', async () => {
    renderBlogEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByText(/Back to posts/));
    expect(await screen.findByText('posts list')).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});
