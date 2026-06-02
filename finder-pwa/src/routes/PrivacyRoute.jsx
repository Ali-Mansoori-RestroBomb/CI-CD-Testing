{/* DPDP placeholder copy — MUST be reviewed by a lawyer before launch. */}

// PrivacyRoute — Privacy Policy page (/privacy).
// Readable pre-consent so users can review before accepting on the ConsentRoute.

import { useNavigate } from 'react-router-dom'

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
        <p className="text-caption font-mono uppercase tracking-[0.16em] text-cream-dim mb-10">
          effective 1 June 2026 · v1.0 · restrobomb internet pvt. ltd.
        </p>

        <div className="flex flex-col gap-10 text-cream-muted leading-relaxed">

          <Section title="1. who we are">
            <p>
              Restrobomb Internet Pvt. Ltd. (&quot;Restrobomb&quot;, &quot;we&quot;, &quot;us&quot;) operates the Restrobomb Finder
              progressive web app (the &quot;App&quot;). We are a data fiduciary under the Digital Personal Data
              Protection Act, 2023 (India).
            </p>
            <p className="mt-3">
              <strong className="text-cream">Contact / Grievance Officer:</strong>{' '}
              <a href="mailto:privacy@restrobomb.com" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                privacy@restrobomb.com
              </a>
              {' '}— we respond within 72 hours.
            </p>
          </Section>

          <Section title="2. data we collect">
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong className="text-cream">Device identifier</strong> — a random UUID generated locally
                in your browser. Never tied to your real identity unless you sign in.
              </li>
              <li>
                <strong className="text-cream">Search text</strong> — the query you type or speak. Sent to
                AI providers only if you grant AI consent.
              </li>
              <li>
                <strong className="text-cream">Approximate location</strong> — coarse GPS/IP area (city /
                neighbourhood) used to surface nearby restaurants. Only if you grant location consent.
                We never store raw coordinates.
              </li>
              <li>
                <strong className="text-cream">Anonymous usage events</strong> — page views, feature taps,
                session start/end. Only if you grant analytics consent. No cross-site tracking. No ad
                identifiers.
              </li>
              <li>
                <strong className="text-cream">Profile data</strong> (optional, if you sign in via OAuth) —
                display name and email provided by your identity provider. Used only to sync your taste
                profile across devices.
              </li>
            </ul>
          </Section>

          <Section title="3. purposes of processing">
            <ul className="list-disc pl-5 space-y-2">
              <li>Providing AI-powered restaurant search and personalised recommendations.</li>
              <li>Surfacing restaurants near your location.</li>
              <li>Improving the App&apos;s relevance and reliability (analytics).</li>
              <li>Improving and, in the future, training our own recommendation models (only with your explicit consent — see section 3a below).</li>
              <li>Fraud prevention and platform safety.</li>
            </ul>
            <p className="mt-3">
              We do <strong className="text-cream">not</strong> sell your data, use it for behavioural
              advertising, or share it with third parties beyond the sub-processors listed below.
            </p>
          </Section>

          <Section title="3a. improving our AI">
            <p>
              With your consent (&quot;Help improve our AI&quot; purpose), we use{' '}
              <strong className="text-cream">anonymized and aggregated</strong> data — your searches and
              feedback with personal identifiers removed — to improve our recommendations and,{' '}
              <strong className="text-cream">in the future, may train our own recommendation models</strong>.
              This anonymized data is not linked to you.
            </p>
            <p className="mt-3">
              Our current third-party AI providers (including such as Anthropic, OpenAI){' '}
              <strong className="text-cream">do not use your data to train their models</strong>. We process
              your search text under data-processing agreements that prohibit training on customer data.
            </p>
            <p className="mt-3">
              You can withdraw this consent at any time in{' '}
              <a href="/me" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                Settings
              </a>{' '}
              → &quot;Help improve our AI&quot; toggle. Withdrawal does not affect any anonymized data that has
              already been aggregated, as it is no longer linked to you.
            </p>
          </Section>

          <Section title="4. sub-processors">
            <p>
              We share data with the following trusted service providers only to the extent necessary for
              the stated purpose:
            </p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>
                <strong className="text-cream">AI providers</strong> (including such as Anthropic, OpenAI) —
                receive your <em>search text only</em> to interpret natural-language queries. No identity,
                no location, no analytics data is sent. Sub-processors may themselves use subcontractors
                subject to equivalent protections.
              </li>
              <li>
                <strong className="text-cream">MongoDB Atlas</strong> — cloud database hosting restaurant
                catalogue and aggregate usage data.
              </li>
              <li>
                <strong className="text-cream">Supabase</strong> — managed Postgres for user profiles and
                preference data.
              </li>
              <li>
                <strong className="text-cream">Google Maps source data</strong> — provides place information,
                coordinates, and photos for restaurant listings.
              </li>
            </ul>
            <p className="mt-3 text-cream-dim text-caption font-mono uppercase tracking-[0.15em]">
              ↑ this list is updated as sub-processors change.
            </p>
          </Section>

          <Section title="5. cross-border transfers">
            <p>
              Some of our sub-processors operate servers outside India (including the United States and
              European Union). By using the App you acknowledge that your data may be processed in those
              jurisdictions. We rely on standard contractual clauses or equivalent safeguards where required.
            </p>
          </Section>

          <Section title="6. retention">
            <p>
              Search queries and usage events are retained for a maximum of <strong className="text-cream">90 days</strong>,
              after which they are deleted or irreversibly anonymised. Device identifiers are retained for
              as long as your local storage is intact or until you request deletion. Profile data (signed-in
              users) is retained until you delete your account.
            </p>
          </Section>

          <Section title="7. your rights (dpdp act 2023)">
            <p>Under the DPDP Act you have the right to:</p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>Access a summary of the personal data we hold about you.</li>
              <li>Correct inaccurate personal data.</li>
              <li>Erase your personal data (&quot;right to be forgotten&quot;).</li>
              <li>Withdraw consent at any time without affecting the lawfulness of prior processing.</li>
              <li>Nominate a person to exercise these rights on your behalf.</li>
            </ul>
            <p className="mt-3">
              Exercise these rights via the{' '}
              <strong className="text-cream">Settings panel</strong> in the App (
              <a href="/me" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                /me
              </a>
              ) — Download my data / Delete my data — or by emailing{' '}
              <a href="mailto:privacy@restrobomb.com" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                privacy@restrobomb.com
              </a>.
            </p>
          </Section>

          <Section title="8. children">
            <p>
              This App is not directed at persons under 13 years of age. If you believe a child under 13
              has provided personal data, please contact us at{' '}
              <a href="mailto:privacy@restrobomb.com" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                privacy@restrobomb.com
              </a>{' '}
              and we will promptly delete it.
            </p>
          </Section>

          <Section title="9. changes to this policy">
            <p>
              We may update this policy from time to time. If we make material changes, we will re-prompt
              your consent in the App. The &quot;effective&quot; date at the top indicates the latest revision.
            </p>
          </Section>

          <Section title="10. grievance redressal">
            <p>
              If you have a complaint about how we handle your personal data, you may contact our Grievance
              Officer at{' '}
              <a href="mailto:privacy@restrobomb.com" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                privacy@restrobomb.com
              </a>.
              We will acknowledge within 48 hours and resolve within 30 days. You may also escalate to the
              Data Protection Board of India once it is established.
            </p>
          </Section>

        </div>

        <div className="mt-12 pt-8 border-t border-canvas-600">
          <p className="text-micro font-mono uppercase tracking-[0.16em] text-cream-dim text-center">
            restrobomb internet pvt. ltd. · mumbai, india ·{' '}
            <a href="mailto:privacy@restrobomb.com" className="text-magenta hover:text-cream transition">
              privacy@restrobomb.com
            </a>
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
