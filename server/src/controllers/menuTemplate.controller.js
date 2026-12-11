import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = join(__dirname, '..', 'data', 'menu-templates');

let templateCache = null;

function loadTemplates() {
  if (templateCache) return templateCache;
  const files = readdirSync(TEMPLATES_DIR).filter((f) => f.endsWith('.json'));
  templateCache = files.map((f) => {
    const data = JSON.parse(readFileSync(join(TEMPLATES_DIR, f), 'utf-8'));
    return data;
  });
  return templateCache;
}

export function listTemplates(req, res, next) {
  try {
    const templates = loadTemplates();
    const segment = req.query.segment;

    const list = templates
      .filter((t) => !segment || (t.segments && t.segments.includes(segment)))
      .map((t) => ({
        id: t.id,
        name: t.name,
        emoji: t.emoji,
        description: t.description,
        segments: t.segments,
        itemCount: t.categories.reduce((sum, c) => sum + (c.items?.length || 0), 0),
        categoryCount: t.categories.length,
        preview: t.categories
          .slice(0, 3)
          .flatMap((c) => (c.items || []).slice(0, 2).map((i) => i.name)),
      }));

    if (segment) {
      list.sort((a, b) => {
        const aMatch = a.segments.includes(segment) ? 0 : 1;
        const bMatch = b.segments.includes(segment) ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    res.json(list);
  } catch (err) {
    next(err);
  }
}

export function getTemplate(req, res, next) {
  try {
    const templates = loadTemplates();
    const template = templates.find((t) => t.id === req.params.templateId);
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }
    res.json(template);
  } catch (err) {
    next(err);
  }
}
