export default function Button({ as = "a", variant = "primary", className = "", children, ...props }) {
  const Comp = as;
  const base = "inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-base font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 cursor-pointer";
  const styles = {
    primary: "bg-[var(--color-primary)] text-white hover:bg-[var(--color-accent)]",
    ghost: "text-[var(--color-primary)] hover:text-[var(--color-accent)] underline-offset-4 hover:underline",
  };
  return <Comp className={`${base} ${styles[variant]} ${className}`} {...props}>{children}</Comp>;
}
