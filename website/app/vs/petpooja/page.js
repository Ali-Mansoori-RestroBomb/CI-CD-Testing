import { COMPETITORS } from '@/data/competitors';
import ComparisonDeepDive from '@/components/ComparisonDeepDive';

const competitor = COMPETITORS.petpooja;

export const metadata = {
  title: competitor.metaTitle,
  description: competitor.metaDescription,
};

export default function PetpoojaPage() {
  return <ComparisonDeepDive competitor={competitor} />;
}
