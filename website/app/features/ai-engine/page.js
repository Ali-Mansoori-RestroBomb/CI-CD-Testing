import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['ai-engine'];

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
};

export default function AiEnginePage() {
  return <FeatureDeepDivePage feature={feature} />;
}
