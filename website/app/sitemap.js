export const dynamic = 'force-static';

import { BLOG_POSTS } from '@/data/blog/posts';

const BASE_URL = 'https://restrobomb.com';

export default function sitemap() {
  const blogPosts = Object.values(BLOG_POSTS).map((post) => ({
    url: `${BASE_URL}/blog/${post.slug}`,
    lastModified: post.date || '2026-04-05',
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  const staticPages = [
    { url: BASE_URL, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${BASE_URL}/pricing`, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE_URL}/roi-calculator`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE_URL}/faq`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE_URL}/blog`, changeFrequency: 'weekly', priority: 0.7 },
    // Comparison pages (high SEO value)
    { url: `${BASE_URL}/vs/petpooja`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${BASE_URL}/vs/dotpe`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${BASE_URL}/vs/posist`, changeFrequency: 'weekly', priority: 0.7 },
    // Feature pages
    { url: `${BASE_URL}/features/qr-ordering`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${BASE_URL}/features/kitchen-display`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${BASE_URL}/features/ai-engine`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${BASE_URL}/features/inventory`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${BASE_URL}/features/analytics`, changeFrequency: 'weekly', priority: 0.6 },
    // Legal
    { url: `${BASE_URL}/privacy`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${BASE_URL}/terms`, changeFrequency: 'monthly', priority: 0.3 },
  ].map((page) => ({ ...page, lastModified: '2026-04-05' }));

  return [...staticPages, ...blogPosts];
}
