import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as cmsApi from '../../api/cms.js';
import SiteBuildCard from './SiteBuildCard.jsx';

const STATUS_STYLES = {
  draft: { bg: 'bg-gray-100', text: 'text-gray-500', label: 'Draft' },
  in_review: { bg: 'bg-amber-50', text: 'text-amber-600', label: 'In review' },
  published: { bg: 'bg-emerald-50', text: 'text-emerald-600', label: 'Published' },
};

/** The review queue the spec promised: "All", or only what awaits an editor. */
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'in_review', label: 'In review' },
];

function StatusPill({ status }) {
  const s = STATUS_STYLES[status] || STATUS_STYLES.draft;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${s.bg} ${s.text}`}>
      {s.label}
    </span>
  );
}

export default function BlogPostsPage() {
  const [posts, setPosts] = useState([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    cmsApi.listPosts(filter === 'all' ? undefined : { status: filter })
      .then(({ posts: rows, viewer }) => {
        if (cancelled) return;
        setPosts(rows || []);
        setCanPublish(!!viewer?.canPublish);
      })
      .catch(() => { if (!cancelled) setError('Could not load posts'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filter]);

  async function handleCreate(e) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    setCreating(true);
    setError('');
    try {
      const { post } = await cmsApi.createPost({ title });
      navigate(`/superadmin/blog/${post._id}`);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create post');
      setCreating(false);
    }
  }

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <SiteBuildCard canPublish={canPublish} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Blog</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading...' : `${posts.length} post${posts.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        <button
          type="button"
          className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-gray-700"
          onClick={() => setShowNewForm((v) => !v)}
        >
          New post
        </button>
      </div>

      {showNewForm && (
        <form onSubmit={handleCreate} className="flex items-center gap-2 rounded-2xl bg-black/[0.02] p-4">
          <label className="sr-only" htmlFor="new-post-title">Title</label>
          <input
            id="new-post-title"
            autoFocus
            className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm"
            placeholder="Post title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <button
            type="submit"
            disabled={creating || !newTitle.trim()}
            className="whitespace-nowrap rounded-lg bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
          >
            Create
          </button>
        </form>
      )}

      <div className="flex gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`rounded-full px-3 py-1 text-[13px] font-medium ${
              filter === f.key ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-600 hover:bg-black/[0.07]'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{error}</div>}

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : posts.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          {filter === 'in_review' ? (
            <p className="text-[15px] font-medium text-gray-400">Nothing is waiting for review</p>
          ) : (
            <>
              <p className="text-[15px] font-medium text-gray-400">No posts yet</p>
              <p className="mt-1 text-[13px] text-gray-300">Click "New post" to write the first one</p>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
          <table className="min-w-full divide-y divide-gray-100 text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-gray-400">
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {posts.map((p) => (
                <tr
                  key={p._id}
                  role="row"
                  tabIndex={0}
                  className="cursor-pointer hover:bg-gray-50"
                  onClick={() => navigate(`/superadmin/blog/${p._id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') navigate(`/superadmin/blog/${p._id}`);
                  }}
                >
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {p.title}
                    {p.aiDrafted && (
                      <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        AI draft · unverified
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3"><StatusPill status={p.status} /></td>
                  <td className="px-4 py-3 text-gray-500">{p.category}</td>
                  <td className="px-4 py-3 text-gray-500">{p.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
