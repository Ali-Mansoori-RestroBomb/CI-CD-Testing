'use client';

import Link from 'next/link';
import StructuredData from '@/components/StructuredData';

export default function Breadcrumbs({ items = [] }) {
  const allItems = [{ label: 'Home', href: '/' }, ...items];

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: allItems.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.label,
      ...(item.href ? { item: `https://restrobomb.com${item.href}` } : {}),
    })),
  };

  return (
    <>
      <StructuredData data={jsonLd} />
      <nav aria-label="Breadcrumb" className="mx-auto max-w-7xl px-5 sm:px-6 py-4">
        <ol className="flex items-center gap-1.5 text-sm text-gray-500">
          {allItems.map((item, index) => {
            const isLast = index === allItems.length - 1;
            return (
              <li key={index} className="flex items-center gap-1.5">
                {index > 0 && (
                  <span className="text-gray-300" aria-hidden="true">&gt;</span>
                )}
                {isLast || !item.href ? (
                  <span className="text-gray-900 font-medium">{item.label}</span>
                ) : (
                  <Link href={item.href} className="hover:text-primary-600 transition-colors">
                    {item.label}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </>
  );
}
