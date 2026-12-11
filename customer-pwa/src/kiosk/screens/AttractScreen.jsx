/**
 * AttractScreen — full-screen idle/kiosk-brand screen.
 *
 * Any tap anywhere starts the order flow. Shows the restaurant name and a
 * tagline so the kiosk reads as branded rather than a generic prompt.
 *
 * Branding (owner-configurable from the dashboard Kiosk settings):
 *   - `brandColor` (hex) tints the background gradient and the CTA button.
 *   - `backgroundImageUrl` renders a full-bleed background graphic behind a
 *     legibility overlay.
 * Both fall back to the default orange theme when unset.
 */
export default function AttractScreen({ restaurant, onStart, brandColor, backgroundImageUrl }) {
  const accent = brandColor || null;
  const gradient = accent
    ? `linear-gradient(to bottom, ${accent} 0%, rgba(10,10,12,0.72) 55%, #05050a 100%)`
    : undefined;

  return (
    <button
      type="button"
      data-testid="kiosk-attract"
      onClick={onStart}
      style={gradient ? { backgroundImage: gradient } : undefined}
      className={`relative flex min-h-screen w-full flex-col items-center justify-center gap-3 overflow-hidden px-6 text-center text-white ${
        gradient ? '' : 'bg-gradient-to-b from-primary-700 via-gray-900 to-gray-950'
      }`}
    >
      {backgroundImageUrl && (
        <>
          {/* full-bleed background graphic */}
          <div
            aria-hidden
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url("${backgroundImageUrl}")` }}
          />
          {/* legibility overlay: brand tint at top → dark at bottom */}
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              backgroundImage: accent
                ? `linear-gradient(to bottom, ${accent}cc 0%, rgba(5,5,10,0.55) 45%, rgba(5,5,10,0.88) 100%)`
                : 'linear-gradient(to bottom, rgba(10,10,20,0.35) 0%, rgba(5,5,10,0.85) 100%)',
            }}
          />
        </>
      )}

      <p className="relative text-4xl font-black tracking-tight drop-shadow-lg sm:text-6xl">
        {restaurant?.name || 'Welcome'}
      </p>
      <p className="relative text-lg text-white/80 sm:text-xl">Order here, fresh and fast</p>
      <div
        style={accent ? { backgroundColor: accent } : undefined}
        className={`relative mt-12 rounded-2xl px-10 py-6 text-xl font-extrabold tracking-wide shadow-widget ring-2 ring-white/30 sm:text-2xl ${
          accent ? 'text-white' : 'bg-primary-500 text-gray-950'
        }`}
      >
        TAP ANYWHERE TO ORDER
      </div>
    </button>
  );
}
