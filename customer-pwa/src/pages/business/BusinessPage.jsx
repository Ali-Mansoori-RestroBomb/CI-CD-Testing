import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getBusinessPage } from '../../api.js';
import { POLICY_PAGES, hoursLines, policyText } from './policyTemplates.js';

/**
 * Public business page — <slug>.restrobomb.com, and /b/:slug[/:page] on any host.
 *
 * Who the business is, how to reach it, what it sells at what price, and its
 * Terms / Privacy / Refund & Cancellation / Delivery policies. A payment gateway
 * (Razorpay) reviews exactly this before approving a store, which is why every
 * page carries the footer of policy links and the seller's legal details.
 *
 * Props (host route): `slug`, and `fallback` rendered when no such store exists.
 */
export default function BusinessPage({ slug: slugProp, page: pageProp, fallback = null }) {
  const params = useParams();
  const slug = slugProp || params.slug;
  const page = pageProp || params.page || null;
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');

  useEffect(() => {
    let off = false;
    setState('loading');
    getBusinessPage(slug)
      .then((d) => { if (!off) { setData(d); setState('ready'); } })
      .catch(() => { if (!off) setState('missing'); });
    return () => { off = true; };
  }, [slug]);

  const policy = POLICY_PAGES.find((p) => p.key === page) || null;

  useEffect(() => {
    if (data) document.title = policy ? `${policy.title} · ${data.name}` : data.name;
  }, [data, policy]);

  useEffect(() => { window.scrollTo?.(0, 0); }, [page]);

  if (state === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-gray-50 text-gray-500">Loading…</div>;
  }
  if (state === 'missing') {
    return fallback || (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 text-center text-gray-700">This restaurant could not be found.</div>
    );
  }

  const base = `/b/${data.slug}`;
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-4">
          {data.logo ? (
            <img src={data.logo} alt="" className="h-12 w-12 rounded-xl object-cover ring-1 ring-gray-200" />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary-100 text-lg font-bold text-primary-700" aria-hidden="true">
              {data.name.slice(0, 1)}
            </div>
          )}
          <div className="min-w-0">
            <Link to={base} className="block truncate text-lg font-semibold hover:underline">{data.name}</Link>
            {data.legalName && data.legalName !== data.name && (
              <p className="truncate text-sm text-gray-500">{data.legalName}</p>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6">
        {page === 'contact' ? (
          <>
            <h1 className="mb-4 text-2xl font-semibold">Contact us</h1>
            <ContactCard data={data} />
          </>
        ) : policy ? (
          <>
            <h1 className="mb-4 text-2xl font-semibold">{policy.title}</h1>
            <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-100">
              <PolicyText text={policyText(policy.key, data)} />
            </article>
          </>
        ) : page ? (
          <p className="text-gray-700">This page does not exist. <Link to={base} className="text-primary-600 underline">Go back</Link></p>
        ) : (
          <Home data={data} />
        )}
      </main>

      <footer className="border-t border-gray-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-6 text-sm text-gray-600">
          <nav aria-label="Policies" className="flex flex-wrap gap-x-5 gap-y-2">
            {POLICY_PAGES.map((p) => (
              <Link key={p.key} to={`${base}/${p.key}`} className="hover:text-gray-900 hover:underline">{p.title}</Link>
            ))}
          </nav>
          <p className="mt-4 text-xs text-gray-500">
            {data.legalName || data.name}
            {data.gstin ? ` · GSTIN ${data.gstin}` : ''}
            {data.fssai ? ` · FSSAI ${data.fssai}` : ''}
          </p>
          <p className="mt-1 text-xs text-gray-400">Online ordering by RestroBomb</p>
        </div>
      </footer>
    </div>
  );
}

function Home({ data }) {
  const orderHref = data.ordersOnline ? `/order/${data.slug}` : `/menu/${data.restaurantId}`;
  return (
    <>
      <section className="mb-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-100">
        <p className="text-gray-700">
          {data.ordersOnline
            ? 'Order online for pickup' + (data.delivers ? ' or delivery' : '') + ', and pay securely by UPI, card, net banking or wallet.'
            : 'See our menu and prices. Order and pay at the restaurant, or scan the QR code at your table.'}
        </p>
        <a href={orderHref} className="mt-4 inline-flex items-center justify-center rounded-xl bg-primary-600 px-5 py-3 font-semibold text-white hover:bg-primary-700">
          {data.ordersOnline ? 'Order online' : 'View menu'}
        </a>
      </section>

      <ContactCard data={data} />

      <section className="mt-6">
        <h2 className="mb-1 text-xl font-semibold">Menu and prices</h2>
        <p className="mb-3 text-sm text-gray-500">
          All prices in INR.{data.gstRatePercent ? ` GST at ${data.gstRatePercent}% is added on the bill.` : ''}
        </p>
        {data.menu.length === 0 ? (
          <p className="text-gray-600">The menu is being updated.</p>
        ) : (
          <div className="space-y-4">
            {data.menu.map((cat) => (
              <div key={cat.category} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
                <h3 className="mb-2 font-semibold">{cat.category}</h3>
                <ul className="divide-y divide-gray-100">
                  {cat.items.map((it, i) => (
                    <li key={`${it.name}-${i}`} className="flex items-start justify-between gap-4 py-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <VegMark veg={it.isVeg} />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{it.name}</p>
                          {it.description && <p className="text-xs text-gray-500">{it.description}</p>}
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-semibold">₹{formatPrice(it.price)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function ContactCard({ data }) {
  const hours = hoursLines(data.operatingHours);
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-100">
      <h2 className="mb-3 font-semibold">Contact</h2>
      <dl className="space-y-2 text-sm">
        {data.address && <Row label="Address">{data.address}</Row>}
        {data.phone && <Row label="Phone"><a href={`tel:${data.phone}`} className="text-primary-600 hover:underline">{data.phone}</a></Row>}
        {data.email && <Row label="Email"><a href={`mailto:${data.email}`} className="text-primary-600 hover:underline">{data.email}</a></Row>}
        {data.legalName && <Row label="Business name">{data.legalName}</Row>}
        {data.gstin && <Row label="GSTIN">{data.gstin}</Row>}
        {data.fssai && <Row label="FSSAI licence">{data.fssai}</Row>}
        {hours.length > 0 && (
          <Row label="Hours">
            <ul>{hours.map((h) => <li key={h}>{h}</li>)}</ul>
          </Row>
        )}
      </dl>
    </section>
  );
}

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3">
      <dt className="text-gray-500">{label}</dt>
      <dd className="min-w-0 break-words text-gray-900">{children}</dd>
    </div>
  );
}

/** Plain text → paragraphs; a line starting "## " is a heading. */
function PolicyText({ text }) {
  const blocks = String(text || '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="space-y-3 text-sm leading-relaxed text-gray-700">
      {blocks.map((b, i) => {
        if (b.startsWith('## ')) {
          const [head, ...rest] = b.split('\n');
          return (
            <div key={i}>
              <h2 className="mt-2 font-semibold text-gray-900">{head.slice(3)}</h2>
              {rest.length > 0 && <p className="mt-1 whitespace-pre-line">{rest.join('\n')}</p>}
            </div>
          );
        }
        return <p key={i} className="whitespace-pre-line">{b}</p>;
      })}
    </div>
  );
}

/** Indian veg / non-veg mark: square outline with a dot. */
function VegMark({ veg }) {
  const c = veg ? 'border-green-600 bg-green-600' : 'border-red-600 bg-red-600';
  return (
    <span className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${c.split(' ')[0]}`} aria-label={veg ? 'Veg' : 'Non-veg'} role="img">
      <span className={`h-1.5 w-1.5 rounded-full ${c.split(' ')[1]}`} />
    </span>
  );
}

function formatPrice(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
