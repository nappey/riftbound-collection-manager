// One forgiving text search for every search box: capitals, accents,
// apostrophes and other punctuation don't matter, so "kaisa", "kai'sa" and
// "kai sa" all find "Kai'Sa - Daughter of the Void".

const cache = new Map(); // card names are folded again on every keystroke
const CACHE_MAX = 20000;
// Shorter joined-up queries would match by accident ("ins" in "In Sand").
const JOIN_MIN = 4;

/** Lowercase words with single spaces: "Dr. Mundo - Expert" → "dr mundo expert". */
export function fold(text) {
  const key = String(text ?? '');
  let out = cache.get(key);
  if (out === undefined) {
    out = key.normalize('NFD').replace(/[\u0300-\u036f'’‘`´]/g, '').toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (cache.size >= CACHE_MAX) cache.clear();
    cache.set(key, out);
  }
  return out;
}

// Does `text`, with its spaces closed up, have `joined` starting at one of its words?
function joinedMatch(text, joined) {
  const words = text.split(' ');
  return words.some((_, i) => words.slice(i).join('').startsWith(joined));
}

/**
 * A query → a test over one or more texts, or null if there's nothing to search
 * for. Matches the query as typed, run together, or all its words in any order.
 */
export function searcher(query) {
  const q = fold(query);
  if (!q) return null;
  const words = q.split(' ');
  const joined = words.join('');
  return (...texts) => {
    const all = texts.map(fold);
    return all.some((t) => t.includes(q) || (joined.length >= JOIN_MIN && joinedMatch(t, joined)))
      || (words.length > 1 && words.every((w) => all.some((t) => t.includes(w))));
  };
}

/** Lower is better: exact, prefix, word prefix, then any other match. -1: no match. */
export function searchScore(text, query) {
  const t = fold(text), q = fold(query);
  if (!q) return -1;
  if (t === q) return 0;
  if (t.startsWith(q) || (q.length >= JOIN_MIN && t.replaceAll(' ', '').startsWith(q.replaceAll(' ', '')))) return 1;
  if (` ${t}`.includes(` ${q}`)) return 2;
  return searcher(query)(text) ? 3 : -1;
}
