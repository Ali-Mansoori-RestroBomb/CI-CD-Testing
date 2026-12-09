function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden>
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
    </svg>
  );
}

/**
 * `as` lets a Button render as something else — in practice react-router's Link,
 * so a navigation action can look like a button.
 *
 * This used to be ignored: Button always rendered a native <button>, so
 * `<Button as={Link} to="/x">` produced `<button as="[object Object]" to="/x">`
 * with no click handler at all. It looked right and did nothing. Four buttons on
 * the Spots page were dead this way, which is what "the Add spot button is not
 * working" turned out to be.
 */
export default function Button({
  as: Component = 'button',
  type = 'button',
  variant = 'primary',
  size = 'default',
  disabled = false,
  loading = false,
  className = '',
  children,
  ...props
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition duration-200 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-60 disabled:pointer-events-none';
  const variants = {
    primary: 'bg-primary-600 text-white hover:bg-primary-700',
    secondary: 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
    ghost: 'text-gray-700 hover:bg-gray-100',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-sm',
    default: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-base',
  };
  const isNativeButton = Component === 'button';
  return (
    <Component
      // `type` and `disabled` are button-only attributes; on an anchor they are
      // meaningless and React would warn. A disabled link is styled and made
      // inert instead, since anchors have no disabled state.
      {...(isNativeButton
        ? { type, disabled: disabled || loading }
        : { 'aria-disabled': disabled || loading || undefined })}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {loading ? <span className="sr-only">Loading</span> : children}
    </Component>
  );
}
