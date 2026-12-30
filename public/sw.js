// ChangeControl service worker.
// It caches nothing: every page is fetched live, so no change details are ever
// stored on the phone. It exists so the app can be installed and, in a later
// version, receive push notifications.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
