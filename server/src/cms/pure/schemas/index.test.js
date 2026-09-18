// The registry is empty until the first wave adds a page's schema. These
// tests pin the machinery with fixtures and hold every future schema to the
// same bar the moment it is registered.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMAS, schemaFor, serializeSchema, migrateContent, schemaProblems } from './index.js';
import { SITE_ROUTES } from '../siteRoutes.js';
import { text, group, list } from '../fields.js';

const V1 = { key: 'fixture', version: 1, tokens: [], fields: { title: text({ max: 40 }) } };
const V2 = {
  key: 'fixture',
  version: 2,
  tokens: ['priceFrom'],
  fields: { hero: group({ title: text({ max: 40 }) }), items: list({ item: text() }) },
  migrate(content, from) {
    if (from === 1) return { hero: { title: content.title }, items: [] };
    throw new Error(`no path from ${from}`);
  },
};

describe('registered schemas', () => {
  test('every registered schema is well formed and belongs to a route', () => {
    const used = new Set(SITE_ROUTES.map((r) => r.schemaKey));
    for (const [key, schema] of Object.entries(SCHEMAS)) {
      assert.equal(schema.key, key, `SCHEMAS.${key} has key "${schema.key}"`);
      assert.deepEqual(schemaProblems(schema), [], `${key} is malformed`);
      assert.ok(used.has(key), `${key} is registered but no route in siteRoutes.js uses it`);
      assert.deepEqual(JSON.parse(JSON.stringify(serializeSchema(schema))), serializeSchema(schema), `${key} does not serialize cleanly`);
    }
  });
});

describe('schemaFor', () => {
  test('finds by key and ignores inherited properties', () => {
    assert.equal(schemaFor('fixture', { fixture: V1 }), V1);
    assert.equal(schemaFor('nope', { fixture: V1 }), null);
    assert.equal(schemaFor('toString', { fixture: V1 }), null);
  });
});

describe('serializeSchema', () => {
  test('drops migrate and keeps everything else', () => {
    const out = serializeSchema(V2);
    assert.equal('migrate' in out, false);
    assert.deepEqual(out.fields, JSON.parse(JSON.stringify(V2.fields)));
    assert.equal(out.version, 2);
    assert.equal(serializeSchema(null), null);
  });
});

describe('migrateContent', () => {
  test('content already at the schema version comes back as it is', () => {
    const content = { title: 'x' };
    assert.equal(migrateContent(V1, content, 1), content);
  });

  test('older content goes through migrate', () => {
    assert.deepEqual(migrateContent(V2, { title: 'Old' }, 1), { hero: { title: 'Old' }, items: [] });
  });

  test('no content is nothing to migrate', () => {
    assert.equal(migrateContent(V2, null, 0), null);
    assert.equal(migrateContent(V2, undefined, 0), null);
  });

  test('a schema without migrate cannot upgrade older content', () => {
    assert.throws(() => migrateContent({ ...V2, migrate: undefined }, { title: 'x' }, 1), /no migrate/);
  });

  test('content newer than its schema is refused', () => {
    assert.throws(() => migrateContent(V1, { title: 'x' }, 3), /newer/);
  });
});

describe('schemaProblems', () => {
  test('a good schema has none', () => {
    assert.deepEqual(schemaProblems(V1), []);
    assert.deepEqual(schemaProblems(V2), []);
  });

  test('each defect is named', () => {
    assert.match(schemaProblems({ ...V1, key: '' }).join(), /key/);
    assert.match(schemaProblems({ ...V1, version: 0 }).join(), /version/);
    assert.match(schemaProblems({ ...V1, tokens: ['nope'] }).join(), /"nope"/);
    assert.match(schemaProblems({ ...V1, tokens: undefined }).join(), /tokens/);
    assert.match(schemaProblems({ ...V1, fields: [] }).join(), /fields/);
    assert.match(schemaProblems({ ...V1, fields: { title: { type: 'rich' } } }).join(), /"title"/);
    assert.match(schemaProblems({ ...V1, priceFigureExempt: ['missing'] }).join(), /"missing"/);
    assert.match(schemaProblems({ ...V1, migrate: 'yes' }).join(), /migrate/);
  });
});
