/* Version 285：オフラインでも開けるようにする Service Worker（公開版 github.io などの https で、ページを直接開いたときだけ index.html が登録する。
   Claude のアーティファクトなど iframe の中や、index.html をファイルとして開いたときは登録しない）。
   - 対象はこのサイト（同じ origin）の GET だけ。地震一覧の API・version.json・フォントなど他のサイトへの通信には触れない
     （オフラインのときは index.html のこれまでの代わりの処理（埋め込み・保存した一覧など）がそのまま働く）。
   - 通信を先に試し、取れたらその内容を保存して使う（常に最新）。通信できない・4秒で返らないときだけ保存した内容を使う。
     返らなかった通信は裏で続け、取れたら保存を新しくする。
   - 保存の名前には版（index.html が sw.js?v=版 で登録）を入れ、新しい版が動き始めたら古い保存を消す。
     版を上げると sw.js の URL が変わるので、ブラウザはすぐ新しい Service Worker に入れ替える。 */
'use strict';
const VER = new URL(self.location.href).searchParams.get('v') || '0';
const PRE = 'eqsim-offline-';
const CACHE = PRE + VER;
const CORE = ['./', 'index.html', 'data/map.js', 'data/sound.js', 'data/tsunami-stations.js', 'lib/three.r128.min.js'];
const WAIT_MS = 4000;
const APP = new URL('./', self.location.href).pathname;

self.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(c =>
        /* 1つ取れなくても入れ替えは止めない（取れた分だけ保存。残りは次に開いたときに保存される） */
        Promise.all(CORE.map(u => fetch(new Request(u, { cache: 'no-cache' })).then(r => (r.ok ? c.put(u, r) : 0)).catch(() => 0)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith(PRE) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.headers.has('range')) return;
  const nav = req.mode === 'navigate';
  /* 画像や説明のファイルを直接開いたときは触らない（その中身を index.html として残さないように） */
  if (nav && url.pathname !== APP && url.pathname !== APP + 'index.html') return;
  /* 共有URL（?…）で開いたときも、保存した index.html で開けるように */
  const key = nav ? 'index.html' : url.pathname.endsWith('/sw.js') ? null : req;
  if (!key) return;
  const cP = caches.open(CACHE);
  const net = fetch(req);
  /* 取れた内容は保存する（返事に間に合わなかった通信も、取れたら保存を新しくする） */
  e.waitUntil(
    net
      .then(r => (r && r.ok && r.type === 'basic' ? cP.then(c => c.put(key, r.clone())) : 0))
      .catch(() => {})
  );
  const fromCache = () =>
    cP
      .then(c => c.match(key).then(m => m || (nav ? c.match('./') : null)))
      .catch(() => null);
  e.respondWith(
    new Promise(res => {
      let done = false;
      const fin = r => {
        if (!done && r) {
          done = true;
          res(r);
        }
      };
      const tm = setTimeout(() => fromCache().then(fin), WAIT_MS);
      net.then(
        r => {
          clearTimeout(tm);
          if (r.ok) return fin(r);
          /* 404 など：保存があればそれ、なければそのまま返す */
          return fromCache().then(m => fin(m || r));
        },
        () => {
          clearTimeout(tm);
          fromCache().then(m => fin(m || Response.error()));
        }
      );
    })
  );
});
