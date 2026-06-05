export const dynamic = "force-static";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export default function robots() {
  return {
    rules: [{ userAgent: "*", allow: "/" }],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
