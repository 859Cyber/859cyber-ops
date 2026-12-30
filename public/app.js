// Registers the service worker so ChangeControl can be installed to a home screen.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}
