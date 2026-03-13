import InnerPageLayout from '@/components/InnerPageLayout';
import RoiCalculator from '@/components/RoiCalculator';

export const metadata = {
  title: 'ROI Calculator — How Much Can Your Restaurant Save with RestroBomb?',
  description: 'Calculate your restaurant\'s ROI with RestroBomb. See how much you save on order errors, staff costs, and POS fees. Compare vs Petpooja and other POS systems.',
};

export default function RoiCalculatorPage() {
  return (
    <InnerPageLayout breadcrumbs={[{ label: 'ROI Calculator' }]}>
      <RoiCalculator />
    </InnerPageLayout>
  );
}
