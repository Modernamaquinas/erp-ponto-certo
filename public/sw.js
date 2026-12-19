// Service worker do ERP: só para os avisos (Web Push). Não guarda cache nem intercepta requisições,
// para não atrapalhar a troca de versão do ERP (src/lib/versaoNova.js).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));

self.addEventListener('push', (ev) => {
  let m = {};
  try { m = ev.data ? ev.data.json() : {}; } catch { m = { corpo: ev.data ? ev.data.text() : '' }; }
  ev.waitUntil(self.registration.showNotification(m.titulo || 'ERP Ponto Certo', {
    body: m.corpo || '',
    icon: '/icone-192.png',
    badge: '/icone-192.png',
    tag: m.tag || undefined,
    renotify: Boolean(m.tag),
    requireInteraction: true,
    vibrate: [200, 100, 200],
    data: { url: m.url || '/#/' },
  }));
});

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  const destino = new URL(ev.notification.data?.url || '/#/', self.location.origin).href;
  ev.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const aba = abertas.find((c) => new URL(c.url).origin === self.location.origin);
    if (aba) {
      await aba.focus();
      return aba.navigate(destino).catch(() => aba.postMessage({ tipo: 'abrir', url: destino }));
    }
    return self.clients.openWindow(destino);
  })());
});
