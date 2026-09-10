export const dynamic = 'force-static';

import { fetchPublishedPosts } from '../lib/cms.js';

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

export default async function sitemap() {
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

  // fetchPublishedPosts() only ever returns published posts — an unpublished
  // one has no route ([slug]/page.js only generates published slugs) — so
  // nothing here needs to filter that out itself. This also means the
  // sitemap follows the same fail-loud rule as the blog pages: an unset
  // CMS_BUILD_URL/CMS_BUILD_TOKEN or a failed fetch fails the build instead
  // of publishing a sitemap with no posts in it.
  const posts = await fetchPublishedPosts();
  const blogEntries = posts.map((post) => {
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
