import usePressTap from './usePressTap.js';

/**
 * A <button> whose tap goes through the board's press tracker (a tap is down+up
 * on the same control, not the same element). A hook cannot run inside `.map`,
 * so every board button is one of these. `id` becomes `data-kds-nav`.
 * `ignore` swallows the tap without natively disabling (keeps D-pad focus).
 */
export default function PressButton({ tracker, id, onTap, disabled, ignore, isScreen, className, children, ...rest }) {
  const press = usePressTap(tracker, id, onTap, { disabled: disabled || ignore });
  return (
    <button type="button" data-kds-nav={id} disabled={disabled}
      style={isScreen ? { touchAction: 'none' } : undefined}
      className={`${className || ''} data-[pressed]:brightness-75`} {...rest} {...press}>
      {children}
    </button>
  );
}
