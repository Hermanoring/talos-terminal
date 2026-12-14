/* MARGIN CALL · TALOS — MCChart (v0.3.0 · K 线视效 v2 / MCChart.version = 'v2')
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

  var VERSION = 'v2';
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

  /* ── canvas 小工具 ──────────────────────────────────────────────────── */
  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
  function revealFactor(anim, i, count) {
    if (!anim) return 1;
    var t0 = count > 1 ? (i / (count - 1)) * anim.stagger : 0;
    var r = clamp01((anim.elapsed - t0) / anim.reveal);
    return r * r * (3 - 2 * r);
  }
  /* 窗口内最高/最低小三角 + 价格标签 */
  function drawExtremeMarker(ctx, x, y, price, dp, pal, isHigh, top, bottom, padL, plotW, alpha) {
    var label = fmtPrice(price, dp);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = FONT_MONO_BOLD;
    var tw = ctx.measureText(label).width + 8;
    var lx = Math.max(padL + 2, Math.min(padL + plotW - tw - 2, x - tw / 2));
    var triW = 4, triH = 6;
    var color = isHigh ? pal.markerHigh : pal.markerLow;
    var baseY, tipY, above;
    if (isHigh) {
      baseY = y - triH - 2;
      tipY = y - 1;
      above = true;
      if (baseY - 15 < top) { baseY = y + triH + 2; tipY = y + 1; above = false; }
    } else {
      baseY = y + triH + 2;
      tipY = y + 1;
      above = false;
      if (baseY + 15 > bottom) { baseY = y - triH - 2; tipY = y - 1; above = true; }
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, tipY);
    ctx.lineTo(x - triW, baseY);
    ctx.lineTo(x + triW, baseY);
    ctx.closePath();
    ctx.fill();
    var ly = above ? Math.max(top + 1, baseY - 14) : Math.min(bottom - 13, baseY + 3);
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = pal.panel;
    roundRectPath(ctx, lx, ly, tw, 12, 2);
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(label, lx + 4, ly + 2);
    ctx.restore();
  }
  /* 关键点 markers：三角/圆点 + 短标签（开/平/高/低） */
  function drawUserMarker(ctx, m, x, y, pal, top, bottom, padL, plotW, alpha) {
    var color = m.kind === 'high' ? pal.markerHigh : m.kind === 'low' ? pal.markerLow : pal.markerTrade;
    var isDot = (m.kind === 'high' || m.kind === 'low');
    var side = m.side || '';
    var below;
    if (side === 'below' || side === 'sell' || side === 'short') below = true;
    else if (side === 'above' || side === 'buy' || side === 'long') below = false;
    else below = (m.kind === 'close' || m.kind === 'low');
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    var label = m.label || (MARKER_DEFS[m.kind] && MARKER_DEFS[m.kind].label) || '';
    var pillY;
    if (isDot) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.panel;
      ctx.lineWidth = 1;
      ctx.stroke();
      pillY = below ? y + 8 : y - 22;
    } else {
      var triTip = below ? y + 2 : y - 2;
      var triBase = below ? y + 9 : y - 9;
      ctx.beginPath();
      ctx.moveTo(x, triTip);
      ctx.lineTo(x - 4, triBase);
      ctx.lineTo(x + 4, triBase);
      ctx.closePath();
      ctx.fill();
      pillY = below ? y + 13 : y - 27;
    }
    ctx.font = FONT_CJK_SM;
    var tw = ctx.measureText(label).width + 8;
    var px = Math.max(padL + 2, Math.min(padL + plotW - tw - 2, x - tw / 2));
    pillY = Math.max(top + 1, Math.min(bottom - 15, pillY));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRectPath(ctx, px, pillY, tw, 14, 2);
    ctx.fill();
    ctx.fillStyle = pal.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + tw / 2, pillY + 7.5);
    ctx.restore();
  }

  /* ── 状态 ───────────────────────────────────────────────────────────── */
  function makeState(cv, opts) {
    opts = opts || {};
    var st = {
      canvas: cv,
      bars: normBars(opts.bars),
      tf: opts.tf || '1m',
      ma: normMa(opts.ma),
      volume: opts.volume !== false,
      amount: opts.amount === true || opts.amount === 'true' || opts.showAmount === true,
      legend: opts.legend !== false,
      scaleMode: opts.scale === 'wide' ? 'wide' : 'auto',
      window: normalizeWindow(opts.window),
      emptyText: opts.empty || '暂无行情 · 推进一分钟生成',
      fmtTime: typeof opts.fmtTime === 'function' ? opts.fmtTime : null,
      onHover: typeof opts.onHover === 'function' ? opts.onHover : null,
      info: resolveEl(opts.info),
      markers: Array.isArray(opts.markers) ? opts.markers.slice() : [],
      colors: {
        up: opts.colorUp || null,
        down: opts.colorDown || null,
        wick: opts.colorWick || null,
        grid: opts.colorGrid || null
      },
      animate: opts.animate !== false,
      hover: null,
      layout: null,
      scaleInfo: null,
      anim: null,
      pulse: null,
      raf: 0,
      destroyed: false,
      lastDrawMs: 0,
      lastPaintAt: 0
    };
    if (opts.colors && typeof opts.colors === 'object') {
      if (opts.colors.up) st.colors.up = opts.colors.up;
      if (opts.colors.down) st.colors.down = opts.colors.down;
      if (opts.colors.wick) st.colors.wick = opts.colors.wick;
      if (opts.colors.grid) st.colors.grid = opts.colors.grid;
    }
    return st;
  }
  function prefersReduced() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }
  function startAnim(st) {
    if (!st.animate || prefersReduced() || !st.bars.length) { st.anim = null; return; }
    var n = st.window > 0 ? Math.min(st.window, st.bars.length) : st.bars.length;
    st.anim = {
      start: nowMs(), fade: ANIM_FADE_MS, stagger: ANIM_STAGGER_MS,
      reveal: ANIM_REVEAL_MS, total: n <= 1 ? ANIM_FADE_MS : ANIM_TOTAL_MS
    };
  }
  function triggerPulse(st) {
    if (st.destroyed || !st.bars.length) return false;
    st.pulse = { start: nowMs(), dur: PULSE_MS };
    return true;
  }

  /* ── DOM 图例（info 元素，保持 v0.2 格式：O/H/L/C/V 必含）────────────── */
  function drawLegend(st, idx) {
    if (!st.info) return;
    var bars = st.bars;
    if (idx == null || idx < 0 || idx >= bars.length) idx = bars.length ? bars.length - 1 : -1;
    if (idx < 0) { st.info.textContent = st.emptyText; return; }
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
    st.info.textContent = txt;
  }

  /* ── 核心渲染（不碰 DOM；bench / 动画都走这里）───────────────────────── */
  function renderChart(ctx, W, H, st, pal, now) {
    ctx.clearRect(0, 0, W, H);
    var bars = st.bars;
    var totalN = bars.length;

    /* 动画进度 */
    var fadeA = 1, anim = null;
    if (st.anim) {
      var el = now - st.anim.start;
      if (el >= st.anim.total) {
        st.anim = null;
      } else {
        el = Math.max(0, el);
        fadeA = clamp01(el / st.anim.fade);
        fadeA = 1 - Math.pow(1 - fadeA, 2);
        anim = { elapsed: el, fade: st.anim.fade, stagger: st.anim.stagger, reveal: st.anim.reveal };
      }
    }
    /* pulse 进度 */
    var pulseK = 0;
    if (st.pulse) {
      var pe = now - st.pulse.start;
      if (pe >= st.pulse.dur) st.pulse = null;
      else pulseK = 1 - Math.max(0, pe) / st.pulse.dur;
    }

    var win = st.window > 0 ? Math.min(st.window, totalN) : totalN;
    var start = totalN - win;
    var vis = start > 0 ? bars.slice(start) : bars;
    var n = vis.length;
    /* hover 按全局 bar 索引重算窗口内 local 下标（窗口/周期/条数变化后仍对齐） */
    var hoverLocal = -1;
    if (st.hover && st.hover.index >= start && st.hover.index < start + n) hoverLocal = st.hover.index - start;

    /* 布局 */
    var axisW = W < 340 ? 50 : 62;
    var axisH = 18;
    var padT = 8, padL = 6, padB = axisH;
    var plotW = Math.max(10, W - padL - axisW);
    var plotH = Math.max(10, H - padT - padB);
    var hasVol = st.volume && n >= 1;
    var volH = 0, gap = 0;
    if (hasVol) {
      volH = Math.max(20, Math.round(plotH * 0.2));
      gap = 6;
      if (volH + gap > plotH - 24) {
        volH = Math.max(0, plotH - 40);
        gap = volH > 0 ? 4 : 0;
        if (volH < 12) { volH = 0; gap = 0; }
      }
      if (volH <= 0) { hasVol = false; volH = 0; gap = 0; }
    }
    var priceH = Math.max(10, plotH - volH - gap);
    var priceTop = padT;
    var volTop = padT + priceH + gap;
    var timeY = padT + plotH + 2;

    /* 空数据：只显示空态文案，不画任何错位线/压底红线 */
    if (!n) {
      st.layout = null;
      st.scaleInfo = null;
      ctx.save();
      ctx.font = FONT_CJK;
      ctx.fillStyle = pal.bone;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = 0.88;
      ctx.fillText(st.emptyText, padL + plotW / 2, padT + plotH / 2);
      ctx.restore();
      return;
    }

    var scale = computeScale(vis, { scale: st.scaleMode, allBars: bars });
    if (!scale) {
      st.layout = null;
      st.scaleInfo = null;
      ctx.save();
      ctx.font = FONT_CJK;
      ctx.fillStyle = pal.bone;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.emptyText, padL + plotW / 2, padT + plotH / 2);
      ctx.restore();
      return;
    }
    var dp = Math.max(decimalsFor(scale.max), scale.decimals);
    if (dp > 8) dp = 8;
    var slotW = plotW / n;
    var barW = Math.max(2, Math.min(14, Math.floor(slotW * 0.66)));
    if (barW > slotW - 1 && slotW > 3) barW = Math.max(2, Math.floor(slotW - 1));
    if (barW > 14) barW = 14;
    function yOf(p) { return priceTop + ((scale.max - p) / (scale.max - scale.min)) * priceH; }

    st.layout = {
      W: W, H: H, padL: padL, priceTop: priceTop, priceH: priceH, volTop: volTop, volH: volH,
      axisW: axisW, axisH: axisH, plotW: plotW, slotW: slotW, n: n, total: totalN, start: start,
      min: scale.min, max: scale.max, span: scale.max - scale.min, dp: dp, barW: barW, gap: gap,
      scale: scale,
      colText: pal.text, colCross: pal.cross, colInk: pal.ink, colBone: pal.bone
    };
    st.scaleInfo = {
      min: scale.min, max: scale.max, step: scale.step, decimals: scale.decimals,
      ticks: scale.ticks.slice(), expanded: scale.expanded, amplitudePct: scale.amplitudePct,
      source: scale.source, mode: scale.scale, window: win, visible: n, total: totalN, dp: dp
    };

    /* 时间轴刻度索引 */
    var tickCount = Math.min(6, Math.max(1, Math.floor(plotW / 90)));
    if (n < tickCount) tickCount = n;
    var timeIdx = [];
    for (var t = 0; t < tickCount; t++) {
      var bi = tickCount === 1 ? 0 : Math.round((n - 1) * t / (tickCount - 1));
      if (timeIdx.indexOf(bi) < 0) timeIdx.push(bi);
    }

    /* 水平价格网格（5–7 条 nice 刻度）+ 垂直时间网格 */
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal.grid;
    ctx.globalAlpha = 0.55 + 0.25 * fadeA;
    ctx.beginPath();
    for (var ti = 0; ti < scale.ticks.length; ti++) {
      var gy = Math.round(yOf(scale.ticks[ti])) + 0.5;
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.32;
    ctx.beginPath();
    for (var tj = 0; tj < timeIdx.length; tj++) {
      var vx0 = Math.round(padL + (timeIdx[tj] + 0.5) * slotW) + 0.5;
      ctx.moveTo(vx0, priceTop);
      ctx.lineTo(vx0, padT + plotH);
    }
    ctx.stroke();
    ctx.restore();

    /* 右侧价格标签 */
    ctx.save();
    ctx.font = FONT_MONO;
    ctx.fillStyle = pal.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var ai = 0; ai < scale.ticks.length; ai++) {
      var ay = yOf(scale.ticks[ai]);
      var ly = Math.max(priceTop + 4, Math.min(priceTop + priceH - 4, ay));
      ctx.globalAlpha = 0.92 * fadeA;
      ctx.fillText(fmtPrice(scale.ticks[ai], dp), padL + plotW + 5, ly);
    }
    ctx.restore();

    /* 底部时间标签 */
    ctx.save();
    ctx.font = FONT_MONO;
    ctx.fillStyle = pal.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var tl = 0; tl < timeIdx.length; tl++) {
      var bI = timeIdx[tl];
      var lbl = st.fmtTime ? String(st.fmtTime(vis[bI].t, st.tf)) : fmtTime(vis[bI].t, st.tf);
      var tx0 = padL + (bI + 0.5) * slotW;
      tx0 = Math.max(padL + 20, Math.min(padL + plotW - 20, tx0));
      ctx.globalAlpha = 0.92 * fadeA;
      ctx.fillText(lbl, tx0, timeY);
    }
    ctx.restore();

    /* 成交量副图（按涨跌着色，最大量 bar 加亮边） */
    var volMax = 0, volMaxIdx = -1;
    if (hasVol) {
      for (var vi = 0; vi < n; vi++) {
        if (vis[vi].v > volMax) { volMax = vis[vi].v; volMaxIdx = vi; }
      }
      ctx.save();
      ctx.strokeStyle = pal.grid;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      var sepY = Math.round(volTop - Math.max(2, gap / 2)) + 0.5;
      ctx.moveTo(padL, sepY);
      ctx.lineTo(padL + plotW, sepY);
      ctx.stroke();
      ctx.restore();
      for (var vb = 0; vb < n; vb++) {
        var vbar = vis[vb];
        var upV = vbar.c >= vbar.o;
        var vx = Math.round(padL + (vb + 0.5) * slotW - barW / 2);
        var vh = volMax > 0 ? Math.max(1, Math.round((vbar.v / volMax) * (volH - 4))) : 0;
        var va = fadeA * revealFactor(anim, vb, n);
        if (vh > 0) {
          ctx.globalAlpha = va * 0.62;
          ctx.fillStyle = upV ? pal.volUp : pal.volDown;
          ctx.fillRect(vx, volTop + volH - vh, barW, vh);
        }
      }
      ctx.globalAlpha = 1;
      if (volMaxIdx >= 0 && volMax > 0 && n >= 2) {
        var mb = vis[volMaxIdx];
        var mvx = Math.round(padL + (volMaxIdx + 0.5) * slotW - barW / 2) - 1;
        var mvh = Math.max(1, Math.round((mb.v / volMax) * (volH - 4)));
        ctx.save();
        ctx.globalAlpha = fadeA * 0.9;
        ctx.strokeStyle = pal.markerTrade || pal.cross;
        ctx.lineWidth = 1;
        ctx.strokeRect(mvx + 0.5, volTop + volH - mvh - 0.5, barW + 1, mvh + 1);
        ctx.restore();
      }
      ctx.save();
      ctx.font = '9px Consolas, "Courier New", monospace';
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.globalAlpha = 0.82 * fadeA;
      ctx.fillText('VOL', padL + 2, volTop + 2);
      if (volMax > 0) {
        ctx.fillStyle = pal.bone;
        ctx.globalAlpha = 0.75 * fadeA;
        ctx.fillText(fmtVol(volMax), padL + plotW + 5, volTop + 3);
      }
      ctx.restore();
    }

    /* 主图内容（裁剪到价格区） */
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, priceTop, plotW, priceH);
    ctx.clip();

    /* 蜡烛：影线 + 实体 */
    for (var ci = 0; ci < n; ci++) {
      var cb = vis[ci];
      var upC = cb.c >= cb.o;
      var col = upC ? pal.up : pal.down;
      /* 影线：显式 colorWick 优先；旧 opts.colorUp/Down 覆盖时影线跟随涨跌色；否则用 --mc-k-wick token */
      var wcol = (st.colors.wick || st.colors.up || st.colors.down) ? col : (pal.wick || col);
      var cx = padL + (ci + 0.5) * slotW;
      var ca = fadeA * revealFactor(anim, ci, n);
      ctx.globalAlpha = ca;
      var wx = Math.round(cx) + 0.5;
      ctx.strokeStyle = wcol;
      ctx.lineWidth = slotW > 7 ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(wx, Math.round(yOf(cb.h)) + 0.5);
      ctx.lineTo(wx, Math.round(yOf(cb.l)) + 0.5);
      ctx.stroke();
      var yO = yOf(cb.o), yC = yOf(cb.c);
      var bTop = Math.min(yO, yC);
      var bH = Math.max(1, Math.round(Math.abs(yC - yO)));
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(cx - barW / 2), Math.round(bTop), barW, bH);
    }
    ctx.globalAlpha = 1;

    /* MA5/10/20 平滑曲线（Catmull-Rom→贝塞尔；线宽 1.4/1.2/1） */
    var maSeries = [];
    for (var mi = 0; mi < st.ma.length; mi++) {
      var period = st.ma[mi];
      if (!(period >= 2)) continue;
      var values = calcMA(bars, period);
      var mColor = maColorFor(pal, period, mi);
      var mWidth = MA_LINE_WIDTHS[Math.min(mi, MA_LINE_WIDTHS.length - 1)] || 1;
      var pts = [];
      for (var pi = 0; pi < n; pi++) {
        var fullI = start + pi;
        var mv = values[fullI];
        if (!isFinite(mv)) continue;
        pts.push({ x: padL + (pi + 0.5) * slotW, y: yOf(mv) });
      }
      maSeries.push({ period: period, values: values, color: mColor, width: mWidth, points: pts });
      if (pts.length) {
        var segs = smoothPath(pts);
        if (segs) {
          ctx.save();
          ctx.globalAlpha = anim ? fadeA : 1;
          ctx.strokeStyle = mColor;
          ctx.lineWidth = mWidth;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (var si = 0; si < segs.length; si++) {
            var sg = segs[si];
            if (sg.type === 'M') ctx.moveTo(sg.x, sg.y);
            else if (sg.type === 'L') ctx.lineTo(sg.x, sg.y);
            else ctx.bezierCurveTo(sg.c1x, sg.c1y, sg.c2x, sg.c2y, sg.x, sg.y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    ctx.globalAlpha = 1;

    /* 窗口内最高 high / 最低 low 小三角 + 价格标签 */
    if (n >= 2) {
      var hiIdx = 0, loIdx = 0, hiVal = -Infinity, loVal = Infinity;
      for (var hi = 0; hi < n; hi++) {
        if (vis[hi].h > hiVal) { hiVal = vis[hi].h; hiIdx = hi; }
        if (vis[hi].l < loVal) { loVal = vis[hi].l; loIdx = hi; }
      }
      var exA = anim ? fadeA : 1;
      drawExtremeMarker(ctx, padL + (hiIdx + 0.5) * slotW, yOf(hiVal), hiVal, dp, pal, true, priceTop, priceTop + priceH, padL, plotW, exA);
      drawExtremeMarker(ctx, padL + (loIdx + 0.5) * slotW, yOf(loVal), loVal, dp, pal, false, priceTop, priceTop + priceH, padL, plotW, exA);
    }

    /* 最新价水平虚线（标签画在裁剪区外） */
    var lastBar = vis[n - 1];
    var lastY = yOf(lastBar.c);
    var lastCol = lastBar.c >= lastBar.o ? pal.up : pal.down;
    if (n >= 2) {
      ctx.save();
      ctx.globalAlpha = (anim ? fadeA : 1) * 0.85;
      ctx.strokeStyle = lastCol;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(lastY) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(lastY) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    /* 关键点 markers（按 bar 时间对齐） */
    if (n >= 2 && st.markers.length) {
      var allM = prepMarkers(st.markers, bars);
      for (var mk = 0; mk < allM.length; mk++) {
        var m = allM[mk];
        if (m.index < start || m.index >= start + n) continue;
        var localI = m.index - start;
        var mx = padL + (localI + 0.5) * slotW;
        var my = Math.max(priceTop + 2, Math.min(priceTop + priceH - 2, yOf(m.price)));
        drawUserMarker(ctx, m, mx, my, pal, priceTop, priceTop + priceH, padL, plotW, fadeA * revealFactor(anim, localI, n));
      }
    }

    /* 最新蜡烛 pulse 高亮（120ms） */
    if (pulseK > 0) {
      var pb = vis[n - 1];
      var pcx = padL + (n - 0.5) * slotW;
      var pTop = Math.max(priceTop, Math.min(yOf(pb.h), yOf(pb.l)) - 4);
      var pBot = Math.min(priceTop + priceH, Math.max(yOf(pb.h), yOf(pb.l)) + 4);
      var pw2 = Math.max(barW + 8, 14);
      var px0 = Math.max(padL, Math.min(padL + plotW - pw2, pcx - pw2 / 2));
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.75 * pulseK;
      ctx.strokeStyle = pal.cross || pal.markerTrade;
      ctx.lineWidth = 1.2 + 1.2 * pulseK;
      try { ctx.shadowColor = pal.cross || pal.markerTrade; ctx.shadowBlur = 8 * pulseK; } catch (e) {}
      roundRectPath(ctx, px0, pTop, pw2, Math.max(4, pBot - pTop), 2);
      ctx.stroke();
      try { ctx.shadowBlur = 0; } catch (e2) {}
      ctx.fillStyle = pal.cross || pal.markerTrade;
      ctx.beginPath();
      ctx.arc(pcx, Math.max(priceTop + 2, Math.min(priceTop + priceH - 2, yOf(pb.c))), 2 + 1.5 * pulseK, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); /* end price clip */

    /* 最新价右侧价签 */
    if (n >= 2) {
      var tagTxt = fmtPrice(lastBar.c, dp);
      var tagY = Math.max(priceTop + 8, Math.min(priceTop + priceH - 8, lastY));
      ctx.save();
      ctx.globalAlpha = anim ? fadeA : 1;
      ctx.font = FONT_MONO_BOLD;
      ctx.fillStyle = lastCol;
      ctx.fillRect(padL + plotW + 1, tagY - 8, axisW - 2, 16);
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagTxt, padL + plotW + 1 + (axisW - 2) / 2, tagY);
      ctx.restore();
    }

    /* 画布内 MA 图例（跟随窗口最后值 / hover 值） */
    if (n >= 2 && st.legend !== false && maSeries.length) {
      var legLocal = hoverLocal >= 0 ? hoverLocal : n - 1;
      var legFull = start + legLocal;
      ctx.save();
      ctx.font = FONT_MONO;
      var items = [];
      var totalW = 0;
      for (var li = 0; li < maSeries.length; li++) {
        var s = maSeries[li];
        var lv = s.values[legFull];
        var itemTxt = 'MA' + s.period + ' ' + (isFinite(lv) ? fmtPrice(lv, dp) : '—');
        var iw = 10 + ctx.measureText(itemTxt).width + 10;
        items.push({ txt: itemTxt, color: s.color, w: iw });
        totalW += iw;
      }
      var bgX = padL + 4;
      var bgY = priceTop + 3;
      var bgW = Math.min(totalW + 8, plotW - 8);
      if (bgW > 24) {
        ctx.globalAlpha = (anim ? fadeA : 1) * 0.78;
        ctx.fillStyle = pal.panel;
        roundRectPath(ctx, bgX, bgY, bgW, 16, 3);
        ctx.fill();
        ctx.globalAlpha = anim ? fadeA : 1;
        var lx = bgX + 4;
        var lyText = bgY + 8.5;
        for (var lj = 0; lj < items.length; lj++) {
          var it = items[lj];
          if (lx + it.w > bgX + bgW - 2) break;
          ctx.strokeStyle = it.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(lx, lyText);
          ctx.lineTo(lx + 7, lyText);
          ctx.stroke();
          ctx.fillStyle = it.color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(it.txt, lx + 10, lyText);
          lx += it.w;
        }
      }
      ctx.restore();
    }

    /* 十字线 + 价格/时间标签 + OHLC 浮层 */
    if (hoverLocal >= 0) {
      var hiLocal = hoverLocal;
      var hxb = vis[hiLocal];
      var hx = padL + (hiLocal + 0.5) * slotW;
      var hy = Math.max(priceTop, Math.min(priceTop + priceH, st.hover.y));
      ctx.save();
      ctx.strokeStyle = pal.cross;
      ctx.globalAlpha = 0.8;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(hx) + 0.5, priceTop);
      ctx.lineTo(Math.round(hx) + 0.5, padT + plotH);
      ctx.moveTo(padL, Math.round(hy) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(hy) + 0.5);
      ctx.stroke();
      ctx.restore();

      /* 右侧价格标签 */
      var pAt = scale.max - ((hy - priceTop) / priceH) * (scale.max - scale.min);
      var lblP = fmtPrice(pAt, dp);
      ctx.save();
      ctx.font = FONT_MONO_BOLD;
      ctx.fillStyle = pal.cross;
      ctx.fillRect(padL + plotW + 1, hy - 8, axisW - 2, 16);
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lblP, padL + plotW + 1 + (axisW - 2) / 2, hy);
      ctx.restore();

      /* 底部时间标签 */
      var lblT = st.fmtTime ? String(st.fmtTime(hxb.t, st.tf)) : fmtTime(hxb.t, st.tf);
      ctx.save();
      ctx.font = FONT_MONO;
      var twT = ctx.measureText(lblT).width + 10;
      var bx = Math.max(padL, Math.min(padL + plotW - twT, hx - twT / 2));
      var byy = padT + plotH + 1;
      ctx.fillStyle = pal.cross;
      ctx.fillRect(bx, byy, twT, 15);
      ctx.fillStyle = pal.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lblT, bx + twT / 2, byy + 7.5);
      ctx.restore();

      /* OHLC 浮层 */
      var prev = (start + hiLocal - 1 >= 0) ? bars[start + hiLocal - 1] : null;
      var chg = prev ? hxb.c - prev.c : hxb.c - hxb.o;
      var chgPct = prev && prev.c ? (chg / prev.c * 100) : (hxb.o ? (chg / hxb.o * 100) : 0);
      var upChg = chg >= 0;
      var r1 = '开 ' + fmtPrice(hxb.o, dp) + '   高 ' + fmtPrice(hxb.h, dp);
      var r2 = '低 ' + fmtPrice(hxb.l, dp) + '   收 ' + fmtPrice(hxb.c, dp);
      var r3 = '量 ' + fmtVol(hxb.v) + (st.amount ? '   额 ' + fmtVol(amtOf(hxb)) : '');
      var r4 = (upChg ? '+' : '') + fmtPrice(chg, dp) + '  (' + (upChg ? '+' : '') + chgPct.toFixed(2) + '%)';
      ctx.save();
      ctx.font = FONT_MONO;
      var maxTW = Math.max(
        ctx.measureText(lblT).width, ctx.measureText(r1).width, ctx.measureText(r2).width,
        ctx.measureText(r3).width, ctx.measureText(r4).width
      );
      var bw = Math.ceil(maxTW) + 16;
      var bh = 80;
      var tipX = hx + 14;
      if (tipX + bw > padL + plotW - 4) tipX = hx - 14 - bw;
      tipX = Math.max(padL + 4, Math.min(padL + plotW - bw - 4, tipX));
      var tipY = priceTop + (st.legend !== false && maSeries.length && n >= 2 ? 22 : 6);
      if (tipY + bh > priceTop + priceH - 4) tipY = Math.max(priceTop + 4, priceTop + priceH - bh - 4);
      ctx.globalAlpha = 0.94;
      ctx.fillStyle = pal.panel;
      roundRectPath(ctx, tipX, tipY, bw, bh, 3);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      roundRectPath(ctx, tipX + 0.5, tipY + 0.5, bw - 1, bh - 1, 3);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pal.text;
      ctx.fillText(lblT, tipX + 8, tipY + 11);
      ctx.fillStyle = pal.bone;
      ctx.fillText(r1, tipX + 8, tipY + 25);
      ctx.fillText(r2, tipX + 8, tipY + 39);
      ctx.fillStyle = pal.text;
      ctx.fillText(r3, tipX + 8, tipY + 53);
      ctx.fillStyle = upChg ? pal.up : pal.down;
      ctx.fillText(r4, tipX + 8, tipY + 67);
      ctx.restore();
    }

    /* 单 bar：显示空态文案（不画错位均线/最新价线/极值标记） */
    if (n === 1) {
      var hint = emptyMessage(1, st.emptyText);
      ctx.save();
      ctx.font = FONT_CJK;
      var hw = ctx.measureText(hint).width + 24;
      var hx2 = padL + plotW / 2;
      var hy2 = priceTop + Math.max(14, Math.min(26, priceH * 0.18));
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = pal.panel;
      roundRectPath(ctx, hx2 - hw / 2, hy2 - 11, hw, 22, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.bone;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hint, hx2, hy2);
      ctx.restore();
    }
  }

  /* ── 绘制入口（DOM：尺寸/DPR/图例/rAF 调度）──────────────────────────── */
  function ensureRaf(st) {
    if (st.raf || st.destroyed) return;
    var raf = global.requestAnimationFrame || function (fn) { return global.setTimeout(fn, 16); };
    st.raf = raf(function () {
      st.raf = 0;
      if (!st.destroyed) paint(st);
    });
  }
  function paint(st) {
    if (st.destroyed) return;
    var cv = st.canvas;
    var W = Math.round(cv.clientWidth || 0);
    var H = Math.round(cv.clientHeight || 0);
    if (W < 4) W = Math.round((cv.parentElement && cv.parentElement.clientWidth) || 0);
    if (H < 4) H = Math.round((cv.parentElement && cv.parentElement.clientHeight) || 0);
    if (W < 4) W = 600;
    if (H < 4) H = 220;
    var dpr = Math.max(1, Math.min(3, Number(global.devicePixelRatio) || 1));
    var pw = Math.max(1, Math.round(W * dpr));
    var ph = Math.max(1, Math.round(H * dpr));
    if (cv.width !== pw) cv.width = pw;
    if (cv.height !== ph) cv.height = ph;
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var pal = resolvePalette(cv, st);
    var t0 = nowMs();
    var now = t0;
    renderChart(ctx, W, H, st, pal, now);
    st.lastDrawMs = nowMs() - t0;
    st.lastPaintAt = now;
    if (st.hover && st.hover.index >= 0 && st.hover.index < st.bars.length) drawLegend(st, st.hover.index);
    else drawLegend(st, -1);
    if (st.anim || st.pulse) ensureRaf(st);
  }

  /* ── 实例 ───────────────────────────────────────────────────────────── */
  function indexAt(st, x) {
    var L = st.layout;
    if (!L || !L.n) return -1;
    if (x < L.padL || x > L.padL + L.plotW) return -1;
    var idx = Math.floor((x - L.padL) / L.slotW);
    if (idx < 0) idx = 0;
    if (idx >= L.n) idx = L.n - 1;
    return idx;
  }
  function noopInst() {
    return {
      destroy: function () {}, update: function () {}, redraw: function () {}, pulse: function () { return false; },
      getBars: function () { return []; }, getHover: function () { return null; },
      getScale: function () { return null; }, getLayout: function () { return null; },
      getMarkers: function () { return []; }, getState: function () { return {}; }
    };
  }
  function create(cv, opts) {
    if (!cv || typeof cv.getContext !== 'function') return noopInst();
    opts = opts || {};
    var st = makeState(cv, opts);
    if (st.animate && st.bars.length) startAnim(st);

    function onMove(ev) {
      if (st.destroyed) return;
      var r = cv.getBoundingClientRect();
      var x = ev.clientX - r.left;
      var y = ev.clientY - r.top;
      var local = indexAt(st, x);
      if (local < 0) {
        if (st.hover) { st.hover = null; paint(st); }
        return;
      }
      var L = st.layout;
      var barIndex = (L && L.start ? L.start : 0) + local;
      if (!st.bars.length || barIndex < 0 || barIndex >= st.bars.length) {
        if (st.hover) { st.hover = null; paint(st); }
        return;
      }
      st.hover = { local: local, barIndex: barIndex, index: barIndex, x: x, y: y };
      paint(st);
      var bar = st.bars[barIndex];
      if (st.onHover) {
        try { st.onHover({ index: barIndex, localIndex: local, bar: bar, x: x, y: y }); } catch (e) { /* ignore */ }
      }
      var cross = cv.__mcCross;
      if (cross && typeof cross.handler === 'function') {
        try { cross.handler({ index: barIndex, localIndex: local, bar: bar, x: x, y: y }); } catch (e2) { /* ignore */ }
      }
    }
    function onLeave() {
      if (st.destroyed) return;
      var had = !!st.hover;
      st.hover = null;
      if (had) paint(st);
      var cross = cv.__mcCross;
      if (cross && typeof cross.handler === 'function') {
        try { cross.handler(null); } catch (e2) { /* ignore */ }
      }
    }
    cv.addEventListener('mousemove', onMove);
    cv.addEventListener('mouseleave', onLeave);

    var ro = null;
    if (typeof global.ResizeObserver === 'function') {
      try {
        ro = new global.ResizeObserver(function () { paint(st); });
        ro.observe(cv);
        if (cv.parentElement) ro.observe(cv.parentElement);
      } catch (e) { ro = null; }
    }
    var onWinResize = function () { paint(st); };
    if (!ro) global.addEventListener('resize', onWinResize);

    var inst = {
      version: VERSION,
      destroy: function () {
        if (st.destroyed) return;
        st.destroyed = true;
        st.anim = null;
        st.pulse = null;
        try { if (st.raf) { (global.cancelAnimationFrame || global.clearTimeout)(st.raf); } } catch (e) { /* ignore */ }
        st.raf = 0;
        try { cv.removeEventListener('mousemove', onMove); } catch (e) { /* ignore */ }
        try { cv.removeEventListener('mouseleave', onLeave); } catch (e2) { /* ignore */ }
        if (ro) { try { ro.disconnect(); } catch (e3) { /* ignore */ } }
        else global.removeEventListener('resize', onWinResize);
        if (cv.__mcChart === inst) { try { delete cv.__mcChart; } catch (e4) { cv.__mcChart = null; } }
      },
      update: function (next) {
        if (st.destroyed) return;
        next = next || {};
        var prevEmpty = st.bars.length === 0;
        var shouldAnimate = false;
        var tfChanged = false;
        if ('bars' in next) {
          st.bars = normBars(next.bars);
        }
        if ('tf' in next) {
          var ntf = next.tf || st.tf;
          if (ntf !== st.tf) { st.tf = ntf; shouldAnimate = true; tfChanged = true; }
        }
        if ('ma' in next) st.ma = normMa(next.ma);
        if ('volume' in next) st.volume = next.volume !== false;
        if ('amount' in next) st.amount = next.amount === true || next.amount === 'true';
        if ('showAmount' in next) st.amount = next.showAmount === true;
        if ('legend' in next) st.legend = next.legend !== false;
        if ('scale' in next) st.scaleMode = next.scale === 'wide' ? 'wide' : 'auto';
        if ('window' in next) st.window = normalizeWindow(next.window);
        if ('markers' in next) st.markers = Array.isArray(next.markers) ? next.markers.slice() : [];
        if ('info' in next) st.info = resolveEl(next.info);
        if ('empty' in next) st.emptyText = next.empty || st.emptyText;
        if ('fmtTime' in next) st.fmtTime = typeof next.fmtTime === 'function' ? next.fmtTime : null;
        if ('onHover' in next) st.onHover = typeof next.onHover === 'function' ? next.onHover : null;
        if ('colorUp' in next) st.colors.up = next.colorUp || null;
        if ('colorDown' in next) st.colors.down = next.colorDown || null;
        if ('colorWick' in next) st.colors.wick = next.colorWick || null;
        if ('colorGrid' in next) st.colors.grid = next.colorGrid || null;
        if ('colors' in next && next.colors && typeof next.colors === 'object') {
          if ('up' in next.colors) st.colors.up = next.colors.up || null;
          if ('down' in next.colors) st.colors.down = next.colors.down || null;
          if ('wick' in next.colors) st.colors.wick = next.colors.wick || null;
          if ('grid' in next.colors) st.colors.grid = next.colors.grid || null;
        }
        if ('animate' in next) {
          st.animate = next.animate !== false;
          if (!st.animate) st.anim = null;
        }
        if (next.animate === true) { st.animate = true; shouldAnimate = true; }
        if (prevEmpty && st.bars.length > 0) shouldAnimate = true;
        if (shouldAnimate && st.bars.length && st.animate) startAnim(st);
        if (tfChanged) st.hover = null;
        if (st.hover && st.hover.index >= st.bars.length) st.hover = null;
        paint(st);
      },
      redraw: function () { paint(st); },
      pulse: function () {
        if (st.destroyed) return false;
        var ok = triggerPulse(st);
        if (ok) { paint(st); ensureRaf(st); }
        return ok;
      },
      getBars: function () { return st.bars.slice(); },
      getHover: function () {
        if (!st.hover || !st.bars[st.hover.index]) return null;
        return { index: st.hover.index, bar: st.bars[st.hover.index] };
      },
      getScale: function () {
        if (!st.scaleInfo) return null;
        var s = st.scaleInfo;
        return {
          min: s.min, max: s.max, step: s.step, decimals: s.decimals, ticks: s.ticks.slice(),
          expanded: s.expanded, amplitudePct: s.amplitudePct, source: s.source, mode: s.mode,
          window: s.window, visible: s.visible, total: s.total, dp: s.dp
        };
      },
      getLayout: function () {
        if (!st.layout) return null;
        var L = st.layout;
        return {
          W: L.W, H: L.H, padL: L.padL, priceTop: L.priceTop, priceH: L.priceH,
          volTop: L.volTop, volH: L.volH, plotW: L.plotW, slotW: L.slotW,
          n: L.n, start: L.start, min: L.min, max: L.max, dp: L.dp, barW: L.barW
        };
      },
      getMarkers: function () { return prepMarkers(st.markers, st.bars); },
      getState: function () {
        return {
          tf: st.tf, bars: st.bars.length, window: st.window, scaleMode: st.scaleMode,
          animating: !!st.anim, pulsing: !!st.pulse, hover: st.hover ? st.hover.index : -1,
          lastDrawMs: st.lastDrawMs, legend: st.legend, volume: st.volume, amount: st.amount,
          scale: st.scaleInfo ? { min: st.scaleInfo.min, max: st.scaleInfo.max, ticks: st.scaleInfo.ticks.length, source: st.scaleInfo.source } : null
        };
      }
    };

    paint(st);
    return inst;
  }

  function candles(canvas, opts) {
    if (!canvas) return noopInst();
    if (canvas.__mcChart && typeof canvas.__mcChart.destroy === 'function') {
      try { canvas.__mcChart.destroy(); } catch (e) { /* ignore */ }
    }
    var inst = create(canvas, opts);
    canvas.__mcChart = inst;
    return inst;
  }

  /* 十字线回调注册（与 MCChart.candles 协作：mousemove 时回调 handler({index,bar,x,y})，无数据/离开时 null） */
  function tickCross(canvas, handler) {
    if (!canvas) return { destroy: function () {} };
    var prev = canvas.__mcCross;
    canvas.__mcCross = { handler: typeof handler === 'function' ? handler : null };
    return {
      destroy: function () {
        if (canvas.__mcCross && canvas.__mcCross.handler === handler) { canvas.__mcCross = prev || null; }
      }
    };
  }

  /* 最后一根蜡烛 120ms 高亮闪烁（实时模式 ui 调用；canvas 可为元素或选择器） */
  function pulse(canvas) {
    var cv = resolveEl(canvas);
    if (!cv || !cv.__mcChart || typeof cv.__mcChart.pulse !== 'function') return false;
    try { return !!cv.__mcChart.pulse(); } catch (e) { return false; }
  }

  /* 性能基准：返回一次重绘平均毫秒数（多次取平均，去掉首帧预热；不动传入 canvas 的现有实例） */
  function bench(canvas, bars, opts) {
    opts = opts || {};
    if (typeof global.document === 'undefined' || !global.document.createElement) return NaN;
    var srcCv = canvas && typeof canvas.getContext === 'function' ? canvas : null;
    var W = 720, H = 320;
    if (srcCv) {
      var cw = Math.round(srcCv.clientWidth || 0), ch = Math.round(srcCv.clientHeight || 0);
      if (cw > 4 && ch > 4) { W = cw; H = ch; }
    }
    var cv = global.document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    var ctx = cv.getContext('2d');
    if (!ctx) return NaN;
    var bb = bars;
    if (!bb && srcCv && srcCv.__mcChart && typeof srcCv.__mcChart.getBars === 'function') bb = srcCv.__mcChart.getBars();
    if (!bb || !bb.length) {
      bb = [];
      var t0b = Date.now();
      var seed = 1;
      for (var i = 0; i < 240; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        var base = 100 + Math.sin(i / 9) * 6 + (seed % 1000) / 1000;
        var o = base + ((seed >> 7) % 100 - 50) / 200;
        var c = base + ((seed >> 13) % 100 - 50) / 200;
        var h = Math.max(o, c) + ((seed >> 3) % 30) / 100;
        var l = Math.min(o, c) - ((seed >> 5) % 30) / 100;
        bb.push({ t: t0b + i * 60000, o: o, h: h, l: l, c: c, v: 100 + (seed % 900) });
      }
    }
    var st = makeState(cv, {
      bars: bb, tf: opts.tf || '1m', ma: opts.ma, volume: opts.volume,
      markers: opts.markers, scale: opts.scale, window: opts.window,
      legend: opts.legend, amount: opts.amount, animate: false,
      colorUp: opts.colorUp, colorDown: opts.colorDown
    });
    var host = srcCv || global.document.body || global.document.documentElement;
    var runs = Math.max(1, Math.floor(Number(opts.runs) || 8));
    var now = nowMs();
    var pal = resolvePalette(host, st);
    renderChart(ctx, W, H, st, pal, now); // warmup
    var t0 = nowMs();
    for (var r = 0; r < runs; r++) {
      pal = resolvePalette(host, st);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      renderChart(ctx, W, H, st, pal, now);
    }
    var ms = (nowMs() - t0) / runs;
    api.lastBench = ms;
    if (opts.log === true && global.console && typeof global.console.debug === 'function') {
      try { global.console.debug('[MCChart.bench] ' + st.bars.length + ' bars @' + W + 'x' + H + ' → ' + ms.toFixed(2) + ' ms/redraw'); } catch (e) {}
    }
    return ms;
  }

  var api = {
    version: VERSION,
    candles: candles,
    tickCross: tickCross,
    pulse: pulse,
    bench: bench,
    lastBench: null,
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
