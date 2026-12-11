/**
 * Four drifting blurred orbs + grain. Decorative only.
 * Parent must be `relative overflow-hidden`; content above it needs `relative z-10`.
 */
export default function MeshBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <span className="rb-orb rb-orb-a" />
      <span className="rb-orb rb-orb-b" />
      <span className="rb-orb rb-orb-c" />
      <span className="rb-orb rb-orb-d" />
      <span className="rb-grain" />
    </div>
  );
}
