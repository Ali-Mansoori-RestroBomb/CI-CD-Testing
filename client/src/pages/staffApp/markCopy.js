/** The one sentence a refused or flagged mark gets. Null for an accepted one. Shared by Home and Mark for someone. */
export function refusalCopy(result) {
  if (result.accepted) return null;
  if (result.verdict === 'mock_location') return 'Fake location apps are not allowed';
  if (result.verdict === 'low_accuracy') return 'Turn on precise location and try again';
  if (result.verdict === 'no_location') return 'Turn on location and try again';
  if (result.verdict === 'outside_fence') {
    return `You're ${Math.round(result.distanceMeters)} m from the shop — marks only work at the shop`;
  }
  return 'That mark was not counted';
}
