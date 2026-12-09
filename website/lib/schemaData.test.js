// Every page whose copy is still served from code must already be in the
// shape of its schema and meet policy — that is what makes a wave's seed a
// plain copy (spec, "Testing → Schemas"). Empty until the first wave
// registers code content in lib/codeContent.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CODE_CONTENT } from './codeContent.js';
import { routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';

test('every code-content entry is a page in the registry', () => {
  for (const route of Object.keys(CODE_CONTENT)) {
    assert.ok(routeEntry(route), `lib/codeContent.js has "${route}", which is not in server/src/cms/pure/siteRoutes.js`);
  }
});

test('code content fits its schema and meets policy', () => {
  for (const [route, content] of Object.entries(CODE_CONTENT)) {
    const key = routeEntry(route)?.schemaKey;
    const schema = Object.hasOwn(SCHEMAS, key) ? SCHEMAS[key] : null;
    assert.ok(schema, `${route} registers code content, but its schema "${key}" is not in pure/schemas/`);
    const { errors } = checkPage({ route, schema, content, live: content, level: 'policy' });
    assert.deepEqual(errors, [], `${route}:\n  ${errors.map((e) => e.message).join('\n  ')}`);
  }
});
