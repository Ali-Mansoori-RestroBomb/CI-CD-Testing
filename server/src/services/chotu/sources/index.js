/**
 * B9 — every note source, in the order they are offered a slot.
 *
 * Adding one here is the whole wiring: the runner writes what it returns, and
 * the note reaches the notebook, the strip and WhatsApp by being a ChotuNote
 * (C6). Review radar (B9.1, #219) is the exception — it lives in
 * `places.service.js` because it rides the Google refresh the sweep already
 * pays for, and moving it here would cost a second Places call.
 */
import goalPaceSource from './goalPace.js';
import stockToManagerSource from './stockToManager.js';
import walkawayCostSource from './walkawayCost.js';
import wellbeingSource from './wellbeing.js';
import leakWatchSource from './leakWatch.js';
import trialExpirySource from './trialExpiry.js';
import brainInsightsSource from './brainInsights.js';

export const SOURCES = Object.freeze([
  goalPaceSource,       // B9.5 (#223)
  stockToManagerSource, // B9.8 (#226)
  walkawayCostSource,   // B9.9 (#227)
  wellbeingSource,      // B9.4 (#222)
  leakWatchSource,      // B9.7 (#225)
  trialExpirySource,     // B10 (#228)
  brainInsightsSource,  //#314 Chotu-Notebook: Make Chotu's Notebook the Single Entry Point
]);

export { runSources } from './runner.js';
