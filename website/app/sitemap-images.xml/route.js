export const dynamic = 'force-static';

const SITE = 'https://restrobomb.com';
const SCENES = ['01', '02', '03', '04', '05', '06', '07', '08'];

export async function GET() {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>${SITE}/</loc>
${SCENES.map(
  (id) => `    <image:image>
      <image:loc>${SITE}/images/scenes/scene-${id}-hero.webp</image:loc>
      <image:title>Scene ${id} — RestroBomb cinematic still</image:title>
    </image:image>`,
).join('\n')}
    <image:image>
      <image:loc>${SITE}/logo-mark.svg</image:loc>
      <image:title>RestroBomb logo mark</image:title>
    </image:image>
    <image:image>
      <image:loc>${SITE}/logo-wordmark.svg</image:loc>
      <image:title>RestroBomb wordmark</image:title>
    </image:image>
  </url>
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml' },
  });
}
