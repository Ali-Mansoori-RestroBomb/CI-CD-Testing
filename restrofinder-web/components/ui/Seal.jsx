/**
 * Seal — RestroFinder's signature brand motif.
 *
 * A wax-seal / rubber-stamp badge that reads "NO PAID PLACEMENT" around the ring
 * with "₹0 / TO RANK" at the center. It's the one un-fakeable, recurring mark that
 * makes the whole site feel like a point of view rather than a template.
 *
 * Server component (no hooks). When more than one Seal renders on a page, pass a
 * distinct `id` so the circular-text <path> definitions never collide.
 */
export default function Seal({ size = 132, id = "seal", className = "", style = {} }) {
  const gold = "var(--color-amber)";
  return (
    <svg
      role="img"
      aria-label="No paid placement — zero rupees to rank"
      width={size}
      height={size}
      viewBox="0 0 200 200"
      className={className}
      style={style}
    >
      <defs>
        {/* Full circle for the circular text to ride on (radius 82, centered) */}
        <path
          id={`${id}-ring`}
          d="M100,100 m -82,0 a 82,82 0 1,1 164,0 a 82,82 0 1,1 -164,0"
          fill="none"
        />
      </defs>

      {/* Scalloped outer edge — the wax-seal silhouette */}
      <circle cx="100" cy="100" r="95" fill="none" stroke={gold} strokeWidth="1" opacity="0.45" />
      <circle cx="100" cy="100" r="90" fill="none" stroke={gold} strokeWidth="2.5" />
      <circle cx="100" cy="100" r="70" fill="none" stroke={gold} strokeWidth="1" opacity="0.55" />

      {/* Circular stamp text */}
      <text
        fill={gold}
        style={{
          fontFamily: "var(--font-sans)",
          fontSize: "13px",
          fontWeight: 700,
          letterSpacing: "3.1px",
          textTransform: "uppercase",
        }}
      >
        <textPath href={`#${id}-ring`} startOffset="0%">
          No paid placement · Honest by design ·
        </textPath>
      </text>

      {/* Top + bottom stars marking the seam */}
      <text x="100" y="34" textAnchor="middle" fill={gold} style={{ fontSize: "13px" }}>
        ✦
      </text>

      {/* Center mark */}
      <text
        x="100"
        y="104"
        textAnchor="middle"
        fill={gold}
        style={{ fontFamily: "var(--font-serif)", fontSize: "46px", fontWeight: 700 }}
      >
        ₹0
      </text>
      <text
        x="100"
        y="126"
        textAnchor="middle"
        fill={gold}
        style={{
          fontFamily: "var(--font-sans)",
          fontSize: "10px",
          fontWeight: 700,
          letterSpacing: "2.5px",
        }}
      >
        TO RANK
      </text>
    </svg>
  );
}
