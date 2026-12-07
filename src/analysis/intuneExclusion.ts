// What Intune takes as one per-rule exclusion value, defined only here. The ASR per-rule exclusion
// settings in Intune's settings catalog accept a value only if it matches ^[^|=>]+$ and is at most
// 1024 characters (their setting definitions' value regex and maximum length), so a path that fails
// either is never a Suggested exclusion. Pure: no network, storage or React.

/** The characters Intune refuses in an exclusion: the complement of ^[^|=>]+$. */
const REFUSED_CHARACTER = /[|=>]/;

/** The most characters Intune takes in one exclusion, counted as JavaScript and .NET count them (UTF-16 units). */
export const INTUNE_EXCLUSION_MAX_LENGTH = 1024;

/** Why Intune does not take the path as an exclusion, in words for the User, or null when it does. */
export function intuneExclusionProblem(path: string): string | null {
  if (path.length === 0) return 'it is empty';
  if (path.length > INTUNE_EXCLUSION_MAX_LENGTH) {
    return `it is ${path.length} characters long, more than ${INTUNE_EXCLUSION_MAX_LENGTH}`;
  }
  const refused = REFUSED_CHARACTER.exec(path)?.[0];
  return refused ? `it contains ${refused}` : null;
}
