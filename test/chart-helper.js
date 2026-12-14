/* MARGIN CALL · TALOS — K 线图表纯函数单测（node test/chart-helper.js）
 * 覆盖：nice 刻度、自适应 y 轴范围（振幅扩展/6% 留白 auto|wide 5–7 条）、MA、平滑路径、
 * markers 对齐/排序/过滤、空态文案、bars/ma 规范化、时间/量/价格格式、API 面。
 * 不依赖 DOM：require app/js/chart.js 后调用 MCChart._ 纯函数。
 */
'use strict';

var path = require('path');
var MCChart = require(path.resolve(__dirname, '..', 'app', 'js', 'chart.js'));
var C = MCChart._;
var pass = 0, fail = 0, lines = [];

function ok(name, cond, detail) {
  if (cond) { pass++; lines.push('PASS  ' + name); }
  else { fail++; lines.push('FAIL  ' + name + (detail ? '  — ' + detail : '')); }
}
function eq(name, a, b) {
  ok(name, JSON.stringify(a) === JSON.stringify(b), 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b));
}
function near(a, b, eps) {
  eps = eps == null ? 1e-6 : eps;
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
}

/* ── 1. API 面 ─────────────────────────────────────────────────────────── */
ok('API.version === v2', MCChart.version === 'v2', String(MCChart.version));
ok('API.candles/tickCross/pulse/bench 均为函数',
  ['candles', 'tickCross', 'pulse', 'bench'].every(function (k) { return typeof MCChart[k] === 'function'; }));
ok('内部纯函数暴露齐全',
  ['niceStep', 'computeScale', 'calcMA', 'prepMarkers', 'nearestBarIndex', 'smoothPath',
    'normBars', 'normMa', 'emptyMessage', 'isEmptyState', 'fmtTime', 'fmtVol', 'fmtPrice']
    .every(function (k) { return typeof C[k] === 'function'; }));
eq('ANIM 常量（180ms 淡入 / stagger≤240 / 120ms pulse）',
  { fade: C.ANIM.fade, stagger: C.ANIM.stagger, reveal: C.ANIM.reveal, total: C.ANIM.total, pulse: C.ANIM.pulse },
  { fade: 180, stagger: 160, reveal: 80, total: 240, pulse: 120 });
ok('模块同时挂到 globalThis.MCChart', globalThis.MCChart === MCChart);

/* ── 2. nice 刻度（1 / 2 / 2.5 / 5 × 10^n）─────────────────────────────── */
eq('niceStep(0.7) = 1', C.niceStep(0.7), 1);
eq('niceStep(1.2) = 2', C.niceStep(1.2), 2);
eq('niceStep(2.1) = 2.5', C.niceStep(2.1), 2.5);
eq('niceStep(3) = 5', C.niceStep(3), 5);
eq('niceStep(0.03) = 0.05', C.niceStep(0.03), 0.05);
eq('niceStep(120) = 200', C.niceStep(120), 200);
eq('niceStep(0.021) = 0.025', C.niceStep(0.021), 0.025);
eq('niceStep(1000) = 1000', C.niceStep(1000), 1000);
eq('niceStep(0) fallback = 1', C.niceStep(0), 1);
eq('decimalsForStep(0.25) = 2', C.decimalsForStep(0.25), 2);
eq('decimalsForStep(2.5) = 1', C.decimalsForStep(2.5), 1);
eq('decimalsForStep(0.025) = 3', C.decimalsForStep(0.025), 3);
eq('decimalsForStep(25) = 0', C.decimalsForStep(25), 0);

/* ── 3. 自适应 y 轴范围 ────────────────────────────────────────────────── */
function mkBars(n, f) {
  var out = [];
  for (var i = 0; i < n; i++) {
    var b = f ? f(i) : null;
    var base = 100 + Math.sin(i / 5) * 8;
    var o = b && b.o != null ? b.o : base;
    var c = b && b.c != null ? b.c : base + (i % 2 ? 0.6 : -0.4);
    var h = b && b.h != null ? b.h : Math.max(o, c) + 0.5;
    var l = b && b.l != null ? b.l : Math.min(o, c) - 0.5;
    out.push({ t: i * 60000, o: o, h: h, l: l, c: c, v: 100 + i * 7, amt: 0 });
  }
  return out;
}

(function () {
  var bars = mkBars(60);
  var s = C.computeScale(bars, {});
  ok('computeScale: 返回有效刻度对象', !!s && typeof s.step === 'number');
  ok('computeScale: 网格线 5–7 条（含上下沿）', s.ticks.length >= 5 && s.ticks.length <= 7, 'count=' + s.ticks.length);
  ok('computeScale: min/max 覆盖全部可见 bar 的 low/high',
    s.min < s.rawMin && s.max > s.rawMax, 'min=' + s.min + ' rawMin=' + s.rawMin + ' max=' + s.max + ' rawMax=' + s.rawMax);
  ok('computeScale: 留白 ≥ 6%（上下各 6%）',
    s.min <= s.rawMin - 0.06 * (s.rawMax - s.rawMin) + 1e-9 &&
    s.max >= s.rawMax + 0.06 * (s.rawMax - s.rawMin) - 1e-9);
  var uniform = true;
  for (var i = 1; i < s.ticks.length; i++) {
    if (!near(s.ticks[i] - s.ticks[i - 1], s.step, 1e-6)) uniform = false;
  }
  ok('computeScale: tick 等距 = step', uniform, JSON.stringify(s.ticks));
  ok('computeScale: tick[0]=min, tick[last]=max',
    near(s.ticks[0], s.min, 1e-9) && near(s.ticks[s.ticks.length - 1], s.max, 1e-9));
  ok('computeScale: step 为 1/2/2.5/5×10^n',
    [1, 2, 2.5, 5].some(function (nf) {
      var k = s.step / Math.pow(10, Math.floor(Math.log10(s.step) + 1e-9));
      return Math.abs(k - nf) < 1e-6;
    }), 'step=' + s.step);
  ok('computeScale: 正常振幅不触发扩展', s.expanded === false && s.amplitudePct > 0.6);
  ok('computeScale: 默认 source=auto', s.source === 'auto' && s.scale === 'auto');
  ok('computeScale: 所有 tick 有限且落在 [min,max]',
    s.ticks.every(function (t) { return isFinite(t) && t >= s.min - 1e-9 && t <= s.max + 1e-12; }));
})();

(function () {
  /* 振幅 < 0.6% → 扩到 ±0.3% */
  var bars = mkBars(20, function () { return { o: 100, h: 100.05, l: 99.95, c: 100.02 }; });
  var s = C.computeScale(bars, {});
  ok('computeScale: 振幅 0.1% < 0.6% 触发扩展', s.expanded === true, 'amp=' + s.amplitudePct + '%');
  ok('computeScale: 扩展后轴覆盖 ±0.3%（100±0.3）',
    s.min <= 99.7 && s.max >= 100.3, 'min=' + s.min + ' max=' + s.max);
  ok('computeScale: 扩展后仍有 5–7 条线', s.ticks.length >= 5 && s.ticks.length <= 7);
  ok('computeScale: tick 间距合理（不塌缩）', s.max - s.min >= 0.6, 'span=' + (s.max - s.min));
})();

(function () {
  /* 极端窄幅（几乎一字）也安全 */
  var bars = mkBars(5, function () { return { o: 50, h: 50, l: 50, c: 50 }; });
  var s = C.computeScale(bars, {});
  ok('computeScale: 一字价（振幅 0）扩展并有限', !!s && s.expanded === true && isFinite(s.min) && isFinite(s.max) && s.max > s.min,
    s ? ('min=' + s.min + ' max=' + s.max) : 'null');
  ok('computeScale: 一字价 tick 5–7 条', !!s && s.ticks.length >= 5 && s.ticks.length <= 7);
})();

(function () {
  /* 大量价格区间下 tick 数量 5–7、覆盖、step nice */
  var cases = [
    [0.0005, 0.0009], [0.5, 0.503], [0.5, 0.9], [1, 3], [9, 11], [100, 101],
    [12345, 12360], [99990, 100010], [12.34, 12.35], [0.001, 0.0015]
  ];
  var allOk = true, allCover = true, allNice = true, detail = '';
  cases.forEach(function (r) {
    var bars = [{ t: 0, o: r[0], h: r[0], l: r[0], c: r[0], v: 1 }, { t: 1, o: r[1], h: r[1], l: r[1], c: r[1], v: 1 }];
    var s = C.computeScale(bars, {});
    if (!s) { allOk = false; detail += ' null@' + r.join('-'); return; }
    if (!(s.ticks.length >= 5 && s.ticks.length <= 7)) { allOk = false; detail += ' count=' + s.ticks.length + '@' + r.join('-'); }
    if (!(s.min < r[0] && s.max > r[1])) { allCover = false; detail += ' cover@' + r.join('-') + ':' + s.min + '..' + s.max; }
    var k = s.step / Math.pow(10, Math.floor(Math.log10(s.step) + 1e-9));
    if (![1, 2, 2.5, 5].some(function (nf) { return Math.abs(k - nf) < 1e-6; })) { allNice = false; detail += ' step=' + s.step; }
  });
  ok('computeScale: 10 个价格区间均 5–7 条线', allOk, detail);
  ok('computeScale: 10 个价格区间均覆盖 rawMin/rawMax', allCover, detail);
  ok('computeScale: 10 个价格区间 step 均为 nice 刻度', allNice, detail);
})();

(function () {
  /* auto = 可见窗口；wide = 全部 bars */
  var all = [];
  var i;
  for (i = 0; i < 40; i++) all.push({ t: i, o: 50 + i, h: 51 + i, l: 49 + i, c: 50 + i, v: 10 });
  var recent = [];
  for (i = 0; i < 20; i++) recent.push({ t: 1000 + i, o: 98 + (i % 3), h: 100 + (i % 3), l: 97 + (i % 3), c: 98 + (i % 3), v: 10 });
  var full = all.concat(recent);
  var visible = full.slice(-20);
  var auto = C.computeScale(visible, { scale: 'auto', allBars: full });
  var wide = C.computeScale(visible, { scale: 'wide', allBars: full });
  ok('computeScale: auto 用可见窗口（min≈97）', auto.min <= 97 && auto.max >= 100 && auto.min > 80, 'min=' + auto.min + ' max=' + auto.max);
  ok('computeScale: wide 用全部 bars（min≈49/max≈100）', wide.min <= 49 && wide.max >= 100 && wide.max > auto.max,
    'wide=' + wide.min + '..' + wide.max + ' auto=' + auto.min + '..' + auto.max);
  ok('computeScale: source 标记 auto/wide', auto.source === 'auto' && wide.source === 'wide');
  var wideNoAll = C.computeScale(visible, { scale: 'wide' });
  ok('computeScale: wide 无 allBars 时回退可见窗口不崩', !!wideNoAll && wideNoAll.source === 'auto' && wideNoAll.min === auto.min);
})();

(function () {
  /* 单 bar / 全无效 bars */
  var one = [{ t: 0, o: 100, h: 101, l: 99, c: 100.5, v: 10 }];
  var s = C.computeScale(one, {});
  ok('computeScale: 单 bar 可用', !!s && s.min < 99 && s.max > 101 && s.ticks.length >= 5);
  eq('computeScale: 空数组 → null', C.computeScale([], {}), null);
  eq('computeScale: null → null', C.computeScale(null, {}), null);
  var bad = [{ t: 0, o: NaN, h: NaN, l: NaN, c: NaN }, {}];
  eq('computeScale: 全无效 → null', C.computeScale(bad, {}), null);
})();

/* ── 4. MA 计算 ────────────────────────────────────────────────────────── */
(function () {
  var bars = [1, 2, 3, 4, 5, 6].map(function (v, i) { return { t: i, o: v, h: v, l: v, c: v, v: 1 }; });
  var ma3 = C.calcMA(bars, 3);
  ok('calcMA: 前 period-1 个为 NaN（不足周期不画）',
    isNaN(ma3[0]) && isNaN(ma3[1]) && !isNaN(ma3[2]), JSON.stringify(ma3));
  ok('calcMA(3): 滚动均值 [NaN,NaN,2,3,4,5]', isNaN(ma3[0]) && isNaN(ma3[1]) &&
    near(ma3[2], 2) && near(ma3[3], 3) && near(ma3[4], 4) && near(ma3[5], 5), JSON.stringify(ma3));
  var ma1 = C.calcMA(bars, 1);
  ok('calcMA(1): 等于收盘价本身', ma1.every(function (v, i) { return near(v, i + 1); }), JSON.stringify(ma1));
  var ma10 = C.calcMA(bars, 10);
  ok('calcMA(10): 数据不足全 NaN', ma10.length === 6 && ma10.every(function (v) { return isNaN(v); }));
  eq('calcMA: 空数组 → []', C.calcMA([], 5), []);
  ok('calcMA: period=0 → 全 NaN', C.calcMA(bars, 0).every(function (v) { return isNaN(v); }));
  var ma20 = C.calcMA(mkBars(240), 20);
  ok('calcMA(20): 240 bars 首个有效值在索引 19，且后段全部有效',
    isNaN(ma20[18]) && !isNaN(ma20[19]) && !isNaN(ma20[239]) && isFinite(ma20[239]));
  var closes = mkBars(240);
  var sum = 0;
  for (var k = 220; k < 240; k++) sum += closes[k].c;
  ok('calcMA(20): 窗口末值 = 最近 20 根收盘均值', near(ma20[239], sum / 20, 1e-9), 'got=' + ma20[239] + ' want=' + (sum / 20));
})();

/* ── 5. 平滑路径（Catmull-Rom → 三次贝塞尔）────────────────────────────── */
(function () {
  var p = C.smoothPath([{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }, { x: 30, y: 6 }]);
  ok('smoothPath: 4 点 → 1 M + 3 C（无折线锯齿）',
    !!p && p.length === 4 && p[0].type === 'M' && p.slice(1).every(function (s) { return s.type === 'C'; }),
    JSON.stringify(p && p.map(function (s) { return s.type; })));
  ok('smoothPath: 所有控制点有限', p.every(function (s) {
    return [s.x, s.y, s.c1x, s.c1y, s.c2x, s.c2y].every(function (v) { return v === undefined || isFinite(v); });
  }));
  ok('smoothPath: 段终点落在原数据点', p[1].x === 10 && p[1].y === 5 && p[2].x === 20 && p[3].x === 30 && p[3].y === 6);
  var q = C.smoothPath([{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }]);
  ok('smoothPath: 首段按端点切线（(0,0),(10,5),(20,0) → c1=(1.667,0.833), c2=(6.667,5)）',
    near(q[1].c1x, (10 - 0) / 6, 1e-6) && near(q[1].c1y, (5 - 0) / 6, 1e-6) &&
    near(q[1].c2x, 10 - (20 - 0) / 6, 1e-6) && near(q[1].c2y, 5),
    JSON.stringify(q[1]));
  ok('smoothPath: 中段 Catmull-Rom 切线（c1x=13.3333, c2x=18.3333）',
    near(q[2].c1x, 10 + (20 - 0) / 6, 1e-6) && near(q[2].c1y, 5) &&
    near(q[2].c2x, 20 - (20 - 10) / 6, 1e-6) && near(q[2].c2y, 0 - (0 - 5) / 6, 1e-6),
    JSON.stringify(q[2]));
  var two = C.smoothPath([{ x: 0, y: 0 }, { x: 5, y: 5 }]);
  ok('smoothPath: 2 点 → M + L', !!two && two.length === 2 && two[0].type === 'M' && two[1].type === 'L');
  var one = C.smoothPath([{ x: 3, y: 4 }]);
  ok('smoothPath: 1 点 → 仅 M', !!one && one.length === 1 && one[0].type === 'M');
  eq('smoothPath: 空 → null', C.smoothPath([]), null);
  eq('smoothPath: null → null', C.smoothPath(null), null);
  var withBad = C.smoothPath([{ x: 0, y: 0 }, { x: NaN, y: 5 }, { x: 10, y: 2 }, { x: 20, y: 0 }, { x: 30, y: 4 }]);
  ok('smoothPath: 跳过无效点仍生成曲线', !!withBad && withBad[0].type === 'M' && withBad.slice(1).every(function (s) { return s.type === 'C'; }));
})();

/* ── 6. markers 对齐 / 排序 / 过滤 ─────────────────────────────────────── */
(function () {
  var bars = [
    { t: 100, o: 10, h: 12, l: 9, c: 11, v: 1 },
    { t: 200, o: 11, h: 13, l: 10, c: 12, v: 1 },
    { t: 300, o: 12, h: 15, l: 11, c: 14, v: 1 }
  ];
  eq('nearestBarIndex: 精确命中', C.nearestBarIndex(bars, 200), 1);
  eq('nearestBarIndex: 最近 bar（105→0）', C.nearestBarIndex(bars, 105), 0);
  eq('nearestBarIndex: 最近 bar（250→1）', C.nearestBarIndex(bars, 250), 1);
  eq('nearestBarIndex: 中点平手取较早 bar（150→0）', C.nearestBarIndex(bars, 150), 0);
  eq('nearestBarIndex: 超出范围 → -1', C.nearestBarIndex(bars, 99), -1);
  eq('nearestBarIndex: 超出范围（300 之后）→ -1', C.nearestBarIndex(bars, 301), -1);
  eq('nearestBarIndex: 空 bars → -1', C.nearestBarIndex([], 100), -1);
  eq('nearestBarIndex: 非数字 t → -1', C.nearestBarIndex(bars, NaN), -1);

  var input = [
    { t: 300, price: 15, kind: 'high' },
    { t: 105, kind: 'open' },
    { t: 250, price: 9.5, kind: 'low', side: 'below' },
    { t: 999, kind: 'close' },
    { t: 100, kind: 'bogus' },
    { kind: 'open' },
    null,
    { t: 200, price: NaN, kind: 'close' },
    { t: 200, price: 12, kind: 'close', side: 'above', label: '平仓' }
  ];
  var pm = C.prepMarkers(input, bars);
  eq('prepMarkers: 过滤无效条目后剩 5 条', pm.length, 5);
  eq('prepMarkers: 按 t 升序（100,105,200,200,250,300 的 5 条）',
    pm.map(function (m) { return m.t; }), [105, 200, 200, 250, 300]);
  eq('prepMarkers: 对齐到最近 bar 索引', pm.map(function (m) { return m.index; }), [0, 1, 1, 1, 2]);
  eq('prepMarkers: 默认标签 开/平/低/高', pm.map(function (m) { return m.label; }), ['开', '平', '平仓', '低', '高']);
  ok('prepMarkers: 缺省 price 按 bar 字段补全（open→bar.o, close→bar.c, low→bar.l, high→bar.h）',
    pm[0].price === 10 && pm[1].price === 12 && pm[2].price === 12 && pm[3].price === 9.5 && pm[4].price === 15,
    JSON.stringify(pm.map(function (m) { return m.price; })));
  ok('prepMarkers: side 保留', pm[3].side === 'below' && pm[2].side === 'above' && pm[0].side === '');
  ok('prepMarkers: 超范围 t=999 被过滤', !pm.some(function (m) { return m.t === 999; }));
  ok('prepMarkers: 未知 kind=bogus 被过滤', !pm.some(function (m) { return m.kind === 'bogus'; }));
  eq('prepMarkers: 空 markers → []', C.prepMarkers([], bars), []);
  eq('prepMarkers: 空 bars → []', C.prepMarkers([{ t: 1, price: 2, kind: 'high' }], []), []);
  eq('prepMarkers: null → []', C.prepMarkers(null, bars), []);
  ok('prepMarkers: 标签映射常量 开/平/高/低',
    C.MARKER_DEFS.open.label === '开' && C.MARKER_DEFS.close.label === '平' &&
    C.MARKER_DEFS.high.label === '高' && C.MARKER_DEFS.low.label === '低');
  var sameT = C.prepMarkers([{ t: 300, price: 14, kind: 'close' }, { t: 300, price: 14, kind: 'open' }], bars);
  eq('prepMarkers: 同 t 按 kind 稳定排序（close<open）', sameT.map(function (m) { return m.kind; }), ['close', 'open']);
})();

/* ── 7. 空态 ───────────────────────────────────────────────────────────── */
ok('emptyMessage: 空数据用自定义/默认文案', C.emptyMessage(0) === '暂无行情 · 推进一分钟生成' &&
  C.emptyMessage(0, '自定义') === '自定义');
ok('emptyMessage: 单 bar 显示数据不足文案', /仅 1 根/.test(C.emptyMessage(1)));
ok('emptyMessage: ≥2 bar 返回空串', C.emptyMessage(2) === '' && C.emptyMessage(240) === '');
ok('isEmptyState: 0/1 为空态，≥2 非空态',
  C.isEmptyState(0) === true && C.isEmptyState(1) === true && C.isEmptyState(2) === false && C.isEmptyState(null) === true);

/* ── 8. 规范化 / 格式化 ────────────────────────────────────────────────── */
(function () {
  var raw = [
    { t: 5, o: 10, h: 8, l: 12, c: 11, v: -3 },            // h<l → swap；v 负数 → 0
    { t: 6, o: 20, h: 19, l: 18, c: 21, v: 100 },          // o/c 超出 h/l → clamp
    { t: 7, o: NaN, h: 1, l: 1, c: 1, v: 1 },              // 无效 → 丢弃
    null,
    { o: '7', h: '9', l: '6', c: '8', v: '50' }            // 数字字符串 + 缺 t → 用输出索引
  ];
  var nb = C.normBars(raw);
  ok('normBars: 丢弃无效条目（3 条有效）', nb.length === 3, JSON.stringify(nb));
  ok('normBars: h<l 自动交换', nb[0].h === 12 && nb[0].l === 8, JSON.stringify(nb[0]));
  ok('normBars: o/c 越界被 h/l 包住', nb[1].h === 21 && nb[1].l === 18, JSON.stringify(nb[1]));
  ok('normBars: 负数 v 归零，数字字符串转数字', nb[0].v === 0 && nb[2].v === 50 && nb[2].o === 7);
  ok('normBars: 缺 t 回退索引', nb[2].t === 2, 't=' + nb[2].t);
  eq('normBars: 空/非数组 → []', [C.normBars(null), C.normBars(undefined), C.normBars([])], [[], [], []]);

  eq('normMa: true → [5,10,20]', C.normMa(true), [5, 10, 20]);
  eq('normMa: undefined → [5,10,20]', C.normMa(undefined), [5, 10, 20]);
  eq('normMa: false → []', C.normMa(false), []);
  eq('normMa: null → []', C.normMa(null), []);
  eq('normMa: 自定义 [5,10,20]', C.normMa([5, 10, 20]), [5, 10, 20]);
  eq('normMa: 去重/过滤/转整数', C.normMa([5, 5, 10, '20', 0, -1, 2.9]), [5, 10, 20, 2]);
  ok('normalizeWindow: 0/负/NaN → 0；正数取整', C.normalizeWindow(0) === 0 && C.normalizeWindow(-5) === 0 &&
    C.normalizeWindow(NaN) === 0 && C.normalizeWindow('30') === 30 && C.normalizeWindow(12.9) === 12);

  globalThis.MC = { CONST: { START_HOUR: 9 } };
  eq('fmtTime: tick 0 → 09:00（与 ui.tickClock 同口径）', C.fmtTime(0, '1m'), '09:00');
  eq('fmtTime: tick 390 → 15:30（1m）', C.fmtTime(390, '1m'), '15:30');
  eq('fmtTime: tick 60 → 10:00（1h 带日）', C.fmtTime(60, '1h'), 'D1 10:00');
  eq('fmtTime: tick 1440 → D2 09:00（1m）', C.fmtTime(1440, '1m'), '09:00');
  eq('fmtTime: tick 1440 → D2 09:00（1h）', C.fmtTime(1440, '1h'), 'D2 09:00');
  eq('fmtTime: 1D → D001', C.fmtTime(0, '1D'), 'D001');
  eq('fmtTime: 毫秒时间戳 1D → 日序号', C.fmtTime(86400000 * 18000 + 5000, '1D'), 'D18000');
  eq('fmtTime: 非数字 → 空串', C.fmtTime(NaN, '1m'), '');
  delete globalThis.MC;

  eq('fmtVol: 万/亿/整数', [C.fmtVol(999), C.fmtVol(12345), C.fmtVol(123456789), C.fmtVol(0)], ['999', '1.23万', '1.23亿', '0']);
  eq('fmtPrice: 小数位与千分位', [C.fmtPrice(1234.5, 2), C.fmtPrice(12.345, 3), C.fmtPrice(NaN, 2)], ['1,234.50', '12.345', '—']);
  eq('decimalsFor: >0<1 五位 / <10 三位 / 其他两位', [C.decimalsFor(0.02), C.decimalsFor(5), C.decimalsFor(1234)], [5, 3, 2]);
  ok('amtOf: 优先 amt 字段，缺省 v*c 估算',
    C.amtOf({ amt: 777, v: 10, c: 100 }) === 777 && C.amtOf({ amt: 0, v: 10, c: 100 }) === 1000);
})();

/* ── 9. 240 bar 纯函数性能（非 DOM；不设硬门槛，仅记录）────────────────── */
(function () {
  var bars = mkBars(240);
  var t0 = Date.now();
  var r;
  for (var k = 0; k < 200; k++) {
    r = C.computeScale(bars, {});
    C.calcMA(bars, 5);
    C.calcMA(bars, 10);
    C.calcMA(bars, 20);
  }
  var ms = (Date.now() - t0) / 200;
  ok('纯计算 240 bar（scale + MA5/10/20）单次 < 2ms', ms < 2 && r.ticks.length >= 5, ms.toFixed(3) + 'ms');
  lines.push('INFO  pure-240-bar (scale+MA5/10/20): ' + ms.toFixed(3) + ' ms');
})();

/* ── 汇总输出 ──────────────────────────────────────────────────────────── */
console.log('==============================================');
console.log(' MARGIN CALL · chart-helper  (MCChart ' + MCChart.version + ')');
console.log('==============================================');
lines.forEach(function (l) { console.log(l); });
console.log('----------------------------------------------');
console.log('RESULT  PASS ' + pass + '  FAIL ' + fail + '  TOTAL ' + (pass + fail));
process.exit(fail ? 1 : 0);
