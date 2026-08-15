/**
 * Legacy footer — now the site footer. See components/Nav.jsx for why.
 *
 * The old one carried its own link columns, which had already drifted: it
 * listed features that the site footer groups differently and omitted the
 * segment pages entirely. One footer, one set of links, one place to change
 * them.
 *
 * Keeps the old `variant` prop in its signature and ignores it.
 */
import SiteFooter from '@/components/site/Footer';

export default function Foot() {
  return <SiteFooter />;
}
