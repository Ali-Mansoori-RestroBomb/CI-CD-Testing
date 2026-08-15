import Link from 'next/link';
import Nav from '@/components/Nav';
import Foot from '@/components/Foot';

export const metadata = {
  title: 'Privacy Policy — RestroBomb',
  description: 'Privacy Policy for RestroBomb restaurant platform.',
};

export default function PrivacyPage() {
  return (
    <>
      <Nav variant="solid" />
      <main className="rb-legacy pt-16 min-h-screen bg-surface-base text-text-primary">
        <div className="mx-auto max-w-3xl px-6 py-16">
        <Link href="/" className="text-sm text-primary-400 hover:text-primary-300 mb-8 inline-block">
          ← Back to Home
        </Link>
        <h1 className="text-3xl font-bold mb-6">Privacy Policy</h1>
        <p className="text-text-tertiary text-sm mb-8">Last updated: {new Date().toLocaleDateString('en-IN')}</p>

        <div className="prose prose-invert prose-sm max-w-none space-y-6 text-text-secondary">
          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">1. Introduction</h2>
            <p>
              RestroBomb (&quot;we&quot;, &quot;our&quot;, or &quot;us&quot;) operates the RestroBomb platform that enables restaurants, cafes, and hotels to offer QR-based ordering, kitchen display, and related services. This Privacy Policy explains how we collect, use, and protect information when you use our website and services.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">2. Information We Collect</h2>
            <p>
              We collect information you provide when signing up, requesting a demo, or using our platform: name, email, phone number, restaurant name, city, and similar business contact details. When you use our customer-facing ordering experience, we may collect order history, device information, and preferences to improve service and personalisation.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">3. How We Use Your Information</h2>
            <p>
              We use your information to provide and improve our services, communicate with you, process orders, send notifications (e.g. order status), and comply with legal obligations. We may use aggregated or anonymised data for analytics and product improvement.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">4. Data Sharing</h2>
            <p>
              We do not sell your personal data. We may share data with service providers who assist in operating our platform (e.g. hosting, email) under strict confidentiality. We may disclose information if required by law or to protect our rights and safety.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">5. Security</h2>
            <p>
              We implement reasonable technical and organisational measures to protect your data against unauthorised access, loss, or misuse.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">6. Your Rights</h2>
            <p>
              You may request access, correction, or deletion of your personal data where applicable by law. Contact us using the details provided on our website.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mt-8 mb-2">7. Contact</h2>
            <p>
              For privacy-related questions, contact us via the lead form on our website or the contact details provided there.
            </p>
          </section>
        </div>
        </div>
      </main>
      <Foot variant="full" />
    </>
  );
}
