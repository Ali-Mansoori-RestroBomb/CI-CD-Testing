import Link from 'next/link';

/**
 * The whole vocabulary a post body may use: standard Markdown elements styled
 * for the dark palette, plus five components.
 *
 * Posts written here need no `.rb-legacy` bridge — that exists for the old
 * hand-written JSX bodies, which carried light-theme utilities.
 *
 * All component props below are strings/primitives, deliberately — see
 * task-11-addendum.md §2. next-mdx-remote v6 disables MDX JavaScript
 * expressions by default; nothing in this palette needs one.
 */

const linkClass = 'text-mesh-ember underline underline-offset-2 hover:text-hi transition-colors';

export function Callout({ children }) {
  return (
    <aside className="my-8 rounded-xl border border-white/10 bg-white/[0.03] p-5 text-mid">
      {children}
    </aside>
  );
}

export function Stat({ value, label }) {
  return (
    <div className="my-8 text-center">
      <div className="text-[42px] font-semibold leading-none text-mesh-ember">{value}</div>
      <div className="mt-2 text-[13px] uppercase tracking-[.09em] text-low">{label}</div>
    </div>
  );
}

export function Compare({ children }) {
  return <div className="my-8 grid gap-4 md:grid-cols-2">{children}</div>;
}

export function CTA({ href = '/book-demo', children }) {
  return (
    <p className="my-10">
      <Link href={href} className="inline-block rounded-lg bg-mesh-ember px-5 py-3 font-medium text-void">
        {children}
      </Link>
    </p>
  );
}

export function Figure({ src, alt, caption }) {
  return (
    <figure className="my-8">
      <img src={src} alt={alt} className="w-full rounded-xl" />
      {caption && <figcaption className="mt-2 text-center text-[13px] text-low">{caption}</figcaption>}
    </figure>
  );
}

export const mdxComponents = {
  h2: (props) => <h2 className="mt-12 text-[26px] font-semibold tracking-[-.02em] text-hi md:text-[30px]" {...props} />,
  h3: (props) => <h3 className="mt-8 text-[20px] font-semibold text-hi" {...props} />,
  p: (props) => <p className="mt-5 text-[17px] leading-relaxed text-mid" {...props} />,
  ul: (props) => <ul className="mt-5 list-disc space-y-2 pl-6 text-[17px] text-mid" {...props} />,
  ol: (props) => <ol className="mt-5 list-decimal space-y-2 pl-6 text-[17px] text-mid" {...props} />,
  li: (props) => <li className="leading-relaxed" {...props} />,
  strong: (props) => <strong className="font-semibold text-hi" {...props} />,
  blockquote: (props) => <blockquote className="my-8 border-l-2 border-mesh-ember pl-5 text-mid italic" {...props} />,
  a: ({ href = '', ...props }) =>
    href.startsWith('/')
      ? <Link href={href} className={linkClass} {...props} />
      : <a href={href} className={linkClass} rel="noopener noreferrer" {...props} />,
  table: (props) => (
    <div className="my-8 overflow-x-auto">
      <table className="w-full border-collapse text-[15px] text-mid" {...props} />
    </div>
  ),
  th: (props) => <th className="border-b border-white/15 px-3 py-2 text-left font-semibold text-hi" {...props} />,
  td: (props) => <td className="border-b border-white/5 px-3 py-2" {...props} />,
  Callout, Stat, Compare, CTA, Figure,
};
