import { FEATURE_PAGES } from '@/data/featurePages';
import FeatureDeepDivePage from '@/components/FeatureDeepDivePage';

const feature = FEATURE_PAGES['qr-ordering'];

export const metadata = {
  title: feature.metaTitle,
  description: feature.metaDescription,
};

export default function QrOrderingPage() {
  return <FeatureDeepDivePage feature={feature} />;
}
