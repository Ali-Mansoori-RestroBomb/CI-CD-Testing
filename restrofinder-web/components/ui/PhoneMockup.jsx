export default function PhoneMockup({ children }) {
  return (
    <div className="relative mx-auto w-[280px] rounded-[2.5rem] border-[10px] border-[var(--color-primary)] bg-[var(--color-primary)] shadow-2xl">
      <div className="overflow-hidden rounded-[1.9rem] bg-white aspect-[9/19.5]">{children}</div>
    </div>
  );
}
