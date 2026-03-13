import { COMPETITORS } from '@/data/competitors';
import ComparisonDeepDive from '@/components/ComparisonDeepDive';

const competitor = COMPETITORS.posist;

export const metadata = {
  title: competitor.metaTitle,
  description: competitor.metaDescription,
};

export default function PosistPage() {
  return <ComparisonDeepDive competitor={competitor} />;
}
