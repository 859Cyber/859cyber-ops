// ChangeControl in the browser: installs the service worker, and runs the
// "Turn on alerts" button on the Notifications page. No other script on the site.

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}

(function () {
  const box = document.getElementById('push');
  if (!box) return;
  const status = document.getElementById('push-status');
  const button = document.getElementById('push-on');
  const say = (t) => { status.textContent = t; };

  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    say(isIOS && !standalone
      ? 'On iPhone, alerts only work from the Home Screen app. In Safari tap Share, then Add to Home Screen, then open ChangeControl from that icon and come back here.'
      : "This browser can't receive alerts.");
    return;
  }

  function keyBytes(s) {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  }

  async function save(sub) {
    const res = await fetch('/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
      credentials: 'same-origin',
    });
    if (res.status === 204) { window.location.href = '/settings?msg=' + encodeURIComponent('Alerts are on for this device.'); return; }
    say(res.status === 409 ? 'You have 5 devices already. Remove one first.' : 'Could not save this device. Try again, or sign in again if it has been a while.');
  }

  async function check() {
    if (Notification.permission === 'denied') {
      say(isIOS ? 'Alerts are blocked. Turn them on in iPhone Settings → Notifications → ChangeControl, then reload.' : 'Alerts are blocked for this site in your browser settings.');
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      say('Alerts are on for this device.');
      button.textContent = 'Re-save this device';
      button.hidden = false;
    } else {
      say('Alerts are off for this device.');
      button.hidden = false;
    }
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { say('Alerts were not allowed. You can change that in Settings → Notifications.'); return; }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(box.dataset.key) });
      await save(sub);
    } catch (e) {
      say('Could not turn alerts on: ' + (e && e.message ? e.message : 'unknown error'));
    } finally {
      button.disabled = false;
    }
  });

  check().catch(() => say('Could not check this device.'));
})();
