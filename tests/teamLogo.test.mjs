import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLogo, fitLogo, MAX_LOGO } from '../src/utils/teamLogo.js';

test('only small PNG and WebP pictures count as a logo', () => {
  const ok = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(cleanLogo(ok), ok);
  for (const v of ['data:image/svg+xml;base64,PHN2Zz4=', 'https://evil.com/a.png', `${ok}" onerror="x`, `${ok}\n`, `data:image/png;base64,${'A'.repeat(MAX_LOGO)}`, null, { image: ok }]) assert.equal(cleanLogo(v), null);
});

test('a logo is shrunk to fit, keeps its shape, and is never blown up', () => {
  assert.deepEqual(fitLogo(1024, 512, 256), [256, 128]);
  assert.deepEqual(fitLogo(32, 32, 256), [32, 32]);
  assert.deepEqual(fitLogo(5000, 1, 256), [256, 1]);
});
