'use client';

export default function ParallaxSection({
  children,
  speed = 0.3,
  className = '',
}) {
  return (
    <div className={`relative overflow-hidden ${className}`}>
      {children}
    </div>
  );
}
