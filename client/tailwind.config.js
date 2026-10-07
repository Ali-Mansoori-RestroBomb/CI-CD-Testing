import plugin from 'tailwindcss/plugin';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        chat: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        // "The Ledger" — warm hospitality-finance palette for the chain reports console.
        ledger: {
          paper: '#FBF9F6',
          card: '#FFFFFF',
          ink: '#1C1917',
          muted: '#78716C',
          faint: '#A8A29E',
          line: '#EFEAE3',
          brand: '#EA580C',
          brandsoft: '#FFF4ED',
        },
        primary: {
          50: '#fff7ed',
          100: '#ffedd5',
          200: '#fed7aa',
          300: '#fdba74',
          400: '#fb923c',
          500: '#f97316',
          600: '#ea580c',
          700: '#c2410c',
          800: '#9a3412',
          900: '#7c2d12',
        },
        success: { 50: '#f0fdf4', 100: '#dcfce7', 500: '#22c55e', 600: '#16a34a', 700: '#15803d' },
        warning: { 50: '#fffbeb', 100: '#fef3c7', 500: '#f59e0b', 600: '#d97706', 700: '#b45309' },
        danger: { 50: '#fef2f2', 100: '#fee2e2', 500: '#ef4444', 600: '#dc2626', 700: '#b91c1c' },
        surface: { 50: '#f9fafb', 100: '#f3f4f6' },
      },
      boxShadow: {
        ledger: '0 1px 2px 0 rgb(28 25 23 / 0.04), 0 4px 16px -6px rgb(28 25 23 / 0.08)',
        'ledger-lift': '0 2px 4px 0 rgb(28 25 23 / 0.05), 0 12px 28px -10px rgb(234 88 12 / 0.16)',
        card: '0 1px 3px 0 rgb(0 0 0 / 0.06), 0 1px 2px -1px rgb(0 0 0 / 0.06)',
        'card-hover': '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.06)',
        dropdown: '0 10px 15px -3px rgb(0 0 0 / 0.08), 0 4px 6px -4px rgb(0 0 0 / 0.04)',
      },
      transitionDuration: { DEFAULT: '200ms' },
      keyframes: {
        'bill-pulse': {
          '0%, 100%': { opacity: '1', boxShadow: '0 0 0 4px rgba(239, 68, 68, 0.4)' },
          '50%': { opacity: '0.85', boxShadow: '0 0 0 8px rgba(239, 68, 68, 0.5)' },
        },
        'ledger-rise': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        /* A bottom sheet arriving. Travels far enough to read as coming from
           off-screen, which is where the login sheet actually sits. */
        'sheet-rise': {
          '0%': { opacity: '0', transform: 'translateY(28px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        /* The login monogram tracing itself out, then dissolving into its own
           fill. Paired with pathLength="1" on the path, so the offset runs
           0→1 whatever the contour's real length is. */
        'mark-draw': {
          '0%': { strokeDashoffset: '1', opacity: '0' },
          '10%': { opacity: '1' },
          '72%': { strokeDashoffset: '0', opacity: '1' },
          '100%': { strokeDashoffset: '0', opacity: '0' },
        },
        /* The loader, drawn like a signature: one contour traces from its
           start point back to it, the second follows, and only then does the
           solid mark land. Two keyframe sets rather than one shared set with
           a delay, because the strokes must clear TOGETHER once the logo has
           formed — staggered delays would clear them staggered too. */
        'mark-stroke-a': {
          '0%': { strokeDashoffset: '1', opacity: '0' },
          '4%': { opacity: '1' },
          '40%': { strokeDashoffset: '0', opacity: '1' },
          '74%': { strokeDashoffset: '0', opacity: '1' },
          '86%': { strokeDashoffset: '0', opacity: '0' },
          '100%': { strokeDashoffset: '0', opacity: '0' },
        },
        'mark-stroke-b': {
          '0%': { strokeDashoffset: '1', opacity: '0' },
          '32%': { strokeDashoffset: '1', opacity: '0' },
          '36%': { opacity: '1' },
          '70%': { strokeDashoffset: '0', opacity: '1' },
          '74%': { strokeDashoffset: '0', opacity: '1' },
          '86%': { strokeDashoffset: '0', opacity: '0' },
          '100%': { strokeDashoffset: '0', opacity: '0' },
        },
        /* The mark solidifying as the last stroke lands. It rests at 0.12
           rather than 0, so a frame where no animation runs still shows a
           logo instead of nothing. */
        'mark-form': {
          '0%': { opacity: '0.12' },
          '62%': { opacity: '0.12' },
          '78%': { opacity: '1' },
          '90%': { opacity: '1' },
          '100%': { opacity: '0.12' },
        },
        /* The service rail: a trail running the length of the line, then
           clearing so the next order can start. */
        'rail-fill': {
          '0%': { transform: 'scaleY(0)', opacity: '1' },
          '62%': { transform: 'scaleY(1)', opacity: '1' },
          '80%': { transform: 'scaleY(1)', opacity: '0' },
          '100%': { transform: 'scaleY(0)', opacity: '0' },
        },
        /* The same trail, laid across instead of down. */
        'rail-fill-x': {
          '0%': { transform: 'scaleX(0)', opacity: '1' },
          '62%': { transform: 'scaleX(1)', opacity: '1' },
          '80%': { transform: 'scaleX(1)', opacity: '0' },
          '100%': { transform: 'scaleX(0)', opacity: '0' },
        },
        /* A stage lighting as the trail reaches it, settling, then dimming
           back to exactly its starting value so the loop does not jump. */
        'station-light': {
          '0%': { opacity: '0.25' },
          '4%': { opacity: '1' },
          '14%': { opacity: '0.62' },
          '86%': { opacity: '0.62' },
          '100%': { opacity: '0.25' },
        },
        /* A slow breath, so the field is not dead once everything has landed.
           Transform only, and small enough to register as depth rather than
           as movement. */
        'wash-drift': {
          '0%, 100%': { transform: 'translate3d(0, 0, 0) scale(1)' },
          '50%': { transform: 'translate3d(0, -1.2%, 0) scale(1.05)' },
        },
      },
      animation: {
        'bill-pulse': 'bill-pulse 1.5s ease-in-out infinite',
        'ledger-rise': 'ledger-rise 0.4s cubic-bezier(0.22, 1, 0.36, 1) both',
        'sheet-rise': 'sheet-rise 0.5s cubic-bezier(0.22, 1, 0.36, 1) both',
        'mark-draw': 'mark-draw 2.2s ease-out both',
        'mark-stroke-a': 'mark-stroke-a 2.6s ease-in-out infinite',
        'mark-stroke-b': 'mark-stroke-b 2.6s ease-in-out infinite',
        'mark-form': 'mark-form 2.6s ease-out infinite',
        'wash-drift': 'wash-drift 16s ease-in-out infinite',
        'rail-fill': 'rail-fill 9s cubic-bezier(0.4, 0, 0.2, 1) infinite',
        'rail-fill-x': 'rail-fill-x 9s cubic-bezier(0.4, 0, 0.2, 1) infinite',
        /* backwards, so a staggered stage holds its dim 0% during its delay
           instead of showing bright for a moment on first paint. */
        'station-light': 'station-light 9s ease-out infinite backwards',
      },
    },
  },
  plugins: [
    /* Height matters as much as width for the login rail: it needs vertical
       room specifically, and a phone in landscape is wide and short.

       The two rail variants are complete, MUTUALLY EXCLUSIVE queries rather
       than `tall:` stacked with `lg:` — encoding both constraints in one query
       removes any question of which variant wins.

       They are VARIANTS, not `theme.screens` entries, on purpose. A `raw`
       screen makes Tailwind 3 silently drop every `max-*` variant
       (`max-md:`, `max-sm:` …): those only exist while all screens are simple
       min-width values. Declaring these as screens on 2026-08-07 switched off
       ~230 `max-md:`/`max-sm:` utilities app-wide, which is what left the
       Orders page wider than a phone (BUG-010). */
    plugin(({ addVariant }) => {
      addVariant('rail-v', '@media (min-width: 1024px) and (min-height: 700px)');
      addVariant('rail-h', '@media (max-width: 1023.98px) and (min-height: 700px)');
    }),
  ],
};
