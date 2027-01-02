// Показывает уведомления, когда сайт закрыт. Страницы и музыку не кэширует.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
    let data = {};
    try { data = e.data.json(); } catch (err) {}
    e.waitUntil(self.registration.showNotification(data.title || 'Fartify', {
        body: data.body || '', icon: '/favicon.ico', tag: data.tag, data: { path: data.path || '/' },
    }));
});

self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    const url = new URL(e.notification.data.path, self.location.origin);
    if (url.origin !== self.location.origin) return;
    e.waitUntil(self.clients.openWindow(url.href));
});
