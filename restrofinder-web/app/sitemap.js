import { SEED_COMBOS } from "@/lib/catalog";
import { makeBestSlug } from "@/lib/slug";

export const dynamic = "force-static";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";
console.log(1);

export default function sitemap() {
  const bestPages = SEED_COMBOS.map((c) => ({
    url: `${SITE}/best/${makeBestSlug(c.cuisine, c.area)}`,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  return [
    {
      url: SITE,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 1,
    },
    ...bestPages,
  ];
}
