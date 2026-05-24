import { jsonLd } from "@/lib/seo/schema";

export default function QuickAnswer({ question, answer }) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "Question",
    name: question,
    acceptedAnswer: { "@type": "Answer", text: answer },
  };
  return (
    <section className="my-8 bg-surface-raised border border-surface-border rounded-lg p-6 max-w-3xl mx-auto">
      <p className="text-xs uppercase tracking-wider text-amber-500 mb-2 font-medium">Quick answer</p>
      <h2 className="text-lg font-medium text-text-primary mb-3">{question}</h2>
      <p className="text-text-secondary leading-relaxed">{answer}</p>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(schema)} />
    </section>
  );
}
