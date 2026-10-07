/**
 * The Brain's nightly par suggestion (S13). Two questions, asked by the list,
 * the banner and the sheet, so they live in one place.
 */

/** A suggestion exists and would change the par. */
export function hasParSuggestion(row) {
  return row?.suggestedPar != null && row.suggestedPar !== row.par;
}

/** No par is set (0 means unset — see stockStatus on the server) but the Brain has one. */
export function needsParFromSuggestion(row) {
  return row?.suggestedPar != null && !(Number(row.par) > 0);
}
