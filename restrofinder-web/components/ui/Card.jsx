export default function Card({ className = "", children }) {
  return (
    <div
      className={`rounded-3xl glass p-7 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_50px_-16px_rgba(199,255,60,0.28)] ${className}`}
    >
      {children}
    </div>
  );
}
