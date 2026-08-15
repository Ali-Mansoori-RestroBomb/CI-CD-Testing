/**
 * Legacy nav — now the site nav.
 *
 * Half the site rendered `components/site/Nav.jsx` (the floating glass pill on
 * the dark system) and half rendered a fixed light bar with its own link set,
 * its own CTA and its own idea of what the product is called. Two headers on
 * one site reads as two sites.
 *
 * Rather than update every legacy page's import, this file forwards to the one
 * real header. It keeps the old `variant` prop in its signature and ignores
 * it: the site header has one appearance, and pages that used to ask for
 * "solid" or "transparent" no longer get a say.
 *
 * Delete this shim once no page imports `@/components/Nav`.
 */
import SiteNav from '@/components/site/Nav';

export default function Nav() {
  return <SiteNav />;
}
