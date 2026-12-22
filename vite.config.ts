import { defineConfig, loadEnv, type PreviewServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import { inventoryOffline } from './inventoryOffline.ts'
import { checklistHandler } from './server/checklist-api.mjs'
import { openLocalDesk } from './server/local-checklist-store.mjs'
import { inventoryHandler } from './server/inventory-api.mjs'
import { openLocalInventory } from './server/inventory-local.mjs'

function attachInventory(server: ViteDevServer | PreviewServer) {
  const env = loadEnv(server.config.mode, server.config.envDir, 'RESTOCKULATOR_')
  let opening: ReturnType<typeof openLocalInventory> | undefined
  const handler = inventoryHandler(() => {
    opening ??= openLocalInventory(env.RESTOCKULATOR_DATA_DIR).catch((error: unknown) => { opening = undefined; throw error })
    return opening
  }, env)
  server.middlewares.use('/api/inventory', handler)
  server.httpServer?.once('close', () => { void opening?.then(store => store.close(), () => {}) })
}

function attachChecklists(server: ViteDevServer | PreviewServer) {
  let opening: ReturnType<typeof openLocalDesk> | undefined
  const handler = checklistHandler(() => {
    opening ??= openLocalDesk().catch((error: unknown) => { opening = undefined; throw error })
    return opening
  })
  server.middlewares.use('/api/checklists', handler)
  server.httpServer?.once('close', () => { void opening?.then(store => store.close(), () => {}) })
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    inventoryOffline(),
    { name: 'local-checklist-desk', configureServer: attachChecklists, configurePreviewServer: attachChecklists },
    { name: 'local-inventory', configureServer: attachInventory, configurePreviewServer: attachInventory },
  ],
})
