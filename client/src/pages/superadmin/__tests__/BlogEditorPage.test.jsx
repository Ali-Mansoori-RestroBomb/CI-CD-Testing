import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogEditorPage from '../BlogEditorPage.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

const POST = {
  _id: 'p1',
  slug: 'how-to-reduce-wrong-orders',
  title: 'How to Reduce Wrong Orders',
  metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
  metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
  body: '## Heading\n\nWords.',
  category: 'Operations',
  date: '2026-03-10',
  keywords: [],
  relatedSlugs: [],
  status: 'draft',
  policyHold: { held: false, reason: '' },
};

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/superadmin/blog/p1']}>
      <Routes>
        <Route path="/superadmin/blog/:id" element={<BlogEditorPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('BlogEditorPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    cmsApi.getPost.mockResolvedValue({ post: POST });
    cmsApi.updatePost.mockResolvedValue({ post: POST });
    cmsApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('loads the post into the form', async () => {
    renderEditor();
    expect(await screen.findByDisplayValue('How to Reduce Wrong Orders')).toBeInTheDocument();
    // testing-library's default matcher collapses whitespace on the DOM
    // side but not on the search string, so a raw multi-line value never
    // equals itself unless whitespace collapsing is turned off here.
    expect(screen.getByDisplayValue('## Heading\n\nWords.', { collapseWhitespace: false })).toBeInTheDocument();
  });

  test('the slug field is read-only until unlocked', async () => {
    // A published URL that moves by accident is lost inbound traffic.
    renderEditor();
    const slug = await screen.findByLabelText(/slug/i);
    expect(slug).toHaveAttribute('readonly');

    await userEvent.click(screen.getByRole('button', { name: /change slug/i }));
    expect(slug).not.toHaveAttribute('readonly');
  });

  test('saving sends only what the form holds', async () => {
    renderEditor();
    const title = await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.clear(title);
    await userEvent.type(title, 'A Better Title');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    const [id, payload] = cmsApi.updatePost.mock.calls[0];
    expect(id).toBe('p1');
    expect(payload.title).toBe('A Better Title');
    expect(payload.slug).toBeUndefined();
  });

  test('policy violations from a failed publish are listed field by field', async () => {
    cmsApi.transitionPost.mockRejectedValue({
      response: {
        status: 422,
        data: {
          error: 'Post does not meet publishing policy',
          violations: [
            { rule: 'competitor_named', field: 'metaTitle', message: 'metaTitle names a competitor ("Petpooja").' },
            { rule: 'brand_repeated', field: 'metaTitle', message: 'metaTitle repeats "| RestroBomb".' },
          ],
        },
      },
    });

    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByRole('button', { name: /submit for review/i }));

    expect(await screen.findByText(/names a competitor/i)).toBeInTheDocument();
    expect(screen.getByText(/repeats "\| RestroBomb"/i)).toBeInTheDocument();
  });

  test('a held post says why and offers no publish action', async () => {
    // canPublish: true isolates the assertion to the held-post rule, not the
    // permission rule covered separately below.
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review', policyHold: { held: true, reason: 'invents customer reviews' } },
      viewer: { canPublish: true },
    });
    renderEditor();
    expect(await screen.findByText(/invents customer reviews/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^publish$/i })).not.toBeInTheDocument();
  });

  test('an AI draft is marked as unverified in the editor', async () => {
    cmsApi.aiDraft.mockResolvedValue({ post: { ...POST, body: '## Drafted\n\nBy a model.' } });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByRole('button', { name: /draft with ai/i }));

    expect(await screen.findByDisplayValue(/## Drafted/)).toBeInTheDocument();
    expect(screen.getByText(/facts.*not been verified|unverified/i)).toBeInTheDocument();
  });

  // ── Addendum: viewer.canPublish and the live-post rules ──────────────

  test('a published post viewed by someone who cannot publish is read-only', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'published' },
      viewer: { canPublish: false },
    });
    renderEditor();
    const title = await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(title).toBeDisabled();
    expect(await screen.findByText(/only an editor can change a live post/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /draft with ai/i })).not.toBeInTheDocument();
  });

  test('a published post viewed by an editor stays editable with a live-site warning', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'published' },
      viewer: { canPublish: true },
    });
    renderEditor();
    const title = await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(title).not.toBeDisabled();
    expect(await screen.findByText(/saving updates the live site right away/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^save$/i })).toBeInTheDocument();
  });

  test('a writer sees no Publish button on an in_review post', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review' },
      viewer: { canPublish: false },
    });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(screen.queryByRole('button', { name: /^publish$/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /back to draft/i })).toBeInTheDocument();
  });

  test('Draft with AI only appears for a draft post', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review' },
      viewer: { canPublish: true },
    });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(screen.queryByRole('button', { name: /draft with ai/i })).not.toBeInTheDocument();
  });
});
