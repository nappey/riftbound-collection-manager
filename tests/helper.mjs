// Loads app source through Vite, so tests can import the same modules the app
// does (extensionless paths, JSX, JSON) with no extra dependencies.
import { after } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());

export const load = (path) => server.ssrLoadModule(path);

// A minimal card in the app's shape.
export const card = (id, name, { type = 'Unit', supertype = null, energy = 2, domain = ['Fury'], set = 'OGN', tags = [] } = {}) => ({
  id, name, riftbound_id: id, tags,
  classification: { type, supertype, domain, rarity: 'Common' },
  attributes: { energy }, set: { set_id: set, label: set }, media: {}, metadata: {},
});
