// Home Ground Facility app — keeps the app working with no signal, and shows push notifications.
// Bump VERSION whenever any app file changes so phones pick up the new copy.
const VERSION = 'hg-facility-v217';
const ICON = 'icon-192.png';
const SHELL = ['./', 'index.html', 'app.js', 'core.js', 'push.js', 'config.js', 'manifest.webmanifest',
  'logo.png', 'icon-192.png', 'apple-touch-icon.png', 'qr.js',
  // v161: the band reader, saved with the rest so a scan in the cooler with no signal still reads.
  'scandecode.js', 'zxing/zxing-reader.js', 'zxing/zxing_reader.wasm'];
// v150: icon-512.png is not in the set. Only the manifest names it, the browser fetches it when the
// app is installed, and every release was making every phone download its 95 KB again.

/* A new version is saved as a complete set or not at all: addAll() fails if any one file fails or
   comes back as an error page, and the version already on the phone carries on. Each file is
   fetched with the browser's own HTTP cache bypassed. Without that, GitHub Pages' caching headers
   can hand back yesterday's app.js for several minutes after an update (6 November), and from
   v120 that stale file would be saved under the new version's name and served from then on. */
const fresh = u => new Request(u, { cache: 'reload' });
/* v208: the celebration animations, in a cache of their own that a new version does not clear: the
   four WebMs (about 500 KB) are saved once, at the first install that lacks them; a GIF (about 3 MB,
   for a phone that cannot play WebM) the first time it is used. A file that fails is fetched when
   it is played. Change MEDIA when an animation changes. */
const MEDIA = 'hg-facmedia-1';
const MEDIA_FILES = ['cel-skinned.webm', 'cel-processed.webm', 'cel-packaged.webm', 'cel-closeout.webm', 'cel-clockin.webm'];   // v209: and the clock-in
/* v210: and the five as MP4 (H.264), for the phones that cannot play VP9 (iPhones and iPads), saved at
   install with the WebMs (about 690 KB), so nothing is fetched when one plays. */
const MEDIA_MP4 = MEDIA_FILES.map(f => f.replace(/\.webm$/, '.mp4'));
const CEL = /\/cel-[a-z-]+\.(?:webm|mp4|gif)$/i;   // v210: mp4
self.addEventListener('install', e => {
  e.waitUntil(Promise.all([caches.open(VERSION).then(c => c.addAll(SHELL.map(fresh))),
    caches.open(MEDIA).then(c => Promise.all(MEDIA_FILES.concat(MEDIA_MP4).map(u => c.match(u).then(hit => hit || c.add(fresh(u))).catch(() => {}))))])
    .then(() => self.skipWaiting()));
});

// Only clear this app's old copies: the hunter and landowner apps share this web address.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => (k.startsWith('hg-facility-') && k !== VERSION) || (k.startsWith('hg-facmedia-') && k !== MEDIA)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* App files: the saved copy first, the network only for a file that is not saved (v120, picked
   by Joe on 18 November). Calls to the Home Ground backend are never cached.

   This used to try the network first for every file and fall back to the saved copy only when
   the network FAILED. A weak signal does not fail, it stalls: the app sat blank while a 430 KB
   app.js crawled in, with a good copy on the phone the whole time. Now the app opens from the
   phone at once, signal or not.

   Updates arrive the way they already did: the browser checks sw.js when the app opens, a new
   version installs as a complete set (above), takes over, and the app shows "A newer version of
   the app is ready". Until someone taps Reload now, or opens the app again, the phone runs the
   version it has. That set is never a mix of old and new files.

   Two things the old code got wrong along the way:
   - It saved WHATEVER the network answered. A 404 or 503 page from GitHub was saved as app.js,
     and served as app.js the next time the phone had no signal. Only a good answer is saved now.
   - A file with no saved copy was answered with index.html. For a script that is a page of HTML
     run as code. Only the opening of the app itself falls back to index.html now. */
const CODE = /\.(js|html)$|\/$/i;
const good = res => !!res && res.ok && res.type === 'basic';
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  // v208: a celebration animation, from its own cache (saved on first use).
  if (CEL.test(url.pathname)) {
    e.respondWith(caches.open(MEDIA).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => hit ||
      fetch(e.request).then(res => { if (good(res) && res.status === 200 && !e.request.headers.get('range')) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  // Opening the app, with or without something after a "?", is always index.html.
  const nav = e.request.mode === 'navigate';
  e.respondWith(caches.open(VERSION).then(c =>
    (nav ? c.match('index.html') : c.match(e.request)).then(hit => hit ||
      fetch(CODE.test(url.pathname) ? new Request(e.request, { cache: 'reload' }) : e.request).then(res => {
        if (good(res)) c.put(nav ? 'index.html' : e.request, res.clone());
        return res;
      }))));
});

/* v199 (backend 174, Joe 12/14/2026): the pushes that matter, by tag. The backlog pushes are gone,
   and these are made to stand out: "IMPORTANT: " on the title, kept on screen, a long buzz. */
const IMPORTANT = /^(drop-|hunter-(?:msg|wait|take)-|deer-msg-|drop-msg-|stop-|stopok-|clockdue-|payq-|hold-|boardphoto-|picover-|bohchk-|cold-|ts-over-|temp-|lone-late-|late-|lugsfull-)/;   // v214: lugsfull-, no lug free
/* v213 (backend 187): what is left of the managers' pushes is what needs somebody now, so each is
   marked: a space over its limit, a temperature in the Daily log over its limit, somebody alone past
   their finish time, NOT SAVED, and a safety or injury report (known by its title). */
const IMPORTANT_TITLE = /^Safety or injury reported/;   // v211: the MHU-2 board photo; v212: the person-in-charge override, scheduled checks, a cold chain reading over its limit
self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (err) { /* not JSON */ }
  const d = p.data || {}, n = p.notification || {}, imp = IMPORTANT.test(d.tag || '') || IMPORTANT_TITLE.test(d.title || '');
  /* v143: an open app is told a notification has just arrived, so the message counts at the top of
     its screen are fetched now and not at the next minute. Nothing of the message is passed but
     its tag, which says what kind it is (v144), so a print station knows a band is waiting. */
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(list => { list.forEach(w => { try { w.postMessage({ hgPush: 1, tag: d.tag || '', imp: imp }); } catch (err) { /* a closing window */ } }); })
    .catch(() => {}));
  /* v184 (backend 161): the clock-out reminder carries two buttons and a token good for that one
     shift, so Clock out and I'm still here work without opening the app. iPhones show no buttons:
     tapping the notification opens the app, which asks. */
  const due = d.act === 'clockdue' && d.tok;
  const title = d.title || n.title || 'Home Ground Facility';
  e.waitUntil(self.registration.showNotification((imp ? 'IMPORTANT: ' : '') + title, Object.assign({
    body: d.body || n.body || '', icon: ICON, badge: ICON, tag: d.tag || undefined, renotify: !!d.tag,
    requireInteraction: /^(URGENT|Help needed|Cooler full)/.test(d.title || '') || !!due || imp, data: { url: d.url || self.registration.scope, tok: due ? d.tok : '' } },
    imp ? { vibrate: [500, 200, 500, 200, 800], silent: false } : {},
    due ? { actions: [{ action: 'out', title: 'Clock out' }, { action: 'here', title: 'I’m still here (+1 hour)' }] } : {})));
});
// v184: the backend's address, read from config.js (the one place it is written), and the reminder's answer.
const backendUrl = () => fetch('config.js', { cache: 'no-store' }).then(r => r.text()).then(t => {
  const m = /BACKEND_URL\s*:\s*['"]([^'"]+)['"]/.exec(t); if (!m) throw new Error('no backend address'); return m[1]; });
function pushClock(tok, act) {
  const say = (title, body) => self.registration.showNotification(title, { body: body, icon: ICON, badge: ICON, tag: 'clockdone' });
  return backendUrl()
    .then(u => fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'pushclock', tok: tok, act: act }), redirect: 'follow' }))
    .then(r => r.json())
    .then(o => o.ok ? say(o.done === 'here' ? 'Still working' : 'Clocked out', o.say || 'Done.') : say('Not done', o.error || 'Open the app to clock out.'))
    .catch(() => say('Not done', 'Could not reach the server. Open the app to clock out.'));
}
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const tok = e.notification.data && e.notification.data.tok;
  if (tok && (e.action === 'out' || e.action === 'here')) { e.waitUntil(pushClock(tok, e.action)); return; }   // v184
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  /* v155: the app is told which notification was tapped, by its tag alone, and opens what it is
     about. Opened cold, the tag rides in the address; a hunter's number is taken off it first. */
  const tag = e.notification.tag || '';
  const safe = tag.replace(/^(hunter-(?:msg|wait|take)|confq)-.*$/, '$1');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(w => w.url.indexOf(self.registration.scope) === 0);
    if (open) { try { open.postMessage({ hgTap: 1, tag: tag }); } catch (err) { /* a closing window */ } return open.focus(); }
    return self.clients.openWindow(safe && url.indexOf('#') < 0 ? url + '#n=' + encodeURIComponent(safe) : url);
  }));
});
