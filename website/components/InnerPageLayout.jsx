'use client';

import Nav from '@/components/Nav';
import Breadcrumbs from '@/components/Breadcrumbs';
import Foot from '@/components/Foot';

export default function InnerPageLayout({ breadcrumbs = [], children }) {
  return (
    <>
      <Nav variant="solid" />
      <Breadcrumbs items={breadcrumbs} />
      {children}
      <Foot variant="full" />
    </>
  );
}
