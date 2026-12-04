import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

/** Emits the service worker (stamped with a build id) and the list of files it pre-caches for offline use. */
function offlineShell(): Plugin {
  return {
    name: 'alsaide-offline-shell',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter((f) => !f.endsWith('.html') && !f.endsWith('.map')).map((f) => `/${f}`);
      this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify(assets) });
      const sw = readFileSync(fileURLToPath(new URL('./sw/sw.js', import.meta.url)), 'utf8').replace('__BUILD_ID__', Date.now().toString(36));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    },
  };
}

export default defineConfig(({ mode }) => ({
  // The Android build targets older WebViews too (Android 6+); the website keeps a modern target.
  plugins: mode === 'android' ? [react()] : [react(), offlineShell()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { sourcemap: false, target: mode === 'android' ? ['es2019', 'chrome64'] : 'es2022', cssTarget: mode === 'android' ? 'chrome64' : undefined },
}));
