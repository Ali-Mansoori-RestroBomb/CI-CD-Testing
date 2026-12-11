'use client';

import { useState } from 'react';
import Image from 'next/image';
import manifest from '../../public/frames/manifest.json';

/**
 * Alternatives, not a journey.
 *
 * FrameSequence tells a story in order and advances on a timer, which is right
 * for "scan, add, pay, done" and wrong for "here are three ways the same board
 * can be arranged". Nothing here auto-advances: three ways to lay out a
 * kitchen board is a choice the reader makes, so it waits for them.
 *
 * Frames are shown as captured — never recoloured or tinted to match the dark
 * page. A darkened screenshot is no longer a screenshot of the product.
 */
export default function FrameTabs({ tabs }) {
  const [i, setI] = useState(0);
  const active = tabs[i];
  const frame = manifest.frames[active.frame];
  if (!frame) return null;

  return (
    <div>
      <div role="tablist" aria-label="Kitchen board views" className="flex flex-wrap gap-2">
        {tabs.map((t, n) => (
          <button
            key={t.frame}
            type="button"
            role="tab"
            aria-selected={n === i}
            onClick={() => setI(n)}
            className={`rounded-full border px-4 py-2 text-[13px] font-medium transition-colors ${
              n === i
                ? 'border-ember/45 bg-ember/[.10] text-hi'
                : 'border-glassline text-mid hover:border-white/25 hover:text-hi'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rb-stage mt-5 overflow-hidden rounded-2xl border border-glassline bg-ink shadow-2xl">
        {/* Keyed so switching re-runs the arrival rather than swapping in
            place — the point is that the board is now laid out differently. */}
        <Image
          key={active.frame}
          src={frame.src}
          alt={frame.alt}
          width={frame.width}
          height={frame.height}
          loading="lazy"
          sizes="(max-width: 1040px) 92vw, 1040px"
          className="rb-plane rb-enter-fade w-full"
        />
      </div>

      <p className="mt-4 text-center text-[13.5px] text-mid" aria-live="polite">{active.line}</p>
    </div>
  );
}
