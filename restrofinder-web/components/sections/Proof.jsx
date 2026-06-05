import { PROOF } from "@/content/copy";

/**
 * Parses the PROOF string to highlight number-containing tokens in gold.
 * "22,000+ Mumbai places · Real review intelligence · Zero paid rankings."
 */
function ProofTokens({ text }) {
  const parts = text.split(" · ");
  return (
    <span>
      {parts.map((part, i) => (
        <span key={i}>
          {i > 0 && (
            <span
              aria-hidden="true"
              className="mx-4 inline-block h-1 w-1 rounded-full align-middle"
              style={{ background: "var(--color-accent)", opacity: 0.5 }}
            />
          )}
          <span
            className="inline"
            style={
              /\d/.test(part) ? { color: "var(--color-accent)", fontWeight: 600 } : {}
            }
          >
            {part}
          </span>
        </span>
      ))}
    </span>
  );
}

export default function Proof() {
  return (
    <section
      className="py-16 md:py-20"
      style={{ background: "var(--color-primary)" }}
      aria-label="Key stats"
    >
      <div className="mx-auto max-w-5xl px-6 text-center">
        <p
          className="text-[1.375rem] leading-[1.55] text-white md:text-2xl"
          style={{ fontFamily: "var(--font-serif)" }}
        >
          <ProofTokens text={PROOF} />
        </p>
      </div>
    </section>
  );
}
