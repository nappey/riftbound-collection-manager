// The team's logo: one small picture, kept in the database as text (team_logo
// in supabase/schema.sql, which has the same limits).
export const MAX_LOGO = 200_000; // characters
const LOGO = /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** A logo some teammate saved → itself, or null if it isn't a small picture. */
export const cleanLogo = (v) => (typeof v === 'string' && v.length <= MAX_LOGO && LOGO.test(v) ? v : null);

/** Width and height that fit in a square of that size. Small pictures aren't blown up. */
export function fitLogo(w, h, size) {
  const by = Math.min(1, size / Math.max(w, h));
  return [Math.max(1, Math.round(w * by)), Math.max(1, Math.round(h * by))];
}

/** A picture file → a logo of at most 256 pixels, see-through parts kept. Throws an Error to show. */
export async function readLogo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error("That file couldn't be opened as a picture. Try a PNG or JPG."); }
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("That picture has no size. Try a PNG or JPG.");
    for (const size of [256, 192, 128]) {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = fitLogo(img.naturalWidth, img.naturalHeight, size);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const logo = cleanLogo(canvas.toDataURL('image/webp', 0.92)); // Safari gives a PNG
      if (logo) return logo;
    }
    throw new Error("That picture couldn't be made small enough. Try a simpler one.");
  } finally { URL.revokeObjectURL(url); }
}
