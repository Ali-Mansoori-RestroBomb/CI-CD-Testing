/**
 * Page content schemas, keyed by the schemaKey in siteRoutes.js.
 *
 * Empty until the first cutover wave. Each wave (Plans 3–5) adds its pages'
 * schemas here in the same change that reshapes those pages' copy in
 * website/data/ to match, and website/lib/schemaData.test.js proves the data
 * fits before anything is seeded.
 *
 * A schema is { key, version, tokens, fields, priceFigureExempt?, migrate? }:
 *   version            ≥ 1; bump it whenever `fields` changes shape, and give
 *                      migrate() a path from the previous version.
 *   tokens             the {tokens} this page's copy may use.
 *   fields             descriptors from ../fields.js.
 *   priceFigureExempt  top-level field names whose rupee figures are not a
 *                      price we charge (a demo bill, a spoken example) — the
 *                      NOT_OUR_PRICING allowlist in website/lib/pricing.test.js.
 *   migrate            (content, fromVersion) → content at `version`. The only
 *                      function a schema may hold; serializeSchema drops it.
 */

import { FIELD_TYPES } from '../fields.js';
import { TOKENS } from '../tokens.js';
import legal from './legal.js';
import glossary from './glossary.js';
import faq from './faq.js';
import blogIndex from './blogIndex.js';
import bookDemo from './bookDemo.js';
import pricing from './pricing.js';
import home from './home.js';

export const SCHEMAS = {
  legal,
  glossary,
  faq,
  blogIndex,
  bookDemo,
  pricing,
  home,
};

export function schemaFor(key, schemas = SCHEMAS) {
  return Object.hasOwn(schemas, key) ? schemas[key] : null;
}

/** What the editor receives: the schema as JSON, without migrate. */
export function serializeSchema(schema) {
  if (!schema) return null;
  const data = { ...schema };
  delete data.migrate;
  return JSON.parse(JSON.stringify(data));
}

export function migrateContent(schema, content, fromVersion) {
  if (content === null || content === undefined) return null;
  if (fromVersion === schema.version) return content;
  if (fromVersion > schema.version) {
    throw new Error(`${schema.key}: content is at version ${fromVersion}, newer than the schema's ${schema.version}`);
  }
  if (typeof schema.migrate !== 'function') {
    throw new Error(`${schema.key}: content is at version ${fromVersion} but the schema (version ${schema.version}) has no migrate()`);
  }
  return schema.migrate(content, fromVersion);
}

function fieldProblems(field, path, out) {
  if (!FIELD_TYPES.includes(field?.type)) {
    out.push(`field "${path}" is not a field descriptor`);
    return;
  }
  if (field.type === 'group') {
    for (const [key, child] of Object.entries(field.fields || {})) fieldProblems(child, `${path}.${key}`, out);
  }
  if (field.type === 'list') fieldProblems(field.item, `${path}[]`, out);
}

export function schemaProblems(schema) {
  const problems = [];
  if (!schema || typeof schema.key !== 'string' || !schema.key) problems.push('key must be a non-empty string');
  if (!Number.isInteger(schema?.version) || schema.version < 1) problems.push('version must be a whole number of at least 1');
  if (!Array.isArray(schema?.tokens)) {
    problems.push('tokens must be a list');
  } else {
    for (const t of schema.tokens) if (!Object.hasOwn(TOKENS, t)) problems.push(`token "${t}" is not a token the site knows`);
  }
  const fields = schema?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
    problems.push('fields must be an object of at least one field');
  } else {
    for (const [key, field] of Object.entries(fields)) fieldProblems(field, key, problems);
  }
  if (schema?.priceFigureExempt !== undefined) {
    if (!Array.isArray(schema.priceFigureExempt)) problems.push('priceFigureExempt must be a list of field names');
    else for (const k of schema.priceFigureExempt) if (!fields || !Object.hasOwn(fields, k)) problems.push(`priceFigureExempt names "${k}", which is not a top-level field`);
  }
  if (schema?.migrate !== undefined && typeof schema.migrate !== 'function') problems.push('migrate must be a function');
  return problems;
}
