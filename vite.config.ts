import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  worker: {
    format: 'es',
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/favicon.ico', 'icons/apple-touch-icon.png', 'acph-template.pdf'],
      manifest: {
        id: '/',
        name: 'ACPH Healing Data Management System',
        short_name: 'ACPH Healing',
        description: 'Digital management system for ACPH healing records, scanning results, patient feedback and document generation.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0f172a',
        icons: [
          { src: '/icons/acph-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/acph-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/acph-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,jpg,jpeg,webp,avif,woff,woff2,ttf,webmanifest,pdf}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'acph-navigation-v1',
              networkTimeoutSeconds: 4,
              plugins: [{ handlerDidError: async () => (await caches.match('/index.html', { ignoreSearch: true })) ?? Response.error() }],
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
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': 'http://127.0.0.1:4174',
    },
  },
});

