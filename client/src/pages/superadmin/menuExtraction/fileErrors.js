// Plain-language text for each per-file failure code (spec §9). Never render the
// server's raw error string — it can carry provider internals.
export const FILE_ERROR_TEXT = {
  unreadable: 'The menu could not be read from this photo. Retake it closer, in good light, without glare.',
  too_large: 'This file is too large to process. Split the PDF or upload photos of each page.',
  incomplete: 'The page was too dense to finish. Retry, or photograph each half separately.',
  bad_output: 'The result came back malformed. Retry this page.',
  rate_limited: 'The AI service is busy. Retry in a minute.',
  provider_unavailable: 'AI extraction is unavailable right now. Contact engineering.',
  provider_error: 'The AI service returned an error. Retry this page.',
  budget: 'This upload reached its spending cap. Contact engineering if the menu is genuinely this large.',
  interrupted: 'Processing was interrupted by a server restart. Retry this page.',
  brain_unreachable: 'The extraction service could not be reached. Retry this page.',
};

export const FILE_ERROR_FALLBACK = 'This page could not be processed. Retry it.';

export const ISSUE_TEXT = {
  low_resolution: 'low resolution', blur: 'blurry', glare: 'glare', cropped: 'cropped',
  multi_column: 'multi-column — check category grouping', handwritten: 'handwritten',
  decorative_font: 'decorative font', non_latin_script: 'non-Latin script', not_a_menu: 'not a menu',
};
