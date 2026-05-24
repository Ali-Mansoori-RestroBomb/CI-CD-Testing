import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['inventory'];
const url = 'https://restrobomb.com/features/inventory';

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
  alternates: { canonical: url },
  openGraph: {
    title: feature.metaTitle,
    description: feature.metaDescription,
    url,
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: feature.metaTitle,
    description: feature.metaDescription,
  },
};

export default function InventoryPage() {
  return <FeatureDeepDivePage feature={feature} slug="inventory" />;
}
