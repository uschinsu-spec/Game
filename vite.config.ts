import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Supports GitHub Pages project subpath via GITHUB_REPOSITORY or VITE_BASE_PATH
const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1];
const base = process.env.VITE_BASE_PATH ?? (repoName ? `/${repoName}/` : './');

/**
 * Automatically injects every built JS, CSS, HTML, and SVG file inside dist/
 * into dist/sw.js so offline mode works reliably after the very first visit.
 */
function precacheSwPlugin(): Plugin {
  return {
    name: 'tien-dao-precache-sw',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve('dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assets: string[] = ['./'];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = './' + path.relative(distDir, full).replace(/\\/g, '/');
            if (rel === './sw.js' || rel.endsWith('.map')) continue;
            // Only precache the core app shell (HTML, manifest, app icon, JS/CSS bundles).
            // GLB models and item SVG icons are cached at runtime by sw.js when fetched.
            const isAppShell =
              rel === './index.html' ||
              rel === './manifest.webmanifest' ||
              rel === './icons/icon.svg' ||
              rel.endsWith('.js') ||
              rel.endsWith('.css');
            if (!isAppShell) continue;
            assets.push(rel);
          }
        }
      };
      walk(distDir);

      const versionHash = String(Date.now()).slice(-7);
      let swContent = fs.readFileSync(swPath, 'utf-8');
      swContent = swContent.replace('__CACHE_VERSION__', `tien-dao-3d-v${versionHash}`);
      swContent = swContent.replace('__PRECACHE_ASSETS__', JSON.stringify(assets));
      fs.writeFileSync(swPath, swContent, 'utf-8');
      console.log(`[SW] Injected ${assets.length} precached assets into dist/sw.js`);
    },
  };
}

export default defineConfig({
  base,
  plugins: [precacheSwPlugin()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
