import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['analytics'];

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
};

export default function AnalyticsPage() {
  return <FeatureDeepDivePage feature={feature} />;
}
