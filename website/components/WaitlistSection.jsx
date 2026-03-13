'use client';
import { motion } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import WaitlistDemo from './ui/WaitlistDemo';

const HIGHLIGHTS = [
  {
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    title: 'Smart ETA',
    desc: 'AI-powered wait estimates that learn from your restaurant\'s actual table turnover history.',
  },
  {
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
      </svg>
    ),
    title: 'Instant Alerts',
    desc: 'Push notifications when they\'re 3rd in line and when their table is ready. No more missed calls.',
  },
  {
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 14.625v2.625m3.375-2.625v2.625M16.875 20.25h-3.375v-3.375" />
      </svg>
    ),
    title: 'Counter QR',
    desc: 'Print a QR code for your entrance. Walk-ins scan and join the queue themselves — zero staff effort.',
  },
  {
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
      </svg>
    ),
    title: 'Auto Seat Suggestions',
    desc: 'AI matches party sizes to available tables and merged groups. One tap to seat — done.',
  },
];

export default function WaitlistSection() {
  return (
    <section className="relative bg-white py-24 md:py-32 overflow-hidden">
      <div className="relative mx-auto max-w-7xl px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-500">
            Waitlist Management
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl">
            No More <span className="text-primary-600">Walk-Aways</span>
          </h2>
          <p className="mx-auto mb-16 max-w-2xl text-center text-gray-500">
            Customers scan a QR at the entrance, add their name, and see their live position with an AI-estimated wait time.
            They get notified the moment their table is ready.
          </p>
        </ScrollReveal>

        <div className="grid items-center gap-16 lg:grid-cols-2">
          {/* Left: Interactive demo */}
          <ScrollReveal direction="left">
            <div className="relative">
              <WaitlistDemo />
            </div>
          </ScrollReveal>

          {/* Right: Feature highlights */}
          <div className="space-y-6">
            {HIGHLIGHTS.map((h, i) => (
              <ScrollReveal key={i} delay={i * 0.1} direction="right">
                <div className="group flex gap-4 rounded-2xl bg-[var(--color-surface)] p-6 transition-all hover:bg-gray-100">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600 group-hover:bg-primary-100 transition-colors">
                    {h.icon}
                  </div>
                  <div>
                    <h4 className="mb-1 text-base font-semibold text-gray-900">{h.title}</h4>
                    <p className="text-sm text-gray-500 leading-relaxed">{h.desc}</p>
                  </div>
                </div>
              </ScrollReveal>
            ))}

            {/* Before / After mini comparison */}
            <ScrollReveal delay={0.5} direction="right">
              <div className="mt-4 grid grid-cols-2 gap-4">
                <div className="rounded-xl bg-red-50 p-4 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wider text-red-600/80 mb-2">Before</p>
                  <p className="text-2xl font-bold text-red-600">~40%</p>
                  <p className="text-xs text-gray-500 mt-1">customers leave during peak wait</p>
                </div>
                <div className="rounded-xl bg-green-50 p-4 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wider text-green-600/80 mb-2">After</p>
                  <p className="text-2xl font-bold text-green-600">~95%</p>
                  <p className="text-xs text-gray-500 mt-1">retention with estimated wait times</p>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </div>
      </div>
    </section>
  );
}
