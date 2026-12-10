/**
 * Marquee — an infinite scrolling ticker band.
 * Two identical halves translate -50% so the loop is seamless.
 * `items` render with a neon star separator; `tone` picks the band colour.
 */
function MarqueeRow({ items, reverse, ariaHidden }) {
  return (
    <div
      className={`flex shrink-0 items-center gap-6 px-3 animate-marquee ${reverse ? "marquee-rev" : ""}`}
      aria-hidden={ariaHidden}
    >
      {items.map((t, i) => (
        <span key={i} className="flex items-center gap-6 whitespace-nowrap">
          <span className="text-sm font-extrabold uppercase tracking-[0.18em] sm:text-base">
            {t}
          </span>
          <span aria-hidden="true" className="text-lg opacity-60">
            ✦
          </span>
        </span>
      ))}
    </div>
  );
}

export default function Marquee({
  items = [],
  tone = "lime", // "lime" | "heat" | "ink"
  reverse = false,
  className = "",
}) {
  const bg =
    tone === "heat"
      ? "linear-gradient(90deg,#FF2E93,#FF7A1A)"
      : tone === "ink"
      ? "var(--color-bg-2)"
      : "var(--color-lime)";
  const fg = tone === "lime" ? "#0A0712" : tone === "heat" ? "#0A0712" : "var(--color-ink)";

  return (
    <div
      className={`relative flex overflow-hidden border-y border-black/10 py-3 ${className}`}
      style={{ background: bg, color: fg }}
      role="marquee"
      aria-label={items.join(", ")}
    >
      <MarqueeRow items={items} reverse={reverse} ariaHidden={false} />
      <MarqueeRow items={items} reverse={reverse} ariaHidden={true} />
    </div>
  );
}
