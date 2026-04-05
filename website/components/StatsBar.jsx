import ScrollReveal from './ui/ScrollReveal';

const STATS = [
  { num: '5 min', label: 'to go live' },
  { num: '0', label: 'app downloads' },
  { num: '30%', label: 'higher AOV' },
];

export default function StatsBar() {
  return (
    <div className="bg-[#fafafa] border-y border-black/[0.06]">
      <div className="flex flex-col sm:flex-row justify-center items-center gap-12 sm:gap-24 py-20 sm:py-24 px-6">
        {STATS.map((stat) => (
          <ScrollReveal key={stat.label}>
            <div className="text-center">
              <div className="text-[56px] font-bold tracking-[-3px] text-[#111] leading-none">
                {stat.num}
              </div>
              <div className="text-[13px] text-[#999] mt-1">{stat.label}</div>
            </div>
          </ScrollReveal>
        ))}
      </div>
    </div>
  );
}
