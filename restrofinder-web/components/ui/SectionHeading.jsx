export default function SectionHeading({ children, className = "" }) {
  return <h2 className={`text-3xl sm:text-4xl md:text-[2.75rem] leading-tight tracking-tight ${className}`}>{children}</h2>;
}
