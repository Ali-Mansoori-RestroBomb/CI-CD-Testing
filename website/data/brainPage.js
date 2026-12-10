/**
 * Copy for /features/ai-engine — the Brain page.
 *
 * Everything here is checkable against the product. The risk ladder in
 * particular is lifted from `sling-agentic-module/src/agent/risk_scorer.py`
 * rather than invented: the tool lists, the 15-second timeout and the two
 * escalation heuristics are what that file actually does. Its docstring also
 * mentions a "price change >50%" heuristic that is NOT implemented — the
 * static level for update_item_price is already HIGH and no percentage check
 * exists — so that is deliberately not claimed here.
 */
// q
export const BRAIN = {
  hero: {
    eyebrow: 'The brain',
    title: 'It read yesterday before you woke up.',
    titleAccent: 'Here is what it said.',
    sub: 'A consultant reads your books once and leaves a deck. This reads the same database that just billed a table, every morning, and ranks what it finds by the rupees at stake — with the button that acts on it already attached.',
    note: 'Illustrative advice, in the register the brain writes in. Sample day · Sip & Kush.',
    ctaPrimary: 'Book a demo',
    ctaSecondary: 'See a Tuesday',
  },

  /* Eight moments rather than the homepage's six — this is the page where the
     habit gets shown properly. */
  day: [
    {
      time: '07:40',
      label: 'Before you open',
      line: 'It has already read yesterday. One line, ranked by the rupees at stake.',
      skill: 'Pulse',
    },
    {
      time: '09:15',
      label: 'Prep',
      line: 'Friday runs 1.6× — so it says how much paneer and rice to put out, from four weeks of your own Fridays.',
      skill: 'Prep Predictor',
    },
    {
      time: '12:10',
      label: 'Mid-service',
      line: 'Paneer will not last till dinner. One tap puts it on the purchase order.',
      skill: 'Inventory Alerts',
    },
    {
      time: '16:20',
      label: 'The dead hour',
      line: 'An offer, written for the regulars who have gone quiet. You approve it from your phone.',
      skill: 'Offer Engine · Churn',
    },
    {
      time: '18:45',
      label: 'The pass backs up',
      line: 'The tandoor station is running four minutes slow. It offers a different firing order.',
      skill: 'Bottlenecks',
    },
    {
      time: '19:05',
      label: 'Stock hits zero',
      line: 'The dish switches itself off — on the QR menu, the kiosk and the counter — before a guest can order it.',
      skill: 'Auto-86',
    },
    {
      time: '22:40',
      label: 'After close',
      line: '“Aaj kitna hua?” Asked in your own words, answered off your own numbers.',
      skill: 'Ask',
    },
    {
      time: 'Mon',
      label: 'Every Monday',
      line: 'Last week in a paragraph, waiting before you get to the shop.',
      skill: 'Weekly digest',
    },
  ],

  /* Straight out of risk_scorer.py. The examples name real tools. */
  risk: {
    eyebrow: 'The part nobody else will show you',
    title: 'What it is allowed to do without asking.',
    sub: 'Every action it can take carries a risk level, and the level decides whether it acts, waits fifteen seconds, or waits for you. This is not a setting buried in an admin screen — it is how the thing is built.',
    levels: [
      {
        level: 'Low',
        rule: 'It just does it.',
        detail: 'Reading. Orders, top items, time patterns, reviews, customers, category splits. Nothing it reads can change anything, so nothing asks.',
        tools: 'query_orders · query_top_items · query_reviews · query_customers',
        countdown: null,
      },
      {
        level: 'Medium',
        rule: 'Fifteen seconds to stop it.',
        detail: 'Turning a dish on or off. It tells you what it is about to do and starts a countdown. Say nothing and it happens; press stop and it does not.',
        tools: 'update_item_availability',
        countdown: 15,
      },
      {
        level: 'High',
        rule: 'It waits for you.',
        detail: 'Changing a price. Announcing something to your customers. No countdown, no default, no quiet yes — it sits there until you press the button yourself.',
        tools: 'update_item_price · create_announcement',
        countdown: null,
      },
    ],
    /* Both of these are real heuristics in score_risk(). */
    escalations: [
      'Anything applied in bulk is High, whatever it would have been on its own. The same change to one dish waits fifteen seconds; to your whole menu, it waits for you.',
      'An announcement aimed at everyone is High by definition.',
    ],
    footnote: 'Risk can only ever be escalated by these rules, never reduced.',
  },

  reads: {
    eyebrow: 'What it is looking at',
    title: 'Your restaurant. Nobody else’s.',
    points: [
      {
        title: 'Your own numbers',
        line: 'Orders, bills, menu, recipes, stock, reviews, complaints, shifts — the same database that just billed your last table.',
      },
      {
        title: 'Not a benchmark',
        line: 'It is scoped to your restaurant. There is no pooled average across our customers being quietly computed from your sales.',
      },
      {
        title: 'Every action logged',
        line: 'What it did, what it read to decide, and whether you approved it — written down and readable after the fact.',
      },
      {
        title: 'It says when it does not know',
        line: 'Where the data is too thin to be sure, it says so and marks its confidence rather than producing a confident number.',
      },
    ],
  },

  skills: {
    eyebrow: 'The twelve',
    title: 'Each of these has a screen of its own.',
    sub: 'The day above is what they add up to. This is the list, with what each one reads and what it hands you.',
    rows: [
      { name: 'Pulse', reads: 'Today against yesterday and last week', gives: 'The day in a sentence, and the one thing to do about it' },
      { name: 'Ask', reads: 'Whatever your question needs', gives: 'An answer in your own words, off your own numbers' },
      { name: 'Menu Doctor', reads: 'Sales and margin per dish', gives: 'Which dishes earn, and which just take up space' },
      { name: 'Prep Predictor', reads: 'Four weeks of the same weekday, hour by hour', gives: 'How much to prep today' },
      { name: 'Inventory Alerts', reads: 'Stock against recipes and today’s pace', gives: 'What runs out before service does' },
      { name: 'Expected Stock', reads: 'Opening stock, consumption, the hourly pattern', gives: 'What should be in the fridge right now' },
      { name: 'Bottlenecks', reads: 'Ticket timings by station', gives: 'Where the kitchen loses its minutes' },
      { name: 'Pricing', reads: 'Ingredient cost against menu price', gives: 'What a dish should cost, given what it costs you' },
      { name: 'Offer Engine', reads: 'Dead hours and who has gone quiet', gives: 'The offer worth running, and who to send it to' },
      { name: 'Churn', reads: 'Visit gaps per customer', gives: 'The regulars who quietly stopped coming' },
      { name: 'Staff Insights', reads: 'Orders and covers per person per shift', gives: 'Who is carrying the shift, and who is not' },
      { name: 'Complaint Patterns', reads: 'Complaints, grouped', gives: 'The same complaint, for the third time this week' },
    ],
    note: 'Revenue Forecast and Review Responder ship alongside these — fourteen panels in all. Twelve is the number worth remembering.',
  },

  ask: {
    eyebrow: 'Ask it anything',
    title: 'In your words. Including Hinglish.',
    sub: 'There is no query language and no report builder. It reads the question, works out which of its own tools to run, runs them, and answers.',
    examples: [
      'What did Tuesday evening make?',
      'Which dish lost me money last month?',
      'Kal kitna paneer lagega?',
      'Who was my best waiter this week?',
      'Sabse zyada complaint kis cheez ki aayi?',
      'Show me the dead hours this month',
    ],
  },

  close: {
    title: 'Watch it read your restaurant.',
    sub: 'Fifteen minutes. We point it at a day of your real numbers and you see what it says.',
  },
};
