// Card pictures come as ~1 MB files. Both image hosts can send a smaller copy,
// so lists and grids ask for one (a 360px WebP is ~25 KB) and only the card
// window, deck images and prints use the full picture.
export function cardThumb(url, width) {
  if (!url) return url;
  if (url.startsWith('https://cmsassets.rgpub.io/sanity/images/')) {
    return `${url}${url.includes('?') ? '&' : '?'}w=${width}&fm=webp&q=80`;
  }
  // TCGplayer only has fixed sizes.
  if (width <= 400) return url.replace(/_in_1000x1000\.jpg$/, '_in_400x400.jpg');
  return url;
}
