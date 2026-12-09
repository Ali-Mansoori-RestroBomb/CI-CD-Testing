// Pure JSON-LD builders (no React). Static, build-time safe.
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export function organizationLd() {
  return { "@context": "https://schema.org", "@type": "Organization", name: "RestroFinder",
    url: SITE, description: "Mumbai's honest restaurant finder — ranked by genuine love, never paid placement.",
    parentOrganization: { "@type": "Organization", name: "RestroBomb", url: "https://restrobomb.com" } };
}
export function websiteLd(site = SITE) {
  return { "@context": "https://schema.org", "@type": "WebSite", name: "RestroFinder", url: site,
    potentialAction: { "@type": "SearchAction", target: `${site}/search?q={query}`, "query-input": "required name=query" } };
}
export function faqPageLd(items) {
  return { "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })) };
}
export function howToLd(name, steps) {
  return { "@context": "https://schema.org", "@type": "HowTo", name,
    step: steps.map((s, idx) => ({ "@type": "HowToStep", position: idx + 1, name: s.t, text: s.d })) };
}
export function itemListLd(restaurants) {
  return { "@context": "https://schema.org", "@type": "ItemList",
    itemListElement: restaurants.map((r, idx) => ({ "@type": "ListItem", position: idx + 1,
      item: { "@type": "Restaurant", name: r.name, address: { "@type": "PostalAddress", addressLocality: r.area, addressRegion: "Mumbai" },
        ...(r.rating ? { aggregateRating: { "@type": "AggregateRating", ratingValue: r.rating } } : {}) } })) };
}
