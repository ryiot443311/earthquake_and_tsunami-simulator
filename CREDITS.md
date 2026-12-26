# クレジット・出典

このリポジトリ（`index.html`・`data/`・`lib/`）に同梱しているデータとライブラリの出典です。

## データ

- **表層地盤の増幅率**: 防災科学技術研究所 J-SHIS 地震ハザードステーション（https://www.j-shis.bosai.go.jp/）のデータを加工（約0.025度×0.017度の格子に間引き・画像化）して作成。元データそのものではありません。利用条件は [J-SHIS 利用規約](https://www.j-shis.bosai.go.jp/en/agreement) に従います。
- **震央地名の境界**: [0Quake/JMA_Region](https://github.com/0Quake/JMA_Region)（CC0、出典：気象庁）を0.02度の格子に加工。
- **津波観測点**: 気象庁防災情報XMLのコード表と、[ingen084/jma-code-dictionary](https://github.com/ingen084/jma-code-dictionary) の `derived/TsunamiStationLocation.csv`（MIT License）。一部の観測点は [0Quake/Zero-Quake](https://github.com/0Quake/Zero-Quake) の `TsunamiStations.json` で補完。
- **日本の周りの陸（地図と津波の計算）**: [Natural Earth](https://www.naturalearthdata.com/)（パブリックドメイン）の 1:50m 国境データ（[world-atlas](https://github.com/topojson/world-atlas) 経由）から日本を除き、簡略化して作成。日本から離れた海の計算の海岸は 1:10m の陸のデータから作成。
- **海の深さ（津波の到達時刻と波の広がり）**: NOAA ETOPO1（パブリックドメイン）を加工（AWS Terrain Tiles の標高タイルから作成。日本から離れた海は10分格子の版から作成）。
- **港・湾の海岸線（地図の海岸の形、津波の波の当たり判定、海岸からの距離）**: 国土交通省 国土数値情報（行政区域データ）を加工（[smartnews-smri/japan-topography](https://github.com/smartnews-smri/japan-topography) の簡略化データから作成）。
- **緊急警報放送の信号**: 昭和60年郵政省告示第405号（緊急警報信号の構成）に基づいてその場で合成（録音ではありません）。

## 過去の地震・想定と、計算の調整に使った情報

- 震源・規模・発震機構・震度・緊急地震速報の発表状況: 気象庁
- 過去の緊急地震速報と津波警報・注意報の発表の記録: 気象庁（緊急地震速報の内容、発表した津波警報・注意報の検証、地震・火山月報）、内閣府（2003年十勝沖地震の資料）
- 観測点ごとの計測震度: 気象庁「地震・火山月報（防災編）」（[iku55/shindodb](https://github.com/iku55/shindodb) 経由）、気象庁 震度データベース
- 断層のすべりのムラ（強震動生成域・大すべり域）: 各地震の研究、内閣府（中央防災会議）の想定などの図から読み取った近似値
- 2011年・2003年の津波の波源: 津波の波形から求めた断層のすべりの値。Satake ほか（2013、BSSA）、Tanioka ほか（2004、Earth, Planets and Space）
- 想定の地震: 首都直下（都心南部直下）は内閣府の被害想定（2025年）、南海トラフは内閣府の検討会（2012年）、日本海溝・千島海溝は内閣府「日本海溝・千島海溝沿いの巨大地震モデル検討会」最終報告（2022年）
- 1995年兵庫県南部地震・1923年関東地震: 気象庁、地震調査委員会、Kamae・Irikura（1998、BSSA）、行谷ほか（2011）と港湾空港技術研究所報告63-1の断層モデルの一覧
- 1923年の余震: 気象庁 震度データベース、武村（1998、1999）、内閣府「1923 関東大震災報告書 第1編」（2006年）
- 停電（供給区域、停電の軒数、発電所の出力、復旧の手順）: 資源エネルギー庁・経済産業省・内閣府・電力広域的運営推進機関・東京電力パワーグリッド・東北電力などの公表資料。変電所・配電線の区画の分け方は推定

## 計算に使っている主な式・方法

- 揺れの強さ: 司・翠川（1999）、等価震源距離 Ohno ほか（1993）
- 震度への換算: 藤本・翠川（2005）、翠川ほか（1999）
- 津波: Okada（1985）、グリーンの法則、気象庁の津波予報データベース方式（簡略化）
- 遠い所の地震波の到達時刻: iasp91 走時表（Kennett & Engdahl 1991、ObsPy の TauP で計算）
- 室内の揺れ: 気象庁 震度階級関連解説表に合わせて調整。揺れの形は、気象庁の強震波形のページ（2011年東北地方太平洋沖地震、1995年兵庫県南部地震、2016年熊本地震、2024年能登半島地震）の図と見比べて調整（記録のデータは含まない）。断層の近くのパルス: Mavroeidis・Papageorgiou（2003、BSSA）、家具の傾き: Housner（1963、BSSA）

詳しくは [docs/simulation.md](docs/simulation.md) を見てください。

## 開くときに取得する情報（公開版だけ）

- 直近の地震: [P2P地震情報](https://www.p2pquake.net/) API（[気象庁](https://www.jma.go.jp/)の地震情報）
- 発震機構: 米国地質調査所（[USGS](https://earthquake.usgs.gov/)）
- 直近の地震をまとめたファイル（`quake-data` ブランチの `quakes.json`）: 上の気象庁の地震情報と USGS の発震機構を、このリポジトリで編集・加工して作成。気象庁・USGS が作成したものではありません。
- 文字: Google Fonts（BIZ UDPGothic、Zen Kaku Gothic New、Noto Sans JP。SIL Open Font License）

## ライブラリ

- **three.js r128**（OrbitControls を含む、必要な部品だけを束ねて `lib/three.r128.min.js` に同梱）: MIT License, Copyright © 2010-2021 three.js authors. https://github.com/mrdoob/three.js
