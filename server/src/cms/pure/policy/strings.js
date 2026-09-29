/** Every text, textarea and cell string in a page's content, with its path. */
export function contentStrings(schema, content) {
  const out = [];
  const walk = (field, value, path) => {
    if (field.type === 'text' || field.type === 'textarea' || field.type === 'cell') {
      if (typeof value === 'string') out.push({ path, value });
      return;
    }
    if (field.type === 'group' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(field.fields)) walk(child, value[key], path ? `${path}.${key}` : key);
      return;
    }
    if (field.type === 'list' && Array.isArray(value)) {
      value.forEach((item, i) => walk(field.item, item, `${path}[${i}]`));
    }
  };
  walk({ type: 'group', fields: schema.fields }, content, '');
  return out;
}
