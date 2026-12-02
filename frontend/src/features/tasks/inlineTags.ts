const INLINE_TAG = /(^|\s)#([一-龥A-Za-z0-9_·-]+)/g;
const HEX_COLOR = /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function isTagToken(name: string): boolean {
  return !HEX_COLOR.test(name);
}

/** Extract unique `#tag` names (without the leading #) from free text. A tag must start the text or follow whitespace; hex colors such as #5A4FD8 are ignored. */
export function extractInlineTags(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(INLINE_TAG)) {
    const name = match[2] ?? '';
    if (!name || !isTagToken(name)) continue;
    if (!found.some((item) => item.toLowerCase() === name.toLowerCase())) found.push(name);
  }
  return found;
}

/** Remove `#tag` tokens from text and tidy whitespace. Returns the original (trimmed) text when nothing would remain. */
export function stripInlineTags(text: string): string {
  const stripped = text
    .replace(INLINE_TAG, (full, lead: string, name: string) => (isTagToken(name) ? lead : full))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return stripped || text.trim();
}

/** Merge tag labels case-insensitively, keeping the first spelling and the original order. */
export function mergeTagNames(...groups: string[][]): string[] {
  const merged: string[] = [];
  for (const name of groups.flat()) {
    const clean = name.replace(/^#+/, '').trim();
    if (clean && !merged.some((item) => item.toLowerCase() === clean.toLowerCase())) merged.push(clean);
  }
  return merged;
}
