// The worker only exists in production builds. A blocked service worker must
// leave the normal online app usable.
export async function registerOffline(): Promise<boolean> {
  if (!import.meta.env.PROD || !/^\/inventory\/?$/.test(location.pathname) || !('serviceWorker' in navigator))
    return false
  try {
    const registration = await navigator.serviceWorker.register('/inventory-worker.js', {
      scope: '/inventory',
      updateViaCache: 'none',
    })
    const worker = registration.installing ?? registration.waiting ?? registration.active
    if (!worker) return false
    if (worker.state === 'activated') return true
    return await new Promise<boolean>((resolve) => {
      const changed = () => {
        if (worker.state !== 'activated' && worker.state !== 'redundant') return
        worker.removeEventListener('statechange', changed)
        resolve(worker.state === 'activated')
      }
      worker.addEventListener('statechange', changed)
      changed()
    })
  } catch {
    return navigator.serviceWorker?.controller?.scriptURL === location.origin + '/inventory-worker.js'
  }
}
