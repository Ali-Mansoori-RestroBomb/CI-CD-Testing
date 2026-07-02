// Shared variant-template constants used by both MenuManager (bulk-apply) and
// MenuItemDrawer (add/edit form). Extracted here to avoid verbatim duplication.

export const SPICE_OPTIONS = ['none', 'mild', 'medium', 'hot'];

export const VARIANT_TEMPLATES = [
  { id: 'half_full', label: 'Half / Full', variantType: 'portion', variants: [{ key: 'half', label: 'Half' }, { key: 'full', label: 'Full' }] },
  { id: 'quarter_half_full', label: 'Quarter / Half / Full', variantType: 'portion', variants: [{ key: 'quarter', label: 'Quarter' }, { key: 'half', label: 'Half' }, { key: 'full', label: 'Full' }] },
  { id: 'small_medium_large', label: 'Small / Medium / Large', variantType: 'portion', variants: [{ key: 'small', label: 'Small' }, { key: 'medium', label: 'Medium' }, { key: 'large', label: 'Large' }] },
  { id: 'single_double', label: 'Single / Double', variantType: 'portion', variants: [{ key: 'single', label: 'Single' }, { key: 'double', label: 'Double' }] },
  { id: 'hot_iced', label: 'Hot / Iced', variantType: 'serving', variants: [{ key: 'hot', label: 'Hot' }, { key: 'iced', label: 'Iced' }] },
  { id: 'by_piece', label: 'By Piece (1pc, 2pc, 4pc, 6pc)', variantType: 'piece', variants: [{ key: '1pc', label: '1pc' }, { key: '2pc', label: '2pc' }, { key: '4pc', label: '4pc' }, { key: '6pc', label: '6pc' }] },
  { id: 'handi_plate', label: 'Handi / Plate', variantType: 'serving', variants: [{ key: 'handi', label: 'Handi' }, { key: 'plate', label: 'Plate' }] },
  { id: 'plate_bowl_thali', label: 'Plate / Bowl / Thali', variantType: 'serving', variants: [{ key: 'plate', label: 'Plate' }, { key: 'bowl', label: 'Bowl' }, { key: 'thali', label: 'Thali' }] },
  { id: 'ac_non_ac', label: 'AC / Non-AC (zone pricing)', variantType: 'zone', variants: [{ key: 'ac', label: 'AC' }, { key: 'non_ac', label: 'Non-AC' }] },
  { id: 'custom', label: 'Custom', variantType: 'custom', variants: [] },
];

export const CAFE_TEMPLATE_ORDER = ['small_medium_large', 'hot_iced', 'single_double', 'by_piece', 'half_full', 'quarter_half_full', 'handi_plate', 'plate_bowl_thali', 'ac_non_ac', 'custom'];

export const CLOUD_KITCHEN_EXCLUDED_TEMPLATES = new Set(['ac_non_ac', 'handi_plate', 'plate_bowl_thali']);

export function getOrderedTemplates(segment) {
  let templates = VARIANT_TEMPLATES;
  if (segment === 'cloud_kitchen') {
    templates = templates.filter((t) => !CLOUD_KITCHEN_EXCLUDED_TEMPLATES.has(t.id));
  } else if (segment === 'cafe') {
    templates = [...templates].sort((a, b) => {
      const ai = CAFE_TEMPLATE_ORDER.indexOf(a.id);
      const bi = CAFE_TEMPLATE_ORDER.indexOf(b.id);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
  }
  return templates;
}
