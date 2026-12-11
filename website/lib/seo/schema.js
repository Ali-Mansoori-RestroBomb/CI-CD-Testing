/**
 * JSON-LD schema builders for SEO/AEO/GEO.
 * Each function returns a plain object ready to be JSON.stringify'd into a
 * <script type="application/ld+json"> tag.
 */

const SITE_URL = "https://restrobomb.com";
const ORG_NAME = "RestroBomb";
// rb-logo-primary.svg's tagline is live text in a custom font (Riope) that
// isn't installed wherever renders this — garbles wherever the font falls
// back. /og.png is a PNG raster of just the monogram+wordmark, no font
// dependency. See scripts/make-og.mjs for how it's generated.
const ORG_LOGO = `${SITE_URL}/og.png`;

export function organizationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: ORG_NAME,
    url: SITE_URL,
    logo: { "@type": "ImageObject", url: ORG_LOGO, width: 1200, height: 630 },
    description:
      "India's restaurant management platform: QR scan-to-order, real-time kitchen display, AI-powered analytics. From ₹6,500 a year, quoted per outlet.",
    areaServed: { "@type": "Country", name: "India" },
    foundingDate: "2025",
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "Sales",
      email: "hello@restrobomb.com",
      areaServed: "IN",
      availableLanguage: ["en", "hi"],
    },
  };
}

export function websiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    url: SITE_URL,
    name: ORG_NAME,
    publisher: { "@id": `${SITE_URL}/#organization` },
    inLanguage: "en-IN",
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${SITE_URL}/blog?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}

export function softwareApplicationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: ORG_NAME,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, iOS, Android",
    description:
      "Restaurant management software for India: QR scan-to-order PWA, real-time kitchen display, inventory, analytics, AI Brain.",
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "INR",
      lowPrice: "999",
      highPrice: "9599",
      offerCount: "10",
    },
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}

export function breadcrumbSchema(crumbs) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: c.url.startsWith("http") ? c.url : `${SITE_URL}${c.url}`,
    })),
  };
}

export function videoObjectSchema({ name, description, thumbnailUrl, contentUrl, duration = "PT4S", uploadDate = "2026-05-24" }) {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name,
    description,
    thumbnailUrl: thumbnailUrl.startsWith("http") ? thumbnailUrl : `${SITE_URL}${thumbnailUrl}`,
    contentUrl: contentUrl.startsWith("http") ? contentUrl : `${SITE_URL}${contentUrl}`,
    uploadDate,
    duration,
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}

export function productSchema({ name, description, image, offers, brand = ORG_NAME }) {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
    description,
    image: image ? (image.startsWith("http") ? image : `${SITE_URL}${image}`) : undefined,
    brand: { "@type": "Brand", name: brand },
    offers,
  };
}

export function offerSchema({ price, name, description, url }) {
  return {
    "@type": "Offer",
    price: String(price),
    priceCurrency: "INR",
    name,
    description,
    url: url ? (url.startsWith("http") ? url : `${SITE_URL}${url}`) : undefined,
    availability: "https://schema.org/InStock",
  };
}

export function faqPageSchema(faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    // Page data uses {q, a}; the homepage's HOME_PAGE.faqs (website/data/pages/home.js) uses {question, answer}.
    // Reading only one of them shipped FAQPage JSON-LD with no text in it.
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question ?? f.q,
      acceptedAnswer: { "@type": "Answer", text: f.answer ?? f.a },
    })),
  };
}

export function howToSchema({ name, description, steps, totalTime = "PT5M" }) {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name,
    description,
    totalTime,
    step: steps.map((s, i) => ({
      "@type": "HowToStep",
      position: i + 1,
      name: s.name,
      text: s.text,
    })),
  };
}

export function blogPostingSchema({ title, description, slug, datePublished, dateModified, author, image }) {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: title,
    description,
    datePublished,
    dateModified: dateModified || datePublished,
    author: { "@type": "Person", name: author || "RestroBomb Team" },
    publisher: {
      "@type": "Organization",
      name: ORG_NAME,
      logo: { "@type": "ImageObject", url: ORG_LOGO },
    },
    image: image ? (image.startsWith("http") ? image : `${SITE_URL}${image}`) : `${SITE_URL}/og.png`,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${SITE_URL}/blog/${slug}` },
  };
}

export function articleSchema({ title, description, url, datePublished, dateModified, author, image }) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    description,
    datePublished,
    dateModified: dateModified || datePublished,
    author: { "@type": "Person", name: author || "RestroBomb Team" },
    publisher: { "@id": `${SITE_URL}/#organization` },
    image: image ? (image.startsWith("http") ? image : `${SITE_URL}${image}`) : `${SITE_URL}/og.png`,
    mainEntityOfPage: { "@type": "WebPage", "@id": url.startsWith("http") ? url : `${SITE_URL}${url}` },
  };
}

export function definedTermSetSchema({ name, description, terms }) {
  return {
    "@context": "https://schema.org",
    "@type": "DefinedTermSet",
    name,
    description,
    hasDefinedTerm: terms.map((t) => ({
      "@type": "DefinedTerm",
      name: t.term,
      description: t.definition,
      url: t.url ? (t.url.startsWith("http") ? t.url : `${SITE_URL}${t.url}`) : undefined,
    })),
  };
}

export function personSchema({ name, url, image }) {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name,
    url,
    image,
  };
}

/**
 * Helper: render a schema object as a JSON-LD script tag in JSX.
 * Pass to dangerouslySetInnerHTML.
 */
export function jsonLd(obj) {
  return { __html: JSON.stringify(obj) };
}
