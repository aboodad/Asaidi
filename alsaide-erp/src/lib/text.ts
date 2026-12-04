/** Arabic-aware normalisation for search: ignores hamza forms, taa marbuta, alef maqsura, diacritics and tatweel. */
export function normalizeAr(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ranks items against a query from the first letter: exact code > name starts with > a word starts with > contains.
 * Every typed word must match somewhere (name, extra text or code).
 */
export function rankSearch<T>(items: T[], query: string, fields: (item: T) => { name: string; extra?: string | null; codes?: Array<string | null | undefined> }): T[] {
  const q = normalizeAr(query);
  if (!q) return items;
  const words = q.split(' ');
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const f = fields(item);
    const name = normalizeAr(f.name);
    const hay = `${name} ${normalizeAr(f.extra ?? '')} ${(f.codes ?? []).filter(Boolean).join(' ').toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) continue;
    let score = 1;
    if ((f.codes ?? []).some((c) => c && c.toLowerCase() === q)) score = 100;
    else if (name.startsWith(q)) score = 50;
    else if (name.split(' ').some((w) => w.startsWith(words[0]))) score = 20;
    scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.item);
}
