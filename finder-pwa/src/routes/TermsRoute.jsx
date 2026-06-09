{/* Terms of Use. Have a lawyer review before launch and fill the registration
    constants below with the firm's real details. */}

// TermsRoute — Terms of Use page (/terms).
// Readable pre-consent so users can review before accepting on the ConsentRoute.

import { useNavigate } from 'react-router-dom'

// ── Operator / registration details — FILL before launch ──────────────────────
// Restrobomb (and RestroFinder) is a PRODUCT of StoresA2Z, a sole-proprietorship
// firm registered under the Udyam (MSME) scheme — NOT an incorporated company.
const OPERATOR = 'StoresA2Z'
const PROPRIETOR = '[Proprietor full legal name]'        // also the Grievance Officer
const UDYAM = '[UDYAM-XX-00-0000000]'                    // Udyam (MSME) registration number
const PLACE_OF_BUSINESS = 'Mumbai, Maharashtra, India'
const CONTACT_EMAIL = 'privacy@restrobomb.com'
const LIABILITY_CAP = '₹1,000 (Indian Rupees one thousand)'
const EFFECTIVE = '10 June 2026'
const VERSION = 'v2.0'
// ──────────────────────────────────────────────────────────────────────────────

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
          effective {EFFECTIVE.toLowerCase()} · {VERSION} · a {OPERATOR.toLowerCase()} product
        </p>

        <div className="flex flex-col gap-10 text-cream-muted leading-relaxed">

          <Section title="1. who we are &amp; acceptance">
            <p>
              The <strong className="text-cream">Restrobomb / RestroFinder</strong> app (the &quot;App&quot;) is
              a product of <strong className="text-cream">{OPERATOR}</strong>, a sole-proprietorship firm
              registered under the Udyam (MSME) scheme of the Government of India ({UDYAM}). {OPERATOR} is not an
              incorporated company. In these Terms, &quot;we&quot;, &quot;us&quot; and &quot;our&quot; mean
              {OPERATOR} (the proprietor).
            </p>
            <p className="mt-3">
              By tapping &quot;Accept &amp; continue&quot; or by using the App, you agree to these Terms and to
              our{' '}
              <a href="/privacy" className="text-flame underline decoration-flame/40 hover:decoration-flame transition">Privacy Policy</a>.
              If you do not agree, do not use the App.
            </p>
          </Section>

          <Section title="2. eligibility">
            <p>
              You must be <strong className="text-cream">18 years or older</strong> and capable of forming a
              binding contract under Indian law to use the App (the App surfaces bars and alcohol-serving
              venues). By using it, you confirm that you meet these requirements.
            </p>
          </Section>

          <Section title="3. what the app does">
            <p>
              The App helps you <strong className="text-cream">discover</strong> restaurants in Mumbai (and
              expanding cities) using natural-language search and AI recommendations. It is a discovery tool:
              we are <strong className="text-cream">not</strong> a restaurant, a food-delivery service, a
              payment processor, or a booking agent. Ordering, reservations, and payments happen on the
              restaurant&apos;s or a partner&apos;s own platform, under their terms.
            </p>
          </Section>

          <Section title="4. your account">
            <p>
              Some features let you sign in (e.g. with Google) to sync your taste profile and saved places. You
              are responsible for activity under your account and for keeping your sign-in secure. We may
              suspend or terminate accounts that breach these Terms or pose a risk to the App or other users.
            </p>
          </Section>

          <Section title="5. acceptable use">
            <p>You agree not to:</p>
            <ul className="list-disc pl-5 space-y-2 mt-3">
              <li>Use the App for any purpose unlawful under applicable Indian law.</li>
              <li>Scrape, crawl, reverse-engineer, or extract data from the App in bulk, or use it to build a competing dataset or service.</li>
              <li>Submit false, misleading, defamatory, obscene, or infringing content (including fake tags or reviews).</li>
              <li>Attempt to bypass rate limits, security controls, age gates, or consent mechanisms.</li>
              <li>Upload malware, or interfere with the App&apos;s operation or other users&apos; use of it.</li>
              <li>Misrepresent your identity or impersonate any person or entity.</li>
            </ul>
          </Section>

          <Section title="6. content you submit">
            <p>
              You keep ownership of what you create in the App (&quot;I went here&quot; tags, vibe tags,
              feedback). By submitting it, you grant {OPERATOR} a worldwide, royalty-free, non-exclusive licence
              to host, store, reproduce, and display that content to operate and improve the App, and to use it
              in <strong className="text-cream">anonymised, aggregated</strong> form. You confirm you have the
              right to submit it and that it doesn&apos;t infringe anyone&apos;s rights or break the law. We may
              remove content that violates these Terms.
            </p>
          </Section>

          <Section title="7. feedback">
            <p>
              If you send us suggestions or ideas about the App, you grant us a perpetual, irrevocable,
              royalty-free right to use them without obligation or compensation to you.
            </p>
          </Section>

          <Section title="8. third-party content &amp; links">
            <p>
              Restaurant listings, menus, hours, ratings, and photos come from restaurants, data aggregators,
              and map providers, and may be incomplete, outdated, or inaccurate. We do not endorse any
              restaurant and are not responsible for the quality, safety, pricing, or availability of any food
              or service. <strong className="text-cream">Always verify hours, menus, and prices directly with
              the restaurant.</strong> Links to third-party sites are provided for convenience and are governed
              by those sites&apos; own terms.
            </p>
          </Section>

          <Section title="9. ai features">
            <p>
              The concierge uses AI to interpret queries and rank suggestions. AI output{' '}
              <strong className="text-cream">may be inaccurate, incomplete, or out of date</strong>, and is for
              general information only — not professional, dietary, medical, or legal advice. Use your own
              judgement, especially for allergens and dietary needs. Where you grant the &quot;Help improve our
              AI&quot; consent, we may use <strong className="text-cream">anonymised, aggregated</strong> data
              to improve and, in future, train our own models, as described in the{' '}
              <a href="/privacy" className="text-flame underline decoration-flame/40 hover:decoration-flame transition">Privacy Policy</a>.
            </p>
          </Section>

          <Section title="10. intellectual property">
            <p>
              The App&apos;s software, design, branding, and original content are owned by {OPERATOR} or its
              licensors and are protected by law. We grant you a limited, personal, non-transferable,
              revocable licence to use the App for its intended purpose. You may not copy, distribute, modify,
              or create derivative works from it without our written permission.
            </p>
          </Section>

          <Section title="11. service provided &quot;as-is&quot;">
            <p>
              The App is provided <strong className="text-cream">&quot;as-is&quot; and &quot;as-available&quot;</strong>
              {' '}without warranties of any kind, express or implied, including fitness for a particular purpose,
              accuracy of restaurant data, or uninterrupted, error-free availability. We may modify, suspend, or
              discontinue any part of the App at any time.
            </p>
          </Section>

          <Section title="12. limitation of liability">
            <p>
              To the maximum extent permitted by law, {OPERATOR} (the proprietor) shall not be liable for any
              indirect, incidental, special, or consequential damages, or for loss of data, profits, or
              goodwill, arising from your use of the App. Our total aggregate liability for any claim relating
              to the App or these Terms shall not exceed <strong className="text-cream">{LIABILITY_CAP}</strong>,
              regardless of the form of the claim. Nothing in these Terms excludes liability that cannot be
              excluded under applicable law.
            </p>
          </Section>

          <Section title="13. indemnity">
            <p>
              You agree to indemnify and hold {OPERATOR} (the proprietor) harmless from any claim, loss, or
              expense (including reasonable legal fees) arising out of your misuse of the App, your content, or
              your breach of these Terms or of any law or third-party right.
            </p>
          </Section>

          <Section title="14. suspension &amp; termination">
            <p>
              You may stop using the App at any time and delete your data from Settings. We may suspend or end
              your access if you breach these Terms, misuse the App, or where required by law. Sections that by
              their nature should survive termination (e.g. intellectual property, limitation of liability,
              indemnity, governing law) will continue to apply.
            </p>
          </Section>

          <Section title="15. governing law &amp; grievances">
            <p>
              These Terms are governed by the laws of India. Subject to applicable law, the courts at
              <strong className="text-cream"> Mumbai, Maharashtra</strong> have exclusive jurisdiction over any
              dispute.
            </p>
            <p className="mt-3">
              For complaints about content or these Terms, contact our Grievance Officer, {PROPRIETOR}, at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-flame underline decoration-flame/40 hover:decoration-flame transition">{CONTACT_EMAIL}</a>.
              We acknowledge within 48 hours and aim to resolve within a reasonable time, consistent with
              applicable Indian law.
            </p>
          </Section>

          <Section title="16. general">
            <p>
              These Terms and the Privacy Policy are the entire agreement between you and us about the App. If
              any part is held unenforceable, the rest stays in effect. Our not enforcing a right isn&apos;t a
              waiver of it. You may not assign your rights under these Terms; we may assign ours to a successor
              of the business. We are not liable for failures caused by events beyond our reasonable control.
            </p>
          </Section>

          <Section title="17. changes">
            <p>
              We may amend these Terms as the App and the law evolve. Material changes will be highlighted via
              an in-app notice and reflected in the version and effective date above. Continued use after the
              effective date constitutes acceptance.
            </p>
          </Section>

          <Section title="18. contact">
            <p>
              Questions about these Terms?{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-flame underline decoration-flame/40 hover:decoration-flame transition">{CONTACT_EMAIL}</a>
              {' '}— {OPERATOR}, {PLACE_OF_BUSINESS}.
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
      <h2 className="display text-h3 lowercase tight text-flame mb-3">{title}</h2>
      <div className="text-cream-muted text-lead leading-relaxed">{children}</div>
    </div>
  )
}
