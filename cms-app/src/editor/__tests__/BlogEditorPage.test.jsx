import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogEditorPage from '../BlogEditorPage.jsx';
import * as cmsApi from '../../api/cms.js';

vi.mock('../../api/cms.js');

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
    <MemoryRouter initialEntries={['/blog/p1']}>
      <Routes>
        <Route path="/blog/:id" element={<BlogEditorPage />} />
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

  // ── Final review C1: every field publishing needs has an input ─────────
  test('a CMS-born post with no date can be filled in and published from the editor', async () => {
    // Nothing seeds a date: this is exactly what createPost({ title }) returns.
    const fresh = {
      ...POST, date: '', keywords: [], relatedSlugs: [], heroImage: '', status: 'in_review',
    };
    cmsApi.getPost.mockResolvedValue({ post: fresh, viewer: { canPublish: true } });
    cmsApi.updatePost.mockResolvedValue({ post: fresh });
    cmsApi.transitionPost.mockResolvedValue({ post: { ...fresh, status: 'published', date: '2026-09-10' } });

    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');

    const date = screen.getByLabelText(/publish date/i);
    expect(date).toHaveValue('');
    expect(screen.getByText(/left blank, it is set to the day the post publishes/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/keywords/i), 'wrong orders, kitchen display');
    await userEvent.type(screen.getByLabelText(/related posts/i), 'why-qsrs-need-a-kds');
    await userEvent.type(screen.getByLabelText(/hero image url/i), 'https://cdn.example/hero.jpg');
    await userEvent.click(screen.getByRole('button', { name: /^publish$/i }));

    await waitFor(() => expect(cmsApi.transitionPost).toHaveBeenCalledWith('p1', 'published'));
    const [, payload] = cmsApi.updatePost.mock.calls[0];
    expect(payload.keywords).toEqual(['wrong orders', 'kitchen display']);
    expect(payload.relatedSlugs).toEqual(['why-qsrs-need-a-kds']);
    expect(payload.heroImage).toBe('https://cdn.example/hero.jpg');
    expect(payload.date).toBe('');
  });

  test('the publish date can be set explicitly', async () => {
    cmsApi.getPost.mockResolvedValue({ post: { ...POST, date: '' }, viewer: { canPublish: true } });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    fireEvent.change(screen.getByLabelText(/publish date/i), { target: { value: '2026-04-01' } });
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    expect(cmsApi.updatePost.mock.calls[0][1].date).toBe('2026-04-01');
  });

  test('uploading a hero image goes through the existing upload endpoint and fills the URL', async () => {
    cmsApi.uploadImage.mockResolvedValue('https://cdn.example/uploads/abc.png');
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');

    const file = new File(['png-bytes'], 'hero.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText(/upload hero image/i), file);

    await waitFor(() => expect(cmsApi.uploadImage).toHaveBeenCalled());
    expect(cmsApi.uploadImage.mock.calls[0][0]).toMatch(/^data:image\/png;base64,/);
    expect(await screen.findByDisplayValue('https://cdn.example/uploads/abc.png')).toBeInTheDocument();
  });

  // ── Final review I3: the banner survives a page load ───────────────────
  test('a post drafted by AI in another session shows the unverified banner when opened fresh', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review', aiDrafted: true },
      viewer: { canPublish: true },
    });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(screen.getByText(/facts.*not been verified/i)).toBeInTheDocument();
  });

  test('once published the banner is gone', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review', aiDrafted: true },
      viewer: { canPublish: true },
    });
    cmsApi.transitionPost.mockResolvedValue({
      post: { ...POST, status: 'published', aiDrafted: false },
      viewer: { canPublish: true },
    });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByRole('button', { name: /^publish$/i }));
    await waitFor(() => expect(screen.queryByText(/facts.*not been verified/i)).not.toBeInTheDocument());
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

  test('SEO Settings holds the meta fields and saves the new ones', async () => {
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    // The meta fields no longer sit on the Post tab.
    expect(screen.queryByDisplayValue('How to Reduce Wrong Orders: 7 Proven Methods')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /seo settings/i }));
    expect(screen.getByDisplayValue('How to Reduce Wrong Orders: 7 Proven Methods')).toBeInTheDocument();
    expect(screen.getByLabelText(/canonical url/i)).toHaveAttribute('placeholder', 'https://restrobomb.com/blog/how-to-reduce-wrong-orders');

    await userEvent.type(screen.getByLabelText(/canonical url/i), 'https://restrobomb.com/blog/x');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    const [, payload] = cmsApi.updatePost.mock.calls[0];
    expect(payload.canonical).toBe('https://restrobomb.com/blog/x');
    expect(payload.noindex).toBe(false);
    expect(payload.metaTitle).toBe('How to Reduce Wrong Orders: 7 Proven Methods');
  });
  // The server refuses a new slug once a post has been published (its old URL
  // was public and nothing redirects it). The editor must not offer the button.
  test('a post that has been published offers no way to change its slug', async () => {
    cmsApi.getPost.mockResolvedValue({ post: { ...POST, status: 'draft', publishedAt: '2026-09-01T10:00:00.000Z' } });
    renderEditor();
    expect(await screen.findByLabelText('Slug')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Change slug' })).toBeNull();
    expect(screen.getByText(/has been published, so its URL is permanent/)).toBeInTheDocument();
  });

  test('a post that was never published can still change its slug', async () => {
    renderEditor();
    expect(await screen.findByRole('button', { name: 'Change slug' })).toBeInTheDocument();
  });
});
