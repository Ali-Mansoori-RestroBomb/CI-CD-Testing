import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import * as pagesApi from '../../api/sitePages.js';
import SiteBuildCard from './SiteBuildCard.jsx';

const STATE = {
  live: { label: 'Live', cls: 'bg-emerald-50 text-emerald-600' },
  draft: { label: 'Draft', cls: 'bg-gray-100 text-gray-500' },
  in_review: { label: 'In review', cls: 'bg-amber-50 text-amber-600' },
};

function Chip({ name, state }) {
  const s = STATE[state] || STATE.live;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-[11px] text-gray-400">{name}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${s.cls}`}>{s.label}</span>
    </span>
  );
}

/** Keep the server's registry order, grouping consecutive rows. */
function grouped(rows) {
  const groups = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.name === row.group) last.rows.push(row);
    else groups.push({ name: row.group, rows: [row] });
  }
  return groups;
}

export default function StaticPagesPage() {
  const [pages, setPages] = useState([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    pagesApi.listPages()
      .then(({ pages: rows, viewer }) => {
        setPages(rows || []);
        setCanPublish(!!viewer?.canPublish);
      })
      .catch(() => setError('Could not load pages'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Static pages</h1>
        <p className="text-sm text-gray-500">Every page of restrobomb.com except blog posts. Changes go live after an editor approves them and the site rebuilds.</p>
      </div>

      <SiteBuildCard canPublish={canPublish} />

      {loading && <p className="text-gray-500">Loading…</p>}
      {error && <p className="text-red-700">{error}</p>}

      {grouped(pages).map((group) => (
        <section key={group.name} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">{group.name}</h2>
          <ul className="divide-y rounded-lg border bg-white">
            {group.rows.map((p) => {
              return (
                <li key={p._id}>
                  <Link to={`/superadmin/pages/${p._id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50">
                    <span className="font-medium text-gray-900">{p.label}</span>
                    <span className="font-mono text-xs text-gray-400">{p.route}</span>
                    {p.route !== '@shared' && <Chip name="SEO" state={p.seoState} />}
                    <Chip name="Content" state={p.contentState} />
                    <span className="rounded bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500">
                      {p.contentSource === 'cms' ? 'Content from CMS' : 'Content from code'}
                    </span>
                    <span className="ml-auto text-xs text-gray-400">
                      {p.lastAppliedAt ? `Applied ${new Date(p.lastAppliedAt).toLocaleDateString('en-IN')}` : '—'}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
