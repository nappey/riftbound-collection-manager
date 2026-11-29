// Compose a deck (legend(s) + chosen champion + main deck, battlefields,
// sideboard and optionally the bench) onto a single canvas
// and download it as a PNG. Card images come from external CDNs; in the
// packaged/Electron app, main.cjs injects CORS headers so the canvas stays
// clean and can be exported.

const BG = '#0f0f17';
const FG = '#f2f2f5';
const MUTED = '#8a8a98';
const SUB = '#c8c8d0';
const CARD_BG = '#1c1c26';

function loadFromSrc(src, cors) {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadImage(url) {
  if (!url) return null;
  // In Electron, fetch via the main process (no CORS) → data URL, which never
  // taints the canvas. Falls back to a CORS image load in the browser.
  const bridge = typeof window !== 'undefined' ? window.__electron__ : null;
  if (bridge?.fetchImageDataUrl) {
    try {
      const dataUrl = await bridge.fetchImageDataUrl(url);
      if (dataUrl) {
        const img = await loadFromSrc(dataUrl, false);
        if (img) return img;
      }
    } catch { /* fall through to direct load */ }
  }
  const direct = await loadFromSrc(url, true);
  if (direct) return direct;
  // The web build has no main process to fetch through, and the card CDN sends
  // no CORS headers, so a direct load can't be drawn to an exportable canvas.
  // wsrv.nl is a public image proxy that re-serves the image with CORS
  // allowed (capped at 900px wide — plenty for the export's card sizes).
  if (/^https?:\/\//i.test(url) && !url.startsWith(window.location.origin)) {
    return loadFromSrc(`https://wsrv.nl/?url=${encodeURIComponent(url)}&w=900&we&output=png`, true);
  }
  return null;
}

function roundRectPath(ctx, x, y, w, h, r) {
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Draw a card image with cover-fit (object-fit: cover, top-aligned) into a rounded box.
function drawCard(ctx, img, name, x, y, w, h) {
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.save();
  ctx.clip();
  if (img) {
    const ir = img.width / img.height;
    const tr = w / h;
    let sw, sh;
    if (ir > tr) { sh = img.height; sw = sh * tr; } else { sw = img.width; sh = sw / tr; }
    const sx = (img.width - sw) / 2;
    ctx.drawImage(img, sx, 0, sw, sh, x, y, w, h);
  } else {
    ctx.fillStyle = CARD_BG;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = MUTED;
    ctx.font = '11px Geist, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(name ?? '', x + w / 2, y + h / 2, w - 12);
    ctx.textAlign = 'left';
  }
  ctx.restore();
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawQty(ctx, qty, x, y, w) {
  const text = `×${qty}`;
  ctx.font = '700 13px "Geist Mono", monospace';
  const bw = ctx.measureText(text).width + 12;
  const bh = 20;
  const bx = x + w - bw - 5;
  const by = y + 5;
  roundRectPath(ctx, bx, by, bw, bh, 5);
  ctx.fillStyle = 'rgba(0,0,0,0.78)';
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + bw / 2, by + bh / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
}

// ── deck image ──────────────────────────────────────────────────

// Resolve a CSS color (including var() and oklch with calc) to a value the
// canvas understands, by letting the browser compute it on a probe element.
// The image picks up the app's active theme this way; fallbacks cover the
// rare case where the token isn't defined.
function cssColor(value, fallback) {
  if (typeof document === 'undefined') return fallback;
  const el = document.createElement('span');
  el.style.color = fallback;
  el.style.color = value;
  el.style.display = 'none';
  document.body.appendChild(el);
  const out = getComputedStyle(el).color;
  el.remove();
  return out || fallback;
}

// The same color at a given opacity — works for rgb() and oklch() strings
// because color-mix does the conversion.
const withAlpha = (color, a) => cssColor(`color-mix(in srgb, ${color} ${Math.round(a * 100)}%, transparent)`, color);

// Draw an image cover-fit into a box. `alignY` 0 = top, 0.5 = centre.
function drawCover(ctx, img, x, y, w, h, alignY = 0) {
  const ir = img.width / img.height;
  const tr = w / h;
  let sw, sh;
  if (ir > tr) { sh = img.height; sw = sh * tr; } else { sw = img.width; sh = sw / tr; }
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) * alignY;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

// A card with a colored under-glow, rounded corners, a hairline edge and a
// soft top-left sheen.
function drawCardFancy(ctx, img, name, x, y, w, h, {
  radius = 10, edge = 'rgba(255,255,255,0.16)', alignY = 0, glow = 'rgba(0,0,0,0.6)', glowBlur = 22,
} = {}) {
  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = glowBlur;
  ctx.shadowOffsetY = 8;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = CARD_BG;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  if (img) {
    drawCover(ctx, img, x, y, w, h, alignY);
  } else {
    ctx.fillStyle = MUTED;
    ctx.font = '12px Geist, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name ?? '', x + w / 2, y + h / 2, w - 16);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }
  // Sheen: a faint diagonal highlight across the top-left of the card.
  const sheen = ctx.createLinearGradient(x, y, x + w * 0.9, y + h * 0.6);
  sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
  sheen.addColorStop(0.35, 'rgba(255,255,255,0.03)');
  sheen.addColorStop(0.36, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// Extra copies peek out behind a card as a small stack (max two plates).
function drawStack(ctx, qty, x, y, w, h, tint) {
  const plates = Math.min(2, qty - 1);
  for (let k = plates; k >= 1; k--) {
    const ox = k * 5, oy = -k * 5;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 8;
    roundRectPath(ctx, x + ox, y + oy, w, h, 10);
    ctx.fillStyle = k === 1 ? '#23232f' : '#1b1b25';
    ctx.fill();
    ctx.restore();
    roundRectPath(ctx, x + ox + 0.5, y + oy + 0.5, w - 1, h - 1, 10);
    ctx.strokeStyle = tint;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

// "×3" pill hanging off the bottom edge of a card, in a two-color gradient.
function drawQtyPill(ctx, qty, x, y, w, h, c1, c2, textColor = '#fff') {
  const text = `×${qty}`;
  ctx.font = '800 14px "Geist Mono", monospace';
  const bw = Math.max(42, ctx.measureText(text).width + 22);
  const bh = 24;
  const bx = x + (w - bw) / 2;
  const by = y + h - bh / 2;
  ctx.save();
  ctx.shadowColor = withAlpha(c1, 0.7);
  ctx.shadowBlur = 14;
  roundRectPath(ctx, bx, by, bw, bh, bh / 2);
  const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, bx + 0.5, by + 0.5, bw - 1, bh - 1, bh / 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  ctx.fillStyle = textColor;
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 3;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + bw / 2, by + bh / 2 + 1);
  ctx.restore();
}

// Rounded pill with a tinted fill and colored text; returns its width.
function drawPill(ctx, text, x, y, color, { h = 26, font = '600 13px Geist, sans-serif', pad = 12, fill = 0.18 } = {}) {
  ctx.font = font;
  const w = ctx.measureText(text).width + pad * 2;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, h / 2);
  ctx.globalAlpha = fill;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + pad, y + h / 2 + 1);
  ctx.textBaseline = 'top';
  return w;
}

// Letter-spaced uppercase label (canvas letterSpacing where supported).
function drawCaps(ctx, text, x, y, color, size = 12, spacing = 2, weight = 700) {
  ctx.save();
  ctx.font = `${weight} ${size}px Geist, sans-serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  ctx.fillStyle = color;
  ctx.fillText(text.toUpperCase(), x, y);
  const w = ctx.measureText(text.toUpperCase()).width;
  ctx.restore();
  return w;
}

// Soft radial light.
function glowAt(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, withAlpha(color, alpha));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// Film grain as a repeating pattern — keeps big flat gradients from banding.
function grainPattern(ctx) {
  const n = document.createElement('canvas');
  n.width = n.height = 160;
  const nctx = n.getContext('2d');
  const data = nctx.createImageData(160, 160);
  for (let i = 0; i < data.data.length; i += 4) {
    const v = Math.random() * 255;
    data.data[i] = data.data[i + 1] = data.data[i + 2] = v;
    data.data[i + 3] = 14;
  }
  nctx.putImageData(data, 0, 0);
  return ctx.createPattern(n, 'repeat');
}

// ── shared "poster" pieces (deck image + siding guide) ──────────

// Theme tokens resolved for the canvas.
function themeColors() {
  return {
    bg: cssColor('var(--bg-0)', BG),
    line: cssColor('var(--border-0)', '#2a2a36'),
    fg: cssColor('var(--text-0)', FG),
    sub: cssColor('var(--text-1)', SUB),
    muted: cssColor('var(--text-2)', MUTED),
    faint: cssColor('var(--text-3)', '#6b6b78'),
    accent: cssColor('var(--accent)', '#8b7cf6'),
    accent2: cssColor('var(--accent-2)', '#6b8cf6'),
    ok: cssColor('var(--ok)', '#46a758'),
    warn: cssColor('var(--warn)', '#e2a336'),
  };
}

// The deck's own colors: its legend's domains, or the theme accent pair.
function deckPalette(colors, factions = []) {
  const factionColors = factions.map(f => cssColor(f.color, colors.accent));
  return {
    factionColors,
    c1: factionColors[0] ?? colors.accent,
    c2: factionColors[1] ?? (factionColors[0] ? colors.accent : colors.accent2),
  };
}

// card → its first real domain's color (null for colorless), cached.
function cardColorResolver() {
  const cache = new Map();
  const keyOf = (dm) => String(dm).split(/[\s·]/)[0].toLowerCase();
  const domainsOf = (card) => (card?.classification?.domain ?? []).filter(d => d && d !== 'Colorless');
  const colorOf = (dm) => {
    if (!cache.has(dm)) cache.set(dm, cssColor(`var(--d-${keyOf(dm)})`, ''));
    return cache.get(dm) || null;
  };
  return {
    color: (card) => { const dm = domainsOf(card)[0]; return dm ? colorOf(dm) : null; },
    domains: (card) => domainsOf(card).map(dm => ({ label: dm, color: colorOf(dm) })).filter(d => d.color),
  };
}

// Background: page color, the hero art blurred and faded out, domain glows,
// diagonal hatching, a vignette and the two-color top rule.
function paintBackdrop(ctx, { W, H, heroH, heroImg, colors, c1, c2 }) {
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, W, H);
  if (heroImg) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, heroH + 140);
    ctx.clip();
    if ('filter' in ctx) ctx.filter = 'blur(42px) saturate(1.5)';
    ctx.globalAlpha = 0.5;
    drawCover(ctx, heroImg, -80, -100, W + 160, heroH + 300, 0.15);
    ctx.restore();
    // Darken toward the text block, then fade the whole hero into the page.
    let g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, heroH + 141);
    g = ctx.createLinearGradient(0, 0, 0, heroH + 140);
    g.addColorStop(0, 'rgba(0,0,0,0.1)');
    g.addColorStop(0.6, withAlpha(colors.bg, 0.35));
    g.addColorStop(1, withAlpha(colors.bg, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, heroH + 141);
    // Re-assert the page color below the hero so the fade has no hard edge.
    g = ctx.createLinearGradient(0, heroH - 60, 0, heroH + 140);
    g.addColorStop(0, withAlpha(colors.bg, 0));
    g.addColorStop(1, colors.bg);
    ctx.fillStyle = g;
    ctx.fillRect(0, heroH - 60, W, 201);
  }
  // Glows go on after the backdrop has faded out, so neither leaves an edge.
  glowAt(ctx, W * 0.12, 140, 820, c1, 0.30);
  glowAt(ctx, W * 0.95, heroH * 0.9, 900, c2, 0.22);
  glowAt(ctx, W * 0.05, H * 0.72, 700, c2, 0.10);
  glowAt(ctx, W * 0.9, H * 0.95, 700, c1, 0.10);

  // Faint diagonal hatching for texture.
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.022)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -H; d < W; d += 22) { ctx.moveTo(d, 0); ctx.lineTo(d + H, H); }
  ctx.stroke();
  ctx.restore();

  // Vignette.
  const vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.45, Math.max(W, H) * 0.8);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  // Top rule in the deck's two colors.
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 5);
}

// Kicker ("◆ RIFTBOUND DECK"), gradient title, subtitle and domain pills.
// Returns the y below the block.
function paintTitle(ctx, { x, y, w, kicker, title, subtitle, factions = [], factionColors = [], colors, c1 }) {
  let ty = y;
  if (kicker) {
    ctx.save();
    ctx.translate(x + 6, ty + 7);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = c1;
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
    drawCaps(ctx, kicker, x + 20, ty + 1, c1, 12, 4, 800);
    ty += 28;
  }
  ctx.save();
  ctx.font = '800 52px Geist, sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '-1px';
  const lines = wrapLines(ctx, title || 'Deck', w, 2);
  const tg = ctx.createLinearGradient(x, ty, x + Math.min(w, 700), ty + 60);
  tg.addColorStop(0, colors.fg);
  tg.addColorStop(0.55, colors.fg);
  tg.addColorStop(1, cssColor(`color-mix(in oklch, ${c1} 55%, white)`, colors.fg));
  ctx.shadowColor = withAlpha(c1, 0.55);
  ctx.shadowBlur = 28;
  ctx.fillStyle = tg;
  lines.forEach((ln, i) => ctx.fillText(ln, x, ty + i * 58));
  ctx.restore();
  ty += lines.length * 58 + 6;

  if (subtitle) {
    ctx.fillStyle = colors.sub;
    ctx.font = '500 17px Geist, sans-serif';
    const [line] = wrapLines(ctx, subtitle, w, 1);
    ctx.fillText(line ?? subtitle, x, ty);
    ty += 32;
  }

  if (factions.length) {
    let px = x;
    factions.forEach((f, i) => {
      px += drawPill(ctx, f.label, px, ty, factionColors[i] ?? c1, { h: 28, font: '700 13px Geist, sans-serif', pad: 14, fill: 0.22 }) + 8;
    });
    ty += 46;
  } else {
    ty += 10;
  }
  return ty;
}

// Glass tile with a big number, an optional "/target", a caption and an
// optional progress hairline.
function paintStatTile(ctx, { x, y, w = 118, h = 70, n, target, label, color, colors, done }) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 12);
  ctx.clip();
  const tgrad = ctx.createLinearGradient(x, y, x, y + h);
  tgrad.addColorStop(0, 'rgba(255,255,255,0.09)');
  tgrad.addColorStop(1, 'rgba(255,255,255,0.02)');
  ctx.fillStyle = 'rgba(8,8,14,0.45)';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = tgrad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 12);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  if (target) {
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x + 12, y + h - 9, w - 24, 3);
    ctx.fillStyle = done ? colors.ok : color;
    ctx.fillRect(x + 12, y + h - 9, (w - 24) * Math.min(1, n / target), 3);
  }
  ctx.fillStyle = done ? colors.ok : (color && !target ? color : colors.fg);
  ctx.font = '800 26px "Geist Mono", monospace';
  ctx.fillText(String(n), x + 12, y + 9);
  if (target != null) {
    const nw = ctx.measureText(String(n)).width;
    ctx.fillStyle = colors.faint;
    ctx.font = '600 13px "Geist Mono", monospace';
    ctx.fillText(`/${target}`, x + 14 + nw, y + 20);
  }
  drawCaps(ctx, label, x + 12, y + 41, colors.muted, 9.5, 1.5);
}

// Section heading: glowing tick · LABEL · count pill · divider fading out.
function paintHeading(ctx, { x, y, right, label, count, colors, c1, c2, size = 17 }) {
  ctx.save();
  const g = ctx.createLinearGradient(0, y, 0, y + 24);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.shadowColor = withAlpha(c1, 0.8);
  ctx.shadowBlur = 12;
  roundRectPath(ctx, x, y, 5, 24, 2.5);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  const lw = drawCaps(ctx, label, x + 18, y + 4 + (17 - size) / 2, colors.fg, size, 3, 800);
  let lineX = x + 18 + lw + 16;
  if (count != null) {
    const pw = drawPill(ctx, String(count), lineX, y + 1, colors.sub, { h: 24, font: '800 12px "Geist Mono", monospace', pad: 10, fill: 0.1 });
    lineX += pw + 16;
  }
  if (right > lineX) {
    const lg = ctx.createLinearGradient(lineX, 0, right, 0);
    lg.addColorStop(0, withAlpha(c1, 0.6));
    lg.addColorStop(1, withAlpha(c2, 0));
    ctx.fillStyle = lg;
    ctx.fillRect(lineX, y + 12, right - lineX, 1);
  }
}

// Footer: gradient rule, diamond mark, deck name · game, and the date.
function paintFooter(ctx, { W, P, y, name, gameLabel, colors, c1, c2 }) {
  let g = ctx.createLinearGradient(P, 0, W - P, 0);
  g.addColorStop(0, withAlpha(c1, 0.5));
  g.addColorStop(0.5, 'rgba(255,255,255,0.1)');
  g.addColorStop(1, withAlpha(c2, 0.5));
  ctx.fillStyle = g;
  ctx.fillRect(P, y, W - 2 * P, 1);
  ctx.save();
  ctx.translate(P + 6, y + 26);
  ctx.rotate(Math.PI / 4);
  g = ctx.createLinearGradient(-6, -6, 6, 6);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(-6, -6, 12, 12);
  ctx.restore();
  ctx.fillStyle = colors.sub;
  ctx.font = '700 13px Geist, sans-serif';
  ctx.fillText(name, P + 22, y + 19);
  const nameW = ctx.measureText(name).width;
  if (gameLabel) {
    ctx.fillStyle = colors.faint;
    ctx.font = '500 13px Geist, sans-serif';
    ctx.fillText(`·  ${gameLabel}`, P + 30 + nameW, y + 19);
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = colors.faint;
  ctx.font = '500 12px "Geist Mono", monospace';
  ctx.fillText(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase(), W - P, y + 20);
  ctx.textAlign = 'left';
}

// Grain over everything, last, so it unifies the art and the UI.
function paintGrain(ctx, W, H) {
  ctx.save();
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// A tilted card with a colored aura and a role tag along its bottom edge.
function paintHeroCard(ctx, { img, card, cx, cy, w, h, angle = 0, tag, color, primary = true, colors }) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  drawCardFancy(ctx, img, card?.name, -w / 2, -h / 2, w, h, {
    radius: Math.round(w * 0.06),
    edge: primary ? withAlpha(color, 0.9) : 'rgba(255,255,255,0.25)',
    glow: primary ? withAlpha(color, 0.75) : 'rgba(0,0,0,0.75)',
    glowBlur: primary ? 46 : 26,
  });
  if (tag) {
    ctx.font = '800 11px Geist, sans-serif';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    const text = tag.toUpperCase();
    const tw = ctx.measureText(text).width + 22;
    roundRectPath(ctx, -tw / 2, h / 2 - 12, tw, 24, 12);
    ctx.fillStyle = primary ? color : 'rgba(12,12,18,0.92)';
    ctx.fill();
    ctx.strokeStyle = primary ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.25)';
    ctx.stroke();
    ctx.fillStyle = primary ? '#fff' : colors.sub;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 1, h / 2 + 1);
  }
  ctx.restore();
}

/**
 * Build and download a PNG of the deck.
 * @param {object} deck
 * @param {string} deck.deckName
 * @param {Array<[string, object]>} [deck.identity] [[label, card], ...] — legend(s) / chosen champion
 *   (legacy `legend` / `champion` fields are accepted too)
 * @param {Array<{label, rows: Array<{card, qty}>, landscape?: boolean}>} [deck.sections]
 *   card grids drawn in order; empty sections are skipped. `landscape` lays
 *   the cards out sideways (Riftbound battlefields).
 *   `mainRows` is the legacy single-section form.
 * @param {object} [deck.meta] optional header extras:
 *   { gameLabel, factions: [{ label, color }], counts: [[label, n, target?]],
 *     curve: number[], curveMax, costLabel, avg, types: [[label, n]] }
 */
export async function exportDeckImage({ deckName, identity: identityIn, legend, champion, mainRows, sections: sectionsIn, meta = {} }) {
  const P = 48, GAP = 16, COLS = 8;
  const MW = 150, MH = Math.round(MW * 7 / 5);
  const ROW_GAP = 30;                      // room for the qty pill + stack under/over each card
  const LW = MW * 2 + GAP, LH = Math.round(LW * 5 / 7); // landscape cells span two columns
  const SEC_HEAD = 52, SEC_GAP = 40;
  const W = COLS * MW + (COLS - 1) * GAP + 2 * P;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* draw with fallbacks */ }
  }

  const colors = themeColors();
  const { factionColors, c1, c2 } = deckPalette(colors, meta.factions);
  const cardColor = cardColorResolver().color; // per-card glow in the card's own domain color

  const identity = (identityIn ?? [['Legend', legend], ['Champion', champion]]).filter(([, c]) => c);
  const sections = (sectionsIn ?? [{ label: 'Main Deck', rows: mainRows ?? [] }])
    .filter(sec => sec.rows?.length)
    .map(sec => {
      const perRow = sec.landscape ? Math.floor(COLS / 2) : COLS;
      const cw = sec.landscape ? LW : MW, ch = sec.landscape ? LH : MH;
      const gridRows = Math.ceil(sec.rows.length / perRow);
      return { ...sec, perRow, cw, ch, gridRows, h: SEC_HEAD + gridRows * ch + (gridRows - 1) * ROW_GAP + ROW_GAP / 2 };
    });

  // ── header geometry: identity cards fan out on the left ──
  const idCount = identity.length;
  const IDW = idCount <= 2 ? 220 : idCount <= 3 ? 180 : 140;
  const IDH = Math.round(IDW * 7 / 5);
  const OVERLAP = idCount > 2 ? Math.round(IDW * 0.22) : idCount > 1 ? Math.round(IDW * 0.06) : 0;
  const idsW = idCount ? IDW + (idCount - 1) * (IDW - OVERLAP) : 0;
  const HERO_H = Math.max(idCount ? IDH + 40 : 0, 320) + P * 2;
  const FOOT_H = 64;
  const sectionsH = sections.reduce((n, s, i) => n + s.h + (i ? SEC_GAP : 0), 0);
  const H = HERO_H + 10 + sectionsH + FOOT_H + P / 2;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  const idImgs = await Promise.all(identity.map(([, c]) => loadImage(c.media?.image_url)));
  const sectionImgs = await Promise.all(sections.map(sec =>
    Promise.all(sec.rows.map(({ card }) => loadImage(card.media?.image_url)))));

  paintBackdrop(ctx, { W, H, heroH: HERO_H, heroImg: idImgs[0], colors, c1, c2 });

  // ── identity cards: fanned, with an aura behind the stack ──
  const fanX = P + 10, fanY = P + 14;
  if (idCount) {
    glowAt(ctx, fanX + idsW / 2, fanY + IDH / 2, Math.max(idsW, IDH) * 0.75, c1, 0.45);
    // Draw back-to-front so the starting legend ends up on top.
    for (let i = idCount - 1; i >= 0; i--) {
      const [label, c] = identity[i];
      paintHeroCard(ctx, {
        img: idImgs[i], card: c, w: IDW, h: IDH, tag: label, color: c1, colors, primary: i === 0,
        cx: fanX + i * (IDW - OVERLAP) + IDW / 2,
        cy: fanY + IDH / 2 + (i === 0 ? 0 : 10),
        angle: ((i - (idCount - 1) / 2) * (idCount > 2 ? 4 : 6)) * Math.PI / 180,
      });
    }
  }

  // ── title block ──
  const tx = P + (idsW ? idsW + 64 : 0);
  const tw = W - P - tx;
  const ty = paintTitle(ctx, {
    x: tx, y: P + 6, w: tw,
    kicker: meta.gameLabel ? `${meta.gameLabel} deck` : null,
    title: deckName || 'Deck',
    subtitle: identity.map(([label, c]) => (/champ/i.test(label) ? `★ ${c.name}` : c.name)).join('   ·   '),
    factions: meta.factions ?? [], factionColors, colors, c1,
  });

  // Glass stat tiles.
  const counts = meta.counts ?? [];
  const statY = ty;
  const tileW = 118, tileH = 70;
  counts.forEach(([label, n, target], i) => {
    const x = tx + i * (tileW + 10);
    if (x + tileW > W - P) return;
    paintStatTile(ctx, { x, y: statY, w: tileW, h: tileH, n, target, label, color: c1, colors, done: target != null && n === target });
  });

  // Cost curve.
  const curve = meta.curve ?? [];
  const curveTop = statY + tileH + 26;
  const curveH = HERO_H - P - curveTop + 10;
  if (curve.length && curveH > 60 && curve.some(n => n > 0)) {
    const max = Math.max(1, ...curve);
    const labelW = 100;
    drawCaps(ctx, meta.costLabel ?? 'Cost', tx, curveTop + 4, colors.muted, 10, 2);
    ctx.save();
    ctx.fillStyle = colors.fg;
    ctx.shadowColor = withAlpha(c1, 0.6);
    ctx.shadowBlur = 16;
    ctx.font = '800 32px "Geist Mono", monospace';
    ctx.fillText((meta.avg ?? 0).toFixed(1), tx, curveTop + 22);
    ctx.restore();
    ctx.fillStyle = colors.faint;
    ctx.font = '500 11px Geist, sans-serif';
    ctx.fillText('average', tx, curveTop + 58);

    const typesW = meta.types?.length ? 136 : 0;
    const bx0 = tx + labelW;
    const bw = (tw - labelW - typesW - 10) / curve.length;
    const barMaxH = curveH - 36;
    const baseY = curveTop + 14 + barMaxH;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(bx0, baseY + 1, bw * curve.length, 1);
    curve.forEach((n, e) => {
      const bx = bx0 + e * bw;
      const h = n ? Math.max(4, (n / max) * barMaxH) : 2;
      const by = baseY - h;
      const bg = ctx.createLinearGradient(0, by, 0, baseY);
      bg.addColorStop(0, c1);
      bg.addColorStop(1, withAlpha(c2, 0.55));
      ctx.save();
      if (n) { ctx.shadowColor = withAlpha(c1, 0.6); ctx.shadowBlur = 14; }
      roundRectPath(ctx, bx + 5, by, bw - 10, h, 5);
      ctx.globalAlpha = n ? 1 : 0.25;
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.restore();
      ctx.textAlign = 'center';
      if (n) {
        ctx.fillStyle = colors.fg;
        ctx.font = '700 12px "Geist Mono", monospace';
        ctx.fillText(String(n), bx + bw / 2, by - 16);
      }
      ctx.fillStyle = colors.faint;
      ctx.font = '600 11px "Geist Mono", monospace';
      ctx.fillText(e === (meta.curveMax ?? curve.length - 1) ? `${e}+` : String(e), bx + bw / 2, baseY + 8);
      ctx.textAlign = 'left';
    });

    if (typesW) {
      const lx = W - P - typesW + 18;
      meta.types.slice(0, 5).forEach(([label, n], i) => {
        const ly = curveTop + 4 + i * 21;
        ctx.fillStyle = colors.fg;
        ctx.font = '800 14px "Geist Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(String(n), lx + 24, ly);
        ctx.textAlign = 'left';
        ctx.fillStyle = colors.muted;
        ctx.font = '500 13px Geist, sans-serif';
        ctx.fillText(label, lx + 32, ly + 1);
      });
    }
  }

  // ── sections ──
  let y = HERO_H + 10;
  sections.forEach((sec, si) => {
    if (si) y += SEC_GAP;
    const total = sec.rows.reduce((n, r) => n + r.qty, 0);
    paintHeading(ctx, { x: P, y, right: W - P, label: sec.label, count: total, colors, c1, c2 });
    const gy = y + SEC_HEAD;

    sec.rows.forEach(({ card, qty }, i) => {
      const col = i % sec.perRow;
      const row = Math.floor(i / sec.perRow);
      const cx = P + col * (sec.cw + GAP);
      const cy = gy + row * (sec.ch + ROW_GAP);
      const tint = cardColor(card);
      if (qty > 1) drawStack(ctx, qty, cx, cy, sec.cw, sec.ch, tint ? withAlpha(tint, 0.55) : 'rgba(255,255,255,0.18)');
      drawCardFancy(ctx, sectionImgs[si][i], card.name, cx, cy, sec.cw, sec.ch, {
        alignY: sec.landscape ? 0.5 : 0,
        glow: tint ? withAlpha(tint, 0.5) : 'rgba(0,0,0,0.6)',
        edge: tint ? withAlpha(tint, 0.45) : 'rgba(255,255,255,0.16)',
      });
      if (qty > 1 || !sec.landscape) drawQtyPill(ctx, qty, cx, cy, sec.cw, sec.ch, tint ?? c1, tint ? cssColor(`color-mix(in oklch, ${tint} 60%, black)`, c2) : c2);
    });
    y += sec.h;
  });

  paintFooter(ctx, { W, P, y: H - FOOT_H, name: deckName || 'Deck', gameLabel: meta.gameLabel, colors, c1, c2 });
  paintGrain(ctx, W, H);

  await downloadCanvas(canvas, deckName || 'deck', { jpeg: true });
}

// Render a canvas to an image file and trigger a browser download. The poster
// images (deck, siding guide) go out as high-quality JPEG: their film grain
// defeats PNG compression (13-16 MB vs ~3 MB), which is too big to post on
// Discord. Flat images like the merchant sheet stay PNG.
async function downloadCanvas(canvas, baseName, { jpeg = false } = {}) {
  const [type, ext, quality] = jpeg ? ['image/jpeg', 'jpg', 0.94] : ['image/png', 'png', undefined];
  const blob = await new Promise((resolve, reject) => {
    try {
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('Canvas export produced no data')), type, quality);
    } catch (err) {
      reject(err);
    }
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName.replace(/[^\w\- ]/g, '').trim() || 'deck'}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── siding guide image ──────────────────────────────────────────
const OUT_COLOR = '#e5484d'; // side out (red)
const IN_COLOR = '#46a758';  // side in (green)

// Wrap a name into at most `maxLines` lines that fit `maxW`, ellipsizing overflow.
function wrapLines(ctx, text, maxW, maxLines) {
  const words = (text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(t).width <= maxW) {
      cur = t;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  // Ellipsize the final line if content was truncated or a single word overflows.
  if (lines.length) {
    let last = lines[lines.length - 1];
    if (ctx.measureText(last).width > maxW) {
      while (last.length && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
      lines[lines.length - 1] = `${last}…`;
    }
  }
  return lines;
}

/**
 * Build and download a PNG "siding guide" in the same style as the deck
 * image: a hero for the deck, then one glass panel per matchup with the
 * opponent's legend and side-by-side SIDE OUT / SIDE IN card grids.
 * @param {object} guide
 * @param {string} guide.deckName
 * @param {Array<{opp: object, out: Array<{card, qty}>, in: Array<{card, qty}>}>} guide.plans
 * @param {object} [guide.legend] the deck's legend card (hero art)
 * @param {object} [guide.meta] { gameLabel, factions: [{ label, color }] }
 */
export async function exportSidingImage({ deckName, plans, legend, meta = {} }) {
  const P = 48, COLS = 8, MW = 150, GAP = 16;
  const W = COLS * MW + (COLS - 1) * GAP + 2 * P;     // same width as the deck image
  const PANEL_PAD = 26, PANEL_GAP = 30, COL_GAP = 40;
  const CW = 104, CH = Math.round(CW * 7 / 5), CGAP = 14;
  const CELL_H = CH + 16 + 30;                         // card + pill overhang + name
  const OPP_W = 96, OPP_H = Math.round(OPP_W * 7 / 5);
  const HEAD_H = OPP_H + 24, COL_HEAD = 44, EMPTY_H = 60;
  const FOOT_H = 64;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* draw with fallbacks */ }
  }
  const colors = themeColors();
  const { factionColors, c1, c2 } = deckPalette(colors, meta.factions);
  const tint = cardColorResolver();
  const outColor = cssColor('var(--miss)', OUT_COLOR);
  const inColor = colors.ok || IN_COLOR;

  const list = (plans ?? []).filter(Boolean);
  const innerW = W - 2 * P - 2 * PANEL_PAD;
  const colW = (innerW - COL_GAP) / 2;
  const perRow = Math.max(1, Math.floor((colW + CGAP) / (CW + CGAP)));
  const gridH = (n) => (n ? Math.ceil(n / perRow) * CELL_H - 10 : EMPTY_H);
  const panelH = (p) => PANEL_PAD * 2 + HEAD_H + COL_HEAD + Math.max(gridH(p.out.length), gridH(p.in.length));

  // Hero
  const LEG_W = legend ? 168 : 0, LEG_H = Math.round(LEG_W * 7 / 5);
  const HERO_H = Math.max(LEG_H + 40, 280) + P * 2;
  let H = HERO_H + 10;
  list.forEach((p, i) => { H += panelH(p) + (i ? PANEL_GAP : 0); });
  if (!list.length) H += 80;
  H += FOOT_H + P / 2 + 20;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  // Preload every distinct image once.
  const urls = new Set();
  if (legend?.media?.image_url) urls.add(legend.media.image_url);
  for (const p of list) {
    if (p.opp?.media?.image_url) urls.add(p.opp.media.image_url);
    for (const { card } of [...p.out, ...p.in]) if (card?.media?.image_url) urls.add(card.media.image_url);
  }
  const urlList = [...urls];
  const loaded = await Promise.all(urlList.map(loadImage));
  const imgMap = new Map(urlList.map((u, i) => [u, loaded[i]]));
  const imgOf = (card) => (card?.media?.image_url ? imgMap.get(card.media.image_url) : null) ?? null;

  paintBackdrop(ctx, { W, H, heroH: HERO_H, heroImg: imgOf(legend), colors, c1, c2 });

  // ── hero: our legend, title, totals and the color key ──
  if (legend) {
    glowAt(ctx, P + 10 + LEG_W / 2, P + 14 + LEG_H / 2, LEG_H * 0.8, c1, 0.45);
    paintHeroCard(ctx, { img: imgOf(legend), card: legend, cx: P + 10 + LEG_W / 2, cy: P + 14 + LEG_H / 2, w: LEG_W, h: LEG_H, angle: -4 * Math.PI / 180, tag: 'Legend', color: c1, colors });
  }
  const tx = P + (LEG_W ? LEG_W + 64 : 0);
  const tw = W - P - tx;
  let ty = paintTitle(ctx, {
    x: tx, y: P + 6, w: tw,
    kicker: `${meta.gameLabel ? `${meta.gameLabel} · ` : ''}Siding guide`,
    title: deckName || 'Deck',
    subtitle: legend ? `${legend.name}  ·  ${list.length} matchup${list.length === 1 ? '' : 's'}` : `${list.length} matchup${list.length === 1 ? '' : 's'}`,
    factions: meta.factions ?? [], factionColors, colors, c1,
  });

  const totalOut = list.reduce((n, p) => n + p.out.reduce((m, r) => m + r.qty, 0), 0);
  const totalIn = list.reduce((n, p) => n + p.in.reduce((m, r) => m + r.qty, 0), 0);
  const balanced = list.filter(p => p.out.reduce((m, r) => m + r.qty, 0) === p.in.reduce((m, r) => m + r.qty, 0)).length;
  [
    { n: list.length, label: 'Matchups', color: c1 },
    { n: totalOut, label: 'Cards out', color: outColor },
    { n: totalIn, label: 'Cards in', color: inColor },
    { n: balanced, target: list.length || undefined, label: 'Balanced', done: list.length > 0 && balanced === list.length },
  ].forEach((t, i) => paintStatTile(ctx, { x: tx + i * 128, y: ty, colors, color: t.color ?? c1, ...t }));
  ty += 70 + 22;

  // Color key
  const keyChip = (x, color, label, sub) => {
    ctx.save();
    ctx.shadowColor = withAlpha(color, 0.8);
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(x + 7, ty + 9, 6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    const lw = drawCaps(ctx, label, x + 22, ty + 3, color, 11.5, 2.5, 800);
    ctx.fillStyle = colors.muted;
    ctx.font = '500 13px Geist, sans-serif';
    ctx.fillText(sub, x + 22 + lw + 10, ty + 2);
    return x + 22 + lw + 10 + ctx.measureText(sub).width + 34;
  };
  keyChip(keyChip(tx, outColor, 'Side out', 'from your main deck'), inColor, 'Side in', 'from your sideboard');

  // ── one panel per matchup ──
  let y = HERO_H + 10;
  if (!list.length) {
    ctx.fillStyle = colors.muted;
    ctx.font = 'italic 15px Geist, sans-serif';
    ctx.fillText('No siding plans yet.', P, y + 20);
  }

  // A column of side-out / side-in cards; returns nothing.
  const drawColumn = (rows, x, top, color, label) => {
    const total = rows.reduce((n, r) => n + r.qty, 0);
    paintHeading(ctx, { x, y: top, right: x + colW, label, count: total, colors, c1: color, c2: withAlpha(color, 0.35), size: 14 });
    const gy = top + COL_HEAD;
    if (!rows.length) {
      roundRectPath(ctx, x, gy, colW, EMPTY_H - 10, 10);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors.faint;
      ctx.font = 'italic 13px Geist, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No changes', x + colW / 2, gy + (EMPTY_H - 10) / 2 - 7);
      ctx.textAlign = 'left';
      return;
    }
    rows.forEach(({ card, qty }, i) => {
      const cx = x + (i % perRow) * (CW + CGAP);
      const cy = gy + Math.floor(i / perRow) * CELL_H;
      if (qty > 1) drawStack(ctx, qty, cx, cy, CW, CH, withAlpha(color, 0.55));
      drawCardFancy(ctx, imgOf(card), card.name, cx, cy, CW, CH, {
        radius: 8, glow: withAlpha(color, 0.45), glowBlur: 18, edge: withAlpha(color, 0.6),
      });
      drawQtyPill(ctx, qty, cx, cy, CW, CH, color, cssColor(`color-mix(in oklch, ${color} 55%, black)`, color));
      ctx.fillStyle = colors.sub;
      ctx.font = '500 11.5px Geist, sans-serif';
      ctx.textAlign = 'center';
      const [name] = wrapLines(ctx, card.name, CW + 8, 1);
      ctx.fillText(name ?? card.name, cx + CW / 2, cy + CH + 17);
      ctx.textAlign = 'left';
    });
  };

  list.forEach((p, idx) => {
    if (idx) y += PANEL_GAP;
    const ph = panelH(p);
    const px = P, pw = W - 2 * P;
    const oppColor = tint.color(p.opp) ?? c1;

    // Glass panel, tinted faintly by the opponent's domain.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    roundRectPath(ctx, px, y, pw, ph, 18);
    ctx.fillStyle = 'rgba(10,10,16,0.55)';
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, px, y, pw, ph, 18);
    ctx.clip();
    const pg = ctx.createLinearGradient(px, y, px + pw, y + ph);
    pg.addColorStop(0, withAlpha(oppColor, 0.16));
    pg.addColorStop(0.45, 'rgba(255,255,255,0.025)');
    pg.addColorStop(1, 'rgba(255,255,255,0.01)');
    ctx.fillStyle = pg;
    ctx.fillRect(px, y, pw, ph);
    glowAt(ctx, px + 70, y + 60, 260, oppColor, 0.22);
    ctx.restore();
    roundRectPath(ctx, px + 0.5, y + 0.5, pw - 1, ph - 1, 18);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Header: opponent legend card, "VS", name, domains, balance chip.
    const ix = px + PANEL_PAD, iy = y + PANEL_PAD;
    paintHeroCard(ctx, {
      img: imgOf(p.opp), card: p.opp, cx: ix + OPP_W / 2 + 4, cy: iy + OPP_H / 2,
      w: OPP_W, h: OPP_H, angle: -3 * Math.PI / 180, color: oppColor, colors,
    });
    const hx = ix + OPP_W + 34;
    drawCaps(ctx, `Matchup ${idx + 1}`, hx, iy + 8, colors.faint, 10.5, 2.5, 700);
    ctx.save();
    ctx.font = '900 34px Geist, sans-serif';
    const vsG = ctx.createLinearGradient(hx, iy + 28, hx + 60, iy + 64);
    vsG.addColorStop(0, oppColor);
    vsG.addColorStop(1, cssColor(`color-mix(in oklch, ${oppColor} 50%, white)`, oppColor));
    ctx.fillStyle = vsG;
    ctx.shadowColor = withAlpha(oppColor, 0.6);
    ctx.shadowBlur = 18;
    ctx.fillText('VS', hx, iy + 28);
    const vsW = ctx.measureText('VS').width;
    ctx.restore();
    ctx.fillStyle = colors.fg;
    ctx.font = '800 28px Geist, sans-serif';
    const [oppName] = wrapLines(ctx, p.opp?.name ?? 'Unknown legend', pw - (hx - px) - 260, 1);
    ctx.fillText(oppName ?? '', hx + vsW + 14, iy + 31);
    let dx = hx;
    for (const d of tint.domains(p.opp)) dx += drawPill(ctx, d.label, dx, iy + 76, d.color, { h: 24, font: '700 12px Geist, sans-serif', pad: 11, fill: 0.2 }) + 6;

    const outTotal = p.out.reduce((n, r) => n + r.qty, 0);
    const inTotal = p.in.reduce((n, r) => n + r.qty, 0);
    const ok = outTotal === inTotal;
    // Balance chip, top-right of the panel.
    ctx.font = '800 15px "Geist Mono", monospace';
    const balText = `−${outTotal}  /  +${inTotal}`;
    const bw = ctx.measureText(balText).width + 70;
    const bx = px + pw - PANEL_PAD - bw, by = iy + 6;
    const balColor = ok ? colors.ok : colors.warn;
    roundRectPath(ctx, bx, by, bw, 38, 19);
    ctx.fillStyle = withAlpha(balColor, 0.14);
    ctx.fill();
    ctx.strokeStyle = withAlpha(balColor, 0.7);
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.fillStyle = outColor;
    ctx.fillText(`−${outTotal}`, bx + 18, by + 20);
    const ow = ctx.measureText(`−${outTotal}`).width;
    ctx.fillStyle = colors.faint;
    ctx.fillText('/', bx + 26 + ow, by + 20);
    ctx.fillStyle = inColor;
    ctx.fillText(`+${inTotal}`, bx + 42 + ow, by + 20);
    ctx.fillStyle = balColor;
    ctx.font = '800 16px Geist, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(ok ? '✓' : '!', bx + bw - 16, by + 20);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawCaps(ctx, ok ? 'Balanced' : 'Unbalanced', bx + 4, by + 48, ok ? colors.muted : colors.warn, 9.5, 2, 700);

    // Two columns with a glowing divider between them.
    const top = iy + HEAD_H;
    drawColumn(p.out, ix, top, outColor, 'Side out');
    drawColumn(p.in, ix + colW + COL_GAP, top, inColor, 'Side in');
    const divX = ix + colW + COL_GAP / 2;
    const dg = ctx.createLinearGradient(0, top, 0, y + ph - PANEL_PAD);
    dg.addColorStop(0, 'rgba(255,255,255,0)');
    dg.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    dg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = dg;
    ctx.fillRect(divX, top, 1, y + ph - PANEL_PAD - top);

    y += ph;
  });

  paintFooter(ctx, { W, P, y: H - FOOT_H, name: `${deckName || 'Deck'} — Siding guide`, gameLabel: meta.gameLabel, colors, c1, c2 });
  paintGrain(ctx, W, H);

  await downloadCanvas(canvas, `${deckName || 'deck'} siding`, { jpeg: true });
}

// ── traveling merchant "for sale" sheet ─────────────────────────
const GOLD = '#e2b13c';

/**
 * Build and download a PNG sale sheet of cards consigned to a vendor.
 * @param {{ vendorName, rows, totalValue, soldCount, soldValue }} sheet
 *   rows: [{ card, foil, qty, price }] — price is per-copy (asking or market).
 */
export async function exportMerchantImage({ vendorName, rows, totalValue, soldCount, soldValue }) {
  const P = 28, GAP = 12, TITLE_H = 40, SUB_H = 30;
  const MW = 150, MH = Math.round(MW * 7 / 5), NAME_H = 40;
  const COLS = 6;

  const cards = rows ?? [];
  const gridRows = Math.ceil(cards.length / COLS);
  const gridH = gridRows ? gridRows * (MH + NAME_H) + (gridRows - 1) * GAP : 40;

  const W = COLS * MW + (COLS - 1) * GAP + 2 * P;
  const H = P + TITLE_H + SUB_H + gridH + P;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  const imgs = await Promise.all(cards.map(({ card }) => loadImage(card.media?.image_url)));

  // Title
  ctx.fillStyle = FG;
  ctx.font = '600 26px Geist, sans-serif';
  ctx.fillText(`${vendorName || 'Traveling Merchant'} — For Sale`, P, P);

  // Subtitle: counts + totals
  const count = cards.reduce((n, r) => n + r.qty, 0);
  let sub = `${count} card${count === 1 ? '' : 's'} available`;
  if (totalValue != null) sub += ` · ${fmtMoney(totalValue)}`;
  if (soldCount) sub += `   ·   ${soldCount} sold${soldValue != null ? ` (${fmtMoney(soldValue)})` : ''}`;
  ctx.fillStyle = SUB;
  ctx.font = '500 14px Geist, sans-serif';
  ctx.fillText(sub, P, P + TITLE_H);

  let y = P + TITLE_H + SUB_H;
  if (!cards.length) {
    ctx.fillStyle = MUTED;
    ctx.font = 'italic 14px Geist, sans-serif';
    ctx.fillText('No cards currently for sale.', P, y + 4);
  }

  cards.forEach(({ card, foil, qty, price }, i) => {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const cx = P + col * (MW + GAP);
    const cy = y + row * (MH + NAME_H + GAP);
    drawCard(ctx, imgs[i], card.name, cx, cy, MW, MH);
    if (qty > 1) drawQty(ctx, qty, cx, cy, MW);
    if (foil) drawFoilBadge(ctx, cx, cy);

    // Name + price beneath the card.
    ctx.textAlign = 'center';
    ctx.fillStyle = SUB;
    ctx.font = '12px Geist, sans-serif';
    const [nameLine] = wrapLines(ctx, card.name, MW, 1);
    ctx.fillText(nameLine ?? card.name, cx + MW / 2, cy + MH + 5);
    ctx.fillStyle = GOLD;
    ctx.font = '700 13px "Geist Mono", monospace';
    const priceText = price != null ? `${fmtMoney(price)} ea` : '—';
    ctx.fillText(priceText, cx + MW / 2, cy + MH + 22);
    ctx.textAlign = 'left';
  });

  downloadCanvas(canvas, `${vendorName || 'merchant'} for sale`);
}

function fmtMoney(n) {
  return '$' + (Number(n) || 0).toFixed(2);
}

// A small gold "FOIL" tag pinned to the top-left of a card.
function drawFoilBadge(ctx, x, y) {
  const text = 'FOIL';
  ctx.font = '700 10px "Geist Mono", monospace';
  const bw = ctx.measureText(text).width + 10;
  const bh = 17;
  roundRectPath(ctx, x + 5, y + 5, bw, bh, 4);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.fillStyle = '#1a1400';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 5 + bw / 2, y + 5 + bh / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
}
