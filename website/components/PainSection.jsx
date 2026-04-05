'use client';
import { motion } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';

const MATRIX_COLS = [
  { words: 'Dead hours\nEmpty cafe\nNo plan\nRevenue lost\n3 PM\nZero traffic\nNo offer', left: '5%', duration: '8s', delay: '0s' },
  { words: 'Wrong order\nPaper chaos\nRefund\nCustomer angry\nGalat order', left: '15%', duration: '12s', delay: '2s' },
  { words: 'Staff left\nMemory gone\nRegular who?\nNo history', left: '28%', duration: '9s', delay: '4s' },
  { words: 'Peak hour\nKitchen jam\nWhat first?\nConfusion', left: '40%', duration: '11s', delay: '1s' },
  { words: 'Paneer expiry\nWaste daily\nNo alerts\nMoney lost', left: '52%', duration: '7s', delay: '3s' },
  { words: 'No upsell\nZero combo\nRevenue leak\nEvery table', left: '65%', duration: '10s', delay: '5s' },
  { words: 'Offers?\nKab?\nKya?\nKoi nahi sochta', left: '78%', duration: '13s', delay: '2s' },
  { words: 'Churn\nLost regular\nNo win-back\nGone forever', left: '90%', duration: '9s', delay: '4s' },
];

const PAINS = [
  { title: 'Dead hours', quote: '"3 PM — cafe is empty. No plan. No offer. Just staring at empty tables."' },
  { title: 'Order chaos', quote: '"Captain writes on paper. Wrong item goes. Customer never comes back."' },
  { title: 'Regulars vanish', quote: '"New staff. Customer history? Gone. Your best customer feels like a stranger."' },
  { title: 'Kitchen panic', quote: '"Rush hour. 12 orders. Nobody knows what to make first. Pure chaos."' },
];

export default function PainSection() {
  return (
    <section className="relative py-40 px-6 overflow-hidden">
      {/* Matrix background */}
      <div className="absolute inset-0 opacity-[0.12] pointer-events-none overflow-hidden">
        {MATRIX_COLS.map((col, i) => (
          <div
            key={i}
            className="absolute top-[-100%] font-mono text-sm text-primary-600 leading-relaxed opacity-60"
            style={{
              left: col.left,
              writingMode: 'vertical-lr',
              animation: `matrixFall ${col.duration} linear infinite`,
              animationDelay: col.delay,
              whiteSpace: 'pre',
            }}
          >
            {col.words}
          </div>
        ))}
      </div>

      {/* Content */}
      <div className="relative z-10 max-w-[900px] mx-auto">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 text-center mb-4">
            Sound familiar?
          </p>
          <h2 className="text-[clamp(32px,5vw,56px)] font-bold tracking-[-1.5px] leading-[1.1] text-center mb-[72px]">
            Every restaurant owner
            <br />
            knows <span className="text-white/20">this feeling.</span>
          </h2>
        </ScrollReveal>

        <div className="grid grid-cols-1 sm:grid-cols-2">
          {PAINS.map((pain, i) => (
            <motion.div
              key={pain.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.5, delay: i * 0.1 }}
              className="group relative p-12 sm:p-[52px_40px] border border-primary-600/[0.08] overflow-hidden transition-all duration-400 cursor-default"
            >
              {/* Hover glow */}
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(234,88,12,0.04),transparent_70%)] opacity-0 group-hover:opacity-100 transition-opacity duration-400" />

              <h3 className="relative text-[22px] font-bold tracking-[-0.5px] mb-2.5">
                <span
                  className="inline-block w-2 h-2 rounded-sm bg-primary-600 mr-3 align-middle"
                  style={{ animation: 'glitchDot 3s infinite' }}
                />
                {pain.title}
              </h3>
              <p className="relative text-[15px] text-white/40 leading-relaxed italic pl-5 border-l-2 border-primary-600/20">
                {pain.quote}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
