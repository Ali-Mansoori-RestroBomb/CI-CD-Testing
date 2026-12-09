import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import BrandLogo from '../../components/ui/BrandLogo.jsx';
import { MARK_VIEWBOX, MARK_PATHS, LOGO_CREAM, LOGO_BRAND } from '../../components/ui/brandLogoPaths.js';
import { serviceMoment } from './loginService.js';

/**
 * The monogram, blown up and bled off the edge of the brand field — and drawn
 * rather than simply switched on.
 *
 * The logo is already vector on the page, so an enormous version of it costs
 * nothing to ship and is unmistakably ours in a way a stock gradient is not.
 * Because it is real geometry it can also be *traced*: the "r" and then the
 * "b" outline themselves, the soft fill settles in underneath, and the stroke
 * dissolves. It is the brand mark being made, which is worth the two seconds
 * in a way a fade would not be.
 *
 * aria-hidden — it carries no meaning the lockup has not already given, and
 * anyone who has asked for less motion gets the finished fill immediately.
 */
function MonogramWash({ className = '' }) {
  return (
    <div className={className} aria-hidden="true">
      {/* origin-center is explicit rather than assumed: transform-origin on an
          <svg> is not the plain-box 50% 50% everywhere, and off-centre the
          drift would grow away from a corner instead of breathing. */}
      <svg
        viewBox={MARK_VIEWBOX}
        className="h-full w-full origin-center motion-safe:animate-wash-drift"
        focusable="false"
        preserveAspectRatio="xMidYMid meet"
      >
        {/* The resting state. Deliberately NOT animated: it was briefly faded
            in by an animation, which meant that any time the animation did not
            run — a stale stylesheet, a build without the keyframes — the wash
            vanished entirely. A resting state must never depend on motion. */}
        <g>
          {MARK_PATHS.map((p, i) => (
            <path
              key={i}
              d={p.d}
              fill={p.tone === 'cream' ? LOGO_CREAM : LOGO_BRAND}
              opacity={p.tone === 'cream' ? 0.05 : 0.14}
            />
          ))}
        </g>

        {/* The outline that draws it. pathLength="1" normalises each contour,
            so both glyphs trace at the same rate however long they actually
            are — without it the longer path would visibly lag. */}
        <g className="motion-reduce:hidden">
          {MARK_PATHS.map((p, i) => (
            <path
              key={i}
              d={p.d}
              fill="none"
              pathLength="1"
              strokeDasharray="1"
              strokeWidth="0.7"
              strokeLinecap="round"
              stroke={p.tone === 'cream' ? LOGO_CREAM : LOGO_BRAND}
              strokeOpacity={p.tone === 'cream' ? 0.28 : 0.5}
              className="opacity-0 motion-safe:animate-mark-draw"
              style={{ animationDelay: `${260 + i * 300}ms` }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

/**
 * One order's life, from the QR code to the settled bill.
 *
 * This is what the empty middle of the brand field is for. It is not
 * decoration: it is the product's actual loop, and it is the fastest way to
 * tell someone standing at a counter what this thing does. A line runs down
 * from under the logo, a trail draws along it, and each stage lights as the
 * trail reaches it — then it starts again, the way service does.
 *
 * Five stages, not six: below about 700px of viewport the rail hides itself
 * entirely rather than crushing them together.
 */
const SERVICE_STAGES = [
  {
    label: 'Scan',
    path: (
      <>
        <path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16" />
        <path d="M4 12h16" />
      </>
    ),
  },
  {
    label: 'Order',
    path: <path d="M5 7h14M5 12h14M5 17h9" />,
  },
  {
    label: 'Kitchen',
    path: (
      <path d="M12 3s5 4.5 5 9a5 5 0 01-10 0c0-2 1-3.6 2-4.6 0 1.5.8 2.6 1.8 2.6 1.2 0 1.7-1 1.2-2.6C11.4 5.8 12 3 12 3z" />
    ),
  },
  {
    label: 'Served',
    path: (
      <>
        <path d="M4 16a8 8 0 0116 0" />
        <path d="M2 19h20M12 8V6" />
      </>
    ),
  },
  {
    label: 'Settled',
    path: (
      <>
        <rect x="2.5" y="6.5" width="19" height="11" rx="2" />
        <circle cx="12" cy="12" r="2.4" />
      </>
    ),
  },
];

/* The trail takes 62% of the cycle to run the full rail, so a stage sitting
   i/(n-1) of the way down lights at that fraction of 62% × 9s. */
const RAIL_CYCLE_MS = 9000;
const stageDelay = (i) => (i / (SERVICE_STAGES.length - 1)) * 0.62 * RAIL_CYCLE_MS;

/**
 * @param {'vertical'|'horizontal'} orientation
 *
 * Vertical is the desktop form: a tall left column has room to run the stages
 * down it. Everywhere else the same five stages lay across in a strip, because
 * a phone's brand band is nowhere near 200px tall and a vertical rail there
 * pushed the page past the viewport and made it scroll.
 */
function ServiceRail({ orientation = 'vertical', className = '' }) {
  const vertical = orientation === 'vertical';
  // The track stops at the first and last icon CENTRES, so it never pokes out
  // past the row.
  const track = vertical
    ? 'absolute bottom-2 left-[11px] top-2 w-px'
    : 'absolute left-7 right-7 top-[11px] h-px';

  return (
    // aria-hidden: the greeting beside it already says what shift this is.
    // This is atmosphere, and a screen reader reading "scan order kitchen"
    // on a login form would only be noise.
    <div className={`relative ${className}`} aria-hidden="true">
      <div className={`${track} bg-[#FBF4E2]/10`} />
      {/* The trail. A scale from one edge, so it is a transform rather than a
          size change — no layout work on any frame. Without the animation it
          simply sits at full length, which is a finished rail, not a broken
          one. */}
      <div
        className={`${track} ${
          vertical
            ? 'origin-top bg-gradient-to-b motion-safe:animate-rail-fill'
            : 'origin-left bg-gradient-to-r motion-safe:animate-rail-fill-x'
        } from-[#D35224]/0 via-[#D35224]/70 to-[#D35224]`}
      />

      <ol
        className={
          vertical
            ? 'relative flex h-full flex-col justify-between'
            : 'relative flex items-start justify-between'
        }
      >
        {SERVICE_STAGES.map((stage, i) => (
          <li
            key={stage.label}
            className={`flex opacity-60 motion-safe:animate-station-light ${
              vertical ? 'items-center gap-3' : 'w-14 flex-col items-center gap-1.5'
            }`}
            style={{ animationDelay: `${Math.round(stageDelay(i))}ms` }}
          >
            <span className="flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full border border-[#FBF4E2]/20 bg-[#111] text-[#D35224]">
              <svg
                className="h-[13px] w-[13px]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {stage.path}
              </svg>
            </span>
            <span
              className={`font-medium uppercase text-[#FBF4E2]/75 ${
                vertical ? 'text-[11px] tracking-[0.16em]' : 'text-[9px] tracking-[0.08em]'
              }`}
            >
              {stage.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Sign-in for owners and team members.
 *
 * Three things shape this screen:
 *
 *  • ONE identity field. The server resolves an owner by email or phone, and a
 *    team member by either too. Asking which kind it is would be asking the
 *    user to know something the server works out on its own.
 *  • NO "Log in as" role chips. They used to gate the lookup, and the label
 *    people picked had to match the account or they were turned away. The role
 *    comes from the account now, so a control that changes nothing is one more
 *    thing to get wrong.
 *  • NO sign-up link. Restaurants are provisioned by RestroBomb, and team
 *    logins are created by the owner on the Team page.
 *
 * It lays out three ways rather than two, because the middle case is a real
 * device here: a counter tablet. Phone gets a compact brand band so the
 * keyboard never buries the button; tablet gets a card floating on the full
 * brand field, which reads like the native app it sits beside; desktop gets
 * the asymmetric split.
 */
export default function OwnerLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const setAuth = useAuthStore((s) => s.setAuth);
  const setGroupSession = useAuthStore((s) => s.setGroupSession);

  const [identity, setIdentity] = useState(() => new URLSearchParams(location.search).get('u') || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);
  const identityRef = useRef(null);

  // Read once per mount — this must not re-evaluate on every keystroke.
  const moment = useMemo(() => serviceMoment(), []);

  useEffect(() => {
    if (location.search === '?reset=success') {
      setResetSuccess(true);
      navigate('/login', { replace: true });
    }
  }, [location.search, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/login', { email: identity.trim(), password });
      if (data.kind === 'group') {
        setGroupSession(data.user);
        navigate('/group', { replace: true });
        return;
      }
      setAuth(data.user);
      const role = data.user.role;
      if (role === 'kitchen') navigate('/kitchen', { replace: true });
      else if (role === 'cashier') navigate('/tables', { replace: true });
      else if (role === 'captain') navigate('/captain', { replace: true });
      // OwnerLayout bounces an accountant off anything but reports and expenses,
      // so /dashboard would only cause an immediate second redirect.
      else if (role === 'accountant') navigate('/reports/pnl', { replace: true });
      else {
        const landing = data.quickOnboardingPending ? '/onboarding/menu' : '/dashboard';
        if (data.mustChangePassword) navigate(`/set-password?next=${encodeURIComponent(landing)}`, { replace: true });
        else navigate(landing, { replace: true });
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Could not sign you in. Please try again.');
      // Send them back to the field they need to correct.
      identityRef.current?.focus();
    } finally {
      setLoading(false);
    }
  };

  const field =
    'w-full min-h-[48px] rounded-xl border border-gray-300 bg-white px-4 text-base text-gray-900 ' +
    'placeholder:text-gray-400 focus:border-primary-600 focus:outline-none focus:ring-2 ' +
    'focus:ring-primary-600/25 motion-safe:transition';

  /* The form is identical in all three layouts — only its frame changes. */
  const form = (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Log in</h1>
      <p className="mt-1.5 text-sm text-gray-500">
        Whichever your account was set up with.
      </p>

      {resetSuccess && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-success-500/30 bg-success-50 px-4 py-3 text-sm text-success-700"
        >
          Password changed. You can sign in with it now.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        {/* role="alert" so a screen reader announces the failure rather than
            leaving the user to go looking for it. */}
        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-danger-500/30 bg-danger-50 px-4 py-3 text-sm text-danger-700"
          >
            <svg className="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" />
            </svg>
            {error}
          </p>
        )}

        <div>
          <label htmlFor="identity" className="mb-1.5 block text-sm font-medium text-gray-700">
            Email or phone
          </label>
          {/* Deliberately type="text". As type="email" the browser's own
              validation refused to submit anything without an "@", so owners
              who signed up by phone could not get past this field at all. */}
          <input
            id="identity"
            ref={identityRef}
            name="identity"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck="false"
            required
            autoFocus
            value={identity}
            onChange={(e) => setIdentity(e.target.value)}
            placeholder="you@example.com or 9876543210"
            className={field}
          />
        </div>

        <div>
          <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-gray-700">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={`${field} pr-12`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/40"
            >
              {showPassword ? (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9.88 9.88a3 3 0 104.24 4.24" />
                  <path d="M10.73 5.08A10.43 10.43 0 0112 5c7 0 10 7 10 7a13.16 13.16 0 01-1.67 2.68" />
                  <path d="M6.61 6.61A13.526 13.526 0 002 12s3 7 10 7a9.74 9.74 0 005.39-1.61" />
                  <path d="M2 2l20 20" />
                </svg>
              ) : (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/40 focus-visible:ring-offset-2 disabled:opacity-60 motion-safe:transition"
        >
          {loading && (
            <svg className="h-4 w-4 motion-safe:animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
              <path d="M22 12a10 10 0 00-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          )}
          {loading ? 'Signing in…' : 'Log in'}
        </button>
      </form>

      <div className="mt-5 space-y-3 text-sm">
        <Link to="/forgot-password" className="inline-block font-medium text-primary-700 hover:underline">
          Forgot password?
        </Link>
        {/* Replaces the old "New restaurant" link. Someone who lands here
            without an account needs to know who makes one, not a dead end. */}
        <p className="border-t border-gray-200 pt-4 text-gray-500">
          Team logins come from your restaurant owner. Opening a new
          restaurant?{' '}
          <a href="mailto:support@restrobomb.com" className="font-medium text-gray-700 hover:underline">
            Talk to us
          </a>
          .
        </p>
      </div>
    </>
  );

  return (
    // h-dvh, not min-h-dvh: the page is exactly the viewport and never
    // scrolls. Anything that will not fit scrolls INSIDE the form column
    // below, so a short screen or an open keyboard can still reach the
    // button instead of having it clipped away.
    <div className="flex h-dvh flex-col overflow-hidden bg-[#111] lg:flex-row">
      {/* ── Brand field ────────────────────────────────────────────────────
          Phone: a compact band, so the keyboard never buries the button.
          Tablet: the whole background, with the card floating on it.
          Desktop: the left 45%.
      */}
      <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-8 overflow-hidden px-6 pb-10 pt-12 sm:flex-none sm:justify-start sm:gap-0 sm:px-10 sm:pb-8 sm:pt-10 lg:w-[45%] lg:justify-between lg:p-12">
        <MonogramWash className="pointer-events-none absolute -bottom-24 -left-16 h-[420px] w-[420px] lg:-bottom-40 lg:-left-28 lg:h-[720px] lg:w-[720px]" />

        <div className="relative">
          {/* Small on a phone, generous where there is room for it. */}
          <BrandLogo size={56} showWordmark tone="cream" className="lg:hidden" />
          <BrandLogo size={124} showWordmark tone="cream" className="hidden lg:block" />
        </div>

        {/* Fills the gap the logo and the greeting used to leave between them.
            Desktop runs it down the column; everywhere else it lays across,
            which is the only version a phone's band has the height for. Both
            hide below 700px of viewport rather than being crushed. */}
        <ServiceRail className="my-7 hidden min-h-[200px] flex-1 rail-v:block" />
        <ServiceRail orientation="horizontal" className="hidden rail-h:block" />

        <div className="relative motion-safe:animate-ledger-rise" style={{ animationDelay: '80ms' }}>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#D35224]">
            {moment.greeting}
          </p>
          <p className="mt-2 max-w-md text-xl font-semibold leading-snug text-[#FBF4E2] sm:text-2xl lg:text-[28px]">
            {moment.line}
          </p>
          <p className="mt-3 hidden max-w-sm text-sm leading-relaxed text-[#FBF4E2]/55 lg:block">
            Every table, every order, every rupee — in one place.
          </p>
        </div>

        <p className="relative mt-10 hidden text-xs text-[#FBF4E2]/40 lg:mt-0 lg:block">
          © {new Date().getFullYear()} RestroBomb
        </p>
      </div>

      {/* ── Form ───────────────────────────────────────────────────────────
          The rounded top corners pull the sheet up over the brand field on
          phone and tablet, so the two read as one surface rather than two
          stacked blocks. On desktop it is a plain column.
      */}
      {/* max-h-full + overflow-y-auto: the only scroll on this screen, and
          only when the form genuinely cannot fit. Centring is mx/my-auto
          rather than items-center because a centred flex child that overflows
          gets its top clipped with no way to scroll back to it. */}
      <div className="relative flex max-h-full shrink-0 flex-col overflow-y-auto rounded-t-[28px] bg-gray-50 px-6 pb-8 pt-7 motion-safe:animate-sheet-rise sm:flex-1 sm:rounded-none sm:bg-transparent sm:px-10 sm:py-10 sm:animate-none lg:bg-gray-50 lg:py-12">
        <div className="mx-auto w-full max-w-sm sm:my-auto sm:max-w-md sm:motion-safe:animate-ledger-rise lg:max-w-sm">
          {/* Tablet only: the form becomes a card floating on the brand
              field, which is how a counter iPad expects to look. */}
          <div className="sm:rounded-3xl sm:bg-white sm:p-9 sm:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.55)] lg:rounded-none lg:bg-transparent lg:p-0 lg:shadow-none">
            {form}
          </div>
        </div>
      </div>
    </div>
  );
}
