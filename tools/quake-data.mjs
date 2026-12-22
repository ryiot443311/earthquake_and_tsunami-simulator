/* 直近の震度3以上の地震50件（震源・各地の震度・発震機構）を1つの軽いファイル quakes.json にまとめる。
   GitHub Actions（.github/workflows/quake-data.yml）が1時間ごとに動かし、変化があったときだけ quake-data ブランチに置く。
   使い方：node tools/quake-data.mjs --in 前のquakes.json --out 新しいquakes.json
   - 変化が無い・取得に失敗した・中身がおかしいときは --out を書かない（前の良いファイルがそのまま残る）。
   - 追加のインストールも、APIキーなどの秘密の値も使わない。
   出典：気象庁の地震情報（P2P地震情報 API 経由）、米国地質調査所（USGS）。どちらも編集・加工して使う。

   ファイルの形（v:1。アプリは知らない項目を無視するので、項目は後から足せる）
     { v, at, src, st: ["都道府県 観測点", …],
       q: [ { t, name, lat, lon, depth, M, mx,           … index.html の直近の地震と同じ値
              p: [[震度コード, [st の番号, …]], …],        … 各地の震度
              mt: { strike, dip, rake },                   … USGS の発震機構（無ければ省略）
              mtd: 1,                                      … 発震機構を確かめ終えた（アプリは押したときに取り直さない）
              mf: 1, us, uu } ] }                          … この処理の控え（もう確かめない・USGS の番号と更新時刻） */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const KEEP = 50;

const P2P = 'https://api.p2pquake.net/v2/jma/quake?order=-1&quake_type=DetailScale&min_scale=30&limit=100';
const USGS = 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&producttype=moment-tensor';
const SRC = '気象庁の地震情報（P2P地震情報 API 経由）と USGS（米国地質調査所）の発震機構を編集・加工して作成';
const SCALES = new Set([10, 20, 30, 40, 45, 50, 55, 60, 70]);
const MIN = 60000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR,
  JST = 9 * HOUR;
const TRE = /^\d{4}\/\d\d\/\d\d \d\d:\d\d$/;
const num = x => typeof x === 'number' && isFinite(x);
const log = (...a) => console.log(...a);

/* '2026/11/19 02:22'（日本時間）→ 時刻（ミリ秒） */
export const tMs = t => Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10), +t.slice(11, 13), +t.slice(14, 16)) - JST;
const ymd = ms => new Date(ms + JST).toISOString().slice(0, 10).replace(/-/g, '');
/* index.html の recHypo・recPts・recDetSet と同じ決まり */
const hypoOK = h => !!h && h.magnitude >= 2 && h.depth >= 0 && h.latitude > 20 && h.latitude < 50 && h.longitude > 120 && h.longitude < 155;
const ptsOf = it => (Array.isArray(it.points) ? it.points : []).filter(p => p && !p.isArea && SCALES.has(p.scale)).map(p => [String(p.pref || ''), String(p.addr || ''), p.scale]);

/* 取得する関数を作る。通信の失敗・混雑（429・5xx）は間をあけて3回まで */
export function makeGet(fetchFn, wait) {
  return async url => {
    for (let i = 0; ; i++) {
      let r = null,
        err = '';
      try {
        r = await fetchFn(url, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'eqsim-quake-data' } });
        if (r.ok) return await r.json();
        err = 'HTTP ' + r.status;
      } catch (e) {
        err = String((e && e.message) || e);
      }
      if (i >= 2 || (r && !r.ok && r.status !== 429 && r.status < 500)) throw new Error(err + ' ' + new URL(url).hostname);
      const ra = r && r.headers && r.headers.get ? +r.headers.get('retry-after') : 0;
      await wait(Math.min(60000, Math.max(ra > 0 ? ra * 1000 : 0, i ? 20000 : 5000)));
    }
  };
}

/* ===== ファイル ⇔ 一覧 ===== */
export function encode(list, at) {
  const st = [],
    ix = new Map();
  const q = list.map(r => {
    const by = new Map();
    for (const [pf, ad, sc] of r.pts) {
      const k = pf + ' ' + ad;
      if (!ix.has(k)) {
        ix.set(k, st.length);
        st.push(k);
      }
      if (!by.has(sc)) by.set(sc, []);
      by.get(sc).push(ix.get(k));
    }
    const o = { t: r.t, name: r.name, lat: r.lat, lon: r.lon, depth: r.depth, M: r.M, mx: r.mx, p: [...by].sort((a, b) => b[0] - a[0]) };
    for (const k of ['mt', 'mtd', 'mf', 'us', 'uu']) if (r[k] !== undefined) o[k] = r[k];
    return o;
  });
  return { v: 1, at, src: SRC, st, q };
}
export function decode(o) {
  if (!o || o.v !== 1 || !num(o.at) || !Array.isArray(o.st) || !Array.isArray(o.q)) return null;
  const list = [];
  for (const r of o.q) {
    const { p, ...a } = r;
    a.pts = [];
    for (const [sc, L] of p)
      for (const i of L) {
        const s = o.st[i],
          c = s.indexOf(' ');
        a.pts.push([s.slice(0, c), s.slice(c + 1), sc]);
      }
    list.push(a);
  }
  return list;
}
/* 書く前・読んだ後の確かめ。だめな理由を返す（'' なら良い） */
export function check(list, now) {
  if (!Array.isArray(list) || !list.length || list.length > KEEP) return '件数が ' + (list && list.length);
  let pt = '9';
  for (const r of list) {
    if (!TRE.test(r.t) || isNaN(tMs(r.t)) || tMs(r.t) > now + 10 * MIN) return '時刻 ' + r.t;
    if (!(r.t < pt)) return '順番 ' + r.t;
    pt = r.t;
    if (typeof r.name !== 'string' || !r.name) return '震源の名前 ' + r.t;
    if (!hypoOK({ magnitude: r.M, depth: r.depth, latitude: r.lat, longitude: r.lon }) || r.M > 10 || r.depth > 700) return '震源 ' + r.t;
    if (!SCALES.has(r.mx) || r.mx < 30) return '最大震度 ' + r.t;
    if (!r.pts.length || r.pts.some(p => !p[0] || !p[1] || /\s/.test(p[0]) || !SCALES.has(p[2]))) return '各地の震度 ' + r.t;
    if (r.mt && ![r.mt.strike, r.mt.dip, r.mt.rake].every(num)) return '発震機構 ' + r.t;
  }
  return '';
}

/* ===== 地震の一覧と各地の震度（P2P地震情報） ===== */
/* 発表の時刻が1分ずれて直されただけの同じ地震か（名前が同じで、観測点もほとんど同じ） */
export function sameQuake(a, b) {
  if (a.t === b.t) return true;
  if (Math.abs(tMs(a.t) - tMs(b.t)) > MIN || a.name !== b.name) return false;
  const S = new Set(a.pts.map(p => p[0] + p[1]));
  let n = 0;
  for (const p of b.pts) if (S.has(p[0] + p[1])) n++;
  return n >= 0.8 * Math.min(S.size, b.pts.length);
}
export function readReports(items) {
  const best = new Map();
  for (const it of items) {
    const q = it && it.earthquake,
      t = String((q && q.time) || '').slice(0, 16);
    if (!q || !(q.maxScale >= 30) || !SCALES.has(q.maxScale) || !hypoOK(q.hypocenter) || !TRE.test(t)) continue;
    const pts = ptsOf(it),
      h = q.hypocenter;
    if (!pts.length || !h.name) continue;
    /* 同じ地震の報告がいくつもあるときは、観測点の最も多いもの。同じ数なら新しい方（新しい順に来る） */
    const b = best.get(t);
    if (b && b.pts.length >= pts.length) continue;
    best.set(t, { t, name: String(h.name), lat: +h.latitude, lon: +h.longitude, depth: Math.min(700, Math.round(h.depth)), M: Math.min(10, +h.magnitude), mx: q.maxScale, pts });
  }
  return [...best.values()];
}
export function merge(prev, got) {
  const out = [];
  for (const g of got.sort((a, b) => b.pts.length - a.pts.length)) if (!out.some(o => sameQuake(o, g))) out.push(g);
  for (const p of prev) {
    const i = out.findIndex(o => sameQuake(o, p));
    if (i < 0) out.push(p);
    else {
      /* 前より観測点が減った報告では置き換えない。発震機構などの項目は引き継ぐ */
      const { pts, t, name, lat, lon, depth, M, mx, ...more } = p;
      out[i] = out[i].pts.length < pts.length ? p : Object.assign({}, more, out[i]);
    }
  }
  return out.sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, KEEP);
}
async function getQuakes(prev, now, getJson, wait) {
  /* 前のファイルがあれば、その最新の地震の日から（少なくとも2日前から）だけ取る。無ければ50件そろうまで */
  const since = prev.length ? '&since_date=' + ymd(Math.min(now - 2 * DAY, tMs(prev[0].t))) : '';
  const items = [];
  for (let pg = 0; pg < 5; pg++) {
    if (pg) await wait(7000); /* 取得の制限（1分に10回）より十分ゆっくり */
    const js = await getJson(P2P + since + (pg ? '&offset=' + pg * 100 : ''));
    if (!Array.isArray(js)) throw new Error('P2P地震情報の返事が一覧ではない');
    if (js.some(x => !x || x.code !== 551 || !x.earthquake)) throw new Error('P2P地震情報の返事の形が違う');
    items.push(...js);
    if (js.length < 100 || readReports(items).length >= KEEP + 5) return readReports(items);
  }
  throw new Error('P2P地震情報の件数が多すぎて全部は取れなかった');
}

/* ===== 発震機構（USGS） ===== */
const km = (a, b, c, d) => {
  const R = Math.PI / 180,
    s = Math.sin(((c - a) * R) / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin(((d - b) * R) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
};
/* index.html の recMT と同じ選び方：発生時刻の3分前〜4分後・200km以内・Mが1.3小さいもの以上で、時刻の近いもの */
export function pickEvent(r, feats) {
  const t0 = tMs(r.t);
  return feats
    .filter(f => {
      const p = f.properties,
        c = f.geometry.coordinates;
      return p.time >= t0 - 180000 && p.time <= t0 + 240000 && p.mag >= Math.max(2, r.M - 1.3) && km(r.lat, r.lon, c[1], c[0]) <= 200;
    })
    .sort((a, b) => Math.abs(a.properties.time - t0 - 30000) - Math.abs(b.properties.time - t0 - 30000))[0];
}
export function mtOf(d) {
  const L = (d.properties.products || {})['moment-tensor'] || [],
    p = (L.find(x => x.properties['review-status'] === 'reviewed') || L[0] || {}).properties;
  if (!p) return null;
  const pl = [1, 2].map(k => ({ strike: +p['nodal-plane-' + k + '-strike'], dip: +p['nodal-plane-' + k + '-dip'], rake: +p['nodal-plane-' + k + '-rake'] }));
  if (pl.some(x => !isFinite(x.strike) || !isFinite(x.dip) || !isFinite(x.rake))) return null;
  const rev = pl[0].rake > 30 && pl[0].rake < 150;
  return rev && pl[1].dip < pl[0].dip ? pl[1] : pl[0];
}
/* 確かめ終わりの目安：3時間たって解が無ければアプリには「無い」と伝え、3日（M6.5以上は14日）たったらもう確かめない */
const doneAge = 3 * HOUR,
  finalAge = r => (r.M >= 6.5 ? 14 : 3) * DAY;
async function addMT(list, now, getJson, wait) {
  const need = list.filter(r => !r.mf);
  if (!need.length) return;
  const iso = ms => new Date(ms).toISOString().slice(0, 19);
  const js = await getJson(
    USGS + '&starttime=' + iso(tMs(need[need.length - 1].t) - 180000) + '&endtime=' + iso(tMs(need[0].t) + 240000) + '&minlatitude=15&maxlatitude=55&minlongitude=115&maxlongitude=160&minmagnitude=2'
  );
  const feats = js && Array.isArray(js.features) ? js.features : null;
  if (!feats) throw new Error('USGS の返事の形が違う');
  for (const r of need) {
    const age = now - tMs(r.t),
      f = pickEvent(r, feats);
    if (f && f.properties.detail && (f.id !== r.us || f.properties.updated !== r.uu)) {
      try {
        await wait(500);
        const mt = mtOf(await getJson(f.properties.detail));
        if (mt) r.mt = mt;
        r.us = f.id;
        r.uu = f.properties.updated;
      } catch (err) {
        log('::warning::' + r.t + ' の発震機構を取れなかった（次の回にもう一度）: ' + err.message);
        continue;
      }
    }
    if (r.mt || age >= doneAge) r.mtd = 1;
    if (age >= finalAge(r)) r.mf = 1;
  }
}

/* 変化があったか。USGS の更新時刻だけの違いは数えない（それだけでは書かない） */
const sig = list => JSON.stringify(list.map(({ uu, ...r }) => Object.entries(Object.assign(r, { pts: r.pts.map(p => p.join()).sort() })).sort((a, b) => (a[0] < b[0] ? -1 : 1))));

/* prevObj：前のファイルの中身（無ければ null）。返り値：書く中身、書かないなら null */
export async function build(prevObj, { now = Date.now(), fetchFn = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const getJson = makeGet(fetchFn, wait);
  let prev = null;
  try {
    prev = decode(prevObj);
  } catch (e) {}
  if (prev && check(prev, now)) {
    log('::warning::前のファイルがおかしいので作り直す（' + check(prev, now) + '）');
    prev = null;
  }
  const got = await getQuakes(prev || [], now, getJson, wait);
  const list = merge(prev || [], got).map(r => Object.assign({}, r));
  if (!prev && list.length < KEEP) throw new Error('最初の作成で ' + list.length + '件しか取れなかった');
  if (prev && (list.length < prev.length || list[0].t < prev[0].t)) throw new Error('前より少ない・古い一覧になった');
  try {
    await addMT(list, now, getJson, wait);
  } catch (e) {
    /* USGS だけ取れないときは、地震の一覧と各地の震度は新しくする（発震機構はアプリが押したときに取る） */
    log('::warning::USGS を取れなかった（前の発震機構を残す）: ' + e.message);
  }
  const bad = check(list, now);
  if (bad) throw new Error('できた一覧がおかしい（' + bad + '）');
  if (prev && sig(prev) === sig(list)) return null;
  return encode(list, now);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const arg = k => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : '';
  };
  let prev = null;
  try {
    if (arg('--in') && fs.existsSync(arg('--in'))) prev = JSON.parse(fs.readFileSync(arg('--in'), 'utf8'));
  } catch (e) {
    log('::warning::前のファイルを読めない: ' + e.message);
  }
  try {
    const o = await build(prev);
    if (!o) log('変化なし（書かない）');
    else {
      fs.writeFileSync(arg('--out'), JSON.stringify(o));
      log('更新：' + o.q.length + '件、最新 ' + o.q[0].t + ' ' + o.q[0].name);
    }
  } catch (e) {
    /* 前の良いファイルをそのまま残す。失敗のたびにメールが届かないよう、注意として記録だけする */
    log('::warning::今回は更新しない（前のファイルを残す）: ' + e.message);
  }
}
