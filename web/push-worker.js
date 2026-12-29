// Retire existing installations when the browser checks for a worker update.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
// Unsubscribe any remaining push registration and remove this retired worker even if cleanup fails.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const subscription = await self.registration.pushManager.getSubscription();
      await subscription?.unsubscribe();
    } finally {
      await self.registration.unregister();
    }
  })());
});
