'use client';
import { useEffect, useState } from 'react';

/**
 * "Floating browser + phone" hero visual built from REAL app screenshots.
 * The browser frame cross-fades through Menu → KDS → Fast POS; a phone frame
 * floats in front showing the customer scan-to-order PWA. Rotation pauses under
 * prefers-reduced-motion. Images are static assets in /public/screens.
 */
const SHOTS = [
  { src: '/screens/menu.jpg', label: 'Menu' },
  { src: '/screens/kds.jpg', label: 'Kitchen' },
  { src: '/screens/pos.jpg', label: 'Fast POS' },
];

export default function HeroVisual() {
  const [i, setI] = useState(0);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = setInterval(() => setI((p) => (p + 1) % SHOTS.length), 3200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-xl">
      {/* Browser window */}
      <div className="panel-float overflow-hidden rounded-2xl border border-ink/10 bg-paper-raised shadow-[0_40px_120px_-30px_rgba(20,20,15,0.45)]">
        <div className="flex items-center gap-2 border-b border-line bg-paper-soft px-4 py-2.5">
          <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
          <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
          <span className="h-3 w-3 rounded-full bg-[#28c840]" />
          <span className="mx-auto rounded-md bg-paper px-4 py-1 text-xs text-ink-faint">app.restrobomb.com/{SHOTS[i].label.toLowerCase().replace(' ', '')}</span>
        </div>
        <div className="relative aspect-[1564/784] w-full bg-paper">
          {SHOTS.map((s, idx) => (
            <img
              key={s.src}
              src={s.src}
              alt={`RestroBomb ${s.label} — live at Sip & Kush`}
              className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-700 ${idx === i ? 'opacity-100' : 'opacity-0'}`}
              loading={idx === 0 ? 'eager' : 'lazy'}
            />
          ))}
        </div>
      </div>

      {/* Phone in front */}
      <div className="absolute -bottom-10 -left-6 w-[132px] sm:w-[150px] rotate-[-4deg]">
        <div className="overflow-hidden rounded-[2rem] border-[5px] border-ink bg-ink shadow-[0_30px_70px_-20px_rgba(20,20,15,0.55)]">
          <div className="relative aspect-[9/19] bg-paper">
            <img
              src="/screens/pwa-menu.jpg"
              alt="Customer scan-to-order menu on a phone"
              className="absolute inset-0 h-full w-full object-cover object-top"
              loading="lazy"
            />
          </div>
        </div>
      </div>

      {/* rotation dots */}
      <div className="mt-6 flex justify-center gap-1.5">
        {SHOTS.map((s, idx) => (
          <span key={s.src} className={`h-1.5 rounded-full transition-all ${idx === i ? 'w-5 bg-ink' : 'w-1.5 bg-ink/20'}`} />
        ))}
      </div>
    </div>
  );
}
