/* MARGIN CALL · TALOS — MCChart v3（v0.4.0 起：K 线渲染/交互引擎换用模板 KlineEngine，保留旧 API 与纯函数）
 * 实装：kline-engine.js（自带蜡烛/MA/量能/缩放平移/十字线）+ 本文件适配层（TALOS token/模拟时间/markers/auto|wide fit）
 * 纯 canvas 2D：自适应 y 轴 K 线（OHLC 蜡烛 + 影线）+ 平滑 MA5/10/20 + 成交量副图
 * + 价格/时间轴 + 最新价虚线价签 + 最高/最低标记 + 关键点 markers + 十字线/OHLC 浮层 + 动画。
 * 不依赖引擎：接受任意升序 bars（[{t,o,h,l,c,v,amt?}]）或假数据；resize 自适应重绘。
 *
 * API（向后兼容 v0.2）：
 *   MCChart.candles(canvas, {
 *     bars, tf, ma:true|[5,10,20], volume:true, info:el|selector, empty:'文案',
 *     fmtTime(t,tf), onHover({index,localIndex,bar,x,y}),
 *     // v0.3 新增（全部可选）
 *     scale:'auto'|'wide',     // auto(默认)=可见窗口自适应；wide=全部 bars 范围
 *     window:0,                // >0 时只显示最后 window 根（可见窗口）；0/缺省=全部 bars
 *     markers:[{t,price,kind:'open'|'close'|'high'|'low',side?,label?}],
 *     legend:true,             // false 时不画画布内 MA 图例（DOM info 图例仍更新）
 *     amount:false,            // true 时图例/浮层追加成交额（amt 缺省按 v*c 估算）
 *     animate:true,            // false 时不做 180ms 淡入 + 从左到右出现
 *     colorUp, colorDown, colorWick, colorGrid   // 旧 opts.colorUp/Down 兼容（显式覆盖 token）
 *   }) → { destroy(), update(opts), redraw(), pulse(), getBars(), getHover(),
 *          getScale(), getLayout(), getMarkers(), getState() }
 *   MCChart.tickCross(canvas, handler) → { destroy() }   // 注册十字线回调；无数据/离开时 null
 *   MCChart.pulse(canvas) → boolean                       // 最后一根蜡烛 120ms 高亮闪烁
 *   MCChart.bench(canvas, bars[, opts]) → ms              // 240 bar 重绘耗时（多次平均，供测试/报告）
 *   MCChart.version = 'v2'
 *
 * 配色全部取 mc-theme token（v0.3 K 线 token，缺省回退旧 up/down/signal 再回退内置色）：
 *   --mc-k-up --mc-k-down --mc-k-wick --mc-k-grid --mc-k-ma5/10/20 --mc-k-vol-up/down
 *   --mc-k-crosshair --mc-k-marker-high/low/trade
 * 涨红跌绿（TALOS 口径）。
 *
 * 性能：240 bar 重绘目标 ≤12ms（Edge headless 实测见 test/_chart_probe.js 输出 / MCChart.bench）。
 * 纯函数挂在 MCChart._（nice 刻度范围、MA、markers、空态、平滑路径）供 test/chart-helper.js 在 node 测试。
 */
(function (global) {
  'use strict';

  var VERSION = 'v3';
  var ANIM_FADE_MS = 180;      // 整体淡入 180ms
  var ANIM_STAGGER_MS = 160;   // 柱体从左到右 stagger 总时长（≤240ms）
  var ANIM_REVEAL_MS = 80;     // 每根柱体自身显现时长 → 160+80=240ms
  var ANIM_TOTAL_MS = 240;
  var PULSE_MS = 120;
  var MA_LINE_WIDTHS = [1.4, 1.2, 1];
  var FONT_MONO = '10px Consolas, "Courier New", "Microsoft YaHei", monospace';
  var FONT_MONO_BOLD = '600 10px Consolas, "Courier New", "Microsoft YaHei", monospace';
  var FONT_CJK = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  var FONT_CJK_SM = '600 10px "Segoe UI", "Microsoft YaHei", sans-serif';
  var MARKER_DEFS = {
    open: { label: '开' },
    close: { label: '平' },
    high: { label: '高' },
    low: { label: '低' }
  };

  function nowMs() {
    if (global.performance && typeof global.performance.now === 'function') return global.performance.now();
    return Date.now();
  }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function pad2(n) { n = Math.floor(Number(n) || 0); return n < 10 ? '0' + n : '' + n; }
  function pad3(n) { var s = String(Math.floor(Number(n) || 0)); while (s.length < 3) s = '0' + s; return s; }
  function numOr(v, fb) { var x = Number(v); return isFinite(x) ? x : fb; }
  function isObj(x) { return !!x && typeof x === 'object'; }

  /* ── CSS token 读取 ─────────────────────────────────────────────────── */
  function readStyle(el) {
    try { return global.getComputedStyle ? global.getComputedStyle(el) : null; } catch (e) { return null; }
  }
  function styleVar(style, name) {
    if (!style) return '';
    try {
      var v = style.getPropertyValue(name);
      return v && String(v).trim() ? String(v).trim() : '';
    } catch (e) { return ''; }
  }
  function firstVar(style, names, fallback) {
    for (var i = 0; i < names.length; i++) {
      var v = styleVar(style, names[i]);
      if (v) return v;
    }
    return fallback;
  }
  function cssVar(el, name, fallback) {
    try {
      var v = global.getComputedStyle && global.getComputedStyle(el).getPropertyValue(name);
      if (v && String(v).trim()) return String(v).trim();
    } catch (e) { /* ignore */ }
    return fallback;
  }
  function pickColor(el, names, fallback) {
    for (var i = 0; i < names.length; i++) {
      var v = cssVar(el, names[i], '');
      if (v) return v;
    }
    return fallback;
  }
  function resolveEl(x) {
    if (!x) return null;
    if (typeof x === 'string') return global.document ? global.document.querySelector(x) : null;
    return x;
  }

  /* ── 时间 / 数量 / 价格格式 ─────────────────────────────────────────── */
  /* tick（全局分钟计数）→ 墙钟；与 ui.js tickClock 同口径 */
  function tickParts(tick) {
    var t = Math.max(0, Math.floor(Number(tick) || 0));
    var C0 = (global.MC && global.MC.CONST) || {};
    var start = C0.START_HOUR == null ? 9 : Number(C0.START_HOUR);
    return {
      day: Math.floor(t / 1440) + 1,
      hour: (start + Math.floor((t % 1440) / 60)) % 24,
      minute: t % 60
    };
  }
  function fmtTime(t, tf, withDay) {
    var v = Number(t);
    if (!isFinite(v)) return '';
    if (v >= 1e11) {
      var d = new Date(v);
      if (tf === '1D') return 'D' + pad3(Math.floor(v / 86400000));
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    var p = tickParts(v);
    if (tf === '1D') return 'D' + pad3(p.day);
    if (withDay || tf === '1h') return 'D' + p.day + ' ' + pad2(p.hour) + ':' + pad2(p.minute);
    return pad2(p.hour) + ':' + pad2(p.minute);
  }
  function fmtVol(v) {
    var x = Number(v) || 0;
    var a = Math.abs(x);
    if (a >= 1e8) return (x / 1e8).toFixed(2) + '亿';
    if (a >= 1e4) return (x / 1e4).toFixed(2) + '万';
    return String(Math.round(x));
  }
  function fmtPrice(v, dp) {
    var x = Number(v);
    if (!isFinite(x)) return '—';
    var d = dp == null ? decimalsFor(x) : Math.max(0, Math.min(8, Math.floor(Number(dp))));
    if (!isFinite(d)) d = 2;
    try {
      return x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    } catch (e) {
      return x.toFixed(d);
    }
  }
  function decimalsFor(max) {
    var a = Math.abs(Number(max) || 0);
    if (a > 0 && a < 1) return 5;
    if (a < 10) return 3;
    return 2;
  }
  function amtOf(bar) {
    if (!bar) return 0;
    var a = Number(bar.amt);
    if (isFinite(a) && a > 0) return a;
    var v = Number(bar.v) || 0;
    var c = Number(bar.c) || 0;
    return v > 0 && c > 0 ? v * c : 0;
  }

  /* ── bars / ma 规范化 ───────────────────────────────────────────────── */
  function normBars(bars) {
    var out = [];
    if (!bars || !bars.length) return out;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      if (!isObj(b)) continue;
      var o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c);
      if (!isFinite(o) || !isFinite(h) || !isFinite(l) || !isFinite(c)) continue;
      if (h < l) { var tmp = h; h = l; l = tmp; }
      if (o > h) h = o;
      if (o < l) l = o;
      if (c > h) h = c;
      if (c < l) l = c;
      var v = Number(b.v);
      if (!isFinite(v) || v < 0) v = 0;
      var amt = Number(b.amt);
      if (!isFinite(amt) || amt < 0) amt = 0;
      var t = Number(b.t);
      if (!isFinite(t)) t = out.length;
      out.push({ t: t, o: o, h: h, l: l, c: c, v: v, amt: amt });
    }
    return out;
  }
  function normMa(ma) {
    if (ma === false || ma === null) return [];
    if (ma === true || ma === undefined) return [5, 10, 20];
    if (typeof ma === 'number') return ma >= 1 ? [Math.floor(ma)] : [];
    if (ma && ma.length) {
      var out = [];
      for (var i = 0; i < ma.length; i++) {
        var p = Math.floor(Number(ma[i]));
        if (p >= 1 && out.indexOf(p) < 0) out.push(p);
      }
      return out;
    }
    return [];
  }
  function normalizeWindow(w) {
    var n = Math.floor(Number(w));
    return n > 0 ? n : 0;
  }

  /* ── 好看刻度（1 / 2 / 2.5 / 5 × 10^n）与自适应 y 轴范围 ────────────── */
  function niceStepInfo(raw) {
    var r = Math.abs(Number(raw));
    if (!(r > 0) || !isFinite(r)) return { step: 1, nf: 1, exp: 0 };
    var exp = Math.floor(Math.log10(r) + 1e-9);
    var pow = Math.pow(10, exp);
    var f = r / pow;
    var nf;
    if (f <= 1 + 1e-9) nf = 1;
    else if (f <= 2 + 1e-9) nf = 2;
    else if (f <= 2.5 + 1e-9) nf = 2.5;
    else if (f <= 5 + 1e-9) nf = 5;
    else { nf = 1; exp += 1; pow = Math.pow(10, exp); }
    var step = Number((nf * pow).toPrecision(12));
    return { step: step, nf: nf, exp: exp };
  }
  function niceStep(raw) { return niceStepInfo(raw).step; }
  function decimalsForStep(step) {
    var s = Math.abs(Number(step));
    if (!(s > 0) || !isFinite(s)) return 2;
    var exp = Math.floor(Math.log10(s) + 1e-9);
    var f = s / Math.pow(10, exp);
    var dec = Math.max(0, -exp);
    if (Math.abs(f - 2.5) < 1e-6) dec = Math.max(dec, 1 - exp);
    return Math.min(10, dec);
  }
  function roundTo(v, dec) {
    if (!isFinite(v)) return v;
    var d = Math.max(0, Math.min(10, Math.floor(Number(dec) || 0)));
    try { return Number(v.toFixed(d)); } catch (e) { return Math.round(v * Math.pow(10, d)) / Math.pow(10, d); }
  }
  function candidateSteps(rawStep) {
    var e = Math.floor(Math.log10(rawStep) + 1e-9);
    var nfs = [1, 2, 2.5, 5];
    var list = [];
    for (var k = e - 1; k <= e + 2; k++) {
      var p = Math.pow(10, k);
      for (var j = 0; j < nfs.length; j++) {
        var v = Number((nfs[j] * p).toPrecision(12));
        if (v > 0 && isFinite(v)) list.push({ step: v, nf: nfs[j], exp: k });
      }
    }
    list.sort(function (a, b) { return a.step - b.step; });
    return list;
  }
  function accumulateRange(bars, acc) {
    if (!bars || !bars.length) return acc;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      if (!b) continue;
      var l = Number(b.l), h = Number(b.h);
      if (!isFinite(l) || !isFinite(h)) {
        var o = Number(b.o), c = Number(b.c);
        if (isFinite(o) && isFinite(c)) {
          l = Math.min(o, c);
          h = Math.max(o, c);
        } else continue;
      }
      if (l > h) { var tmp = l; l = h; h = tmp; }
      if (l < acc.min) acc.min = l;
      if (h > acc.max) acc.max = h;
    }
    return acc;
  }

  /* 自适应 y 轴：
   *   1) 可见窗口 min(low)/max(high)（scale='wide' 时用 opts.allBars 全部范围）
   *   2) 振幅 < 价格 0.6% → 以中点扩到 ±0.3%
   *   3) 上下各加 6% 留白
   *   4) 取 1/2/2.5/5×10^n 刻度并吸附到 5–7 条网格线（5–7 个 tick，含上下沿） */
  function computeScale(bars, opts) {
    opts = opts || {};
    if (!bars || !bars.length) return null;
    var wantWide = opts.scale === 'wide';
    var useWide = wantWide && opts.allBars && opts.allBars.length > 0;
    var src = useWide ? opts.allBars : bars;
    var acc = accumulateRange(src, { min: Infinity, max: -Infinity });
    if (!isFinite(acc.min) || !isFinite(acc.max)) return null;
    var rawMin = acc.min, rawMax = acc.max;
    var lastBar = bars[bars.length - 1];
    var lastClose = lastBar ? Number(lastBar.c) : NaN;
    var mid = (rawMin + rawMax) / 2;
    var refPrice = (isFinite(lastClose) && Math.abs(lastClose) > 0 && lastClose >= rawMin - 1e-9 && lastClose <= rawMax + 1e-9)
      ? Math.abs(lastClose) : Math.abs(mid);
    if (!(refPrice > 0) || !isFinite(refPrice)) refPrice = Math.max(Math.abs(rawMin), Math.abs(rawMax), 1e-6);
    var amplitude = rawMax - rawMin;
    var expanded = false;
    var lo = rawMin, hi = rawMax;
    if (amplitude < refPrice * 0.006) {
      var half = refPrice * 0.003;
      lo = mid - half;
      hi = mid + half;
      expanded = true;
    }
    var pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
    if (!(hi > lo) || !isFinite(hi) || !isFinite(lo)) {
      var guard = Math.max(Math.abs(refPrice) * 0.01, 0.01);
      lo = mid - guard;
      hi = mid + guard;
    }
    var rawStep = (hi - lo) / 5; // 目标 6 条线（5 个间隔）
    var cands = candidateSteps(rawStep);
    var best = null;
    for (var ci = 0; ci < cands.length; ci++) {
      var cand = cands[ci];
      var dec = decimalsForStep(cand.step);
      var axisMin = roundTo(Math.floor(lo / cand.step + 1e-7) * cand.step, dec);
      var axisMax = roundTo(Math.ceil(hi / cand.step - 1e-7) * cand.step, dec);
      var intervals = Math.round((axisMax - axisMin) / cand.step);
      if (intervals < 4 || intervals > 6) continue; // 5–7 条线
      var count = intervals + 1;
      var expansion = (axisMax - axisMin) / Math.max(1e-12, hi - lo);
      var score = expansion + Math.abs(count - 6) * 0.2;
      if (!best || score < best.score) {
        best = {
          step: cand.step, decimals: dec, min: axisMin, max: axisMax,
          intervals: intervals, count: count, score: score, expansion: expansion
        };
      }
    }
    var ticks = [];
    if (best) {
      for (var ti = 0; ti <= best.intervals; ti++) {
        ticks.push(roundTo(best.min + ti * best.step, best.decimals));
      }
    } else {
      /* 兜底：任何范围都保证 6 条线（非 nice 刻度，但不会越界/崩） */
      var fstep = rawStep > 0 ? rawStep : 1;
      var fdec = decimalsForStep(fstep);
      var fm = roundTo(lo, fdec), fx = roundTo(hi, fdec);
      if (!(fx > fm)) { fm = lo; fx = hi; }
      for (var fi = 0; fi <= 5; fi++) ticks.push(fm + (fx - fm) * fi / 5);
      best = {
        step: fstep, decimals: fdec, min: fm, max: fx,
        intervals: 5, count: 6, score: 99, expansion: 1
      };
    }
    return {
      min: best.min, max: best.max, span: best.max - best.min, step: best.step,
      decimals: best.decimals, ticks: ticks, count: ticks.length,
      rawMin: rawMin, rawMax: rawMax, amplitude: amplitude,
      amplitudePct: refPrice > 0 ? (amplitude / refPrice) * 100 : 0,
      refPrice: refPrice, expanded: expanded,
      padLo: lo, padHi: hi,
      source: useWide ? 'wide' : 'auto', scale: wantWide ? 'wide' : 'auto'
    };
  }

  /* ── MA / 平滑曲线 / markers ────────────────────────────────────────── */
  /* 滚动窗口移动平均：i >= period-1 起有值，否则 NaN（不足周期从第 n 根开始画） */
  function calcMA(bars, period) {
    var p = Math.floor(Number(period));
    var n = bars && bars.length ? bars.length : 0;
    var out = new Array(n);
    if (!(p >= 1)) {
      for (var z = 0; z < n; z++) out[z] = NaN;
      return out;
    }
    var sum = 0;
    for (var i = 0; i < n; i++) {
      var c = Number(bars[i] && bars[i].c);
      if (!isFinite(c)) c = 0;
      sum += c;
      if (i >= p) {
        var old = Number(bars[i - p] && bars[i - p].c);
        if (!isFinite(old)) old = 0;
        sum -= old;
      }
      out[i] = i >= p - 1 ? sum / p : NaN;
    }
    return out;
  }
  /* Catmull-Rom → 三次贝塞尔路径（tension=1/6，标准均匀 Catmull-Rom）
   * 返回 [{type:'M',x,y}, {type:'C',c1x,c1y,c2x,c2y,x,y} | {type:'L',x,y}]，空/无效返回 null */
  function smoothPath(points) {
    if (!points || !points.length) return null;
    var pts = [];
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      pts.push({ x: p.x, y: p.y });
    }
    if (!pts.length) return null;
    var segs = [{ type: 'M', x: pts[0].x, y: pts[0].y }];
    if (pts.length === 1) return segs;
    var tension = 1 / 6;
    for (var k = 0; k < pts.length - 1; k++) {
      var p0 = pts[k - 1] || pts[k];
      var p1 = pts[k];
      var p2 = pts[k + 1];
      var p3 = pts[k + 2] || pts[k + 1];
      if (pts.length === 2) {
        segs.push({ type: 'L', x: p2.x, y: p2.y });
      } else {
        segs.push({
          type: 'C',
          c1x: p1.x + (p2.x - p0.x) * tension,
          c1y: p1.y + (p2.y - p0.y) * tension,
          c2x: p2.x - (p3.x - p1.x) * tension,
          c2y: p2.y - (p3.y - p1.y) * tension,
          x: p2.x, y: p2.y
        });
      }
    }
    return segs;
  }
  /* marker 按 bar 时间对齐：最近 bar；时间超出 bars 范围 → -1（过滤陈旧标记） */
  function nearestBarIndex(bars, t) {
    if (!bars || !bars.length) return -1;
    var tt = Number(t);
    if (!isFinite(tt)) return -1;
    var minT = Infinity, maxT = -Infinity;
    for (var i = 0; i < bars.length; i++) {
      var bt = Number(bars[i] && bars[i].t);
      if (!isFinite(bt)) continue;
      if (bt < minT) minT = bt;
      if (bt > maxT) maxT = bt;
    }
    if (!isFinite(minT) || tt < minT || tt > maxT) return -1;
    var best = -1, bestD = Infinity;
    for (var k = 0; k < bars.length; k++) {
      var btk = Number(bars[k] && bars[k].t);
      if (!isFinite(btk)) continue;
      var d = Math.abs(btk - tt);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  }
  /* markers 过滤/排序/对齐：返回 [{index,t,price,kind,side,label,raw}] 按 t 升序 */
  function prepMarkers(markers, bars) {
    var out = [];
    if (!markers || !markers.length || !bars || !bars.length) return out;
    for (var i = 0; i < markers.length; i++) {
      var m = markers[i];
      if (!isObj(m)) continue;
      var kind = String(m.kind == null ? 'open' : m.kind).toLowerCase();
      var def = MARKER_DEFS[kind];
      if (!def) continue;
      var t = Number(m.t);
      if (!isFinite(t)) continue;
      var idx = nearestBarIndex(bars, t);
      if (idx < 0) continue;
      var bar = bars[idx];
      var price = Number(m.price);
      if (!isFinite(price)) {
        price = kind === 'open' ? Number(bar.o) : kind === 'close' ? Number(bar.c) : kind === 'high' ? Number(bar.h) : Number(bar.l);
      }
      if (!isFinite(price)) continue;
      var side = m.side == null ? '' : String(m.side);
      var label = (typeof m.label === 'string' && m.label) ? m.label : def.label;
      out.push({ index: idx, t: t, price: price, kind: kind, side: side, label: label, raw: m });
    }
    out.sort(function (a, b) {
      if (a.t !== b.t) return a.t - b.t;
      if (a.index !== b.index) return a.index - b.index;
      return a.kind < b.kind ? -1 : (a.kind > b.kind ? 1 : 0);
    });
    return out;
  }
  function emptyMessage(n, base) {
    var b = base || '暂无行情 · 推进一分钟生成';
    if (!(Number(n) >= 1)) return b;
    if (Number(n) === 1) return '数据不足 · 仅 1 根 K 线';
    return '';
  }
  function isEmptyState(n) { return !(Number(n) >= 2); }

  /* ── 调色板：优先新 token → 旧 token → 内置 fallback；显式 opts 覆盖 ── */
  function resolvePalette(el, st) {
    var style = readStyle(el);
    var oc = (st && st.colors) || {};
    var up = oc.up || firstVar(style, ['--mc-k-up', '--mc-up', '--mc-red'], '#ff6b5a');
    var down = oc.down || firstVar(style, ['--mc-k-down', '--mc-down', '--mc-green', '--mc-dn'], '#57d68d');
    var wick = oc.wick || firstVar(style, ['--mc-k-wick'], '');
    var grid = oc.grid || firstVar(style, ['--mc-k-grid', '--mc-line'], '#3d434d');
    var text = firstVar(style, ['--mc-dim', '--mc-dim-2'], '#a8ab9f');
    var bone = firstVar(style, ['--mc-bone', '--mc-ink-1'], '#f3f0e6');
    var cross = firstVar(style, ['--mc-k-crosshair', '--mc-hazard', '--mc-signal'], '#FFFA00');
    var ink = firstVar(style, ['--mc-on-signal', '--mc-ink', '--mc-bg'], '#191919');
    var panel = firstVar(style, ['--mc-panel-2', '--mc-panel', '--mc-steel'], '#22262e');
    var panelBg = firstVar(style, ['--mc-panel', '--mc-steel', '--mc-bg'], '#1b1e24');
    var maPal = [
      firstVar(style, ['--mc-k-ma5', '--mc-hazard', '--mc-signal'], '#FFFA00'),
      firstVar(style, ['--mc-k-ma10', '--mc-c-data'], '#2A84B4'),
      firstVar(style, ['--mc-k-ma20', '--mc-c-special'], '#904EF0'),
      firstVar(style, ['--mc-c-notice'], '#FC6C00'),
      firstVar(style, ['--mc-c-region'], '#06A2A2')
    ];
    var volUp = firstVar(style, ['--mc-k-vol-up'], '') || up;
    var volDown = firstVar(style, ['--mc-k-vol-down'], '') || down;
    var markerHigh = firstVar(style, ['--mc-k-marker-high'], '') || up;
    var markerLow = firstVar(style, ['--mc-k-marker-low'], '') || down;
    var markerTrade = firstVar(style, ['--mc-k-marker-trade'], '') || cross;
    return {
      up: up, down: down, wick: wick, grid: grid, text: text, bone: bone, cross: cross, ink: ink,
      panel: panel, panelBg: panelBg, maPal: maPal,
      ma5: maPal[0], ma10: maPal[1], ma20: maPal[2],
      volUp: volUp, volDown: volDown,
      markerHigh: markerHigh, markerLow: markerLow, markerTrade: markerTrade
    };
  }
  function maColorFor(pal, period, idx) {
    if (period === 5) return pal.ma5;
    if (period === 10) return pal.ma10;
    if (period === 20) return pal.ma20;
    return pal.maPal[idx % pal.maPal.length];
  }

  /* ═══════════════════════════════════════════════════════════════════════
   * v0.4 · K 线 v3 适配层
   *   渲染与交互交给 KlineEngine.Chart（模板引擎：模板蜡烛/平滑均线/滚轮缩放/拖拽/键盘/DPR）
   *   对外保留 MCChart 公共 API 与纯函数 `_`（chart-helper 断言用），新增 v3 行为：
   *   - auto：最近 window 根 fit 宽度；wide：全部 bars fit 宽度（自适应）
   *   - 用户滚轮/拖拽/键盘/双击后的视图保持；双击/「0」/End 复位 fit
   *   - TALOS token（--mc-k-* 明暗自动）、模拟分钟时间、markers、pulse、空态
   * ═══════════════════════════════════════════════════════════════════════ */
  var TF_MS = { '1m': 60000, '5m': 300000, '15m': 900000, '1h': 3600000, '1D': 86400000 };
  var KLE = global.KlineEngine || (function () {
    if (typeof require !== 'function') return null;
    try { return require('./kline-engine.js'); } catch (e) { return null; }
  })();
  function tfMsOf(tf) { return TF_MS[tf] || 60000; }
  function reducedMotion() {
    try { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function numClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function makeNoop() {
    var dead = false;
    var inst = {
      destroy: function () { dead = true; },
      update: function () { return inst; },
      redraw: function () { },
      pulse: function () { return false; },
      getBars: function () { return []; },
      getHover: function () { return null; },
      getScale: function () { return { source: 'auto' }; },
      getLayout: function () { return { price: { x: 0, y: 0, w: 0, h: 0 }, vol: { x: 0, y: 0, w: 0, h: 0 }, plotW: 0, slotW: 0, n: 0 }; },
      getMarkers: function () { return []; },
      getState: function () { return { tf: '1m', bars: 0, scaleMode: 'auto', window: 0, hover: -1, pulsing: false, destroyed: dead, disabled: true }; }
    };
    return inst;
  }

  function createCandles(cv, opts) {
    opts = opts || {};
    if (!cv || !cv.getContext) return makeNoop();
    try { if (cv.__mcChart && cv.__mcChart.destroy) cv.__mcChart.destroy(); } catch (e) { }
    if (!KLE || typeof KLE.Chart !== 'function') {
      var nb = makeNoop();
      cv.__mcChart = nb;
      return nb;
    }

    var st = {
      cv: cv,
      tf: opts.tf || '1m',
      bars: normBars(opts.bars),
      ma: normMa(opts.ma),
      amount: !!opts.amount,
      emptyText: opts.empty || '暂无行情 · 推进一分钟生成',
      scale: opts.scale === 'wide' ? 'wide' : 'auto',
      window: normalizeWindow(opts.window),
      info: resolveEl(opts.info),
      markersRaw: opts.markers || [],
      markers: [],
      hover: null,
      pulsingUntil: 0,
      userAdjusted: false,
      destroyed: false,
      onHover: typeof opts.onHover === 'function' ? opts.onHover : null,
      showVol: opts.volume !== false,
      listeners: null,
      themeObs: null,
      resizeObs: null
    };

    var chart = new KLE.Chart(cv, {
      capacity: Math.max(256, st.bars.length * 2 + 64),
      ma: st.ma.slice(),
      ema: [],
      showMA: st.ma.length > 0,
      showEMA: false,
      showVol: st.showVol,
      intervalMs: tfMsOf(st.tf),
      barSpacing: KLE.DEFAULT_SPACING,
      emptyText: st.emptyText
    });
    chart.fmtTime = function (ts) { return fmtTime(ts, st.tf); };

    function applyMarkers() {
      st.markers = prepMarkers(st.markersRaw, st.bars);
      if (chart.setMarkers) chart.setMarkers(st.markers);
    }

    function fitView() {
      var n = chart.series.length;
      var W = (chart.layout && chart.layout.price && chart.layout.price.w) || 0;
      if (!(W > 0)) W = cv.clientWidth || 600;
      var count = st.scale === 'wide' ? n : Math.min(n, st.window > 0 ? st.window : 60);
      if (!(count >= 1)) count = 1;
      var spacing = numClamp(W / (count + 0.6), KLE.MIN_SPACING, KLE.MAX_SPACING);
      chart.state.barSpacing = spacing;
      chart.state.offset = 0;
      chart.state.follow = true;
      chart.invalidate();
    }

    function refill(resetView) {
      var keep = (!resetView && st.userAdjusted) ? {
        bs: chart.state.barSpacing, off: chart.state.offset, fol: chart.state.follow
      } : null;
      chart.setBars(st.bars);
      if (keep) {
        chart.state.barSpacing = numClamp(keep.bs, KLE.MIN_SPACING, KLE.MAX_SPACING);
        chart.state.follow = keep.fol;
        chart.state.offset = numClamp(keep.off, 0, Math.max(0, chart.series.length - 1));
      } else {
        chart.state.offset = 0;
        chart.state.follow = true;
        fitView();
      }
      applyMarkers();
      chart.invalidate();
    }

    function getHover() {
      var h = chart.state;
      if (!h || !h.hovering || !(h.hoverIndex >= 0) || h.hoverIndex >= st.bars.length) return null;
      var b = st.bars[h.hoverIndex];
      if (!b) return null;
      return { index: h.hoverIndex, localIndex: h.hoverIndex, bar: b, x: h.pointerX, y: h.pointerY };
    }

    function drawLegend() {
      var info = st.info;
      if (!info) return;
      var bars = st.bars;
      var hv = getHover();
      var idx = hv ? hv.index : bars.length - 1;
      if (idx < 0 || idx >= bars.length) { info.textContent = st.emptyText; return; }
      var b = bars[idx];
      var dp = decimalsFor(Math.max(b.h, b.o, b.l, b.c));
      var txt = 'O ' + fmtPrice(b.o, dp) + '  H ' + fmtPrice(b.h, dp) +
        '  L ' + fmtPrice(b.l, dp) + '  C ' + fmtPrice(b.c, dp) + '  V ' + fmtVol(b.v);
      if (st.amount) txt += '  额 ' + fmtVol(amtOf(b));
      for (var i = 0; i < st.ma.length; i++) {
        var p = st.ma[i];
        if (p >= 1 && idx >= p - 1) {
          var sum = 0;
          for (var k = idx - p + 1; k <= idx; k++) sum += bars[k].c;
          txt += '  MA' + p + ' ' + fmtPrice(sum / p, dp);
        }
      }
      info.textContent = txt;
    }

    function onMove() {
      drawLegend();
      var h = getHover();
      st.hover = h;
      if (cv.__mcCross && typeof cv.__mcCross.handler === 'function') {
        try { cv.__mcCross.handler(h); } catch (e) { }
      }
      if (st.onHover) { try { st.onHover(h); } catch (e) { } }
    }
    function onLeave() {
      st.hover = null;
      drawLegend();
      if (cv.__mcCross && typeof cv.__mcCross.handler === 'function') {
        try { cv.__mcCross.handler(null); } catch (e) { }
      }
      if (st.onHover) { try { st.onHover(null); } catch (e) { } }
    }
    /* 鼠标事件兼容（合成 MouseEvent / 老浏览器）：与模板 pointer 事件同源更新 hover 状态 */
    function mouseHover(e) {
      var r = cv.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      var n = chart.series.length;
      var idx = Math.round(chart.indexAtX(x));
      if (!(n > 0) || !isFinite(idx)) {
        chart.state.hovering = false;
        chart.state.hoverIndex = -1;
      } else {
        chart.state.hovering = true;
        chart.state.hoverIndex = Math.max(0, Math.min(n - 1, idx));
        chart.state.pointerX = x;
        chart.state.pointerY = y;
      }
      chart.invalidate();
      onMove();
    }
    function mouseLeave() {
      chart.state.hovering = false;
      chart.state.hoverIndex = -1;
      chart.invalidate();
      onLeave();
    }
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('pointercancel', onLeave);
    cv.addEventListener('mousemove', mouseHover);
    cv.addEventListener('mouseleave', mouseLeave);
    st.listeners = { move: onMove, leave: onLeave, mmove: mouseHover, mleave: mouseLeave };

    /* 用户交互 → 之后 update 保留用户视图；复位/最新 → 回到 fit */
    var origZoom = chart.zoomAt.bind(chart);
    var origPan = chart.panBy.bind(chart);
    var origReset = chart.resetView.bind(chart);
    var origLatest = chart.scrollToLatest.bind(chart);
    chart.zoomAt = function (f, x) { st.userAdjusted = true; return origZoom(f, x); };
    chart.panBy = function (n) { st.userAdjusted = true; return origPan(n); };
    chart.resetView = function () { st.userAdjusted = false; var r = origReset(); fitView(); return r; };
    chart.scrollToLatest = function () { st.userAdjusted = false; var r = origLatest(); fitView(); return r; };

    /* 主题切换（html[data-theme]）→ 重读 token 并重绘 */
    if (global.MutationObserver && global.document && global.document.documentElement) {
      try {
        st.themeObs = new global.MutationObserver(function () {
          if (st.destroyed) return;
          chart.refreshTheme();
          chart.invalidate();
        });
        st.themeObs.observe(global.document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
      } catch (e) { st.themeObs = null; }
    }
    /* 尺寸变化 → fill 宽度重算 fit（用户未手动缩放时） */
    if (global.ResizeObserver) {
      try {
        st.resizeObs = new global.ResizeObserver(function () {
          if (st.destroyed) return;
          if (!st.userAdjusted) fitView();
          chart.invalidate();
        });
        st.resizeObs.observe(cv);
      } catch (e) { st.resizeObs = null; }
    }

    var inst = {
      destroy: function () {
        if (st.destroyed) return;
        st.destroyed = true;
        try { cv.removeEventListener('pointermove', st.listeners.move); } catch (e) { }
        try { cv.removeEventListener('pointerleave', st.listeners.leave); } catch (e) { }
        try { cv.removeEventListener('pointercancel', st.listeners.leave); } catch (e) { }
        if (st.themeObs) { try { st.themeObs.disconnect(); } catch (e) { } }
        if (st.resizeObs) { try { st.resizeObs.disconnect(); } catch (e) { } }
        try { chart.destroy(); } catch (e) { }
        if (cv.__mcChart === inst) cv.__mcChart = null;
      },
      update: function (o2) {
        if (st.destroyed) return inst;
        o2 = o2 || {};
        var reset = false;
        if (o2.tf && o2.tf !== st.tf) {
          st.tf = o2.tf;
          chart.intervalMs = tfMsOf(st.tf);
          chart.fmtTime = function (ts) { return fmtTime(ts, st.tf); };
          reset = true;
        }
        if (o2.scale && o2.scale !== st.scale) {
          st.scale = o2.scale === 'wide' ? 'wide' : 'auto';
          st.userAdjusted = false;
          reset = true;
        }
        if (o2.window != null && normalizeWindow(o2.window) !== st.window) {
          st.window = normalizeWindow(o2.window);
          reset = true;
        }
        if (o2.ma !== undefined) {
          var nm = normMa(o2.ma);
          if (nm.join(',') !== st.ma.join(',')) {
            st.ma = nm;
            chart.ind = new KLE.IndicatorSet(chart.series, { ma: nm, ema: [] });
            chart.state.showMA = nm.length > 0;
            reset = true;
          }
        }
        if (o2.volume !== undefined) {
          st.showVol = o2.volume !== false;
          chart.state.showVol = st.showVol;
        }
        if (o2.bars) st.bars = normBars(o2.bars);
        if (o2.markers) st.markersRaw = o2.markers;
        if (o2.empty) st.emptyText = o2.empty;
        if (o2.amount !== undefined) st.amount = !!o2.amount;
        if (o2.info) st.info = resolveEl(o2.info);
        if (o2.onHover !== undefined) st.onHover = typeof o2.onHover === 'function' ? o2.onHover : null;
        chart.emptyText = st.emptyText;
        refill(reset);
        drawLegend();
        return inst;
      },
      redraw: function () { chart.invalidate(); drawLegend(); return inst; },
      pulse: function () {
        if (st.destroyed || !st.bars.length) return false;
        st.pulsingUntil = Date.now() + 120;
        chart._lastPricePulse = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
        chart.invalidate();
        return true;
      },
      getBars: function () { return st.bars.slice(); },
      getHover: getHover,
      getScale: function () {
        var n = st.bars.length;
        var count = st.scale === 'wide' ? n : Math.min(n, st.window > 0 ? st.window : 60);
        return { source: st.scale, mode: st.scale, count: count, bars: n, barSpacing: chart.state.barSpacing };
      },
      getLayout: function () {
        var L = chart.layout || {};
        var vr = chart._visibleRange ? chart._visibleRange() : { from: 0, to: 0 };
        return {
          price: L.price || { x: 0, y: 0, w: 0, h: 0 },
          vol: L.vol || { x: 0, y: 0, w: 0, h: 0 },
          plotW: (L.price && L.price.w) || 0,
          slotW: chart.state.barSpacing,
          n: chart.series.length,
          start: vr.from,
          end: vr.to
        };
      },
      getMarkers: function () { return st.markers.slice(); },
      getState: function () {
        return {
          tf: st.tf,
          bars: st.bars.length,
          scaleMode: st.scale,
          window: st.window,
          hover: chart.state ? chart.state.hoverIndex : -1,
          pulsing: Date.now() < st.pulsingUntil,
          destroyed: st.destroyed,
          barSpacing: chart.state ? chart.state.barSpacing : 0,
          offset: chart.state ? chart.state.offset : 0,
          follow: chart.state ? !!chart.state.follow : true,
          showMA: chart.state ? !!chart.state.showMA : false,
          showEMA: chart.state ? !!chart.state.showEMA : false,
          showVol: chart.state ? !!chart.state.showVol : false,
          userAdjusted: st.userAdjusted,
          hoverIndex: chart.state ? chart.state.hoverIndex : -1
        };
      }
    };

    if (typeof chart.resize === 'function') { try { chart.resize(); } catch (e) { } }
    refill(true);
    drawLegend();
    cv.__mcChart = inst;
    return inst;
  }

  /* ── tickCross：十字线回调（无数据/离开 → null） ───────────────────────── */
  function tickCross(canvas, handler) {
    var cv = resolveEl(canvas);
    if (!cv) return { destroy: function () { } };
    var prev = cv.__mcCross || null;
    var token = {};
    cv.__mcCross = { handler: typeof handler === 'function' ? handler : null, token: token };
    return {
      destroy: function () {
        if (cv.__mcCross && cv.__mcCross.token === token) cv.__mcCross = prev;
      }
    };
  }

  /* ── pulse(canvas|selector) ─────────────────────────────────────────── */
  function pulse(canvas) {
    var cv = resolveEl(canvas);
    if (!cv || !cv.__mcChart || typeof cv.__mcChart.pulse !== 'function') return false;
    try { return !!cv.__mcChart.pulse(); } catch (e) { return false; }
  }

  /* ── bench：240 bar 引擎重绘耗时（ms，多次平均） ─────────────────────── */
  var lastBench = 0;
  function benchNow() {
    return (global.performance && typeof global.performance.now === 'function') ? global.performance.now() : Date.now();
  }
  function bench(canvas, bars, opts) {
    lastBench = 0;
    if (!KLE || typeof KLE.Chart !== 'function') return 0;
    var doc = global.document;
    if (!doc || !doc.createElement) return 0;
    var cv;
    try { cv = doc.createElement('canvas'); } catch (e) { return 0; }
    cv.width = 720;
    cv.height = 320;
    try {
      var c = new KLE.Chart(cv, {
        capacity: 512,
        ma: [5, 10, 20],
        ema: [],
        showMA: true,
        showEMA: false,
        showVol: true,
        intervalMs: tfMsOf((opts && opts.tf) || '1m')
      });
      c.setBars(normBars(bars || []));
      c.state.barSpacing = 9;
      c.state.offset = 0;
      c.state.follow = true;
      if (typeof c.resize === 'function') c.resize();
      c._render(benchNow());
      var t0 = benchNow(), N = 20, ts = t0;
      for (var i = 0; i < N; i++) { ts += 1; c._render(ts); }
      lastBench = (benchNow() - t0) / N;
      api.lastBench = lastBench;
      c.destroy();
    } catch (e) {
      lastBench = 0;
    }
    return lastBench;
  }

  var api = {
    version: VERSION,
    candles: createCandles,
    tickCross: tickCross,
    pulse: pulse,
    bench: bench,
    lastBench: 0,
    /* 便于测试/调试的内部纯函数（保持 v0.2 旧键名） */
    _fmtTime: fmtTime,
    _fmtVol: fmtVol,
    _fmtPrice: fmtPrice,
    _normBars: normBars,
    _normMa: normMa,
    _calcMA: calcMA,
    _niceStep: niceStep,
    _computeScale: computeScale,
    _prepMarkers: prepMarkers,
    _nearestBarIndex: nearestBarIndex,
    _smoothPath: smoothPath,
    _emptyMessage: emptyMessage,
    _: {
      VERSION: VERSION,
      niceStep: niceStep,
      niceStepInfo: niceStepInfo,
      decimalsForStep: decimalsForStep,
      computeScale: computeScale,
      calcMA: calcMA,
      prepMarkers: prepMarkers,
      nearestBarIndex: nearestBarIndex,
      smoothPath: smoothPath,
      normBars: normBars,
      normMa: normMa,
      normalizeWindow: normalizeWindow,
      emptyMessage: emptyMessage,
      isEmptyState: isEmptyState,
      fmtTime: fmtTime,
      fmtVol: fmtVol,
      fmtPrice: fmtPrice,
      decimalsFor: decimalsFor,
      amtOf: amtOf,
      MARKER_DEFS: MARKER_DEFS,
      ANIM: {
        fade: ANIM_FADE_MS, stagger: ANIM_STAGGER_MS, reveal: ANIM_REVEAL_MS,
        total: ANIM_TOTAL_MS, pulse: PULSE_MS
      }
    }
  };
  global.MCChart = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
