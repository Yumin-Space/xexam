const seen = new Set<string>();
/** true the first time it is asked for `key`: a picture moves once, not again each time the page is drawn anew */
export function once(key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}
