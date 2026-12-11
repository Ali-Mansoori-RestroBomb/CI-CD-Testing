/** A frosted surface. `strong` raises opacity for long-form text (spec §8). */
export default function GlassPanel({ as: Tag = 'div', strong = false, className = '', children, ...rest }) {
  return (
    <Tag className={`glass ${strong ? 'glass-strong' : ''} rounded-3xl ${className}`} {...rest}>
      {children}
    </Tag>
  );
}
