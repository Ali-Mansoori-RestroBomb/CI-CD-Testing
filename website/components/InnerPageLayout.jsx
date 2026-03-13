'use client';

import Navbar from '@/components/Navbar';
import Breadcrumbs from '@/components/Breadcrumbs';
import Footer from '@/components/Footer';

export default function InnerPageLayout({ breadcrumbs = [], children }) {
  return (
    <>
      <Navbar />
      <Breadcrumbs items={breadcrumbs} />
      {children}
      <Footer />
    </>
  );
}
