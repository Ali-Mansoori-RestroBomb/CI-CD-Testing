export const metadata = {
  title: 'Pricing — Restaurant Software From ₹999/mo | RestroBomb',
  description:
    'Transparent flat pricing for Indian restaurants. Café from ₹999, restaurant from ₹1,799, cloud kitchen from ₹1,499 per month. No setup fees, no commission, cancel anytime.',
  alternates: { canonical: 'https://restrobomb.com/pricing' },
  openGraph: {
    title: 'RestroBomb Pricing — Café from ₹999/mo, Restaurant from ₹1,799/mo',
    description:
      'Flat monthly pricing for Indian cafés, restaurants and cloud kitchens. QR ordering, KDS, AI Brain — included. No commission, no lock-in.',
    url: 'https://restrobomb.com/pricing',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb Pricing — Café from ₹999/mo, Restaurant from ₹1,799/mo',
    description:
      'Flat monthly pricing. QR ordering, KDS, AI Brain included. No commission, no lock-in.',
  },
};

export default function PricingLayout({ children }) {
  return children;
}
