export default function Button({ as = "a", variant = "primary", className = "", children, ...props }) {
  const Comp = as;
  const base =
    "inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-base font-extrabold tracking-tight transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-lime)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)] cursor-pointer";
  const styles = {
    // Acid-lime pill, ink text — the loud primary
    primary:
      "bg-[var(--color-lime)] text-[#0A0712] hover:-translate-y-0.5 hover:shadow-[0_14px_44px_-10px_rgba(199,255,60,0.65)]",
    // Heat-gradient fill
    heat:
      "text-white hover:-translate-y-0.5 hover:shadow-[0_14px_44px_-10px_rgba(255,46,147,0.6)] bg-[linear-gradient(100deg,#FF2E93,#FF5C2A_55%,#FF9E1A)]",
    // Glass outline
    glass:
      "glass text-[var(--color-ink)] hover:border-[var(--color-lime)] hover:text-[var(--color-lime)]",
    // Quiet text link
    ghost:
      "text-[var(--color-ink)] hover:text-[var(--color-lime)] underline-offset-4 hover:underline",
  };
  return (
    <Comp className={`${base} ${styles[variant]} ${className}`} {...props}>
      {children}
    </Comp>
  );
}
