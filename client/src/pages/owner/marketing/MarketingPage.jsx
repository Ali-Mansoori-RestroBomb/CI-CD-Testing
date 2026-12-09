import PageHeader from '../../../components/ui/PageHeader.jsx';

/**
 * Shared frame for every Marketing Kit page.
 *
 * One container, one width, left-anchored — so Home, Campaigns, Content,
 * Reviews, Redeem and Settings all line up identically instead of each
 * floating at its own centered max-width. Pass a `title` to get the standard
 * PageHeader, or omit it and render a custom header as the first child.
 */
export default function MarketingPage({ title, description, actions, header, className = '', children }) {
  return (
    <div className={`w-full max-w-6xl ${className}`}>
      {header || (title ? <PageHeader title={title} description={description} actions={actions} /> : null)}
      {children}
    </div>
  );
}
