{/* DPDP placeholder copy — MUST be reviewed by a lawyer before launch. */}

// TermsRoute — Terms of Use page (/terms).
// Readable pre-consent so users can review before accepting on the ConsentRoute.

import { useNavigate } from 'react-router-dom'

export default function TermsRoute() {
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
          className="sticker bg-flame text-canvas inline-flex mb-5"
          style={{ '--sticker-tilt': '1.5deg' }}
        >
          ✦ terms of use
        </span>

        <h1 className="display text-h1 tight text-cream mb-2 leading-tight">
          the rules,<br />
          <span className="text-flame">plainly.</span>
        </h1>
        <p className="text-caption font-mono uppercase tracking-[0.16em] text-cream-dim mb-10">
          effective 1 June 2026 · v1.0 · restrobomb internet pvt. ltd.
        </p>

        <div className="flex flex-col gap-10 text-cream-muted leading-relaxed">

          <Section title="1. acceptance">
            <p>
              By tapping &quot;Accept &amp; continue&quot; or by using the Restrobomb Finder App, you agree to
              these Terms. If you do not agree, do not use the App.
            </p>
          </Section>

          <Section title="2. what the app does">
            <p>
              Restrobomb Finder helps you discover restaurants in Mumbai (and expanding cities) using
              natural-language search. Restaurant listings, menus, and photos are sourced from third-party
              data providers; we do not guarantee their accuracy or completeness.
            </p>
          </Section>

          <Section title="3. acceptable use">
            <p>You agree not to:</p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>Use the App for any illegal purpose under applicable Indian law.</li>
              <li>Scrape, reverse-engineer, or extract data from the App in bulk.</li>
              <li>Submit false, misleading, or defamatory content (e.g. fake reviews).</li>
              <li>Attempt to circumvent rate limits, security controls, or consent mechanisms.</li>
              <li>Use the App if you are under 13 years of age.</li>
            </ul>
          </Section>

          <Section title="4. third-party content">
            <p>
              Restaurant information displayed in the App is provided by restaurants, data aggregators,
              and map providers. We do not endorse any restaurant and are not responsible for the quality,
              safety, or accuracy of food or services offered. Always verify hours and menus directly with
              the restaurant.
            </p>
          </Section>

          <Section title="5. intellectual property">
            <p>
              All App content, design, and code is the property of Restrobomb Internet Pvt. Ltd. or its
              licensors. You may not reproduce, distribute, or create derivative works without our written
              permission.
            </p>
          </Section>

          <Section title="5a. ai improvement and training">
            <p>
              Where you have granted the &quot;Help improve our AI&quot; consent, we may use{' '}
              <strong className="text-cream">anonymized and aggregated</strong> data derived from your usage
              to improve our recommendation systems and, in the future, train our own models.
              Improvement and training use <strong className="text-cream">anonymized data only</strong> —
              your identity is removed before any such use.
            </p>
          </Section>

          <Section title="6. disclaimer — service &quot;as-is&quot;">
            <p>
              The App is provided <strong className="text-cream">&quot;as-is&quot; and &quot;as-available&quot;</strong> without
              warranties of any kind, express or implied, including but not limited to fitness for a
              particular purpose, accuracy of restaurant data, or uninterrupted availability. To the
              maximum extent permitted by law, Restrobomb shall not be liable for any indirect,
              incidental, or consequential damages arising from your use of the App.
            </p>
          </Section>

          <Section title="7. limitation of liability">
            <p>
              Our total aggregate liability to you for any claim arising out of or related to these Terms
              shall not exceed ₹500 (Indian Rupees five hundred). This limitation applies regardless of
              the form of the claim.
            </p>
          </Section>

          <Section title="8. governing law">
            <p>
              These Terms are governed by the laws of India. Any disputes shall be subject to the
              exclusive jurisdiction of the courts in Mumbai, Maharashtra.
            </p>
          </Section>

          <Section title="9. changes">
            <p>
              We may amend these Terms from time to time. Continued use after the effective date of any
              change constitutes acceptance. Material changes will be highlighted via an in-app notice.
            </p>
          </Section>

          <Section title="10. contact">
            <p>
              Questions about these Terms?{' '}
              <a href="mailto:privacy@restrobomb.com" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
                privacy@restrobomb.com
              </a>
              {' '}— Restrobomb Internet Pvt. Ltd., Mumbai, India.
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
      <h2 className="display text-h3 lowercase tight text-flame mb-3">{title}</h2>
      <div className="text-cream-muted text-lead leading-relaxed">{children}</div>
    </div>
  )
}
