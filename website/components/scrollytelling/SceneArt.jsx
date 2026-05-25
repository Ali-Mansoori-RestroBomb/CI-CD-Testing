"use client";

import { motion, useTransform } from "framer-motion";

/**
 * Per-scene signature SVG motif. One of 8 types, picked via `type` prop.
 * Receives scrollYProgress from parent PinnedScene (one shared subscriber).
 *
 * All motifs render as small fixed-size inline SVG decorations, positioned
 * in a corner or floating accent slot — they reinforce the scene's theme
 * without competing with the foreground image or text.
 *
 * Every animation here is composited (transforms + opacity + stroke-dashoffset),
 * no filters, no mix-blend, no per-element subscribers — so the cost is a
 * handful of motion values per scene, fully GPU-friendly.
 */
export default function SceneArt({ type, scrollYProgress }) {
  switch (type) {
    case "rain":
      return <RainArt scrollYProgress={scrollYProgress} />;
    case "ticket-stack":
      return <TicketStackArt scrollYProgress={scrollYProgress} />;
    case "flame":
      return <FlameArt scrollYProgress={scrollYProgress} />;
    case "ledger-line":
      return <LedgerLineArt scrollYProgress={scrollYProgress} />;
    case "qr-beam":
      return <QrBeamArt scrollYProgress={scrollYProgress} />;
    case "kds-cards":
      return <KdsCardsArt scrollYProgress={scrollYProgress} />;
    case "neural":
      return <NeuralArt scrollYProgress={scrollYProgress} />;
    case "steam":
      return <SteamArt scrollYProgress={scrollYProgress} />;
    default:
      return null;
  }
}

/* ───────────────────────── BEFORE ACT ───────────────────────── */

function RainArt({ scrollYProgress }) {
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 0.7, 0.7, 0]);
  const drops = [
    { x: 12, delay: 0 },
    { x: 28, delay: 0.4 },
    { x: 44, delay: 0.15 },
    { x: 60, delay: 0.55 },
    { x: 76, delay: 0.25 },
  ];
  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="92" height="92" viewBox="0 0 92 92" fill="none" className="text-cyan-200/80">
        {drops.map((d, i) => (
          <line
            key={i}
            x1={d.x}
            y1="0"
            x2={d.x - 4}
            y2="92"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            style={{
              animation: `rainFall 1.2s ${d.delay}s linear infinite`,
              transformOrigin: "center",
            }}
          />
        ))}
      </svg>
    </motion.div>
  );
}

function TicketStackArt({ scrollYProgress }) {
  // 4 tickets stack on the spike as you scroll
  const t1 = useTransform(scrollYProgress, [0.1, 0.25], [40, 0]);
  const t2 = useTransform(scrollYProgress, [0.25, 0.40], [40, 0]);
  const t3 = useTransform(scrollYProgress, [0.40, 0.55], [40, 0]);
  const t4 = useTransform(scrollYProgress, [0.55, 0.70], [40, 0]);
  const o1 = useTransform(scrollYProgress, [0.1, 0.25], [0, 1]);
  const o2 = useTransform(scrollYProgress, [0.25, 0.40], [0, 1]);
  const o3 = useTransform(scrollYProgress, [0.40, 0.55], [0, 1]);
  const o4 = useTransform(scrollYProgress, [0.55, 0.70], [0, 1]);

  return (
    <div
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="80" height="100" viewBox="0 0 80 100" fill="none" className="text-amber-200/80">
        {/* Spike */}
        <line x1="40" y1="10" x2="40" y2="95" stroke="currentColor" strokeWidth="1" />
        <circle cx="40" cy="10" r="2" fill="currentColor" />
        {/* Tickets — stacked, animated in */}
        {[
          { y: 30, t: t1, o: o1, rot: -3 },
          { y: 48, t: t2, o: o2, rot: 4 },
          { y: 66, t: t3, o: o3, rot: -2 },
          { y: 84, t: t4, o: o4, rot: 3 },
        ].map((tk, i) => (
          <motion.g key={i} style={{ y: tk.t, opacity: tk.o, rotate: tk.rot }}>
            <rect x="15" y={tk.y - 8} width="50" height="14" fill="rgba(0,0,0,0.7)" stroke="currentColor" strokeWidth="1" rx="1" />
            <line x1="20" y1={tk.y - 4} x2="60" y2={tk.y - 4} stroke="currentColor" strokeWidth="0.8" opacity="0.6" />
            <line x1="20" y1={tk.y} x2="50" y2={tk.y} stroke="currentColor" strokeWidth="0.8" opacity="0.6" />
          </motion.g>
        ))}
      </svg>
    </div>
  );
}

function FlameArt({ scrollYProgress }) {
  const dash = useTransform(scrollYProgress, [0.1, 0.45], [240, 0]);
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 1, 1, 0]);
  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="80" height="100" viewBox="0 0 80 100" fill="none" className="text-orange-400/90">
        <motion.path
          d="M40 90 C 20 80, 18 60, 32 50 C 28 38, 36 28, 40 10 C 44 28, 52 38, 48 50 C 62 60, 60 80, 40 90 Z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          fill="none"
          strokeDasharray="240"
          style={{ strokeDashoffset: dash }}
        />
        {/* Inner flicker */}
        <path
          d="M40 80 C 32 72, 32 60, 40 48 C 48 60, 48 72, 40 80 Z"
          fill="currentColor"
          opacity="0.4"
          style={{ animation: "lampFlicker 2.4s ease-in-out infinite" }}
        />
      </svg>
    </motion.div>
  );
}

function LedgerLineArt({ scrollYProgress }) {
  // Three "balance lines" being drawn, but the third line never finishes —
  // visualizing "the numbers don't add up"
  const w1 = useTransform(scrollYProgress, [0.10, 0.30], [0, 120]);
  const w2 = useTransform(scrollYProgress, [0.30, 0.50], [0, 120]);
  const w3 = useTransform(scrollYProgress, [0.50, 0.70], [0, 78]);
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 1, 1, 0]);
  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="140" height="80" viewBox="0 0 140 80" fill="none" className="text-amber-100/80">
        <text x="0" y="14" fontFamily="ui-monospace, monospace" fontSize="11" fill="currentColor" opacity="0.6">REVENUE</text>
        <motion.line x1="0" y1="22" x2="0" y2="22" stroke="currentColor" strokeWidth="2" style={{ pathLength: 1 }} />
        <motion.rect x="0" y="20" height="3" style={{ width: w1 }} fill="currentColor" opacity="0.8" />
        <text x="0" y="42" fontFamily="ui-monospace, monospace" fontSize="11" fill="currentColor" opacity="0.6">EXPENSES</text>
        <motion.rect x="0" y="48" height="3" style={{ width: w2 }} fill="currentColor" opacity="0.8" />
        <text x="0" y="68" fontFamily="ui-monospace, monospace" fontSize="11" fill="#ef4444" opacity="0.85">VARIANCE</text>
        <motion.rect x="0" y="74" height="3" style={{ width: w3 }} fill="#ef4444" opacity="0.9" />
        <text x="84" y="74" fontFamily="ui-monospace, monospace" fontSize="10" fill="#ef4444" opacity="0.8">?</text>
      </svg>
    </motion.div>
  );
}

/* ───────────────────────── AFTER ACT ───────────────────────── */

function QrBeamArt({ scrollYProgress }) {
  const beamY = useTransform(scrollYProgress, [0.1, 0.7], [0, 80]);
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 1, 1, 0]);
  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="90" height="90" viewBox="0 0 90 90" fill="none" className="text-amber-300">
        {/* QR-style grid */}
        <rect x="6" y="6" width="78" height="78" stroke="currentColor" strokeWidth="1.5" fill="rgba(0,0,0,0.6)" />
        {/* Corner finder squares */}
        {[[6,6],[64,6],[6,64]].map(([x,y], i) => (
          <g key={i}>
            <rect x={x} y={y} width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none" />
            <rect x={x+6} y={y+6} width="8" height="8" fill="currentColor" />
          </g>
        ))}
        {/* Some random dots inside */}
        {[[34,16],[40,22],[48,16],[58,30],[34,34],[40,38],[58,46],[20,40],[44,52],[52,60],[34,68],[44,68],[58,68],[68,40],[68,54]].map(([x,y], i) => (
          <rect key={i} x={x} y={y} width="4" height="4" fill="currentColor" />
        ))}
        {/* Scanning beam */}
        <motion.rect
          x="6"
          y="6"
          width="78"
          height="2"
          fill="#fcd34d"
          style={{ y: beamY }}
          opacity="0.95"
        />
      </svg>
    </motion.div>
  );
}

function KdsCardsArt({ scrollYProgress }) {
  // 3 small cards that "progress through prep" as you scroll
  // Each card slides across status columns
  const card1X = useTransform(scrollYProgress, [0.10, 0.40], [0, 60]);
  const card2X = useTransform(scrollYProgress, [0.25, 0.55], [0, 60]);
  const card3X = useTransform(scrollYProgress, [0.40, 0.70], [0, 60]);
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="120" height="100" viewBox="0 0 120 100" fill="none" className="text-amber-200">
        {/* Column dividers */}
        {[40, 80].map((x, i) => (
          <line key={i} x1={x} y1="5" x2={x} y2="95" stroke="currentColor" strokeWidth="0.5" opacity="0.3" />
        ))}
        {/* Column headers */}
        <text x="6" y="14" fontFamily="ui-monospace, monospace" fontSize="7" fill="currentColor" opacity="0.6">NEW</text>
        <text x="46" y="14" fontFamily="ui-monospace, monospace" fontSize="7" fill="currentColor" opacity="0.6">PREP</text>
        <text x="86" y="14" fontFamily="ui-monospace, monospace" fontSize="7" fill="currentColor" opacity="0.6">READY</text>
        {/* Order cards */}
        <motion.rect x="6" y="24" width="28" height="14" fill="currentColor" opacity="0.85" rx="2" style={{ x: card1X }} />
        <motion.rect x="6" y="44" width="28" height="14" fill="currentColor" opacity="0.85" rx="2" style={{ x: card2X }} />
        <motion.rect x="6" y="64" width="28" height="14" fill="currentColor" opacity="0.85" rx="2" style={{ x: card3X }} />
      </svg>
    </motion.div>
  );
}

function NeuralArt({ scrollYProgress }) {
  // Three columns of nodes with lines being drawn between them
  const dash = useTransform(scrollYProgress, [0.10, 0.55], [180, 0]);
  const pulse = useTransform(scrollYProgress, [0.4, 0.8], [0.3, 1]);
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="120" height="90" viewBox="0 0 120 90" fill="none" className="text-amber-300/85">
        {/* Connections */}
        {[
          "M14,18 L60,18", "M14,18 L60,45", "M14,45 L60,18", "M14,45 L60,45", "M14,45 L60,72", "M14,72 L60,45", "M14,72 L60,72",
          "M60,18 L106,32", "M60,18 L106,58", "M60,45 L106,32", "M60,45 L106,58", "M60,72 L106,32", "M60,72 L106,58",
        ].map((d, i) => (
          <motion.path key={i} d={d} stroke="currentColor" strokeWidth="0.8" opacity="0.4" strokeDasharray="60" style={{ strokeDashoffset: dash }} />
        ))}
        {/* Nodes */}
        {[[14,18],[14,45],[14,72],[60,18],[60,45],[60,72],[106,32],[106,58]].map(([x,y], i) => (
          <motion.circle key={i} cx={x} cy={y} r="3" fill="currentColor" style={{ opacity: pulse }} />
        ))}
      </svg>
    </motion.div>
  );
}

function SteamArt({ scrollYProgress }) {
  const opacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85, 1], [0, 0.85, 0.85, 0]);
  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-12 right-8 lg:top-16 lg:right-16 z-20 pointer-events-none"
    >
      <svg width="60" height="100" viewBox="0 0 60 100" fill="none" className="text-amber-100/75">
        {/* Cup base */}
        <ellipse cx="30" cy="92" rx="22" ry="4" stroke="currentColor" strokeWidth="1.5" fill="rgba(0,0,0,0.4)" />
        <path d="M10 88 L14 70 L46 70 L50 88 Z" stroke="currentColor" strokeWidth="1.5" fill="rgba(0,0,0,0.6)" />
        {/* Steam tendrils */}
        {[14, 24, 34, 44].map((x, i) => (
          <path
            key={i}
            d={`M${x} 60 Q ${x + (i % 2 === 0 ? -4 : 4)} 45 ${x} 30 Q ${x + (i % 2 === 0 ? 4 : -4)} 18 ${x} 6`}
            stroke="currentColor"
            strokeWidth="1.2"
            fill="none"
            strokeLinecap="round"
            opacity={0.4 + (i * 0.1)}
            style={{
              animation: `steamRise 3.${i}s ${i * 0.4}s ease-in-out infinite`,
              transformOrigin: `${x}px 60px`,
            }}
          />
        ))}
      </svg>
    </motion.div>
  );
}
