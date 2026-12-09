import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fetchPriceUrl, isPriceUrl } from './src/lib/hosts.ts';

const host = process.env.TAURI_DEV_HOST;

/**
 * Dev-only proxy so the app can also run in a normal browser tab (`npm run dev`)
 * without CORS errors. Inside the Tauri app, requests go through the Rust HTTP plugin instead.
 * Only the price hosts in src/lib/hosts.ts are allowed, after a redirect too, as in the app.
 */
function devPriceProxy(): Plugin {
  return {
    name: 'dev-price-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__proxy', async (req, res) => {
        try {
          const target = new URL(new URL(req.url ?? '', 'http://local').searchParams.get('url') ?? '');
          if (!isPriceUrl(target)) {
            res.statusCode = 403;
            res.end('host not allowed');
            return;
          }
          // A redirect off the price hosts throws, and the browser gets a 502 like any failed source.
          const upstream = await fetchPriceUrl(target, String(req.headers.accept ?? '*/*'));
          res.statusCode = upstream.status;
          res.setHeader('content-type', upstream.headers.get('content-type') ?? 'text/plain');
          res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (e) {
          res.statusCode = 502;
          res.end(String(e));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devPriceProxy()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    // Tauri uses WebView2 (Chromium) on Windows and WebKit on macOS.
    target: ['es2021', 'chrome105', 'safari15'],
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // A desktop app loads from disk, so one bigger chunk is fine.
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
