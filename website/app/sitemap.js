export const dynamic = 'force-static';

import { fetchPublishedPosts } from '../lib/cms.js';
import { siteRoutes, pageRecord } from '../lib/content.js';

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
  // The CMS page registry, carried in the build snapshot. Entries without
  // sitemap hints (@shared) are not URLs. A page an editor marked noindex is
  // left out: listing a URL while telling crawlers not to index it is a
  // contradiction Search Console reports as an error.
  const pages = siteRoutes()
    .filter((r) => r.sitemap && !pageRecord(r.route)?.seo?.noindex)
    .map((r) => {
      const applied = pageRecord(r.route)?.lastAppliedAt;
      return {
        url: `${SITE}${r.route}`,
        lastModified: applied ? new Date(applied) : LAUNCH,
        changeFrequency: r.sitemap.changeFrequency,
        priority: r.sitemap.priority,
        ...withAlternates(r.route),
      };
    });

  // Same fail-loud rule as the blog pages: an unset CMS_BUILD_URL/TOKEN or a
  // failed fetch fails the build instead of shipping a sitemap with no posts.
  const posts = await fetchPublishedPosts();
  const blogEntries = posts
    .filter((post) => !post.noindex)
    .map((post) => {
      const path = `/blog/${post.slug}`;
      return {
        url: `${SITE}${path}`,
        lastModified: post.date ? new Date(post.date) : LAUNCH,
        changeFrequency: 'monthly',
        priority: 0.6,
        ...withAlternates(path),
      };
    });

  return [...pages, ...blogEntries];
}
