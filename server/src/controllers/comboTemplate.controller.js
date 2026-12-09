import ComboTemplate from '../models/ComboTemplate.js';
import {
  validateComboTemplate,
  calculateTemplateSavings,
  validateTemplateDealPricing,
} from '../services/combo.service.js';

export async function listComboTemplates(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const templates = await ComboTemplate.find({ restaurantId }).sort({ createdAt: -1 }).lean();
    res.json(templates);
  } catch (err) {
    next(err);
  }
}

export async function createComboTemplate(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { name, price, steps } = req.body;

    if (!name || !price || !steps) {
      return res.status(400).json({ error: 'name, price, and steps are required' });
    }

    const validation = await validateComboTemplate(restaurantId, steps);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const deal = await validateTemplateDealPricing(restaurantId, steps, Number(price));
    if (!deal.valid) {
      return res.status(400).json({ error: deal.error });
    }

    const savings = await calculateTemplateSavings(restaurantId, steps, price);

    const template = await ComboTemplate.create({
      restaurantId,
      name: String(name).trim().slice(0, 100),
      price: Number(price),
      savings,
      steps: steps.map((s) => ({
        label: String(s.label).trim(),
        category: String(s.category).trim(),
        maxPicks: Math.max(1, Math.min(5, Number(s.maxPicks) || 1)),
      })),
    });

    res.status(201).json(template);
  } catch (err) {
    next(err);
  }
}

export async function updateComboTemplate(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { id } = req.params;
    const { name, price, steps, isActive } = req.body;

    const template = await ComboTemplate.findOne({ _id: id, restaurantId });
    if (!template) return res.status(404).json({ error: 'Template not found' });

    if (steps) {
      const validation = await validateComboTemplate(restaurantId, steps);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.error });
      }
      template.steps = steps.map((s) => ({
        label: String(s.label).trim(),
        category: String(s.category).trim(),
        maxPicks: Math.max(1, Math.min(5, Number(s.maxPicks) || 1)),
      }));
    }
    if (name != null) template.name = String(name).trim().slice(0, 100);
    if (price != null) template.price = Number(price);
    if (isActive != null) template.isActive = Boolean(isActive);

    if (steps || price != null) {
      const deal = await validateTemplateDealPricing(restaurantId, template.steps, template.price);
      if (!deal.valid) {
        return res.status(400).json({ error: deal.error });
      }
      template.savings = await calculateTemplateSavings(
        restaurantId, template.steps, template.price
      );
    }

    await template.save();
    res.json(template);
  } catch (err) {
    next(err);
  }
}

export async function deleteComboTemplate(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { id } = req.params;
    await ComboTemplate.findOneAndUpdate(
      { _id: id, restaurantId },
      { isActive: false }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
