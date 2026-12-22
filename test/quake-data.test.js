'use strict';
/* tools/quake-data.mjs（直近の地震のデータをまとめる処理）のテスト。通信はせず、作り物の返事で確かめる */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const mod = import(pathToFileURL(path.join(__dirname, '..', 'tools', 'quake-data.mjs')).href);

const NOW = Date.UTC(2026, 11, 22, 3, 0);
const jst = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace(/-/g, '/').replace('T', ' ');
const T = h => jst(NOW - h * 3600e3);
const rep = (t, o = {}) => ({
  code: 551,
  earthquake: { time: t + ':00', maxScale: o.mx || 30, hypocenter: { name: o.name || '千葉県東方沖', latitude: 35.8, longitude: 140.9, depth: 20, magnitude: o.M || 4.3 } },
  issue: { type: 'DetailScale' },
  points: Array.from({ length: o.n || 5 }, (_, i) => ({ addr: '観測点' + i, pref: '千葉県', isArea: false, scale: i ? 10 : o.mx || 30 }))
});
const feat = (id, t, M, updated = 1) => ({
  id,
  properties: { mag: M, time: Date.parse(t.replace(/\//g, '-').replace(' ', 'T') + ':20+09:00'), updated, detail: 'https://earthquake.usgs.gov/d?' + id },
  geometry: { coordinates: [141, 35.9, 20] }
});
const MT = { 'review-status': 'reviewed', 'nodal-plane-1-strike': '15.04', 'nodal-plane-1-dip': '64.6', 'nodal-plane-1-rake': '80.47', 'nodal-plane-2-strike': '216.42', 'nodal-plane-2-dip': '27.02', 'nodal-plane-2-rake': '109.23' };
/* 気象庁・USGS の代わり */
function net(db) {
  const log = [];
  const fetchFn = async u => {
    log.push(u);
    const U = new URL(u),
      ok = o => ({ ok: true, status: 200, json: async () => o });
    if (U.hostname === 'api.p2pquake.net') {
      if (db.p2p) return db.p2p();
      const off = +(U.searchParams.get('offset') || 0),
        s = U.searchParams.get('since_date') || '0';
      return ok(db.reps.filter(r => r.earthquake.time.slice(0, 10).replace(/\//g, '') >= s).slice(off, off + 100));
    }
    if (db.usgs) return db.usgs();
    if (U.pathname === '/d') return ok({ properties: { products: { 'moment-tensor': [{ properties: MT }] } } });
    return ok({ features: db.feats || [] });
  };
  return { log, fetchFn };
}
const run = async (prev, db, now = NOW) => {
  const { build } = await mod,
    n = net(db);
  const out = await build(prev, { now, fetchFn: n.fetchFn, wait: async () => {} });
  return { out, log: n.log };
};
const base = () => ({ reps: Array.from({ length: 60 }, (_, i) => rep(T(5 + i * 30))), feats: [feat('us1', T(5), 4.5)] });
const json = o => JSON.parse(JSON.stringify(o));

test('最初の作成：50件・発震機構・元に戻せる', async () => {
  const { decode } = await mod,
    { out } = await run(null, base());
  assert.equal(out.q.length, 50);
  assert.deepEqual(out.q[0].mt, { strike: 216.42, dip: 27.02, rake: 109.23 });
  assert.equal(out.q[0].mtd, 1);
  assert.equal(out.q[0].mf, undefined);
  assert.equal(out.q[20].mf, 1);
  assert.deepEqual(decode(json(out))[0].pts.length, 5);
});
test('変化が無ければ書かない。取得は2回だけ', async () => {
  const { out } = await run(null, base()),
    r = await run(json(out), base());
  assert.equal(r.out, null);
  assert.equal(r.log.length, 2);
});
test('USGS の更新時刻だけの違いでは書かない', async () => {
  const { out } = await run(null, base()),
    d = base();
  d.feats = [feat('us1', T(5), 4.5, 2)];
  assert.equal((await run(json(out), d)).out, null);
});
test('新しい地震：先頭に入り、50件のまま。直後は発震機構を「確かめ終えた」にしない', async () => {
  const { out } = await run(null, base()),
    d = base();
  d.reps.unshift(rep(T(1), { name: '日向灘' }));
  const r = (await run(json(out), d)).out;
  assert.equal(r.q[0].name, '日向灘');
  assert.equal(r.q.length, 50);
  assert.equal(r.q[0].mtd, undefined);
  assert.deepEqual(r.q[1].mt, out.q[0].mt);
});
test('長く止まった後でも、間の地震が抜けない', async () => {
  const { out } = await run(null, base()),
    later = NOW + 40 * 86400e3,
    d = base();
  for (let i = 38; i >= 1; i -= 4) d.reps.unshift(rep(jst(later - i * 86400e3)));
  const r = (await run(json(out), d, later)).out;
  assert.equal(r.q.filter(q => q.t > out.q[0].t).length, 10);
});
test('後から観測点が増えた報告に置き換え、減った報告では置き換えない', async () => {
  const { out } = await run(null, base()),
    d = base();
  d.reps.unshift(rep(T(5), { n: 9, M: 4.4 }));
  const r = (await run(json(out), d)).out;
  assert.equal(r.q[0].M, 4.4);
  assert.equal(r.q[0].p.reduce((a, b) => a + b[1].length, 0), 9);
  const d2 = base();
  d2.reps[0] = rep(T(5), { n: 2 });
  assert.equal((await run(json(r), d2)).out, null);
});
test('発生時刻が1分直された同じ地震を2件にしない', async () => {
  const { out } = await run(null, base()),
    d = base();
  d.reps[0] = rep(jst(NOW - 5 * 3600e3 + 60e3), { n: 6 });
  const r = (await run(json(out), d)).out;
  assert.equal(r.q[0].t, jst(NOW - 5 * 3600e3 + 60e3));
  assert.equal(r.q[1].t, T(35));
});
test('気象庁側の失敗・おかしな返事では何も書かない（例外で知らせる）', async () => {
  const { out } = await run(null, base());
  const bad = [
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: false, status: 429, headers: { get: () => '3' } }),
    async () => {
      throw new Error('network');
    },
    async () => ({ ok: true, json: async () => ({ message: 'x' }) }),
    async () => ({ ok: true, json: async () => [{ code: 552 }] }),
    async () => ({
      ok: true,
      json: async () => {
        throw new SyntaxError('途中で切れた');
      }
    })
  ];
  for (const p2p of bad) await assert.rejects(run(json(out), Object.assign(base(), { p2p })));
  /* 空の返事（エラーではない）でも、前の50件は減らない */
  assert.equal((await run(json(out), Object.assign(base(), { reps: [] }))).out, null);
  await assert.rejects(run(null, Object.assign(base(), { reps: base().reps.slice(0, 20) })));
});
test('USGS だけ失敗：地震は新しくし、前の発震機構を残す', async () => {
  const { out } = await run(null, base()),
    d = Object.assign(base(), { usgs: async () => ({ ok: false, status: 503 }) });
  assert.equal((await run(json(out), d)).out, null);
  d.reps.unshift(rep(T(4)));
  const r = (await run(json(out), d)).out;
  assert.equal(r.q[0].mtd, undefined);
  assert.deepEqual(r.q[1].mt, out.q[0].mt);
});
test('前のファイルが壊れていれば作り直す', async () => {
  for (const p of [{}, { v: 1, at: 1, st: [], q: [{ t: 'x' }] }, { v: 9 }]) assert.equal((await run(p, base())).out.q.length, 50);
});
test('発震機構の詳細だけ失敗：前の値を残し、次の回にもう一度取る', async () => {
  const { out } = await run(null, base()),
    d = base();
  d.feats = [feat('us1', T(5), 4.5, 9)];
  d.reps.unshift(rep(T(1)));
  const n = net(d),
    { build } = await mod;
  const r = await build(json(out), { now: NOW, wait: async () => {}, fetchFn: async u => (/\/d\?/.test(u) ? { ok: false, status: 404 } : n.fetchFn(u)) });
  assert.deepEqual(r.q[1].mt, out.q[0].mt);
  assert.equal(r.q[1].uu, 1);
});
