/**
 * Page copy still served from code, by route, in the shape of its schema.
 * lib/content.js's getPage() returns an entry here while the route's
 * contentSource is 'code', and the CMS snapshot's content once it is 'cms' —
 * components get the same shape either way, so a cutover is a one-line
 * registry change.
 *
 * Empty until the first wave. A wave adds its pages here in the same change
 * that reshapes their data/ exports to match their schemas, and
 * lib/schemaData.test.js proves the fit before anything is seeded.
 */

export const CODE_CONTENT = {};
