// Emits sw.js for the web deck builder: src/web/sw.template.js with the list
// of files this build needs offline. The themes' background pictures are left
// out; the service worker saves those the first time they're shown.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// manifest: the page's install manifest (the deck builder's by default).
export default function offline({ manifest = 'deckbuilder.webmanifest' } = {}) {
  const PUBLIC = ['favicon.png', 'icon-192.png', manifest];
  return {
    name: 'deckbuilder-offline',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter(f => /\.(js|css|png|svg|woff2?)$/.test(f));
      const files = ['./', ...PUBLIC, ...built];
      const template = await readFile(new URL('./src/web/sw.template.js', import.meta.url), 'utf8');
      const html = Object.values(bundle).find(f => f.fileName.endsWith('.html'))?.source ?? '';
      const version = createHash('sha256').update(template).update(files.join('\n')).update(html).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace("'__VERSION__'", JSON.stringify(version)).replace("['__FILES__']", JSON.stringify(files)),
      });
    },
  };
}
