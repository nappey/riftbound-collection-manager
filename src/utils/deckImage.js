// Compose a deck (legend(s) + chosen champion + main deck, battlefields,
// sideboard and optionally the bench) onto a single canvas
// and download it as a PNG. Card images come from external CDNs; in the
// packaged/Electron app, main.cjs injects CORS headers so the canvas stays
// clean and can be exported.

import { recordText } from './matchups';
import { diffLists, countZone, countMain, tagHue } from './deckBuilds';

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
  radius = 10, edge = 'rgba(255,255,255,0.16)', alignY = 0, glow = 'rgba(0,0,0,0.6)', glowBlur = 22, sheen: withSheen = true,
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
  if (withSheen) {
    const sheen = ctx.createLinearGradient(x, y, x + w * 0.9, y + h * 0.6);
    sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(0.35, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.36, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);
  }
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

// Calm "×3" badge: a dark pill with a hairline edge, no glow.
function drawQtyPillCalm(ctx, qty, x, y, w, h, accent) {
  const text = `×${qty}`;
  ctx.font = '700 13px "Geist Mono", monospace';
  const bw = Math.max(38, ctx.measureText(text).width + 20);
  const bh = 22;
  const bx = x + (w - bw) / 2;
  const by = y + h - bh / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  roundRectPath(ctx, bx, by, bw, bh, bh / 2);
  ctx.fillStyle = 'rgba(16,16,22,0.94)';
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, bx + 0.5, by + 0.5, bw - 1, bh - 1, bh / 2);
  ctx.strokeStyle = withAlpha(accent, 0.55);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#f2f2f5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + bw / 2, by + bh / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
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
function paintBackdrop(ctx, { W, H, heroH, heroImg, colors, c1, c2, calm = false }) {
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, W, H);
  if (heroImg) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, heroH + 140);
    ctx.clip();
    if ('filter' in ctx) ctx.filter = calm ? 'blur(56px) saturate(1.05)' : 'blur(42px) saturate(1.5)';
    ctx.globalAlpha = calm ? 0.3 : 0.5;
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
  if (calm) {
    // One soft wash of the deck color behind the header, a light vignette and
    // a thin top rule — nothing else.
    glowAt(ctx, W * 0.15, 120, 900, c1, 0.12);
    const vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.4, W / 2, H * 0.45, Math.max(W, H) * 0.85);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.3)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    const tr = ctx.createLinearGradient(0, 0, W, 0);
    tr.addColorStop(0, withAlpha(c1, 0.9));
    tr.addColorStop(1, withAlpha(c2, 0.9));
    ctx.fillStyle = tr;
    ctx.fillRect(0, 0, W, 3);
    return;
  }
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
function paintTitle(ctx, { x, y, w, kicker, title, subtitle, factions = [], factionColors = [], colors, c1, c2, shine = false, glow = true }) {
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
  ctx.font = `800 ${shine ? 58 : 52}px Geist, sans-serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '-1px';
  const lh = shine ? 64 : 58;
  const lines = wrapLines(ctx, title || 'Deck', w, 2);
  if (shine) {
    // Two-tone halo behind the letters, then a metallic fill with a bright
    // band across the middle and a hairline outline.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = withAlpha(c1, 0.9);
    ctx.shadowBlur = 46;
    ctx.fillStyle = withAlpha(c1, 0.35);
    lines.forEach((ln, i) => ctx.fillText(ln, x, ty + i * lh));
    ctx.shadowColor = withAlpha(c2 ?? c1, 0.7);
    ctx.shadowBlur = 90;
    lines.forEach((ln, i) => ctx.fillText(ln, x, ty + i * lh));
    ctx.restore();
    const mg = ctx.createLinearGradient(0, ty, 0, ty + lh);
    mg.addColorStop(0, '#ffffff');
    mg.addColorStop(0.42, cssColor(`color-mix(in oklch, ${c1} 18%, white)`, '#f4f0ff'));
    mg.addColorStop(0.5, '#ffffff');
    mg.addColorStop(0.58, cssColor(`color-mix(in oklch, ${c1} 45%, white)`, '#d8ccff'));
    mg.addColorStop(1, cssColor(`color-mix(in oklch, ${c2 ?? c1} 55%, white)`, '#c8d4ff'));
    ctx.fillStyle = mg;
    lines.forEach((ln, i) => {
      // per-line gradient so every line gets the full metallic sweep
      ctx.save();
      ctx.translate(0, i * lh);
      ctx.fillText(ln, x, ty);
      ctx.restore();
    });
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    lines.forEach((ln, i) => ctx.strokeText(ln, x, ty + i * lh));
  } else {
    const tg = ctx.createLinearGradient(x, ty, x + Math.min(w, 700), ty + 60);
    tg.addColorStop(0, colors.fg);
    tg.addColorStop(0.55, colors.fg);
    tg.addColorStop(1, cssColor(`color-mix(in oklch, ${c1} 55%, white)`, colors.fg));
    if (glow) {
      ctx.shadowColor = withAlpha(c1, 0.55);
      ctx.shadowBlur = 28;
    }
    ctx.fillStyle = glow ? tg : colors.fg;
    lines.forEach((ln, i) => ctx.fillText(ln, x, ty + i * lh));
  }
  ctx.restore();
  ty += lines.length * lh + 6;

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
function paintHeading(ctx, { x, y, right, label, count, colors, c1, c2, size = 17, calm = false }) {
  ctx.save();
  const g = ctx.createLinearGradient(0, y, 0, y + 24);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  if (!calm) {
    ctx.shadowColor = withAlpha(c1, 0.8);
    ctx.shadowBlur = 12;
  }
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
    lg.addColorStop(0, calm ? 'rgba(255,255,255,0.14)' : withAlpha(c1, 0.6));
    lg.addColorStop(1, calm ? 'rgba(255,255,255,0)' : withAlpha(c2, 0));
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
function paintHeroCard(ctx, { img, card, cx, cy, w, h, angle = 0, tag, color, primary = true, colors, holo = 0, calm = false }) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  drawCardFancy(ctx, img, card?.name, -w / 2, -h / 2, w, h, calm ? {
    radius: Math.round(w * 0.06), edge: 'rgba(255,255,255,0.14)', glow: 'rgba(0,0,0,0.6)', glowBlur: 30, sheen: false,
  } : {
    radius: Math.round(w * 0.06),
    edge: primary ? withAlpha(color, 0.9) : 'rgba(255,255,255,0.25)',
    glow: primary ? withAlpha(color, 0.75) : 'rgba(0,0,0,0.75)',
    glowBlur: primary ? 46 : 26,
  });
  if (holo) paintHolo(ctx, -w / 2, -h / 2, w, h, Math.round(w * 0.06), holo);
  if (tag) {
    ctx.font = '800 11px Geist, sans-serif';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    const text = tag.toUpperCase();
    const tw = ctx.measureText(text).width + 22;
    roundRectPath(ctx, -tw / 2, h / 2 - 12, tw, 24, 12);
    ctx.fillStyle = primary && !calm ? color : 'rgba(12,12,18,0.92)';
    ctx.fill();
    ctx.strokeStyle = calm ? (primary ? withAlpha(color, 0.7) : 'rgba(255,255,255,0.2)') : primary ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.25)';
    ctx.stroke();
    ctx.fillStyle = primary && !calm ? '#fff' : primary ? colors.fg : colors.sub;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 1, h / 2 + 1);
  }
  ctx.restore();
}

// ── flashy extras (deck image) ──────────────────────────────────

// Small seeded PRNG so a deck always renders the same sparkles.
function seededRandom(seedText) {
  let h = 2166136261;
  for (const ch of String(seedText)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Holographic foil: rainbow bands laid over the art in "overlay", plus a
// bright diagonal glint. `strength` 0–1.
function paintHolo(ctx, x, y, w, h, radius, strength = 1) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  const band = ctx.createLinearGradient(x, y, x + w, y + h);
  const hues = [330, 270, 200, 150, 60, 20, 330];
  hues.forEach((hue, i) => band.addColorStop(i / (hues.length - 1), `hsla(${hue}, 95%, 62%, ${0.42 * strength})`));
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = band;
  ctx.fillRect(x, y, w, h);
  // Fine diagonal foil lines.
  ctx.globalCompositeOperation = 'soft-light';
  ctx.strokeStyle = `rgba(255,255,255,${0.22 * strength})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -h; d < w; d += 5) { ctx.moveTo(x + d, y + h); ctx.lineTo(x + d + h, y); }
  ctx.stroke();
  // Glint: a soft white band from upper-left to lower-right.
  ctx.globalCompositeOperation = 'screen';
  const glint = ctx.createLinearGradient(x, y, x + w, y + h);
  glint.addColorStop(0.28, 'rgba(255,255,255,0)');
  glint.addColorStop(0.4, `rgba(255,255,255,${0.38 * strength})`);
  glint.addColorStop(0.46, `rgba(255,255,255,${0.12 * strength})`);
  glint.addColorStop(0.58, 'rgba(255,255,255,0)');
  ctx.fillStyle = glint;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// Light rays fanning out from a point, alternating the deck's two colors.
function paintRays(ctx, cx, cy, radius, c1, c2, rand) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const n = 18;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.15;
    const span = 0.06 + rand() * 0.07;
    const r = radius * (0.7 + rand() * 0.45);
    const col = i % 2 ? c2 : c1;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, withAlpha(col, 0.32));
    g.addColorStop(0.45, withAlpha(col, 0.12));
    g.addColorStop(1, withAlpha(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a - span, a + span);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// Four-point star sparkle with a soft core.
function drawSparkle(ctx, x, y, size, color, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const core = ctx.createRadialGradient(x, y, 0, x, y, size * 1.6);
  core.addColorStop(0, `rgba(255,255,255,${alpha})`);
  core.addColorStop(0.25, withAlpha(color, alpha * 0.8));
  core.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = core;
  ctx.fillRect(x - size * 1.6, y - size * 1.6, size * 3.2, size * 3.2);
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  ctx.beginPath();
  ctx.moveTo(x, y - size * 2.4);
  ctx.quadraticCurveTo(x, y, x + size * 2.4, y);
  ctx.quadraticCurveTo(x, y, x, y + size * 2.4);
  ctx.quadraticCurveTo(x, y, x - size * 2.4, y);
  ctx.quadraticCurveTo(x, y, x, y - size * 2.4);
  ctx.fill();
  ctx.restore();
}

// Scatter of sparkles and soft bokeh dots over a region.
// `avoid` is a list of [x, y, w, h] rects (cards, stats) to keep clear.
function paintSparkles(ctx, { x, y, w, h, count, c1, c2, rand, avoid = [] }) {
  for (let i = 0; i < count; i++) {
    const px = x + rand() * w, py = y + rand() * h;
    const col = rand() < 0.5 ? c1 : c2;
    const pad = 14;
    if (avoid.some(([ax, ay, aw, ah]) => px > ax - pad && px < ax + aw + pad && py > ay - pad && py < ay + ah + pad)) {
      rand(); rand(); // keep the sequence (and so the layout) stable
      continue;
    }
    if (rand() < 0.35) {
      drawSparkle(ctx, px, py, 1.5 + rand() * 3.5, col, 0.5 + rand() * 0.5);
    } else {
      const r = 2 + rand() * 7;
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, withAlpha(col, 0.45 * rand() + 0.15));
      g.addColorStop(1, withAlpha(col, 0));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

// A glowing horizon line, brightest in the middle.
function paintGlowLine(ctx, x1, x2, y, c1, c2) {
  ctx.save();
  const g = ctx.createLinearGradient(x1, 0, x2, 0);
  g.addColorStop(0, withAlpha(c1, 0));
  g.addColorStop(0.3, withAlpha(c1, 0.9));
  g.addColorStop(0.5, '#ffffff');
  g.addColorStop(0.7, withAlpha(c2, 0.9));
  g.addColorStop(1, withAlpha(c2, 0));
  ctx.shadowColor = withAlpha(c1, 0.9);
  ctx.shadowBlur = 18;
  ctx.fillStyle = g;
  ctx.fillRect(x1, y - 1, x2 - x1, 2);
  ctx.restore();
}

// Ornate frame: an outer and inner rule in the deck's colors, with corner
// brackets and diamonds.
function paintFrame(ctx, W, H, c1, c2) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, c1);
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, c2);
  ctx.save();
  ctx.strokeStyle = g;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.globalAlpha = 0.25;
  ctx.lineWidth = 1;
  ctx.strokeRect(20, 20, W - 40, H - 40);
  ctx.globalAlpha = 1;
  ctx.shadowColor = withAlpha(c1, 0.8);
  ctx.shadowBlur = 12;
  ctx.lineWidth = 3;
  const L = 54;
  for (const [cx, cy, sx, sy] of [[14, 14, 1, 1], [W - 14, 14, -1, 1], [14, H - 14, 1, -1], [W - 14, H - 14, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * L);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + sx * L, cy);
    ctx.stroke();
    ctx.save();
    ctx.translate(cx + sx * 10, cy + sy * 10);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = g;
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
  }
  // Diamonds midway along the top and bottom edges.
  for (const yy of [14, H - 14]) {
    ctx.save();
    ctx.translate(W / 2, yy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = g;
    ctx.fillRect(-6, -6, 12, 12);
    ctx.fillStyle = '#0b0b12';
    ctx.fillRect(-2.5, -2.5, 5, 5);
    ctx.restore();
  }
  ctx.restore();
}

// ── deck image: Material 3 style ────────────────────────────────
// A calm Material 3 (dark scheme) layout: tonal surfaces generated from the
// deck's main domain color, rounded containers, soft elevation, Roboto type.
// Same inputs as the showcase image; picked by meta.style === 'material'.

const M3_FONT = '"Roboto", Geist, system-ui, sans-serif';
const m3 = (weight, size) => `${weight} ${size}px ${M3_FONT}`;

// Material 3 dark-scheme roles, approximated from a seed color with
// oklch mixes (tone 80 primary on tone 20, tonal containers, tinted surfaces).
function m3Scheme(seed, seed2) {
  const mix = (a, pct, b, fb) => cssColor(`color-mix(in oklch, ${a} ${pct}%, ${b})`, fb);
  return {
    surface: mix(seed, 6, '#111014', '#131216'),
    surfaceLow: mix(seed, 8, '#19171c', '#1a191d'),
    surfaceContainer: mix(seed, 9, '#1e1c21', '#1f1d22'),
    surfaceHigh: mix(seed, 11, '#28262b', '#29272c'),
    surfaceHighest: mix(seed, 13, '#333036', '#343137'),
    onSurface: '#e7e1e7',
    onSurfaceVariant: mix(seed, 12, '#cbc4cf', '#cbc4cf'),
    outline: mix(seed, 12, '#958f99', '#958f99'),
    outlineVariant: mix(seed, 12, '#4a454f', '#4a454f'),
    primary: mix(seed, 55, 'white', '#d0bcff'),
    onPrimary: mix(seed, 45, '#0b0a0d', '#381e72'),
    primaryContainer: mix(seed, 48, '#16151a', '#4f378b'),
    onPrimaryContainer: mix(seed, 22, 'white', '#eaddff'),
    secondaryContainer: mix(seed2, 32, '#1d1b20', '#4a4458'),
    onSecondaryContainer: mix(seed2, 20, 'white', '#e8def8'),
  };
}

// Elevation as Material does it on dark surfaces: a soft key shadow.
function m3Shadow(ctx, level = 1) {
  ctx.shadowColor = `rgba(0,0,0,${0.32 + level * 0.06})`;
  ctx.shadowBlur = 3 + level * 4;
  ctx.shadowOffsetY = 1 + level;
}

function m3Surface(ctx, x, y, w, h, r, fill, { elevation = 0, stroke = null } = {}) {
  ctx.save();
  if (elevation) m3Shadow(ctx, elevation);
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
  if (stroke) {
    roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

// Card art clipped to a rounded rect, on a level-1 shadow.
function m3Card(ctx, img, name, x, y, w, h, r, s, alignY = 0) {
  m3Surface(ctx, x, y, w, h, r, s.surfaceHighest, { elevation: 1 });
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  if (img) drawCover(ctx, img, x, y, w, h, alignY);
  else {
    ctx.fillStyle = s.onSurfaceVariant;
    ctx.font = m3(500, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name ?? '', x + w / 2, y + h / 2, w - 16);
  }
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
}

// Outlined chip with a leading color dot (Material 3 chips are 32px, 8px radius).
function m3Chip(ctx, x, y, label, dot, s) {
  ctx.font = m3(500, 14);
  const w = ctx.measureText(label).width + (dot ? 42 : 32);
  roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, 31, 8);
  ctx.strokeStyle = s.outline;
  ctx.lineWidth = 1;
  ctx.stroke();
  let tx = x + 16;
  if (dot) {
    ctx.beginPath();
    ctx.arc(x + 17, y + 16, 5, 0, Math.PI * 2);
    ctx.fillStyle = dot;
    ctx.fill();
    tx = x + 30;
  }
  ctx.fillStyle = s.onSurfaceVariant;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, tx, y + 16.5);
  ctx.textBaseline = 'top';
  return w;
}

// Small badge (count) — Material "large badge": 16px+ pill.
function m3Badge(ctx, cx, cy, text, s) {
  ctx.font = m3(500, 12);
  const w = Math.max(24, ctx.measureText(text).width + 14);
  ctx.save();
  m3Shadow(ctx, 1);
  roundRectPath(ctx, cx - w / 2, cy - 11, w, 22, 11);
  ctx.fillStyle = s.primary;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = s.onPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 0.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
}

async function exportDeckImageMaterial({ deckName, identity, sections: sectionsIn, meta = {} }) {
  const W = 1440, P = 40, PAD = 24, GAP = 16, COLS = 8;
  const MW = (W - 2 * P - 2 * PAD - (COLS - 1) * GAP) / COLS;
  const MH = Math.round(MW * 7 / 5);
  const LW = MW * 2 + GAP, LH = Math.round(LW * 5 / 7);
  const ROW_GAP = 24, SEC_HEAD = 56, SEC_GAP = 20;

  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await Promise.all(['400 36px Roboto', '500 14px Roboto', '700 14px Roboto'].map(f => document.fonts.load(f)));
    } catch { /* fall back to Geist */ }
  }
  const colors = themeColors();
  const { factionColors, c1, c2 } = deckPalette(colors, meta.factions);
  const s = m3Scheme(c1, c2);

  const sections = (sectionsIn ?? []).filter(sec => sec.rows?.length).map(sec => {
    const perRow = sec.landscape ? Math.floor(COLS / 2) : COLS;
    const cw = sec.landscape ? LW : MW, ch = sec.landscape ? LH : MH;
    const gridRows = Math.ceil(sec.rows.length / perRow);
    return { ...sec, perRow, cw, ch, gridRows, h: PAD + SEC_HEAD + gridRows * ch + (gridRows - 1) * ROW_GAP + PAD + 6 };
  });

  // Hero geometry.
  const ids = identity ?? [];
  const IDW = ids.length <= 2 ? 196 : ids.length <= 3 ? 150 : 118;
  const IDH = Math.round(IDW * 7 / 5);
  const idsW = ids.length ? ids.length * IDW + (ids.length - 1) * 16 : 0;
  const TOPBAR = 64;
  const HERO_INNER = Math.max(ids.length ? IDH + 44 : 0, 430);
  const HERO_H = HERO_INNER + 2 * 28;
  const FOOT = 56;
  const H = P + TOPBAR + HERO_H + SEC_GAP + sections.reduce((n, sec, i) => n + sec.h + (i ? SEC_GAP : 0), 0) + FOOT + P / 2;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  const idImgs = await Promise.all(ids.map(([, c]) => loadImage(c.media?.image_url)));
  const secImgs = await Promise.all(sections.map(sec => Promise.all(sec.rows.map(({ card }) => loadImage(card.media?.image_url)))));

  // Background.
  ctx.fillStyle = s.surface;
  ctx.fillRect(0, 0, W, H);

  // ── top app bar ──
  let y = P;
  ctx.save();
  roundRectPath(ctx, P, y + 8, 40, 40, 20);
  ctx.fillStyle = s.primaryContainer;
  ctx.fill();
  ctx.translate(P + 20, y + 28);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = s.onPrimaryContainer;
  ctx.fillRect(-7, -7, 14, 14);
  ctx.fillStyle = s.primaryContainer;
  ctx.fillRect(-3, -3, 6, 6);
  ctx.restore();
  ctx.fillStyle = s.onSurface;
  ctx.font = m3(400, 22);
  ctx.fillText(meta.gameLabel ? `${meta.gameLabel} deck` : 'Deck', P + 56, y + 16);
  ctx.textAlign = 'right';
  ctx.fillStyle = s.onSurfaceVariant;
  ctx.font = m3(500, 14);
  ctx.fillText(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), W - P, y + 20);
  ctx.textAlign = 'left';
  y += TOPBAR;

  // ── hero card ──
  m3Surface(ctx, P, y, W - 2 * P, HERO_H, 28, s.surfaceContainer);
  const hx = P + 28, hy = y + 28;
  ids.forEach(([label, c], i) => {
    const x = hx + i * (IDW + 16);
    m3Card(ctx, idImgs[i], c.name, x, hy, IDW, IDH, 16, s);
    // Label pill under each card (tonal for the starting legend).
    ctx.font = m3(500, 12);
    const text = label;
    const tw = ctx.measureText(text).width + 24;
    roundRectPath(ctx, x, hy + IDH + 12, tw, 28, 14);
    ctx.fillStyle = i === 0 ? s.secondaryContainer : s.surfaceHigh;
    ctx.fill();
    ctx.fillStyle = i === 0 ? s.onSecondaryContainer : s.onSurfaceVariant;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 12, hy + IDH + 26.5);
    ctx.textBaseline = 'top';
  });

  const rx = hx + (idsW ? idsW + 36 : 0);
  const rw = W - P - 28 - rx;
  let ry = hy;
  // Display Small deck name, body subtitle.
  ctx.fillStyle = s.onSurface;
  ctx.font = m3(400, 40);
  const titleLines = wrapLines(ctx, deckName || 'Deck', rw, 2);
  titleLines.forEach((ln, i) => ctx.fillText(ln, rx, ry + i * 48));
  ry += titleLines.length * 48 + 4;
  const sub = ids.map(([label, c]) => (/champ/i.test(label) ? `${c.name} (champion)` : c.name)).join('  •  ');
  if (sub) {
    ctx.fillStyle = s.onSurfaceVariant;
    ctx.font = m3(400, 16);
    const [line] = wrapLines(ctx, sub, rw, 1);
    ctx.fillText(line ?? sub, rx, ry);
    ry += 32;
  }
  // Domain chips.
  if (meta.factions?.length) {
    let cx = rx;
    meta.factions.forEach((f, i) => { cx += m3Chip(ctx, cx, ry, f.label, factionColors[i], s) + 8; });
    ry += 48;
  }

  // Metric tiles (tonal).
  const counts = meta.counts ?? [];
  const tiles = counts.length;
  const tileGap = 12;
  const tileW = tiles ? (rw - (tiles - 1) * tileGap) / tiles : 0;
  counts.forEach(([label, n, target], i) => {
    const x = rx + i * (tileW + tileGap);
    const done = target != null && n === target;
    m3Surface(ctx, x, ry, tileW, 84, 16, done ? s.secondaryContainer : s.surfaceHigh);
    ctx.fillStyle = done ? s.onSecondaryContainer : s.onSurface;
    ctx.font = m3(400, 28);
    ctx.fillText(String(n), x + 16, ry + 14);
    if (target != null) {
      const nw = ctx.measureText(String(n)).width;
      ctx.fillStyle = s.onSurfaceVariant;
      ctx.font = m3(400, 16);
      ctx.fillText(`/ ${target}`, x + 22 + nw, ry + 24);
    }
    ctx.fillStyle = done ? s.onSecondaryContainer : s.onSurfaceVariant;
    ctx.font = m3(500, 12);
    ctx.fillText(label, x + 16, ry + 56);
    if (target) {
      // Linear progress indicator: track + active segment.
      const px = x + 16, pw = tileW - 32;
      roundRectPath(ctx, px, ry + 74, pw, 4, 2);
      ctx.fillStyle = s.outlineVariant;
      ctx.fill();
      roundRectPath(ctx, px, ry + 74, Math.max(4, pw * Math.min(1, n / target)), 4, 2);
      ctx.fillStyle = s.primary;
      ctx.fill();
    }
  });
  ry += 84 + 16;

  // Energy curve card.
  const curve = meta.curve ?? [];
  const curveH = hy + HERO_INNER - ry;
  if (curve.some(n => n > 0) && curveH > 120) {
    m3Surface(ctx, rx, ry, rw, curveH, 16, s.surfaceHigh);
    const cx0 = rx + 20, cy0 = ry + 16;
    ctx.fillStyle = s.onSurface;
    ctx.font = m3(500, 16);
    ctx.fillText(`${meta.costLabel ?? 'Cost'} curve`, cx0, cy0);
    ctx.fillStyle = s.onSurfaceVariant;
    ctx.font = m3(400, 14);
    ctx.fillText(`Average ${(meta.avg ?? 0).toFixed(1)}`, cx0, cy0 + 24);
    const typesW = meta.types?.length ? 150 : 0;
    const bx0 = cx0, bwTotal = rw - 40 - typesW;
    const bw = bwTotal / curve.length;
    const baseY = ry + curveH - 34;
    const top = cy0 + 70;
    const maxH = baseY - top;
    const max = Math.max(1, ...curve);
    const peak = Math.max(...curve);
    ctx.fillStyle = s.outlineVariant;
    ctx.fillRect(bx0, baseY, bwTotal, 1);
    curve.forEach((n, e) => {
      const w = Math.min(bw * 0.52, 40);
      const x = bx0 + e * bw + (bw - w) / 2;
      ctx.textAlign = 'center';
      if (n) {
        const h = Math.max(8, (n / max) * maxH);
        const tr = Math.min(w / 2, h / 2);
        roundRectPath(ctx, x, baseY - h, w, h, [tr, tr, Math.min(4, tr), Math.min(4, tr)]);
        ctx.fillStyle = n === peak ? s.primary : s.primaryContainer;
        ctx.fill();
        ctx.fillStyle = n === peak ? s.primary : s.onSurfaceVariant;
        ctx.font = m3(500, 12);
        ctx.fillText(String(n), x + w / 2, baseY - h - 18);
      }
      ctx.fillStyle = s.onSurfaceVariant;
      ctx.font = m3(500, 12);
      ctx.fillText(e === (meta.curveMax ?? curve.length - 1) ? `${e}+` : String(e), x + w / 2, baseY + 10);
      ctx.textAlign = 'left';
    });
    if (typesW) {
      const lx = rx + rw - typesW;
      meta.types.slice(0, 5).forEach(([label, n], i) => {
        const ly = cy0 + 4 + i * 26;
        ctx.fillStyle = s.onSurface;
        ctx.font = m3(500, 14);
        ctx.textAlign = 'right';
        ctx.fillText(String(n), lx + 26, ly);
        ctx.textAlign = 'left';
        ctx.fillStyle = s.onSurfaceVariant;
        ctx.font = m3(400, 14);
        ctx.fillText(label, lx + 36, ly);
      });
    }
  }
  y += HERO_H + SEC_GAP;

  // ── sections ──
  const champName = ids.find(([label]) => /champ/i.test(label))?.[1]?.name ?? null;
  sections.forEach((sec, si) => {
    if (si) y += SEC_GAP;
    m3Surface(ctx, P, y, W - 2 * P, sec.h, 24, s.surfaceLow);
    const sx = P + PAD;
    // Title Large + count badge.
    ctx.fillStyle = s.onSurface;
    ctx.font = m3(400, 22);
    ctx.fillText(sec.label, sx, y + PAD + 2);
    const lw = ctx.measureText(sec.label).width;
    const total = String(sec.rows.reduce((n, r) => n + r.qty, 0));
    ctx.font = m3(500, 12);
    const bw = Math.max(28, ctx.measureText(total).width + 16);
    roundRectPath(ctx, sx + lw + 12, y + PAD + 4, bw, 24, 12);
    ctx.fillStyle = s.secondaryContainer;
    ctx.fill();
    ctx.fillStyle = s.onSecondaryContainer;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(total, sx + lw + 12 + bw / 2, y + PAD + 16.5);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const gy = y + PAD + SEC_HEAD;
    sec.rows.forEach(({ card, qty }, i) => {
      const cx = sx + (i % sec.perRow) * (sec.cw + GAP);
      const cy = gy + Math.floor(i / sec.perRow) * (sec.ch + ROW_GAP);
      m3Card(ctx, secImgs[si][i], card.name, cx, cy, sec.cw, sec.ch, 12, s, sec.landscape ? 0.5 : 0);
      // Badges hang off the bottom corners so they never cover the card's own icons.
      if (qty > 1 || !sec.landscape) m3Badge(ctx, cx + sec.cw - 18, cy + sec.ch, `×${qty}`, s);
      if (champName && card.name === champName) {
        ctx.save();
        m3Shadow(ctx, 1);
        ctx.beginPath();
        ctx.arc(cx + 18, cy + sec.ch, 13, 0, Math.PI * 2);
        ctx.fillStyle = s.primary;
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = s.onPrimary;
        ctx.font = m3(700, 14);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', cx + 18, cy + sec.ch + 1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
      }
    });
    y += sec.h;
  });

  // ── footer ──
  ctx.fillStyle = s.onSurfaceVariant;
  ctx.font = m3(500, 12);
  ctx.fillText(`${deckName || 'Deck'}${meta.gameLabel ? `  •  ${meta.gameLabel}` : ''}`, P + 4, H - FOOT + 8);

  await downloadCanvas(canvas, deckName || 'deck', { jpeg: true });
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
  if (meta.style === 'material') {
    return exportDeckImageMaterial({
      deckName,
      identity: (identityIn ?? [['Legend', legend], ['Champion', champion]]).filter(([, c]) => c),
      sections: sectionsIn ?? [{ label: 'Main Deck', rows: mainRows ?? [] }],
      meta,
    });
  }
  // 'showcase' is the calm default; 'vivid' keeps the rays, sparkles, foil and glow.
  const vivid = meta.style === 'vivid';
  const calm = !vivid;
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
  // Extra height in the header gives the energy curve room to breathe.
  const CURVE_ROOM = meta.curve?.some(n => n > 0) ? 50 : 0;
  const HERO_H = Math.max(idCount ? IDH + 40 : 0, 320) + P * 2 + CURVE_ROOM;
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

  paintBackdrop(ctx, { W, H, heroH: HERO_H, heroImg: idImgs[0], colors, c1, c2, calm });
  const rand = seededRandom(`${deckName}|${identity.map(([, c]) => c.id).join(',')}`);

  // ── identity cards: fanned, with rays and an aura behind the stack ──
  const fanX = P + 10, fanY = P + 14;
  if (idCount) {
    if (vivid) {
      paintRays(ctx, fanX + idsW / 2, fanY + IDH / 2, Math.max(idsW, IDH) * 1.25, c1, c2, rand);
      glowAt(ctx, fanX + idsW / 2, fanY + IDH / 2, Math.max(idsW, IDH) * 0.75, c1, 0.45);
      const statsTop = P + 6 + 28 + 64 + 40; // below the kicker, title and subtitle
      paintSparkles(ctx, { x: 24, y: 24, w: W - 48, h: HERO_H - 30, count: 80, c1, c2, rand,
        avoid: [[fanX - 20, fanY - 10, idsW + 40, IDH + 40], [P + idsW + 54, statsTop, W, HERO_H]] });
    }
    // Draw back-to-front so the starting legend ends up on top.
    for (let i = idCount - 1; i >= 0; i--) {
      const [label, c] = identity[i];
      paintHeroCard(ctx, {
        img: idImgs[i], card: c, w: IDW, h: IDH, tag: label, color: c1, colors, primary: i === 0, holo: calm ? 0 : i === 0 ? 1 : 0.45, calm,
        cx: fanX + i * (IDW - OVERLAP) + IDW / 2,
        cy: fanY + IDH / 2 + (i === 0 ? 0 : 10),
        angle: ((i - (idCount - 1) / 2) * (idCount > 2 ? 4 : 6) * (calm ? 0.5 : 1)) * Math.PI / 180,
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
    factions: meta.factions ?? [], factionColors, colors, c1, c2, shine: vivid, glow: vivid,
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
    if (vivid) {
      ctx.shadowColor = withAlpha(c1, 0.6);
      ctx.shadowBlur = 16;
    }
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
    // One color throughout: the deck's main domain color, from a light tint at
    // the top of each bar to a deep shade at the base.
    const tint = cssColor(`color-mix(in oklch, ${c1} 62%, white)`, c1);
    const deep = cssColor(`color-mix(in oklch, ${c1} 62%, black)`, c1);
    const peak = Math.max(...curve);
    // Baseline: a hairline in the same color, fading out at both ends.
    const base = ctx.createLinearGradient(bx0, 0, bx0 + bw * curve.length, 0);
    base.addColorStop(0, withAlpha(c1, 0));
    base.addColorStop(0.15, withAlpha(c1, 0.45));
    base.addColorStop(0.85, withAlpha(c1, 0.45));
    base.addColorStop(1, withAlpha(c1, 0));
    ctx.fillStyle = base;
    ctx.fillRect(bx0, baseY, bw * curve.length, 1);
    curve.forEach((n, e) => {
      const bx = bx0 + e * bw;
      const w = Math.min(bw * 0.56, 46);
      const x = bx + (bw - w) / 2;
      ctx.textAlign = 'center';
      if (!n) {
        // Empty cost: a faint placeholder tick.
        roundRectPath(ctx, x + w * 0.3, baseY - 3, w * 0.4, 3, 1.5);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fill();
      } else {
        const h = Math.max(6, (n / max) * barMaxH);
        const by = baseY - h;
        const r = Math.min(7, w / 2);
        if (calm) {
          const body = ctx.createLinearGradient(0, by, 0, baseY);
          body.addColorStop(0, n === peak ? c1 : withAlpha(c1, 0.75));
          body.addColorStop(1, withAlpha(c1, n === peak ? 0.7 : 0.45));
          roundRectPath(ctx, x, by, w, h, r);
          ctx.fillStyle = body;
          ctx.fill();
          ctx.fillStyle = colors.fg;
          ctx.font = '700 12px "Geist Mono", monospace';
          ctx.fillText(String(n), bx + bw / 2, by - 18);
          ctx.fillStyle = n ? colors.sub : colors.faint;
          ctx.font = '600 11px "Geist Mono", monospace';
          ctx.fillText(e === (meta.curveMax ?? curve.length - 1) ? `${e}+` : String(e), bx + bw / 2, baseY + 8);
          ctx.textAlign = 'left';
          return;
        }
        // Bar body with a soft glow in its own color.
        const body = ctx.createLinearGradient(0, by, 0, baseY);
        body.addColorStop(0, tint);
        body.addColorStop(0.35, c1);
        body.addColorStop(1, deep);
        ctx.save();
        ctx.shadowColor = withAlpha(c1, 0.55);
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 4;
        roundRectPath(ctx, x, by, w, h, r);
        ctx.fillStyle = body;
        ctx.fill();
        ctx.restore();
        // Glass: a narrow sheen down the left side and a crisp top edge.
        ctx.save();
        roundRectPath(ctx, x, by, w, h, r);
        ctx.clip();
        const sheen = ctx.createLinearGradient(x, 0, x + w, 0);
        sheen.addColorStop(0, 'rgba(255,255,255,0.05)');
        sheen.addColorStop(0.18, 'rgba(255,255,255,0.32)');
        sheen.addColorStop(0.34, 'rgba(255,255,255,0.04)');
        sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
        ctx.fillStyle = sheen;
        ctx.fillRect(x, by, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(x + r * 0.6, by + 1, w - r * 1.2, 1.5);
        ctx.restore();
        // A lit cap: soft light pooling on top of the bar.
        const cap = ctx.createRadialGradient(x + w / 2, by, 0, x + w / 2, by, w * 0.9);
        cap.addColorStop(0, withAlpha(tint, 0.55));
        cap.addColorStop(1, withAlpha(tint, 0));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = cap;
        ctx.fillRect(x - w * 0.4, by - w * 0.9, w * 1.8, w * 1.8);
        ctx.restore();
        // Reflection on the "floor", fading out quickly.
        const refH = Math.min(18, h * 0.35);
        const refl = ctx.createLinearGradient(0, baseY + 1, 0, baseY + 1 + refH);
        refl.addColorStop(0, withAlpha(c1, 0.28));
        refl.addColorStop(1, withAlpha(c1, 0));
        ctx.fillStyle = refl;
        ctx.fillRect(x, baseY + 1, w, refH);
        // Count above the bar; the peak gets the accent tint.
        ctx.fillStyle = n === peak ? tint : colors.fg;
        ctx.font = `${n === peak ? 800 : 700} ${n === peak ? 13 : 12}px "Geist Mono", monospace`;
        ctx.fillText(String(n), bx + bw / 2, by - 18);
      }
      ctx.fillStyle = n ? colors.sub : colors.faint;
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

  if (vivid) paintGlowLine(ctx, P, W - P, HERO_H - 14, c1, c2);
  else {
    const hl = ctx.createLinearGradient(P, 0, W - P, 0);
    hl.addColorStop(0, 'rgba(255,255,255,0)');
    hl.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(P, HERO_H - 14, W - 2 * P, 1);
  }

  // ── sections ──
  const champName = identity.find(([label]) => /champ/i.test(label))?.[1]?.name ?? null;
  const SHINY = new Set(['showcase', 'epic', 'rare', 'promo']);
  const cardRects = [];
  let y = HERO_H + 10;
  sections.forEach((sec, si) => {
    if (si) y += SEC_GAP;
    const total = sec.rows.reduce((n, r) => n + r.qty, 0);
    paintHeading(ctx, { x: P, y, right: W - P, label: sec.label, count: total, colors, c1, c2, calm });
    // A glowing diamond at the end of the divider.
    if (vivid) {
    ctx.save();
    ctx.translate(W - P - 6, y + 12.5);
    ctx.rotate(Math.PI / 4);
    ctx.shadowColor = withAlpha(c2, 0.9);
    ctx.shadowBlur = 12;
    ctx.fillStyle = c2;
    ctx.fillRect(-4, -4, 8, 8);
    ctx.restore();
    }
    const gy = y + SEC_HEAD;

    sec.rows.forEach(({ card, qty }, i) => {
      const col = i % sec.perRow;
      const row = Math.floor(i / sec.perRow);
      const cx = P + col * (sec.cw + GAP);
      const cy = gy + row * (sec.ch + ROW_GAP);
      const tint = cardColor(card);
      cardRects.push([cx, cy - 12, sec.cw + 12, sec.ch + 24]);
      if (qty > 1) drawStack(ctx, qty, cx, cy, sec.cw, sec.ch, calm ? 'rgba(255,255,255,0.12)' : tint ? withAlpha(tint, 0.55) : 'rgba(255,255,255,0.18)');
      drawCardFancy(ctx, sectionImgs[si][i], card.name, cx, cy, sec.cw, sec.ch, calm ? {
        alignY: sec.landscape ? 0.5 : 0, glow: 'rgba(0,0,0,0.55)', glowBlur: 16, edge: 'rgba(255,255,255,0.1)', sheen: false,
      } : {
        alignY: sec.landscape ? 0.5 : 0,
        glow: tint ? withAlpha(tint, 0.5) : 'rgba(0,0,0,0.6)',
        edge: tint ? withAlpha(tint, 0.45) : 'rgba(255,255,255,0.16)',
      });
      // Foil shine on showcase / epic / rare printings and alternate arts.
      if (vivid && SHINY.has(String(card.classification?.rarity ?? '').toLowerCase()) || card.metadata?.alternate_art) {
        paintHolo(ctx, cx, cy, sec.cw, sec.ch, 10, String(card.classification?.rarity ?? '').toLowerCase() === 'rare' ? 0.35 : 0.6);
      }
      // The chosen champion gets a star.
      if (champName && card.name === champName) {
        ctx.save();
        ctx.translate(cx + sec.cw - 14, cy + 14);
        ctx.beginPath();
        ctx.arc(0, 0, 13, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10,10,16,0.85)';
        ctx.shadowColor = vivid ? withAlpha(c1, 0.9) : 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = vivid ? 12 : 6;
        ctx.fill();
        ctx.strokeStyle = c1;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffd86b';
        ctx.font = '700 15px Geist, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', 0, 1);
        ctx.restore();
      }
      if (qty > 1 || !sec.landscape) {
        if (calm) drawQtyPillCalm(ctx, qty, cx, cy, sec.cw, sec.ch, tint ?? 'rgba(255,255,255,0.4)');
        else drawQtyPill(ctx, qty, cx, cy, sec.cw, sec.ch, tint ?? c1, tint ? cssColor(`color-mix(in oklch, ${tint} 60%, black)`, c2) : c2);
      }
    });
    y += sec.h;
  });

  paintFooter(ctx, { W, P, y: H - FOOT_H, name: deckName || 'Deck', gameLabel: meta.gameLabel, colors, c1, c2 });
  // Vivid: a few sparkles drifting down the page and the ornate frame. Grain
  // on top either way — it keeps the big gradients from banding.
  if (vivid) {
    paintSparkles(ctx, { x: 24, y: HERO_H + 20, w: W - 48, h: H - HERO_H - FOOT_H - 40, count: 34, c1, c2, rand, avoid: cardRects });
    paintFrame(ctx, W, H, c1, c2);
  }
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
  if (meta.style === 'tournament') return exportSidingTournamentImage({ deckName, plans, legend, meta });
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

// ── siding guide: tournament sheet ──────────────────────────────
// A plain, printable sheet — white paper, dark text, no art — that is quick to
// read between games: one box per matchup with OUT and IN lists side by side.
async function exportSidingTournamentImage({ deckName, plans, legend, meta = {} }) {
  const W = 1240, P = 44, GAP = 22, COLS = 2;
  const BOX_W = (W - 2 * P - (COLS - 1) * GAP) / COLS;
  const BP = 18, LINE = 25, BOX_HEAD = 58, COL_HEAD = 30, COL_GAP = 22;
  const colW = (BOX_W - 2 * BP - COL_GAP) / 2;
  const HEAD_H = 158, FOOT_H = 48;
  const ink = '#16161d', sub = '#4a4a57', faint = '#8a8a96', rule = '#d9d9e0', paper = '#ffffff', tintBg = '#f4f4f7';
  const outColor = '#c4262e', inColor = '#1f7a35';

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* fallbacks */ }
  }
  const tint = cardColorResolver();
  // One line, ellipsized — names never wrap on the sheet.
  const fit = (text, maxW) => {
    let t = String(text ?? '');
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  const sortRows = (rows) => [...rows].sort((a, b) => b.qty - a.qty || a.card.name.localeCompare(b.card.name));
  const list = (plans ?? []).filter(Boolean).map(p => ({ ...p, out: sortRows(p.out), in: sortRows(p.in) }));
  const boxH = (p) => BOX_HEAD + COL_HEAD + Math.max(1, p.out.length, p.in.length) * LINE + BP;
  const rows = [];
  for (let i = 0; i < list.length; i += COLS) rows.push(list.slice(i, i + COLS));
  const rowH = rows.map(r => Math.max(...r.map(boxH)));
  const H = HEAD_H + rowH.reduce((s, h) => s + h, 0) + Math.max(0, rows.length - 1) * GAP + (list.length ? 0 : 60) + FOOT_H + P;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // Header: kicker, deck name, legend · matchups · date, then a rule.
  drawCaps(ctx, `${meta.gameLabel ? `${meta.gameLabel} · ` : ''}Siding guide`, P, P - 4, sub, 11.5, 2.5, 700);
  ctx.fillStyle = ink;
  ctx.font = '800 34px Geist, sans-serif';
  ctx.fillText(fit(deckName || 'Deck', W - 2 * P - 260), P, P + 16);
  ctx.fillStyle = sub;
  ctx.font = '500 15px Geist, sans-serif';
  const bits = [legend?.name, `${list.length} matchup${list.length === 1 ? '' : 's'}`].filter(Boolean);
  ctx.fillText(bits.join('  ·  '), P, P + 58);
  // Key, top right.
  ctx.font = '700 13px Geist, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = inColor;
  ctx.fillText('+ IN  from sideboard', W - P, P + 40);
  ctx.fillStyle = outColor;
  ctx.fillText('− OUT  from main deck', W - P, P + 20);
  ctx.fillStyle = faint;
  ctx.font = '500 12px Geist, sans-serif';
  ctx.fillText(new Date().toLocaleDateString(), W - P, P + 60);
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.fillRect(P, HEAD_H - 26, W - 2 * P, 2);

  if (!list.length) {
    ctx.fillStyle = faint;
    ctx.font = 'italic 15px Geist, sans-serif';
    ctx.fillText('No siding plans yet.', P, HEAD_H + 10);
  }

  const drawList = (rowsIn, x, y, color, label) => {
    const total = rowsIn.reduce((n, r) => n + r.qty, 0);
    drawCaps(ctx, `${label} ${color === outColor ? '−' : '+'}${total}`, x, y + 6, color, 11.5, 2, 800);
    ctx.fillStyle = rule;
    ctx.fillRect(x, y + COL_HEAD - 7, colW, 1);
    let ly = y + COL_HEAD;
    if (!rowsIn.length) {
      ctx.fillStyle = faint;
      ctx.font = 'italic 14px Geist, sans-serif';
      ctx.fillText('No changes', x, ly + 4);
      return;
    }
    for (const { card, qty } of rowsIn) {
      ctx.fillStyle = color;
      ctx.font = '800 15px "Geist Mono", monospace';
      ctx.fillText(`${qty}`, x, ly + 4);
      ctx.fillStyle = ink;
      ctx.font = '500 15px Geist, sans-serif';
      ctx.fillText(fit(card.name, colW - 26), x + 24, ly + 4);
      ly += LINE;
    }
  };

  let y = HEAD_H;
  rows.forEach((r, ri) => {
    r.forEach((p, ci) => {
      const x = P + ci * (BOX_W + GAP);
      const h = rowH[ri];
      roundRectPath(ctx, x + 0.5, y + 0.5, BOX_W - 1, h - 1, 10);
      ctx.strokeStyle = rule;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Head band with the opponent's domain colors as a left stripe.
      ctx.save();
      roundRectPath(ctx, x, y, BOX_W, BOX_HEAD - 8, 10);
      ctx.clip();
      ctx.fillStyle = tintBg;
      ctx.fillRect(x, y, BOX_W, BOX_HEAD - 8);
      const doms = tint.domains(p.opp);
      doms.forEach((d, i) => {
        ctx.fillStyle = d.color;
        ctx.fillRect(x, y + i * (BOX_HEAD - 8) / doms.length, 6, (BOX_HEAD - 8) / doms.length);
      });
      ctx.restore();
      ctx.fillStyle = faint;
      ctx.font = '800 13px Geist, sans-serif';
      ctx.fillText('VS', x + BP + 2, y + 17);
      ctx.fillStyle = ink;
      ctx.font = '800 19px Geist, sans-serif';
      const outT = p.out.reduce((n, q) => n + q.qty, 0), inT = p.in.reduce((n, q) => n + q.qty, 0);
      const balText = outT === inT ? `${outT} ⇄ ${inT}` : `−${outT} / +${inT} !`;
      ctx.save();
      ctx.font = '700 13px "Geist Mono", monospace';
      const bw = ctx.measureText(balText).width;
      ctx.restore();
      ctx.fillText(fit(p.opp?.name ?? 'Unknown legend', BOX_W - 2 * BP - 40 - bw - 16), x + BP + 30, y + 14);
      ctx.font = '700 13px "Geist Mono", monospace';
      ctx.fillStyle = outT === inT ? sub : outColor;
      ctx.textAlign = 'right';
      ctx.fillText(balText, x + BOX_W - BP, y + 18);
      ctx.textAlign = 'left';
      const top = y + BOX_HEAD;
      drawList(p.out, x + BP, top, outColor, 'Out');
      drawList(p.in, x + BP + colW + COL_GAP, top, inColor, 'In');
    });
    y += rowH[ri] + GAP;
  });

  ctx.fillStyle = faint;
  ctx.font = '500 12px Geist, sans-serif';
  ctx.fillText(`${deckName || 'Deck'} — siding guide`, P, H - FOOT_H + 10);
  await downloadCanvas(canvas, `${deckName || 'deck'} siding - tournament`, { jpeg: false });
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

// ── build tree ("builds map") image ─────────────────────────────
// The deck's build tree as a poster: the core on top, each branch level below
// it (left-to-right order kept from the graph), curved links parent → child.
// The core shows its shared cards; every build shows what it adds and cuts
// against the build it branches from. Same calm look as the Showcase image.

/**
 * @param {object} p
 * @param {string} p.deckName
 * @param {object[]} p.nodes        builds.nodes
 * @param {Map} p.lists             node id → list { main, sideboard, … }
 * @param {Map} [p.records]         node id → { w, l, pct }
 * @param {string} [p.activeId]     the loaded build
 * @param {Map} p.cardById
 * @param {(card) => object} [p.artOf]  the printing to show for a card
 * @param {object[]} [p.identity]   legend card(s), shown in the header
 * @param {object} [p.meta]         { gameLabel, factions: [{ label, color }], statusLabel, mainMax }
 */
export async function exportBuildMapImage({ deckName, nodes, lists, records = new Map(), activeId, cardById, artOf = (c) => c, identity = [], meta = {} }) {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* fallbacks */ }
  }
  const colors = themeColors();
  const { factionColors, c1, c2 } = deckPalette(colors, meta.factions);
  const statusLabel = meta.statusLabel ?? {};
  const statusColor = { idea: colors.muted, testing: colors.warn, ready: colors.ok, retired: colors.faint };

  const P = 48, NW = 312, GX = 36, GY = 76, PAD = 16;
  const THUMB_COLS = 6, TG = 5;
  const TW = Math.floor((NW - PAD * 2 - (THUMB_COLS - 1) * TG) / THUMB_COLS), TH = Math.round(TW * 7 / 5);
  const LINE_H = 30, MAX_LINES = 9, CORE_ROWS = 3;

  const graph = nodes.filter(n => n.kind !== 'note');
  const notes = nodes.filter(n => n.kind === 'note' && (n.notes?.trim() || n.name));
  const byId = new Map(graph.map(n => [n.id, n]));
  const card = (id) => cardById.get(id);
  const shown = (id) => { const c = card(id); return c ? artOf(c) ?? c : null; };
  const sortIds = (ids) => [...ids].sort((a, b) =>
    (card(a)?.attributes?.energy ?? 99) - (card(b)?.attributes?.energy ?? 99) || (card(a)?.name ?? a).localeCompare(card(b)?.name ?? b));

  // ── levels: core 0, then longest path from it ──
  const depth = new Map();
  const depthOf = (n, seen = new Set()) => {
    if (depth.has(n.id)) return depth.get(n.id);
    if (seen.has(n.id)) return 0; // a cycle: break it
    seen.add(n.id);
    const ps = (n.parents ?? []).map(id => byId.get(id)).filter(Boolean);
    const d = ps.length ? 1 + Math.max(...ps.map(p => depthOf(p, seen))) : (n.kind === 'core' ? 0 : 1);
    depth.set(n.id, d);
    return d;
  };
  graph.forEach(n => depthOf(n));
  const levels = [];
  for (const n of graph) (levels[depth.get(n.id)] ??= []).push(n);
  const rows = levels.filter(Boolean).map(l => l.sort((a, b) => (a.x ?? 0) - (b.x ?? 0)));

  // ── what each panel shows ──
  const measure = document.createElement('canvas').getContext('2d');
  const info = new Map();
  for (const n of graph) {
    const L = lists.get(n.id) ?? { main: {}, sideboard: {} };
    const parent = (n.parents ?? []).map(id => byId.get(id)).find(Boolean) ?? null;
    let thumbs = [], changes = [], more;
    if (!parent) {
      const ids = sortIds(Object.keys(L.main ?? {}));
      thumbs = ids.slice(0, THUMB_COLS * CORE_ROWS).map(id => ({ id, qty: L.main[id] }));
      more = Math.max(0, ids.length - thumbs.length);
    } else {
      const d = diffLists(lists.get(parent.id), L);
      for (const [z, sb] of [['main', false], ['sideboard', true]]) {
        for (const [id, q] of d[z]?.adds ?? []) changes.push({ id, q, add: true, sb });
        for (const [id, q] of d[z]?.cuts ?? []) changes.push({ id, q, add: false, sb });
      }
      more = Math.max(0, changes.length - MAX_LINES);
      changes = changes.slice(0, MAX_LINES);
    }
    measure.font = 'italic 500 12px Geist, sans-serif';
    const noteLines = n.notes?.trim() ? wrapLines(measure, n.notes.trim().replace(/\s+/g, ' '), NW - PAD * 2, 2) : [];
    const tags = (n.tags ?? []).slice(0, 4);
    const head = PAD + 20 + 6 + 24 + 20 + (tags.length ? 28 : 0);
    const body = !parent
      ? Math.ceil(Math.max(1, thumbs.length) / THUMB_COLS) * (TH + TG) + (more ? 20 : 0)
      : (changes.length ? changes.length * LINE_H : 24) + (more ? 20 : 0);
    const h = head + 10 + body + (noteLines.length ? 10 + noteLines.length * 17 : 0) + PAD;
    info.set(n.id, { L, parent, thumbs, changes, more, noteLines, tags, h });
  }
  const rowH = rows.map(r => Math.max(...r.map(n => info.get(n.id).h)));
  const rowW = rows.map(r => r.length * NW + (r.length - 1) * GX);

  // ── canvas size ──
  measure.font = '500 13px Geist, sans-serif';
  const noteW = 300;
  const noteInfo = notes.map(n => {
    measure.font = '500 13px Geist, sans-serif';
    const lines = wrapLines(measure, (n.notes ?? '').trim().replace(/\s+/g, ' '), noteW - 28, 6);
    return { n, lines, h: 16 + 20 + 8 + lines.length * 18 + 14 };
  });
  const W = Math.max(1280, Math.max(0, ...rowW) + P * 2);
  const notesPerRow = Math.max(1, Math.floor((W - P * 2 + 20) / (noteW + 20)));
  const noteRows = [];
  noteInfo.forEach((x, i) => (noteRows[Math.floor(i / notesPerRow)] ??= []).push(x));
  const HEAD_H = 230;
  const graphH = rowH.reduce((s, h) => s + h, 0) + Math.max(0, rows.length - 1) * GY;
  const notesH = noteRows.length ? 60 + noteRows.reduce((s, r) => s + Math.max(...r.map(x => x.h)) + 20, 0) : 0;
  const FOOT_H = 64;
  const H = HEAD_H + 40 + graphH + 40 + notesH + FOOT_H + P / 2;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  // ── images (each card once) ──
  const urls = new Map();
  const want = (c) => { const u = c?.media?.image_url; if (u && !urls.has(u)) urls.set(u, null); return u; };
  identity.forEach(c => want(c));
  for (const { thumbs, changes } of info.values()) {
    thumbs.forEach(t => want(shown(t.id)));
    changes.forEach(ch => want(shown(ch.id)));
  }
  await Promise.all([...urls.keys()].map(async u => urls.set(u, await loadImage(u))));
  const imgOf = (c) => (c?.media?.image_url ? urls.get(c.media.image_url) : null);

  // ── header ──
  paintBackdrop(ctx, { W, H, heroH: HEAD_H, heroImg: imgOf(identity[0]), colors, c1, c2, calm: true });
  let hx = P;
  const IW = 120, IH = Math.round(IW * 7 / 5);
  identity.slice(0, 3).forEach((c, i) => {
    ctx.save();
    ctx.translate(P + IW / 2 + i * (IW * 0.55), P + IH / 2 - 6);
    ctx.rotate((i - (Math.min(3, identity.length) - 1) / 2) * 3 * Math.PI / 180);
    drawCardFancy(ctx, imgOf(c), c.name, -IW / 2, -IH / 2, IW, IH, { radius: 8, edge: 'rgba(255,255,255,0.14)', glow: 'rgba(0,0,0,0.6)', glowBlur: 24, sheen: false });
    ctx.restore();
    hx = P + IW + i * (IW * 0.55);
  });
  const tx = identity.length ? hx + 40 : P;
  const builds = graph.filter(n => n.kind === 'build');
  const tot = [...records.values()].reduce((a, r) => ({ w: a.w + r.w, l: a.l + r.l, d: a.d + (r.d ?? 0) }), { w: 0, l: 0, d: 0 });
  const core = graph.find(n => n.kind === 'core');
  const ty = paintTitle(ctx, {
    x: tx, y: P - 4, w: W - P - tx,
    kicker: 'Build tree',
    title: deckName || 'Deck',
    subtitle: identity.map(c => c.name).join('   ·   '),
    factions: meta.factions ?? [], factionColors, colors, c1, c2, shine: false, glow: false,
  });
  const facts = [
    `${builds.length} build${builds.length === 1 ? '' : 's'}`,
    core ? `core ${countMain(lists.get(core.id)?.main, cardById)} cards` : null,
    tot.w + tot.l ? `${recordText(tot)} logged (${Math.round((tot.w / (tot.w + tot.l)) * 100)}%)` : null,
    notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  ctx.font = '600 13px "Geist Mono", monospace';
  ctx.fillStyle = colors.muted;
  ctx.fillText(facts.join('   ·   ').toUpperCase(), tx, Math.min(ty, HEAD_H - 10));
  {
    const hl = ctx.createLinearGradient(P, 0, W - P, 0);
    hl.addColorStop(0, 'rgba(255,255,255,0)');
    hl.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(P, HEAD_H + 16, W - 2 * P, 1);
  }

  // ── positions ──
  const pos = new Map();
  let gy = HEAD_H + 40;
  rows.forEach((r, ri) => {
    const x0 = (W - rowW[ri]) / 2;
    r.forEach((n, i) => pos.set(n.id, { x: x0 + i * (NW + GX), y: gy, h: info.get(n.id).h, rowBottom: gy + rowH[ri] }));
    gy += rowH[ri] + GY;
  });

  // ── links (under the panels) ──
  for (const n of graph) {
    const to = pos.get(n.id);
    for (const pid of n.parents ?? []) {
      const from = pos.get(pid);
      if (!from || !to) continue;
      // Drop straight out of the panel to the bottom of its row, then curve
      // across the gap — so a link never cuts behind a taller neighbour.
      const x1 = from.x + NW / 2, y0 = from.y + from.h, x2 = to.x + NW / 2, y2 = to.y;
      const y1 = Math.min(from.rowBottom, y2);
      const my = (y1 + y2) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x1, y0);
      ctx.lineTo(x1, y1);
      ctx.bezierCurveTo(x1, my, x2, my, x2, y2);
      ctx.strokeStyle = n.status === 'retired' ? 'rgba(255,255,255,0.14)' : withAlpha(c1, 0.55);
      ctx.lineWidth = 2;
      if (n.status === 'retired') ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(x2, y2, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = n.status === 'retired' ? colors.faint : c1;
      ctx.fill();
    }
  }

  // ── panels ──
  for (const n of graph) {
    const p = pos.get(n.id);
    const I = info.get(n.id);
    const isCore = n.kind === 'core';
    const retired = n.status === 'retired';
    ctx.save();
    if (retired) ctx.globalAlpha = 0.6;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, p.x, p.y, NW, p.h, 14);
    ctx.fillStyle = 'rgba(19,19,27,0.95)';
    ctx.fill();
    ctx.restore();
    if (isCore) {
      ctx.save();
      roundRectPath(ctx, p.x, p.y, NW, p.h, 14);
      ctx.clip();
      const wash = ctx.createLinearGradient(0, p.y, 0, p.y + 90);
      wash.addColorStop(0, withAlpha(c1, 0.16));
      wash.addColorStop(1, withAlpha(c1, 0));
      ctx.fillStyle = wash;
      ctx.fillRect(p.x, p.y, NW, 90);
      ctx.restore();
    }
    roundRectPath(ctx, p.x + 0.5, p.y + 0.5, NW - 1, p.h - 1, 14);
    ctx.strokeStyle = isCore ? withAlpha(c1, 0.7) : n.id === activeId ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = isCore ? 1.5 : 1;
    ctx.stroke();

    let y = p.y + PAD;
    const x = p.x + PAD, w = NW - PAD * 2;
    // badges
    let bx = x;
    const badge = (text, color) => { bx += drawPill(ctx, text, bx, y, color, { h: 20, font: '700 10.5px Geist, sans-serif', pad: 8, fill: 0.16 }) + 6; };
    if (isCore) badge('◆ CORE', c1);
    else if (n.status) badge((statusLabel[n.status] ?? n.status).toUpperCase(), statusColor[n.status] ?? colors.muted);
    else badge('BUILD', colors.muted);
    if (n.id === activeId) badge('LOADED', colors.sub);
    const rec = records.get(n.id);
    if (rec) {
      ctx.font = '700 12px "Geist Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = rec.pct >= 50 ? colors.ok : colors.warn;
      ctx.fillText(`${recordText(rec)} · ${rec.pct}%`, x + w, y + 4);
      ctx.textAlign = 'left';
    }
    y += 26;
    // name
    ctx.font = '700 18px Geist, sans-serif';
    ctx.fillStyle = colors.fg;
    ctx.fillText(wrapLines(ctx, n.name || 'Untitled', w, 1)[0] ?? '', x, y);
    y += 24;
    // meta
    const mc = countMain(I.L.main, cardById), sc = countZone(I.L.sideboard);
    ctx.font = '500 12px "Geist Mono", monospace';
    ctx.fillStyle = colors.muted;
    ctx.fillText([`${mc}${isCore || !meta.mainMax ? '' : `/${meta.mainMax}`} main`, sc ? `${sc} side` : null,
      I.parent ? `from ${I.parent.name}` : null].filter(Boolean).join('  ·  ').slice(0, 48), x, y);
    y += 20;
    if (I.tags.length) {
      let tx2 = x;
      for (const tg of I.tags) {
        const hue = tagHue(tg);
        const col = cssColor(`oklch(0.8 0.1 ${hue})`, colors.sub);
        const tw2 = drawPill(ctx, tg, tx2, y + 2, col, { h: 20, font: '600 11px Geist, sans-serif', pad: 8, fill: 0.14 });
        tx2 += tw2 + 5;
        if (tx2 > x + w - 40) break;
      }
      y += 28;
    }
    // divider
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x, y + 2, w, 1);
    y += 10;

    if (!I.parent) {
      I.thumbs.forEach((t, i) => {
        const cx = x + (i % THUMB_COLS) * (TW + TG), cy = y + Math.floor(i / THUMB_COLS) * (TH + TG);
        const c = shown(t.id);
        drawCardFancy(ctx, imgOf(c), c?.name, cx, cy, TW, TH, { radius: 4, edge: 'rgba(255,255,255,0.12)', glow: 'rgba(0,0,0,0.4)', glowBlur: 6, sheen: false });
        if (t.qty > 1) {
          ctx.font = '700 10px "Geist Mono", monospace';
          const lbl = `×${t.qty}`;
          const lw = ctx.measureText(lbl).width + 8;
          roundRectPath(ctx, cx + TW - lw - 2, cy + TH - 16, lw, 14, 7);
          ctx.fillStyle = 'rgba(10,10,16,0.9)';
          ctx.fill();
          ctx.fillStyle = colors.fg;
          ctx.fillText(lbl, cx + TW - lw + 2, cy + TH - 14);
        }
      });
      y += Math.ceil(Math.max(1, I.thumbs.length) / THUMB_COLS) * (TH + TG);
      if (!I.thumbs.length) { ctx.font = '500 12px Geist, sans-serif'; ctx.fillStyle = colors.faint; ctx.fillText('No cards yet', x, y - TH); }
      if (I.more) { ctx.font = '500 12px Geist, sans-serif'; ctx.fillStyle = colors.faint; ctx.fillText(`+${I.more} more`, x, y + 2); y += 20; }
    } else {
      if (!I.changes.length) {
        ctx.font = 'italic 500 12.5px Geist, sans-serif';
        ctx.fillStyle = colors.faint;
        ctx.fillText(`Same list as ${I.parent.name}`, x, y + 4);
        y += 24;
      }
      for (const ch of I.changes) {
        const c = shown(ch.id);
        drawCardFancy(ctx, imgOf(c), '', x, y + 2, 19, 26, { radius: 3, edge: 'rgba(255,255,255,0.12)', glow: 'rgba(0,0,0,0)', glowBlur: 0, sheen: false });
        ctx.font = '800 13px "Geist Mono", monospace';
        ctx.fillStyle = ch.add ? colors.ok : '#e5484d';
        const sign = `${ch.add ? '+' : '−'}${ch.q}`;
        ctx.fillText(sign, x + 28, y + 8);
        ctx.font = `500 13px Geist, sans-serif`;
        ctx.fillStyle = ch.add ? colors.fg : colors.sub;
        const label = `${card(ch.id)?.name ?? ch.id}${ch.sb ? '  (SB)' : ''}`;
        ctx.fillText(wrapLines(ctx, label, w - 62, 1)[0] ?? '', x + 60, y + 8);
        y += LINE_H;
      }
      if (I.more) { ctx.font = '500 12px Geist, sans-serif'; ctx.fillStyle = colors.faint; ctx.fillText(`+${I.more} more change${I.more === 1 ? '' : 's'}`, x, y + 2); y += 20; }
    }
    if (I.noteLines.length) {
      y += 10;
      ctx.font = 'italic 500 12px Geist, sans-serif';
      ctx.fillStyle = colors.muted;
      I.noteLines.forEach((ln, i) => ctx.fillText(ln, x, y + i * 17));
    }
    ctx.restore();
  }

  // ── sticky notes ──
  if (noteRows.length) {
    let ny = HEAD_H + 40 + graphH + 40;
    paintHeading(ctx, { x: P, y: ny, right: W - P, label: 'Notes', count: notes.length, colors, c1, c2, size: 15, calm: true });
    ny += 46;
    for (const r of noteRows) {
      r.forEach(({ n, lines, h }, i) => {
        const nx = P + i * (noteW + 20);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 4;
        roundRectPath(ctx, nx, ny, noteW, h, 10);
        ctx.fillStyle = 'rgba(46,42,26,0.92)';
        ctx.fill();
        ctx.restore();
        roundRectPath(ctx, nx + 0.5, ny + 0.5, noteW - 1, h - 1, 10);
        ctx.strokeStyle = withAlpha(colors.warn, 0.35);
        ctx.stroke();
        ctx.font = '700 14px Geist, sans-serif';
        ctx.fillStyle = colors.fg;
        ctx.fillText(wrapLines(ctx, n.name || 'Note', noteW - 28, 1)[0] ?? '', nx + 14, ny + 14);
        ctx.font = '500 13px Geist, sans-serif';
        ctx.fillStyle = colors.sub;
        lines.forEach((ln, li) => ctx.fillText(ln, nx + 14, ny + 42 + li * 18));
      });
      ny += Math.max(...r.map(x => x.h)) + 20;
    }
  }

  paintFooter(ctx, { W, P, y: H - FOOT_H, name: deckName || 'Deck', gameLabel: meta.gameLabel, colors, c1, c2 });
  paintGrain(ctx, W, H);
  await downloadCanvas(canvas, `${deckName || 'deck'} - builds`, { jpeg: true });
}
