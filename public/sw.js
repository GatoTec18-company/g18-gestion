// Service worker de G18 Gestión: muestra los avisos (notificaciones) que manda el servidor
// y abre la pantalla correspondiente al tocarlos.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { cuerpo: e.data ? e.data.text() : '' }; }
  const tareas = [self.registration.showNotification(d.titulo || 'G18 Gestión', {
    body: d.cuerpo || '',
    icon: '/iconos/192',
    badge: '/iconos/192',
    tag: d.tag,
    data: { url: d.url || '/alertas' },
  })];
  // número rojo en el ícono de la app con las alertas pendientes
  if (typeof d.total === 'number' && self.navigator.setAppBadge) tareas.push(self.navigator.setAppBadge(d.total).catch(() => {}));
  e.waitUntil(Promise.all(tareas));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ventanas => {
    for (const v of ventanas) {
      if ('focus' in v) return v.focus().then(w => (w && 'navigate' in w ? w.navigate(url) : null)).catch(() => self.clients.openWindow(url));
    }
    return self.clients.openWindow(url);
  }));
});
