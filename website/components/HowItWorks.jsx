'use client';
import { motion } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import { useSegment } from '../context/SegmentContext';

const STEPS_QSR = [
  {
    num: '01',
    title: 'Customer opens the menu on their phone',
    desc: 'Scan the QR at the table or counter. No app download — the menu opens instantly in the browser.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
      </svg>
    ),
  },
  {
    num: '02',
    title: 'They place their order instantly',
    desc: 'No waiting for staff. Browse, add items, add modifiers. Order goes in without a queue.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
      </svg>
    ),
  },
  {
    num: '03',
    title: 'Smart upsell suggests add-ons',
    desc: 'AI suggests drinks, combos, and add-ons at checkout. 15–30% higher order value without staff saying a word.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
      </svg>
    ),
  },
  {
    num: '04',
    title: 'Orders go directly to the kitchen',
    desc: 'Kitchen display shows every order in real time. No mishearing, no relay errors. Mark ready when done.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    num: '05',
    title: 'Owner gets real-time insights',
    desc: 'Track orders, performance, and customer trends in one dashboard. Run your café smarter.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5c0 .621.504 1.125 1.125 1.125h1.5m-1.5 0h-1.5m1.5 0c0 .621.504 1.125 1.125 1.125m1.5-1.5h-1.5m0 0h-1.5c-.621 0-1.125.504-1.125 1.125M20.25 3h-1.5m0 0h-1.5c.621 0 1.125.504 1.125 1.125M20.25 3v11.25c0 .621-.504 1.125-1.125 1.125h-1.5M16.5 3h-1.5m0 0h-1.5c.621 0 1.125.504 1.125 1.125M16.5 3v11.25c0 .621-.504 1.125-1.125 1.125m-1.5-1.5h1.5m0 0h1.5c.621 0 1.125.504 1.125 1.125m0 0v-1.5m0 1.125c0 .621-.504 1.125-1.125 1.125" />
      </svg>
    ),
  },
];

const STEPS_RESTAURANT = [
  {
    num: '01',
    title: 'Set Up Your Menu & Tables',
    desc: 'Add your menu items, set prices, configure tables from the owner dashboard. Takes less than 2 minutes.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
      </svg>
    ),
  },
  {
    num: '02',
    title: 'Print QR Codes',
    desc: 'Download unique QR codes for each table. Print and place them. Each QR links directly to that table\'s session.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 14.625v2.625m3.375-2.625v2.625M16.875 20.25h-3.375v-3.375" />
      </svg>
    ),
  },
  {
    num: '03',
    title: 'Customers Scan & Order',
    desc: 'Customers scan the QR, see your menu, place orders. Kitchen gets them instantly. You focus on what matters — great food.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3" />
      </svg>
    ),
  },
  {
    num: '04',
    title: 'Smart upsell increases order value',
    desc: 'AI suggests add-ons, combos, and drinks at checkout. Higher AOV without staff having to remember.',
    icon: (
      <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
      </svg>
    ),
  },
];

const container = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.2 } },
};

const item = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: 'easeOut' } },
};

export default function HowItWorks() {
  const { isQSR } = useSegment();
  const STEPS = isQSR ? STEPS_QSR : STEPS_RESTAURANT;
  return (
    <section id="how-it-works" className="bg-white py-32 md:py-40">
      <div className="mx-auto max-w-6xl px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-600">
            How it works
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl">
            {isQSR ? 'Simple for customers. Powerful for café owners.' : 'Up and Running in Minutes'}
          </h2>
          <p className="mx-auto mb-16 max-w-2xl text-center text-gray-500">
            {isQSR ? 'Five steps to smarter service. Order, upsell, kitchen, insights — no app, no hardware.' : 'No complex setup. No training. No hardware. Four simple steps.'}
          </p>
        </ScrollReveal>

        <motion.div
          variants={container}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: '-100px' }}
          className={`grid gap-8 ${STEPS.length >= 4 ? 'md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5' : 'md:grid-cols-3'}`}
        >
          {STEPS.map((step, i) => (
            <motion.div key={i} variants={item} className="relative text-center">
              {/* Connector line (desktop) */}
              {i < STEPS.length - 1 && (
                <div className="absolute top-12 left-[60%] hidden h-0.5 w-[80%] bg-gradient-to-r from-primary-200 to-primary-100 md:block" />
              )}

              <div className="relative mx-auto mb-6 flex h-24 w-24 items-center justify-center">
                <div className="absolute inset-0 rounded-2xl bg-primary-50" />
                <div className="relative text-primary-600">{step.icon}</div>
              </div>

              <span className="mb-2 block text-4xl font-black text-primary-600/20">{step.num}</span>
              <h3 className="mb-3 text-xl font-bold text-gray-900">{step.title}</h3>
              <p className="text-gray-500 leading-relaxed">{step.desc}</p>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
