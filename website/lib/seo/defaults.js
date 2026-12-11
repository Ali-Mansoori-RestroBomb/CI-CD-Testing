/**
 * Each page's SEO as the code ships it. Two jobs:
 *  - the fallback for any field the CMS leaves blank (lib/seo/meta.js);
 *  - the starting values the seed copies into each SitePage's live.seo
 *    (scripts/seed-site-pages.mjs), so editors start from the real text.
 *
 * Plain data, importable by plain Node: .js extensions, no JSON, no JSX.
 * The price and the outlet count are tokens, resolved at build time.
 * No "| RestroBomb" in any title — the root layout template appends it.
 */

import { PLATFORM } from '../../data/platformPages.js';
import { SEGMENTS } from '../../data/segments.js';
import { COMPETITORS } from '../../data/competitors.js';

const fromData = (metaTitle, metaDescription) => ({ metaTitle, metaDescription });

export const SEO_DEFAULTS = {
  '/': {
    metaTitle: 'RestroBomb — One System to Run Your Entire Restaurant',
    metaDescription: 'Billing, QR ordering, kitchen display, live inventory and AI insights — one system for cafes, QSRs and restaurants across India. Live in {outletsLive}+ outlets. Book a demo.',
  },
  '/pricing': {
    metaTitle: 'Pricing — From {priceFrom} a Year, Quoted Per Outlet',
    metaDescription: 'Starts at {priceFrom} a year. Priced per outlet with unlimited devices and staff, no setup fee and no per-order commission. Fifteen minutes and you get one number for the year.',
    ogTitle: 'RestroBomb pricing — from {priceFrom} a year',
    ogDescription: 'Priced per outlet. Unlimited devices and staff, no setup fee, no commission. One number for the year, after fifteen minutes on your actual menu.',
  },
  '/book-demo': {
    metaTitle: 'Book a Demo',
    metaDescription: 'Book a free 15-minute RestroBomb demo for your cafe or restaurant. We’ll take an order by voice while you watch. Same-day callback.',
  },
  '/roi-calculator': {
    metaTitle: 'What Your Current Software Costs You in a Year',
    metaDescription: 'Add up the licence, anything paid up front and any commission, and see the annual figure and the cost per order. Software cost only — nothing about it is estimated.',
    ogTitle: 'What your current software costs you in a year',
    ogDescription: 'The licence, the up-front and the commission, added up on your own numbers. No estimated revenue uplift, because we have not measured one.',
  },
  '/features/qr-ordering': fromData(PLATFORM['qr-ordering'].metaTitle, PLATFORM['qr-ordering'].metaDescription),
  '/features/kitchen-display': fromData(PLATFORM['kitchen-display'].metaTitle, PLATFORM['kitchen-display'].metaDescription),
  '/features/inventory': fromData(PLATFORM.inventory.metaTitle, PLATFORM.inventory.metaDescription),
  '/features/analytics': fromData(PLATFORM.analytics.metaTitle, PLATFORM.analytics.metaDescription),
  '/features/ai-engine': {
    metaTitle: 'The Brain — AI that acts on your restaurant’s own numbers',
    metaDescription: 'Not a reports tab. RestroBomb’s brain reads the database that just billed your table, ranks what it finds by the rupees at stake, and attaches the button. See the twelve skills and exactly what it is allowed to do without asking.',
    ogDescription: 'Twelve skills, a day in the life, and the permission model in full.',
  },
  '/for/cafes': fromData(SEGMENTS.cafes.meta.title, SEGMENTS.cafes.meta.description),
  '/for/restaurants': fromData(SEGMENTS.restaurants.meta.title, SEGMENTS.restaurants.meta.description),
  '/vs/petpooja': fromData(COMPETITORS.petpooja.metaTitle, COMPETITORS.petpooja.metaDescription),
  '/vs/dotpe': fromData(COMPETITORS.dotpe.metaTitle, COMPETITORS.dotpe.metaDescription),
  '/vs/posist': fromData(COMPETITORS.posist.metaTitle, COMPETITORS.posist.metaDescription),
  '/faq': {
    metaTitle: 'Questions — Setup, Price, and What It Actually Does',
    metaDescription: 'How long it takes to go live, what it costs per outlet, what happens when the internet drops, how the kitchen board and inventory work, and how to switch.',
    ogTitle: 'RestroBomb — questions people actually ask',
    ogDescription: 'Setup, price, what happens when the internet drops, how the kitchen board and inventory work, and how switching goes.',
  },
  '/glossary': {
    metaTitle: 'Glossary — KOT, KDS, BOM, Par Level and the Rest',
    metaDescription: 'Plain definitions of the terms restaurant software uses: KOT, KDS, POS, BOM, par level, food cost percentage, variance, AOV, table turnover and more.',
    ogTitle: 'Restaurant glossary — the words the software uses',
    ogDescription: 'Plain definitions of KOT, KDS, POS, BOM, par level, food cost percentage, variance and the rest.',
  },
  '/blog': {
    metaTitle: 'Writing — Restaurant Operations, From People Who Run the Software',
    metaDescription: 'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory that counts itself, and what the numbers are actually telling you.',
    ogTitle: 'RestroBomb — writing on restaurant operations',
    ogDescription: 'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory, and reading your own numbers.',
  },
  '/chotu': {
    metaTitle: 'Chotu — The Restaurant Software You Talk To',
    metaDescription: 'Say “Suno Chotu” and he takes the order. Then he speaks first — into your chef’s ear, by name, and keeps asking until somebody answers. Hear the real voice.',
    ogTitle: 'Chotu — the restaurant software you talk to',
    ogDescription: 'He takes the order, asks the kitchen himself, and never goes quiet. One ticket from the floor to the tandoor and back, in his real voice.',
  },
  '/privacy': {
    metaTitle: 'Privacy — What We Collect, and Whose It Is',
    metaDescription: 'What we collect about you, what we hold on behalf of your restaurant about its diners, who else sees it, how long it is kept, and how to get it back.',
    ogTitle: 'RestroBomb privacy policy',
    ogDescription: 'What we collect, whose data is whose under the DPDP Act, who else sees it, and how long it is kept.',
  },
  '/terms': {
    metaTitle: 'Terms — What We Provide, and What Happens If You Leave',
    metaDescription: 'The agreement between your restaurant and RestroBomb: what we provide, how billing works, what your data is and how to take it with you, and the limits of what we promise.',
    ogTitle: 'RestroBomb terms of service',
    ogDescription: 'What we provide, how billing works, what your data is, and the limits of what we promise.',
  },
};
