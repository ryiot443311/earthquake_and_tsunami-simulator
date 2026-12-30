'use strict';
/* 地震・津波シミュレーターの計算の自動テスト（Version 270）。依存なし：Node 18 以上で
     node --test
   を実行する。index.html の処理のコードから関数を名前で取り出して確かめる（test/load.js）。
   確かめる内容は docs/simulation.md の「2. 震度の推定」「5.1 津波警報・注意報」に沿う。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, pick } = require('./load.js');

const cfg = { nl: true };
const T = load(
  ['clamp01', 'TYPE_D', 'pgvBase', 'iFromLogV', 'NL', 'siteLog', 'siteLogLP', 'FAR_X0', 'farAdj', 'MW_CR', 'mwRaw', 'mwAdj', 'intensity', 'vP', 'vS', 'faultLen', 'mwOf', 'tsuCatJ', 'okadaC', 'okadaUz', 'vFar', 'VF_D'],
  { cfg }
);
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, (msg || '') + ` 実際 ${a}、期待 ${b}（±${eps}）`);
const log10 = Math.log10;

/* ---------- 2.1 揺れの大きさ ---------- */
test('pgvBase：司・翠川（1999）の式どおり（docs 2.1-1）', () => {
  const d = { crustal: 0, inter: -0.02, intra: 0.12 };
  for (const type of Object.keys(d))
    for (const M of [4, 5.5, 7, 8])
      for (const depth of [5, 30, 80])
        for (const X of [5, 20, 100, 400]) {
          const want = 0.58 * M + 0.0038 * depth + d[type] - 1.29 - log10(X + 0.0028 * 10 ** (0.5 * M)) - 0.002 * X;
          near(T.pgvBase({ M, depth, type }, X), want, 1e-12, `${type} M${M} D${depth} X${X}`);
        }
});
test('pgvBase：M8.3を超える分は0.15倍（巨大地震の頭打ち）', () => {
  const p = M => T.pgvBase({ M, depth: 20, type: 'inter' }, 100);
  /* M9.0 は Mw＝8.3＋0.15×0.7＝8.405 として計算される */
  const Mw = 8.405;
  near(p(9.0), 0.58 * Mw + 0.0038 * 20 - 0.02 - 1.29 - log10(100 + 0.0028 * 10 ** (0.5 * Mw)) - 0.2, 1e-12);
  assert.ok(p(9.0) > p(8.3), 'M8.3より大きければ少しは強い');
});
test('pgvBase：距離は3km未満を3km、深さは300kmで頭打ち', () => {
  const q = { M: 6, depth: 10, type: 'crustal' };
  assert.equal(T.pgvBase(q, 0), T.pgvBase(q, 3));
  assert.equal(T.pgvBase({ M: 6, depth: 500, type: 'intra' }, 50), T.pgvBase({ M: 6, depth: 300, type: 'intra' }, 50));
});
test('pgvBase：遠いほど小さく、Mが大きいほど大きい', () => {
  for (const type of ['crustal', 'inter', 'intra']) {
    let prev = Infinity;
    for (let X = 3; X <= 1000; X += 7) {
      const v = T.pgvBase({ M: 7, depth: 20, type }, X);
      assert.ok(v < prev, `${type} X=${X}`);
      prev = v;
    }
    prev = -Infinity;
    for (let M = 2; M <= 10; M += 0.1) {
      const v = T.pgvBase({ M, depth: 20, type }, 50);
      assert.ok(v > prev, `${type} M=${M}`);
      prev = v;
    }
  }
});

test('iFromLogV：藤本・翠川（2005）の2次式と翠川ほか（1999）の式（docs 2.1-5）', () => {
  for (const lv of [-1, 0, 0.3, 0.59]) near(T.iFromLogV(lv), 2.68 + 1.72 * lv, 1e-12, `lv=${lv}`);
  for (const lv of [1, 1.5, 2, 2.5]) near(T.iFromLogV(lv), 2.002 + 2.603 * lv - 0.213 * lv * lv, 1e-12, `lv=${lv}`);
});
test('iFromLogV：つなぎ目（0.6・1.0）で途切れず、増え続ける', () => {
  for (const x of [0.6, 1]) near(T.iFromLogV(x - 1e-9), T.iFromLogV(x + 1e-9), 1e-6, `lv=${x}`);
  let prev = -Infinity;
  for (let lv = -2; lv <= 3; lv += 0.01) {
    const I = T.iFromLogV(lv);
    assert.ok(I > prev, `lv=${lv.toFixed(2)}`);
    prev = I;
  }
});

/* ---------- 地盤の非線形性 ---------- */
test('siteLog：増幅1以下・弱い揺れ・設定オフでは増幅をそのまま使う（docs 2.1-3）', () => {
  for (const arv of [0.5, 1]) assert.equal(T.siteLog(arv, 2.5), log10(arv));
  /* 軟らかい地盤（増幅の常用対数≧0.45）は基盤の最大速度 10^1.10≒12.6cm/s まで、硬い地盤ほど 10^1.45≒28cm/s に近づく */
  assert.equal(T.siteLog(10 ** 0.6, 1.1), 0.6);
  assert.ok(T.siteLog(10 ** 0.6, 1.15) < 0.6);
  const s = log10(1.05) / T.NL.sa,
    th = T.NL.b0 - T.NL.b1 * s;
  assert.ok(th > 1.42 && th < 1.45);
  assert.equal(T.siteLog(1.05, th), log10(1.05));
  assert.ok(T.siteLog(1.05, th + 0.05) < log10(1.05));
  cfg.nl = false;
  try {
    assert.equal(T.siteLog(3, 2.5), log10(3));
  } finally {
    cfg.nl = true;
  }
});
test('siteLog：強い揺れほど増幅を割り引き、下限は増幅の35〜70%', () => {
  for (const arv of [1.3, 2, 3, 5]) {
    const la = log10(arv),
      s = Math.min(1, la / T.NL.sa),
      floor = la * (T.NL.f0 - T.NL.f1 * s);
    let prev = Infinity;
    for (let lb = 0; lb <= 4; lb += 0.05) {
      const v = T.siteLog(arv, lb);
      assert.ok(v <= prev + 1e-12, `arv=${arv} lb=${lb}`);
      assert.ok(v >= floor - 1e-12 && v <= la + 1e-12, `arv=${arv} lb=${lb}`);
      prev = v;
    }
    near(T.siteLog(arv, 4), floor, 1e-12, `arv=${arv} の下限`);
    assert.ok(floor / la >= 0.35 - 1e-12 && floor / la <= 0.7 + 1e-12);
  }
});
test('siteLogLP：長周期の割り引きは短い周期の30%だけ', () => {
  for (const [arv, lb] of [[2, 2], [3, 2.5], [1.5, 1.8]]) {
    const la = log10(arv),
      sl = T.siteLog(arv, lb);
    near(T.siteLogLP(arv, lb), la - 0.3 * (la - sl), 1e-12);
  }
});

/* ---------- 遠い地点の補正 ---------- */
test('farAdj：水平65kmまで0、65〜280kmで1kmあたり0.00165、それより遠くは −0.355（docs 2.1-1）', () => {
  const p = { M: 7.5, depth: 0 };
  assert.equal(T.farAdj(p, 30), 0);
  assert.equal(T.farAdj(p, 65), 0);
  near(T.farAdj(p, 165), -0.00165 * 100, 1e-12);
  near(T.farAdj(p, 280), -0.355, 0.001);
  assert.equal(T.farAdj(p, 280), T.farAdj(p, 900));
});
test('farAdj：距離 X は断層までの3次元の距離。深さを除いた水平距離で数える', () => {
  /* 深さ30km、X＝√(100²＋30²) → 水平100km */
  near(T.farAdj({ M: 7.5, depth: 30 }, Math.hypot(100, 30)), -0.00165 * 35, 1e-12);
});
test('farAdj：M6.5から効き始めM7.0以上で全部、深さ100kmから弱めて200kmで0、緊急地震速報の予測（noFar）では0', () => {
  const X = 300;
  near(T.farAdj({ M: 6.5, depth: 0 }, X), 0, 0);
  near(T.farAdj({ M: 6.75, depth: 0 }, X), T.farAdj({ M: 8, depth: 0 }, X) / 2, 1e-12);
  assert.equal(T.farAdj({ M: 7, depth: 0 }, X), T.farAdj({ M: 9, depth: 0 }, X));
  const at = d => T.farAdj({ M: 8, depth: d }, Math.hypot(400, d));
  assert.equal(at(100), at(0));
  near(at(150), at(0) / 2, 1e-12);
  near(at(200), 0, 0);
  near(at(250), 0, 0);
  near(T.farAdj({ M: 8, depth: 0, noFar: true }, X), 0, 0);
});

/* ---------- 計測震度 ---------- */
test('intensity：pgvBase＋farAdj＋mwAdj＋0.117＋siteLog を iFromLogV に通した値', () => {
  for (const [p, X, arv, adj] of [
    [{ M: 7.3, depth: 10, type: 'crustal' }, 10, 1.5, 0],
    [{ M: 9, depth: 24, type: 'inter' }, 250, 2.2, 0.1],
    [{ M: 5, depth: 60, type: 'intra' }, 40, 0.8, -0.05]
  ]) {
    const lb = T.pgvBase(p, X) + adj + T.farAdj(p, X) + T.mwAdj(p, X);
    near(T.intensity(p, X, arv, adj), T.iFromLogV(lb + 0.117 + T.siteLog(arv, lb)), 1e-12);
  }
  /* 増幅を渡さないときは1 */
  const p = { M: 6, depth: 10, type: 'crustal' };
  assert.equal(T.intensity(p, 20), T.intensity(p, 20, 1));
});
test('mwAdj：内陸の地震だけMwで計算した差（Version 275）', () => {
  /* M7.3 内陸は Mw 6.94 で計算した pgvBase との差。プレート境界・プレート内・M3.5未満・緊急地震速報の予測（noFar）は0 */
  const p = { M: 7.3, depth: 10, type: 'crustal' };
  for (const X of [3, 30, 200]) near(T.mwAdj(p, X), T.pgvBase(p, X, 7.3 - 0.36) - T.pgvBase(p, X), 1e-12, `X${X}`);
  assert.ok(T.mwAdj(p, 30) < -0.1 && T.mwAdj(p, 30) > -0.25, '常用対数で約0.1〜0.2弱める');
  assert.equal(T.mwAdj({ M: 7.3, depth: 30, type: 'inter' }, 50), 0);
  assert.equal(T.mwAdj({ M: 7.3, depth: 60, type: 'intra' }, 50), 0);
  assert.equal(T.mwAdj({ M: 3, depth: 10, type: 'crustal' }, 20), 0);
  assert.equal(T.mwAdj({ M: 7.3, depth: 10, type: 'crustal', noFar: 1 }, 20), 0);
  assert.equal(T.pgvBase(p, 30, 7.3), T.pgvBase(p, 30));
  assert.equal(T.mwOf(7.3, 'crustal', 0), Math.round(T.mwRaw(7.3, 'crustal') * 10) / 10);
});
test('intensity：おおよその大きさ（目安の範囲）', () => {
  /* 断層のすぐ近くの M7.3 内陸地震（増幅1.5）は震度6弱〜7、M4 の 100km 先は震度1程度以下、M9 の断層から 300km（増幅1.5）は震度3〜4
     （ばらつき・アスペリティ・観測点の癖などを足す前の値） */
  const I1 = T.intensity({ M: 7.3, depth: 10, type: 'crustal' }, 5, 1.5);
  assert.ok(I1 >= 5.5 && I1 < 7.5, 'M7.3 近く：' + I1);
  const I2 = T.intensity({ M: 4, depth: 10, type: 'crustal' }, 100, 1.5);
  assert.ok(I2 < 1.5, 'M4 100km：' + I2);
  const I3 = T.intensity({ M: 9, depth: 24, type: 'inter' }, 300, 1.5);
  assert.ok(I3 >= 2.5 && I3 < 4.5, 'M9 300km：' + I3);
});

/* ---------- 地震波の速さ・断層の長さ・Mw ---------- */
test('vP・vS：P波は約6.3〜8.8km/s、S波はP波の1/1.73。震央距離400km超は iasp91 に合わせて補正（docs 2.3、Version 297）', () => {
  const base = (R, d) => 6.3 + 1.6 * (1 - Math.exp(-R / 350)) + 0.9 * Math.min(1, d / 500);
  for (const R of [0, 50, 300, 400])
    for (const d of [0, 100, 600]) {
      const v = T.vP(R, d);
      assert.ok(v >= 6.3 - 1e-12 && v <= 8.8 + 1e-12, `R=${R} d=${d}`);
      near(v, base(R, d), 1e-12);
      near(T.vS(R, d), v / 1.73, 1e-12);
    }
  assert.ok(T.vP(500, 10) > T.vP(10, 10) && T.vP(100, 400) > T.vP(100, 10));
  /* 浅い地震は震央距離1500kmまで、S波は2000kmまで補正しない */
  for (const R of [800, 1200, 1500]) near(T.vP(R, 10), base(R, 10), 1e-12);
  for (const R of [800, 1500, 2000]) near(T.vS(R, 10), base(R, 10) / 1.73, 1e-12);
  /* 遠い所は速くなる（到達が早まる）。補正は距離とともに増える */
  assert.ok(T.vP(3000, 10) > base(3000, 10) * 1.05 && T.vP(6000, 10) > T.vP(3000, 10));
  assert.ok(T.vP(2000, 680) > base(2000, 680) && T.vS(3000, 10) > base(3000, 10) / 1.73);
});
test('faultLen：10^(0.5M−1.85)km、上限1500km（M10.15超。入力の上限 M10.0 では約1413km）', () => {
  near(T.faultLen(7), 10 ** 1.65, 1e-9);
  near(T.faultLen(9), 10 ** 2.65, 1e-9);
  near(T.faultLen(10), 10 ** 3.15, 1e-9);
  assert.equal(T.faultLen(10.5), 1500);
});
test('mwOf：内陸の地震はM5.5以上で0.36小さく、M3.5未満は差を半分に', () => {
  assert.equal(T.mwOf(7.3, 'crustal', 0), 6.9);
  assert.equal(T.mwOf(7.3, 'inter', 0), 7.3);
  assert.equal(T.mwOf(4.5, 'crustal', 0), 4.3);
  assert.equal(T.mwOf(2.5, 'inter', 0), 3);
  assert.equal(T.mwOf(7, 'inter', 0.2), 7.2);
});

/* ---------- 5.1 津波 ---------- */
test('tsuCatJ：気象庁の基準（0.2m以上1m以下＝注意報、1m超3m以下＝警報、3m超＝大津波警報）', () => {
  const c = T.tsuCatJ;
  assert.equal(c(0.01), 0);
  assert.equal(c(0.05), 1); /* 若干の海面変動 */
  assert.equal(c(0.19), 1);
  assert.equal(c(0.2), 2);
  assert.equal(c(1), 2);
  assert.equal(c(1.01), 3);
  assert.equal(c(3), 3);
  assert.equal(c(3.01), 4);
  assert.equal(c(20), 4);
});
test('okadaUz：Okada（1985）の表2 case 2 の検算値と合う', () => {
  /* x=2, y=3, d=4, δ=70°, L=3, W=2、すべり1。横ずれ uz＝−2.747×10⁻³、縦ずれ uz＝−3.564×10⁻² */
  const dl = (70 * Math.PI) / 180,
    sd = Math.sin(dl),
    cd = Math.cos(dl);
  near(T.okadaUz(2, 3, 3, 2, sd, cd, 4, 1, 0), -2.747e-3, 5e-7, '横ずれ');
  near(T.okadaUz(2, 3, 3, 2, sd, cd, 4, 0, 1), -3.564e-2, 5e-6, '縦ずれ');
});
test('海底の上下：傾きがちょうど90度の断層でも、89.99度とほとんど同じ（Version 377）', () => {
  const { okadaH, okadaUz } = load(['okadaC', 'okadaH', 'okadaUz']),
    g = load(['rng']).rng(3),
    H = (x, y, L, W, sd, cd, d, U1, U2) => {
      const p = y * cd + d * sd,
        q = y * sd - d * cd,
        o = [];
      [[x, p], [x, p - W], [x - L, p], [x - L, p - W]].forEach((c, i) => okadaH(c[0], c[1], q, sd, cd, o, 6 * i));
      return [0, 1, 2].map(k => (-1 / (2 * Math.PI)) * [0, 1, 2, 3].reduce((s, i) => s + (i === 0 || i === 3 ? 1 : -1) * (U1 * o[6 * i + k] + U2 * o[6 * i + 3 + k]), 0));
    },
    a = (89.99 * Math.PI) / 180;
  for (let i = 0; i < 400; i++) {
    const x = 160 * g() - 40,
      y = 120 * g() - 60,
      L = 20 + 60 * g(),
      W = 5 + 20 * g(),
      d = W + 1 + 20 * g(),
      U = i & 1 ? [1, 0] : [0, 1],
      A = H(x, y, L, W, 1, Math.cos(Math.PI / 2), d, ...U),
      B = H(x, y, L, W, Math.sin(a), Math.cos(a), d, ...U);
    A.forEach((v, k) => near(v, B[k], 2e-3, '向き' + k));
    near(okadaUz(x, y, L, W, 1, 0, d, ...U), A[2], 1e-9);
    assert.ok(Math.abs(A[2]) < 1.1);
  }
});
test('okadaUz：すべりに比例し、横ずれと縦ずれは足し合わせ', () => {
  const dl = (30 * Math.PI) / 180,
    sd = Math.sin(dl),
    cd = Math.cos(dl);
  for (const [x, y] of [[5, 10], [-20, 3], [40, -15]]) {
    const a = T.okadaUz(x, y, 60, 30, sd, cd, 25, 1, 0),
      b = T.okadaUz(x, y, 60, 30, sd, cd, 25, 0, 1);
    near(T.okadaUz(x, y, 60, 30, sd, cd, 25, 2, 3), 2 * a + 3 * b, 1e-12);
    near(T.okadaUz(x, y, 60, 30, sd, cd, 25, 0, 0), 0, 0);
  }
});
test('okadaUz：低角の逆断層は上盤側の海底が隆起し、背後が沈降する。走向方向に左右対称', () => {
  /* 長さ100km・幅50km・傾斜15°、下端の深さ20km（上端は約7km）、縦ずれ5m。断層は下端（y=0）から +y 側へ浅くなる */
  const dl = (15 * Math.PI) / 180,
    sd = Math.sin(dl),
    cd = Math.cos(dl),
    uz = (x, y) => T.okadaUz(x, y, 100, 50, sd, cd, 20, 0, 5);
  let mx = -Infinity,
    my = 0;
  for (let y = -60; y <= 100; y += 1) {
    const v = uz(50, y);
    if (v > mx) [mx, my] = [v, y];
  }
  assert.ok(mx > 0.5 && mx < 5, '最大の隆起 ' + mx);
  assert.ok(my > 0 && my < 50 * cd, '隆起の場所は断層の真上 y=' + my);
  assert.ok(uz(50, -30) < 0, '断層の下端より奥（陸側）は沈降');
  for (const dx of [10, 30, 70]) near(uz(50 - dx, 20), uz(50 + dx, 20), 1e-9, `x=50±${dx}`);
});
test('okadaUz：傾斜0°の特別な扱いが、わずかに傾けたときとつながる', () => {
  const a = T.okadaUz(10, 5, 40, 20, 0, 1, 10, 1, 1),
    e = (1e-4 * Math.PI) / 180,
    b = T.okadaUz(10, 5, 40, 20, Math.sin(e), Math.cos(e), 10, 1, 1);
  near(a, b, 1e-4);
});

test('selectK・jmaI：並べ替えたときの k 番目と同じ値（Version 279。0や同じ値が多い配列も）', () => {
  const S = load(['swapF', 'selRange', 'selectK', 'jmaI']);
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  for (let t = 0; t < 400; t++) {
    const n = 1 + Math.floor(rnd() * (t < 100 ? 30 : 5000)),
      a = new Float32Array(n),
      mode = t % 3;
    for (let i = 0; i < n; i++) a[i] = mode === 0 ? rnd() * 100 : mode === 1 ? (rnd() < 0.6 ? 0 : rnd()) : Math.floor(rnd() * 4);
    const s = Float32Array.from(a).sort(),
      k = Math.floor(rnd() * n);
    assert.equal(S.selectK(Float32Array.from(a), k), s[k]);
    const DT = 0.02,
      m = Math.ceil(0.3 / DT);
    if (n > m) assert.equal(S.jmaI(a, DT), 2 * Math.log10(Math.max(1e-9, s[n - m])) + 0.94);
  }
});

test('Worker の一覧（Version 292）：WK_FN の関数と wkVals の定数だけで cellEvCore が動く', () => {
  /* 裏側の別処理（Web Worker）には index.html の WK_FN・wkVals に書いた関数・定数しか渡らない。
     cellEvCore が一覧に無い名前を使うと Worker の中でエラーになる（その場の計算に戻るが遅くなる）ので、ここで確かめる */
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const { pick } = require('./load.js');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const src = html.match(/<script>\s*\(function \(\) \{\s*'use strict';([\s\S]*?)\}\)\(\);\s*<\/script>/)[1];
  const names = re =>
    src
      .match(re)[1]
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
  const fn = names(/const WK_FN = \[([\s\S]*?)\];/),
    vals = names(/const wkVals = \(\) => \(\{([\s\S]*?)\}\);/);
  /* 定数は元のコードの順に評価する（ST・CITIES は data/map.js の B から作る）。
     「const A = 1,\n    B = 2;」の B は、その名前の前の最上位の const から、最上位の字下げ（2文字）で終わる ; までを1つの宣言として取り出す */
  const pickC = n => {
    const m = new RegExp('\\n  (const|let) ' + n + ' = |\\n    ' + n + ' = ').exec(src);
    assert.ok(m, '宣言が見つかりません: ' + n);
    const st = m[1] ? m.index : src.lastIndexOf('\n  const ', m.index);
    const re = /;(?: *\/\*.*?\*\/)?\n {2}(?![ })\]])/g;
    re.lastIndex = m.index;
    return src.slice(st + 1, re.exec(src).index + 1);
  };
  const decl = [...new Set(vals.concat('clamp01', 'FLT_2024').map(pickC))].sort((a, b) => src.indexOf(a) - src.indexOf(b));
  const ctx = vm.createContext({ atob, Math, JSON, Map, Set, Float32Array, Int8Array, Int32Array, Uint8Array, Object, Array, Number, String, isFinite, Infinity, NaN });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.js'), 'utf8').replace(/^\s*const B\b/m, 'var B'), ctx);
  const cells = [];
  for (let lat = 31; lat <= 43; lat += 0.5) for (let lon = 129; lon <= 145; lon += 0.5) cells.push([lon, lat]);
  ctx.NC_ = cells.length;
  ctx.LON_ = Float32Array.from(cells.map(c => c[0]));
  ctx.LAT_ = Float32Array.from(cells.map(c => c[1]));
  ctx.ARV_ = Float32Array.from(cells.map((c, i) => 1 + (i % 7) * 0.2));
  const code =
    '"use strict";\n' +
    decl.join('\n') +
    "\nlet cfg = { nl: true, sigma: 0.45, seed: 1, bias: 0, arc: true }, NC = NC_, cellLon = LON_, cellLat = LAT_, cellArv = ARV_, cellTopo = null, cellArcD = null, cellArcL = null, cellNz = null, cellNzKey = '', cellBs = null;\n" +
    'const arcMemo = new Map(), swMemo = new Map(), ASP_OUT = [0, 0];\n' +
    fn.map(pick).join('\n') +
    '\n({ cellEvCore });';
  ctx.jobLate = () => false;
  ctx.JOB_DL = Infinity; /* Worker の中では区切らない（cellWkSrc の jobLate と同じ） */
  const { cellEvCore } = vm.runInContext(code, ctx, { filename: 'worker(一覧だけ)' });
  const qs = [
    { lon: 139.72, lat: 35.59, depth: 34, M: 7.3, mw: 7.3, strike: 0, type: 'intra', dip: 90, rup: 'bi', len: 28, fwr: 0.5, dt: 0, pre: 1 },
    { lon: 135.8, lat: 33.3, depth: 20, M: 9.1, mw: 9.1, strike: 242, type: 'inter', dip: null, rup: 'bi', len: 730, fwr: 0.55, dt: 0, pre: 1 },
    { lon: 137.27, lat: 37.495, depth: 16, M: 7.6, mw: 7.5, strike: 47, type: 'crustal', dip: 37, len: 120, fwr: 0.42, dt: 0, pre: 1 },
    { lon: 140.5, lat: 27, depth: 680, M: 8.1, strike: 0, type: 'intra', dip: null, rup: 'bi', dt: 0, pre: 0 },
    { lon: 178, lat: -18, depth: 20, M: 8.8, strike: 0, type: 'inter', dip: null, rup: 'bi', dt: 0, pre: 0 }
  ];
  for (const q of qs) {
    const E = cellEvCore(q, 0);
    for (const k of ['I', 'TS', 'TP', 'Dur', 'Lp']) assert.ok(E[k].every(Number.isFinite), `M${q.M} ${k}`);
  }
});

/* 停電（Version 299）：計測震度5.5（震度6弱）に達した揺れだけで、達した瞬間に停電する。達しなければ停電しない */
test('停電：震度6弱に達した瞬間だけ', () => {
  const { outageT, jmaI, OUT_I } = load(['OUT_I', 'outageT', 'selectK', 'selRange', 'swapF', 'jmaI']);
  const DT = 0.02,
    n = 2000,
    fa = new Float32Array(n);
  for (let k = 0; k < n; k++) fa[k] = Math.abs(Math.sin(k * 0.37) + 0.5 * Math.sin(k * 0.83)) * Math.exp(-Math.pow((k - 800) / 250, 2));
  const raw = jmaI(fa, DT);
  for (const I of [3, 5.0, 5.4, 5.49, 5.5, 5.51, 6, 6.5, 7]) {
    const sc = Math.pow(10, (I - raw) / 2),
      t = outageT(fa, sc, I, DT);
    assert.equal(Number.isFinite(t), I >= OUT_I, `震度${I}`);
    if (Number.isFinite(t)) {
      /* その瞬間までの揺れで、震度がちょうど6弱に届いている（1コマ前までは届いていない） */
      const k = Math.round(t / DT),
        at = m => jmaI(fa.slice(0, m).map(v => v * sc), DT);
      assert.ok(at(k + 1) >= OUT_I - 1e-3 && at(k) < OUT_I + 1e-3, `震度${I} の時刻`);
    }
  }
});

/* 停電の長さと復旧（Version 316） */
test('停電の長さ：震度4以下はなし、5弱・5強は5分以内、6弱以上は35・60・80%で停電し、強いほど復旧しにくい', () => {
  const { outageDur } = load(['OUT_P', 'outageDur']);
  const N = 1000,
    never = {},
    out = {};
  for (const I of [3, 4.49, 4.5, 4.9, 5, 5.49, 5.5, 5.9, 6, 6.4, 6.5, 7]) {
    never[I] = out[I] = 0;
    for (let i = 0; i < N; i++)
      for (const v of [0, 0.5, 0.999]) {
        const d = outageDur(I, (i + 0.5) / N, v);
        if (I < 4.5) assert.equal(d, 0);
        else if (I < 5.5) assert.ok(d === 0 || (d >= 0.1 && d < 1) || (d >= 5 && d <= 300), `震度${I}: ${d}`);
        else assert.ok(d === 0 || (d >= 0.1 && d < 1) || d === Infinity || (d >= 180 && d <= 1800) || (d >= 3600 && d <= 16200), `震度${I}: ${d}`);
        if (d === Infinity) never[I]++;
        if (d >= 1) out[I]++;
      }
  }
  for (const [I, r] of [[4.5, 0.03], [5, 0.1], [5.5, 0.35], [6, 0.6], [6.5, 0.8]]) assert.ok(Math.abs(out[I] / (N * 3) - r) < 0.003, `震度${I} の停電の割合 ${out[I] / (N * 3)}`);
  assert.ok(never[5.5] > 0 && never[5.5] < never[6] && never[6] < never[7] && never[7] < N * 3);
});
test('停電：重なる停電はつなぎ、停電中の一瞬の低下は除く', () => {
  const { outageJoin } = load(['outageJoin']);
  const r = outageJoin([{ a: 50, b: 90 }, { a: 10, b: 60 }, { a: 20, b: 20.2, dip: true }, { a: 95, b: 95.2, dip: true }, { a: 200, b: Infinity }, { a: 300, b: 400 }]);
  assert.deepEqual(Array.from(r, x => [x.a, x.b, !!x.dip]), [[10, 90, false], [95, 95.2, true], [200, Infinity, false]]);
});

/* 区画ごとの停電（Version 330） */
test('停電の始まり：断線は最も強い揺れから40秒以内、変電所の保護装置は3〜60秒後', () => {
  const { outStart } = load(['outStart']);
  for (let i = 0; i <= 20; i++) {
    const v = i / 20,
      l = outStart(2, 15, 22, v),
      r = outStart(1, 15, 22, v);
    assert.ok(l >= 22 && l <= 62 && r >= 18 && r <= 75 + 1e-9, `${l} ${r}`);
  }
});
test('停電の原因の割り振り：変電所と断線を合わせると、震度ごとの停電の割合のまま', () => {
  const { outMix } = load(['OUT_P', 'outMix']);
  for (const [I, P] of [[4.4, 0], [4.7, 0.03], [5.2, 0.1], [5.7, 0.35], [6.2, 0.6], [6.8, 0.8]]) {
    const m = outMix(I);
    assert.ok(Math.abs(m.a + (1 - m.a) * m.b - P) < 1e-9, `震度${I}: ${m.a} ${m.b}`);
    if (I < 5.5) assert.equal(m.b, 0);
  }
});
test('局所の断線：震度3以下と6弱以上では0、震度5強でも配電線の2%', () => {
  const { outLoc } = load(['outLoc']);
  assert.deepEqual([3.4, 4, 4.7, 5.2, 5.5, 7].map(outLoc), [0, 0.0004, 0.003, 0.02, 0, 0]);
});
test('電力の管轄：県の途中で分かれる所（富士川・若狭・熊野・神岡・瀬戸内の島）', () => {
  const { outUtil, OUT_UT, OUT_ISO } = load(['OUT_FUJI', 'outFuji', 'outUtil', 'OUT_UT', 'OUT_ISO']),
    n = (...a) => OUT_UT[outUtil(...a)][0];
  assert.equal(n(22, '三島市', 138.9, 35.1), '東京電力');
  assert.equal(n(22, '静岡清水区', 138.5, 35.0), '中部電力');
  assert.equal(n(22, '富士市', 138.68, 35.16), '東京電力');
  assert.equal(n(22, '富士市', 138.6, 35.14), '中部電力', '旧富士川町は富士川の西側');
  assert.equal(n(22, '富士宮市', 138.62, 35.22), '東京電力');
  assert.equal(n(18, '小浜市', 135.75, 35.47), '関西電力');
  assert.equal(n(28, '赤穂市', 134.34, 34.74), '中国電力');
  assert.equal(n(28, '赤穂市', 134.4, 34.75), '関西電力');
  assert.equal(n(18, '敦賀市', 136.08, 35.64), '北陸電力');
  assert.equal(n(24, '熊野市', 136.02, 33.92), '関西電力');
  assert.equal(n(24, '熊野市', 136.16, 33.95), '中部電力');
  assert.equal(n(21, '飛騨市', 137.3, 36.33), '北陸電力');
  assert.equal(n(21, '飛騨市', 137.18, 36.24), '中部電力');
  assert.equal(n(21, '関ケ原町', 136.43, 35.35), '関西電力');
  assert.equal(n(38, '今治市', 132.94, 34.142), '四国電力', '今治の本土の北の端');
  assert.equal(n(38, '今治市', 133.0, 34.2), '中国電力');
  assert.equal(n(38, '今治市', 132.98, 34.05), '四国電力');
  assert.equal(n(37, '小豆島町', 134.29, 34.49), '中国電力');
  for (let p = 1; p <= 47; p++) assert.ok(OUT_UT[outUtil(p, 'x市', 137, 35)], `県${p}`);
  assert.ok(OUT_ISO.test('佐渡市') && !OUT_ISO.test('淡路市'));
});
test('電力不足：不足が余力の8%以内なら停電なし。東日本は止まった割合に応じて切り離し、北海道は不足が大きいと全域停電', () => {
  const { outShed, OUT_UT } = load(['OUT_UT', 'OUT_BLK', 'outShed']),
    lost = o => OUT_UT.map((u, i) => o[i] || 0);
  assert.ok(outShed(lost({})).r.every(v => v === 0));
  assert.ok(outShed(lost({ 2: 100 })).r.every(v => v === 0));
  /* 2022年：東日本で約650万kWが停止 */
  const a = outShed(lost({ 1: 350, 2: 300 }));
  assert.ok(a.r[2] > 0.02 && a.r[2] < 0.12, `東京 ${a.r[2]}`);
  assert.equal(a.r[5], 0, '周波数の違う関西には及ばない');
  assert.deepEqual(Array.from(a.bk), [false, false, false, false]);
  /* 2018年の北海道：苫東厚真（165万kW）が停止 */
  assert.equal(outShed(lost({ 0: 140 })).bk[0], true);
  assert.equal(outShed(lost({ 0: 70 })).bk[0], false);
  assert.ok(outShed(lost({ 2: 9999 })).r[2] <= 0.9);
});
test('停電の区画：どの格子も1つの区間に入り、区画は電力の管轄をまたがない', () => {
  const W = 40,
    H = 40,
    NC = W * H,
    lon = new Float32Array(NC),
    lat = new Float32Array(NC),
    city = new Int16Array(NC),
    pref = new Uint8Array(NC),
    CITIES = [
      { name: '三島市', lon: 138.25, lat: 35.75, area: 0 },
      { name: '静岡清水区', lon: 138.75, lat: 35.75, area: 0 },
      { name: '吉田町', lon: 138.25, lat: 35.45, area: 0 },
      { name: '佐渡市', lon: 138.75, lat: 35.45, area: 1 }
    ],
    yM = 36 - 20 * 0.0166667,
    yB = 36 - 40 * 0.0166667,
    ft = (id, r) => ({ properties: { id }, geometry: { type: 'Polygon', coordinates: [r] } }),
    PREF = { features: [ft(22, [[138, 36], [139, 36], [139, yM], [138.5, yM], [138.5, yB], [138, yB], [138, 36]]), ft(15, [[138.5, yM], [139, yM], [139, yB], [138.5, yB], [138.5, yM]])] };
  for (let i = 0; i < NC; i++) {
    const x = i % W,
      y = (i / W) | 0;
    lon[i] = 138 + (x + 0.5) * 0.025;
    lat[i] = 36 - (y + 0.5) * 0.0166667;
    city[i] = (x < 20 ? 0 : 1) + (y < 20 ? 0 : 2);
    pref[i] = city[i] === 3 ? 15 : 22;
  }
  /* 県境の格子が、隣の県の市区町村に入っている（地盤の格子のデータにあるずれ） */
  const bad = 25 * W + 20;
  city[bad] = 2;
  pref[bad] = 22;
  const { outZonesG } = load(['OUT_ISO', 'OUT_FUJI', 'outFuji', 'outUtil', 'outR', 'outPrefIn', 'outZonesG'], {
      NC, CITIES, AREAS: [{ pref: 22 }, { pref: 15 }], PREF, outZ: null, outCell: () => Int32Array.from({ length: NC }, (_, i) => i), cellPix: Int32Array.from({ length: NC }, (_, i) => i), cellLon: lon, cellLat: lat, cellCity: city, cellPref: pref, cellArv: new Float32Array(NC).fill(1.2),
      G: { lon0: 138, lat1: 36, dx: 0.025, dy: 0.0166667, w: W, h: H }, jobLate: () => false
    }),
    g = outZonesG();
  let r = g.next();
  while (!r.done) r = g.next();
  const Z = r.value,
    seen = new Uint8Array(NC);
  assert.equal(Z.secO[Z.nq], NC);
  for (let s = 0; s < Z.ns; s++)
    for (let f = Z.subF[s]; f < Z.subF[s + 1]; f++) {
      assert.equal(Z.feedS[f], s);
      assert.ok(Z.feedQ[f + 1] - Z.feedQ[f] >= 1 && Z.feedQ[f + 1] - Z.feedQ[f] <= 3);
      for (let j = Z.feedQ[f]; j < Z.feedQ[f + 1]; j++) {
        assert.equal(Z.subS[j], s);
        for (let x = Z.secO[j]; x < Z.secO[j + 1]; x++) {
          const i = Z.secI[x];
          seen[i]++;
          assert.equal(Z.cQ[i], j);
          assert.equal(Z.cu[i], Z.subU[s]);
        }
      }
    }
  assert.ok(seen.every(v => v === 1));
  assert.equal(Z.cp[bad], 15, '県境の格子は、地図の県境で決めた県になる');
  assert.equal(Z.cu[bad], 103);
  assert.deepEqual([...new Set(Z.cu)].sort((a, b) => a - b), [2, 3, 103], '東京・中部・離島（佐渡）');
});
test('実際の停電に合わせる過去の地震：プリセットと「複数の地震」の本震に合い、割合は0〜1', () => {
  const { outReal, OUT_REAL } = load(['OUT_REAL', 'outReal']);
  for (const q of [{ lon: 141.62, lat: 37.7, M: 7.4 }, { lon: 141.622, lat: 37.697, M: 7.4 }, { lon: 142.86, lat: 38.103, M: 9 }, { lon: 144.08, lat: 41.78, M: 8 }, { lon: 137.27, lat: 37.495, M: 7.6 }])
    assert.ok(outReal(q), JSON.stringify(q));
  assert.equal(outReal({ lon: 139.85, lat: 35.68, M: 7.3 }), null);
  for (const r of OUT_REAL) for (const o of [r.p, r.u, r.city]) if (o) for (const v of Object.values(o)) assert.ok(v >= 0 && v <= 1);
});

/* 転倒防止対策の組み合わせ（Version 323） */
test('転倒防止対策：番号と表示の順が合い、1番は以前の「あり」、徹底はほかの全部の対策を含む', () => {
  const { FXL } = load(['FXL']),
    m = pick('FXL').match(/FXORD = \[([\d, ]+)\]/);
  assert.deepEqual(m[1].split(',').map(Number).sort(), Array.from(FXL.keys()));
  assert.equal(FXL[0].f, undefined);
  assert.deepEqual(Object.keys(FXL[1].f).sort(), ['belt', 'gel', 'latch', 'rod', 'sheet']);
  for (const x of FXL.slice(1)) for (const k of Object.keys(x.f)) assert.ok(FXL[6].f[k], k);
});

/* 津波の波の現れ方（Version 326） */
test('津波の波：破壊が届くまでは出ず、届いてから20秒で全部出る', () => {
  const { wvRuptK } = load(['VR', 'WV_RISE', 'wvRuptK']);
  assert.equal(wvRuptK(0, 0), 0);
  assert.equal(wvRuptK(0, 20), 1);
  for (const d of [50, 200, 350]) {
    assert.equal(wvRuptK(d, d / 2.6), 0);
    assert.ok(Math.abs(wvRuptK(d, d / 2.6 + 10) - 0.5) < 1e-9);
    assert.equal(wvRuptK(d, d / 2.6 + 20.001), 1);
  }
});

/* 揺れのばらつきと観測点の癖（Version 321） */
test('ばらつき：地震の場所が変わると模様も変わり、いつも強く出る場所がない。規模では変わらない', () => {
  const cfg = { sigma: 0.45, seed: 1 };
  const { noiseAt, noiseK } = load(['hash2', 'vnoise', 'noiseK', 'noiseAt'], { cfg });
  const N = 400;
  for (const [lon, lat] of [[139.76, 35.64], [139.88, 35.69], [135.5, 34.69], [141.35, 43.06]]) {
    let m = 0,
      v = 0;
    for (let i = 0; i < N; i++) {
      const x = noiseAt(lon, lat, noiseK({ lon: 135 + (i % 20) * 0.37, lat: 33 + Math.floor(i / 20) * 0.29 }));
      m += x / N;
      v += (x * x) / N;
    }
    assert.ok(Math.abs(m) < 0.12, `平均 ${m}`);
    assert.ok(Math.sqrt(v) > 0.35 && Math.sqrt(v) < 0.65, `標準偏差 ${Math.sqrt(v)}`);
  }
  assert.equal(noiseK({ lon: 140, lat: 36, M: 5 }), noiseK({ lon: 140, lat: 36, M: 8 }));
});
test('観測点の癖：番号が続く観測点が同じ値に固まらない', () => {
  /* STT は中に「;」のある関数なので、load ではなく元のコードから宣言の終わりまでを取り出す */
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    i = html.indexOf('\n  const STT_SIG = '),
    STT = new Function(html.slice(i, html.indexOf('\n  };\n', i) + 6) + 'return STT;')();
  const v = Array.from(STT(Array.from({ length: 1000 }, (_, i) => ['TKY' + String(i).padStart(3, '0'), '', 0, 0, 0]), 1));
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  let c = 0;
  for (let i = 1; i < v.length; i++) c += v[i] * v[i - 1];
  const vr = mean(v.map(x => x * x));
  assert.ok(Math.abs(mean(v)) < 0.03 && Math.abs(Math.sqrt(vr) - 0.2) < 0.03);
  assert.ok(Math.abs(c / (v.length - 1) / vr) < 0.12, '隣どうしの相関');
});

/* ---------- 過去の地震・想定の一覧（Version 303） ---------- */
test('過去の地震・シナリオの名前は、1行の左（名前）と右（規模・内容）に分けられる', () => {
  const { PRESETS } = load(['PRESETS']);
  const re = /^(.*?)(?: ((?:(?:想定|\d{4}年) )?M[\d.]+)|（(.*)）)$/;
  assert.equal(PRESETS.length, 13);
  for (const [n, q] of PRESETS) assert.match(n.match(re)[2], new RegExp('^(想定|(?:19|20)\\d\\d年) M' + q.M.toFixed(1).replace('.', '\\.') + '$'), n);
  assert.deepEqual(Array.from(PRESETS.filter(x => x[2]), x => x[0]), ['首都直下地震 想定 M7.3', '南海トラフ地震 想定 M9.1', '日本海溝の巨大地震 想定 M9.1', '千島海溝の巨大地震 想定 M9.3', '能登半島地震（本震） 2024年 M7.6', '福島県沖 2022年 M7.4', '東日本大震災（本震） 2011年 M9.0', '十勝沖地震 2003年 M8.0', '阪神・淡路大震災 1995年 M7.3', '関東大震災（本震） 1923年 M7.9']);
  /* 並び：想定が先、過去の地震は新しい順（Version 354） */
  const y = Array.from(PRESETS, x => (x[0].includes(' 想定 ') ? 9999 : +x[0].match(/(\d{4})年/)[1]));
  assert.deepEqual(y, [...y].sort((a, b) => b - a));
  assert.equal(y.filter(v => v === 9999).length, 4);
});
/* ---------- 5.3 津波の波（水の動きの式。Version 304） ---------- */
/* 深さ1000mの四角い海（80×60格子、1格子0.1度）。wall の列（細かい格子の番号）を陸にする */
function sweTank(wall, wasm) {
  const S = load(['sweGrid', 'sweMem', 'sweArrOf', 'sweState', 'sweRun', 'sweStep'], { WebAssembly });
  const W = 80,
    H = 60,
    K = 2,
    face = new Uint8Array(W * H * K * K).fill((3 << 6) | (7 << 3) | 7),
    sea0 = new Uint8Array(W * H).fill(1);
  if (wall != null) for (let r = 0; r < H * K; r++) face[r * W * K + wall] = 0;
  const g = S.sweGrid({ W, H, d0: 0.1, lat0: 33, dep0: new Float32Array(W * H).fill(1000), face, sea0, K, LV: 0.02, wasm });
  /* 南北に長い、幅4格子・高さ1mの盛り上がり（東西へ進む波になる） */
  const U = { r0: 0, c0: 34, w: 4, h: H, a: new Float32Array(4 * H).fill(1) };
  return { S, g, s: S.sweState(g, U) };
}
test('津波の波：深さ1000mの海を約99m/秒で進む', () => {
  const { S, g, s } = sweTank();
  const r = 60,
    c = 100,
    X = [];
  for (let k = 0; k * g.dt <= 1500; k++) {
    X.push(s.e[r * g.w + c]);
    S.sweStep(g, s, 1);
  }
  /* 山の頂上は、盛り上がりの中心（列72）から列100までの距離÷速さで来る */
  const i = X.indexOf(Math.max(...X)),
    km = (100.5 - 72) * 0.05 * 111.19 * Math.cos((36 * Math.PI) / 180);
  near((km * 1000) / (i * g.dt), Math.sqrt(9.8 * 1000), 8, '波の速さ');
  near(Math.max(...X), 0.5, 0.08, '左右に分かれるので高さは半分');
});
test('津波の波：広がっても水の量は変わらない', () => {
  const { S, g } = sweTank(),
    s = S.sweState(g, { r0: 28, c0: 38, w: 4, h: 4, a: new Float32Array(16).fill(1) });
  const vol = () => {
    let v = 0;
    for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) v += (s.e[r * g.w + c] / g.ia[r * g.w + c]) * Math.cos(((g.lat0 + (r + 0.5) * g.d) * Math.PI) / 180);
    return v;
  };
  const v0 = vol();
  for (let k = 0; k * g.dt <= 900; k++) S.sweStep(g, s, 1);
  near(vol() / v0, 1, 0.005, '水の量');
});
test('津波の波：陸は通り抜けず、岸で跳ね返って高くなる', () => {
  const a = sweTank(90),
    b = sweTank();
  let hi = 0,
    hi0 = 0,
    ref = 0,
    ref0 = 0;
  const at = (t, c) => t.s.e[60 * t.g.w + c];
  for (let k = 0; k * a.g.dt <= 1500; k++) {
    a.S.sweStep(a.g, a.s, 1);
    b.S.sweStep(b.g, b.s, 1);
    hi = Math.max(hi, at(a, 89));
    hi0 = Math.max(hi0, at(b, 89));
    if (k * a.g.dt > 1100) {
      ref = Math.max(ref, at(a, 80));
      ref0 = Math.max(ref0, at(b, 80));
    }
  }
  for (let r = 0; r < a.g.h; r++) for (let c = 90; c < a.g.w; c++) assert.equal(a.s.e[r * a.g.w + c], 0);
  near(hi / hi0, 2, 0.3, '岸では約2倍');
  assert.ok(ref > 0.35 && ref0 < 0.15, `跳ね返った波が戻る（岸あり ${ref}、なし ${ref0}）`);
});
/* 1刻みの計算の WebAssembly 版（SWE_WASM） */
const sweWasm = () => Buffer.from(require('./load.js').pick('SWE_WASM').match(/'([^']+)'/)[1], 'base64');
test('津波の波：WebAssembly 版は JavaScript 版と同じ結果（Version 305）', () => {
  const a = sweTank(90),
    b = sweTank(90, sweWasm());
  assert.ok(!a.g.step && b.g.step, 'WebAssembly が動く');
  for (let k = 0; k < 40; k++) {
    a.S.sweStep(a.g, a.s, 3);
    b.S.sweStep(b.g, b.s, 3);
  }
  let m = 0,
    d = 0;
  for (let i = 0; i < a.g.N; i++) {
    m = Math.max(m, Math.abs(a.s.e[i]));
    d = Math.max(d, Math.abs(a.s.e[i] - b.s.e[i]));
  }
  assert.ok(m > 0.3 && d < 1e-5, `高さ ${m}、差 ${d}`);
});
test('sweQ：表から引いても、asinh の式の四捨五入と同じ段になる（Version 305）', () => {
  const { sweQ } = load(['sweQ']),
    q = sweQ(0.02, 40),
    k = 127 / Math.asinh(40 / 0.02);
  for (let i = 0; i < 20000; i++) {
    const z = Math.fround((i & 1 ? -1 : 1) * 10 ** (-5 + (i / 20000) * 7));
    const want = Math.min(127, Math.round(k * Math.asinh(Math.abs(z) / 0.02)));
    assert.equal(Math.abs(q(z)), want, '高さ ' + z);
    if (want) assert.equal(Math.sign(q(z)), Math.sign(z));
  }
  assert.equal(q(0), 0);
});
test('第1波：最大の7%か3cm、海底が上下した所ではその25%（20cmまで）を超えた時刻', () => {
  const { sweArr } = load(['sweArr']);
  const nk = 41,
    X = new Float32Array(nk * 3);
  for (let k = 0; k < nk; k++) {
    X[k * 3] = k < 10 ? 0 : (k - 10) * 0.1;
    /* 0.7m下がった海岸：15cmだけゆっくり戻り、20番目から大きく上がる */
    X[k * 3 + 1] = -0.7 + (k < 20 ? Math.min(0.15, k * 0.015) : 0.15 + (k - 20) * 0.1);
    X[k * 3 + 2] = k * 0.0005;
  }
  /* X は海岸の上下を引いた高さ、4つ目は海岸の上下（m）。点2は観測点として渡す */
  for (let k = 0; k < nk; k++) X[k * 3 + 1] += 0.7;
  const { A, Z, M, F, R, E, nE } = sweArr(X, 3, nk, [0, -0.7, 0], 0);
  assert.ok(A[0] >= 10 * 30 && A[0] <= 13 * 30, '普通の海岸 ' + A[0]);
  assert.ok(A[1] >= 20 * 30 && A[1] <= 22 * 30, '沈んだ海岸 ' + A[1]);
  assert.equal(A[2], -1);
  assert.equal(Z[0], 1);
  /* いちばん高い海面・第1波の高さ・観測点の「それまでの最高」の並び・20分ごとの大きさ（Version 364） */
  near(M[0], 3, 1e-5);
  near(F[0], 3, 1e-5);
  assert.deepEqual([R[0].k[0], R[0].k.length], [11, 30]);
  near(R[0].v[29], 3, 1e-5);
  assert.equal(nE, 2);
  near(E[0], 2.9, 1e-5);
  near(E[1], 3, 1e-5);
});
test('津波の波の Worker：SWE_FN の関数だけで動く', () => {
  const vm = require('node:vm'),
    { pick } = require('./load.js'),
    out = [];
  const names = pick('SWE_FN').match(/\[([^\]]*)\]/)[1].split(',').map(s => s.trim());
  const ctx = vm.createContext({ Math, Date, Float32Array, Float64Array, Int8Array, Uint8Array, Int32Array, ArrayBuffer, WebAssembly, postMessage: d => out.push(d), setTimeout: f => f() });
  vm.runInContext("'use strict';\n" + names.map(pick).join('\n') + '\n(' + pick('sweWkMain') + ')();', ctx);
  const W = 60,
    H = 60,
    N = W * H;
  ctx.onmessage({ data: { init: { W, H, d0: 0.1, lat0: 33, dep0: new Float32Array(N).fill(1000), face: new Uint8Array(N * 4).fill(255), sea0: new Uint8Array(N).fill(1), K: 2, LV: 0.02, wasm: sweWasm(), pt: { pi: Int32Array.from([60 * 120 + 60, 60 * 120 + 75, -1]), pb: Int8Array.from([-1, -1, -1]), i0: 2 } } } });
  assert.ok(out[0].ready && out[0].wasm);
  ctx.onmessage({
    data: { id: 1, tMax: 1800, DT: 90, MX: 40, L2: 0.02, T2: 900, evs: [{ t0: 0, U: { r0: 28, c0: 28, w: 4, h: 4, a: new Float32Array(16).fill(1) }, q: { lon: 122, lat: 36, VR: 2.6 } }] }
  });
  assert.ok(!out.some(d => d.err), String((out.find(d => d.err) || {}).err));
  const q = out.filter(d => d.q).flatMap(d => d.q),
    arr = out.find(d => d.arr).arr[0];
  assert.equal(q.length, 21);
  assert.ok(q[0].some(v => v > 0), '初めの形');
  assert.ok(arr.A[1] > 0 && arr.A[1] < 1200, '到達 ' + arr.A[1]);
  assert.equal(arr.A[2], -1);
  /* 続き（Version 377）：頼んだ時刻まで、90秒ごと（T2 より先は1つおき）の詰めた形を返す。頼むたびに続きから */
  out.length = 0;
  ctx.onmessage({ data: { more: 1, to: 2700 } });
  ctx.onmessage({ data: { more: 1, to: 3600 } });
  ctx.onmessage({ data: { more: 2, to: 9000 } });
  assert.ok(!out.some(d => d.err));
  const lq = out.filter(d => d.lq).flatMap(d => d.lq),
    { sweDec } = load(['sweDec']),
    T = Int8Array.from({ length: 256 }, (_, i) => i - 128);
  assert.equal(out[out.length - 1].t, 3600);
  assert.deepEqual(lq.map(a => (a ? 1 : 0)), Array.from({ length: 20 }, (_, i) => ((i + 1) * 90 > 900 && (i + 1) & 1 ? 0 : 1)));
  const z = sweDec(lq[0], q[20].length, T);
  assert.equal(z.length, N);
  /* 細かさ（L2＝LV と同じ値にした）が同じなので、続きの最初の形は前の最後の形とあまり変わらない */
  assert.ok(z.reduce((s, v, i) => s + Math.abs(v - q[20][i]), 0) < 0.8 * (z.reduce((s, v) => s + Math.abs(v), 0) + q[20].reduce((s, v) => s + Math.abs(v), 0)));
});
test('sweArr：最大が6cmに満たない波は、時刻だけで向きははっきりしない（0）', () => {
  const nk = 60,
    X = new Float32Array(nk * 2);
  for (let k = 0; k < nk; k++) {
    X[k * 2] = Math.min(0.05, Math.max(0, k - 10) * 0.01);
    X[k * 2 + 1] = -Math.min(0.5, Math.max(0, k - 10) * 0.1);
  }
  const { A, Z } = load(['sweArr']).sweArr(X, 2, nk, [0, 0], 2);
  assert.ok(A[0] > 0);
  assert.equal(Z[0], 0);
  assert.equal(Z[1], -1);
});
test('sweArr：第1波の3cmは検潮所の高さで測る（水深80mの格子では1.5cm。沖合の観測点はその場の3cm）', () => {
  const nk = 60,
    X = new Float32Array(nk * 3);
  /* 1分に2mmずつ上がる波。3点とも同じ */
  for (let k = 0; k < nk; k++) for (let i = 0; i < 3; i++) X[k * 3 + i] = Math.max(0, k - 10) * 0.002;
  const { A } = load(['sweArr']).sweArr(X, 3, nk, [0, 0, 0], 0, 2, [5, 80, 80]);
  near(A[0], 30 * (10 + 15), 1);
  near(A[1], 30 * (10 + 7.5), 1);
  near(A[2], 30 * (10 + 15), 1);
});
test('sweArr：ゆっくり動くだけの海面（15分で3cm未満）は第1波と数えず、その後の速い変化を到達とする', () => {
  const nk = 200,
    X = new Float32Array(nk * 2);
  for (let k = 0; k < nk; k++) {
    /* 点0：60分かけて6cm下がり、100番目から1分に2cmずつ上がる。点1：同じ下がり方だけ */
    const d = -0.06 * Math.min(1, k / 120);
    X[k * 2] = d + Math.max(0, k - 100) * 0.01;
    X[k * 2 + 1] = d;
  }
  const { A, Z } = load(['sweArr']).sweArr(X, 2, nk, [0, 0], 2);
  assert.ok(A[0] > 100 * 30 && A[0] < 115 * 30, '到達 ' + A[0]);
  assert.equal(Z[0], 1);
  assert.equal(A[1], -1);
});
test('meshInv：面の点を使い回しても、毎回すべての点を調べたときと同じ位置になる', () => {
  const { meshInv } = load(['meshInv']);
  let n = 0;
  const mk = () => ({
    s0: -60, s1: 90, w0: -30, w1: 50,
    at(s, w, o) {
      n++;
      o[0] = s;
      o[1] = w * 0.9 + s * s * 0.002;
      o[2] = 20 + w * 0.4 + Math.sin(s / 30) * 5;
    }
  });
  const M = mk();
  for (const [S, U, z] of [[0, 0, null], [40, 20, 30], [-55, -25, 8], [120, 70, 45], [10, -12, 15]]) assert.deepEqual(meshInv(M, S, U, z), meshInv(mk(), S, U, z));
  assert.equal(n, 81 * 25 * 6);
});
test('公表されている断層の値：地震モーメントが論文の値と合う', () => {
  const { FLT_2011, FLT_2003 } = load(['FLT_2011', 'FLT_2003']);
  const mo = (F, mu) => F.reduce((s, f) => s + f[4] * f[5] * 1e6 * f[9] * mu, 0);
  /* Satake ほか（2013）：4.2×10^22 N·m（剛性率 40 GPa）、Mw 9.0 */
  near(mo(FLT_2011, 4e10) / 1e22, 4.2, 0.1);
  /* Tanioka ほか（2004）：1.0×10^21 N·m（剛性率 65 GPa）、Mw 8.0 */
  near(mo(FLT_2003, 6.5e10) / 1e21, 1.0, 0.05);
  for (const f of [...FLT_2011, ...FLT_2003]) assert.ok(f.length === 10 && f.every(Number.isFinite) && f[0] % 30 === 0, String(f));
});
test('sweFlt：小断層の海底の上下は okadaUz と同じで、時刻ごとに分かれる。遠くの表（U）と近くの表（N・箱の B）の合計で表す（Version 367）', () => {
  const { sweFlt, okadaUz } = load(['sweFlt', 'sweHw', 'sweGrad', 'sweKaj', 'okadaC', 'okadaH', 'okadaUz']);
  const W = 60,
    H = 50,
    w = W * 2,
    h = H * 2,
    /* 水深0：海面の形へのならし（Kajiura）は効かない */
    mk = (w, h) => ({ w, h, N: w * h, face: new Uint8Array(w * h).fill(1), dep: new Float32Array(w * h) }),
    bx = { ...mk(4 * 10 + 8, 4 * 10 + 4), c0: 40, r0: 40, cw: 10, ch: 10, K: 4 },
    g = { W, H, ...mk(w, h), sea0: new Uint8Array(W * H).fill(1), K: 2, d: 0.05, lat0: 36, box: [bx] };
  const f = [30, 121, 38, 5, 50, 40, 0, 15, 90, 2],
    R = sweFlt(g, [f, [0, 121, 38, 5, 50, 40, 0, 15, 90, 1]]);
  assert.deepEqual(Array.from(R, r => r.t), [0, 30]);
  const sd = Math.sin((15 * Math.PI) / 180),
    cd = Math.cos((15 * Math.PI) / 180),
    /* 走向0度：走向の向き＝北。okadaUz の原点は断層の下端の真上で、2つ目の座標は上端の側へ正 */
    want = (lo, la) => {
      const x = (lo - 121) * 111.32 * Math.cos((38 * Math.PI) / 180),
        y = (la - 38) * 110.57;
      return okadaUz(y, 40 * cd - x, 50, 40, sd, cd, 5 + 40 * sd, 0, 2);
    },
    at = (R, c, r) => {
      const { U, N } = R,
        i = c - U.c0,
        j = r - U.r0;
      let s = i >= 0 && j >= 0 && i < U.w && j < U.h ? U.a[j * U.w + i] : 0;
      for (const n of [r * 2 * w + c * 2, r * 2 * w + c * 2 + 1, (r * 2 + 1) * w + c * 2, (r * 2 + 1) * w + c * 2 + 1]) s += N.a[n] / 4;
      return s;
    };
  /* 断層の真上・20〜40km（混ざる所）・40kmより遠く */
  for (const [c, r] of [[22, 22], [18, 21], [14, 22], [30, 25], [33, 25], [45, 30]]) {
    const v = at(R[1], c, r);
    near(v, want(119 + (c + 0.5) * 0.1, 36 + (r + 0.5) * 0.1), 0.012, `${c},${r}`);
    near(v, 2 * at(R[0], c, r), 1e-4);
  }
  /* 箱の中の点は、その格子の点の値そのもの（20kmより近い所） */
  const st = 0.0125,
    c = 12,
    r = 10,
    lo = 119 + 40 * 0.05 - 4 * st + (c + 0.5) * st,
    la = 36 + 40 * 0.05 - 2 * st + (r + 0.5) * st;
  near(R[1].B[0].a[r * bx.w + c], want(lo, la), 1e-4);
});
test('sweKaj：短い波を水深に合わせてならす。体積は変わらず、水深0では何もしない（Version 367）', () => {
  const { sweKaj } = load(['sweKaj']);
  const w = 41,
    h = 41,
    a = new Float32Array(w * h),
    g = { w, h, face: new Uint8Array(w * h).fill(1), dep: new Float32Array(w * h) };
  const A = () => ({ a, c0: 20, c1: 20, r0: 20, r1: 20 });
  a[20 * w + 20] = 1;
  sweKaj(g, A(), 1.4);
  assert.equal(a[20 * w + 20], 1);
  g.dep.fill(1500);
  sweKaj(g, A(), 1.4);
  let s = 0,
    v = 0;
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      s += a[r * w + c];
      v += a[r * w + c] * ((c - 20) * 1.4) ** 2;
    }
  near(s, 1, 1e-5);
  /* 広がりの2乗は水深の2乗だけ増える */
  near(v, 1.5 ** 2, 0.01);
  assert.ok(a.every(x => x >= 0));
});
test('海底地すべり：過去の2つの地震だけに当たり、動いた分だけ下がって上がる（体積の合計は0）（Version 367）', () => {
  const { sweSld, sldDb, presetQ, PRESETS, SLD_1923 } = load(['PRESETS', 'presetQ', 'SLD_1923', 'sldDb', 'sweSld']);
  assert.equal(sldDb(presetQ('関東大震災')), SLD_1923);
  assert.equal(sldDb(presetQ('能登半島地震')).length, 2);
  assert.equal(PRESETS.filter(p => sldDb(p.length ? presetQ(p[0]) : p)).length, 2);
  assert.equal(sldDb({ lon: 139.2, lat: 35.1, M: 7.9 }), null);
  const w = 120,
    h = 100,
    d = 0.0125,
    g = { d, lat0: 35, w, h, face: new Uint8Array(w * h).fill(1) },
    S = { e: new Float64Array(w * h), b: [], r0: 1e9, r1: -1, c0: 1e9, c1: -1 },
    H = { ...SLD_1923[0], lon: 119.7, lat: 35.6 };
  for (let t = 0; t < 200; t += 5) sweSld(g, S, H, t, t + 5);
  let s = 0,
    up = 0,
    x = 0;
  const kx = 111320 * Math.cos((35.6 * Math.PI) / 180),
    A = d * kx * d * 110570;
  S.e.forEach((v, n) => {
    s += v;
    up += Math.max(0, v);
    x += v * ((n % w) + 0.5) * d;
  });
  assert.ok(up > 0.1);
  near(s / up, 0, 0.02);
  /* 東北東（75度）へ、体積×動いた距離だけ重心が動く */
  near((x * A * kx) / (0.3508 * H.b * H.w * H.T * H.mx * Math.sin((75 * Math.PI) / 180)), 1, 0.05);
  assert.ok(S.r1 > S.r0 && S.c1 > S.c0);
});
/* ---- Version 368：曲がった・折れた断層、細かいむら、水平の動き ---- */
const F368 = ['slabZ', 'slabAz', 'SLAB', 'segMesh', 'fltMesh', 'meshPts', 'meshX', 'meshInv', 'geo', 'metrics', 'sRange', 'rupOf', 'qRnd', 'strRnd', 'fwrOf', 'fLen', 'faultLen', 'dipOf', 'DIP', 'DIP_RND', 'cornerF', 'vP', 'vS', 'vFar', 'VF_D', 'clamp01', 'DIR_A', 'D2R', 'VR', 'PRESETS', 'presetQ', 'FLT_2024', 'SEG_DB'],
  load368 = (more, g) => load([...new Set([...F368, ...(more || [])])], { cfg: { seed: 5 }, atob, ...(g || {}) });
test('プレートの面（slabZ・slabAz）：仙台の下は約70km、海溝の近くは浅く、走向は海溝とほぼ平行', () => {
  const { slabZ, slabAz } = load368();
  near(slabZ(0, 140.9, 38.3), 70, 4);
  near(slabZ(0, 143.9, 38.1), 8, 2);
  near(slabZ(1, 135.75, 33.45), 16, 3);
  assert.ok(Number.isNaN(slabZ(0, 150, 30)));
  const a = (slabAz(0, 142.3, 38.3) + 360) % 360;
  assert.ok(a > 180 && a < 205, String(a));
  assert.ok((slabAz(1, 135.8, 33.3) + 360) % 360 > 230);
});
test('fltMesh：平らなままの地震は null。プレート境界の大きな地震は面に沿い、震源を通る', () => {
  const { geo, slabZ, presetQ } = load368();
  const q = o => ({ lon: 142.6, lat: 38.5, depth: 28, M: 8, strike: 195, type: 'inter', pre: 0, ...o });
  assert.equal(geo(q({ M: 6.4 })).ms, null);
  assert.equal(geo(q({ dipU: 15 })).ms, null);
  assert.equal(geo(q({ type: 'intra' })).ms, null);
  assert.equal(geo(q({ depth: 60 })).ms, null, '面から離れた震源');
  assert.equal(geo(q({ strike: 290 })).ms, null, '面と向きが違う');
  for (const p of [q(), { ...presetQ('東日本'), pre: 1 }, { ...presetQ('南海トラフ'), pre: 1 }]) {
    const g = geo(p),
      M = g.ms,
      o = [0, 0, 0];
    assert.ok(M);
    M.at(0, 0, o);
    near(o[0], 0, 0.5);
    near(o[1], 0, 0.5);
    near(o[2], p.depth, 0.5);
    /* 震源から離れた所は面の上（1.5km以内） */
    let n = 0;
    for (const s of [0.8 * M.s0, 0.8 * M.s1])
      for (const w of [0.3 * M.w0, 0.4 * M.w1, 0.8 * M.w1]) {
        if (Math.hypot(s, w) < 120) continue;
        M.at(s, w, o);
        const z = slabZ(M.slab, p.lon + (o[0] * g.ux + o[1] * g.uy) / g.kx, p.lat + (o[0] * g.uy - o[1] * g.ux) / 110.57);
        /* 経度の縮め方を震源の緯度でそろえている分、遠くでは少しずれる */
        near(o[2], z, 3, `${p.M} ${s.toFixed(0)},${w.toFixed(0)}`);
        n++;
      }
    if (p.M > 8.5) assert.ok(n >= 3);
  }
});
test('fltMesh：自分で置いた内陸の大きな地震は、震源のある区間は設定の向きのまま、先が折れる。規模を変えても区切りは動かない', () => {
  const { geo } = load368();
  const q = M => ({ lon: 138, lat: 36, depth: 12, M, strike: 30, type: 'crustal', pre: 0, rupU: 'bi' });
  assert.equal(geo(q(6.4)).ms, null);
  const A = geo(q(7.4)).ms,
    B = geo(q(7.8)).ms,
    a = [0, 0, 0],
    b = [0, 0, 0];
  assert.ok(A.T.length >= 3 && B.T.length > A.T.length);
  A.at(3, 0, a);
  assert.deepEqual(a.map(x => Math.round(x * 1e6) / 1e6), [3, 0, 12]);
  let bent = 0;
  for (let s = Math.ceil(A.s0); s <= A.s1; s += 4) {
    A.at(s, 0, a);
    B.at(s, 0, b);
    for (let i = 0; i < 3; i++) near(a[i], b[i], 1e-6);
    bent = Math.max(bent, Math.abs(a[1]));
  }
  assert.ok(bent > 0.5);
  /* 一覧の地震は、調べた断層の並びがある熊本・能登だけ */
  const { geo: G2, presetQ } = load368();
  for (const [n, k] of [['熊本', 2], ['能登', 4]]) assert.equal(G2({ ...presetQ(n), pre: 1 }).ms.T.length, k);
  assert.equal(G2({ ...presetQ('阪神'), pre: 1 }).ms, null);
});
test('fltMesh：熊本の布田川・日奈久の断層の角が、国土地理院の値の位置に来る', () => {
  const { geo, presetQ } = load368();
  const p = { ...presetQ('熊本'), pre: 1 },
    g = geo(p),
    M = g.ms,
    o = M.at(M.s1, M.w0, [0, 0, 0]);
  near(p.lon + (o[0] * g.ux + o[1] * g.uy) / g.kx, 130.996, 0.002);
  near(p.lat + (o[0] * g.uy - o[1] * g.ux) / 110.57, 32.878, 0.002);
  near(o[2], 0.6, 1e-6);
  /* 北西へ傾く */
  const d = M.at(M.s1, M.w1, [0, 0, 0]);
  assert.ok(p.lat + (d[0] * g.uy - d[1] * g.ux) / 110.57 > 32.9 && d[2] > 10);
});
test('metrics：折れた断層の最短距離は、点を細かく調べた値と合う', () => {
  const { geo, metrics } = load368();
  const p = { lon: 138, lat: 36, depth: 12, M: 7.6, strike: 30, type: 'crustal', pre: 0, rupU: 'bi' },
    M = geo(p).ms,
    o = [0, 0, 0];
  for (const [lo, la] of [[138.1, 36.1], [138.6, 36.5], [137.6, 35.6], [139.4, 36.2]]) {
    const m = metrics(p, lo, la);
    let b = 1e9;
    for (let i = 0; i <= 400; i++)
      for (let j = 0; j <= 60; j++) {
        M.at(M.s0 + ((M.s1 - M.s0) * i) / 400, M.w0 + ((M.w1 - M.w0) * j) / 60, o);
        b = Math.min(b, Math.hypot(o[0] - m.s, o[1] - m.u, Math.max(3, o[2])));
      }
    near(m.X, b, 0.35, `${lo},${la}`);
  }
});
test('rupNz：平均0・標準偏差1くらいで、同じ場所は同じ値', () => {
  const { rupNz } = load(['rupNz', 'vnoise', 'hash2', 'strRnd', 'DIP'], { cfg: { seed: 3 } });
  const q = { lon: 140, lat: 36, depth: 10, type: 'crustal' };
  let s = 0,
    v = 0,
    n = 0;
  for (let k = 0; k < 12; k++) {
    const f = rupNz(q, '|' + k);
    for (let i = -20; i < 20; i++)
      for (let j = -3; j < 3; j++) {
        const x = f(i * 3.1, j * 3.3, 0);
        s += x;
        v += x * x;
        n++;
      }
    assert.equal(rupNz(q, '|' + k)(5, 5, 0), f(5, 5, 0));
  }
  near(s / n, 0, 0.1);
  near(v / n, 1, 0.2);
});
test('okadaH：上下は okadaC と同じ。水平は Okada（1985）の表2 case 2 の検算値と合う', () => {
  const { okadaH, okadaC } = load(['okadaH', 'okadaC']);
  const sd = Math.sin((70 * Math.PI) / 180),
    cd = Math.cos((70 * Math.PI) / 180),
    p = 3 * cd + 4 * sd,
    q = 3 * sd - 4 * cd,
    H = [0, 1, 2, 3].map(() => []),
    C = [[2, p], [2, p - 2], [-1, p], [-1, p - 2]];
  C.forEach((c, i) => okadaH(c[0], c[1], q, sd, cd, H[i], 0));
  const u = k => (-1 / (2 * Math.PI)) * (H[0][k] - H[1][k] - H[2][k] + H[3][k]);
  [-8.689e-3, -4.298e-3, -2.747e-3, -4.682e-3, -3.527e-2, -3.564e-2].forEach((w, k) => near(u(k), w, Math.abs(w) * 2e-3, String(k)));
  const o = [];
  okadaC(2, p, q, sd, cd, o, 0);
  near(H[0][2], o[0], 1e-12);
  near(H[0][5], o[1], 1e-12);
});
test('fltPan：地震モーメントが規模と合い、曲がった断層でも小断層がつながる', () => {
  const { fltPan, tsuMu, presetQ } = load368(['fltPan', 'tsuMu', 'aspRects', 'aspRnd', 'aspDb', 'ASP_NANKAI_S', 'ASP_NANKAI_A', 'ASP_DB', 'ASP_SP', 'aspCover', 'rupNz', 'NZ_A', 'vnoise', 'hash2']);
  for (const p of [
    { ...presetQ('南海トラフ'), pre: 1 },
    { ...presetQ('福島県沖'), pre: 1 },
    { lon: 143.2, lat: 39, depth: 18, M: 8, strike: 195, type: 'inter', pre: 0 },
    { lon: 138.8, lat: 39.5, depth: 12, M: 7.6, strike: 25, type: 'crustal', pre: 0 }
  ]) {
    const F = fltPan(p),
      M0 = F.reduce((s, f) => s + f[4] * f[5] * 1e6 * f[9] * tsuMu(p), 0);
    near((Math.log10(M0) - 9.1) / 1.5, p.mw != null ? p.mw : p.M, 1e-6);
    for (const f of F) assert.ok(f.length === 11 && f.every(Number.isFinite) && f[3] >= 0.5 && f[7] > 0 && f[7] <= 90 && f[9] > 0 && f[4] > 3 && f[5] > 1, String(f));
  }
});
test('津波の岩の硬さ（tsuMu）：深いほど硬い。Mw が分かっている地震はその値を使う（Version 367）', () => {
  const { tsuMu } = load(['tsuMu']);
  assert.equal(tsuMu({ type: 'crustal', depth: 10 }), 3e10);
  assert.equal(tsuMu({ type: 'inter', depth: 20 }), 4e10);
  assert.equal(tsuMu({ type: 'intra', depth: 57 }), 6.5e10);
  near(tsuMu({ type: 'inter', depth: 35 }) / 1e10, 5.25, 1e-9);
});
test('海岸の区間への差し込み・海の水深・陸の形のデータが読める長さ', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  for (const n of ['SEA_DEP', 'SEA_FACE']) {
    const m = html.match(new RegExp(n + "\\s*=\\s*'([A-Za-z0-9+/=]+)'"));
    assert.ok(m, n);
    const b = Buffer.from(m[1], 'base64');
    assert.equal(b.toString('latin1', 1, 4), 'PNG');
    const w = b.readUInt32BE(16),
      h = b.readUInt32BE(20);
    assert.deepEqual([w, h], n === 'SEA_DEP' ? [380, 320] : [760, 640]);
  }
});
test('裏の計算の見張り（wkWatch）：返事が無いまま続いたときだけ、あきらめて切り替える（Version 309）', () => {
  const run = (msgs, hidden, n) => {
    const q = [];
    let seen = 0,
      failed = 0,
      live = true;
    const doc = { hidden: false },
      { wkWatch } = load(['wkWatch'], { document: doc, setTimeout: f => q.push(f) });
    wkWatch(() => live, () => seen, n, () => {
      failed++;
      live = false;
    });
    let i = 0;
    for (; i < 20 && q.length; i++) {
      if (msgs(i)) seen++;
      doc.hidden = hidden(i);
      q.shift()();
    }
    return { failed, i };
  };
  const no = () => false,
    yes = () => true;
  assert.deepEqual(run(no, no, 3), { failed: 1, i: 3 }); /* 返事なし：3回目で切り替える */
  assert.deepEqual(run(yes, no, 3), { failed: 0, i: 20 }); /* 返事が続く間は待つ */
  assert.deepEqual(run(no, yes, 3), { failed: 0, i: 20 }); /* 画面を裏にしている間は数えない */
  assert.deepEqual(run(i => i === 1, no, 3), { failed: 1, i: 5 }); /* 途中で止まった */
});

/* ---------- 表示 ---------- */
test('fmtLL：南半球は南緯、東経180度より東は西経', () => {
  const { fmtLL } = load(['fmtLL']);
  assert.equal(fmtLL(139.75, 35.68), '北緯35.7度　東経139.8度');
  assert.equal(fmtLL(184.5, -19.8), '南緯19.8度　西経175.5度');
  assert.equal(fmtLL(180, 0), '北緯0.0度　東経180.0度');
});
test('stSettleT：この時刻より後は観測点の色が変わらない', () => {
  const colour = v => (v < -5 ? 'なし' : Math.max(-20, Math.min(140, Math.round(v * 20))));
  for (const rt of ['max', 'now'])
    for (const I of [-6, -3, 0, 3.2, 6.8])
      for (const dur of [2, 12, 60, 240]) {
        const sim = { evs: [{ t0: 30, stI: [I], stTP: [10], stTS: [18], stDur: [dur] }] },
          { rtShake, stSettleT } = load(['rtShake', 'stSettleT', 'SHK'], { cfg: { rt }, sim, ST: [{}], stUse: () => true, cellEv: null }),
          end = stSettleT(),
          at = t => colour(rtShake(I, 40, 48, dur, t, rt === 'max'));
        const from = Math.max(end, I <= -5 ? 60 : 0) + 0.01;
        for (let t = from; t < from + 3000; t += 7) assert.equal(at(t), at(from), `${rt} I${I} 継続${dur} t${t}`);
/* 早すぎない：max は立ち上がりの途中、now は揺れが残っている */
        if (I >= 0 || (I > -5 && rt === 'now')) assert.notEqual(at(end - 0.3), at(from), `${rt} I${I} 継続${dur}：終わりが早すぎない`);
      }
});
/* 室内：割れた器の破片を合わせると、元の器の面積に戻る（Version 312） */
test('fracture：破片を合わせると元の形と同じ面積になる', () => {
  const { fracture } = load(['fracture']);
  /* 半径0.1mの円板（16分割×3段。三角形は2枚ずつの組） */
  const P = [], N = [], U = [];
  const v = (r, a) => { P.push(r * Math.sin(a), 0, r * Math.cos(a)); N.push(0, 1, 0); U.push(0, 0.2); };
  for (let i = 0; i < 16; i++) for (let j = 0; j < 3; j++) {
    const a = (i / 16) * 2 * Math.PI, b = ((i + 1) / 16) * 2 * Math.PI, r = j / 30, q = (j + 1) / 30;
    v(r, a); v(q, a); v(q, b); v(r, a); v(q, b); v(r, b);
  }
  const area = T => { let s = 0; for (let i = 0; i < T.length; i += 9) s += Math.abs((T[i + 3] - T[i]) * (T[i + 8] - T[i + 2]) - (T[i + 5] - T[i + 2]) * (T[i + 6] - T[i])) / 2; return s; };
  const seeds = [[0.05, 0, 0.01], [-0.04, 0, 0.03], [0.01, 0, -0.06], [-0.05, 0, -0.04]];
  for (const clip of [true, false]) {
    const F = fracture([P, N, U], seeds, 0.002, clip);
    assert.ok(F.length >= 3, '3つ以上に割れる');
    const s = F.reduce((a, x) => a + area(x.P), 0);
    assert.ok(Math.abs(s / area(P) - 1) < 1e-4, `面積 ${s} / ${area(P)}`);
  }
});
/* 室内：本が開くときの当たり判定の大きさ。点と辺が箱の角に合う（Version 312） */
test('setHalf：箱の大きさを変えると、点と辺も同じ比で変わる', () => {
  const { setHalf } = load(['boxI', 'setHalf']);
  const b = { m: 0.5, S: [{ t: 0, h: [0.02, 0.12, 0.08] }], P: Float64Array.from([0.02, -0.12, 0.08, -0.02, 0, 0.08]), E: Float64Array.from([0, 0.02, 0.12, -0.08, 0.02, 0.12, 0.08]), iI: [1, 1, 1] };
  setHalf(b, [0.16, 0.12, 0.01]);
  assert.deepEqual(Array.from(b.P, x => +x.toFixed(6)), [0.16, -0.12, 0.01, -0.16, 0, 0.01]);
  assert.deepEqual(Array.from(b.E, x => +x.toFixed(6)), [0, 0.16, 0.12, -0.01, 0.16, 0.12, 0.01]);
  assert.ok(b.iI.every(x => x > 0 && isFinite(x)));
});

/* ---- 外側の海の計算（Version 334）---- */
test('外側の格子への受け渡し：中（0.05度）＋外（0.125度）の波が、全体を1つの格子で解いた波と合う', () => {
  const S = load(['sweGrid', 'sweMem', 'sweArrOf', 'sweState', 'sweRun', 'sweStep', 'sweBand', 'sweBandPrep', 'sweBandGet', 'sweOutAdv', 'sweOutPrep', 'sweOutState'], { WebAssembly }),
    mk = (W, H, d0, lat0, K) => S.sweGrid({ W, H, d0, lat0, dep0: new Float32Array(W * H).fill(4000), face: new Uint8Array(W * H * K * K).fill(255), sea0: new Uint8Array(W * H).fill(1), K, LV: 0.02, wasm: sweWasm(), dtMul: 1 }),
    src = (d, o) => {
      const c0 = Math.floor((17 - o) / d),
        n = Math.ceil(6 / d),
        a = new Float32Array(n * n);
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) a[r * n + c] = 5 * Math.exp(-((o + (c0 + c + 0.5) * d - 20) ** 2 + (o + (c0 + r + 0.5) * d - 20) ** 2) / 2);
      return { c0, r0: c0, w: n, h: n, a };
    },
    gi = mk(120, 120, 0.1, 14, 2),
    go = mk(160, 160, 0.25, 0, 2),
    gr = mk(160, 160, 0.25, 0, 4);
  for (const g of [gi, go, gr]) S.sweMem(g, 1);
  const b = S.sweBand({ w: go.w, h: go.h, d: 0.125, lon0: 0, lat0: 0, face: go.face, iw: 240, ih: 240, id: 0.05, ilon: 14, ilat: 14, K: 2 }),
    bi = S.sweBandPrep(gi, b),
    I = S.sweState(gi, src(0.1, 14)),
    F = S.sweState(gr, src(0.25, 0));
  S.sweOutPrep(go, b);
  let O = null,
    A = null;
  for (let k = 0; k <= 100; k++) {
    if (k) for (const [g, s] of [[gi, I], [gr, F]]) for (let i = 0; i < Math.round(30 / g.dt); i++) S.sweStep(g, s, 1);
    const B = S.sweBandGet(gi, bi, [{ S: I }]);
    if (B && k) S.sweOutAdv(go, (O = O || S.sweOutState(go, b)), b, A || new Int16Array(B.length), B, gi.dt);
    A = B || A;
  }
  /* 50分後。中の波の重みが0の所（帯の外）で比べる */
  let e2 = 0,
    f2 = 0;
  for (let r = 24; r < go.h - 24; r++)
    for (let c = 24; c < go.w - 24; c++) {
      const x = (c + 0.5) * 0.125,
        y = (r + 0.5) * 0.125;
      if (Math.min(x - 14, 26 - x, y - 14, 26 - y) > 1) continue;
      const n = 2 * r * gr.w + 2 * c,
        f = (F.e[n] + F.e[n + 1] + F.e[n + gr.w] + F.e[n + gr.w + 1]) / 4;
      e2 += (O.e[r * go.w + c] - f) ** 2;
      f2 += f * f;
    }
  assert.ok(f2 > 1, '波が外側に届いている');
  assert.ok(Math.sqrt(e2 / f2) < 0.04, '差 ' + Math.sqrt(e2 / f2));
});

test('早送りの時計：計算が必要な時刻に間に合わないときだけ、その直前で待つ（Version 335・336）', () => {
  const mk = (sim, RM = {}, speed = 20, show = true) => load(['HOLD_MAX', 'sweGap', 'simStep'], { sim, speed, RM, SWE_DT: 90, swe: { off: false }, wvShow: () => show }).simStep,
    job = { fin: false };
  let sim = { t: 100, evs: [{ tsJob: job, tsNeed: 101 }] };
  assert.ok(Math.abs(mk(sim)(0.1) - 0.999) < 1e-6);
  sim.t = 90;
  assert.equal(mk(sim)(0.1), 2, '必要な時刻がまだ先なら待たない');
  assert.equal(sim.held, 0, '待ちが終わったら、待った時間を数え直す');
  sim.t = 100;
  job.fin = true;
  assert.equal(mk(sim)(0.1), 2, '計算が済んでいれば待たない');
  /* 1回の待ちは HOLD_MAX 秒まで。発表が過ぎて要らなくなった計算では待たない */
  sim = { t: 100, held: 60.1, evs: [{ tsJob: { fin: false }, tsNeed: 101 }] };
  assert.equal(mk(sim)(0.1), 2);
  sim = { t: 100, evs: [{ tsPre: [{ t: 99, j: { fin: false } }] }] };
  assert.equal(mk(sim)(0.1), 2);
  /* 発表の時刻に着いて計算を待っている間は、時計を進めない */
  sim = { t: 100, waitJ: { fin: false }, evs: [] };
  assert.equal(mk(sim)(0.1), 0);
  assert.equal(mk(sim)(0.1), 2, '次のコマで待ちが頼まれなければ進む');
  /* 揺れを見る地点の波形 */
  sim = { t: 100, evs: [] };
  const RM = { moJob: { fin: false }, moNeed: 101, playing: true, mode: 'sync', visible: true };
  assert.ok(Math.abs(mk(sim, RM)(0.1) - 0.999) < 1e-6);
  RM.playing = false;
  assert.equal(mk(sim, RM)(0.1), 2, '室内の再生をしていなければ待たない');
  Object.assign(RM, { playing: true, visible: false });
  assert.equal(mk(sim, RM)(0.1), 2, '室内が見えていなければ待たず、見えたときに追いつく（Version 371）');
  /* 揺れている間は ×64 まで。300分より先の波の計算が少し遅れているときだけ、その3分前で待つ（Version 377） */
  sim = { t: 100, shakeEnd: 500, evs: [] };
  near(mk(sim, {}, 1024)(0.1), 6.4, 1e-9);
  sim.t = 501;
  near(mk(sim, {}, 1024)(0.1), 102.4, 1e-9);
  sim = { t: 20000, shakeEnd: 500, evs: [], swe: { tN: 20200, to: 30000 } };
  near(mk(sim, {}, 1024)(0.1), 19.999, 1e-6);
  near(mk(sim, {}, 1024, false)(0.1), 102.4, 1e-9, '波を出していなければ待たない');
  sim.t = 90000;
  near(mk(sim, {}, 1024)(0.1), 102.4, 1e-9, 'ずっと先へ移動した後は待たない');
  sim.t = 20000;
  sim.swe.tN = 30000;
  near(mk(sim, {}, 1024)(0.1), 102.4, 1e-9);
});

test('計算の待ち（jobWait）：済んだ・捨てられた・時刻の移動中・待ちすぎのときは待たない（Version 336）', () => {
  const j = { fin: false },
    mk = (sim, jobQ, seeking, RUN = null) => load(['HOLD_MAX', 'jobWait'], { sim, jobQ, seeking, RUN }).jobWait;
  const sim = {};
  assert.equal(mk(sim, [j], false)(j), false);
  assert.equal(sim.waitJ, j);
  assert.equal(mk({}, [j], true)(j), true);
  assert.equal(mk({}, [j], true, { kind: 'seek' })(j), false, '区切りながらの移動（Version 366）では、再生中と同じく待つ');
  assert.equal(mk({}, [], false)(j), true);
  assert.equal(mk({ held: 61 }, [j], false)(j), true);
  assert.equal(mk({}, [], false)({ fin: true }), true);
});

/* ---------- 緊急地震速報：P波による予測（Version 338） ---------- */
test('長い断層の端に近い地点のP波は弱く、近くの断層の揺れ（S波）が来た後は変わらない', () => {
  const { rtShake } = load(['PDLY_0', 'rtShake']);
  /* 震源から500km・近くの断層の破壊は192秒後 */
  const a = rtShake(7, 67, 200, 100, 120, true),
    b = rtShake(7, 67, 200, 100, 120, true, 0);
  assert.ok(a > 4.5 && b < 3.5, a + ' ' + b);
  assert.equal(rtShake(7, 67, 200, 100, 230, true, 0), 7);
  /* 断層の長さが効かない地点（S波＝P波×1.73）は変わらない */
  assert.equal(rtShake(5, 20, 34.6, 10, 30, true, 0), rtShake(5, 20, 34.6, 10, 30, true));
});

test('続報で増えた県の点滅：0.6秒は黄色、その後0.52秒ごとに消える・点く、約5.8秒で終わる（横・縦テロップ共通）', () => {
  const { blinkOn, blinkDark } = load(['INSET_BLINK', 'insetBlinkEnd', 'blinkOn', 'blinkDark']);
  const b = { t0: 1000 };
  assert.equal(blinkDark(b, 1500), false);
  assert.equal(blinkDark(b, 1700), true);
  assert.equal(blinkDark(b, 2200), false);
  assert.equal(blinkDark(b, 2800), true);
  assert.equal(blinkOn(b, 6700), true);
  assert.equal(blinkOn(b, 6900), false);
  assert.equal(blinkDark(b, 6900), false);
  assert.equal(blinkOn(undefined, 0), false);
});

/* ---- Version 340：警報の続報の期限 ---- */
const eewLim = (warnT, past = 'then') => {
  const QDAY = new Map([
    ['142.86,38.1,24,9', Date.parse('2011-03-11T14:46+09:00')],
    ['144.078,41.778,45,8', Date.parse('2003-09-26T04:50+09:00')]
  ]);
  return load(['EEW_LIM', 'eewLimAt', 'EEW_OLD_KEY', 'eewDayKey', 'eewLimOf', 'eewWarnOk'], { cfg: { warnT, past }, QDAY, Date });
};
test('警報の続報の期限：決まりが変わった日の前後で60・90・180秒、警報が始まる前の地震は今の決まり', () => {
  const { eewLimAt } = eewLim(-1),
    at = s => eewLimAt(Date.parse(s));
  assert.equal(at('2007-10-01T08:59+09:00'), 180);
  assert.equal(at('2007-10-01T09:00+09:00'), 60);
  assert.equal(at('2018-03-22T11:59+09:00'), 60);
  assert.equal(at('2018-03-22T12:00+09:00'), 90);
  assert.equal(at('2019-07-18T11:59+09:00'), 90);
  assert.equal(at('2019-07-18T12:00+09:00'), 180);
  assert.equal(eewLimAt(Infinity), 180);
});
test('警報の続報の期限：当時の発表の再生では、過去の地震は当時の決まり、値を変えた地震・自分で置いた地震は今の決まり', () => {
  const { eewLimOf } = eewLim(-1),
    q = { lon: 142.86, lat: 38.1, depth: 24, M: 9.0, pre: 1 };
  assert.equal(eewLimOf(q), 60);
  assert.equal(eewLimOf(Object.assign({}, q, { pre: 0 })), 180);
  assert.equal(eewLimOf(Object.assign({}, q, { M: 8.9 })), 180);
  assert.equal(eewLimOf({ lon: 144.078, lat: 41.778, depth: 45, M: 8.0, pre: 1 }), 180);
  assert.equal(eewLimOf(null), 180);
  /* 既定（今の仕組みで発表）は、過去の地震も今の決まり（Version 346） */
  assert.equal(eewLim(-1, 'now').eewLimOf(q), 180);
});
test('警報の続報の期限：0秒は最初の警報だけ、500秒はちょうど500秒まで、既定はその地震の決まりまで', () => {
  const q = { lon: 142.86, lat: 38.1, depth: 24, M: 9.0, pre: 1 },
    ok = (w, warned, dt) => eewLim(w).eewWarnOk(q, warned, dt);
  assert.equal(ok(0, false, 8), true);
  assert.equal(ok(0, true, 8), false);
  assert.equal(ok(0, false, 61), false);
  assert.equal(ok(500, true, 500), true);
  assert.equal(ok(500, true, 501), false);
  assert.equal(ok(500, false, 500), true);
  assert.equal(ok(-1, true, 60), true);
  assert.equal(ok(-1, true, 61), false);
  assert.equal(ok(-1, false, 61), false);
});

/* ---- Version 340：ワゴンのキャスター ---- */
const casters = () => {
  const m = load(['WG', 'RUG', 'IW', 'iw', 'casterStep'], { Float64Array });
  const { WG } = m,
    pts = [[1, 1], [1, -1], [-1, 1], [-1, -1]].flatMap(([a, b]) => [a * WG.px, 0, b * WG.pz]);
  /* ラグの外（x=2）に立つ、質量16kg・重心0.42mのワゴン */
  const b = { sleep: false, m: 16, im: 1 / 16, iI: [0.8, 1.6, 0.8], R: [1, 0, 0, 0, 1, 0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], p: [2, 0.42, 0], W: pts.map((v, i) => v + (i % 3 ? 0 : 2)) };
  return { WG, b, o: { b, cst: { th: Float64Array.from(WG.th0), ro: new Float64Array(4) } }, step: m.casterStep };
};
test('ワゴンのキャスター：押された向きへ首が回り、回りきると横の抵抗が無くなる', () => {
  const { WG, b, o, step } = casters(),
    dt = 1 / 120;
  for (let i = 0; i < 120; i++) {
    b.v = [0.5, 0, 0];
    b.w = [0, 0, 0];
    step(o, dt, 9.8);
  }
  for (const t of o.cst.th) assert.ok(Math.abs(Math.sin(t)) < 1e-3 && Math.cos(t) > 0.999, String(t));
  b.v = [0.5, 0, 0];
  b.w = [0, 0, 0];
  const r0 = o.cst.ro[0];
  step(o, dt, 9.8);
  assert.ok(Math.abs(b.v[0] - 0.5) < 1e-4);
  assert.ok(Math.abs(o.cst.ro[0] - r0 - (0.5 * dt) / WG.r) < 1e-6);
});
test('ワゴンのキャスター：抵抗で速くなることはなく、真後ろへ引かれても首が回り、浮いた車輪・倒れたワゴンには効かない', () => {
  const { b, o, step } = casters(),
    dt = 1 / 120,
    E = () => b.m * (b.v[0] ** 2 + b.v[2] ** 2) + b.w[0] ** 2 / 0.8 + b.w[1] ** 2 / 1.6 + b.w[2] ** 2 / 0.8;
  b.v = [0.3, 0, -0.2];
  for (let i = 0, e = E(); i < 60; i++) {
    step(o, dt, 9.8);
    b.w = [0, 0, 0];
    assert.ok(E() <= e + 1e-9);
    e = E();
  }
  o.cst.th.fill(Math.PI);
  for (let i = 0; i < 120; i++) {
    b.v = [0.5, 0, 0];
    b.w = [0, 0, 0];
    step(o, dt, 9.8);
  }
  for (const t of o.cst.th) assert.ok(Math.cos(t) > 0.999);
  o.cst.th.fill(1);
  b.v = [0.5, 0, 0];
  b.w = [0, 0, 0];
  b.W = b.W.map((v, i) => (i % 3 === 1 ? 0.05 : v));
  step(o, dt, 9.8);
  assert.deepEqual([b.v[0], o.cst.th[0]], [0.5, 1]);
  b.R[4] = 0.2;
  b.W = b.W.map((v, i) => (i % 3 === 1 ? 0 : v));
  step(o, dt, 9.8);
  assert.equal(b.v[0], 0.5);
});

/* ---- Version 341：揺れる時計・カーテン・引き出し、食器棚の扉 ---- */
test('カーテン：静かなら動かず、揺れると動き、壁へめり込まず、やがて止まる', () => {
  const RM = { R3: { objs: { tv: { b: { aab: [0, 0, 0, 0, 0, 0] } } } }, curt: null };
  const { CUR, curtainStep } = load(['RW', 'CUR', 'curtainStep'], { RM });
  const n = CUR.N + 1,
    C = (RM.curt = { nr: n, p: new Float64Array(4 * n), v: new Float64Array(4 * n), act: false });
  assert.equal(curtainStep(1 / 120, [0.02, -9.8, 0.02]), false);
  let mx = 0;
  for (let i = 0; i < 1200; i++) {
    curtainStep(1 / 120, [4 * Math.sin(i / 20), -9.8, 3 * Math.sin(i / 25)]);
    for (let k = 0; k < 2; k++) for (let j = 0; j < n; j++) assert.ok(C.p[k * 2 * n + j] >= -0.0121);
    for (let q = 0; q < 4; q++) for (let j = 1; j < n; j++) assert.ok(Math.abs(C.p[q * n + j] - C.p[q * n + j - 1]) < CUR.len / CUR.N);
    mx = Math.max(mx, ...C.p.map(Math.abs));
  }
  assert.ok(mx > 0.05 && mx < CUR.len, String(mx));
  let k = 0;
  while (curtainStep(1 / 120, [0, -9.8, 0]) && k < 2400) k++;
  assert.ok(k < 2400);
});
test('壁の時計：震度4ほどの揺れでは掛かったまま止まり、とても強い揺れでは釘から外れる', () => {
  const run = A => {
    const F = { k: null, on: true, phi: 0, dphi: 0, dpsi: 0, ds: 0, s: 0, psi: 0 };
    const { CLK, frameStep } = load(['RW', 'CLK', 'frameLimits', 'frameStep'], { RM: { R3: { bodies: [] } }, frameDrop: f => (f.on = false) });
    F.k = CLK;
    F.s = CLK.s0;
    F.psi = -Math.asin(F.s / CLK.lb);
    for (let i = 0; i < 2400 && F.on; i++) frameStep(F, 1 / 240, [A * Math.sin(i / 40), -9.8, A * Math.sin(i / 30)]);
    let act = true;
    for (let i = 0; i < 4800 && F.on && act; i++) act = frameStep(F, 1 / 240, [0, -9.8, 0]);
    return [F.on, act];
  };
  assert.deepEqual(run(0.5), [true, false]);
  assert.equal(run(12)[0], false);
});
test('引き出し：弱い揺れとラッチありでは開かず、強い揺れでは端までの範囲で開く', () => {
  const run = (key, A, latch) => {
    const FT = [0, -9.8, 0],
      { DRW, drwStep } = load(['DRW', 'drwStep'], { FT, FXF: { latch }, feltAt: () => {}, drwShape: () => {} }),
      D = Object.assign({ d: [0, 1].map(() => ({ s: 0, v: 0, om: 0 })) }, DRW[key]),
      o = { f: { w: 0.65, d: 0.68, h: 1.8 }, drw: D, b: { sleep: false, p: [0, 0.9, 0], com: [0, 0.9, 0], R: [1, 0, 0, 0, 1, 0, 0, 0, 1] } };
    for (let i = 0; i < 2400; i++) {
      FT[D.ax] = A * Math.sin(i / 25);
      drwStep(o, 1 / 120, [0, -9.8, 0]);
      for (const d of D.d) assert.ok(d.s >= 0 && d.s <= D.max);
    }
    return Math.max(...D.d.map(d => d.om));
  };
  for (const k of ['fridge', 'stand']) {
    assert.equal(run(k, 1, 0), 0);
    assert.equal(run(k, 8, 1), 0);
    assert.ok(run(k, 8, 0) > 0.05);
  }
});
test('食器棚の扉：一度も動いていない扉でも、当たり判定の範囲が扉の位置にある', () => {
  const o = { f: { w: 1, d: 0.4, h: 1.8 }, items: [], cavD: { lv: [[0.86, 1.29, 0.22]], sd: 0.02, bk: 0.01 }, doors: [{ sd: 1, dw: 0.48, hinge: { position: { x: 0.48, y: 1.32, z: 0.21 } } }] };
  const { cavInit } = load(['qMat', 'bodyGeom', 'mkBody', 'stBody', 'wsMake', 'cavInit'], { BID: 1, GRAV: 9.8 });
  cavInit(o);
  const A = o.doors[0].b.aab;
  assert.ok(A[0] > -0.01 && A[3] < 0.49 && A[1] < 0.86 && A[4] > 1.7 && A[2] > 0.19, Array.from(A).join());
});

/* ---- Version 342：ワゴンの缶・びん・ボトルの落ち方 ---- */
const rounds = () => {
  const m = load(['RUG', 'PHY', 'boxPts', 'cylPts', 'boxI', 'mkBody', 'partBody', 'qMat', 'rndPhase', 'rndRing', 'rollStep', 'bodyGeom', 'rndPair', 'wagonMass'], {
    BID: 100,
    addCt: (...a) => cts.push(a)
  });
  const cts = [];
  m.cts = cts;
  m.can = () => m.partBody({ m: 0.45, rs: [[-0.055, 0.055, 0.0375]], mu: 0.3 });
  m.set = (b, p, q) => {
    b.p.set(p);
    b.q.set(q);
    m.qMat(b);
    m.bodyGeom(b);
    return b;
  };
  return m;
};
test('丸い物：横になってどう転がっても、いちばん低い点が胴のいちばん下にある（床に沈まない）', () => {
  const m = rounds(),
    b = m.can();
  for (let i = 0; i < 40; i++) {
    /* 軸を水平に倒し（z まわりに90度）、軸のまわりに a だけ回す */
    const a = (i * Math.PI) / 20,
      s = Math.SQRT1_2,
      c = Math.cos(a / 2),
      d = Math.sin(a / 2);
    m.set(b, [0, 1, 0], [s * d, s * d, s * c, s * c]);
    assert.ok(Math.abs(b.R[4]) < 1e-9);
    let lo = 9;
    for (let k = 1; k < b.W.length; k += 3) lo = Math.min(lo, b.W[k]);
    assert.ok(Math.abs(lo - (1 - 0.0375)) < 1e-9, String(lo));
    assert.ok(Math.abs(b.aab[1] - (1 - 0.0375)) < 1e-9);
  }
});
test('丸い物の転がりの抵抗：やがて止まり、じゅうたんや液体の入った物は早く止まる', () => {
  const { rollStep } = rounds();
  const dist = (crr, wet) => {
    const b = { v: [0.8, 0, 0], w: [0, 0, -20], wet };
    let x = 0,
      i = 0;
    for (; i < 6000 && b.v[0] > 0; i++) {
      rollStep(b, crr, 9.8, 1 / 120);
      x += b.v[0] / 120;
    }
    assert.ok(i < 6000 && b.w[2] === 0);
    return x;
  };
  assert.ok(dist(0.015) > 1.5 && dist(0.07) < 0.6 && dist(0.015, 1) < dist(0.015));
});
test('丸い物どうし：交差・平行に重なったら押し離し、離れていれば当たらない', () => {
  const m = rounds(),
    s = Math.SQRT1_2,
    a = m.set(m.can(), [0, 0, 0], [0, 0, s, s]);
  const run = (p, q) => {
    m.cts.length = 0;
    m.rndPair(a, m.set(m.can(), p, q));
    return m.cts.slice();
  };
  const x = run([0, 0.07, 0], [s, 0, 0, s]);
  assert.equal(x.length, 1);
  assert.ok(Math.abs(x[0][7] + 1) < 1e-9 && Math.abs(x[0][9] - 0.005) < 1e-9 && Math.abs(x[0][4] - 0.035) < 1e-9, x[0].slice(2).join());
  assert.equal(run([0.02, 0.07, 0], [0, 0, s, s]).length, 2);
  assert.equal(run([0, 0.08, 0], [s, 0, 0, s]).length, 0);
  assert.equal(run([0.2, 0.01, 0], [0, 0, s, s]).length, 0);
});
test('ワゴン：こぼれた分だけ軽くなり、慣性も同じ割合で減る', () => {
  const { wagonMass } = rounds(),
    o = { f: { mass: 16 }, items: [{ m: 2, out: true }, { m: 2, out: true }, { m: 1, out: false }], b: { I: [1, 2, 4] } };
  wagonMass(o);
  assert.equal(o.b.m, 12);
  assert.ok(Math.abs(o.b.im - 1 / 12) < 1e-12 && Math.abs(o.b.iI[1] - 16 / 24) < 1e-12);
});

/* ===== 「EEW｜震度｜津波」の切り替え（Version 343） ===== */
const evW = (k, warnRT, eewEndT, areas, o) =>
  Object.assign({ k, warn: true, warnRT, eewDone: eewEndT != null, eewEndT, warnAreas: new Map(areas.map(i => [i, 4 + i / 10])), reports: [{ no: 1, t: warnRT }], warnRegs: [0] }, o);
test('EEW の切り替え：警報の期間が重なる地震はまとめ、時間があいた地震は新しい方だけ', () => {
  const { eewGroup } = load(['eewGroup']);
  const ks = L => eewGroup(L).map(e => e.k).join();
  assert.equal(ks([]), '');
  assert.equal(ks([evW(0, 10, 100, [1]), evW(1, 20, null, [2])]), '0,1');
  assert.equal(ks([evW(1, 5, 60, [2]), evW(0, 10, 100, [1])]), '0,1');
  assert.equal(ks([evW(0, 10, 100, [1]), evW(1, 400, 500, [2])]), '1');
  /* 続報の途中（終わりが決まっていない）は、後の地震と重なる */
  assert.equal(ks([evW(0, 10, null, [1]), evW(1, 400, 500, [2])]), '0,1');
  /* ②が①と③をつなぐ */
  assert.equal(ks([evW(0, 10, 100, [1]), evW(1, 90, 300, [2]), evW(2, 200, 400, [3])]), '0,1,2');
  /* 警報を出していない地震・取り消した地震は入れない */
  assert.equal(ks([evW(0, 10, 100, [], { warn: false }), evW(1, 20, 100, [])]), '');
});
const ivEnv = (evs, o, iv = true) => {
  const fits = [];
  const els = {},
    calls = [];
  const mk = () => {
    const c = new Set();
    return {
      hidden: true,
      attr: {},
      dataset: {},
      setAttribute(k, v) {
        this.attr[k] = v;
      },
      classList: { add: x => c.add(x), remove: x => c.delete(x), contains: x => c.has(x), toggle: (x, f) => (f ? c.add(x) : c.delete(x)) }
    };
  };
  const btn = ['eew', 'int', 'tsu'].map(v => Object.assign(mk(), { dataset: { v } }));
  const $ = id => els[id] || (els[id] = Object.assign(mk(), { querySelectorAll: () => btn }));
  const sim = Object.assign({ evs, ivView: null, infoShown: true, running: true, t: 50, tsuShown: false, tsunami: null, warnAreas: new Map(), shown: null }, o);
  const autoView = { on: true, t: { cx: 1, cy: 2, s: 3 } };
  const fn = n => (...a) => calls.push(n);
  const m = load(['eewGroup', 'eewActive', 'eewLive', 'shownAreas', 'ivHas', 'ivBtns', 'eewSwEnd', 'ivStay', 'fitIv', 'ivView'], {
    $, sim, autoView, view: { cx: 0, cy: 0, s: 1 }, cfg: { zoom: true, iv }, fitBox: (...b) => fits.push(b), infoFoldT: 0, dirty: false, clearTimeout() {},
    legSync: fn('leg'), tsuOpen: fn('tsuOpen'), eewInfRender: fn('render'), eewInfOpen: fn('open'), paintWarn: fn('paint'),
    fitEew: () => (autoView.t = { fit: 1 })
  });
  const btns = () => btn.filter(b => !b.hidden).map(b => b.dataset.v + (b.attr['aria-pressed'] === 'true' ? '*' : '')).join('|');
  const box = () => ['eewInf', 'info', 'tsu'].filter(i => !$(i).hidden).join();
  return Object.assign(m, { sim, autoView, calls, btns, box, fits, $ });
};
test('EEW の切り替え：出ている情報のボタンだけを EEW・震度・津波の順に出し、選んだ1つの内容だけを見せる', () => {
  const m = ivEnv([evW(0, 10, 100, [1, 2])]);
  m.ivView('int', true);
  assert.equal(m.btns(), 'eew|int*');
  assert.equal(m.box(), 'info');
  assert.equal(m.$('info').classList.contains('fold'), false); /* 震度速報を出した時の開き方のまま */
  m.sim.tsuShown = true;
  m.sim.tsunami = { gen: true };
  m.ivView('tsu');
  assert.equal(m.btns(), 'eew|int|tsu*');
  assert.equal(m.box(), 'tsu');
  m.ivView('eew');
  assert.equal(m.btns(), 'eew*|int|tsu');
  assert.equal(m.box(), 'eewInf');
  assert.ok(m.calls.includes('paint'));
  m.ivView(null);
  assert.equal(m.$('ivSw').hidden, true);
  assert.equal(m.$('eewInf').hidden, true);
  /* 警報を出した地震がなければ、これまでどおり「震度｜津波」 */
  const n = ivEnv([evW(0, 10, 100, [], { warn: false })], { tsuShown: true, tsunami: { gen: true } });
  n.ivView('int');
  assert.equal(n.btns(), 'int*|tsu');
});
test('EEW の切り替え：対象地域は続報の追加分も入れ、地震どうしは合わせる。ほかの表示では今までどおり', () => {
  const a = evW(0, 10, null, [1, 2]),
    b = evW(1, 20, null, [2, 3]),
    m = ivEnv([a, b], { shown: 0 });
  m.ivView('int');
  assert.deepEqual([...m.shownAreas().keys()], [1, 2]);
  m.ivView('eew');
  assert.deepEqual([...m.shownAreas().keys()].sort(), [1, 2, 3]);
  b.warnAreas.set(7, 5);
  assert.ok(m.shownAreas().has(7));
});
test('EEW の切り替え：地図は対象地域へ寄せ、ほかへ切り替えたら元へ戻す。手で動かした後は動かさない', () => {
  const m = ivEnv([evW(0, 10, null, [1])]);
  m.ivView('int');
  m.ivView('eew');
  assert.equal(m.autoView.t.fit, 1);
  m.ivView('int');
  assert.equal(m.autoView.t.s, 3);
  m.autoView.on = false;
  m.autoView.t = null;
  m.ivView('eew');
  assert.equal(m.autoView.t, null);
  m.ivView('int');
  assert.equal(m.autoView.t, null);
});
test('EEW の切り替え：ボタンは縦テロップと同じ時（最後の地震の表示の終わり）に消え、見ていたら津波か震度へ移す', () => {
  /* 津波あり：②が終わる200秒まで残り、EEW を見ていたら津波へ。地図は元の位置へ */
  const m = ivEnv([evW(0, 10, 100, [1]), evW(1, 20, 200, [2])], { tsuShown: true, tsunami: { gen: true } });
  m.ivView('eew');
  m.sim.t = 199;
  m.eewSwEnd();
  assert.equal(m.btns(), 'eew*|int|tsu');
  m.sim.t = 200;
  m.eewSwEnd();
  assert.equal(m.btns(), 'int|tsu*');
  assert.equal(m.box(), 'tsu');
  assert.equal(m.autoView.t.s, 3);
  /* 震度を選んでいたら、震度のまま */
  const n = ivEnv([evW(0, 10, 100, [1])], { tsuShown: true, tsunami: { gen: true } });
  n.ivView('int');
  n.sim.t = 100;
  n.eewSwEnd();
  assert.equal(n.btns(), 'int*|tsu');
  /* 津波情報なし：震度へ移し、切替ごと消す */
  const q = ivEnv([evW(0, 10, 100, [1])]);
  q.ivView('eew');
  q.sim.t = 100;
  q.eewSwEnd();
  assert.equal(q.sim.ivView, null);
  assert.equal(q.$('ivSw').hidden, true);
  assert.equal(q.box(), 'info');
  /* 続報の途中は、時間がたっても残る。シミュレーションが終わったら消える */
  const w = ivEnv([evW(0, 10, null, [1])]);
  w.ivView('int', true);
  w.sim.t = 900;
  w.eewSwEnd();
  assert.equal(w.btns(), 'eew|int*');
  w.sim.running = false;
  w.eewSwEnd();
  assert.equal(w.$('ivSw').hidden, true);
});

/* ===== 過去の地震の発表記録・時代の決まり・津波の引き下げと解除（Version 345） ===== */
const vm345 = require('node:vm'),
  fs345 = require('node:fs'),
  path345 = require('node:path');
const B345 = (() => {
  const c = vm345.createContext({});
  vm345.runInContext(fs345.readFileSync(path345.join(__dirname, '..', 'data', 'map.js'), 'utf8').replace(/^\s*const B\b/m, 'var B'), c);
  return c.B;
})();
/* 過去の地震の一覧の発生日時（index.html の QDAY と同じ） */
/* 前の並びの番号 → 名前の始まり（並びを変えても同じ地震を確かめる。Version 354） */
const NM345 = ['首都直下地震', '南海トラフ地震', '東日本大震災', '能登半島地震', '熊本地震', '十勝沖地震', '福島県沖', '小笠原', '千葉県東方沖', '阪神・淡路大震災', '関東大震災'];
const DAY345 = [
  [2, '2011-03-11T14:46:18+09:00'],
  [3, '2024-01-01T16:10:22+09:00'],
  [4, '2016-04-16T01:25:05+09:00'],
  [5, '2003-09-26T04:50:07+09:00'],
  [6, '2022-03-16T23:36:32+09:00'],
  [7, '2015-05-30T20:23:14+09:00'],
  [8, '2024-03-01T05:43+09:00'],
  [9, '1995-01-17T05:46:52+09:00'],
  [10, '1923-09-01T11:58:32+09:00']
];
const rec345 = (more, o) => {
  const { presetQ, eewDayKey } = load(['PRESETS', 'presetQ', 'EEW_OLD_KEY', 'eewDayKey']);
  const QDAY = new Map(DAY345.map(([i, d]) => [eewDayKey(presetQ(NM345[i])), Date.parse(d)]));
  const std = { net: 'jma', delay: 1, dlySea: 1, grow: 1, err: 1, plum: true, warnTh: 4.5, areaTh: 3.5, warnT: -1, deep: 1, lpw: true };
  const g = Object.assign({ cfg: Object.assign({ tsu: true, past: 'then' }, std), CFG0: std, AREAS: B345.areas.map(a => ({ name: a[1] })), QDAY, Date, JSON, Map, Array, Infinity }, o);
  const m = load(
    ['PRESETS', 'presetQ', 'EEW_OLD_KEY', 'eewDayKey', 'EEW_LIM', 'EEW_REC_AREA', 'EEW_REC_DB', 'EEW_REC_KEY', 'EEW_REC_V', 'EEW_REC_MW', 'EEW_REC_CFG', 'eewCfgStd', 'eewRecMemo', 'eewRecOf', 'EEW_ERA_NOW', 'eewEra', 'TSU_REC_DB', 'TSU_REC_KEY', 'tsuRecMemo', 'tsuRecOf', 'infoNew'].concat(more || []),
    g
  );
  return Object.assign(m, { q: i => Object.assign({ pre: 1 }, m.presetQ(NM345[i])), cfg: g.cfg });
};
test('緊急地震速報の発表記録：報の数・時刻・震源・警報の地域が気象庁の公表どおり', () => {
  const m = rec345();
  /* [一覧の番号, 報の数, 第1報（検知からの秒）, 最終報, 最初の警報の報] */
  for (const [i, n, a, z, w] of [
    [2, 15, 5.4, 116.8, 4],
    [3, 46, 6, 248.5, 1],
    [4, 12, 0, 0, 1],
    [6, 70, 0, 0, 0]
  ]) {
    const R = m.eewRecOf(m.q(i));
    assert.equal(R.r.length, n);
    if (a) assert.deepEqual([R.r[0][0], R.r[n - 1][0]], [a, z]);
    if (w) assert.equal(Math.min(...R.w.keys()), w);
    R.r.forEach((r, k) => {
      assert.ok(!k || r[0] >= R.r[k - 1][0], '時刻が前の報より前');
      assert.ok(r[1] > 24 && r[1] < 46 && r[2] > 122 && r[2] < 150 && r[3] >= 0 && r[4] >= 1 && r[4] < 9.5, '震源・Mの範囲');
    });
  }
  /* 2011年：第4報 M7.2 で警報、最終報 M8.1 */
  const R = m.eewRecOf(m.q(2));
  assert.equal(R.r[3][4], 7.2);
  assert.equal(R.r[14][4], 8.1);
  /* 地域の名前はすべて地図の「地震情報の地域」にある */
  const names = new Set(B345.areas.map(a => a[1]));
  for (const n of m.EEW_REC_AREA) assert.ok(names.has(n), n);
  for (const k of Object.keys(m.EEW_REC_DB)) assert.ok(m.EEW_REC_DB[k][1].split('|').length >= 9, k);
});
test('緊急地震速報の発表記録：警報が出なかった地震・設定を変えたとき・自分で置いた地震には使わない', () => {
  const m = rec345();
  assert.equal(m.eewRecOf(m.q(7)), '-');
  assert.equal(m.eewRecOf(m.q(8)), '-');
  for (const i of [0, 1, 5]) assert.equal(m.eewRecOf(m.q(i)), null);
  assert.equal(m.eewRecOf(Object.assign(m.q(2), { pre: 0 })), null);
  assert.equal(m.eewRecOf(Object.assign(m.q(2), { M: 8.9 })), null);
  m.cfg.plum = false;
  assert.equal(m.eewRecOf(m.q(2)), null);
});
test('緊急地震速報の時代：PLUM法 2018年・海底地震計 2019年・長周期 2023年から', () => {
  const m = rec345(),
    s = i => {
      const e = m.eewEra(i == null ? { lon: 1, lat: 2, depth: 3, M: 4 } : m.q(i));
      return [e.plum, e.sea, e.lpw].map(Number).join('');
    };
  assert.equal(s(2), '000');
  assert.equal(s(4), '000');
  assert.equal(s(7), '000');
  assert.equal(s(6), '110');
  assert.equal(s(3), '111');
  /* 一般向けの速報が始まる前（2003年）と、想定・自分で置いた地震は今のもの */
  assert.equal(s(5), '111');
  assert.equal(s(0), '111');
  assert.equal(s(null), '111');
});
test('当時はまだ無かった情報には、そのことを添える', () => {
  const m = rec345();
  assert.match(m.infoNew(m.q(2), '2013-03-28', 2013), /まだ無かった情報です（2013年から）/);
  assert.equal(m.infoNew(m.q(4), '2013-03-28', 2013), '');
  assert.equal(m.infoNew(m.q(0), '2013-03-28', 2013), '');
});
test('津波の発表記録：時刻・区分・高さが実際の発表どおり', () => {
  const m = rec345(),
    R = i => m.tsuRecOf(m.q(i)),
    at = (r, k) => r.steps.map(x => x[0]).join() === k,
    n = (r, i, c) => [...r.steps[i][1].values()].filter(v => v.cat === c).length;
  /* 2011年：14:49 大津波3・津波5・注意報15 → 15:14 → 15:30 → 16:08 → 18:47 */
  const a = R(2);
  assert.ok(a.old && at(a, '192,1692,2652,4932,14472,24552,29232,45252,83052,106452,146652,184332'));
  assert.deepEqual([4, 3, 2].map(c => n(a, 0, c)), [3, 5, 15]);
  assert.equal(a.steps[0][1].get('宮城県').lab, '6m');
  assert.equal(a.steps[1][1].get('宮城県').lab, '10m以上');
  assert.deepEqual([...a.steps[4][1].keys()], ['福岡県瀬戸内海沿岸']);
  /* 能登：16:12 警報 → 16:22 石川県能登に大津波警報 → 20:30 警報へ */
  const b = R(3);
  assert.ok(!b.old && at(b, '128,728,15608,32708,37208,55208,64208'));
  assert.deepEqual(['0', '1', '2'].map(i => b.steps[i][1].get('石川県能登').cat), [3, 4, 3]);
  /* 熊本：1:27 有明・八代海に注意報 → 2:14 解除 */
  const c = R(4);
  assert.ok(at(c, '145,2965') && c.steps[0][1].get('有明・八代海').cat === 2 && c.steps[1][1].get('有明・八代海').cat === 1);
  /* 十勝沖：4:56 → 9:00 注意報へ。福島県沖：2区域に注意報 */
  assert.ok(at(R(5), '383,15023,49223') && R(5).steps[1][1].get('北海道太平洋沿岸東部').cat === 2);
  assert.ok(at(R(6), '170,19438') && n(R(6), 0, 2) === 2);
  /* 2011年：12日 13:50 大津波4・津波11 → 20:20 津波4 → 13日 7:30 注意報15 だけ → 17:58 すべて解除（Version 377） */
  const st = (r, i) => {
    const s = new Map();
    for (let k = 0; k <= i; k++) for (const [nm, v] of r.steps[k][1]) s.set(nm, v.cat);
    return [4, 3, 2].map(c => [...s.values()].filter(v => v === c).length);
  };
  assert.deepEqual([7, 8, 9, 10, 11].map(i => st(a, i)), [[18, 21, 27], [4, 11, 26], [0, 4, 21], [0, 0, 15], [0, 0, 0]]);
  /* どの地震も、最後の発表で警報・注意報がすべて解除される */
  for (const i of [2, 3, 4, 5, 6]) assert.deepEqual(st(R(i), R(i).steps.length - 1), [0, 0, 0], NM345[i]);
  for (const i of [0, 1, 7, 8]) assert.equal(R(i), null);
  m.cfg.tsu = false;
  assert.equal(R(2), null);
});
test('津波予報区の境：十勝は太平洋沿岸中部、積丹岬より東の後志は日本海沿岸北部', () => {
  const { tsuRegion } = load(['tsuRegion'], { seaPt: (a, b) => [a, b] }),
    r = (lon, lat, name) => tsuRegion(lon, lat, { pref: 1, name });
  assert.equal(r(143.32, 42.3, '十勝地方南部'), '北海道太平洋沿岸中部');
  assert.equal(r(143.6, 42.75, '十勝地方中部'), '北海道太平洋沿岸中部');
  assert.equal(r(144.38, 42.98, '釧路地方中南部'), '北海道太平洋沿岸東部');
  assert.equal(r(140.99, 43.2, '後志地方北部'), '北海道日本海沿岸北部');
  assert.equal(r(140.45, 43.0, '後志地方西部'), '北海道日本海沿岸南部');
});
/* 引き下げ・解除の計画：hs＝予報区ごとの [名前, 区分, 観測の最大の高さ, 300分に残っている波]。波は300分まで一定の割合で弱まり、その先は時間の −1.09 乗（tobsRec と同じ） */
const plan345 = (hs, o) => {
  const co = hs.map(h => ({ reg: h[0] })),
    w = hs.map(h => ({ H: h[2], t0: 1200, calm: 2400, now: t => (t < 18000 ? h[2] * Math.pow((h[3] ?? 0.02 * h[2]) / h[2], t / 18000) : (h[3] ?? 0.02 * h[2]) * Math.pow(t / 18000, -1.09)) })),
    sim = {
      evs: [{ tsuDone: true, tobs: { co: w } }],
      startClock: Date.parse('2026-01-01T10:03:00+09:00'),
      tsuT0: 180,
      tsunami: { regs: hs.map(h => ({ name: h[0], cat: h[1], arr: 1200 })) }
    },
    { tsuPlanMk } = load(['rng', 'gauss', 'TSU_LV', 'tsuPlanMk'], { sim, runSeed: 12345, SIM_CAP: 432000, tstnInit: () => ({ co }) });
  return tsuPlanMk(0, o && o(sim)).map(p => Object.assign(p, { min: (p.t - 180) / 60, clk: sim.startClock + p.t * 1000 }));
};
test('津波の引き下げ・解除：小さい津波の注意報は2時間前後で解除、警報は注意報を経てから', () => {
  const a = plan345([['岩手県', 2, 0.2], ['宮城県', 2, 0.1]]);
  assert.equal(a.length, 1);
  assert.equal(a[0].cat, 1);
  assert.deepEqual([...a[0].names].sort(), ['宮城県', '岩手県'].sort());
  assert.ok(a[0].min >= 80 && a[0].min <= 190, '解除まで ' + a[0].min + '分');
  /* 時刻は時計の10分の区切り */
  for (const p of a) assert.equal(p.clk % 6e5, 0);
  /* 警報は、注意報を経てから解除 */
  const b = plan345([['岩手県', 3, 0.9], ['宮城県', 2, 0.3]]);
  assert.deepEqual([b[0].cat, [...b[0].names]], [2, ['岩手県']]);
  assert.ok(b[0].min >= 80 && b[0].min <= 240);
  for (const p of b.slice(1)) assert.ok(p.cat === 1 && p.t >= b[0].t);
});
test('津波の引き下げ・解除：大きい津波も最後まで計画する。2011年くらい（最大17m、300分に7m）なら丸2日前後（実際は51時間）、残る波が大きいほど遅い（Version 377）', () => {
  const p = plan345([['岩手県', 4, 12, 5], ['宮城県', 4, 17, 7], ['静岡県', 3, 1.5, 0.8], ['沖縄本島地方', 2, 0.5, 0.2]]),
    end = L => L[L.length - 1].min / 60,
    k = c => p.find(x => x.cat === c).min / 60;
  assert.deepEqual([...new Set([...p].map(x => x.cat))], [3, 2, 1]);
  assert.ok(k(3) > 10 && k(3) < k(2) && k(2) < k(1), [k(3), k(2), k(1)].join());
  assert.ok(end(p) > 40 && end(p) < 60, '解除まで ' + end(p) + '時間');
  /* すべての予報区が、最後には解除される */
  assert.deepEqual([...p].filter(x => x.cat === 1).flatMap(x => [...x.names]).sort(), ['岩手県', '宮城県', '静岡県', '沖縄本島地方'].sort());
  assert.ok(end(plan345([['宮城県', 4, 17, 4]])) < end(plan345([['宮城県', 4, 17, 8]])));
  /* どんなに残っても、おおよそ120時間まで */
  assert.ok(end(plan345([['宮城県', 4, 60, 40]])) < 125);
});
test('津波の引き下げ・解除：発表の前の見込み（F）は、発表の後と同じ計画になる（Version 377）', () => {
  const hs = [['岩手県', 3, 2.4, 1.2], ['宮城県', 2, 0.6, 0.3]];
  const f = L => L.map(p => p.t + ':' + p.cat).join();
  assert.equal(f(plan345(hs, s => ({ T0: 180, regs: s.tsunami.regs, evs: s.evs }))), f(plan345(hs)));
});
test('再生の長さ：解除が300分より後なら解除の5分後まで、早ければ300分。津波情報を出さない・注意報が無いときも300分（Version 377）', () => {
  const mk = (o, cfg, plan) => {
    const sim = Object.assign({ evs: [], endT: 18000, t: 0 }, o),
      m = load(['TSU_TAIL', 'tsuEndUpd'], { sim, cfg: Object.assign({ tsu: true }, cfg), SIM_MAX: 18000, swe: { off: false }, tsuWill: e => !!e.will, tsuPlanMk: (t, F) => (F && !F.regs.some(r => r.cat > 1) ? [] : plan || []) });
    m.tsuEndUpd();
    return sim.endT;
  };
  const T = { gen: 1, regs: [{ name: '岩手県', cat: 3 }] },
    done = { tsuDone: true, will: 1, tobs: {} },
    yet = { will: 1, tobs: {}, tsT: 180, tsDb: T, tsunami: null };
  assert.equal(mk({ evs: [done], tsunami: T }, {}, [{ t: 40000 }, { t: 60000 }]), 60300);
  assert.equal(mk({ evs: [done], tsunami: T }, {}, [{ t: 9000 }]), 18000);
  assert.equal(mk({ evs: [done], tsunami: T }, { tsu: false }, [{ t: 60000 }]), 18000);
  /* 発表の前でも、波の計算が済んでいれば見込みで決まる。計算を待つ間は変えない */
  assert.equal(mk({ evs: [yet] }, {}, [{ t: 60000 }]), 60300);
  assert.equal(mk({ evs: [yet], swe: { arr: null } }, {}, [{ t: 60000 }]), 18000);
  assert.equal(mk({ evs: [{ will: 0 }] }, {}, [{ t: 60000 }]), 18000);
  assert.equal(mk({ evs: [Object.assign({}, yet, { tsDb: { regs: [{ name: '岩手県', cat: 1 }] } })] }, {}, [{ t: 60000 }]), 18000);
  /* すべて解除した後は、その5分後のまま */
  assert.equal(mk({ evs: [done], tsunami: { gen: 1, regs: [{ name: '岩手県', cat: 1 }] }, tsuRel: 50000 }), 50300);
  /* 実際の発表の再生：2011年は 13日17:58（184332秒）の5分後 */
  assert.equal(mk({ evs: [{ t0: 0, tsRec: { steps: [[192], [184332]] } }] }), 184632);
});
test('時刻の移動の刻み：揺れの間0.25秒、その後5秒。300分より先は次の発表まで（Version 377）', () => {
  const sim = {
      shakeEnd: 600,
      evs: [{ tsuDone: true, tobs: {} }],
      tsunami: { gen: 1, regs: [{ cat: 3 }] },
      tsuPlan: [{ t: 40000 }],
      tsuObsQ: [],
      tobsCo: { t: 18100 },
      tobsOff: null
    },
    { simNext } = load(['simNext'], { sim, cfg: { tsu: true }, SIM_MAX: 18000, TOBS_DELAY: 120, TOBS_GAP: 300, tsuWill: () => true });
  sim.tobsNx = { ts: sim.tsunami, C: Infinity, O: Infinity };
  assert.deepEqual([simNext(10), simNext(601), simNext(605), simNext(18100)], [10.25, 605, 610, 18105]);
  assert.equal(simNext(19000), 40000);
  /* 観測の情報が変わる時刻（2分後に出す。前の発表から5分以上） */
  sim.tobsNx.C = 25003;
  assert.equal(simNext(19000), 25125);
  sim.tobsCo.t = 25000;
  assert.equal(simNext(25100), 25300);
  /* 見込みがまだ無い・観測の内容を作り直すときは5秒ずつ */
  sim.tsuPlan = null;
  assert.equal(simNext(19000), 19005);
  sim.tsuPlan = [{ t: 40000 }];
  sim.tobsNx.ts = null;
  assert.equal(simNext(19000), 19005);
  /* 解除の後は最後まで */
  sim.tsunami.regs[0].cat = 1;
  assert.ok(simNext(41000) > 1e8);
});
test('時刻の文字：300分より長いときは 時:分:秒、日付が変わった後は日も出す（Version 377）', () => {
  const sim = { endT: 18000, startClock: new Date(2011, 2, 11, 14, 46, 18).getTime() },
    m = load(['fmtT', 'fmtAll', 'dayStr', 'clockStr', 'hmMemo', 'hmStr'], { sim, SIM_MAX: 18000, Date, Map });
  assert.deepEqual([m.fmtT(75), m.fmtT(18000), m.fmtAll(18000)], ['1:15', '300:00', '300:00']);
  assert.deepEqual([m.clockStr(0), m.hmStr(3600)], ['14時46分18秒', '15時46分']);
  assert.deepEqual([m.clockStr(86400 * 2 + 11520), m.hmStr(86400 * 2 + 11520)], ['13日17時58分18秒', '13日17時58分']);
  sim.endT = 184632;
  assert.deepEqual([m.fmtT(75), m.fmtT(184632), m.fmtAll(184632)], ['0:01:15', '51:17:12', '52時間']);
});
test('海面の形を詰める・戻す：元と同じ値に戻り、静かな海はとても小さい（Version 377）', () => {
  const { sweEnc, sweDec } = load(['sweEnc', 'sweDec']),
    T = Int8Array.from({ length: 256 }, (_, i) => i - 128),
    g = load(['rng']).rng(5);
  for (const n of [1, 63, 64, 65, 1000, 20001])
    for (const a of [0, 0.4, 3, 40, 127]) {
      const q = Int8Array.from({ length: n }, (_, i) => Math.round(a * Math.sin(i / 9) * (g() < 0.01 ? -1 : 1) * (i % 700 < 500 ? 1 : 0))),
        z = sweEnc(q);
      assert.ok(sweDec(z, n, T).every((v, i) => v === q[i]), n + '個、大きさ ' + a);
      if (n > 20000) assert.ok(z.length < (a ? 0.95 * n : 200), '大きさ ' + z.length);
    }
  /* 端から端へ飛ぶ値 */
  const q = Int8Array.from({ length: 200 }, (_, i) => (i & 1 ? 127 : -127));
  assert.ok(sweDec(sweEnc(q), 200, T).every((v, i) => v === q[i]));
});
test('津波の到達の状態：来襲・到達中と推測・確認を、観測と予想の時刻で分ける', () => {
  const sim = { tsuSeen: new Map([['岩手県', 180], ['石川県能登', 180]]), t: 200, tobsCo: null },
    { tsuArrSt } = load(['tsuArrSt'], { sim, Set });
  const r = { name: '岩手県', arr: 1200 };
  assert.equal(tsuArrSt(r), 0);
  assert.equal(tsuArrSt({ name: '石川県能登', arr: 100 }), 1);
  /* 後から加わった予報区で、到達予想時刻がとうに過ぎていれば「到達中と推測」 */
  sim.tsuSeen.set('山形県', 2000);
  sim.t = 2010;
  assert.equal(tsuArrSt({ name: '山形県', arr: 900 }), 2);
  sim.t = 1300;
  assert.equal(tsuArrSt(r), 2);
  assert.equal(tsuArrSt({ name: '石川県能登', arr: 100 }), 2);
  sim.tobsCo = { rows: [{ reg: '岩手県', ft: '第1波識別不能' }] };
  assert.equal(tsuArrSt(r), 2);
  sim.tobsCo = { rows: [{ reg: '岩手県', ft: '10時20分' }] };
  assert.equal(tsuArrSt(r), 3);
});
test('過去の地震の発表：既定は今の仕組みで、発表の記録・当時の決まり・当時の注意書きを使わない', () => {
  const m = rec345();
  m.cfg.past = 'now';
  for (let i = 0; i < 9; i++) {
    assert.equal(m.eewRecOf(m.q(i)), null);
    assert.equal(m.tsuRecOf(m.q(i)), null);
    const e = m.eewEra(m.q(i));
    assert.ok(e.plum && e.sea && e.lpw);
    assert.equal(m.infoNew(m.q(i), '2013-03-28', 2013), '');
  }
  const { CFG0 } = load(['CFG_VER', 'CFG0']);
  assert.equal(CFG0.past, 'now');
});
test('当時の時刻：過去の地震の組は、共有リンクや余震を外した組でも当時の時刻。ほかの地震が混じると使わない', () => {
  const q = (lon, dt, pre = 1) => ({ lon, lat: 38, depth: 10, M: 7, dt, pre }),
    k = x => [x.lon, x.lat, x.depth, x.M].join(),
    t0 = Date.parse('2011-03-11T14:46:18+09:00'),
    QDAY = new Map([[k(q(142)), t0], [k(q(143)), t0 + 309000], [k(q(144)), t0 + 707000]]),
    at = L => load(['EEW_OLD_KEY', 'eewDayKey', 'pastAt'], { QDAY, EQS: L, Infinity }).pastAt();
  assert.equal(at([q(142, 0)]), t0);
  assert.equal(at([q(142, 0), q(143, 309), q(144, 707)]), t0);
  /* 本震を外して、2つ目から始める */
  assert.equal(at([q(143, 0), q(144, 398)]), t0 + 309000);
  assert.equal(at([q(143, 309), q(144, 707)]), t0 + 309000);
  /* 間隔を変えた・自分で置いた地震・一覧に無い地震 */
  assert.equal(at([q(142, 0), q(143, 60)]), 0);
  assert.equal(at([q(142, 0), q(150, 60)]), 0);
  assert.equal(at([q(142, 0, 0)]), 0);
});

/* ---------- 震源タブ（Version 347） ---------- */
const lim347 = { QMAX: 8, DTMAX: 4200, RATE_N: 4, RATE_T: 30, Math },
  dts = a => a && [...a].map(q => q.dt);
test('地震を足す：最後の地震の30秒後から。組はその中の間隔のまま', () => {
  const { qFit } = load(['rateOK', 'qFit'], lim347),
    q = (...d) => d.map(dt => ({ dt }));
  assert.deepEqual(dts(qFit(q(0), q(0))), [30]);
  assert.deepEqual(dts(qFit(q(0, 45), q(0, 6))), [75, 81]);
  /* 一覧が発生順でなくても、いちばん遅い地震の後 */
  assert.deepEqual(dts(qFit(q(0, 300, 20), q(0))), [330]);
  /* 元の組は書き換えない */
  const src = [{ M: 7, dt: 0 }];
  assert.equal(qFit(q(0), src)[0].M, 7);
  assert.equal(src[0].dt, 0);
});
test('地震を足す：8つ・70分・30秒間に4つを超えるものは足せない', () => {
  const { qFit } = load(['rateOK', 'qFit'], lim347),
    q = (...d) => d.map(dt => ({ dt }));
  assert.equal(dts(qFit(q(0, 30, 60, 90, 120, 150, 180), q(0))).length, 1);
  assert.equal(qFit(q(0, 30, 60, 90, 120, 150, 180), q(0, 6)), null);
  assert.equal(qFit(q(0, 30, 60, 90, 120, 150, 180, 210), q(0)), null);
  /* 1つなら70分で止めて足す。組は間隔が変わるので足さない */
  assert.deepEqual(dts(qFit(q(0, 4190), q(0))), [4200]);
  assert.equal(qFit(q(0, 1000), q(0, 3841)), null);
  /* 70分に4つあると、もう同じ時刻には足せない */
  assert.equal(qFit(q(4200, 4200, 4200, 4200), q(0)), null);
});
test('震源タブ：一覧・つまみ・ずれが1つの欄に入り、予想、過去の地震はその下', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    pane = html.slice(html.indexOf('id="p-src"'), html.indexOf('id="p-log"')),
    at = id => {
      assert.equal(pane.split('id="' + id + '"').length, 2, id + ' は1つだけ');
      return pane.indexOf('id="' + id + '"');
    },
    ids = ['qlist', 'qAdd', 'epi', 'm', 'd', 'qdt', 's', 'ty', 'pre', 'pastSec', 'pmAdd', 'presets', 'scen', 'recl'],
    pos = ids.map(at);
  assert.deepEqual([...pos].sort((a, b) => a - b), pos);
  /* 編集欄の中に折りたたみや別の見出しを挟まない */
  assert.equal(pane.slice(pos[1], pos[7]).includes('<h2'), false);
});

/* ---------- 震源タブ（Version 348） ---------- */
test('数値の直接入力：全角・単位つきを読み、範囲の外は端の値にする', () => {
  const { numIn } = load(['numIn'], { Math, String }),
    M = { lo: 2, hi: 10, dg: 1, un: '' },
    D = { lo: 0, hi: 700, dg: 0, un: 'km' },
    T = { lo: 0, hi: 4200, dg: 0, un: '秒後' },
    v = (t, o) => {
      const r = numIn(t, o);
      return r && [r.v, r.cut];
    };
  assert.deepEqual(v('6.5', M), [6.5, false]);
  assert.deepEqual(v('Ｍ６．５', M), [6.5, false]);
  assert.deepEqual(v('7.26', M), [7.3, false]);
  assert.deepEqual(v('99', M), [10, true]);
  assert.deepEqual(v('57km', D), [57, false]);
  assert.deepEqual(v('-3', D), [0, true]);
  assert.deepEqual(v('1分36秒後', T), [96, false]);
  assert.deepEqual(v('2分', T), [120, false]);
  assert.deepEqual(v('90分', T), [4200, true]);
  /* 分はずれだけ。数字でないもの・空は null（値を変えない） */
  for (const [t, o] of [['1分', D], ['', M], ['あ', M], ['1.2.3', M], ['-', D], ['1e3', D]]) assert.equal(numIn(t, o), null, t);
});
test('地図の番号：番号・×の近くだけ選び、外は震源を置く。重なりは順に選ぶ', () => {
  const { markHit } = load(['markHit'], { Math, Infinity }),
    m = (x, y) => ({ x, y, r: 6, nx: x + 16, ny: y - 6 }),
    A = [m(100, 100), m(200, 100)];
  assert.equal(markHit(216, 94, A, 0), 1);
  assert.equal(markHit(200, 100, A, 0), 1);
  assert.equal(markHit(150, 130, A, 0), -1);
  /* 選んでいる地震は、番号だけ（×の上は震源を少し動かすのに使う） */
  assert.equal(markHit(116, 94, A, 0), 0);
  assert.equal(markHit(98, 106, A, 0), -1);
  /* 近い2つは、押した所に近い方 */
  const B = [m(100, 100), m(112, 100)];
  assert.equal(markHit(130, 94, B, 0), 1);
  /* 同じ場所の3つは、押すたびに次へ */
  const C = [m(50, 50), m(50, 50), m(50, 50)];
  assert.deepEqual([0, 1, 2].map(s => markHit(66, 44, C, s)), [1, 2, 0]);
});
const LPC = [null, '#a1', '#a2', '#a3', '#a4'],
  LPT = [null, '#b1', '#b2', '#b3', '#b4'],
  TSU_COL = [null, '#c1', '#c2', '#c3', '#c4'];
test('予想の短い項目：元の内容（震度・地域の数・長周期・津波・警報・重ねた断り）が全部ある', () => {
  const { preRows } = load(['CLS_LABEL', 'CLS_COLOR', 'CLS_TXT', 'preRows'], { TSU_COL, LP_COLOR: LPC, LP_TXT: LPT }),
    f = o => [...preRows(o)].map(r => [...r].slice(0, 3).filter(Boolean).join('/')),
    col = o => [...preRows(o)].map(r => (r[3] ? [...r[3]].join() : '')),
    reg = (...c) => ({ gen: true, regs: c.map(cat => ({ cat })) });
  assert.deepEqual(f({ c: 9, n5: 20, lpMax: 4, ts: reg(3, 3, 2), n: 2, warn: true }), ['推計最大震度/7/5弱以上は20地域', '長周期地震動/階級4', '津波/津波警報/2予報区', '緊急地震速報/警報が出る見込み', '2つの地震を重ねた予想です']);
  assert.deepEqual(f({ c: 0, n5: 0, lpMax: 0, ts: { gen: false }, n: 1, warn: false }), ['推計最大震度/0', '長周期地震動/なし', '津波/心配はない見込み', '緊急地震速報/警報の基準に届かない見込み']);
  assert.ok(f({ c: 5, n5: 1, lpMax: 0, tsWait: true, n: 1 }).includes('津波/計算中…'));
  /* 値の色は震度・階級・津波の区分の色。震度0・なし・警報なしは塗らない（Version 349） */
  assert.deepEqual(col({ c: 9, n5: 20, lpMax: 4, ts: reg(3, 2), n: 2, warn: true }), ['#b40068,#fff', '#a4,#b4', '#c3,#fff', '#d4001a,#fff', '']);
  assert.deepEqual(col({ c: 5, n5: 1, lpMax: 0, ts: reg(2), n: 1, warn: false }), ['#ffe600,#111', '', '#c2,#111', '']);
  assert.deepEqual(col({ c: 0, n5: 0, lpMax: 0, ts: { gen: false }, n: 1 }), ['', '', '', '']);
  /* 津波情報を「発表しない」にしたときは津波の行を出さない */
  assert.equal(f({ c: 5, n5: 1, lpMax: 0, ts: null, n: 1 }).some(x => x.startsWith('津波')), false);
});
test('発生のずれは、分に直さず秒で出す（Version 349）', () => {
  const { fmtDt, dtTx } = load(['fmtDt', 'dtTx'], {});
  assert.deepEqual([0, 6, 90, 96, 4200].map(dtTx), ['最初', '6秒後', '90秒後', '96秒後', '4200秒後']);
  assert.equal(fmtDt(0), '0秒後');
});
test('帯の−＋：打ちかけの値から1つずつ、範囲の外へは出ない（Version 350）', () => {
  const { numStep } = load(['numIn', 'numStep'], { Math, String }),
    M = { lo: 2, hi: 10, dg: 1, un: '' },
    D = { lo: 0, hi: 700, dg: 0, un: 'km' },
    T = { lo: 0, hi: 4200, dg: 0, un: '秒後' };
  assert.equal(numStep('7.3', M, 7.3, 1), '7.4');
  assert.equal(numStep('7', M, 7.3, -1), '6.9');
  assert.equal(numStep('10', M, 10, 1), '10.0');
  assert.equal(numStep('2.0', M, 2, -1), '2.0');
  assert.equal(numStep('57', D, 30, 1), '58');
  /* 空・数字でないものは、今の値から */
  assert.equal(numStep('', T, 96, 1), '97');
  assert.equal(numStep('-', D, 30, -1), '29');
  /* 範囲の外は、端から */
  assert.equal(numStep('9999', T, 96, 1), '4200');
  assert.equal(numStep('9999', T, 96, -1), '4199');
  /* 0.1ずつ動かしても端数がたまらない */
  let v = '2.0';
  for (let i = 0; i < 80; i++) v = numStep(v, M, 2, 1);
  assert.equal(v, '10.0');
});
/* ---------- 「EEW｜震度｜津波」の自動の切り替えの設定（Version 351） ---------- */
test('画面の切り替え：「切り替えない」で続ける画面は、選んでいる画面 → 速報の画面 → 前に見ていた画面 → 津波 → 震度 の順', () => {
  const TS = { tsuShown: true, tsunami: { gen: true, regs: [{ cat: 3 }] } },
    live = () => [evW(0, 10, 100, [1])],
    over = () => [evW(0, 10, 40, [1])];
  /* 選んでいる画面 */
  let m = ivEnv(live(), TS, false);
  m.ivView('tsu');
  assert.equal(m.ivStay(m.sim), 'tsu');
  m.ivView('int');
  assert.equal(m.ivStay(m.sim), 'int');
  /* 速報の画面を出している間に震度速報が出たら EEW（表示が終わった後なら震度） */
  m = ivEnv(live(), { infoShown: false }, false);
  assert.equal(m.ivStay(m.sim), 'eew');
  m = ivEnv(over(), { infoShown: false }, false);
  m.$('tsu').hidden = true;
  assert.equal(m.ivStay(m.sim), 'int');
  /* 前に津波を見ていた・震度を見ていた・津波だけが出ていた */
  m = ivEnv(over(), { ...TS, infoShown: false, ivPrev: 'tsu' }, false);
  assert.equal(m.ivStay(m.sim), 'tsu');
  m = ivEnv(over(), { ...TS, infoShown: false, ivPrev: 'int' }, false);
  m.$('tsu').hidden = false;
  assert.equal(m.ivStay(m.sim), 'int');
  m = ivEnv(over(), { ...TS, infoShown: false }, false);
  m.$('tsu').hidden = false;
  assert.equal(m.ivStay(m.sim), 'tsu');
});
test('画面の切り替え：EEW のボタンが消えたとき、「切り替えない」では前に見ていた画面へ戻す', () => {
  const TS = { tsuShown: true, tsunami: { gen: true, regs: [{ cat: 3 }] } };
  for (const [iv, pv, want] of [[true, 'int', 'tsu'], [false, 'int', 'int'], [false, 'tsu', 'tsu'], [false, null, 'tsu']]) {
    const m = ivEnv([evW(0, 10, 100, [1])], TS, iv);
    if (pv) m.ivView(pv);
    m.ivView('eew');
    m.sim.t = 101;
    m.eewSwEnd();
    assert.equal(m.sim.ivView, want, `${iv} ${pv}`);
    assert.equal(m.btns(), want === 'int' ? 'int*|tsu' : 'int|tsu*');
  }
});
test('画面の切り替え：別の画面を見ている間の発表では地図を動かさず、その画面を選んだ時に寄せる', () => {
  const TS = { tsuShown: true, tsunami: { gen: true, regs: [{ cat: 3 }] } };
  let m = ivEnv([evW(0, 10, 40, [1])], TS, false);
  m.ivView('int');
  m.fitIv('tsu', 1, 2, 3, 4, 0.4);
  assert.equal(m.fits.length, 0);
  m.ivView('int', true); /* 同じ画面のままの更新では寄せない */
  assert.equal(m.fits.length, 0);
  m.ivView('tsu');
  assert.deepEqual(m.fits, [[1, 2, 3, 4, 0.4]]);
  m.ivView('int');
  m.ivView('tsu'); /* 寄せるのは1回だけ */
  assert.equal(m.fits.length, 1);
  m.fitIv('tsu', 5, 6, 7, 8, 0.4); /* 見ている画面の発表なら、その場で寄せる */
  assert.equal(m.fits.length, 2);
  /* 「自動で切り替える」では今までどおり、その場で寄せる */
  m = ivEnv([evW(0, 10, 40, [1])], TS, true);
  m.ivView('int');
  m.fitIv('tsu', 1, 2, 3, 4, 0.4);
  assert.equal(m.fits.length, 1);
});
/* ---------- 「過去の地震の発表」の置き場所（Version 352） ---------- */
test('詳細設定：「過去の地震の発表（津波も）」は「緊急地震速報」の先頭に1つだけあり、選択肢は変わらない', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    grp = name => {
      const i = html.indexOf('<summary>' + name + '<em');
      assert.ok(i > 0, name);
      return html.slice(i, html.indexOf('</details>', i));
    },
    ids = g => [...g.matchAll(/<(?:select|input) id="(\w+)"/g)].map(m => m[1]);
  const eew = grp('緊急地震速報');
  assert.equal(ids(eew)[0], 'cPast');
  assert.ok(ids(eew).includes('cWarnT'));
  assert.ok(!ids(grp('よく使う設定')).includes('cPast'));
  assert.equal(html.split('id="cPast"').length, 2);
  assert.match(eew, /<label for="cPast">過去の地震の発表（津波も）<\/label><select id="cPast"><option value="now">今の仕組みで発表<\/option><option value="then">当時の発表を再生<\/option><\/select>/);
});
/* ---------- 詳細設定の欄の並び（Version 353） ---------- */
test('詳細設定：4つの欄の項目と並び。どの項目も1つだけで、変更の印・既定に戻す・説明がある', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    grp = name => {
      const i = html.indexOf('<summary>' + name + '<em');
      assert.ok(i > 0, name);
      return [...html.slice(i, html.indexOf('</details>', i)).matchAll(/<(?:select|input|div class="nets"|button) id="(\w+)"/g)].map(m => m[1]);
    },
    G = {
      よく使う設定: ['cStyle', 'cRt', 'cTsu', 'cIv', 'cPf'],
      揺れの計算: ['cDip', 'cRup', 'cSd', 'cBias', 'cArc', 'cSig', 'cSeed', 'cSeedRs'],
      緊急地震速報: ['cPast', 'cNets', 'cDelay', 'cErr', 'cPlum', 'cWarn', 'cLpw', 'cArea', 'cWarnT', 'cDeep', 'cMis', 'cFake'],
      表示: ['cZoom', 'cWave', 'cWaveKeep', 'cMag', 'cExtra']
    };
  for (const k in G) {
    assert.deepEqual(grp(k), G[k], k);
    for (const id of G[k]) {
      assert.equal(html.split(' id="' + id + '"').length, 2, id);
      if (id === 'cSeedRs') continue;
      assert.match(html, new RegExp('\\n    ' + id + ": '"), '説明 ' + id);
      if (id !== 'cSeed' && id !== 'cFake') assert.match(html, new RegExp('\\n    ' + id + ': \\[\\(\\) =>'), '既定に戻す ' + id);
    }
  }
});

/* ---- Version 354：想定・過去の地震の追加と、一覧の値の見直し ---- */
test('一覧：起動時の地震は「首都直下」と、能登の本震は「複数の地震」と同じ値。前の値の共有リンクも当時の記録に当たる', () => {
  const { presetQ, SCEN, eewDayKey, EEW_OLD_KEY } = load(['PRESETS', 'presetQ', 'SCEN', 'EEW_OLD_KEY', 'eewDayKey']),
    pick = (q, o) => Object.fromEntries(Object.keys(o).map(k => [k, q[k]])),
    J = o => JSON.parse(JSON.stringify(o));
  const s = presetQ('首都直下'),
    html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    P = require('node:vm').runInNewContext('(' + html.match(/\n  let P = (\{[\s\S]*?\n  \});/)[1] + ')');
  assert.deepEqual(J(pick(P, s)), J(s));
  const n = presetQ('能登半島地震'),
    n2 = SCEN.find(x => x[0].startsWith('能登'))[1][1];
  assert.deepEqual(J(pick(n2, n)), J(n));
  assert.ok(SCEN.every(x => !x[0].includes('半割れ')));
  assert.equal(eewDayKey({ lon: 137.27, lat: 37.5, depth: 15, M: 7.6 }), eewDayKey(n));
  assert.equal(eewDayKey({ lon: 144.08, lat: 41.78, depth: 42, M: 8 }), eewDayKey(presetQ('十勝沖')));
  for (const k in EEW_OLD_KEY) assert.ok(!Object.hasOwn(EEW_OLD_KEY, EEW_OLD_KEY[k]));
});
test('一覧：想定と、足した過去の地震のすべりのムラが当たり、1923年の小断層の規模は約M7.9', () => {
  const { presetQ, aspDb, fltDb, FLT_1923, FLT_2024 } = load(['PRESETS', 'presetQ', 'FLT_2011', 'FLT_2003', 'FLT_1923', 'FLT_2024', 'ASP_NANKAI_S', 'ASP_NANKAI_A', 'ASP_DB', 'FLT_DB', 'aspDb', 'fltDb']);
  const cnt = { 首都直下: 1, 南海トラフ: 12, 日本海溝: 3, 千島海溝: 9, '阪神・淡路': 3, 関東大震災: 2, 十勝沖: 2 };
  for (const k in cnt) assert.equal(aspDb(presetQ(k)).s.length, cnt[k], k);
  /* 千島海溝の震源は2003年の十勝沖と同じ場所だが、規模が違うので小断層は使わない */
  assert.equal(fltDb(presetQ('千島海溝')), null);
  assert.equal(fltDb(presetQ('関東大震災')), FLT_1923);
  assert.equal(FLT_1923.length, 32);
  /* 2024年能登：地震の規模 Mw 7.5 と合う */
  near((Math.log10(FLT_2024.reduce((a, r) => a + 3.43e10 * r[4] * r[5] * 1e6 * r[9], 0)) - 9.1) / 1.5, 7.5, 0.1);
  const m0 = FLT_1923.reduce((a, r) => a + 3e10 * r[4] * r[5] * 1e6 * r[9], 0),
    mw = (Math.log10(m0) - 9.1) / 1.5;
  assert.ok(mw > 7.7 && mw < 8.1, String(mw));
});

/* ---- Version 355：「複数の地震」の関東大震災 ---- */
test('一覧：「複数の地震」の関東大震災は、本震が1つだけの項目と同じ値で、余震は記録の時刻に並び、上限の中に収まる', () => {
  const { presetQ, SCEN, eewDayKey } = load(['PRESETS', 'presetQ', 'SCEN', 'EEW_OLD_KEY', 'eewDayKey']),
    J = o => JSON.parse(JSON.stringify(o));
  const [n, L, at] = SCEN.find(x => x[0].startsWith('関東大震災'));
  const [m, ...a] = L;
  assert.deepEqual(J(m), { ...J(presetQ('関東大震災')), dt: 0 });
  assert.ok(L.length <= lim347.QMAX && L.at(-1).dt <= lim347.DTMAX);
  /* 発生時刻：3分後・4分半後（岐阜測候所の記録）と、気象庁の時刻 */
  const jst = d => new Date(Date.parse(at) + d * 1000 + 9 * 3600e3).toISOString().slice(0, 19);
  assert.equal(jst(0), '1923-09-01T11:58:32');
  assert.deepEqual(Array.from(a, q => q.dt).slice(0, 2), [180, 270]);
  assert.deepEqual(Array.from(a, q => jst(q.dt).slice(11)).slice(2), ['12:17:29', '12:23:54', '12:40:10', '12:47:57']);
  assert.deepEqual(Array.from(a, q => q.M), [7.2, 7.3, 6.4, 6.5, 6.5, 6.8]);
  /* 名前の「49分間」「余震6」は中身と同じ */
  assert.equal(n, '関東大震災 ' + Math.round(L.at(-1).dt / 60) + '分間（M7.9＋余震' + a.length + '）');
  assert.equal(new Set(L.map(eewDayKey)).size, L.length);
});

/* ---- Version 356：不具合の修正と、重い準備の区切り ---- */
test('震度の追加：複数の地震では、その震度速報の地震の震度（c.Ip）で出す', () => {
  const log = [],
    sim = { lateT0: 0, infoMaxC: 5, lateMax0: null, lateTag: '②<br>', lateQ: [{ name: '甲市', I: 6.2, Ip: 4.7 }, { name: '乙市', I: 5.1, Ip: 5.1 }] },
    { lateFlush } = load(['CLS_LABEL', 'cls', 'lateFlush'], { sim, LATE_BATCH: 1, clockStr: () => '', addLog: h => log.push(h), notifyLog: () => {} });
  lateFlush(10);
  assert.equal(log.length, 1);
  assert.match(log[0], /震度5強：乙市　震度5弱：甲市（計2市区町村）/);
  assert.equal(sim.lateQ.length, 0);
});
test('遠地の津波：再生の範囲より後に届く太平洋の巨大地震は「影響なし」と言わない', () => {
  const { tsuLate } = load(['D2R', 'gcKm', 'tsuLate'], { SIM_MAX: 18000 }),
    q = (lon, lat, M, depth) => ({ lon, lat, M, depth });
  assert.equal(tsuLate(q(-72.9, -36.1, 8.8, 35)), true, 'チリ（西経）');
  assert.equal(tsuLate(q(287.1, -36.1, 8.8, 35)), true, 'チリ（東経で表した値）');
  assert.equal(tsuLate(q(-147.6, 61, 9.2, 25)), true, 'アラスカ');
  assert.equal(tsuLate(q(160, 52.8, 9, 30)), false, 'カムチャツカは範囲の中で届く');
  assert.equal(tsuLate(q(95.9, 3.3, 9.1, 30)), false, 'スマトラはインド洋');
  assert.equal(tsuLate(q(-72.9, -36.1, 7.5, 35)), false, 'M8未満');
  assert.equal(tsuLate(q(-72.9, -36.1, 8.8, 300)), false, '深い地震');
});
test('fmtLL：西経を負の値で渡しても、360度を足した値と同じ表記', () => {
  const { fmtLL } = load(['fmtLL']);
  assert.equal(fmtLL(-72.9, -36.1), '南緯36.1度　西経72.9度');
  for (const x of [-179.5, -100, -0.4]) assert.equal(fmtLL(x, 10), fmtLL(x + 360, 10));
  assert.equal(fmtLL(-180, 0), '北緯0.0度　東経180.0度');
});
test('画像の展開：途中で区切っても、一気に済ませても、zlib で展開した結果と同じ', () => {
  const zlib = require('node:zlib'),
    N = 200000,
    a = new Uint8Array(N);
  let z = 7;
  /* 同じ値が続く所・細かい模様・でたらめな所を混ぜる */
  for (let i = 0; i < N; i++) a[i] = i < 90000 ? (i / 7000) | 0 : i < 150000 ? (i * i) >> 9 : (z = (z * 48271) % 2147483647) & 255;
  for (const o of [{}, { strategy: zlib.constants.Z_RLE }, { strategy: zlib.constants.Z_FIXED }, { level: 0 }]) {
    let late = false;
    const { inflateG } = load(['inflateG'], { jobLate: () => late }),
      run = () => {
        const g = inflateG(new Uint8Array(zlib.deflateSync(a, o)));
        let n = 0,
          r;
        while (!(r = g.next()).done) n++;
        return [Buffer.from(r.value), n];
      };
    const [x] = run();
    late = true;
    const [y, n] = run();
    assert.ok(x.equals(Buffer.from(a)) && y.equals(x), JSON.stringify(o));
    if (o.level !== 0) assert.ok(n > 5, '区切りの数 ' + n);
  }
});
test('重い準備は、ジョブの中では区切って進める（一気に済ませる版を直接呼ばない）', () => {
  const has = (f, re) => assert.match(pick(f), re, f);
  has('seaDepthG', /yield\* pngGray8G\(SEA_DEP\)/);
  has('tsuDelayG', /yield\* seaDepthG\(\)/);
  has('buildSeaGridG', /yield\* sgLandBuildG\(\)/);
  has('initRoomG', /yield\* woodFieldG\(\)/);
  has('pngGray8G', /yield\* inflateG\(/);
  has('seaJobGet', /yield\* tstnInitG\(\)/);
});
/* ---- Version 357：共有リンク・保存データ・オフラインの扱い ---- */
test('共有リンク：展開した後の大きさに上限があり、普通の大きさはそのまま読める', async () => {
  const zlib = require('node:zlib'),
    { streamBytes } = load(['streamBytes'], { Blob, Response, Uint8Array }),
    z = n => zlib.deflateRawSync(Buffer.alloc(n, 65));
  assert.equal((await streamBytes(z(5000), DecompressionStream, 'deflate-raw', 100000)).length, 5000);
  assert.equal((await streamBytes(z(100000), DecompressionStream, 'deflate-raw', 100000)).length, 100000);
  await assert.rejects(streamBytes(z(3e6), DecompressionStream, 'deflate-raw', 100000), /形式/);
  assert.match(pick('decodeShare'), /DecompressionStream, 'deflate-raw', 100000\)/);
});
test('clampN：数にできない値は既定値にし、例外にしない', () => {
  const { clampN } = load(['clampN']);
  assert.equal(clampN({ toString: 1, valueOf: 1 }, 0, 10, 5), 5);
  assert.equal(clampN([], 0, 10, 5), 5);
  assert.equal(clampN('7', 0, 10, 5), 7);
  assert.equal(clampN(99, 0, 10, 5), 10);
});
test('保存した各地の震度：形の違うデータは使わない', () => {
  const T = '2026/11/19 02:22',
    ok = { lat: 32.3, lon: 130.4, depth: 10, M: 5.7, mx: 45, pts: [['熊本県', '芦北町', 45]], mt: { strike: 10, dip: 20, rake: 90, src: 'USGS' }, mtd: true },
    run = v => {
      const r = { t: T, name: 'x', lat: 32, lon: 130, depth: 5, M: 5, mx: 45 },
        { recCacheApply } = load(['REC_SC', 'OBS_RNG', 'recHypo', 'recCacheApply'], { recCacheGet: () => ({ [T]: v }) });
      recCacheApply([r]);
      return r;
    };
  assert.equal(run(ok).depth, 10);
  assert.equal(run(ok).mt.strike, 10);
  for (const b of [{ depth: '<b>10</b>' }, { depth: '10' }, { M: '5.7' }, { lat: null }, { mx: 'constructor' }, { pts: [['熊本県', '芦北町', 'x']] }, { pts: [null] }]) {
    const r = run(Object.assign({}, ok, b));
    assert.equal(r.got, undefined, JSON.stringify(b));
    assert.equal(r.depth, 5);
  }
  assert.equal(run(Object.assign({}, ok, { mt: { strike: 'x', dip: 1, rake: 1 } })).mt, undefined);
  assert.doesNotMatch(pick('numTx'), /innerHTML/);
});
test('sw.js：シミュレーターの画面だけを受け持ち、直接開いた画像などには触らない', () => {
  const fs = require('node:fs'),
    path = require('node:path'),
    vm = require('node:vm'),
    on = {},
    B = 'https://example.github.io/app/',
    put = [],
    cache = { put: (k, r) => (put.push(k), Promise.resolve()), match: () => Promise.resolve(null) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), {
    self: { location: { href: B + 'sw.js?v=1', origin: 'https://example.github.io' }, addEventListener: (k, f) => (on[k] = f) },
    URL, Promise, setTimeout, clearTimeout, Response,
    caches: { open: () => Promise.resolve(cache) },
    fetch: () => Promise.resolve(new Response('x'))
  });
  const hit = (u, mode) => {
    let n = 0;
    on.fetch({ request: { method: 'GET', url: B + u, mode, headers: new Headers() }, waitUntil: () => {}, respondWith: () => n++ });
    return n;
  };
  assert.equal(hit('', 'navigate'), 1);
  assert.equal(hit('?a=1', 'navigate'), 1);
  assert.equal(hit('index.html', 'navigate'), 1);
  assert.equal(hit('og.png', 'navigate'), 0);
  assert.equal(hit('version.json', 'navigate'), 0);
  assert.equal(hit('data/map.js', 'no-cors'), 1);
});
/* ---- Version 358：室内の揺れの波形・建物の揺れ・家具のロッキング ---- */
const MO_NAMES = [
  'FFT_T', 'fftTab', 'fftPass', 'fftG', 'moParts', 'moEnv', 'moFill', 'MO_BD', 'moBand', 'buildMotionQG', 'moDisp', 'moFit',
  'clamp01', 'cornerF', 'pgaFromI', 'jmaFilt', 'jmaI', 'selectK', 'selRange', 'swapF', 'svaMaxG', 'rng', 'VR', 'ASP_SP', 'BL_SHAPE', 'vS', 'vP'
];
const run = g => {
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
};
/* 地点と震源を差し替えて、地表の波形を1つ作る。A＝断層の要素（null なら点の震源） */
function moMake(o) {
  const m = Object.assign({ X: 40, R: 45, s: 10, u: 30, sc: 0, uc: 0, tP: 7, tS: 12 }, o.m),
    S = load(MO_NAMES, {
      jobLate: () => false,
      SITE: { lon: 139.7, lat: 35.7 },
      siteArv: () => 1.4,
      trueAt: () => ({ I: o.I, lp: o.lp, m }),
      durOf: () => o.Td || 12,
      basinAmp: () => 1.5,
      basinLog: () => o.bas || 0,
      basinW: () => 1,
      geo: () => ({ fc: 0.2, ux: 0, uy: 1, cd: 0.9, sd: 0.4 }),
      aspG: () => o.A || null,
      outageDips: () => []
    });
  return { S, m, mo: run(S.buildMotionQG({ M: o.M || 7, depth: 12 }, o.qk || 0)) };
}
/* 波形から計測震度を求め直す（できあがった ax・ay・az だけを使う） */
function moI(S, mo) {
  const N = Math.pow(2, Math.ceil(Math.log2(mo.n))),
    q = new Float32Array(N);
  for (const k of ['ax', 'ay', 'az']) {
    const re = new Float64Array(N),
      im = new Float64Array(N);
    re.set(mo[k]);
    run(S.fftG(re, im, 0));
    for (let i = 0; i < N; i++) {
      const w = i ? S.jmaFilt(Math.min(i, N - i) / (N * mo.DT)) : 0;
      re[i] *= w;
      im[i] *= w;
    }
    run(S.fftG(re, im, 1));
    for (let i = 0; i < N; i++) q[i] += re[i] * re[i];
  }
  return S.jmaI(q.map(Math.sqrt), mo.DT);
}
test('fftG：定義どおりに計算した値と同じで、逆変換で元に戻る（長さは4の累乗でも、その2倍でも）', () => {
  const S = load(['FFT_T', 'fftTab', 'fftPass', 'fftG', 'rng'], { jobLate: () => false }),
    r = S.rng(5);
  for (const N of [16, 32, 1024, 2048]) {
    const a = Float64Array.from({ length: N }, () => r() - 0.5),
      b = Float64Array.from({ length: N }, () => r() - 0.5),
      x = a.slice(),
      y = b.slice();
    run(S.fftG(x, y, 0));
    for (const k of [0, 1, 5, N / 2, N - 3]) {
      let re = 0,
        im = 0;
      for (let i = 0; i < N; i++) {
        const c = Math.cos((2 * Math.PI * k * i) / N),
          s = -Math.sin((2 * Math.PI * k * i) / N);
        re += a[i] * c - b[i] * s;
        im += a[i] * s + b[i] * c;
      }
      assert.ok(Math.abs(x[k] - re) < 1e-9 && Math.abs(y[k] - im) < 1e-9, N + '/' + k);
    }
    run(S.fftG(x, y, 1));
    for (let i = 0; i < N; i++) assert.ok(Math.abs(x[i] - a[i]) < 1e-12 && Math.abs(y[i] - b[i]) < 1e-12);
  }
});
test('moEnv・moBand：届く前は0、合計は与えた強さ、周期の帯は重ねると元の強さになる', () => {
  const S = load(['moEnv', 'MO_BD', 'moBand', 'clamp01']),
    E = new Float64Array(4000);
  S.moEnv(E, 0, 0.05, 20, 10, 3, 0, 30);
  let s = 0,
    k = 0;
  for (let i = 0; i < E.length; i++) {
    if (i * 0.05 < 20) assert.equal(E[i], 0);
    s += E[i] * 0.05;
    if (E[i] > E[k]) k = i;
  }
  assert.ok(Math.abs(s - 3) < 0.03, '合計 ' + s);
  assert.ok(Math.abs(k * 0.05 - 22) < 0.1, '最大の時刻 ' + k * 0.05);
  for (let f = 0.03; f < 20; f *= 1.07) {
    let q = 0;
    for (let b = 0; b <= S.MO_BD.length; b++) q += S.moBand(b, f) ** 2;
    assert.ok(Math.abs(q - 1) < 1e-9, f + 'Hz ' + q);
  }
});
test('室内の揺れの波形：震度と長周期の強さが推定値と合い、P波の前は動かず、終わりは止まる', () => {
  for (const o of [{ I: 6.2, lp: 80 }, { I: 4.1, lp: 12, M: 6.5 }, { I: 5.1, lp: 90, M: 8.5, Td: 90, bas: 0.33, m: { X: 300, R: 300, tP: 45, tS: 80 } }, { I: 2.3, lp: 0.2, M: 4.5 }]) {
    const { S, m, mo } = moMake(o),
      nm = 'I=' + o.I;
    assert.ok(Math.abs(moI(S, mo) - o.I) < 0.03, nm + ' → ' + moI(S, mo));
    if (o.lp > 0.5) {
      const sv = run(S.svaMaxG(mo.ax, mo.ay, mo.DT));
      assert.ok(Math.abs(Math.log(sv / o.lp)) < 0.15, nm + ' Sva ' + o.lp + ' → ' + sv);
    }
    const iP = Math.floor(m.tP / mo.DT);
    for (const k of ['ax', 'ay', 'az', 'dx', 'dy', 'dz']) {
      assert.ok(mo[k].every(Number.isFinite), nm + ' ' + k);
      for (let i = 0; i < iP - 1; i++) assert.equal(mo[k][i], 0);
    }
    assert.ok(Math.hypot(mo.ax[mo.n - 1], mo.ay[mo.n - 1]) < 0.05 * mo.pga);
    /* P波の間は、S波の後より弱い */
    const pk = (a, b) => {
      let v = 0;
      for (let i = Math.floor(a / mo.DT); i < Math.min(mo.n, b / mo.DT); i++) v = Math.max(v, Math.hypot(mo.ax[i], mo.ay[i]));
      return v;
    };
    assert.ok(pk(m.tP, m.tS - 0.5) < 0.5 * pk(m.tS, mo.tEnd), nm + ' P波');
  }
});
test('室内の揺れの波形：同じ地震は毎回同じ、強く壊れた所が2つ離れていれば強い揺れの山も2つ', () => {
  const R = (s0, t) => ({ s0, s1: s0 + 20, w0: 0, w1: 20, t }),
    A = { n: 1, eS: [0], eU: [0], eZ: [400], eT: [0], es: 10, wI: [1], a0: 100, R: [R(0, 5), R(0, 65)] },
    o = { I: 5.6, lp: 60, M: 8.8, Td: 90, A, m: { X: 60, R: 65, tP: 10, tS: 17 } },
    a = moMake(o).mo,
    b = moMake(o).mo;
  const same = q => a.n === q.n && a.ax.every((v, i) => v === q.ax[i]);
  assert.ok(same(b));
  assert.ok(!same(moMake(Object.assign({}, o, { qk: 1 })).mo));
  const rms = (t0, t1) => {
    let s = 0;
    for (let i = Math.floor(t0 / a.DT); i < t1 / a.DT; i++) s += a.ax[i] ** 2 + a.ay[i] ** 2;
    return Math.sqrt((s * a.DT) / (t1 - t0));
  };
  const p1 = rms(24, 36),
    mid = rms(55, 75),
    p2 = rms(84, 96);
  assert.ok(p1 > 2.5 * mid && p2 > 2.5 * mid, [p1, mid, p2].map(Math.round).join(' / '));
});
test('moDisp：周期2秒の揺れの変位は、加速度÷角振動数の2乗。揺れの前には動かない', () => {
  const { moDisp } = load(['moDisp']),
    DT = 0.02,
    w = Math.PI,
    a = new Float32Array(3000),
    d = new Float32Array(3000);
  for (let i = 1000; i < 3000; i++) a[i] = 100 * Math.sin(w * (i - 1000) * DT);
  moDisp(a, d, DT, 0);
  for (let i = 0; i <= 1000; i++) assert.equal(d[i], 0);
  let mx = 0;
  for (let i = 2600; i < 3000; i++) mx = Math.max(mx, Math.abs(d[i]));
  assert.ok(Math.abs(mx - 1 / (w * w)) < 0.01, 'm ' + mx);
});
test('建物の揺れ：弱い揺れでは前と同じ倍率、強い揺れでは軟らかくなって倍率が下がる。超高層は変わらない', () => {
  const n = 2000,
    DT = 0.02,
    amp = (bldKey, floorNo, T, g) => {
      const { applyBuildingG } = load(['BLD', 'BLD_H', 'applyBuildingG'], { jobLate: () => false, bldKey, floorNo, Float32Array }),
        z = () => new Float32Array(n),
        mo = { n, DT, ax: z(), ay: z(), az: z(), dx: z(), dy: z() };
      for (let i = 0; i < n; i++) mo.ax[i] = g * Math.sin((2 * Math.PI * i * DT) / T);
      run(applyBuildingG(mo));
      return mo.fx.reduce((a, v) => Math.max(a, Math.abs(v)), 0) / g;
    };
  for (const [b, f, T] of [['wood', 2, 0.35], ['rc', 10, 0.6]]) {
    const lo = amp(b, f, T, 1),
      hi = amp(b, f, T, 500);
    assert.ok(lo > 8, b + ' 弱 ' + lo);
    assert.ok(hi < 0.5 * lo, b + ' 強 ' + hi);
  }
  assert.ok(Math.abs(amp('tall', 20, 1, 1) - amp('tall', 20, 1, 300)) < 1e-3);
});
test('家具のロッキング：家具は床に着く前に支え始めず、小物は前と同じように早めに支える', () => {
  const cts = [],
    PHY = { dt: 1 / 120, slop: 0.001 },
    { planeCts } = load(['planeCts'], { PHY, RUG: [9, 9, 9, 9], RW: 3, RD: 3, PLANE_ID: 1, addCt: (b, _, k, x, y, z, nx, ny, nz, pen) => (cts.push(pen), null) }),
    go = (part, y, vy) => {
      cts.length = 0;
      planeCts({ W: [0, y, 0], PL: [0], v: [0, vy, 0], w: [0, 0, 0], p: [0, 1, 0], mu: 0.5, part, id: 1 });
      return cts.slice();
    };
  /* 5mm 上から 0.7m/s で落ちてくる角（次のステップで床を越える） */
  assert.equal(go(true, 0.005, -0.7).length, 1);
  assert.equal(go(false, 0.005, -0.7).length, 1);
  /* 5.5mm 上（次のステップで床の少し下、許しているすき間まで）なら、家具はまだ支えない */
  assert.equal(go(true, 0.0055, -0.7).length, 1);
  assert.equal(go(false, 0.0055, -0.7).length, 0);
  /* 床にほぼ着いているときのすき間は、押し返さない */
  assert.equal(Math.abs(go(false, 0.0003, 0)[0]), 0);
  assert.ok(go(true, 0.0003, 0)[0] < 0);
});
test('部屋の揺れ：上下に動くとき、外の地面も同じだけ動き、床が地面の下に隠れない', () => {
  const room = { position: { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } } },
    ground = { position: { y: 0 } },
    { GND_Y, roomSway } = load(['GND_Y', 'roomSway'], { RM: { R3: { room, ground } }, sampleMo: a => a });
  for (const dz of [-0.9, -0.2, 0, 0.1, 0.9]) {
    roomSway({ fdx: 0.1, fdy: 0.2, dz }, 1);
    assert.equal(room.position.y, Math.max(-0.3, Math.min(0.3, dz)));
    assert.ok(Math.abs(room.position.y - ground.position.y + GND_Y) < 1e-12);
  }
});
/* ---- Version 359：震源の真上で深さ0km ---- */
test('室内の揺れの波形：震源が深さ0kmで地点の真上でも、無効な値にならず、震源だけが極端に強くならない', () => {
  const A = { n: 2, eS: [-8, 8], eU: [0, 0], eZ: [34, 34], eT: [3, 3], es: 8, wI: [1, 1], a0: 100, R: [{ s0: 4, s1: 12, w0: 0, w1: 8 }] },
    make = R => moMake({ I: 6.3, lp: 60, M: 7, A, m: { X: 3, R, s: 0, u: 0, tP: R / 6.3, tS: 3 / 3.6 } }).mo;
  /* 最初の2.5秒（震源からの波）が、揺れ全体に占める割合 */
  const share = mo => {
    let a = 0,
      b = 0;
    for (let i = 0; i < mo.n; i++) {
      const v = mo.ax[i] ** 2 + mo.ay[i] ** 2;
      if (i * mo.DT < 2.5) a += v;
      b += v;
    }
    return a / b;
  };
  const s3 = share(make(3));
  for (const R of [0, 0.1, 0.5, 1]) {
    const mo = make(R);
    assert.ok(mo.pga > 100 && Number.isFinite(mo.pga), R + 'km pga ' + mo.pga);
    for (const k of ['ax', 'ay', 'az', 'dx', 'dy', 'dz']) assert.ok(mo[k].every(Number.isFinite), R + 'km ' + k);
    assert.ok(Math.abs(share(mo) - s3) < 0.15, R + 'km ' + share(mo) + ' / 3km ' + s3);
  }
});
/* ---- Version 360：地震の起こる時刻・時刻の移動 ---- */
test('地震の起こる時刻：朝・昼・夜は日本時間のその日の時刻、今の時刻のままなら0', () => {
  const at = (iso, h) => {
    const { todAt, TODS } = load(['TODS', 'todAt'], { tod: h });
    assert.ok(TODS.includes(h));
    return todAt(Date.parse(iso));
  };
  assert.equal(at('2026-12-28T01:56:00+09:00', 0), 0);
  for (const h of [8, 12, 21])
    for (const t of ['00:00:00', '01:56:00', '08:59:59', '09:00:00', '23:59:59'])
      assert.equal(at('2026-12-28T' + t + '+09:00', h), Date.parse('2026-12-28T' + String(h).padStart(2, '0') + ':00:00+09:00'), h + '時 ' + t);
});
test('地震の起こる時刻：8時・12時は一年中・全国で昼、21時は夜（端末の時刻帯によらない）', () => {
  const { sunPos } = load(['sunPos'], { D2R: Math.PI / 180, Date });
  for (const day of ['2026-06-21', '2026-12-22', '2027-03-20'])
    for (const [lon, lat] of [[145.5, 43.3], [139.7, 35.7], [130.4, 33.6], [127.7, 26.2]])
      for (const [h, noon] of [['08', 1], ['12', 1], ['21', 0], ['02', 0]]) {
        const p = sunPos(Date.parse(day + 'T' + h + ':00:00+09:00'), lon, lat);
        assert.equal(p.h > p.r && p.h < p.s ? 1 : 0, noon, [day, h, lon, lat].join());
        assert.equal(p.alt > -0.9 ? 1 : 0, noon, '高さ ' + [day, h, lon, lat].join());
      }
});
test('津波の観測：「次に変わりうる時刻」より前は、観測値が変わらない', () => {
  const { tWave, wvAt, wvNext, wvOver } = load(['tWave', 'wvAt', 'wvNext', 'wvOver'], {});
  let s = 5;
  const g = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let skip = 0;
  for (let n = 0; n < 200; n++) {
    const w = tWave(600 + 3000 * g(), 0.05 + 8 * g() ** 3, g() < 0.5 ? 1 : -1, 60 * (8 + 40 * g()), g, g() < 0.7, g());
    for (let k = 0; k < 20; k++) {
      const tau = w.t0 + w.T * (-0.5 + (w.kMax + 4) * g()),
        v = wvAt(w, tau),
        nx = wvNext(w, tau, v),
        end = Math.min(nx, tau + 12 * w.T),
        h = 0.05 + 3 * g(),
        ov = wvOver(w, tau, h);
      assert.ok(nx >= tau || !v);
      if (nx > tau + 10) skip++;
      for (let i = 0; i < 40; i++) {
        const t = tau + (end - tau) * (i / 40);
        assert.deepEqual(wvAt(w, t), v, 'n' + n + ' tau' + tau + ' t' + t);
      }
      /* 高さ h を超えるまで */
      if (!v || v.mx <= h) {
        const e2 = Math.min(ov, tau + 12 * w.T);
        for (let i = 0; i < 40; i++) {
          const x = wvAt(w, tau + (e2 - tau) * (i / 40));
          assert.ok(!x || x.mx <= h + 1e-9, '高さ ' + h + ' 実際 ' + (x && x.mx));
        }
      }
    }
  }
  assert.ok(skip > 500, '変わらない間が見つかった数 ' + skip);
});
test('緊急地震速報の予測の先読み：再生中の処理（0.5秒ごと）と同じ時刻・同じ値を、1回ずつ置く', () => {
  const runMemo = new Map(),
    n = [],
    { eewAheadG, ewNext } = load(['eewAheadG', 'EW_PUB', 'ewT0', 'EW_FT', 'ewN', 'ewNext'], { cfg: { delay: 3 }, runMemo, jobLate: () => false, ewLOf: () => ({ t: 0, out: { length: 1e9 } }), estimate: (e, t) => ({ M: t }), predictAreas: (est, t, e) => (n.push(t), [est.M, t, e.k]) });
  const e = { k: 1, firstDet: 12.345678, tauConv: 30, finT: 44.4, nextTick: 12.345678 + 3.21, eewDone: false };
  runMemo.set('p1|' + (e.nextTick + 0.5), 'x');
  for (const _ of eewAheadG(e)) assert.fail('区切りは時間切れのときだけ');
  let t = e.nextTick;
  const want = [];
  while (t <= e.firstDet + 45.4) {
    want.push(t);
    t = ewNext(e, t);
  }
  assert.deepEqual([...runMemo.keys()].sort(), want.map(x => 'p1|' + x).sort());
  assert.equal(runMemo.get('p1|' + want[1]), 'x');
  assert.equal(n.length, want.length - 1);
  assert.ok(n.length > 80);
  assert.deepEqual([...runMemo.get('p1|' + want[2])], [want[2], want[2], 1]);
});

/* ===== 地震波の揺れの計算（Version 361） ===== */
const GMF = ['slabZ', 'slabAz', 'SLAB', 'segMesh', 'fltMesh', 'meshPts', 'meshX', 'meshInv', 'FLT_2024', 'SEG_DB', 'rupNz', 'NZ_A', 'vnoise', 'hash2', 'clamp01', 'DIR_A', 'fLen', 'faultLen', 'DIP', 'DIP_RND', 'strRnd', 'qRnd', 'dipOf', 'rupOf', 'fwrOf', 'sRange', 'geo', 'metrics', 'vP', 'VF_D', 'vS', 'vFar', 'cornerF', 'VF', 'arcSide0', 'arcSide', 'MW_CR', 'mwRaw', 'ASP_SP', 'ASP_NANKAI_S', 'ASP_NANKAI_A', 'ASP_DB', 'aspDb', 'aspRnd', 'aspRects', 'aspCover', 'aspG', 'aspTerm', 'NL', 'siteLog', 'GM', 'gmBands', 'gmPeak', 'gmPhs', 'gmPath', 'gmSrc', 'gmRaw', 'gmNode', 'gmI', 'gmSite', 'VR'];
const gmLoad = cfg => {
  const T = load(GMF, { cfg, D2R: Math.PI / 180, ST: [], ASP_OUT: [0, 0], arcMemo: new Map(), atob });
  T.at = (q, lon, lat, arv = 1) => T.gmI(q, T.gmSrc(q), T.metrics(q, lon, lat), lon, lat, arv);
  return T;
};
const gmCfg = o => Object.assign({ nl: true, arc: true, sigma: 0, bias: 0, seed: 1 }, o);

test('揺れの計算：近いほど・規模が大きいほど・地盤が軟らかいほど強く、どんな値でも無効にならない', () => {
  const T = gmLoad(gmCfg());
  for (const type of ['crustal', 'inter', 'intra'])
    for (const depth of [0, 10, 60, 121, 700])
      for (const M of [2, 4, 5.9, 6, 7.5, 9, 10]) {
        const q = { lon: 139.7, lat: 35.7, depth, M, strike: 45, type, dt: 0, pre: 0 };
        for (const [a, b] of [[139.7, 35.7], [141, 38.3], [127.7, 26.2], [153.98, 24.28]]) assert.ok(Number.isFinite(T.at(q, a, b, 1.4)), [type, depth, M, a].join(' '));
      }
  /* 傾斜角・破壊の向きを決めて比べる */
  const Q = M => ({ lon: 139, lat: 36, depth: 10, M, strike: 45, type: 'crustal', dipU: 45, rupU: 'bi', dt: 0, pre: 0 });
  let p = 9;
  for (const x of [0.1, 0.3, 0.6, 1, 1.5, 2]) {
    const v = T.at(Q(5.5), 139 + x, 36);
    assert.ok(v < p);
    p = v;
  }
  p = -9;
  for (let M = 40; M <= 75; M++) {
    const v = T.at(Q(M / 10), 139.4, 36.1);
    assert.ok(v > p - 0.12, `M${M / 10}`);
    p = v;
  }
  assert.ok(T.at(Q(6), 139.5, 36, 2) > T.at(Q(6), 139.5, 36, 1) + 0.15);
});

test('揺れの計算：節点の間の補間は、直接の計算と同じ（差は震度0.1未満）', () => {
  const T = gmLoad(gmCfg());
  const qs = [
    { lon: 137.27, lat: 37.495, depth: 16, M: 7.6, mw: 7.5, strike: 47, type: 'crustal', dip: 37, len: 120, fwr: 0.42, pre: 1 },
    { lon: 135.8, lat: 33.3, depth: 20, M: 9.1, mw: 9.1, strike: 242, type: 'inter', dip: null, rup: 'bi', len: 730, fwr: 0.55, pre: 1 },
    { lon: 139.16, lat: 35.41, depth: 13, M: 5.3, strike: 45, type: 'crustal', pre: 0 }
  ];
  for (const q of qs)
    for (const [a, b] of [[139.7, 35.7], [137.2, 36.7], [136.9, 35.2], [138.9, 36.4], [135.5, 34.7]]) {
      const v = T.at(q, a, b, 1.3),
        keep = [T.GM.xd, T.GM.xf];
      T.GM.xd = T.GM.xf = 1e9;
      const d = T.at(q, a, b, 1.3);
      [T.GM.xd, T.GM.xf] = keep;
      assert.ok(Math.abs(v - d) < 0.1, `M${q.M} ${a},${b} ${v} ${d}`);
    }
});

test('揺れの計算：異常震域（深い地震は真上より太平洋側が強い。設定で切ると出ない）', () => {
  const q = () => ({ lon: 137.423, lat: 33.84, depth: 362, M: 6.4, strike: 200, type: 'intra', pre: 0 });
  const on = gmLoad(gmCfg()),
    off = gmLoad(gmCfg({ arc: false }));
  const d = T => T.at(q(), 140.47, 36.37) - T.at(q(), 136.5, 34.7);
  assert.ok(d(on) > 0.7, `水戸−津 ${d(on)}`);
  assert.ok(d(off) < 0.1);
});

test('揺れの計算：震源の強さ（応力降下量）2倍で震度が約0.4上がり、破壊が向かう側が強い', () => {
  const T = gmLoad(gmCfg());
  const Q = o => Object.assign({ lon: 139, lat: 36, depth: 12, M: 6.8, strike: 0, type: 'crustal', dip: 90, pre: 0 }, o);
  for (const M of [5, 6.8, 8]) near(T.at(Q({ M, sdU: 2 }), 139.6, 36.2) - T.at(Q({ M }), 139.6, 36.2), 0.4, 0.1);
  const a = T.at(Q({ rupU: 'fw' }), 139, 36.7),
    b = T.at(Q({ rupU: 'bw' }), 139, 35.3);
  /* 走向0°の「断層の向きへ」は北へ。北の地点は fw、南の地点は bw が近づく側 */
  assert.ok(a > T.at(Q({ rupU: 'bw' }), 139, 36.7) && b > T.at(Q({ rupU: 'fw' }), 139, 35.3));
});

/* 気象庁「地震・火山月報（防災編）」の計測震度から、地震ごとに8地点を抜き出したもの：[経度, 緯度, 表層地盤増幅率, 実測の揺れやすさ, 計測震度] */
test('揺れの計算：実際の計測震度に近い（7つの地震・56地点）', () => {
  const T = gmLoad(gmCfg());
  const D = [
    ['能登 M7.6', {lon: 137.27, lat: 37.495, depth: 16, M: 7.6, type: 'crustal', strike: 47, mw: 7.5, pre: 1}, [[138.97, 37.87, 1.9, 0.37, 5.4], [137.8, 37.02, 1.13, -0.23, 4.5], [138.21, 36.4, 1.05, -0.25, 3.5], [139.74, 36.23, 1.67, -0.08, 3], [141.06, 38.51, 1.37, 0.27, 2.7], [140.58, 39.81, 0.73, 0.06, 2.4], [139.69, 35.49, 1.65, 0.21, 2.1], [140.63, 37.28, 0.65, 0.19, 1.5]]],
    ['福島県沖 M7.4', {lon: 141.622, lat: 37.697, depth: 57, M: 7.4, type: 'intra', strike: 188, mw: null, pre: 1}, [[141.12, 38.77, 1.65, 0.43, 5.7], [141.01, 38.33, 1.08, -0.11, 5.1], [141.17, 39.7, 0.97, 0.6, 4.4], [139.7, 36.13, 2.72, -0.2, 3.9], [140.59, 39.07, 0.77, -0.41, 3.5], [140.5, 40.66, 1.77, 0.13, 3.2], [138.93, 36.12, 0.67, -0.23, 2.8], [139.09, 35.8, 0.63, -0.51, 2.1]]],
    ['千葉県東方沖 M5.3', {lon: 140.55, lat: 35.435, depth: 31, M: 5.3, type: 'inter', strike: 200, mw: null, pre: 0}, [[139.68, 35.87, 1.8, 0.01, 3.5], [140.46, 35.64, 1.38, -0.4, 3.1], [140.1, 35.72, 1.48, 0.11, 2.7], [140.24, 36.39, 0.83, 0.95, 2.4], [139.66, 35.58, 1.83, 0.12, 2.2], [139.715, 35.53, 2.1, -0.41, 1.9], [139.72, 35.73, 1.4, -0.32, 1.6], [139.44, 35.55, 1.43, -0.04, 1.3]]],
    ['豊後水道 M6.6', {lon: 132.408, lat: 33.2, depth: 39, M: 6.6, type: 'inter', strike: 240, mw: null, pre: 0}, [[132.65, 32.96, 0.62, 0.55, 4.8], [131.9, 32.96, 1.52, -0.15, 3.9], [132.54, 34.37, 1, 0.34, 3.3], [130.19, 32.51, 1.22, 0.86, 2.8], [130.71, 33.83, 1.52, 0.26, 2.5], [133.73, 34.12, 1.07, -0.06, 2.2], [130.35, 32.79, 1.05, -0.33, 1.9], [130.89, 33.85, 1.18, -0.51, 1.5]]],
    ['日向灘 M6.6', {lon: 131.57, lat: 31.828, depth: 36, M: 6.6, type: 'inter', strike: 240, mw: null, pre: 0}, [[131.37, 31.53, 1.08, 0.79, 4.3], [131.1, 31.96, 1.33, 0.53, 3.8], [130.92, 32.26, 1.05, 0.22, 3.5], [130.78, 32.79, 1.43, -0.09, 3.1], [131.38, 32.66, 0.82, -0.23, 2.7], [130.35, 32.09, 1.15, 0.16, 2.4], [130.44, 33.35, 0.88, 0.21, 1.9], [130.28, 33.43, 0.92, 0.12, 1.5]]],
    ['神奈川県西部 M5.3', {lon: 139.16, lat: 35.41, depth: 13, M: 5.3, type: 'crustal', strike: 45, mw: null, pre: 0}, [[139.15, 35.26, 1.43, 0.32, 4.3], [139.52, 35.41, 1.67, 0.41, 3.7], [139.4, 35.63, 1, 0.25, 3], [139.63, 35.76, 1.43, -0.11, 2.5], [139.57, 35.72, 1.43, -0.47, 2.2], [138.78, 34.85, 0.72, 0.23, 1.9], [138.37, 35.41, 0.7, -0.01, 1.6], [139.19, 36.12, 0.78, -0.61, 1.2]]],
    ['東京都多摩東部 深さ121km M4.7', {lon: 139.577, lat: 35.682, depth: 121, M: 4.7, type: 'intra', strike: 200, mw: null, pre: 0}, [[139.57, 35.49, 1.03, 0.57, 2.7], [139.52, 35.49, 1.15, 0.32, 2.1], [139.73, 35.55, 1.73, -0.09, 1.8], [140.18, 35.91, 2.03, -0.24, 1.6], [139.98, 35.87, 1.57, -0.04, 1.4], [140.21, 36.03, 1.62, -0.26, 1.3], [139.74, 35.72, 1.45, -0.3, 1.1], [139.6, 36.13, 1.9, -0.05, 0.9]]]
  ];
  let s = 0,
    m = 0,
    n = 0;
  for (const [name, q, o] of D) {
    let a = 0;
    for (const [lon, lat, arv, t, I] of o) {
      const e = T.at(q, lon, lat, arv) + t - I;
      s += e * e;
      a += e / o.length;
      n++;
    }
    m += a / D.length;
    assert.ok(Math.abs(a) < 0.6, `${name} の差の平均 ${a.toFixed(2)}`);
  }
  assert.ok(Math.sqrt(s / n) < 0.6, `差の大きさ ${Math.sqrt(s / n).toFixed(2)}`);
  assert.ok(Math.abs(m) < 0.25, `全体の差 ${m.toFixed(2)}`);
});

test('実測の揺れやすさ：埋め込みの並びが読め、値は±1.2以内', () => {
  const b = Buffer.from(/const SITE_B64 =\s*'([A-Za-z0-9+/=]+)'/.exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'))[1], 'base64');
  let n = 0,
    i = 0,
    s = 0;
  for (let p = 0; p < b.length; ) {
    let d = 0,
      k = 0,
      c;
    do {
      c = b[p++];
      d |= (c & 127) << k;
      k += 7;
    } while (c & 128);
    i += d;
    const v = b.readInt8(p++) / 100;
    assert.ok((d > 0 || !n) && Math.abs(v) <= 1.2);
    s += v * v;
    n++;
  }
  assert.equal(n, 4112);
  assert.ok(i < 1243 * 1509);
  near(Math.sqrt(s / n), 0.33, 0.03);
});

test('能登半島地震（2024年）：研究で大きくすべった2か所（輪島の西・珠洲の北）が断層の中に入り、揺れの計算に使われる', () => {
  const T = load([...new Set([...GMF, 'ASP_DB', 'aspDb', 'aspRnd', 'aspRects', 'ASP_SP', 'ASP_NANKAI_S', 'ASP_NANKAI_A'])], { cfg: gmCfg(), D2R: Math.PI / 180, ST: [], ASP_OUT: [0, 0], arcMemo: new Map() });
  const q = { lon: 137.27, lat: 37.495, depth: 16, M: 7.6, mw: 7.5, strike: 47, type: 'crustal', dip: 37, len: 120, fwr: 0.42, pre: 1 },
    g = T.geo(q),
    at = p => T.aspRects(Object.assign({}, q, p), 's', { s0: g.sr[0], s1: g.sr[1], w0: -g.W2, w1: g.W2, sd: g.sd, cd: g.cd, az: (q.strike * Math.PI) / 180, kx: g.kx }),
    R = at({});
  assert.equal(R.length, 2);
  near((R[0].s0 + R[0].s1) / 2, -37.4, 1); /* 輪島の西 */
  near((R[1].s0 + R[1].s1) / 2, 10.3, 1); /* 珠洲の北 */
  for (const r of R) assert.ok(r.w0 >= -g.W2 - 1e-9 && r.w1 <= g.W2 + 1e-9 && r.w1 - r.w0 > 10);
});

test('規模を上げたとき、点の震源から断層の面へ移る M5.3〜6 の前後で震度が下がらない（Version 362）', () => {
  const T = gmLoad(gmCfg());
  let n = 0;
  for (const [type, depth, dip] of [['crustal', 10, 60], ['crustal', 25, 60], ['inter', 30, 20], ['intra', 80, 45], ['intra', 400, 45]])
    for (const rup of ['bi', 'fw'])
      for (const sdU of [null, 3])
        for (const [dx, dy] of [[0, 0], [0.2, 0.1], [-0.3, 0.6], [1.5, -0.4], [-2.5, 2]]) {
          let p = -9;
          for (let i = 520; i <= 640; i += i > 594 && i < 604 ? 1 : 5) {
            const q = { lon: 139.5, lat: 36.2, depth, M: i / 100, strike: 30, type, dip, rup, sdU, dt: 0, pre: 0 },
              I = T.at(q, 139.5 + dx, 36.2 + dy, 1.4);
            assert.ok(I > p - 0.015, `${type} ${depth}km ${rup} 強さ${sdU} (${dx}, ${dy}) M${i / 100}：${p.toFixed(3)}→${I.toFixed(3)}`);
            p = I;
            n++;
          }
        }
  assert.ok(n > 3000);
  /* M5.3 までは1点、M6 からは断層の面だけ */
  const N = M => T.gmSrc({ lon: 139.5, lat: 36.2, depth: 10, M, strike: 30, type: 'crustal', dip: 60, rup: 'bi', dt: 0, pre: 0 });
  const o = N(5.3);
  assert.equal(o.near.n, 1);
  assert.ok(o.far === o.near);
  assert.ok(N(5.4).near.n > 1 && N(5.4).near.t[0] === 0 && N(6).near.t[0] > 0);
});

test('自分で置いた地震：Mを変えても断層の傾きと破壊の向きは変わらず、Mを0.1上げて震度が下がる所はほとんど無い（Version 363）', () => {
  const T = gmLoad(gmCfg());
  const at = o => Object.assign({ lon: 139.5, lat: 36.2, depth: 10, M: 6, strike: 30, type: 'crustal', dip: null, rup: null, dt: 0, pre: 0 }, o),
    fault = o => T.dipOf(at(o)) + T.rupOf(at(o));
  const kinds = new Set();
  let n = 0,
    bad = 0;
  for (const [type, depth] of [['crustal', 10], ['inter', 30], ['intra', 80]])
    for (const lon of [139.5, 140.13, 135.52, 131.07]) {
      const base = fault({ type, depth, lon });
      kinds.add(base);
      /* 同じ地震の M だけを書き換えたときも（覚えた値を使う道） */
      const q = at({ type, depth, lon });
      for (let i = 20; i <= 100; i++) {
        q.M = i / 10;
        assert.equal(T.dipOf(q) + T.rupOf(q), base);
        assert.equal(fault({ type, depth, lon, M: i / 10 }), base);
      }
      for (const [dx, dy] of [[0.3, 0.2], [-1, 0.5], [2, 1.5]]) {
        let p = -9;
        for (let i = 50; i <= 80; i++) {
          const I = T.at(at({ type, depth, lon, M: i / 10 }), lon + dx, 36.2 + dy, 1.4);
          n++;
          if (I < p - 0.02) bad++;
          p = I;
        }
      }
    }
  /* 震源・深さ・ばらつきの分布を変えると、これまでどおり変わる */
  assert.ok(kinds.size > 6);
  const S = new Set();
  for (let d = 5; d < 15; d++) S.add(fault({ depth: d }));
  assert.ok(S.size > 4);
  assert.ok(bad / n < 0.03, `下がる割合 ${((100 * bad) / n).toFixed(1)}%`);
});

/* ---------- 津波の高さ・湾の細かい格子・破壊の時間差（Version 364） ---------- */
/* 深さ1000mの海（0.05度、160×120）の中に、細かい格子（1辺4等分）の箱を置く */
function boxTank(box, wasm) {
  const S = load(['sweGrid', 'sweBox', 'sweBoxUp', 'sweBoxAdd', 'sweMem', 'sweArrOf', 'sweBoxSt', 'sweState', 'sweRun', 'sweStep', 'sweAdv', 'sweBoxOn'], { WebAssembly }),
    W = 80,
    H = 60,
    B = { c0: 96, r0: 40, cw: 24, ch: 40, K: 4 },
    n = B.cw * B.ch * 16,
    g = S.sweGrid({ W, H, d0: 0.1, lat0: 33, dep0: new Float32Array(W * H).fill(1000), face: new Uint8Array(W * H * 4).fill(255), sea0: new Uint8Array(W * H).fill(1), K: 2, LV: 0.02, wasm, box: box ? [{ ...B, face: new Uint8Array(n).fill(255), dep: new Float32Array(n).fill(1000) }] : [] }),
    s = S.sweState(g, { r0: 0, c0: 34, w: 4, h: H, a: new Float32Array(4 * H).fill(1) });
  s.b = S.sweBoxSt(g, 0);
  return { S, g, s, B };
}
const boxVol = g => (s, b) => {
  /* 水の量：箱の中は細かい格子、外は粗い格子で数える */
  let v = 0;
  for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) if (g.ia[r * g.w + c]) v += (s.e[r * g.w + c] / g.ia[r * g.w + c]) * Math.cos(((g.lat0 + (r + 0.5) * g.d) * Math.PI) / 180);
  if (!b || !b.on) return v;
  const B = b.b,
    ic = B.C ? B.C[4] : B.T[4];
  for (let r = 2; r < B.h - 2; r++) for (let c = 4; c < B.w - 4; c++) if (ic[r * B.w + c]) v += (b.e[r * B.w + c] / ic[r * B.w + c] / B.m) * Math.cos(((g.lat0 + (B.r0 + (r - 1.5) / B.K) * g.d) * Math.PI) / 180);
  return v;
};
test('湾の細かい格子：深さが同じなら、箱があっても無くても波は同じに通り抜ける', () => {
  const a = boxTank(false),
    b = boxTank(true),
    P = [85, 95, 121, 135],
    A = P.map(() => 0),
    D = P.map(() => 0);
  assert.equal(b.g.box.length, 1);
  assert.ok(b.g.box[0].m >= 2, '細かい格子は1刻みを何回かに分ける');
  for (let k = 0; k * a.g.dt < 2700; k++) {
    a.S.sweAdv(a.g, a.s, 1);
    b.S.sweAdv(b.g, b.s, 1);
    P.forEach((c, i) => {
      const x = a.s.e[60 * a.g.w + c],
        y = b.s.e[60 * a.g.w + c];
      A[i] = Math.max(A[i], Math.abs(x));
      D[i] = Math.max(D[i], Math.abs(x - y));
    });
  }
  assert.ok(b.s.b[0].on, '波が届くと箱の計算が始まる');
  P.forEach((c, i) => assert.ok(A[i] > 0.2 && D[i] / A[i] < 0.12, `列${c}：波 ${A[i].toFixed(3)}、差 ${D[i].toFixed(3)}`));
});
test('湾の細かい格子：WebAssembly 版は JavaScript 版と同じ結果。細かい格子の平均が粗い格子に戻る', () => {
  const a = boxTank(true),
    b = boxTank(true, sweWasm());
  assert.ok(!a.g.box[0].step && b.g.box[0].step);
  for (let k = 0; k * a.g.dt < 1500; k++) {
    a.S.sweAdv(a.g, a.s, 1);
    b.S.sweAdv(b.g, b.s, 1);
  }
  let m = 0,
    d = 0;
  const x = a.s.b[0].e,
    y = b.s.b[0].e;
  for (let i = 0; i < x.length; i++) (m = Math.max(m, Math.abs(x[i]))), (d = Math.max(d, Math.abs(x[i] - y[i])));
  assert.ok(m > 0.3 && d < 1e-5, `高さ ${m}、差 ${d}`);
  const B = b.g.box[0];
  b.S.sweBoxUp(B, y, b.s.e, 0, B.RC.length);
  const n = (B.r0 + 20) * b.g.w + B.c0 + 12;
  let s = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += y[(2 + 80 + j) * B.w + 4 + 48 + i] / 16;
  near(b.s.e[n], s, 1e-5);
});
test('断層が割れる時間差：海底の上下を震源からの距離で30秒ごとに分け、合計は変わらない', () => {
  const { sweCut, sweRupT } = load(['sweCut', 'sweRupT']),
    q = { lon: 142, lat: 38, VR: 2.6 };
  assert.equal(sweRupT(q, 142, 38), 0);
  assert.equal(sweRupT(q, 142, 39), 30 * Math.round(110.57 / 2.6 / 30));
  const g = { d: 0.05, K: 2, lat0: 20 },
    U = { c0: 200, r0: 160, w: 60, h: 40, a: Float32Array.from({ length: 2400 }, (_, i) => (i % 7 ? 0.1 * (i % 13) - 0.4 : 0)) },
    L = sweCut(g, U, q),
    s = new Float32Array(2400);
  assert.ok(L.length > 3 && L.every((x, i) => x.t % 30 === 0 && (!i || x.t > L[i - 1].t)));
  for (const x of L) for (let i = 0; i < 2400; i++) s[i] += x.U.a[i];
  assert.deepEqual(s, U.a);
});
test('海岸の高さ：グリーンの法則で水深1mまで直し、水深の0.78倍で砕ける。観測施設（水深5m）は海岸より低い', () => {
  const { sweShore, sweGauge } = load(['sweShore', 'sweGauge']);
  near(sweShore(0.2, 81), 0.6, 1e-6);
  near(sweShore(0.78, 1), 0.78, 1e-9);
  near(sweShore(0.7801, 1), 0.7801, 1e-3); /* 砕け始めの前後でつながる */
  assert.ok(sweShore(5, 20) < 5 * 20 ** 0.25 && sweShore(5, 20) > sweShore(4, 20));
  near(sweGauge(0.2, 80), 0.4, 1e-6);
  assert.equal(sweGauge(0.3, 3), 0.3);
  for (const a of [0.05, 0.5, 2, 8]) for (const d of [10, 40, 200]) assert.ok(sweGauge(a, d) <= sweShore(a, d) + 1e-9);
});
test('沖合の観測からの見直し：波が3か所に届くまでは求めず、届いた数が増えるほど誤差が小さい', () => {
  /* 観測点 i は 300+60i 秒から上がり始め、120秒後に最大の H になる */
  const mk = n => Array.from({ length: n }, (_, i) => ({ t0: 300 + 60 * i, H: 1 })),
    wvAt = (w, t) => (t < w.t0 ? null : { mx: Math.min(1, (t - w.t0) / 120) * w.H }),
    F = load(['TF_T0', 'tsuFishSt', 'tsuFishK'], { wvAt });
  const S = F.tsuFishSt({ tobs: { off: [...mk(24).reverse(), null, { t0: 0, H: 0.01 }, { t0: 0, H: 1, miss: true }] } });
  assert.equal(S.length, 24, '欠測と、ごく小さい波の観測点は使わない');
  assert.equal(S[0].t0, 300, '波が早く届く順');
  assert.equal(F.tsuFishSt({ tobs: { off: mk(2) } }).length, 0, '3か所に足りない海域では使わない');
  assert.equal(F.tsuFishK(S, 400).k, 0);
  const a = F.tsuFishK(S, 520),
    b = F.tsuFishK(S, 560),
    c = F.tsuFishK(S, 2400);
  assert.ok(a.k < b.k && b.k < 1 && c.k === 1, `${a.k} ${b.k} ${c.k}`);
  assert.ok(a.sg > c.sg && c.sg >= 0.149 && a.sg <= 0.35);
});
test('巨大地震のM：約15分後（津波の数値への更新の30秒前）に実際のMになる', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  const { MW_STEPS } = load(['MW_STEPS']);
  assert.ok(MW_STEPS.every(x => x[0] < 780 - 180 + 1));
  assert.ok(html.includes('t0 + (e.tsOff2 || MW_FIN2) - 30'));
});
test('予報の高さの表：66の予報区・M7.3〜9.1の倍率が読め、場所・Mの間はなめらかにつながる', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'),
    regs = Array.from({ length: 66 }, (_, i) => String.fromCharCode(0x4e00 + i)),
    COAST = { regPath: new Map(regs.map(n => [n, 1])) },
    /* tdbIx は let なので、宣言から tdbK の終わりまでを取り出す */
    i = src.indexOf("  const TDB = '"),
    j = src.indexOf('  function* tsuDbG(e, M, qual)'),
    { tdbK, ix } = new Function('COAST', src.slice(i, j) + 'return { tdbK, ix: () => tdbIx };')(COAST);
  const K = tdbK(142.9, 38.1, 9.0);
  assert.equal(K.size, 66);
  const G = ix().G;
  assert.ok(G[0] && G[1], '表の大きさが予報区の数と合う');
  assert.ok(G[0].at.size > 350 && G[1].at.size > 90);
  for (const M of [6, 7.3, 8, 8.5, 8.8, 9.1, 9.5]) for (const [lo, la] of [[142.9, 38.1], [135.8, 33.3], [139, 40], [125, 25], [148.9, 45.9]]) for (const v of tdbK(lo, la, M).values()) assert.ok(v > 0.015 && v < 10.1, String(v));
  /* 少しずらしても急に変わらない */
  for (const [a, b] of [[tdbK(142.99, 38, 8.2), tdbK(143.01, 38, 8.2)], [tdbK(143, 38, 8.499), tdbK(143, 38, 8.501)], [tdbK(143, 38, 7.29), tdbK(143, 38, 7.31)]])
    for (const n of regs) assert.ok(Math.abs(Math.log(a.get(n) / b.get(n))) < 0.08, n);
  assert.equal(tdbK(170, 10, 8).size, 0, '遠い海では使わない');
});
test('地震で上下した海岸の高さ：沈んだ分は大きくせずに足し、隆起した海岸は波が越えたときだけ数える', () => {
  const { sweShore, sweCoast } = load(['sweShore', 'sweCoast']);
  /* 上下が無ければ、グリーンの法則だけ */
  near(sweCoast(0.6, 0, 0, 40), sweShore(0.6, 40), 1e-9);
  /* 0.7m沈んだ海岸：海面が沈んだ分まで戻るだけなら0.7m。波はそれを超えた分だけ大きくする */
  near(sweCoast(0.7, 0, -0.7, 40), 0.7, 1e-6);
  near(sweCoast(1.7, 0, -0.7, 40), 0.7 + sweShore(1, 40), 1e-6);
  /* 1.5m隆起した海岸：引いた後の波が低ければ0、隆起した海岸を越えれば、もとの海面からの高さ */
  assert.equal(sweCoast(0, 0.3, 1.5, 40), 0);
  near(sweCoast(0, 1.2, 1.5, 40), sweShore(1.2, 40), 1e-9);
  assert.ok(sweShore(1.2, 40) > 1.6);
  near(sweCoast(0.5, 0, 1.5, 40), sweShore(0.5, 40) + 1.5, 1e-9);
});

/* ---- Version 366：画面を止めずに進める長い処理と、計算の細かさ ---- */
test('区切りながら進めるジョブ（jobStep）：途中で区切っても結果は同じで、終わるまで一覧に残る', () => {
  const jobQ = [];
  const { jobStep } = load(['jobStep'], { jobQ });
  let got = null;
  const j = {
    g: null,
    fin: false,
    mk: function* () {
      let s = 0;
      for (let i = 0; i < 5; i++) {
        s += i;
        yield;
      }
      return s;
    },
    done: v => (got = v)
  };
  jobQ.push(j);
  const g = jobStep(j);
  for (let i = 0; i < 5; i++) {
    assert.equal(g.next().done, false);
    assert.equal(jobQ.length, 1);
    assert.equal(got, null);
  }
  assert.equal(g.next().done, true);
  assert.deepEqual([got, j.fin, jobQ.length], [10, true, 0]);
  assert.equal(jobStep(j).next().done, true, '済んだジョブは待たない');
});
test('計算の細かさ：速さ・CPU の数・メモリーで段階を選び、コマ落ちが続いたら1段下げて知らせる', () => {
  const mk = (ms, n, g, low, set = 'auto') => {
    const pf = { set, ms, down: 0, told: false, n: 0, t: 0 },
      notes = [];
    const f = load(['PF_LATE', 'pfWatch', 'pfAuto', 'pfLv'], {
      pf, PF_NM: ['軽い', '標準', '細かい'], PF_MS: [900, 330], PF_ID: ['lo', 'std', 'hi'], MAP_LOWP: low, navigator: { hardwareConcurrency: n, deviceMemory: g }, document: { hidden: false },
      pfApply() {}, pfNote: (t, b) => { notes.push([t, b]); pf.told = true; }
    });
    return Object.assign({ pf, notes }, f);
  };
  assert.equal(mk(0, 8, 8, false).pfLv(), 1, 'まだ測っていない間は標準');
  assert.equal(mk(250, 8, 8, false).pfLv(), 2);
  assert.equal(mk(250, 8, 8, true).pfLv(), 1, 'スマホは標準まで');
  assert.equal(mk(1500, 8, 8, true).pfLv(), 0);
  assert.equal(mk(400, 2, undefined, true).pfLv(), 0);
  assert.equal(mk(400, 8, 2, true).pfLv(), 0);
  const a = mk(500, 8, 4, true);
  for (let i = 0; i < 400; i++) a.pfWatch(16.7);
  assert.equal(a.notes.length, 0, '毎秒60回なら何もしない');
  for (let i = 0; i < 90; i++) a.pfWatch(120);
  assert.equal(a.pfLv(), 0);
  assert.equal(a.notes.length, 1);
  assert.match(a.notes[0][0], /軽い/);
  const b = mk(500, 8, 4, true, 'hi');
  for (let i = 0; i < 60; i++) b.pfWatch(120);
  assert.equal(b.pfLv(), 2, '人が選んだ段階は勝手に変えない');
  assert.deepEqual([b.notes.length, b.notes[0][1]], [1, true], '「軽くする」のボタンを付けて知らせる');
});

/* ---- Version 369：「いま揺れている強さ」の時間変化 ---- */
const shkRun = (q, pts) => {
  const T = load([...new Set([...GMF, 'ASP_DB', 'aspDb', 'aspRnd', 'aspRects', 'ASP_SP', 'ASP_NANKAI_S', 'ASP_NANKAI_A', 'SHK', 'shkNode', 'g0Q', 'shkNow', 'rtShake', 'PDLY_0', 'LPK', 'BL_SHAPE', 'basinW', 'MO_BD', 'durOf'])], {
      cfg: gmCfg(), D2R: Math.PI / 180, ST: [], ASP_OUT: [0, 0], arcMemo: new Map(), atob,
      basinLog: (lon, lat) => (Math.abs(lon - 139.8) < 0.6 && Math.abs(lat - 35.8) < 0.5 ? 0.33 : 0) /* 関東平野だけの簡単な形 */
    }),
    o = T.gmSrc(q),
    W = { m: {}, P: new Float64Array(642), H: new Float64Array(430), C: new Float64Array(430), E: new Float64Array(256) },
    V = new Uint8Array(256);
  return pts.map(([lon, lat]) => {
    T.shkNode(q, o, lon, lat, V, 0, W);
    return { m: Object.assign({}, W.m), V: V.slice(), T };
  });
};
const shkAt = (r, I, u) => {
  const S = { b: [0], u: [0], v: [0] },
    at = new Int32Array(200);
  return r.T.shkNow(r.V, at, S, 0, I, r.m.tP, r.m.tS, 30, r.m.tS + u, 0);
};
test('いま揺れている強さ：最大は最終の震度と同じで、「これまでの最大震度」を超えない', () => {
  for (const q of [
    { lon: 142.86, lat: 38.1, depth: 24, M: 9, mw: 9, strike: 200, type: 'inter', pre: '東日本大震災' },
    { lon: 139.8, lat: 36, depth: 45, M: 5.5, strike: 20, dip: 45, type: 'intra' },
    { lon: 130.76, lat: 32.75, depth: 12, M: 7.3, strike: 226, dip: 65, type: 'crustal' }
  ])
    for (const r of shkRun(q, [[139.75, 35.68], [140.9, 38.26], [130.7, 32.8], [138, 36.2]])) {
      let mx = -9;
      for (let u = 0; u < 700; u += 0.5) {
        const v = shkAt(r, 5, u);
        assert.ok(v <= r.T.rtShake(5, r.m.tP, r.m.tS, 30, r.m.tS + u, true, 0) + 1e-9);
        if (v > mx) mx = v;
      }
      assert.ok(Math.abs(mx - 5) < 0.05, '最大は最終の震度: ' + mx);
      assert.ok(shkAt(r, 5, 690) === -9, '最後は揺れが無くなる');
    }
});
test('いま揺れている強さ：2011年の宮城県では、約45秒おいて強い揺れが2回来る', () => {
  const [r] = shkRun({ lon: 142.86, lat: 38.1, depth: 24, M: 9, mw: 9, strike: 200, type: 'inter', pre: '東日本大震災' }, [[141.3, 38.43]]);
  const L = [];
  for (let u = 0; u < 128; u++) L.push(shkAt(r, 6, u + 0.5));
  /* 0.5階級以上へこんでから、また最大の0.4階級以内まで強くなる所を数える */
  let n = 0, lo = 9, up = [];
  for (let u = 4; u < 128; u++) {
    if (L[u] < lo) lo = L[u];
    if (lo < 5.5 && L[u] > 5.6) { n++; up.push(u); lo = 9; }
  }
  assert.ok(n >= 1, '2つ目の山がある');
  assert.ok(up[0] > 30 && up[0] < 65, '2つ目の山は30〜65秒後: ' + up);
});
test('いま揺れている強さ：平野の中は、同じくらい離れた山地より長く揺れる', () => {
  const q = { lon: 142.4, lat: 36.2, depth: 30, M: 7.6, mw: 7.6, strike: 200, dip: 20, type: 'inter' },
    [a, b] = shkRun(q, [[139.85, 35.85], [140.5, 37.9]]),
    len = r => { let n = 0; for (let u = 0; u < 640; u++) if (shkAt(r, 4.5, u + 0.5) >= 2.5) n++; return n; };
  assert.ok(len(a) > len(b) * 1.15, `平野 ${len(a)}秒・山地 ${len(b)}秒`);
});

/* ---- Version 369：拡大したときの500mの地盤 ---- */
test('500mの地盤（data/arv500.js）：陸のマスと同じ数で、並びも値も約2kmの格子と合う', () => {
  const zlib = require('node:zlib'),
    fs = require('node:fs'),
    path = require('node:path'),
    vm = require('node:vm'),
    dir = path.join(__dirname, '..', 'data'),
    c = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(dir, 'map.js'), 'utf8').replace(/^\s*const B\b/m, 'var B'), c);
  vm.runInContext(fs.readFileSync(path.join(dir, 'arv500.js'), 'utf8'), c);
  const a = zlib.gunzipSync(Buffer.from(c.window.ARV5, 'base64')),
    { pngGray8G, jobDrain } = load(['pngGray8G', 'inflateG', 'jobDrain'], { atob, JOB_DL: Infinity, jobLate: () => false }),
    g = jobDrain(pngGray8G(c.B.grid.png)),
    px = g.px || g;
  let n = 0, bad = 0, cmp = 0;
  for (let i = 0; i < px.length; i++) {
    if (!px[i]) continue;
    let s = 0, m = 0;
    for (let k = 0; k < 16; k++) {
      const v = a[n * 16 + k];
      if (v) { s += (v - 1) * 0.02; m++; }
    }
    n++;
    if (m < 16) continue; /* 海岸のマスは、値のある所だけの平均なので比べない */
    cmp++;
    if (Math.abs(Math.log((0.5 * Math.exp(s / 16)) / (px[i] / 60 + 0.4))) > 0.04) bad++;
  }
  assert.equal(a.length, n * 16);
  assert.ok(cmp > 80000);
  assert.ok(bad / cmp < 0.002, `合わないマス ${bad}/${cmp}`);
});
test('500mの地盤：地盤の値だけを替えた震度の差は、直接計算した差と同じ', () => {
  const T = gmLoad(gmCfg()),
    q = { lon: 139.8, lat: 35.7, depth: 40, M: 7.3, strike: 200, type: 'intra', dt: 0, pre: 0 };
  for (const [lon, lat] of [[139.7, 35.7], [140.3, 36.1], [138.2, 36.6]]) {
    const o = T.gmSrc(q),
      m = T.metrics(q, lon, lat),
      a = T.gmI(q, o, m, lon, lat, 1.2);
    const d = T.gmSite(o.k0, o.k1, o.k2, 2.3) - a;
    assert.ok(Math.abs(T.gmI(q, o, m, lon, lat, 2.3) - a - d) < 1e-9);
    assert.ok(d > 0.1, '軟らかいほど強い');
  }
});

/* ---------- 緊急地震速報：観測点の揺れからの推定（Version 373・374） ---------- */
/* 20km間隔の仮の観測網（陸 type 1、東側の海 type 2）と、点の震源で、震源とMの推定（ewObs → ewLoc → ewMag）を動かす */
const EW_NAMES = ['clamp01', 'faultLen', 'VF_D', 'vFar', 'vP', 'vS', 'kmDist', 'hash2', 'vnoise', 'rng', 'EW', 'ewG', 'ewHash', 'ewObs', 'ewMj', 'ewAmp', 'ewAt', 'ewVal', 'ewMP', 'ewMA', 'ewMU', 'ewMed', 'EW_PUB', 'ewT0', 'ewTp', 'ewWav', 'ewSrc', 'ewNew', 'ewInit', 'ewLoc', 'ewMag', 'ewStM', 'ewVel', 'ewNearM', 'EW_EX', 'EW_DK', 'ewLOf', 'ewStep', 'ewEstG', 'ewEst', 'ewG2', 'ewEx', 'EW_LG', 'ewLg', 'EW_WD', 'EW_WA', 'EW_FT', 'ewN', 'ewX', 'ewNext'];
function ewNet(opt) {
  const o = Object.assign({ err: 15, delay: 3, seed: 5 }, opt),
    ST = [];
  for (let y = 33; y < 40; y += 0.18) for (let x = 135; x < 143; x += 0.22) ST.push({ lon: x, lat: y, type: x > 141 ? 2 : 6, sea: x > 141, acc: true, code: 'T' + ST.length, arv: 1 });
  const runMemo = new Map(),
    g = {
      cfg: { err: o.err, delay: o.delay, nl: true },
      ST, runMemo, runSeed: o.seed, ewXt: null, D2R: Math.PI / 180, stSrc: () => true,
      /* 地震の起きやすさ：深さ50kmより浅い所で起きやすい */
      ewSeis: (lon, lat, z) => (z < 50 ? 0.5 : z < 150 ? 0.1 : 0.01),
      noiseK: () => 7,
      GM: { vr: 2.8 },
      gmSrc: q => q.src
    };
  let T = null;
  g.metrics = (q, lon, lat) => {
    const s = (lon - q.lon) * 111.32 * Math.cos((q.lat * Math.PI) / 180),
      u = (lat - q.lat) * 110.57,
      R = Math.sqrt(s * s + u * u + q.depth * q.depth);
    return { s, u, R, tP: R / T.vP(R, q.depth) };
  };
  T = load(EW_NAMES, g);
  const mk = (q, parts) => {
      const L = parts || [[0, 0, 0, 1, 1]];
      q.src = { far: { n: L.length, s: L.map(p => p[0]), u: L.map(p => p[1]), z: L.map(() => q.depth), e2: L.map(() => 1), t: L.map(p => p[2]), T: L.map(p => p[3]), m: L.map(p => p[4]) } };
      const e = { k: 0, q, t0: 10, era: { sea: true } };
      e.stTP = ST.map(s => g.metrics(q, s.lon, s.lat).tP);
      const at = e.stTP.map(t => (t < o.far || !o.far ? 10 + t + 0.6 : Infinity));
      e.at = at;
      e.pk = T.ewObs(e, at);
      e.firstDet = e.pk[0].a;
      return e;
    },
    err = (e, r) => T.kmDist(r[0], r[1], e.q.lon, e.q.lat);
  return { T, ST, mk, err, runMemo, g };
}
test('速報のMの式：気象庁の式（P波・全相・海底の上下動）を逆に解いた振幅から、同じMが出る', () => {
  const { T } = ewNet();
  for (const M of [4, 6, 7.5])
    for (const R of [20, 80, 250])
      for (const D of [10, 60, 300]) {
        const d = Math.min(D, 100);
        near(T.ewMP(0.72 * M - 1.2 * log10(R) - 5e-4 * R + 5e-3 * d - 0.46, R, D), M, 1e-9, 'P');
        near(T.ewMA(0.87 * M - log10(R) - 1.9e-3 * R + 5e-3 * d - 0.98, R, D), M, 1e-9, '全相');
        near(T.ewMU(0.9 * M - 0.83 * log10(R) - 1.7e-3 * R + 2.6e-3 * d - 1.68, R, D), M, 1e-9, '海底');
      }
});
test('速報の震源とM：点の震源なら、検知から約15秒で震央20km・M0.5以内に求まる（陸・海・深い地震）', () => {
  let n = 0,
    de = 0;
  for (const [lon, lat, depth, M] of [[138.1, 36.2, 10, 5.5], [137, 35, 12, 6.4], [141.8, 37.5, 30, 6.2], [139.5, 36.5, 90, 6.5]])
    for (const seed of [1, 2, 3]) {
      const N = ewNet({ seed }),
        e = N.mk({ lon, lat, depth, M }),
        r = N.T.ewEst(e, e.firstDet + 3 + 13),
        d = N.err(e, r);
      assert.ok(d < 20, `震央の差 ${d.toFixed(1)}km（${lon} ${lat} D${depth} 種${seed}）`);
      assert.ok(Math.abs(r[3].M - M) < 0.5, `M${M} に対して ${r[3].M}（種${seed}）`);
      assert.ok(Math.abs(r[2] - depth) < 35, `深さ ${r[2].toFixed(0)}km（実際 ${depth}km）`);
      de += d;
      n++;
    }
  assert.ok(de / n > 0.3, '誤差が全く無いのは、答えを使っているとき');
});
test('速報の震源とM：同じ地震・同じ種なら同じ値。先まで進めてから前の時刻を見ても、その時刻までの値のまま', () => {
  const a = ewNet(),
    b = ewNet(),
    q = { lon: 138.1, lat: 36.2, depth: 10, M: 6 },
    ea = a.mk(Object.assign({}, q)),
    eb = b.mk(Object.assign({}, q)),
    t = a.T.ewT0(ea.firstDet) + 2,
    first = JSON.stringify(a.T.ewEst(ea, t + 4));
  b.T.ewEst(eb, t + 40);
  assert.equal(JSON.stringify(b.T.ewEst(eb, t + 4)), first);
  assert.equal(b.runMemo.get('w0').out.length, 85, '処理を始めてから0.5秒ごとに、1回ずつ');
  /* 24点より後に届いた観測点を「まだ揺れていない」と数えると、震源が深い所へ飛ぶ */
  assert.ok(b.T.ewEst(eb, t + 40)[2] < 40);
});
test('速報のM：断層が割れている間は小さく、割れ終わると気象庁マグニチュードに近づく。M9.0は8.1〜8.7で頭打ち', () => {
  const parts = [];
  for (let i = 0; i < 20; i++) parts.push([i * 20 - 200, 0, Math.abs(i * 20 - 190) / 2.8, 4, 0.05]);
  for (const seed of [1, 2, 3]) {
    const N = ewNet({ seed }),
      e = N.mk({ lon: 139, lat: 36, depth: 20, M: 9 }, parts),
      M = t => N.T.ewEst(e, e.firstDet + 3 + t)[3].M;
    const a = M(5),
      b = M(30),
      c = M(110);
    assert.ok(a < c - 0.4, `5秒後 ${a}、最後 ${c}`);
    assert.ok(b <= c + 0.35);
    assert.ok(c > 8 && c < 8.85, 'M' + c);
  }
  const N = ewNet(),
    far = { n: 1, t: [0], m: [1] };
  near(N.T.ewMj({ M: 6.5 }, Object.assign({}, far)), 6.5, 1e-12);
  near(N.T.ewMj({ M: 8 }, Object.assign({}, far)), 8, 1e-12);
  near(N.T.ewMj({ M: 9 }, Object.assign({}, far)), 8.4, 1e-12);
});
test('速報のM：海底の地震計は3点そろうまでMを出さない', () => {
  const N = ewNet(),
    e = N.mk({ lon: 142.3, lat: 36.5, depth: 10, M: 6.5 });
  /* 海底の2点だけが捉えた場合 */
  e.pk = e.pk.filter(p => N.ST[p.i].type === 2).slice(0, 2);
  assert.equal(N.T.ewEst(e, e.firstDet + 12)[3].n, 0);
});
test('速報：処理は、検知から3.7秒後（3秒＋発表までの0.7秒）に重なる。設定の秒数を変えてもずれない', () => {
  for (const delay of [1, 2.5, 3, 8]) {
    const { ewT0 } = load(['EW_PUB', 'ewT0'], { cfg: { delay } }),
      x = delay + 0.7 - ewT0(0);
    near(x, Math.round(x), 1e-9);
    assert.ok(ewT0(0) > 0.7 - 1e-9 && ewT0(0) <= 1.7 + 1e-9);
  }
});
test('速報：処理の間隔は、始めてから64秒までは0.5秒、その後は1秒。何回目かと時刻が1対1に合う（Version 375）', () => {
  for (const delay of [1, 2.5, 3, 8]) {
    const T = load(['EW_PUB', 'ewT0', 'EW_FT', 'ewN', 'ewX', 'ewNext'], { cfg: { delay } }),
      e = { firstDet: 1234.56789 },
      t0 = T.ewT0(e.firstDet);
    let t = t0;
    for (let k = 0; k < 400; k++) {
      assert.equal(T.ewN(t - t0), k);
      near(T.ewX(k), t - t0, 1e-9);
      const n = T.ewNext(e, t);
      near(n - t, k < 2 * T.EW_FT ? 0.5 : 1, 1e-9);
      t = n;
    }
  }
});
test('速報の震源：点がそろった後も少しずつ動き続け、離れない。64秒の後は動かない（Version 375）', () => {
  let mv = 0;
  for (const seed of [1, 2, 3]) {
    const N = ewNet({ seed }),
      e = N.mk({ lon: 138.1, lat: 36.2, depth: 10, M: 6.5 }),
      t0 = N.T.ewT0(e.firstDet),
      at = x => N.T.ewEst(e, t0 + x);
    const K = new Set();
    for (let x = 10; x <= 60; x += 0.5) {
      const r = at(x);
      K.add(r.slice(0, 3).join());
      assert.ok(N.err(e, r) < 20, `${x}秒後の震央の差 ${N.err(e, r).toFixed(1)}km（種${seed}）`);
    }
    /* 震源は1秒ごと。間の回は M だけ */
    assert.deepEqual(at(20.5).slice(0, 3), at(20).slice(0, 3));
    mv += K.size;
    assert.deepEqual(at(64).slice(0, 3), at(100).slice(0, 3));
  }
  assert.ok(mv / 3 > 25, `10〜60秒に置き直した震源の数 ${mv / 3}`);
});
test('速報の震源：検知が32点より少なく、新しい検知も無いときは、数回で止まる（離島などで大きく動かない。Version 375）', () => {
  for (const seed of [1, 2, 3])
    for (const n of [1, 3, 6, 20]) {
      const N = ewNet({ seed }),
        e = N.mk({ lon: 138.1, lat: 36.2, depth: 10, M: 5 });
      e.pk = e.pk.slice(0, n);
      const t = Math.max(N.T.ewT0(e.firstDet), e.pk[n - 1].a) + 8,
        a = N.T.ewEst(e, t);
      for (let x = 1; x < 60; x += 4) assert.deepEqual(N.T.ewEst(e, t + x).slice(0, 3), a.slice(0, 3), `${n}点 種${seed}`);
    }
});
test('速報の計算の表：指数・常用対数・波形の距離と方向の合い具合は、式と1万分の1以内で同じ。正規分布の乱数は平均0・標準偏差1（Version 375）', () => {
  const T = ewNet().T;
  for (let x = 0; x < 20; x += 0.0137) near(T.ewEx(x), Math.exp(-x), 1e-4);
  for (let r = 1; r < 2500; r += 0.37) near(T.ewLg(r), log10(r), 1e-4);
  for (let i = 1; i < 1024; i++) {
    near(T.EW_WD[i], Math.exp(-(log10(i / 64) ** 2) / 0.18), 1e-9);
    near(T.EW_WA[i], Math.exp(-0.5 * (Math.acos(i / 512 - 1) / (Math.PI / 9)) ** 2), 1e-4);
  }
  assert.equal(T.EW_WA[1024], 1);
  const g = T.ewG2(T.rng(7));
  let s = 0,
    q = 0;
  for (let i = 0; i < 20000; i++) {
    const v = g();
    s += v;
    q += v * v;
  }
  near(s / 20000, 0, 0.03);
  near(Math.sqrt(q / 20000), 1, 0.03);
});
test('速報の波形の読み取り（ewWav）：距離は平均で10^0.4倍に読み、ばらつきは10^0.3倍。方向は震源の方を向く', () => {
  let sx = 0,
    sxx = 0,
    ok = 0,
    n = 0;
  for (const seed of [1, 2, 3]) {
    const N = ewNet({ seed }),
      e = N.mk({ lon: 138, lat: 36, depth: 10, M: 5.5 });
    N.ST.forEach((s, i) => {
      if (s.sea) return;
      const dx = (138 - s.lon) * 111.32 * Math.cos((36 * Math.PI) / 180),
        dy = (36 - s.lat) * 110.57,
        D = Math.hypot(dx, dy);
      if (D < 10 || D > 100) return;
      const [l, az] = N.T.ewWav(e, i),
        d = l - log10(D),
        a = Math.abs(((az - Math.atan2(dy, dx) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      sx += d;
      sxx += d * d;
      if (a < Math.PI / 12) ok++;
      n++;
    });
  }
  const m = sx / n;
  assert.ok(Math.abs(m - 0.4) < 0.08, `距離の平均のずれ ${m.toFixed(2)}（公表値 0.4）`);
  assert.ok(Math.abs(Math.sqrt(sxx / n - m * m) - 0.3) < 0.08, '距離のばらつき（公表値 0.3）');
  assert.ok(ok / n > 0.45 && ok / n < 0.75, `方向が15度以内 ${ok}/${n}（公表の図では約6割）`);
});
test('速報の予測震度（eewI）：気象庁の式（Mw＝M−0.171、司・翠川1999、2.68＋1.72×logPGV、距離は3km以上）', () => {
  const { eewIc, eewI } = load(['eewIc', 'eewI']);
  for (const [M, D, R, g] of [[5.5, 10, 30, 0], [7, 30, 80, 0.2], [6.2, 10, 10, 0.3], [8, 20, 150, -0.1]]) {
    const w = M - 0.171,
      X = Math.max(3, R - 10 ** (0.5 * w - 1.85) / 2),
      v = 0.58 * w + 0.0038 * D - 1.29 - log10(X + 0.0028 * 10 ** (0.5 * w)) - 0.002 * X + g;
    near(eewI(eewIc(M, D), R, g), 2.68 + 1.72 * v, 1e-9, `M${M}`);
  }
});
test('続報を出す条件（eewChg）：震央・深さ・M・最大震度・地域の震度の変わり方（内陸と海域で違う）', () => {
  const mk = land => load(['cls', 'eewChg'], { eewLd: ['', 0], onMapLand: () => land, TH: [], CLS_TH: [] }).eewChg;
  const last = { lat: 36, lon: 139, depth: 10, M: 5.5, maxP: 4, maxLp: 0, hyp: false, lv: false, nDet: 9, pc: [4, 2], pl: [0, 0] },
    est = { lat: 36, lon: 139, depth: 10, M: 5.5, nDet: 9, nh: 0 },
    pr = [{ v: 3.8, lp: 0 }, { v: 1.8, lp: 0 }],
    f = (land, x, maxP = 4, maxLp = 0, p = pr) => mk(land)(last, Object.assign({}, est, x), maxP, maxLp, p);
  assert.equal(f(true, {}), false);
  assert.equal(f(true, { lat: 36.1 }), false);
  assert.equal(f(true, { lat: 36.2 }), true);
  assert.equal(f(false, { lat: 36.2 }), false);
  assert.equal(f(false, { lon: 139.4 }), true);
  assert.equal(f(true, { depth: 30 }), true);
  assert.equal(f(false, { depth: 30 }), false);
  assert.equal(f(true, { M: 5.9 }), false);
  assert.equal(f(true, { M: 6 }), true);
  assert.equal(f(true, { M: 4.6 }), false);
  assert.equal(f(true, { M: 4.5 }), true);
  assert.equal(f(true, {}, 4.5), true);
  assert.equal(f(true, {}, 4, 1), true);
  assert.equal(f(true, {}, 4, 0, [{ v: 4.6, lp: 0 }, { v: 1.8, lp: 0 }]), true, '地域の震度が4から5弱へ');
  assert.equal(f(true, {}, 4, 0, [{ v: 3.8, lp: 0 }, { v: 2.8, lp: 0 }]), false, '震度3までの変化では出さない');
});
test('緊急地震速報に使う観測点：種類ごとの役割。K-NET は設定で選んだときだけ、途中で変えても次の地震から', () => {
  const T = [6, 7, 8, 1, 1, 0, 2, 5],
    /* net：0 K-NET、1 Hi-net・KiK-net、2 S-net、5 気象庁（海底）、6 気象庁（陸） */
    ST = T.map((type, i) => ({ type, net: type === 8 ? 1 : type === 7 ? 6 : type, sea: type > 1 && type < 6, acc: i !== 4 && type < 7 })),
    f = (net, run) => {
      const m = load(['stUse', 'stSrc', 'stPlum'], { ST, cfg: { net }, netRun: run || null });
      return ['stSrc', 'stPlum'].map(k => T.map((_, i) => (m[k](i) ? 1 : 0)).join('')).join(' ');
    },
    std = load(['CFG0'], { CFG_VER: 1 }).CFG0.net;
  assert.equal(std[0], false, '既定では K-NET を使わない');
  assert.equal(std.length, 7);
  assert.ok(std.slice(1).every(x => x));
  assert.equal(f(std), '10111011 11000000');
  const on = [...std];
  on[0] = true;
  assert.equal(f(on), '10111111 11000100', 'K-NET は震源・MにもPLUM法にも加わる');
  assert.equal(f(on, std), '10111011 11000000', '地震の発生中は、始めたときの設定のまま');
});
test('観測点の一覧（data/map.js）：種類ごとの数と、KiK-net の深い所の15点', () => {
  const B = require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'data', 'map.js'), 'utf8') + ';B', { window: {} }),
    { ST_KIK } = load(['ST_KIK']),
    n = Array(9).fill(0),
    code = new Set();
  for (const s of B.stations) {
    n[s[4]]++;
    code.add(s[0]);
  }
  assert.deepEqual(n, [1039, 696, 150, 51, 36, 13, 238, 443, 85], '種類ごとの数');
  assert.equal(ST_KIK.length, 15);
  for (const c of [...ST_KIK, 'SITH10', 'SZOH22']) assert.ok(code.has(c), c);
  assert.equal(B.seis.split('|').length, 14, '深さ50kmごと');
});
test('レベル法・最終報の時刻：Mに応じた時間（eewEndM）は発表記録の範囲に入る', () => {
  const { eewEndM } = load(['EEW_END_I', 'eewEndM']);
  near(eewEndM(4), 44, 1e-9);
  assert.ok(eewEndM(3) >= 28 && eewEndM(3) <= 40);
  assert.ok(eewEndM(5) >= 48 && eewEndM(5) <= 66);
  assert.ok(eewEndM(9) < 130);
});
test('発表の書き方：1〜2点と震度3以下は「程度以上」、3点以上は「○から○程度」、1点だけは「なし」', () => {
  const { repMx, repM } = load(['repMx', 'repM'], { CLS_LABEL: ['0', '1', '2', '3', '4', '5弱', '5強', '6弱', '6強', '7'], mTxE: (e, M) => 'M' + M.toFixed(1) });
  assert.equal(repMx({ kind: 3, minC: 5, maxC: 6 }), '5弱から5強程度');
  assert.equal(repMx({ kind: 3, minC: 6, maxC: 6 }), '5強程度');
  assert.equal(repMx({ kind: 3, minC: 3, maxC: 4 }), '3から4程度');
  assert.equal(repMx({ kind: 3, minC: 3, maxC: 3 }), '3程度以上');
  assert.equal(repMx({ kind: 2, minC: 4, maxC: 5 }), '5弱程度以上');
  assert.equal(repMx({ kind: 1, minC: 5, maxC: 5 }), '5弱程度以上');
  assert.equal(repMx({ kind: 2, minC: 4, maxC: 4, one: true }), 'なし');
  assert.equal(repMx({ kind: 2, maxC: 0, rec: true }), 'なし');
  assert.equal(repM(null, { kind: 2, M: 5 }), 'M5.0程度以上');
  assert.equal(repM(null, { kind: 3, M: 5 }), 'M5.0');
});
test('揺れの始まり（rtRise）：届いてすぐは、そこまでに壊れた分のMの揺れ。時間とともに増え、壊れ終わると rtShake と同じ', () => {
  const ST = [{ lon: 0, lat: 0 }],
    { rtRise, rtShake } = load(['rtShake', 'rtRise'], { ST, metrics: () => ({ X: 10 }), PDLY_0: 10, PDLY_K: 0.045, PDLY_MAX: 4 }),
    mk = M => ({ q: { M }, t0: 0, stI: [6], stTP: [3], stTS: [5.2], stDur: [20] });
  assert.equal(rtRise(mk(7), 0, 2), -9);
  assert.ok(rtRise(mk(7), 0, 4) < rtRise(mk(5), 0, 4) - 0.8, '大きい地震ほど、始まりは最後の強さより弱い');
  let v = -9;
  for (let t = 3; t < 60; t += 0.5) {
    const x = rtRise(mk(7), 0, t);
    assert.ok(x >= v - 1e-9 && x <= rtShake(6, 3, 5.2, 20, t, true, 0) + 1e-9, `${t}秒`);
    v = x;
  }
  near(v, rtShake(6, 3, 5.2, 20, 60, true, 0), 1e-9);
});
test('続けて起きた地震（ewSame）：時刻と振幅が、先の地震の推定に合う点だけ同じ地震とみなす', () => {
  const ST = [{ lon: 138, lat: 36, type: 6 }, { lon: 139.8, lat: 36, type: 6 }],
    m = load(['clamp01', 'VF_D', 'vP', 'kmDist', 'EW', 'EW_PUB', 'ewT0', 'ewMP', 'ewMU', 'ewSame'], {
      ST, D2R: Math.PI / 180, cfg: { delay: 3 },
      ewEst: () => [137.9, 36, 10, { M: 6 }, 100],
      ewAmp: (e, i) => e.a[i], ewAt: a => a
    }),
    R = [Math.hypot(m.kmDist(137.9, 36, 138, 36), 10), Math.hypot(m.kmDist(137.9, 36, 139.8, 36), 10)],
    amp = R.map(r => 0.72 * 6 - 1.2 * log10(r) - 5e-4 * r + 0.05 - 0.46),
    A = { firstDet: 102, pk: [{ i: 0, a: 102 }] },
    f = (i, dt, dM) => m.ewSame(A, { a: amp.map(x => x + 0.72 * dM) }, { i, p: 100 + R[i] / m.vP(R[i], 10) + dt, a: 100 + R[i] / m.vP(R[i], 10) + dt + 0.5 });
  assert.equal(f(1, 0, 0), true);
  assert.equal(f(1, 10, 0), true, '遠い点は、時刻のずれの重みが小さい');
  assert.equal(f(0, 10, 0), false, '近い点は、10秒ずれたら別の地震');
  assert.equal(f(1, 0, 1.5), false, 'Mが1.5違えば別の地震');
});
/* 予測震度の点・PLUM法を、本物の観測点・地域のデータで動かす（Version 376） */
let ep376 = null;
function eewArea376() {
  if (ep376) return ep376;
  const vm = require('node:vm'),
    B = vm.runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'data', 'map.js'), 'utf8') + ';B', { window: {} }),
    AREAS = B.areas.map(a => ({ name: a[1], cities: [] })),
    ST = B.stations.map(s => ({ code: s[0], lon: s[2], lat: s[3], type: s[4], arv: s[5] })),
    G = { AREAS, ST, CITIES: [], D2R: Math.PI / 180, atob, cfg: { deep: true, lpw: false, plum: true }, jobLate: () => false, faultLen: () => 0, plumT: null, epT: null, stNear: () => ST.keys() };
  const near2 = new Map();
  ST.forEach((s, i) => {
    if (s.type && s.type < 6) return;
    const k = Math.floor(s.lon * 2) + ',' + Math.floor(s.lat * 2);
    if (!near2.has(k)) near2.set(k, []);
    near2.get(k).push(i);
  });
  G.stNear = (lon, lat) => {
    const r = [];
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) r.push(...(near2.get(Math.floor(lon * 2) + x + ',' + (Math.floor(lat * 2) + y)) || []));
    return r;
  };
  const T = load(['kmDist', 'cls', 'EP_N', 'EP_P', 'EP_O', 'eewPts', 'eewIc', 'eewI', 'predictSrc', 'plumSt', 'plumStG'], G);
  return (ep376 = { B, AREAS, ST, T });
}
test('速報の予測の点（eewPts）：気象庁の震度観測点 4368か所。すべての地域にあり、増幅度と地域の差が範囲に入る（Version 376）', () => {
  const { AREAS, B, T } = eewArea376(),
    P = T.eewPts();
  assert.equal(P.g.length, 4368);
  assert.equal(P.jma.reduce((a, b) => a + b, 0), 671, '気象庁の点');
  assert.equal(P.at.length, AREAS.length + 1);
  assert.equal(P.at[AREAS.length], 4368);
  assert.equal(P.of.length, AREAS.length);
  AREAS.forEach((a, i) => {
    assert.ok(P.at[i + 1] > P.at[i], a.name);
    assert.ok(P.of[i] > -0.6 && P.of[i] < 1, a.name + P.of[i]);
    const m = [B.areas[i][2], B.areas[i][3]];
    for (let k = P.at[i]; k < P.at[i + 1]; k++) assert.ok(Math.hypot((P.lon[k] - m[0]) * 91, (P.lat[k] - m[1]) * 111) < 230, `${a.name} ${P.lon[k]} ${P.lat[k]}`);
  });
  for (const g of P.g) assert.ok(g > -0.6 && g < 0.9, String(g));
});
test('速報の予測震度：発表された震源とMを入れると、発表された地域の震度の階級と7割以上合い、大きすぎる・小さすぎるの片寄りが無い（2021年千葉県北西部、2022年日向灘。Version 376）', () => {
  const { AREAS, T } = eewArea376(),
    /* 気象庁の発表の記録（最後の報）：震源・M と、階級ごとの地域の番号 */
    REC = [
      [35.6, 140.1, 60, 6.5, { 6: [70], 5: [60, 61, 66, 67, 69, 71, 72, 73, 81], 4: [57, 62, 63, 64, 65, 68, 74, 76, 77, 82, 84, 93, 94, 96, 101, 102] }],
      [32.7, 132.1, 40, 6.8, { 6: [160, 166, 167, 168, 169], 5: [139, 140, 143, 161, 165], 4: [127, 130, 131, 132, 133, 136, 137, 138, 141, 142, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 162, 163, 164, 170, 171, 172, 173] }]
    ];
  let n = 0,
    ok = 0,
    up = 0,
    dn = 0;
  REC.forEach(([lat, lon, depth, M, C]) => {
    const pr = T.predictSrc({ lat, lon, depth, M }, { era: {} });
    AREAS.forEach((a, i) => {
      const r = +(Object.keys(C).find(c => C[c].includes(i)) || 3),
        c = Math.max(3, T.cls(pr[i].v));
      assert.ok(pr[i].l <= pr[i].v + 1e-9, '点とみなした震度は、断層の長さを考えた震度以下');
      if (r < 4 && c < 4) return;
      n++;
      ok += r === c;
      up += c > r;
      dn += c < r;
    });
  });
  assert.ok(ok / n > 0.75, `${ok}/${n}`);
  assert.ok(Math.abs(up - dn) / n < 0.2, `大 ${up} 小 ${dn} / ${n}`);
});
test('PLUM法の表（plumSt）：気象庁の観測点は、自分のいる地域に自分の震度以上を予測し、30kmより遠い地域には予測しない（Version 376）', () => {
  const { AREAS, ST, T } = eewArea376(),
    P = T.eewPts(),
    M = new Map(T.plumSt());
  let n = 0,
    own = 0;
  ST.forEach((s, i) => {
    if (s.type !== 6 && s.type !== 7) return;
    n++;
    const L = M.get(i);
    if (!L) return;
    const D = new Map();
    for (let j = 0; j < L.length; j += 2) {
      D.set(L[j], L[j + 1]);
      assert.ok(Math.abs(L[j + 1]) < 2.6, `${s.code} ${L[j + 1]}`);
    }
    AREAS.forEach((a, k) => {
      let near = 1e9;
      for (let p = P.at[k]; p < P.at[k + 1]; p++) near = Math.min(near, T.kmDist(P.lon[p], P.lat[p], s.lon, s.lat));
      if (near > 30.001) assert.ok(!D.has(k), s.code + a.name);
      else assert.ok(D.has(k), s.code + a.name);
      if (near < 1 && D.get(k) >= -1e-9) own++;
    });
  });
  assert.equal(n, 681);
  assert.ok(own / n > 0.95, `自分のいる地域に、自分の震度以上 ${own}/${n}`);
});

/* ---------- テロップの小地図（実際の放送に合わせた範囲と、府県予報区ごとの色） ---------- */
let inset376 = null;
function insetT() {
  if (inset376) return inset376;
  const c = require('node:vm').createContext({ window: {} });
  require('node:vm').runInContext(
    require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'data', 'map.js'), 'utf8').replace(/^\s*const (B|PREF)\b/gm, 'var $1'),
    c
  );
  class Path2D {
    constructor() {
      this.r = [];
    }
    moveTo(x, y) {
      this.r.push([[x, y]]);
    }
    lineTo(x, y) {
      this.r[this.r.length - 1].push([x, y]);
    }
    closePath() {}
  }
  const T = load(['INSET_M', 'INSET_HK', 'INSET_LAKE', 'insetReg', 'insetShp', 'insetHk', 'insetView', 'regionOf'], {
    PREF: c.PREF,
    D2R: Math.PI / 180,
    coastIns: new Map(),
    insetShpC: null,
    Path2D,
    prefShort: {}
  });
  const AREAS = c.B.areas.map(a => ({ code: a[0], name: a[1], lon: a[2], lat: a[3], pref: a[4] }));
  AREAS.forEach(a => (a.reg = T.regionOf(a)[0]));
  return (inset376 = { T, AREAS, M: T.insetShp().M, lake: T.insetShp().lake });
}
/* 点が形の中にあるか（輪ごとに数える） */
const inRings = (rs, x, y) =>
  rs.some(g => {
    let k = false;
    for (let i = 0, j = g.length - 1; i < g.length; j = i++)
      if (g[i][1] > y !== g[j][1] > y && x < ((g[j][0] - g[i][0]) * (y - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) k = !k;
    return k;
  });
test('テロップの小地図の範囲：実際の放送を測った10例と、中心は0.25度・広さは4%以内で合う', () => {
  const { T } = insetT(),
    P = (...a) => a.map(n => 'p' + n),
    HK = ['h-c', 'h-s', 'h-n', 'h-e'];
  /* [名前, 幅, 高さ, 府県予報区, 震央, 測った中心, 測った横の度数] */
  for (const [n, w, h, regs, ep, c, W] of [
    ['2026-07-28 熊本', 107, 130, P(40, 41, 42, 43, 44, 45, 46), [130.7, 32.6], [130.35, 32.12], 5.05],
    ['2026-05-02 奈良', 97, 117, P(29, 24, 26, 27, 28, 30), [135.6, 34.1], [135.59, 34.59], 3.61],
    ['2024-02-26 愛媛', 145, 176, P(38), [132.5, 33.6], [132.86, 33.61], 3.58],
    ['2023-06-11 苫小牧沖', 119, 146, [...HK, 'p2'], [141.8, 42.6], [144.13, 42.88], 11.02],
    ['2023-05-11 千葉', 146, 176, P(12, 13), [140.2, 35.2], [139.91, 35.51], 3.61],
    ['2022-08-11 道北', 129, 151, ['h-n'], [142.1, 44.9], [142.07, 44.0], 3.68],
    ['2022-03-23 石川', 111, 134, P(17), [137.3, 37.5], [136.83, 36.78], 3.53],
    ['2020-01-03 茨城', 104, 127, P(8, 12, 11), [141.1, 35.8], [139.85, 35.94], 3.57],
    ['2013-08-08 奈良（誤報）', 130, 154, [...P(8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 43, 44), 't-i'], [135.7, 34.4], [135.44, 35.35], 12.97],
    ['2011-03-11 宮城', 77, 95, P(4, 3, 7, 5, 6), [142.7, 38.2], [140.88, 38.64], 4.18]
  ]) {
    const v = T.insetView(w, h, regs, { lon: ep[0], lat: ep[1] }, w * 0.172);
    near(v.cx, c[0], 0.25, n + ' 中心の経度');
    near(-v.cy, c[1], 0.25, n + ' 中心の緯度');
    near(w / v.sc / W, 1, 0.04, n + ' 広さ');
  }
});
test('テロップの小地図の形：府県予報区56すべてにあり、どの地域の代表点も自分の府県予報区の中（北海道は4つに分かれる）', () => {
  const { AREAS, M } = insetT(),
    regs = new Set(AREAS.map(a => a.reg));
  assert.equal(M.size, 56);
  assert.deepEqual([...M.keys()].sort(), [...regs].sort());
  let far = 0;
  for (const a of AREAS) {
    const o = M.get(a.reg);
    assert.ok(o.r[0] < o.r[1] && o.r[2] < o.r[3], a.reg + ' の箱');
    if (inRings(o.p.r, a.lon, -a.lat)) continue;
    /* 代表点は、島と島の間や、簡略化した形の少し外にあることがある */
    far++;
    let d = 1e9;
    for (const g of o.p.r) for (const c of g) d = Math.min(d, Math.hypot(c[0] - a.lon, c[1] + a.lat));
    assert.ok(d < 0.25, `${a.name} が ${a.reg} の形から ${d.toFixed(2)}度`);
    for (const [k, q] of M) if (k !== a.reg) assert.ok(!inRings(q.p.r, a.lon, -a.lat), `${a.name} が ${k} の中`);
  }
  assert.ok(far <= 20, '外れた地域 ' + far);
});
test('テロップの小地図の範囲：対象の府県予報区と×が必ず枠の中。地域が増えたら、せまくはならない', () => {
  const { AREAS, M, T } = insetT(),
    keys = [...M.keys()];
  let s = 7;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const chk = (w, h, regs, ep, name) => {
    const n = Math.max(8, w * 0.172),
      v = T.insetView(w, h, regs, { lon: ep[0], lat: ep[1] }, n),
      x = X => (X - v.cx) * v.sc + w / 2,
      y = Y => (Y - v.cy) * v.sc + h / 2;
    assert.ok(w / v.sc >= 3.58 - 1e-9 && h / v.sc >= 4.34 - 1e-9, name + ' 最小の範囲');
    for (const r of regs) {
      const b = M.get(r).r;
      assert.ok(x(b[0]) >= 0 && x(b[1]) <= w && y(b[2]) >= 0 && y(b[3]) <= h, `${name} ${r}`);
    }
    const e = n * 0.45 - 1e-6;
    assert.ok(x(ep[0]) >= e && x(ep[0]) <= w - e && y(-ep[1]) >= e && y(-ep[1]) <= h - e, name + ' ×');
    return v.sc;
  };
  /* 横テロップ（縦長の枠）と縦テロップ（横長・正方形の枠） */
  for (const [w, h] of [[90, 109.5], [155, 189], [48.7, 32.8], [62, 65]]) {
    for (const a of AREAS) chk(w, h, [a.reg], [a.lon + 0.4, a.lat - 0.3], a.name);
    for (let i = 0; i < 200; i++) {
      const a = AREAS[Math.floor(rnd() * AREAS.length)],
        ep = [a.lon + 4 * rnd() - 2, a.lat + 4 * rnd() - 2],
        regs = [a.reg];
      let sc = chk(w, h, regs, ep, 'n1');
      for (let k = 0; k < 6; k++) {
        const r = keys[Math.floor(rnd() * keys.length)];
        if (regs.includes(r)) continue;
        regs.push(r);
        const q = chk(w, h, regs, ep, 'n' + regs.length);
        /* ×を枠に入れるための縮小の分（1%未満）だけは、逆になることがある */
        assert.ok(q <= sc * 1.15, `${regs} ${q} ${sc}`);
        sc = q;
      }
    }
    chk(w, h, keys, [143, 38.3], '全国');
  }
});

test('海の格子の準備が済む前に時刻を動かしても、移動が終わる（移動の間は、待つ側がその準備を進める）', () => {
  for (const RUN of [{}, null]) {
    const jobQ = [],
      G = { jobQ, RUN, JOB_DL: 1, seaReady: false };
    const sea = {
      key: 'sea',
      fin: false,
      g: null,
      mk: function* () {
        for (let i = 0; i < 5; i++) yield;
        G.ctx.seaReady = true;
      }
    };
    jobQ.push(sea);
    G.seaJobGet = () => sea;
    G.seaEnsure = () => assert.equal(sea.fin, true, '準備が済んでから先へ進む');
    const { seaEnsureG } = load(['jobStep', 'seaEnsureG'], G);
    G.ctx = seaEnsureG.constructor.constructor('return this')();
    const g = seaEnsureG();
    let n = 0,
      r = g.next();
    while (!r.done && n++ < 50) {
      /* ふだんは、毎コマの jobTick がほかのジョブも進める。移動の間は進めない */
      if (!RUN && sea.g === null) sea.g = sea.mk();
      if (!RUN && !sea.fin && sea.g.next().done) {
        sea.fin = true;
        jobQ.length = 0;
      }
      r = g.next();
    }
    assert.equal(r.done, true, RUN ? '移動の間も終わる' : 'ふだんも終わる');
    assert.equal(sea.fin, true);
    assert.equal(jobQ.length, 0);
  }
});
