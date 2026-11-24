
import { brain } from '../../../services/brainClient.js';
import { hasPlanFeature } from '../../../config/plans.js';

const PANELS = [
  { key: 'pulse', topic: 'sales', screen: 'brain-pulse', feature: 'digest', load: (client, id, day) => client.pulse(id, day) },
  { key: 'inventory', topic: 'inventory', screen: 'brain-inventory', feature: 'inventory', load: (client, id) => client.inventoryAlerts(id) },
  { key: 'prep', topic: 'operations', screen: 'brain-prep', feature: 'inventory', load: (client, id, day) => client.getPrepPrediction(id, day) },
  { key: 'bottlenecks', topic: 'operations', screen: 'brain-bottlenecks', feature: 'digest', load: (client, id) => client.bottlenecks(id) },
  { key: 'menuDoctor', topic: 'menu', screen: 'brain-menu-doctor', feature: 'menuMatrix', load: (client, id) => client.menuDoctor(id) },
  { key: 'offers', topic: 'offers', screen: 'brain-offers', feature: 'deadHourOffers', load: (client, id) => client.offerSuggestions(id) },
  { key: 'churn', topic: 'customers', screen: 'brain-churn', feature: 'repeatCustomer', load: (client, id) => client.churnReport(id) },
  { key: 'forecast', topic: 'sales', screen: 'brain-forecast', feature: 'digest', load: (client, id) => client.forecast(id, 7) },
  { key: 'complaints', topic: 'reviews', screen: 'brain-complaints', feature: 'digest', load: (client, id) => client.complaintPatterns(id) },
  { key: 'staff', topic: 'staff', screen: 'brain-staff', feature: 'digest', load: (client, id) => client.staffInsights(id) },
  { key: 'pricing', topic: 'pricing', screen: 'brain-pricing', feature: 'menuMatrix', load: (client, id) => client.pricingSuggestions(id) },
];

const ARRAY_FIELDS = [
  'highlights', 'actions', 'alerts', 'inventory_warnings',
  'expiring', 'low_stock', 'bottlenecks', 'items', 'patterns',
  'complaints', 'suggestions', 'pricing', 'forecast', 'predictions',
  'insights', 'staff',
];

const TEXT_FIELDS = [
  'title', 'message', 'summary', 'description', 'reason',
  'insight', 'action', 'recommendation', 'name', 'issue',
  'alert', 'details', 'finding',
];

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function itemText(item) {
  if (typeof item === 'string') return cleanText(item);
  if (!item || typeof item !== 'object') return '';

  for (const field of TEXT_FIELDS) {
    const text = cleanText(item[field]);
    if (text) return text;
  }

  return '';
}

function collectItems(data) {
  if (!data || typeof data !== 'object') return [];

  const found = [];
  const seen = new Set();

  const add = (value, category) => {
    const text = itemText(value);
    if (!text || seen.has(text)) return;

    seen.add(text);
    found.push({ text, category });
  };

  for (const field of ARRAY_FIELDS) {
    const values = data[field];
    if (!Array.isArray(values)) continue;

    for (const value of values) add(value, field);
  }

  // Prep predictions grouped by meal slot.
  if (data.predictions && !Array.isArray(data.predictions)) {
    for (const [slot, values] of Object.entries(data.predictions)) {
      if (!Array.isArray(values)) continue;

      for (const value of values) {
        const text = itemText(value);
        if (text) add(`${slot}: ${text}`, 'prep_prediction');
      }
    }
  }

  // Menu Doctor findings grouped by quadrant.
  if (data.quadrants && typeof data.quadrants === 'object') {
    for (const [quadrant, values] of Object.entries(data.quadrants)) {
      if (!Array.isArray(values)) continue;

      for (const value of values) {
        const text = itemText(value);
        if (text) add(`${quadrant}: ${text}`, 'menu_quadrant');
      }
    }
  }

  if (typeof data.summary === 'string') {
    add(data.summary, 'pulse_summary');
  }

  if (data.at_risk_count > 0 && Array.isArray(data.at_risk)) {
    for (const customer of data.at_risk) {
      const name = cleanText(customer?.name) || 'A regular customer';
      const days = Number(customer?.days_since_last);

      add(
        `${name} may be at risk of leaving${Number.isFinite(days) ? `; last visit ${days} days ago` : ''}.`,
        'at_risk',
      );
    }
  }

  if (data.critical > 0) {
    add(`Brain reports ${data.critical} critical inventory alerts.`, 'critical_inventory');
  }

  return found;
}

function severityFor(category) {
  if ([
    'critical_inventory',
    'alerts',
    'inventory_warnings',
    'expiring',
    'low_stock',
    'bottlenecks',
    'at_risk',
  ].includes(category)) {
    return 'attention';
  }

  return 'info';
}

function stableKey(panel, text) {
  return `brain-${panel}-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100)}`;
}

export function normalizeBrainInsights(responses) {
  const specs = [];

  for (const panel of PANELS) {
    const data = responses?.[panel.key];

    for (const item of collectItems(data)) {
      specs.push({
        kind: 'morning',
        role: 'owner',
        topic: panel.topic,
        severity: severityFor(item.category),
        title: panel.key.replaceAll('_', ' '),
        body: item.text,
        lang: 'hinglish',
        facts: {
          brainPanel: panel.key,
          category: item.category,
        },
        screen: panel.screen,
        deepLink: `/chotu?view=more&tab=${panel.key}`,
        dedupeKey: stableKey(panel.key, item.text),
      });
    }
  }

  return specs;
}

// Dependency injection lets tests provide a fake Brain client.
export function createBrainInsightsSource(brainClient = brain) {
  return {
    key: 'brain_insights',
    slots: ['morning'],
    minTier: 'full',

    async collect({ restaurant, businessDay }) {
      const restaurantId = String(restaurant?._id || '');
      if (!restaurantId) return [];

      const responses = {};

      // Each endpoint fails independently.
      await Promise.all(PANELS.map(async (panel) => {
        if (!hasPlanFeature(restaurant, panel.feature)) {
            responses[panel.key] = null;
            return;
        }

        try {
          responses[panel.key] = await panel.load(
            brainClient,
            restaurantId,
            businessDay,
          );
        } catch {
          responses[panel.key] = null;
        }
      }));

      return normalizeBrainInsights(responses);
    },
  };
}

const brainInsightsSource = createBrainInsightsSource();

export default brainInsightsSource;
