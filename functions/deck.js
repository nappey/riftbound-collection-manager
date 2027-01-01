// Cloudflare Pages function for /deck?d=…: the same page everyone gets, plus the
// tags that give the link a picture and a summary in Discord. If anything goes
// wrong the page still opens, just without the preview.
import { decodeShare } from '../src/utils/shareLink.js';
import { deckEmbed, withEmbed } from '../src/utils/deckEmbed.js';

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (url.pathname !== '/deck') return Response.redirect(`${url.origin}/deck${url.search}`, 301); // the page's files load relative to /
  const page = await env.ASSETS.fetch(new URL('/', url));
  const html = await page.text();
  let embed = null;
  try {
    const payload = await decodeShare(url.searchParams.get('d') ?? '');
    if (payload) embed = deckEmbed(payload, await (await env.ASSETS.fetch(new URL('/data/embed.json', url))).json());
  } catch { /* no preview */ }
  return new Response(withEmbed(html, embed, url.href), {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate', 'x-robots-tag': 'noindex' },
  });
}
