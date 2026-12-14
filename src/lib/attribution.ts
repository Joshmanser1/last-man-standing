// Campaign attribution is disabled. Operational invite URLs are handled separately.
export function captureAttribution(_pathname: string, _search: string): void {}
export function getAttributionForJoin(_joinCode: string) {
  return { firstAttribution: null, joinAttribution: null };
}
