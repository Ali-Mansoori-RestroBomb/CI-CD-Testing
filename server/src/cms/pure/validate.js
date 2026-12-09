/**
 * Checks page content against its schema (spec, "Validation and policy"):
 *
 *   shape    — every draft save. Types, locked values, fixed lists, max,
 *              tokens, unknown fields. A draft may be unfinished; it can
 *              never be structurally wrong.
 *   complete — submit, approve, every build. Shape, plus every required
 *              field filled and every list's min met.
 *
 * `live` is the page's live content. Locked values and fixed lists are judged
 * against it: editors change copy, never structure.
 *
 * Returns the content normalized (trimmed, line endings unified, missing
 * fields filled, omitted locked values copied from live) together with the
 * errors. Each error's `message` is a predicate fragment — "is required" —
 * that callers prefix with the path.
 */

import { tokenProblems, findTokens } from './tokens.js';

const URL_OK = /^(\/\S*|https:\/\/\S+)$/;
const HTTPS = /^https:\/\/\S+$/;

const at = (path, key) => (path ? `${path}.${key}` : key);
const index = (path, i) => `${path}[${i}]`;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Structural equality for locked values, which are plain JSON. */
export function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
  }
  return false;
}

/** The locked fields sitting directly on a list item, if the item is a group. */
export function lockedKeys(item) {
  if (item?.type !== 'group') return [];
  return Object.entries(item.fields).filter(([, f]) => f.type === 'locked').map(([k]) => k);
}

export function validateContent({ schema, content, live = null, route = '', level = 'shape' }) {
  const errors = [];
  const add = (rule, path, message) => errors.push({ rule, path, message });
  const complete = level === 'complete';
  const allowed = schema.tokens || [];

  function str(field, value, path, multiline) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be text');
      return '';
    }
    const v = multiline ? value.replace(/\r\n?/g, '\n').trim() : value.trim();
    if (!multiline && /[\r\n]/.test(v)) add('multiline', path, 'must be a single line');
    if (v.length > field.max) add('too_long', path, `is ${v.length} characters; the limit is ${field.max}`);
    if (complete && !field.optional && !v) add('required', path, 'is required');
    for (const problem of tokenProblems(v, route, allowed)) add('bad_token', path, problem);
    return v;
  }

  function address(field, value, path, pattern, rule, message) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be text');
      return '';
    }
    const v = value.trim();
    if (v && findTokens(v).length) add('bad_token', path, 'cannot hold a token — tokens work in text, not in links or images');
    else if (v && !pattern.test(v)) add(rule, path, message);
    if (complete && !field.optional && !v) add('required', path, 'is required');
    return v;
  }

  function lockedValue(value, liveValue, path) {
    if (value === undefined) {
      if (liveValue === undefined) add('locked_changed', path, 'is set by the site code and has no live value to keep');
      return liveValue;
    }
    if (!sameValue(value, liveValue)) {
      add('locked_changed', path, 'is set by the site code and cannot be changed here');
      return value;
    }
    return liveValue;
  }

  function walkGroup(field, value, liveValue, path) {
    if (value === undefined || value === null) value = {};
    if (!isObject(value)) {
      add('bad_type', path, 'must be a group of fields');
      return {};
    }
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(field.fields, key)) add('unknown_field', at(path, key), 'is not a field on this page');
    }
    const liveGroup = isObject(liveValue) ? liveValue : undefined;
    const out = {};
    for (const [key, child] of Object.entries(field.fields)) {
      out[key] = walk(child, value[key], liveGroup?.[key], at(path, key));
    }
    return out;
  }

  function walkList(field, value, liveValue, path) {
    if (value === undefined || value === null) value = [];
    if (!Array.isArray(value)) {
      add('bad_type', path, 'must be a list');
      return [];
    }
    const liveList = Array.isArray(liveValue) ? liveValue : undefined;
    if (field.max !== null && value.length > field.max) {
      add('too_many', path, `has ${value.length} items; the most it can have is ${field.max}`);
    }
    if (complete && value.length < field.min) {
      add('too_few', path, `needs at least ${field.min} item${field.min === 1 ? '' : 's'}`);
    }

    if (field.fixed) {
      if (liveList && value.length !== liveList.length) {
        add('fixed_list', path, `has ${liveList.length} items set by the site code; items cannot be added or removed`);
      }
      return value.map((item, i) => walk(field.item, item, liveList?.[i], index(path, i)));
    }

    const keys = lockedKeys(field.item);
    const keyed = field.item.type === 'locked' || keys.length > 0;
    if (!keyed) return value.map((item, i) => walk(field.item, item, undefined, index(path, i)));

    // Items keyed on a locked value point at code. They can be reordered or
    // removed, never added or re-keyed: each must match exactly one live item.
    const identity = (item) => (field.item.type === 'locked' ? item : keys.map((k) => item?.[k]));
    const pool = (liveList || []).map((item) => ({ item, id: identity(item), used: false }));
    return value.map((item, i) => {
      const match = pool.find((p) => !p.used && sameValue(p.id, identity(item)));
      if (!match) {
        add('locked_changed', index(path, i),
          'does not match an item on the live page. Items in this list point at the site code: they can be reordered or removed, not added or re-keyed');
        return item;
      }
      match.used = true;
      return walk(field.item, item, match.item, index(path, i));
    });
  }

  function cellValue(field, value, path) {
    if (value === true || value === false) return value;
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be included, not included, or a short amount');
      return '';
    }
    const v = value.trim();
    if (/[\r\n]/.test(v)) add('multiline', path, 'must be a single line');
    if (v.length > field.max) add('too_long', path, `is ${v.length} characters; the limit is ${field.max}`);
    if (v && findTokens(v).length) add('bad_token', path, 'cannot hold a token');
    if (complete && !v) add('required', path, 'needs included, not included, or a short amount');
    return v;
  }

  function walk(field, value, liveValue, path) {
    switch (field.type) {
      case 'text': return str(field, value, path, false);
      case 'textarea': return str(field, value, path, true);
      case 'url': return address(field, value, path, URL_OK, 'bad_url', 'must be a path on this site (/…) or an https:// address');
      case 'image': return address(field, value, path, HTTPS, 'bad_image', 'must be an https:// address');
      case 'locked': return lockedValue(value, liveValue, path);
      case 'group': return walkGroup(field, value, liveValue, path);
      case 'list': return walkList(field, value, liveValue, path);
      case 'cell': return cellValue(field, value, path);
      default:
        add('bad_type', path, `has an unknown field type "${field.type}" in its schema`);
        return value;
    }
  }

  if (!isObject(content)) {
    add('bad_type', 'content', 'must be a group of fields');
    return { errors, content: null };
  }
  const normalized = walkGroup({ type: 'group', fields: schema.fields }, content, live ?? undefined, '');
  return { errors, content: normalized };
}
