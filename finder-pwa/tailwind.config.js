/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Bombay Late Night palette
        canvas: {
          DEFAULT: '#0a0a0a',     // pure-ish black, the night sky
          900: '#0a0a0a',
          800: '#141414',
          700: '#1c1c1c',         // raised card surface
          600: '#262626',         // elevated card surface
          500: '#333333',         // hairline borders on dark
        },
        cream: {
          DEFAULT: '#fef4e8',     // streetlamp warmth, primary text on dark
          50: '#fffaf3',
          100: '#fef4e8',
          200: '#f9e4c8',
          300: '#f0cb91',
          muted: 'rgba(254, 244, 232, 0.62)',
          // 0.55 (was 0.42) so secondary text clears WCAG 4.5:1 on canvas-700 cards
          // — same warm hue, just legible (Lighthouse a11y: color-contrast).
          dim: 'rgba(254, 244, 232, 0.55)',
        },
        flame: {
          DEFAULT: '#ea580c',     // brand orange (retained from original)
          50: '#fff4ed',
          400: '#fb923c',
          500: '#f97316',
          600: '#ea580c',
          700: '#c2410c',
        },
        magenta: {
          DEFAULT: '#ff007a',     // neon paan-shop pink
          glow: '#ff3a98',
        },
        acid: {
          DEFAULT: '#c4ff00',     // streetlight chartreuse — used for "verified" pills
          glow: '#daff5e',
        },
        cyan: {
          DEFAULT: '#00d9ff',     // headlight cyan
          glow: '#5ce6ff',
        },
        // Per-step accents — each step tints differently
        step: {
          mood: '#ff007a',         // magenta
          occasion: '#ea580c',     // flame
          budget: '#c4ff00',       // acid
          area: '#00d9ff',         // cyan
        },
      },
      fontFamily: {
        // Display — Bricolage Grotesque is a characterful variable-axis grotesque.
        // Free via Google Fonts. Has playful width variations that we'll use.
        display: ['"Bricolage Grotesque"', 'serif'],
        // Body — Geist Sans is a modern grotesque from Vercel. Distinct from Inter.
        sans: ['"Geist"', '"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        // Mono for stickers/tags/codes
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        // Page hero — bleeds off the edge
        'hero': ['clamp(64px, 14vw, 160px)', { lineHeight: '0.9', letterSpacing: '-0.04em', fontWeight: '700' }],
        'mega': ['clamp(48px, 9vw, 96px)', { lineHeight: '0.92', letterSpacing: '-0.035em', fontWeight: '700' }],
        'h1':   ['clamp(36px, 6vw, 56px)', { lineHeight: '0.95', letterSpacing: '-0.03em', fontWeight: '700' }],
        'h2':   ['clamp(26px, 4.5vw, 38px)', { lineHeight: '1', letterSpacing: '-0.02em', fontWeight: '600' }],
        'h3':   ['22px', { lineHeight: '1.1', letterSpacing: '-0.01em', fontWeight: '600' }],
        'lead': ['18px', { lineHeight: '1.45', letterSpacing: '-0.005em' }],
        'body': ['16px', { lineHeight: '1.55' }],
        'caption': ['13px', { lineHeight: '1.4', letterSpacing: '0.01em' }],
        'micro': ['11px', { lineHeight: '1.3', letterSpacing: '0.06em' }],
      },
      borderRadius: {
        'card': '24px',
        'chip': '9999px',
        'sticker': '10px',
      },
      boxShadow: {
        'glow-flame':   '0 0 0 1px rgba(234, 88, 12, 0.4), 0 12px 40px -8px rgba(234, 88, 12, 0.45)',
        'glow-magenta': '0 0 0 1px rgba(255, 0, 122, 0.4), 0 12px 40px -8px rgba(255, 0, 122, 0.5)',
        'glow-acid':    '0 0 0 1px rgba(196, 255, 0, 0.45), 0 12px 40px -10px rgba(196, 255, 0, 0.55)',
        'glow-cyan':    '0 0 0 1px rgba(0, 217, 255, 0.4), 0 12px 40px -10px rgba(0, 217, 255, 0.5)',
        'card-raise':   '0 1px 0 rgba(255,255,255,0.04) inset, 0 30px 60px -20px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04)',
        'sticker':      '2px 3px 0 rgba(0,0,0,0.6)',
      },
      backgroundImage: {
        'grain': 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 200 200\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix values=\'0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0.06 0\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\'/%3E%3C/svg%3E")',
        'grain-dark': 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 200 200\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix values=\'0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.18 0\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\'/%3E%3C/svg%3E")',
      },
      animation: {
        'stagger-in': 'staggerIn 0.7s cubic-bezier(0.22, 1, 0.36, 1) both',
        'wobble': 'wobble 0.5s cubic-bezier(0.36, 0, 0.66, -0.56) both',
        'glow-pulse': 'glowPulse 2.4s ease-in-out infinite',
        'sticker-in': 'stickerIn 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'marquee': 'marquee 35s linear infinite',
      },
      keyframes: {
        staggerIn: {
          '0%':   { opacity: '0', transform: 'translateY(24px) skewY(2deg)' },
          '100%': { opacity: '1', transform: 'translateY(0) skewY(0deg)' },
        },
        wobble: {
          '0%, 100%': { transform: 'rotate(0deg) scale(1)' },
          '25%': { transform: 'rotate(-3deg) scale(1.06)' },
          '50%': { transform: 'rotate(2deg) scale(1.04)' },
          '75%': { transform: 'rotate(-1deg) scale(1.02)' },
        },
        glowPulse: {
          '0%, 100%': { opacity: '0.4', filter: 'blur(28px)' },
          '50%':      { opacity: '0.75', filter: 'blur(36px)' },
        },
        stickerIn: {
          '0%':   { opacity: '0', transform: 'scale(0.7) rotate(-8deg)' },
          '100%': { opacity: '1', transform: 'scale(1) rotate(var(--sticker-tilt, -2deg))' },
        },
        marquee: {
          '0%':   { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
      },
    },
  },
  plugins: [],
}
