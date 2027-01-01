import { readShare } from './shareLink.js';

// The preview a deck link gets when it's pasted into Discord (or any other app
// that unfurls links). Runs in a Cloudflare function (functions/deck.js) and in
// the build script, so imports need their file extension and nothing may use
// the browser.

const DOMAINS = {
  Fury: ['🔴', '#d9483b'], Calm: ['🟢', '#3fae6b'], Mind: ['🔵', '#4a86e8'],
  Body: ['🟠', '#e8923a'], Chaos: ['🟣', '#9a55d6'], Order: ['🟡', '#e0c23c'],
};
const TEXT_MAX = 340; // Discord cuts descriptions off around 350 characters
const plain = (name) => name.replace(/\s*\([^)]*\)\s*$/, '');

/**
 * The card facts a preview needs, in a file small enough to read on every
 * request: { cards: { id: [name, type, energy] }, legends: { id: [domains, picture] } }.
 */
export function embedIndex(cards) {
  const wide = (c) => {
    const url = c?.media?.image_url ?? '';
    // Riot's image host can cut a banner out of the card: the art, without the frame or text.
    return url.startsWith('https://cmsassets.rgpub.io/sanity/images/')
      ? `${url}${url.includes('?') ? '&' : '?'}rect=150,100,564,296&w=1200&h=630&fm=jpg&q=85` : null;
  };
  const out = { cards: {}, legends: {} };
  const artByName = new Map();
  for (const c of cards) {
    out.cards[c.id] = [c.name, c.classification?.type ?? '', c.attributes?.energy ?? null];
    if (c.classification?.type === 'Legend' && wide(c) && (!artByName.has(plain(c.name)) || c.name === plain(c.name))) artByName.set(plain(c.name), wide(c));
  }
  for (const c of cards) {
    // Promo printings have no art that can be cropped, so they borrow the regular card's.
    if (c.classification?.type === 'Legend') out.legends[c.id] = [c.classification.domain ?? [], wide(c) ?? artByName.get(plain(c.name)) ?? null];
  }
  return out;
}

/** A decoded link → { title, description, color, image }, or null if it isn't a deck. */
export function deckEmbed(payload, index) {
  if (!payload || payload.kind === 'build-tree') return null;
  const has = (id) => Object.hasOwn(index.cards, id);
  const deck = readShare(payload, { hasCard: has, isFaction: (d) => Object.hasOwn(DOMAINS, d) });
  const legend = deck.id.find((id) => Object.hasOwn(index.legends, id));
  const [domains, image] = legend ? index.legends[legend] : [[], null];
  const rows = Object.entries(deck.m).map(([id, q]) => ({ id, q, name: plain(index.cards[id][0]), type: index.cards[id][1], energy: index.cards[id][2] ?? 0 }));
  const sum = (list) => list.reduce((n, r) => n + r.q, 0);
  const fields = rows.filter((r) => r.type === 'Battlefield'), main = rows.filter((r) => r.type !== 'Battlefield');
  const side = Object.values(deck.s).reduce((a, b) => a + b, 0);

  const head = [];
  if (legend) head.push(`👑 ${plain(index.cards[legend][0])}`);
  const colors = domains.filter((d) => DOMAINS[d]).map((d) => `${DOMAINS[d][0]} ${d}`);
  if (colors.length) head.push(colors.join('  '));
  head.push([`🃏 ${sum(main)} main`, fields.length && `${sum(fields)} battlefield${sum(fields) === 1 ? '' : 's'}`, side && `${side} sideboard`].filter(Boolean).join(' · '));

  // The list itself: champion first, then up the curve, for as long as it fits.
  main.sort((a, b) => (b.id === deck.ch) - (a.id === deck.ch) || a.energy - b.energy || a.name.localeCompare(b.name));
  let description = head.join('\n');
  let shown = 0;
  for (const r of main) {
    const next = `${shown ? ', ' : '\n\n'}${r.q}× ${r.name}`;
    const rest = main.length - shown - 1;
    if (description.length + next.length + (rest ? ` +${rest} more`.length : 0) > TEXT_MAX) break;
    description += next;
    shown++;
  }
  if (shown && shown < main.length) description += ` +${main.length - shown} more`;
  return { title: deck.n, description, color: DOMAINS[domains[0]]?.[1] ?? '#9d93f7', image };
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** The page's <title> and preview tags. Everything from the link is escaped. */
export function embedTags({ title, description, color, image }, url) {
  const meta = (key, name, value) => `<meta ${key}="${name}" content="${esc(value)}" />`;
  return [
    `<title>${esc(title)}</title>`,
    meta('name', 'description', description),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'Riftbound decklist'),
    meta('property', 'og:title', title),
    meta('property', 'og:description', description),
    meta('property', 'og:url', url),
    ...(image ? [
      meta('property', 'og:image', image),
      meta('property', 'og:image:width', 1200),
      meta('property', 'og:image:height', 630),
      meta('name', 'twitter:card', 'summary_large_image'),
      meta('name', 'twitter:image', image),
    ] : [meta('name', 'twitter:card', 'summary')]),
    meta('name', 'theme-color', color),
  ].join('\n    ');
}

const GENERIC = { title: 'Riftbound decklist', description: 'Open it to see the deck as cards.', color: '#9d93f7', image: null };

/** The site's page with this deck's preview in its <head>. */
export function withEmbed(html, embed, url) {
  return html
    .replace(/\s*<meta name="theme-color"[^>]*>/, '')
    .replace(/<title>[\s\S]*?<\/title>/, () => embedTags(embed ?? GENERIC, url));
}
