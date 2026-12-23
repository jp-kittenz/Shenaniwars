// The game as it is, with two things added from outside: test arenas laid over the middle of the map (arena-map.js, only
// with ?arena=...) and the recorder (page.js). Nothing under src/ is changed.
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../..');
export default defineConfig({
  root, base: './', logLevel: 'error',
  build: { target: 'es2022', minify: false, chunkSizeWarningLimit: 9000 },
  plugins: [{
    name: 'tactic-audit', enforce: 'pre',
    resolveId(id, from) {
      if (/map-generator\.js$/.test(id) && from && /src[\\/]systems[\\/]game\.js$/.test(from)) return resolve(here, 'arena-map.js');
      return null;
    },
    // (before the page's scripts are gathered, or it would be left out of the bundle)
    transformIndexHtml: { order: 'pre', handler: (html) => html.replace('</body>', '<script type="module" src="/tools/tactic-audit/page.js"></script></body>') },
  }],
});
