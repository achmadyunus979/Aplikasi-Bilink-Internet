import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const pwaManifest = {
  id: '/',
  name: 'Aplikasi Bilink.net Pro',
  short_name: 'Bilink Pro',
  description:
    'Aplikasi manajemen pelanggan, pembayaran tagihan, penagihan WhatsApp, struk thermal, dan invoice online ISP.',
  theme_color: '#059669',
  background_color: '#0b1120',
  display: 'standalone' as const,
  orientation: 'any' as const,
  start_url: '/',
  scope: '/',
  lang: 'id',
  icons: [
    {
      src: '/pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};

export default defineConfig(() => {
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
        manifest: pwaManifest,
        workbox: {
          importScripts: ['/sw-notifications.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: !hmrDisabled,
          type: 'module',
        },
      }),
      ...(hmrDisabled
        ? [
            {
              name: 'pwa-dev-manifest-and-sw-cleanup',
              apply: 'serve' as const,
              configureServer(server: {
                middlewares: {
                  use: (
                    fn: (
                      req: { url?: string },
                      res: {
                        statusCode: number;
                        setHeader: (k: string, v: string) => void;
                        end: (body: string) => void;
                      },
                      next: () => void
                    ) => void
                  ) => void;
                };
              }) {
                server.middlewares.use((req, res, next) => {
                  const reqPath = (req.url || '').split('?')[0];
                  if (reqPath === '/manifest.webmanifest') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'application/manifest+json');
                    res.end(JSON.stringify(pwaManifest, null, 2));
                    return;
                  }
                  if (reqPath === '/dev-sw.js') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'application/javascript');
                    res.setHeader('Cache-Control', 'no-store');
                    res.end(
                      "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',async()=>{try{const keys=await caches.keys();await Promise.all(keys.map((k)=>caches.delete(k)));}catch{}try{await self.registration.unregister();}catch{}const clients=await self.clients.matchAll({type:'window'});for(const c of clients){c.navigate(c.url);}});"
                    );
                    return;
                  }
                  next();
                });
              },
              transformIndexHtml(html: string) {
                return html.includes('rel="manifest"')
                  ? html
                  : html.replace('</head>', '  <link rel="manifest" href="/manifest.webmanifest" />\n  </head>');
              },
            },
          ]
        : []),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
