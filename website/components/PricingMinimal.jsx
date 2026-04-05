import ScrollReveal from './ui/ScrollReveal';

const TIERS = [
  { name: 'Starter', price: '\u20B9999', featured: false },
  { name: 'Growth', price: '\u20B92,499', featured: true },
  { name: 'Pro', price: '\u20B94,999', featured: false },
];

export default function PricingMinimal() {
  return (
    <section id="pricing" className="bg-[#fafafa] py-32 px-6">
      <div className="max-w-[900px] mx-auto text-center">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 mb-4">
            Pricing
          </p>
          <h2 className="text-[clamp(32px,5vw,48px)] font-bold tracking-[-1.5px] text-[#111] mb-2">
            Simple. No surprises.
          </h2>
          <p className="text-sm text-[#999] mb-14">
            No setup fees. No commissions. Cancel anytime.
          </p>
        </ScrollReveal>

        <div className="grid grid-cols-1 sm:grid-cols-3">
          {TIERS.map((tier) => (
            <ScrollReveal key={tier.name}>
              <div
                className={`py-14 px-8 text-center border border-black/[0.06] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_40px_rgba(0,0,0,0.06)] ${
                  tier.featured
                    ? 'bg-[#111] text-white border-[#111]'
                    : 'bg-white'
                }`}
              >
                <div
                  className={`text-xs font-semibold uppercase tracking-[1.5px] mb-5 ${
                    tier.featured ? 'text-primary-600' : 'text-[#999]'
                  }`}
                >
                  {tier.name}
                </div>
                <div
                  className={`text-[44px] font-bold tracking-[-2px] ${
                    tier.featured ? 'text-white' : 'text-[#111]'
                  }`}
                >
                  {tier.price}
                </div>
                <div className={`text-[13px] mt-1 ${tier.featured ? 'text-white/35' : 'text-[#999]'}`}>
                  /month
                </div>
              </div>
            </ScrollReveal>
          ))}
        </div>

        <p className="mt-8 text-sm text-[#999]">
          Full feature comparison on{' '}
          <a href="/pricing" className="text-primary-600 hover:underline">
            pricing page
          </a>
        </p>
      </div>
    </section>
  );
}
