import { COMPETITORS } from '@/data/competitors';
import ComparisonDeepDive from '@/components/ComparisonDeepDive';

const competitor = COMPETITORS.dotpe;

export const metadata = {
  title: competitor.metaTitle,
  description: competitor.metaDescription,
};

export default function DotpePage() {
  return <ComparisonDeepDive competitor={competitor} />;
}
