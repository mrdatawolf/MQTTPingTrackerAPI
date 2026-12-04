import { defineConfig, searchForWorkspaceRoot } from 'vite';
import { fileURLToPath } from 'node:url';
import { VitePWA } from 'vite-plugin-pwa';

// The gateway serves this app and its API from one origin (../PLAN.md §1b).
// In dev, Vite proxies /api to a locally running gateway so the browser
// also sees a single origin and nothing needs CORS. GATEWAY_URL is read by
// Node here; it never reaches the browser bundle.
const gateway = process.env.GATEWAY_URL || 'http://localhost:3003';
const proxy = { '/api': { target: gateway } };

// The version shown in the app is the repo root's (the gateway's), not this
// package's: one number to bump. The Dockerfile copies it in for the build.
import pkg from '../package.json' with { type: 'json' };

export default defineConfig({
  base: '/',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    proxy,
    // The Help dialog bundles ../README.md (src/help.js). Allow just that
    // file outside web/, not the whole repo (.env lives there).
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../README.md', import.meta.url))] },
  },
  preview: { proxy },
  plugins: [
    VitePWA({
      // Our own service worker (src/sw.js): push handlers land there later.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
      },
      manifest: {
        name: 'MQTTPingTracker',
        short_name: 'PingTracker',
        description: 'Live network status and alerts',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        // TODO(web/TODO.md §1): 192/512 PNG + maskable icons.
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
    }),
  ],
});
