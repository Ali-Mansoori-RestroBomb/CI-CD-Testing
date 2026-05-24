export const dynamic = 'force-static';

const SITE = 'https://restrobomb.com';
const VIDEOS = [
  {
    id: '01',
    title: 'Friday Night, 9:14 PM — The Door',
    description:
      'The chaotic Friday-night queue at the door of a small Indian restaurant before adopting RestroBomb.',
  },
  {
    id: '02',
    title: 'The Wrong Order',
    description: 'A waiter scribbles an order on paper, the customer gets the wrong dish.',
  },
  {
    id: '03',
    title: 'The Pass on Fire',
    description: 'Kitchen pass during peak service: paper KOTs piling up, chef sweating.',
  },
  {
    id: '06',
    title: 'The KDS Hums',
    description: 'Kitchen display screen with orders flowing through prep states cleanly.',
  },
  {
    id: '08',
    title: 'The Chai',
    description: '11:30 PM closing time: owner sips chai while the dashboard glows quietly.',
  },
];

export async function GET() {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>${SITE}/</loc>
${VIDEOS.map(
  (v) => `    <video:video>
      <video:thumbnail_loc>${SITE}/images/scenes/scene-${v.id}-hero.webp</video:thumbnail_loc>
      <video:title>${v.title}</video:title>
      <video:description>${v.description}</video:description>
      <video:content_loc>${SITE}/videos/scenes/scene-${v.id}.mp4</video:content_loc>
      <video:duration>4</video:duration>
      <video:family_friendly>yes</video:family_friendly>
      <video:requires_subscription>no</video:requires_subscription>
      <video:live>no</video:live>
    </video:video>`,
).join('\n')}
  </url>
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml' },
  });
}
