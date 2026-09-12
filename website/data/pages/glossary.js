/** /glossary in the shape of the "glossary" schema. Terms come from data/glossary.js. */

import { GLOSSARY } from '../glossary.js';

export const GLOSSARY_PAGE = {
  hero: {
    eyebrow: 'Glossary',
    title: 'The words the software uses,',
    titleAccent: 'in plain ones.',
    sub: 'Every trade has its shorthand and restaurant software has more than most. Nothing here is a feature of ours — these are the industry terms, defined.',
  },
  seeItWorking: 'See it working',
  terms: GLOSSARY.map((t) => ({ term: t.term, full: t.full ?? '', definition: t.definition, related: t.related ?? '' })),
};
