export const dynamic = "force-static";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export default function sitemap() {
  return [
    {
      url: SITE,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
  // Programmatic /best/[slug] pages are appended in Task 7.
}
