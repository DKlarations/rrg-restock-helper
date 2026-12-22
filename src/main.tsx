import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@rrg/ui-motion/styles.css'
import './index.css'
const App = /^\/inventory\/?$/.test(window.location.pathname)
  ? lazy(() => import('./inventory/InventoryApp'))
  : lazy(() => import('./App'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}><App /></Suspense>
  </StrictMode>,
)
