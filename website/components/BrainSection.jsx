'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Image from 'next/image';
import ScrollReveal from './ui/ScrollReveal';

const STEPS = [
  {
    num: '01',
    label: 'Daily Pulse',
    title: 'Your morning briefing.',
    desc: '3 lines on WhatsApp at 6 AM. Revenue, best seller, one alert. Every morning, before you even open the shutter.',
    img: '/screenshots/dashboard.png',
  },
  {
    num: '02',
    label: 'Dead Hour Rescue',
    title: 'Empty cafe? Not anymore.',
    desc: 'Brain detects dead hours. Auto-generates an offer. Sends WhatsApp to your customers. You do nothing. They walk in.',
    img: '/screenshots/waiter.png',
  },
  {
    num: '03',
    label: 'Customer Memory',
    title: "Staff changes. Memory doesn\u2019t.",
    desc: "Every regular\u2019s favourite dish, last visit, allergies \u2014 remembered forever. Not in the waiter\u2019s head. In the brain.",
    img: '/screenshots/menu.png',
  },
  {
    num: '04',
    label: 'Churn Recovery',
    title: 'Your regular stopped coming.',
    desc: "Brain detects the pattern. Win-back message sent automatically. You didn\u2019t even notice they were gone.",
    img: '/screenshots/order.png',
  },
];

export default function BrainSection() {
  const [activeIdx, setActiveIdx] = useState(0);
  const stepRefs = useRef([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.dataset.idx);
            setActiveIdx(idx);
          }
        });
      },
      { rootMargin: '-40% 0px -40% 0px', threshold: 0 }
    );

    stepRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  return (
    <section id="brain" className="bg-[#fafafa]">
      {/* Header */}
      <div className="text-center pt-32 pb-20 px-6">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 mb-4">
            Meet the Brain
          </p>
          <h2 className="text-[clamp(32px,5vw,56px)] font-bold tracking-[-1.5px] leading-[1.1] text-[#111]">
            It detects. It decides.
            <br />
            <span className="text-black/15">It acts.</span>
          </h2>
        </ScrollReveal>
      </div>

      {/* Parallax scroll */}
      <div className="max-w-[1100px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-2 gap-20">
        {/* Left: scroll steps */}
        <div className="pb-48">
          {STEPS.map((step, i) => (
            <div
              key={step.num}
              ref={(el) => (stepRefs.current[i] = el)}
              data-idx={i}
              className="min-h-[70vh] flex items-center"
            >
              <div
                className={`transition-all duration-600 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  activeIdx === i
                    ? 'opacity-100 translate-y-0'
                    : 'opacity-[0.2] translate-y-5'
                }`}
              >
                <p className="text-[11px] font-bold text-primary-600 tracking-[1.5px] uppercase mb-3">
                  {step.num} — {step.label}
                </p>
                <h3 className="text-[28px] font-bold tracking-[-0.8px] text-[#111] mb-2">
                  {step.title}
                </h3>
                <p className="text-base text-[#888] leading-relaxed max-w-[360px]">
                  {step.desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Right: sticky phone */}
        <div className="hidden lg:flex sticky top-1/2 -translate-y-1/2 h-fit justify-center items-center py-10">
          <div className="w-[260px] rounded-[32px] border-[6px] border-[#e0e0e0] overflow-hidden shadow-[0_40px_80px_rgba(0,0,0,0.1)] bg-white relative aspect-[9/19.5]">
            {STEPS.map((step, i) => (
              <Image
                key={step.num}
                src={step.img}
                alt={step.label}
                fill
                className={`object-cover object-top transition-opacity duration-500 ${
                  activeIdx === i ? 'opacity-100' : 'opacity-0'
                }`}
                sizes="260px"
                priority={i === 0}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
