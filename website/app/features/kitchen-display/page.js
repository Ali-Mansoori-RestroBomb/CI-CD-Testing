import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['kitchen-display'];

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
};

export default function KitchenDisplayPage() {
  return <FeatureDeepDivePage feature={feature} />;
}
