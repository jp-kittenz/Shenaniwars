import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';

/** The commit the page is built from ('+': files were changed since), for the debug readout. '' where git does not say. */
function git(...args) { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } }
const commit = git('rev-parse', '--short=7', 'HEAD'), changed = commit && git('status', '--porcelain', '--untracked-files=no', '--', '.', ':!docs') ? '+' : '';

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify({ commit: commit ? commit + changed : '?', branch: git('branch', '--show-current') || '?' }) },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('rapier')) return 'rapier';
          if (id.includes('node_modules/three')) return 'three';
        },
      },
    },
  },
});
