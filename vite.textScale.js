// Makes the "Text size" setting work: every pixel font size in the app's CSS
// is multiplied by --ts (1 unless the setting is changed), so text grows
// without stretching the layout around it.
const scale = (v) => v.replace(/(^|[\s:])(\d*\.?\d+)px/, '$1calc($2px * var(--ts, 1))');

export function scaleText(css) {
  return css
    .replace(/(font-size:\s*)(\d*\.?\d+)px/g, '$1calc($2px * var(--ts, 1))')
    .replace(/([{;\s])font:\s*([^;}]*?\d*\.?\d+px[^;}]*)/g, (_, before, value) => `${before}font:${scale(` ${value}`)}`);
}

export default function textScale() {
  return {
    name: 'text-scale',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.endsWith('.css') || file.includes('node_modules')) return null;
      return { code: scaleText(code), map: null };
    },
  };
}
