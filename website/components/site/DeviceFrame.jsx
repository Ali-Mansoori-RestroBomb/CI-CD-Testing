const KIND = {
  tablet: 'max-w-md rounded-[1.75rem] p-3',
  phone: 'max-w-[300px] rounded-[2rem] p-2.5',
  tv: 'max-w-2xl rounded-2xl p-3',
};

export default function DeviceFrame({ kind = 'tablet', caption, children, className = '' }) {
  return (
    <figure className={`mx-auto ${className}`}>
      <div className={`bg-ink shadow-2xl ${KIND[kind]}`}>
        <div className="overflow-hidden rounded-[1.15rem] bg-paper-raised">
          {children}
        </div>
      </div>
      {caption && <figcaption className="mt-3 text-center text-sm text-ink-faint">{caption}</figcaption>}
    </figure>
  );
}
