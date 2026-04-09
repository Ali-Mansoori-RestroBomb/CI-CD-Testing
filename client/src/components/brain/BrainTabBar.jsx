const GROUP_ORDER = ['Today', 'Business', 'Deep Dive'];

export default function BrainTabBar({ tabs, activeTab, onTabChange }) {
  const grouped = GROUP_ORDER.map((group) => ({
    group,
    items: tabs.filter((t) => t.group === group),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="border-b border-gray-200">
      <nav
        className="-mb-px flex gap-0 overflow-x-auto scrollbar-hide"
        aria-label="Brain tabs"
      >
        {grouped.map((group, gi) => (
          <div key={group.group} className="flex shrink-0 items-stretch">
            {gi > 0 && (
              <div className="mx-2 my-2 w-px self-stretch bg-gray-200" />
            )}
            {group.items.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors duration-150 ${
                    isActive
                      ? 'border-orange-500 text-gray-900'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
