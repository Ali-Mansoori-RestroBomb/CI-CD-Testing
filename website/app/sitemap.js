export const dynamic = 'force-static';

import { BLOG_POSTS } from '@/data/blog/posts';

const SITE = 'https://restrobomb.com';
const LAUNCH = new Date('2026-05-24');

const withAlternates = (path) => ({
  alternates: {
    languages: {
      en: `${SITE}${path}`,
      'en-IN': `${SITE}${path}`,
    },
  },
});

export default function sitemap() {
  const staticRoutes = [
    { path: '/', priority: 1.0, changeFrequency: 'weekly' },
    { path: '/pricing', priority: 0.9, changeFrequency: 'weekly' },
    { path: '/faq', priority: 0.7, changeFrequency: 'monthly' },
    { path: '/roi-calculator', priority: 0.6, changeFrequency: 'monthly' },
    { path: '/glossary', priority: 0.6, changeFrequency: 'monthly' },
    { path: '/features/qr-ordering', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/features/kitchen-display', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/features/ai-engine', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/features/inventory', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/features/analytics', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/for/cafes', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/for/restaurants', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/vs/petpooja', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/vs/dotpe', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/vs/posist', priority: 0.8, changeFrequency: 'monthly' },
    { path: '/blog', priority: 0.7, changeFrequency: 'weekly' },
    { path: '/privacy', priority: 0.3, changeFrequency: 'yearly' },
    { path: '/terms', priority: 0.3, changeFrequency: 'yearly' },
  ];

  // Drafts have no route — [slug]/page.js does not generate them — so listing
  // one here is submitting a 404 to Google.
  const blogEntries = Object.values(BLOG_POSTS).filter((p) => !p.draft).map((post) => {
    const path = `/blog/${post.slug}`;
    return {
      url: `${SITE}${path}`,
      lastModified: post.date ? new Date(post.date) : LAUNCH,
      changeFrequency: 'monthly',
      priority: 0.6,
      ...withAlternates(path),
    };
  });

  return [
    ...staticRoutes.map((r) => ({
      url: `${SITE}${r.path}`,
      lastModified: LAUNCH,
      changeFrequency: r.changeFrequency,
      priority: r.priority,
      ...withAlternates(r.path),
    })),
    ...blogEntries,
  ];
}
