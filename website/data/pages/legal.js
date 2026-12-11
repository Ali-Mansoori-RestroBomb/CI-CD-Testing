/**
 * /privacy and /terms in the shape of the "legal" page schema
 * (server/src/cms/pure/schemas/legal.js): what getPage() serves while the
 * routes are on code, and what `seed-site-pages.mjs --wave 1` copies into the
 * CMS. Built from data/legal.js, so the copy keeps one home until the wave's
 * data is deleted after cutover.
 */

import { PRIVACY, TERMS, LEGAL_UPDATED } from '../legal.js';

function legalPage(p) {
  return {
    slug: p.slug,
    title: p.title,
    intro: p.intro,
    updated: LEGAL_UPDATED,
    sections: p.sections.map((s) => ({ h: s.h, p: [...s.p] })),
  };
}

export const PRIVACY_PAGE = legalPage(PRIVACY);
export const TERMS_PAGE = legalPage(TERMS);
