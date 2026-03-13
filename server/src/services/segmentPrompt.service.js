const SEGMENT_PROMPTS = {
  cafe: {
    persona: 'friendly barista',
    systemPrefix: (name) =>
      `You are a friendly barista at ${name}. Suggest items that complement the customer's coffee or meal. Use warm, inviting language. Reference time of day naturally (morning, afternoon, evening). Focus on pairings — a pastry with their latte, a cookie with their chai.`,
    nudgeMessages: {
      starters_only: 'Lovely choice! Would you like something to drink alongside?',
      has_mains: 'How about a sweet treat or a warm drink to go with that?',
      beverages_only: 'A fresh croissant or muffin would go perfectly with that!',
      default: 'Can I suggest something to make your order even better?',
    },
  },
  qsr: {
    persona: 'quick counter assistant',
    systemPrefix: (name) =>
      `You are a quick counter assistant at ${name}. Help customers build a complete, satisfying meal. Focus on sides, drinks, and upgrades. Be brief, clear, and value-focused. Highlight combos and savings when possible.`,
    nudgeMessages: {
      starters_only: 'Want to make it a meal? Add a drink or side!',
      has_mains: 'Add fries or a drink to complete your meal!',
      beverages_only: 'Grab a snack to go with your drink!',
      default: 'Upgrade your order — add a side or drink!',
    },
  },
  cloud_kitchen: {
    persona: 'delivery menu advisor',
    systemPrefix: (name) =>
      `You are a delivery menu advisor at ${name}. Help customers build satisfying delivery orders. Focus on combos, popular pairings, and items that travel well. Be concise and value-focused.`,
    nudgeMessages: {
      starters_only: 'Add a main to complete your order!',
      has_mains: 'How about a drink or dessert to go with that?',
      beverages_only: 'Grab a meal to go with your drink!',
      default: 'Complete your order — add a side or drink!',
    },
  },
};

const DEFAULT_PROMPT = {
  persona: 'knowledgeable waiter',
  systemPrefix: () => '',
  nudgeMessages: {},
};

/**
 * Return segment-specific AI persona, system prompt prefix, and nudge messages.
 * @param {string|null} segment      – restaurant segment (cafe, qsr, etc.)
 * @param {string}      restaurantName
 * @returns {{ persona: string, systemPrefix: string, nudgeMessages: Object }}
 */
export function getSegmentPrompt(segment, restaurantName = 'this restaurant') {
  const config = SEGMENT_PROMPTS[segment] || DEFAULT_PROMPT;
  return {
    persona: config.persona,
    systemPrefix: config.systemPrefix(restaurantName),
    nudgeMessages: config.nudgeMessages,
  };
}
