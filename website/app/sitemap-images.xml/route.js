import manifest from '../../public/frames/manifest.json';

export const dynamic = 'force-static';

const SITE = 'https://restrobomb.com';

/**
 * The images the homepage actually renders.
 *
 * This used to advertise eight `scene-NN-hero.webp` stills that no page has
 * ever rendered — the files exist on disk, but nothing links them, so Google
 * was being pointed at orphans. Building the list from the frame manifest
 * means it cannot drift again: the same file that tells FrameSequence what to
 * show tells the sitemap what to declare, and each entry carries the frame's
 * real alt text as its title.
 */
export async function GET() {
  const frames = Object.values(manifest.frames);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>${SITE}/</loc>
${frames
  .map(
    (f) => `    <image:image>
      <image:loc>${SITE}${f.src}</image:loc>
      <image:title>${escapeXml(f.caption)}</image:title>
      <image:caption>${escapeXml(f.alt)}</image:caption>
    </image:image>`,
  )
  .join('\n')}
    <image:image>
      <image:loc>${SITE}/rb-mark.svg</image:loc>
      <image:title>RestroBomb logo mark</image:title>
    </image:image>
  </url>
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml' },
  });
}

/** Captions carry curly quotes and em dashes; ampersands would break the XML. */
function escapeXml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
