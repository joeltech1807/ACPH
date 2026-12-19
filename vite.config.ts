import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const transformersVersion = JSON.parse(readFileSync(new URL('./node_modules/@huggingface/transformers/package.json', import.meta.url), 'utf8')).version as string;
const onnxRuntimeVersion = JSON.parse(readFileSync(new URL('./node_modules/onnxruntime-web/package.json', import.meta.url), 'utf8')).version as string;
const sourceRevision = process.env.VERCEL_GIT_COMMIT_SHA || execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
const buildId = `${JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version}-${sourceRevision}-${new Date().toISOString()}`;

export default defineConfig({
  define: {
    __ACPH_BUILD_ID__: JSON.stringify(buildId),
    __ACPH_SOURCE_REVISION__: JSON.stringify(sourceRevision),
    __TRANSFORMERS_VERSION__: JSON.stringify(transformersVersion),
    __ONNX_RUNTIME_VERSION__: JSON.stringify(onnxRuntimeVersion),
  },
  worker: {
    format: 'es',
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['acph-logo.png', 'icons/favicon.ico', 'icons/favicon-48.png', 'icons/apple-touch-icon.png', 'acph-template.pdf'],
      manifest: {
        id: '/',
        name: 'ACPH Healing Data Management System',
        short_name: 'ACPH Healing',
        description: 'Digital management system for ACPH healing records, scanning results, patient feedback and document generation.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#fcfbf8',
        theme_color: '#14120e',
        icons: [
          { src: '/icons/acph-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/acph-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/acph-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,jpg,jpeg,webp,avif,woff,woff2,ttf,webmanifest,pdf}'],
        globIgnores: ['**/moonshine/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'acph-navigation-v3',
              plugins: [{ handlerDidError: async () => (await (await caches.open('acph-navigation-v3')).match('/index.html', { ignoreSearch: true })) ?? Response.error() }],
              expiration: { maxEntries: 10, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            method: 'POST',
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/(wa\.me|web\.whatsapp\.com)\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/huggingface\.co\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/download\.moonshine\.ai\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/moonshine\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'acph-moonshine-wasm-v1',
              expiration: { maxEntries: 4, maxAgeSeconds: 90 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /\/assets\/harper_wasm.*\.wasm$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'acph-harper-wasm-v1',
              expiration: { maxEntries: 2, maxAgeSeconds: 90 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    strictPort: false,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    proxy: {
      '/api': 'http://127.0.0.1:4174',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  },
});

