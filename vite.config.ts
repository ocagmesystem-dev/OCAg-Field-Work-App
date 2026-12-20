import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const VIRTUAL_FIREBASE_CONFIG_ID = 'virtual:firebase-config';
const RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID = `\0${VIRTUAL_FIREBASE_CONFIG_ID}`;

function createFirebaseConfigPlugin(mode: string): Plugin {
  return {
    name: 'virtual-firebase-config',
    resolveId(id) {
      if (id === VIRTUAL_FIREBASE_CONFIG_ID) {
        return RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID;
      }
      return undefined;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID) {
        return undefined;
      }
      const env = { ...loadEnv(mode, import.meta.dirname, 'VITE_'), ...process.env };
      const configPath = path.resolve(
        import.meta.dirname,
        'firebase-applet-config.json'
      );
      let fileConfig: Record<string, string | undefined> = {};
      if (fs.existsSync(configPath)) {
        fileConfig = JSON.parse(
          fs.readFileSync(configPath, 'utf8')
        ) as Record<string, string | undefined>;
      }
      const pick = (key: string, envKey: string, fallback = '') => {
        const fromFile =
          typeof fileConfig[key] === 'string' ? fileConfig[key]!.trim() : '';
        if (fromFile) return fromFile;
        const fromEnv =
          typeof env[envKey] === 'string' ? env[envKey]!.trim() : '';
        return fromEnv || fallback;
      };
      const resolved = {
        projectId: pick('projectId', 'VITE_FIREBASE_PROJECT_ID'),
        appId: pick('appId', 'VITE_FIREBASE_APP_ID'),
        apiKey: pick('apiKey', 'VITE_FIREBASE_API_KEY'),
        authDomain: pick('authDomain', 'VITE_FIREBASE_AUTH_DOMAIN'),
        firestoreDatabaseId: pick(
          'firestoreDatabaseId',
          'VITE_FIREBASE_DATABASE_ID',
          '(default)'
        ),
        storageBucket: pick('storageBucket', 'VITE_FIREBASE_STORAGE_BUCKET'),
        messagingSenderId: pick(
          'messagingSenderId',
          'VITE_FIREBASE_MESSAGING_SENDER_ID'
        ),
        measurementId: pick('measurementId', 'VITE_FIREBASE_MEASUREMENT_ID'),
        oAuthClientId: pick('oAuthClientId', 'VITE_FIREBASE_OAUTH_CLIENT_ID'),
        recaptchaSiteKey: pick('recaptchaSiteKey', 'VITE_FIREBASE_RECAPTCHA_SITE_KEY'),
      };
      const missing = [
        ['projectId', 'VITE_FIREBASE_PROJECT_ID'],
        ['appId', 'VITE_FIREBASE_APP_ID'],
        ['apiKey', 'VITE_FIREBASE_API_KEY'],
        ['authDomain', 'VITE_FIREBASE_AUTH_DOMAIN'],
      ]
        .filter(([key]) => !resolved[key as keyof typeof resolved])
        .map(([, envName]) => envName);
      if (missing.length > 0) {
        console.warn(
          `[virtual:firebase-config] Missing required Firebase env vars: ${missing.join(', ')}. Set them in Vercel Environment Variables and redeploy.`
        );
      }
      return `export default ${JSON.stringify(resolved)};`;
    },
  };
}

export default defineConfig(({ mode }) => {
  return {
    define: {
      __APP_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'),
    },
    plugins: [
      createFirebaseConfigPlugin(mode),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [],
        manifest: {
          id: '/',
          name: 'Office of the City Agriculturist Fieldwork APP',
          short_name: 'OCA Fieldwork',
          description:
            'Office of the City Agriculturist field worker registration, GPS-embedded photo reporting, and offline sync across all 70 barangays of Maasin City.',
          theme_color: '#166B1A',
          background_color: '#F8FAFC',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          lang: 'en-PH',
          categories: ['productivity', 'business'],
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
        },
        workbox: {
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,geojson,woff,woff2}'],
          globIgnores: [
            '**/oca_social_preview*',
            'src/assets/**',
            '**/assets/aistudio/**',
            'assets/aistudio/**',
          ],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//],
          runtimeCaching: [
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin && url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                !url.pathname.startsWith('/api/') &&
                (/\.(?:js|mjs|css|ts|tsx|png|jpg|jpeg|ico|svg|webp|geojson|woff2?)$/i.test(
                  url.pathname
                ) ||
                  url.pathname.startsWith('/src/') ||
                  url.pathname.startsWith('/assets/') ||
                  url.pathname.startsWith('/@') ||
                  url.pathname.startsWith('/node_modules/')),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'oca-app-assets',
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 250,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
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
          enabled: false,
        },
      }),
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/react/') || id.includes('/react-dom/')) {
              return 'react-vendor';
            }
            if (id.includes('/firebase/') || id.includes('/@firebase/')) {
              return 'firebase';
            }
            if (
              id.includes('/@vis.gl/react-google-maps/') ||
              id.includes('/leaflet/')
            ) {
              return 'maps';
            }
            if (id.includes('/jspdf/') || id.includes('/qrcode/')) {
              return 'pdf';
            }
            return undefined;
          },
        },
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
