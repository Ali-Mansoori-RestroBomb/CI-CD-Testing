import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogPostsPage from '../BlogPostsPage.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

const POSTS = [
  { _id: 'p1', title: 'How to Reduce Wrong Orders', status: 'draft', category: 'Operations', date: '2026-03-10' },
  { _id: 'p2', title: 'Why QSRs Need a KDS', status: 'published', category: 'Technology', date: '2026-02-01' },
];

function renderList() {
  return render(
    <MemoryRouter initialEntries={['/superadmin/blog']}>
      <Routes>
        <Route path="/superadmin/blog" element={<BlogPostsPage />} />
        <Route path="/superadmin/blog/:id" element={<div>editor for the created/selected post</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('BlogPostsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    cmsApi.listPosts.mockResolvedValue({ posts: POSTS, viewer: { canPublish: true } });
    // BlogPostsPage mounts SiteBuildCard, which fetches build status on mount.
    cmsApi.getLatestBuild.mockResolvedValue({ build: null });
    cmsApi.listReleases.mockResolvedValue({ releases: [] });
  });

  test('lists posts with their status, category and date', async () => {
    renderList();
    expect(await screen.findByText('How to Reduce Wrong Orders')).toBeInTheDocument();
    expect(screen.getByText('Why QSRs Need a KDS')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(screen.getByText('Operations')).toBeInTheDocument();
    expect(screen.getByText('2026-02-01')).toBeInTheDocument();
  });

  test('clicking a row navigates to its editor', async () => {
    renderList();
    const row = await screen.findByText('How to Reduce Wrong Orders');
    await userEvent.click(row);
    expect(await screen.findByText(/editor for the created/i)).toBeInTheDocument();
  });

  test('New post creates a post and navigates to its editor', async () => {
    cmsApi.createPost.mockResolvedValue({ post: { _id: 'p3', title: 'A Fresh Post' } });
    renderList();
    await screen.findByText('How to Reduce Wrong Orders');

    await userEvent.click(screen.getByRole('button', { name: /new post/i }));
    await userEvent.type(screen.getByPlaceholderText(/post title/i), 'A Fresh Post');
    await userEvent.click(screen.getByRole('button', { name: /^create$/i }));

    await waitFor(() => expect(cmsApi.createPost).toHaveBeenCalledWith({ title: 'A Fresh Post' }));
    expect(await screen.findByText(/editor for the created/i)).toBeInTheDocument();
  });

  // ── Final review I3: the review queue the spec promised ────────────────
  test('the "In review" filter asks the server for the review queue only', async () => {
    renderList();
    await screen.findByText('How to Reduce Wrong Orders');
    cmsApi.listPosts.mockResolvedValue({
      posts: [{ _id: 'p4', title: 'Awaiting An Editor', status: 'in_review', category: 'Growth', date: '' }],
      viewer: { canPublish: true },
    });

    await userEvent.click(screen.getByRole('button', { name: /^in review$/i }));

    await waitFor(() => expect(cmsApi.listPosts).toHaveBeenLastCalledWith({ status: 'in_review' }));
    expect(await screen.findByText('Awaiting An Editor')).toBeInTheDocument();
    expect(screen.queryByText('How to Reduce Wrong Orders')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^all$/i }));
    await waitFor(() => expect(cmsApi.listPosts).toHaveBeenLastCalledWith(undefined));
  });

  test('an AI-drafted post is marked in the list', async () => {
    cmsApi.listPosts.mockResolvedValue({
      posts: [{ ...POSTS[0], aiDrafted: true }, POSTS[1]],
      viewer: { canPublish: true },
    });
    renderList();
    expect(await screen.findByText(/ai draft · unverified/i)).toBeInTheDocument();
    expect(screen.getAllByText(/ai draft · unverified/i)).toHaveLength(1);
  });

  test('shows an empty state when there are no posts', async () => {
    cmsApi.listPosts.mockResolvedValue({ posts: [], viewer: { canPublish: true } });
    renderList();
    expect(await screen.findByText(/no posts yet/i)).toBeInTheDocument();
  });
});
