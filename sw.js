/* کتاب‌یار — Service Worker آفلاین‌اول (بدون هیچ CDN خارجی) */
const CACHE_NAME = 'ketabyar-v3';
const NAV_NETWORK_TIMEOUT_MS = 2000;
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './apple-touch-icon.png',
  './assets/fonts/Vazirmatn-wght.woff2',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/jszip.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  // درخواست‌های مبدأ خارجی (سرویس هوش مصنوعی، لینک PDF و ...) هرگز کش نمی‌شوند
  if (url.origin !== self.location.origin) return;

  // صفحه‌ها: شبکه با مهلت ۲ ثانیه؛ اگر شبکه کند/قطع بود فوراً نسخهٔ کش‌شده
  if (req.mode === 'navigate') {
    const cachedShell = caches.match('./index.html')
      .then((r) => r || caches.match('./'))
      .catch(() => null);

    // درخواست شبکه از همان لحظه شروع می‌شود؛ اگر موفق باشد (حتی دیرتر از ۲ ثانیه)
    // در پس‌زمینه ./index.html کش را بی‌صدا تازه می‌کند
    const network = fetch(req)
      .then((res) => {
        if (!res || !res.ok) return res;
        const copy = res.clone();
        return caches.open(CACHE_NAME)
          .then((cache) => cache.put('./index.html', copy))
          .catch(() => {})
          .then(() => res);
      })
      .catch(() => null);

    // اگر پاسخ بعد از جواب‌دادن از کش برسد، service worker تا پایان تازه‌سازی کش زنده بماند
    event.waitUntil(network);

    event.respondWith(
      cachedShell.then((cached) => {
        if (!cached) {
          // اولین بازدید همیشگی (هنوز نسخهٔ کش‌شده نداریم): منتظر شبکه می‌مانیم
          return network.then((res) => res || Response.error());
        }
        // نسخهٔ کش داریم: حداکثر ۲ ثانیه منتظر شبکه؛ بعد از آن فوراً کش
        return new Promise((resolve) => {
          let done = false;
          const timer = setTimeout(() => {
            if (done) return;
            done = true;
            resolve(cached);
          }, NAV_NETWORK_TIMEOUT_MS);
          network.then((res) => {
            if (done) return; // دیر رسید؛ کش قبلاً جواب داده و کش در پس‌زمینه تازه می‌شود
            done = true;
            clearTimeout(timer);
            resolve(res && res.ok ? res : cached);
          });
        });
      })
    );
    return;
  }

  // دارایی‌های ثابت همان مبدأ: اول از کش (آفلاین‌اول)، و در پس‌زمینه تازه‌سازی بی‌صدا
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network.then((res) => res || Response.error());
    })
  );
});
