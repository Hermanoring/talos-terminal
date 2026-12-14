/* MARGIN CALL · TALOS — MCChart (v0.2.0)
 * 纯 canvas 2D：K 线（OHLC 蜡烛）+ MA5/MA10/MA20 均线 + 成交量副图 + 价格/时间轴 + 十字线浮层。
 * 不依赖引擎：接受任意升序 bars（[{t,o,h,l,c,v}]）或假数据；resize 自适应重绘。
 * API：
 *   MCChart.candles(canvas, { bars, tf, ma:true|[5,10,20], volume:true, info:el|selector,
 *                             empty:'文案', fmtTime(t,tf), onHover({index,bar,x,y}) })
 *     → { destroy(), update(opts), redraw(), getBars() }
 *   MCChart.tickCross(canvas, handler) → { destroy() }   // 注册十字线回调；无数据时不触发
 * 配色全部取 mc-theme token（--mc-up/--mc-down/--mc-line/--mc-dim/--mc-hazard/--mc-c-data/--mc-c-special），
 * 附 fallback，不硬编码新颜色。涨红跌绿（TALOS 口径）。
 */
(function (global) {
  'use strict';

  function cssVar(el, name, fallback) {
    try {
      var v = global.getComputedStyle(el).getPropertyValue(name);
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

  function pad2(n) { n = Math.floor(Number(n) || 0); return n < 10 ? '0' + n : '' + n; }
  function pad3(n) { var s = String(Math.floor(Number(n) || 0)); while (s.length < 3) s = '0' + s; return s; }
  function numOr(v, fb) { var x = Number(v); return isFinite(x) ? x : fb; }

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
    return x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }

  function normBars(bars) {
    var out = [];
    if (!bars || !bars.length) return out;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      if (!b) continue;
      var o = numOr(b.o, NaN), h = numOr(b.h, NaN), l = numOr(b.l, NaN), c = numOr(b.c, NaN);
      if (!isFinite(o) || !isFinite(h) || !isFinite(l) || !isFinite(c)) continue;
      out.push({
        t: numOr(b.t, i), o: o, h: h, l: l, c: c,
        v: numOr(b.v, 0), amt: numOr(b.amt, 0)
      });
    }
    return out;
  }

  function normMa(ma) {
    if (ma === false || ma === null) return [];
    if (ma === true || ma === undefined) return [5, 10, 20];
    if (typeof ma === 'number') return [ma];
    if (ma && ma.length) {
      var out = [];
      for (var i = 0; i < ma.length; i++) {
        var p = Math.floor(Number(ma[i]));
        if (p >= 1) out.push(p);
      }
      return out;
    }
    return [];
  }

  function resolveEl(x) {
    if (!x) return null;
    if (typeof x === 'string') return global.document ? global.document.querySelector(x) : null;
    return x;
  }

  function calcMA(bars, period) {
    var out = new Array(bars.length);
    var sum = 0;
    for (var i = 0; i < bars.length; i++) {
      sum += bars[i].c;
      if (i >= period) sum -= bars[i - period].c;
      out[i] = i >= period - 1 ? sum / period : NaN;
    }
    return out;
  }

  function decimalsFor(max) {
    var a = Math.abs(Number(max) || 0);
    if (a > 0 && a < 1) return 5;
    if (a < 10) return 3;
    return 2;
  }

  function create(cv, opts) {
    if (!cv || typeof cv.getContext !== 'function') return { destroy: function () {}, update: function () {}, redraw: function () {}, getBars: function () { return []; } };
    opts = opts || {};

    var st = {
      bars: normBars(opts.bars),
      tf: opts.tf || '1m',
      ma: normMa(opts.ma),
      volume: opts.volume !== false,
      info: resolveEl(opts.info),
      emptyText: opts.empty || '暂无行情 · 推进一分钟生成',
      fmtTime: typeof opts.fmtTime === 'function' ? opts.fmtTime : null,
      onHover: typeof opts.onHover === 'function' ? opts.onHover : null,
      hover: null,
      layout: null,
      raf: 0,
      destroyed: false,
      canvas: cv
    };

    function drawLegend(bar) {
      if (!st.info) return;
      var bars = st.bars;
      var b = bar || (bars.length ? bars[bars.length - 1] : null);
      if (!b) { st.info.textContent = st.emptyText; return; }
      var max = Math.max(b.h, b.o, b.l, b.c);
      var dp = decimalsFor(max);
      var txt = 'O ' + fmtPrice(b.o, dp) + '  H ' + fmtPrice(b.h, dp) + '  L ' + fmtPrice(b.l, dp) +
        '  C ' + fmtPrice(b.c, dp) + '  V ' + fmtVol(b.v);
      for (var i = 0; i < st.ma.length; i++) {
        var p = st.ma[i];
        var idx = bars.indexOf(b);
        if (idx >= p - 1) {
          var sum = 0;
          for (var k = idx - p + 1; k <= idx; k++) sum += bars[k].c;
          txt += '  MA' + p + ' ' + (sum / p).toFixed(dp);
        }
      }
      st.info.textContent = txt;
    }

    function draw() {
      if (st.destroyed) return;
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
      ctx.clearRect(0, 0, W, H);

      var colUp = pickColor(cv, ['--mc-up', '--mc-red'], '#c8452f');
      var colDn = pickColor(cv, ['--mc-down', '--mc-green', '--mc-dn'], '#7fc25a');
      var colGrid = pickColor(cv, ['--mc-line', '--mc-line-a55'], '#383838');
      var colText = pickColor(cv, ['--mc-dim', '--mc-dim-2'], '#8A8A8A');
      var colBone = pickColor(cv, ['--mc-bone', '--mc-ink-1'], '#FAFAFA');
      var colCross = pickColor(cv, ['--mc-hazard', '--mc-signal'], '#FFFA00');
      var colInk = pickColor(cv, ['--mc-ink', '--mc-bg'], '#000000');
      var maColors = [
        pickColor(cv, ['--mc-hazard', '--mc-signal'], '#FFFA00'),
        pickColor(cv, ['--mc-c-data'], '#2A84B4'),
        pickColor(cv, ['--mc-c-special'], '#904EF0'),
        pickColor(cv, ['--mc-c-notice'], '#FC6C00')
      ];

      var axisW = W < 320 ? 46 : 56;
      var axisH = 16;
      var padT = 6, padL = 4, padR = axisW, padB = axisH;
      var plotW = Math.max(10, W - padL - padR);
      var plotH = Math.max(10, H - padT - padB);
      var volH = st.volume ? Math.max(22, Math.round(plotH * 0.22)) : 0;
      var gap = volH ? 8 : 0;
      var priceH = Math.max(10, plotH - volH - gap);
      var priceTop = padT;
      var volTop = padT + priceH + gap;
      var bars = st.bars;
      var n = bars.length;

      function gridLines() {
        ctx.save();
        ctx.strokeStyle = colGrid;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.55;
        for (var g = 0; g <= 4; g++) {
          var gy = Math.round(priceTop + (priceH / 4) * g) + 0.5;
          ctx.beginPath();
          ctx.moveTo(padL, gy);
          ctx.lineTo(padL + plotW, gy);
          ctx.stroke();
        }
        if (volH) {
          ctx.beginPath();
          ctx.moveTo(padL, Math.round(volTop) + 0.5);
          ctx.lineTo(padL + plotW, Math.round(volTop) + 0.5);
          ctx.stroke();
          var vy = Math.round(volTop + volH) + 0.5;
          ctx.beginPath();
          ctx.moveTo(padL, vy);
          ctx.lineTo(padL + plotW, vy);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (n < 1) {
        gridLines();
        ctx.fillStyle = colBone;
        ctx.font = '600 13px "Segoe UI", "Microsoft YaHei", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.emptyText, padL + plotW / 2, priceTop + priceH / 2);
        st.layout = null;
        drawLegend(null);
        return;
      }

      var min = Infinity, max = -Infinity, volMax = 0;
      for (var i = 0; i < n; i++) {
        var b = bars[i];
        if (b.l < min) min = b.l;
        if (b.h > max) max = b.h;
        if (b.c < min) min = b.c;
        if (b.c > max) max = b.c;
        if (b.v > volMax) volMax = b.v;
      }
      if (!(max > min)) { max += Math.max(0.01, Math.abs(max) * 0.01); min -= Math.max(0.01, Math.abs(min) * 0.01); }
      var padRange = (max - min) * 0.06;
      max += padRange; min -= padRange;
      var span = max - min;
      var dp = decimalsFor(max);
      var slotW = plotW / n;
      var barW = Math.max(2, Math.min(14, Math.floor(slotW * 0.66)));
      if (barW > slotW - 1 && slotW > 3) barW = Math.max(2, Math.floor(slotW - 1));

      function yOf(p) { return priceTop + ((max - p) / span) * priceH; }

      gridLines();

      /* 价格轴刻度（右） */
      ctx.font = '10px Consolas, "Courier New", monospace';
      ctx.fillStyle = colText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (var gy2 = 0; gy2 <= 4; gy2++) {
        var pv = max - (span / 4) * gy2;
        var yy = priceTop + (priceH / 4) * gy2;
        ctx.fillText(fmtPrice(pv, dp), padL + plotW + 4, Math.min(priceTop + priceH, Math.max(priceTop, yy)));
      }

      /* 时间轴刻度（下）+ 纵向网格 */
      var tickCount = Math.min(5, n);
      var shown = -1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (var ti = 0; ti < tickCount; ti++) {
        var bi = tickCount === 1 ? 0 : Math.round((n - 1) * ti / (tickCount - 1));
        if (bi === shown) continue;
        shown = bi;
        var cx0 = padL + (bi + 0.5) * slotW;
        ctx.save();
        ctx.strokeStyle = colGrid;
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.moveTo(Math.round(cx0) + 0.5, priceTop);
        ctx.lineTo(Math.round(cx0) + 0.5, priceTop + priceH + gap + volH);
        ctx.stroke();
        ctx.restore();
        var lbl = st.fmtTime ? String(st.fmtTime(bars[bi].t, st.tf)) : fmtTime(bars[bi].t, st.tf);
        var tx = Math.max(padL + 20, Math.min(padL + plotW - 20, cx0));
        ctx.fillStyle = colText;
        ctx.fillText(lbl, tx, priceTop + priceH + gap + volH + 2);
      }

      /* 成交量副图 */
      if (volH) {
        for (var vi = 0; vi < n; vi++) {
          var vb = bars[vi];
          var vx = padL + (vi + 0.5) * slotW - barW / 2;
          var vh = volMax > 0 ? Math.max(1, (vb.v / volMax) * (volH - 2)) : 0;
          ctx.fillStyle = vb.c >= vb.o ? colUp : colDn;
          ctx.globalAlpha = 0.55;
          ctx.fillRect(vx, volTop + (volH - vh), barW, vh);
        }
        ctx.globalAlpha = 1;
      }

      /* K 线蜡烛：影线 1px，实体 ≥2px */
      for (var ci = 0; ci < n; ci++) {
        var cb = bars[ci];
        var up = cb.c >= cb.o;
        var col = up ? colUp : colDn;
        var cxp = padL + (ci + 0.5) * slotW;
        var lx = Math.round(cxp) + 0.5;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(lx, yOf(cb.h));
        ctx.lineTo(lx, yOf(cb.l));
        ctx.stroke();
        var yO = yOf(cb.o), yC = yOf(cb.c);
        var top = Math.min(yO, yC);
        var bh = Math.max(2, Math.abs(yC - yO));
        ctx.fillStyle = col;
        var bw = Math.max(2, barW);
        ctx.fillRect(Math.round(cxp - bw / 2), Math.round(top), bw, Math.round(bh));
      }

      /* 均线 */
      for (var mi = 0; mi < st.ma.length; mi++) {
        var period = st.ma[mi];
        if (period < 2 || period > n) continue;
        var ma = calcMA(bars, period);
        ctx.strokeStyle = maColors[mi % maColors.length];
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        var started = false;
        for (var k2 = 0; k2 < n; k2++) {
          if (!isFinite(ma[k2])) continue;
          var mx = padL + (k2 + 0.5) * slotW;
          var my = yOf(ma[k2]);
          if (!started) { ctx.moveTo(mx, my); started = true; }
          else ctx.lineTo(mx, my);
        }
        if (started) ctx.stroke();
      }

      st.layout = {
        W: W, H: H, padL: padL, priceTop: priceTop, priceH: priceH, volTop: volTop, volH: volH,
        axisW: axisW, axisH: axisH, plotW: plotW, slotW: slotW, n: n,
        min: min, max: max, span: span, dp: dp, colText: colText, colCross: colCross, colInk: colInk, colBone: colBone, barW: barW, gap: gap
      };

      /* 十字线 */
      if (st.hover && st.hover.index >= 0 && st.hover.index < n) {
        var hi = st.hover.index;
        var hx = padL + (hi + 0.5) * slotW;
        var hb = bars[hi];
        var hy = Math.max(priceTop, Math.min(priceTop + priceH, st.hover.y));
        ctx.save();
        ctx.strokeStyle = colCross;
        ctx.globalAlpha = 0.75;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, priceTop);
        ctx.lineTo(Math.round(hx) + 0.5, priceTop + priceH + gap + volH);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(padL, Math.round(hy) + 0.5);
        ctx.lineTo(padL + plotW, Math.round(hy) + 0.5);
        ctx.stroke();
        ctx.restore();

        /* 右侧价格标签 */
        var pAt = max - ((hy - priceTop) / priceH) * span;
        var lblP = fmtPrice(pAt, dp);
        ctx.font = '10px Consolas, monospace';
        var tw = ctx.measureText(lblP).width + 8;
        ctx.fillStyle = colCross;
        ctx.fillRect(padL + plotW + 1, hy - 8, tw, 16);
        ctx.fillStyle = colInk;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lblP, padL + plotW + 5, hy);

        /* 底部时间标签 */
        var lblT = st.fmtTime ? String(st.fmtTime(hb.t, st.tf)) : fmtTime(hb.t, st.tf);
        var tw2 = ctx.measureText(lblT).width + 8;
        var bx = Math.max(padL, Math.min(padL + plotW - tw2, hx - tw2 / 2));
        var byy = priceTop + priceH + gap + volH + 1;
        ctx.fillStyle = colCross;
        ctx.fillRect(bx, byy, tw2, 14);
        ctx.fillStyle = colInk;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lblT, bx + tw2 / 2, byy + 7);
      }

      /* 浮层读数（DOM 图例行） */
      if (st.hover && st.hover.index >= 0 && st.hover.index < n) drawLegend(bars[st.hover.index]);
      else drawLegend(null);
    }

    function schedule() {
      if (st.raf || st.destroyed) return;
      var raf = global.requestAnimationFrame || function (fn) { return global.setTimeout(fn, 16); };
      st.raf = raf(function () { st.raf = 0; draw(); });
    }

    function indexAt(x) {
      var L = st.layout;
      if (!L || !st.bars.length) return -1;
      if (x < L.padL || x > L.padL + L.plotW) return -1;
      var idx = Math.floor((x - L.padL) / L.slotW);
      if (idx < 0) idx = 0;
      if (idx >= st.bars.length) idx = st.bars.length - 1;
      return idx;
    }

    function onMove(ev) {
      if (st.destroyed) return;
      var L = st.layout;
      if (!L || !st.bars.length) { if (st.hover) { st.hover = null; draw(); } return; }
      var r = cv.getBoundingClientRect();
      var x = ev.clientX - r.left;
      var y = ev.clientY - r.top;
      var idx = indexAt(x);
      if (idx < 0) {
        if (st.hover) { st.hover = null; draw(); }
        return;
      }
      st.hover = { index: idx, x: x, y: y };
      draw();
      var bar = st.bars[idx];
      if (st.onHover) { try { st.onHover({ index: idx, bar: bar, x: x, y: y }); } catch (e) { /* ignore */ } }
      var cross = cv.__mcCross;
      if (cross && typeof cross.handler === 'function') {
        try { cross.handler({ index: idx, bar: bar, x: x, y: y }); } catch (e2) { /* ignore */ }
      }
    }

    function onLeave() {
      if (st.destroyed) return;
      var had = !!st.hover;
      st.hover = null;
      if (had) draw();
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
        ro = new global.ResizeObserver(function () { schedule(); });
        ro.observe(cv);
        if (cv.parentElement) ro.observe(cv.parentElement);
      } catch (e) { ro = null; }
    }
    var onWinResize = function () { schedule(); };
    if (!ro) global.addEventListener('resize', onWinResize);

    var inst = {
      destroy: function () {
        if (st.destroyed) return;
        st.destroyed = true;
        try { cv.removeEventListener('mousemove', onMove); } catch (e) { /* ignore */ }
        try { cv.removeEventListener('mouseleave', onLeave); } catch (e2) { /* ignore */ }
        if (ro) { try { ro.disconnect(); } catch (e3) { /* ignore */ } }
        else global.removeEventListener('resize', onWinResize);
        if (cv.__mcChart === inst) { try { delete cv.__mcChart; } catch (e4) { cv.__mcChart = null; } }
      },
      update: function (next) {
        next = next || {};
        if ('bars' in next) st.bars = normBars(next.bars);
        if ('tf' in next) st.tf = next.tf || st.tf;
        if ('ma' in next) st.ma = normMa(next.ma);
        if ('volume' in next) st.volume = next.volume !== false;
        if ('info' in next) st.info = resolveEl(next.info);
        if ('empty' in next) st.emptyText = next.empty || st.emptyText;
        if ('fmtTime' in next) st.fmtTime = typeof next.fmtTime === 'function' ? next.fmtTime : null;
        if ('onHover' in next) st.onHover = typeof next.onHover === 'function' ? next.onHover : null;
        if (st.hover && st.hover.index >= st.bars.length) st.hover = null;
        draw();
      },
      redraw: function () { draw(); },
      getBars: function () { return st.bars.slice(); },
      getHover: function () { return st.hover ? { index: st.hover.index, bar: st.bars[st.hover.index] } : null; }
    };

    draw();
    return inst;
  }

  function candles(canvas, opts) {
    if (!canvas) return { destroy: function () {}, update: function () {}, redraw: function () {}, getBars: function () { return []; } };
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

  global.MCChart = {
    version: '0.2.0',
    candles: candles,
    tickCross: tickCross,
    /* 便于测试/调试的内部纯函数 */
    _fmtTime: fmtTime,
    _fmtVol: fmtVol,
    _normBars: normBars,
    _normMa: normMa,
    _calcMA: calcMA
  };
})(typeof window !== 'undefined' ? window : this);
