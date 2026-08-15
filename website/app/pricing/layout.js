export const metadata = {
  // No "| RestroBomb" — the root layout's title template appends it.
  title: 'Pricing — Published in Full, From ₹999 a Month',
  description:
    'Every plan and every price, per outlet, monthly, no lock-in. Cafe and QSR from ₹999, cloud kitchen from ₹1,499, restaurant from ₹1,799. No setup fee, no commission.',
  alternates: { canonical: 'https://restrobomb.com/pricing' },
  openGraph: {
    title: 'RestroBomb pricing — from ₹999 a month, per outlet',
    description:
      'Every plan and every price published. Cafe, QSR, cloud kitchen and restaurant. Monthly, no lock-in, no setup fee, no commission.',
    url: 'https://restrobomb.com/pricing',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb pricing — from ₹999 a month, per outlet',
    description: 'Every plan and every price published. Monthly, no lock-in, no setup fee, no commission.',
  },
};

export default function PricingLayout({ children }) {
  return children;
}
