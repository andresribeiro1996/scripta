import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { escapeRegExp, libraryCacheKey, libraryCachePattern, libraryFreshPattern } from './swLibraryPattern.ts'
import { CERT_PATH, KEY_PATH, mobileCertsExist } from '../scripts/mobileCertPaths.mjs'

const SHARED_DIST = fileURLToPath(new URL('../packages/shared/dist/', import.meta.url))

function reloadOnSharedBuild(): Plugin {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    name: 'reload-on-shared-build',
    apply: 'serve',
    hotUpdate({ file }) {
      if (this.environment.name !== 'client' || !file.startsWith(SHARED_DIST)) return
      clearTimeout(timer)
      timer = setTimeout(() => this.environment.hot.send({ type: 'full-reload' }), 300)
      return []
    }
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiBase = env.VITE_API_URL ?? 'http://localhost:3000'
  const escapedApiBase = escapeRegExp(apiBase)
  const escapedImagesBase = escapeRegExp(env.VITE_IMAGES_URL ?? 'https://images.atmyshelf.com')
  // Once `node scripts/gen-mobile-certs.mjs` (repo root) has been run,
  // serve https here too — the backend does the same (see
  // backend/src/config/devCerts.ts) reading the exact same pair. Needed
  // for testing "Add to Home Screen"/offline on a phone: a service
  // worker only runs in a secure context, and a plain LAN address over
  // http isn't one. No cert generated, and this is unset, so both `vite`
  // and `vite preview` behave exactly as before. `preview.https`
  // inherits `server.https` when not set separately, so setting it once
  // here covers `npm run dev:mobile` AND `npm run preview:mobile` both.
  const https = mobileCertsExist() ? { key: readFileSync(KEY_PATH), cert: readFileSync(CERT_PATH) } : undefined
  // VITE_PORT is this worktree's slot-derived Vite port (scripts/devSlotEnv.mjs,
  // written to frontend/.env.local) — absent it, Vite always binds the
  // default 5173 no matter what slot backend/.env's FRONTEND_URL names,
  // and the browser gets CORS-rejected by its own backend. strictPort
  // means a worktree whose assigned port is taken refuses to start
  // rather than sliding to the next free one.
  const port = env.VITE_PORT ? Number(env.VITE_PORT) : undefined
  return {
    define: { __WEB_COMMIT__: JSON.stringify(process.env.CF_PAGES_COMMIT_SHA ?? '') },
    server: { https, strictPort: true, port },
    plugins: [
      react(),
      tailwindcss(),
      reloadOnSharedBuild(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: 'Atmyshelf',
          short_name: 'Atmyshelf',
          description: 'Your book library, wherever you left off.',
          theme_color: '#97532d',
          background_color: '#f2f0ec',
          display: 'standalone',
          start_url: '/',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
          ]
        },
        workbox: {
          runtimeCaching: [
            {
              urlPattern: libraryCachePattern(apiBase),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'api-library',
                expiration: { maxEntries: 1 }
              }
            },
            {
              urlPattern: libraryFreshPattern(apiBase),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'api-library',
                expiration: { maxEntries: 1 },
                plugins: [{ cacheKeyWillBeUsed: async ({ request }) => libraryCacheKey(request.url) }]
              }
            },
            {
              urlPattern: new RegExp(`^(${escapedApiBase}/(covers|gallery)/|${escapedImagesBase}/)`),
              handler: 'CacheFirst',
              options: {
                cacheName: 'media-covers',
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 60 }
              }
            }
          ]
        }
      })
    ]
  }
})
