/**
 * Everything a page must satisfy at one gate, in one call. The service runs
 * it at submit ('complete') and approve ('policy'); the website's prebuild
 * runs it again on exactly what will ship, so the three never disagree.
 *
 * Violations come back in the API's shape, { rule, field, message }: SEO
 * fields keep their bare names (metaTitle…), content fields are
 * "content.<path>" and their message leads with the path.
 */

import { checkSeo } from './seoRules.js';
import { validateContent } from './validate.js';
import { checkContent, POLICIES } from './policy/index.js';

export function contentViolation({ rule, path, message }) {
  return { rule, field: `content.${path}`, message: `${path} ${message}` };
}

export function checkPage({ route, schema = null, seo = null, content = null, live = content, level = 'policy', policies = POLICIES }) {
  const errors = [];
  const warnings = [];

  if (level === 'policy' && seo) {
    const result = checkSeo(seo, { route });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }

  if (content !== null && content !== undefined) {
    if (!schema) {
      errors.push({ rule: 'no_schema', field: 'content', message: 'this page has content but no content schema to check it against' });
    } else {
      const shape = validateContent({ schema, content, live, route, level: 'complete' });
      errors.push(...shape.errors.map(contentViolation));
      if (level === 'policy' && shape.errors.length === 0) {
        errors.push(...checkContent({ schema, content: shape.content, route, policies }).map(contentViolation));
      }
    }
  }

  return { errors, warnings };
}
