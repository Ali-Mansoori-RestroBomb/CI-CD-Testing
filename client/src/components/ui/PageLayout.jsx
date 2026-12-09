export default function PageLayout({ children, className = '' }) {
  return (
    <div
      className={`flex min-h-screen items-center justify-center bg-gray-50 p-4 ${className}`}
    >
      {children}
    </div>
  );
}
