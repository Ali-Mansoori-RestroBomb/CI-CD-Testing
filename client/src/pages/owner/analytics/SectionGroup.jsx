/** Uppercase group header with a hairline — separates Sales / Menu / Customers / Operations. */
export default function SectionGroup({ title, children }) {
  return (
    <>
      <div className="mb-3 mt-7 flex items-center gap-2 text-[12px] font-black uppercase tracking-wider text-gray-500">
        {title}<span className="h-px flex-1 bg-gray-200" />
      </div>
      {children}
    </>
  );
}
