import SiteNav from '@/components/site/Nav';
import SiteFooter from '@/components/site/Footer';
import MeshBackdrop from '@/components/site/MeshBackdrop';
import Breadcrumbs from '@/components/Breadcrumbs';

/**
 * The shell every inner page shares.
 *
 * Now the same shell the homepage uses: dark ground, mesh backdrop, floating
 * glass header, one footer. It used to render a fixed light bar and a
 * different footer, which is why the site read as two sites stitched together.
 *
 * No `overflow-hidden` on the wrapper — it would become the sticky header's
 * containing scroller and the nav would stop pinning. Same warning as the
 * homepage and globals.css.
 */
export default function InnerPageLayout({ breadcrumbs = [], children }) {
  return (
    /* `rb-legacy` maps the light theme's tokens onto the dark ground — see the
       bridge block in globals.css. Drop the class from a page's shell the
       moment that page is properly rewritten. */
    <main className="rb-legacy relative bg-void text-hi">
      <MeshBackdrop />
      <SiteNav />
      <div className="relative z-10">
        <Breadcrumbs items={breadcrumbs} />
        {children}
      </div>
      <SiteFooter />
    </main>
  );
}
