"use client";

/**
 * Atmospheric backdrop behind each pinned scene.
 *
 * Was: a blurred + saturated + scaled COPY of the scene image.
 * That stack (blur-3xl + saturate-50 + scale-125) ran three CSS filters on
 * an off-screen image — a meaningful one-time paint cost per scene mount,
 * and the kind of layer the compositor cannot promote cheaply.
 *
 * Now: a pure CSS radial-gradient vignette tinted to scene mood. ZERO
 * filters, zero image decode, GPU-friendly composite layer. Atmosphere is
 * carried by a soft amber-warm or cool-blue glow at the edges of the dark
 * canvas, depending on the scene's chapter.
 */
export default function AmbientBackdrop({ chapter }) {
  const isAfter = chapter === "After";
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 hidden lg:block pointer-events-none"
      style={{
        backgroundImage: isAfter
          ? // After: warm amber edge-glow
            "radial-gradient(ellipse 80% 60% at 50% 50%, transparent 0%, rgba(0,0,0,0.4) 60%, rgba(20,12,2,0.85) 100%)"
          : // Before: cool blue-gray edge-glow
            "radial-gradient(ellipse 80% 60% at 50% 50%, transparent 0%, rgba(0,0,0,0.5) 60%, rgba(5,8,14,0.92) 100%)",
      }}
    />
  );
}
