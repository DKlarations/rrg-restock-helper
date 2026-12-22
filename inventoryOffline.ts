import { createHash } from 'node:crypto'
import { normalizePath, type Plugin } from 'vite'

// Only static files enter Cache Storage. Product data and pending counts belong
// to the signed-in inventory client's IndexedDB stores.
const worker = `
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version)
    await cache.addAll(assets.map(path => new Request(path, { cache: 'reload' })))
    await cache.put('/inventory', new Response(shell, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    }))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    if (url.pathname !== '/inventory' && url.pathname !== '/inventory/') return
    // A server response, including an access denial, always wins over the fallback.
    event.respondWith(fetch(request).catch(async error => {
      const fallback = await caches.match('/inventory', { cacheName: version })
      if (!fallback) throw error
      return fallback
    }))
  } else if (assets.includes(url.pathname) && !url.search) {
    // A module preload may send a different Origin than the precache request.
    // These are the exact same-origin public build files, never API responses.
    event.respondWith(caches.match(request, { cacheName: version, ignoreVary: true }).then(hit => hit || fetch(request)))
  }
})
`

export function inventoryOffline(): Plugin {
  return {
    name: 'inventory-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const html = bundle['index.html']
        if (html?.type !== 'asset') this.error('Missing inventory entry page.')
        const shell = typeof html.source === 'string' ? html.source : Buffer.from(html.source).toString()
        const files = new Set(['favicon.png', 'app-icon.png', 'luckiest-guy.ttf'])
        // Follow the entry's static dependencies and the inventory route's own
        // lazy chunks. Other routes, workers and source maps are outside this set.
        function include(file: string, lazy: boolean) {
          if (files.has(file)) return
          const chunk = bundle[file]
          if (chunk?.type !== 'chunk') return
          files.add(file)
          chunk.viteMetadata?.importedCss.forEach((name) => files.add(name))
          chunk.viteMetadata?.importedAssets.forEach((name) => files.add(name))
          for (const dep of chunk.imports) include(dep, lazy)
          if (lazy) for (const dep of chunk.dynamicImports) include(dep, true)
        }
        const chunks = Object.values(bundle).filter((chunk) => chunk.type === 'chunk')
        const inventory = chunks.find((chunk) =>
          normalizePath(chunk.facadeModuleId ?? '').endsWith('/inventory/InventoryApp.tsx'),
        )
        if (!inventory) this.error('Missing inventory route bundle.')
        for (const chunk of chunks) if (chunk.isEntry) include(chunk.fileName, false)
        include(inventory.fileName, true)
        const assets = [...files].sort().map((path) => '/' + path)
        const setup = 'const assets = ' + JSON.stringify(assets) + '\nconst shell = ' + JSON.stringify(shell) + '\n'
        const hash = createHash('sha256').update(setup).update(worker).digest('hex').slice(0, 20)
        const version = "const prefix = 'rrg-inventory-shell-'\nconst version = prefix + '" + hash + "'\n"
        this.emitFile({ type: 'asset', fileName: 'inventory-worker.js', source: version + setup + worker })
      },
    },
  }
}
