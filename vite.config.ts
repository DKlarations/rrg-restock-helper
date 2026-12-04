import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import { checklistHandler } from './server/checklist-api.mjs'
import { openLocalDesk } from './server/local-checklist-store.mjs'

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
  plugins: [react(), {name:'local-checklist-desk', configureServer:attachChecklists, configurePreviewServer:attachChecklists}],
})
