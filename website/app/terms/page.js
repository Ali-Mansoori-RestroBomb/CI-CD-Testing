import Link from 'next/link';
import Nav from '@/components/Nav';
import Foot from '@/components/Foot';

export const metadata = {
  title: 'Terms of Service — RestroBomb',
  description: 'Terms of Service for RestroBomb restaurant platform.',
};

export default function TermsPage() {
  return (
    <>
      <Nav variant="solid" />
      <main className="rb-legacy pt-16 min-h-screen bg-surface-base text-text-primary">
        <div className="mx-auto max-w-3xl px-6 py-16">
        <Link href="/" className="text-sm text-primary-400 hover:text-primary-300 mb-8 inline-block">
          ← Back to Home
        </Link>
        <h1 className="text-3xl font-bold mb-6">Terms of Service</h1>
        <p className="text-text-tertiary text-sm mb-8">Last updated: {new Date().toLocaleDateString('en-IN')}</p>

        <div className="prose prose-invert prose-sm max-w-none space-y-6 text-text-secondary">
          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">1. Acceptance</h2>
            <p>
              By accessing or using the RestroBomb website and platform, you agree to be bound by these Terms of Service. If you do not agree, do not use our services.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">2. Description of Service</h2>
            <p>
              RestroBomb provides a software-as-a-service platform for restaurants, cafes, and hotels, including QR-based ordering, kitchen display systems, analytics, and related features. We reserve the right to modify, suspend, or discontinue any part of the service with reasonable notice where practicable.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">3. Account and Use</h2>
            <p>
              You are responsible for maintaining the confidentiality of your account credentials and for all activity under your account. You must use the service in compliance with applicable laws and not for any illegal or unauthorised purpose. You must not attempt to gain unauthorised access to our systems or other accounts.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">4. Payment and Subscription</h2>
            <p>
              Subscription fees are as displayed on our pricing page. Payment terms (e.g. monthly, yearly) and renewal will be communicated at sign-up. We may change pricing with reasonable notice. Refunds are subject to our refund policy communicated at the time of purchase.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">5. Intellectual Property</h2>
            <p>
              RestroBomb and its content, features, and functionality are owned by us and are protected by copyright, trademark, and other laws. You may not copy, modify, or create derivative works without our written permission.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">6. Limitation of Liability</h2>
            <p>
              To the maximum extent permitted by law, RestroBomb shall not be liable for any indirect, incidental, special, or consequential damages arising from your use of the service. Our total liability shall not exceed the amount you paid us in the twelve months preceding the claim.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">7. Termination</h2>
            <p>
              We may suspend or terminate your access if you breach these terms. You may cancel your subscription in accordance with the cancellation process we provide. Upon termination, your right to use the service ceases.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">8. Contact</h2>
            <p>
              For questions about these terms, contact us via the lead form or contact details on our website.
            </p>
          </section>
        </div>
        </div>
      </main>
      <Foot variant="full" />
    </>
  );
}
