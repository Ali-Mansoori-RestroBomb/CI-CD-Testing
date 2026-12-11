import FoodBackground from "../ui/FoodBackground";

const STATS = [
  { big: "ALL", label: "of Mumbai, read", tone: "lime" },
  { big: "100%", label: "Ranked by real reviews", tone: "heat" },
  { big: "₹0", label: "Paid rankings, ever", tone: "amber" },
];

export default function Proof() {
  return (
    <section className="relative overflow-hidden px-5 py-16 sm:px-6 md:py-20" aria-label="Key stats">
      <FoodBackground variant="b" />
      <div className="relative z-10 mx-auto max-w-6xl">
        <div className="grid gap-6 rounded-[2rem] glass-strong p-8 sm:grid-cols-3 md:p-12">
          {STATS.map((s, i) => {
            const color =
              s.tone === "heat" ? "#FF6FB4" : s.tone === "amber" ? "var(--color-amber)" : "var(--color-lime)";
            return (
              <div key={i} className="text-center">
                <p
                  className="font-extrabold leading-none text-[clamp(2.6rem,7vw,4rem)]"
                  style={{ color, textShadow: `0 0 30px ${color}55`, fontFamily: "var(--font-display)" }}
                >
                  {s.big}
                </p>
                <p className="mt-3 text-sm font-bold uppercase tracking-wider text-[var(--color-ink-dim)]">
                  {s.label}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
