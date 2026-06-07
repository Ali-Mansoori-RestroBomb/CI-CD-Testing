export default function PhoneMockup({ children, width = 280 }) {
  return (
    <div
      className="relative mx-auto rounded-[2.6rem] border-[10px] border-[#1B1330] bg-[#1B1330] shadow-[0_30px_80px_-20px_rgba(255,46,147,0.45)]"
      style={{ width }}
    >
      {/* neon edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px rounded-[2.6rem]"
        style={{ boxShadow: "inset 0 0 0 1px rgba(199,255,60,0.25)" }}
      />
      <div className="overflow-hidden rounded-[2rem] bg-[var(--color-bg)] aspect-[9/19.5]">
        {children}
      </div>
    </div>
  );
}
