"use client";

/**
 * Static blurred-image backdrop. Desktop-only.
 *
 * No scroll-linked motion, no useScroll subscription. The browser paints
 * this once when the scene mounts; thereafter it sits at constant opacity
 * + scale + filter. Costs near-zero per scroll frame — purely a one-time
 * paint cost. Restores cinematic atmosphere without the per-frame scroll
 * tax the previous animated version had.
 */
export default function AmbientBackdrop({ src }) {
  if (!src) return null;
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 hidden lg:block overflow-hidden pointer-events-none"
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 w-full h-full object-cover blur-3xl opacity-30 saturate-50 scale-125"
      />
      <div className="absolute inset-0 bg-surface-base/55" />
    </div>
  );
}
