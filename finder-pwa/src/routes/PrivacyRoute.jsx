{/* DPDP-aligned privacy policy. Have a lawyer review before launch and fill the
    registration constants below with the firm's real details. */}

// PrivacyRoute — Privacy Policy page (/privacy).
// Readable pre-consent so users can review before accepting on the ConsentRoute.

import { useNavigate } from 'react-router-dom'

// ── Operator / registration details — FILL before launch ──────────────────────
// Restrobomb (and RestroFinder) is a PRODUCT of StoresA2Z, a sole-proprietorship
// firm registered under the Udyam (MSME) scheme — it is NOT an incorporated company.
// The data fiduciary is the sole proprietor, trading as StoresA2Z.
const OPERATOR = 'StoresA2Z'
const PROPRIETOR = '[Proprietor full legal name]'        // also the Grievance Officer
const UDYAM = '[UDYAM-XX-00-0000000]'                    // Udyam (MSME) registration number
const PLACE_OF_BUSINESS = 'Mumbai, Maharashtra, India'
const CONTACT_EMAIL = 'privacy@restrobomb.com'
const EFFECTIVE = '10 June 2026'
const VERSION = 'v2.0'
// ──────────────────────────────────────────────────────────────────────────────

export default function PrivacyRoute() {
  const nav = useNavigate()
  return (
    <section className="stage flex flex-col min-h-screen">
      <div className="relative z-10 max-w-2xl mx-auto w-full px-5 py-8">
        {/* Back */}
        <button
          onClick={() => nav(-1)}
          className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition mb-8 block"
        >
          ← back
        </button>

        <span
          className="sticker bg-magenta text-cream inline-flex mb-5"
          style={{ '--sticker-tilt': '-1deg' }}
        >
          ✦ privacy policy
        </span>

        <h1 className="display text-h1 tight text-cream mb-2 leading-tight">
          how we handle<br />
          <span className="text-magenta">your data.</span>
        </h1>
        <p className="text-caption font-mono uppercase tracking-[0.16em] text-cream-dim mb-8">
          effective {EFFECTIVE.toLowerCase()} · {VERSION} · a {OPERATOR.toLowerCase()} product
        </p>

        {/* TL;DR */}
        <div className="surface px-5 py-5 mb-10">
          <p className="text-micro font-mono uppercase tracking-[0.18em] text-acid mb-3">↓ the short version</p>
          <ul className="list-disc pl-5 space-y-1.5 text-cream-muted text-caption leading-relaxed">
            <li>We&apos;re a restaurant-discovery app. We collect the minimum we need to find you good food.</li>
            <li>Location and AI search are <strong className="text-cream">opt-in</strong> — nothing is sent until you say yes.</li>
            <li>Most of your data (your chat, your taste profile) lives <strong className="text-cream">on your device</strong>, not our servers.</li>
            <li>We <strong className="text-cream">never sell your data</strong> and never use it for ad targeting.</li>
            <li>You can download or delete everything any time from Settings.</li>
          </ul>
        </div>

        <div className="flex flex-col gap-10 text-cream-muted leading-relaxed">

          <Section title="1. who we are">
            <p>
              {OPERATOR} is a <strong className="text-cream">sole-proprietorship firm</strong> registered under
              the Udyam (MSME) scheme of the Government of India ({UDYAM}). {OPERATOR} owns and operates the
              <strong className="text-cream"> Restrobomb / RestroFinder</strong> progressive web app (the
              &quot;App&quot;). {OPERATOR} is <strong className="text-cream">not</strong> an incorporated company;
              the sole proprietor is the &quot;data fiduciary&quot; for your personal data under the Digital
              Personal Data Protection Act, 2023 (&quot;DPDP Act&quot;).
            </p>
            <p className="mt-3">
              In this policy, &quot;we&quot;, &quot;us&quot; and &quot;our&quot; mean {OPERATOR} (the proprietor).
              Place of business: {PLACE_OF_BUSINESS}.
            </p>
            <p className="mt-3">
              <strong className="text-cream">Grievance Officer:</strong> {PROPRIETOR},{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                {CONTACT_EMAIL}
              </a>{' '}— we acknowledge within 48 hours.
            </p>
          </Section>

          <Section title="2. consent — you&apos;re in control">
            <p>
              The App is built consent-first. Before any optional data leaves your device we ask you, and you
              can change every choice later in{' '}
              <a href="/me" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">Settings</a>.
              We rely on the following granular consents (DPDP Act §6):
            </p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li><strong className="text-cream">AI search</strong> — required for the natural-language concierge. Without it, AI search is disabled.</li>
              <li><strong className="text-cream">Location</strong> — to surface places near you. Optional.</li>
              <li><strong className="text-cream">Analytics</strong> — anonymous usage stats to improve the App. Optional.</li>
              <li><strong className="text-cream">Help improve our AI</strong> — anonymised data to better our recommendations (see §7). Optional.</li>
            </ul>
            <p className="mt-3">
              Withdrawing a consent is as easy as giving it, and does not affect the lawfulness of processing
              done before withdrawal.
            </p>
          </Section>

          <Section title="3. personal data we collect">
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong className="text-cream">Device identifier</strong> — a random ID generated locally in
                your browser. Not linked to your real identity unless you sign in.
              </li>
              <li>
                <strong className="text-cream">Search text</strong> — what you type or speak to the concierge.
                Sent to our AI providers only with your AI consent.
              </li>
              <li>
                <strong className="text-cream">Approximate location</strong> — coarse area (city /
                neighbourhood), used to rank nearby restaurants. Only with location consent. We use it to serve
                results and do not build a movement history from it.
              </li>
              <li>
                <strong className="text-cream">Usage events</strong> — page views, feature taps, session
                start/end, in anonymised/aggregated form. Only with analytics consent. No cross-site tracking,
                no advertising identifiers.
              </li>
              <li>
                <strong className="text-cream">Account data</strong> (optional, if you sign in via Google) —
                your name and email from the identity provider, used only to sync your taste profile and saved
                places across devices.
              </li>
              <li>
                <strong className="text-cream">Content you create</strong> — &quot;I went here&quot; tags, vibe
                tags, and any feedback you submit.
              </li>
            </ul>
            <p className="mt-3">
              We do <strong className="text-cream">not</strong> intentionally collect sensitive personal data
              (such as health, religion, caste, or financial information). Please don&apos;t put such
              information into search queries.
            </p>
          </Section>

          <Section title="4. what stays on your device">
            <p>
              The App is offline-friendly and privacy-light by design. The following live in your browser&apos;s
              local storage on your device — not on our servers — and can be cleared by you at any time:
            </p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>Your concierge conversation (chat + result cards), so a refresh doesn&apos;t lose it.</li>
              <li>Your taste / dietary &quot;Plate&quot; preferences.</li>
              <li>Your consent choices and the random device identifier.</li>
              <li>Lightweight UI state (e.g. recently viewed places).</li>
            </ul>
            <p className="mt-3">
              Clearing your browser data, or using &quot;Delete my data&quot; in Settings, removes these. We
              use only first-party local storage for the above — <strong className="text-cream">no third-party
              tracking cookies and no ad pixels</strong>.
            </p>
          </Section>

          <Section title="5. how we use your data &amp; our legal basis">
            <ul className="list-disc pl-5 space-y-2">
              <li>To provide AI-powered restaurant search and personalised recommendations — <em>your consent</em>.</li>
              <li>To surface restaurants near you — <em>your consent</em>.</li>
              <li>To keep the App reliable, secure, and free of abuse (rate-limiting, fraud and spam prevention) — <em>legitimate use / our legal obligations</em>.</li>
              <li>To measure and improve relevance and performance — <em>your analytics consent</em>.</li>
              <li>To improve and, in future, train our own recommendation models — <em>your &quot;Help improve our AI&quot; consent</em> (see §7).</li>
            </ul>
            <p className="mt-3">
              We do <strong className="text-cream">not</strong> sell your personal data, and we do
              <strong className="text-cream"> not</strong> use it for behavioural advertising.
            </p>
          </Section>

          <Section title="6. AI &amp; automated processing">
            <p>
              The concierge uses AI to interpret your query and to rank restaurants. These are
              recommendations to help you choose — they are <strong className="text-cream">informational, can
              be wrong, and are not decisions that produce legal or similarly significant effects</strong> about
              you. You always make the final choice; nothing happens to you automatically.
            </p>
            <p className="mt-3">
              Our AI providers receive your <em>search text only</em> — no name, no precise location, no
              analytics. They process it under terms that <strong className="text-cream">prohibit training
              their models on your data</strong>.
            </p>
          </Section>

          <Section title="7. improving &amp; training our own AI">
            <p>
              With your &quot;Help improve our AI&quot; consent, we use{' '}
              <strong className="text-cream">anonymised and aggregated</strong> data — searches and feedback
              with personal identifiers removed — to improve our recommendations and, in the future, to train
              our own models. This data is not linked back to you.
            </p>
            <p className="mt-3">
              You can withdraw this consent any time in{' '}
              <a href="/me" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">Settings</a>.
              Withdrawal stops future use; it cannot reverse anonymised data already aggregated, because that
              data is no longer linked to you.
            </p>
          </Section>

          <Section title="8. who we share data with (sub-processors)">
            <p>
              We share data with trusted service providers only to the extent needed for the purposes above.
              Each is bound by confidentiality and data-protection obligations:
            </p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li><strong className="text-cream">AI providers</strong> (e.g. Anthropic, OpenAI) — receive your search text to interpret queries. No identity, location, or analytics is sent.</li>
              <li><strong className="text-cream">Supabase</strong> — managed Postgres for profiles, preferences, and anonymised telemetry.</li>
              <li><strong className="text-cream">MongoDB Atlas</strong> — database for the restaurant catalogue and aggregate data.</li>
              <li><strong className="text-cream">Google</strong> — sign-in (OAuth) when you choose it, and place information, coordinates &amp; photos that source our listings.</li>
              <li><strong className="text-cream">Cloudflare</strong> — image hosting/CDN and security for restaurant photos and static assets.</li>
              <li><strong className="text-cream">Cloud hosting</strong> — our servers run on a reputable cloud host that stores data on our behalf.</li>
            </ul>
            <p className="mt-3 text-cream-dim text-caption font-mono uppercase tracking-[0.15em]">
              ↑ this list is updated as our sub-processors change.
            </p>
          </Section>

          <Section title="9. cross-border transfers">
            <p>
              Some sub-processors run servers outside India (including the United States and the European
              Union). By using the App you acknowledge your data may be processed in those jurisdictions. We
              transfer data only to providers that offer protections comparable to the DPDP Act, using
              contractual safeguards where required, and only to countries not restricted by the Government of
              India.
            </p>
          </Section>

          <Section title="10. how long we keep it">
            <ul className="list-disc pl-5 space-y-2">
              <li><strong className="text-cream">Search queries &amp; usage events</strong> — at most 90 days, then deleted or irreversibly anonymised.</li>
              <li><strong className="text-cream">On-device data</strong> (chat, preferences) — until you clear it or use &quot;Delete my data&quot;.</li>
              <li><strong className="text-cream">Account &amp; profile data</strong> — until you delete your account, after which we erase it within 30 days (save for records we must keep by law).</li>
            </ul>
          </Section>

          <Section title="11. how we protect your data">
            <p>
              We use encryption in transit (HTTPS/TLS), access controls, secret management, rate-limiting, and
              the principle of data minimisation. No system is perfectly secure, but we take reasonable technical
              and organisational measures appropriate to the sensitivity of the data. If a breach is likely to
              affect you, we will notify you and the Data Protection Board as required by the DPDP Act.
            </p>
          </Section>

          <Section title="12. your rights (dpdp act 2023)">
            <p>You have the right to:</p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>Access a summary of the personal data we hold about you and how we process it.</li>
              <li>Correct, complete, or update inaccurate personal data.</li>
              <li>Erase your personal data (&quot;right to be forgotten&quot;).</li>
              <li>Withdraw any consent at any time.</li>
              <li>Nominate another person to exercise these rights if you die or become incapacitated.</li>
              <li>Grievance redressal (see §15).</li>
            </ul>
            <p className="mt-3">
              Exercise these in the App&apos;s{' '}
              <a href="/me" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">Settings</a>{' '}
              (Download my data / Delete my data) or email{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">{CONTACT_EMAIL}</a>.
              We respond within statutory timelines.
            </p>
          </Section>

          <Section title="13. children &amp; age">
            <p>
              The App is intended for users <strong className="text-cream">18 years and older</strong> (it
              surfaces bars and alcohol-serving venues). Under the DPDP Act, anyone under 18 is a child, and we
              do not knowingly process a child&apos;s personal data without verifiable consent of a parent or
              lawful guardian. We do not profile or target advertising at children. If you believe a minor has
              provided us data, email{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">{CONTACT_EMAIL}</a>{' '}
              and we will delete it.
            </p>
          </Section>

          <Section title="14. third-party links">
            <p>
              The App links out to restaurants&apos; own pages, map and directions providers, and ordering or
              reservation partners. Once you leave the App, those sites have their own privacy policies, which
              we don&apos;t control. Please review them before sharing information there.
            </p>
          </Section>

          <Section title="15. grievance redressal">
            <p>
              If you have a complaint about how your personal data is handled, contact our Grievance Officer,
              {' '}{PROPRIETOR}, at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">{CONTACT_EMAIL}</a>.
              We acknowledge within 48 hours and aim to resolve within 30 days. If you are not satisfied, you
              may escalate to the <strong className="text-cream">Data Protection Board of India</strong> under
              the DPDP Act.
            </p>
          </Section>

          <Section title="16. changes to this policy">
            <p>
              We may update this policy as the App and the law evolve. For material changes we will re-prompt
              your consent in the App and update the version and effective date above. Continued use after an
              update means you have read the current version.
            </p>
          </Section>

        </div>

        <div className="mt-12 pt-8 border-t border-canvas-600">
          <p className="text-micro font-mono uppercase tracking-[0.16em] text-cream-dim text-center leading-relaxed">
            {OPERATOR.toLowerCase()} · udyam-registered sole proprietorship · {PLACE_OF_BUSINESS.toLowerCase()}<br />
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-magenta hover:text-cream transition">{CONTACT_EMAIL}</a>
          </p>
        </div>
      </div>
    </section>
  )
}

function Section({ title, children }) {
  return (
    <div>
      <h2 className="display text-h3 lowercase tight text-acid mb-3">{title}</h2>
      <div className="text-cream-muted text-lead leading-relaxed">{children}</div>
    </div>
  )
}
