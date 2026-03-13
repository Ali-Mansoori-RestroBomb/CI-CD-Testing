import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['inventory'];

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
};

export default function InventoryPage() {
  return <FeatureDeepDivePage feature={feature} />;
}
