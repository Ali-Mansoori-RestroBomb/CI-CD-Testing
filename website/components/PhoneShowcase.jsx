'use client';
import { motion } from 'framer-motion';
import Image from 'next/image';

const PHONES = [
  { src: '/screenshots/menu.png', alt: 'QR Menu', delay: 0.2 },
  { src: '/screenshots/waiter.png', alt: 'AI Waiter', delay: 0, elevated: true },
  { src: '/screenshots/order.png', alt: 'Order Tracking', delay: 0.4 },
];

export default function PhoneShowcase() {
  return (
    <div className="relative flex justify-center gap-2 sm:gap-5 px-6 pb-36">
      {/* Glow under phones */}
      <div className="absolute bottom-10 left-1/2 -translate-x-1/2 w-[80%] h-[200px] bg-[radial-gradient(ellipse,rgba(234,88,12,0.06),transparent_70%)] pointer-events-none" />

      {PHONES.map((phone) => (
        <motion.div
          key={phone.alt}
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.8 + phone.delay, ease: 'easeOut' }}
          className={`relative w-[110px] sm:w-[180px] rounded-[20px] sm:rounded-[28px] border-[4px] sm:border-[5px] border-[#1c1c1e] overflow-hidden shadow-[0_40px_80px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-500 hover:-translate-y-2 ${
            phone.elevated ? '-translate-y-6 z-10 sm:w-[200px]' : ''
          }`}
        >
          <Image
            src={phone.src}
            alt={phone.alt}
            width={440}
            height={954}
            className="w-full block"
            priority={phone.elevated}
          />
        </motion.div>
      ))}
    </div>
  );
}
