import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogEditorPage from '../BlogEditorPage.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

const PREVIEW_URL = 'https://preview.restrobomb.com/blog/wrong-orders';
const post = (status) => ({
  _id: 'p1', slug: 'wrong-orders', title: 'How to Reduce Wrong Orders', metaTitle: 'Wrong orders', metaDescription: 'Fewer mistakes.',
  body: 'Words.', category: 'Operations', date: '2026-03-10', keywords: [], relatedSlugs: [], heroImage: '', status,
});

function renderEditor(status) {
  cmsApi.getPost.mockResolvedValue({ post: post(status), viewer: { canPublish: false }, previewUrl: PREVIEW_URL });
  return render(
    <MemoryRouter initialEntries={['/superadmin/blog/p1']}>
      <Routes>
        <Route path="/superadmin/blog/:id" element={<BlogEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('BlogEditorPage — preview link', () => {
  beforeEach(() => vi.resetAllMocks());

  test('a post in review links to itself on the preview site', async () => {
    renderEditor('in_review');
    expect(await screen.findByRole('link', { name: PREVIEW_URL })).toHaveAttribute('href', PREVIEW_URL);
  });

  test('a draft has no preview link — it is not on the preview site', async () => {
    renderEditor('draft');
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(screen.queryByRole('link', { name: PREVIEW_URL })).toBeNull();
  });
});
