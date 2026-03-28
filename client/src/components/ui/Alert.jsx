export default function Alert({ variant = 'error', children, className = '' }) {
  const styles = {
    error:
      'rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800',
    success:
      'rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800',
    warning:
      'rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900',
  };
  return (
    <div role="alert" className={`${styles[variant]} ${className}`}>
      {children}
    </div>
  );
}
