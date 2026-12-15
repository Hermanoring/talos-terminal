/* ============================================================================
 * TALOS · 实时 K 线图驱动引擎 v3 适配版（源自 K 线模板 KlineEngine 1.0.0，主题/时间/markers 接入 TALOS）
 * 原：Baker Terminal · 实时 K 线图驱动引擎 (KlineEngine)
 * ----------------------------------------------------------------------------
 * 目标：
 *   1. 实时 —— tick 级驱动，按周期聚合成 K 线，末根 K 线原地更新（不重画历史）；
 *   2. 性能 —— 脏标记 + 按需重绘（无数据不动帧）、可见区间裁剪、指标增量维护、
 *              空闲零 CPU、无常驻 setInterval 轮询；
 *   3. 视觉 —— 沿用 Baker Terminal 皮肤（--tbx-* 令牌）：涨红跌绿、终端黄强调、
 *              等宽数字、1px 缝线、末价虚线与呼吸光点；
 *   4. 体验 —— 滚轮缩放（锚定光标）、拖拽平移、十字线、跟随最新、键盘、触屏捏合、
 *              暂停/继续、时间周期切换、指标开关、状态栏体检数据。
 *
 * 依赖：无。浏览器直接 <script> 引入即可（file:// 双击可跑）。
 *
 * 典型用法：
 *   var panel = KlineEngine.createPanel('#stage', {
 *     feed: new KlineEngine.MockFeed({ intervalMs: 1000 }),
 *     symbol: 'TUL-3 · 龙门期货 / 现货'
 *   });
 *   panel.pushTick({ t: Date.now(), p: 128.4, v: 12 });   // 外部行情接入
 *   panel.destroy();
 * ========================================================================== */

(function (global) {
  'use strict';

  /* ======================================================================
   * 0 · 基础工具
   * ==================================================================== */

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function now() {
    return (global.performance && global.performance.now)
      ? global.performance.now()
      : Date.now();
  }

  /** 设备像素对齐：把 CSS 坐标吸附到物理像素网格，避免 1px 线发虚 */
  function snap(v, dpr) { return Math.round(v * dpr) / dpr; }

  /** 取整到「好看」的刻度步长（1 / 2 / 5 × 10^n） */
  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    var exp = Math.floor(Math.log(raw) / Math.LN10);
    var f = raw / Math.pow(10, exp);
    var nf;
    if (f < 1.5) nf = 1;
    else if (f < 3) nf = 2;
    else if (f < 7) nf = 5;
    else nf = 10;
    return nf * Math.pow(10, exp);
  }

  function niceScale(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
    if (max <= min) { max = min + Math.abs(min) * 0.01 + 1e-6; }
    var step = niceStep((max - min) / Math.max(1, count));
    var lo = Math.floor(min / step) * step;
    var hi = Math.ceil(max / step) * step;
    var ticks = [];
    for (var v = lo; v <= hi + step * 1e-6; v += step) {
      ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return { min: lo, max: hi, step: step, ticks: ticks };
  }

  function digitsFor(price) {
    var a = Math.abs(price);
    if (a >= 1000) return 2;
    if (a >= 1) return 2;
    if (a >= 0.01) return 4;
    return 6;
  }

  function fmtPrice(v, d) {
    if (!isFinite(v)) return '--';
    return v.toFixed(d == null ? digitsFor(v) : d);
  }

  function fmtVol(v) {
    if (!isFinite(v)) return '--';
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
    return v.toFixed(a < 10 ? 2 : 0);
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /** 时间轴标签：按周期切换 HH:MM:SS / HH:MM / MM-DD */
  function fmtAxisTime(ts, intervalMs) {
    var d = new Date(ts);
    if (intervalMs < 60000) return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    if (intervalMs < 86400000) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function fmtClock(ts) {
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  /** 简易可复现随机数（mulberry32） */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Box–Muller 正态分布 */
  function gauss(rand) {
    var u = 0, v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function rgba(hex, alpha) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }

  /* ======================================================================
   * 1 · 数据容器：Series（可增长 typed array）
   * ==================================================================== */

  function Series(capacity) {
    capacity = capacity || 256;
    this.length = 0;
    this._cap = capacity;
    this.t = new Float64Array(capacity);
    this.o = new Float64Array(capacity);
    this.h = new Float64Array(capacity);
    this.l = new Float64Array(capacity);
    this.c = new Float64Array(capacity);
    this.v = new Float64Array(capacity);
    this._growHooks = [];
  }

  Series.prototype.onGrow = function (fn) { this._growHooks.push(fn); return this; };

  Series.prototype._grow = function () {
    var cap = this._cap * 2;
    var keys = ['t', 'o', 'h', 'l', 'c', 'v'];
    for (var i = 0; i < keys.length; i++) {
      var next = new Float64Array(cap);
      next.set(this[keys[i]]);
      this[keys[i]] = next;
    }
    this._cap = cap;
    for (var j = 0; j < this._growHooks.length; j++) this._growHooks[j](this);
  };

  Series.prototype.append = function (bar) {
    if (this.length >= this._cap) this._grow();
    var i = this.length++;
    this.t[i] = bar.t;
    this.o[i] = bar.o;
    this.h[i] = bar.h;
    this.l[i] = bar.l;
    this.c[i] = bar.c;
    this.v[i] = bar.v || 0;
    return i;
  };

  Series.prototype.setLast = function (bar) {
    var i = this.length - 1;
    if (i < 0) return this.append(bar);
    this.t[i] = bar.t;
    this.o[i] = bar.o;
    this.h[i] = bar.h;
    this.l[i] = bar.l;
    this.c[i] = bar.c;
    this.v[i] = bar.v || 0;
    return i;
  };

  Series.prototype.get = function (i) {
    return {
      t: this.t[i], o: this.o[i], h: this.h[i],
      l: this.l[i], c: this.c[i], v: this.v[i]
    };
  };

  Series.prototype.last = function () {
    return this.length ? this.get(this.length - 1) : null;
  };

  Series.prototype.toArray = function (from, to) {
    from = from == null ? 0 : from;
    to = to == null ? this.length - 1 : to;
    var out = [];
    for (var i = from; i <= to && i < this.length; i++) out.push(this.get(i));
    return out;
  };

  /* ======================================================================
   * 2 · 指标：增量维护（MA 用滚动和，EMA 递推），tick 更新只动末位
   * ==================================================================== */

  function IndicatorSet(series, opts) {
    opts = opts || {};
    this.series = series;
    this.maPeriods = (opts.ma || []).slice();
    this.emaPeriods = (opts.ema || []).slice();
    this.ma = {};
    this.ema = {};
    var i, p;
    for (i = 0; i < this.maPeriods.length; i++) {
      p = this.maPeriods[i];
      this.ma[p] = { sum: 0, lastClose: 0, values: new Float64Array(series._cap) };
    }
    for (i = 0; i < this.emaPeriods.length; i++) {
      p = this.emaPeriods[i];
      this.ema[p] = { k: 2 / (p + 1), values: new Float64Array(series._cap) };
    }
    var self = this;
    series.onGrow(function (s) { self._grow(s); });
    // 回填：series 里可能已经有数据（先灌历史再建指标）
    for (var i = 0; i < series.length; i++) this.push(i);
  }

  IndicatorSet.prototype._grow = function (series) {
    for (var key in this.ma) {
      if (!Object.prototype.hasOwnProperty.call(this.ma, key)) continue;
      var m = this.ma[key];
      var nm = new Float64Array(series._cap); nm.set(m.values); m.values = nm;
    }
    for (var key2 in this.ema) {
      if (!Object.prototype.hasOwnProperty.call(this.ema, key2)) continue;
      var e = this.ema[key2];
      var ne = new Float64Array(series._cap); ne.set(e.values); e.values = ne;
    }
  };

  /** 新增一根 K 线后推进指标 */
  IndicatorSet.prototype.push = function (i) {
    var s = this.series, c = s.c[i], p, m, e, prev;
    for (p = 0; p < this.maPeriods.length; p++) {
      m = this.ma[this.maPeriods[p]];
      m.sum += c;
      if (i + 1 > this.maPeriods[p]) m.sum -= s.c[i - this.maPeriods[p]];
      m.lastClose = c;
      m.values[i] = (i + 1 >= this.maPeriods[p]) ? m.sum / this.maPeriods[p] : NaN;
    }
    for (p = 0; p < this.emaPeriods.length; p++) {
      e = this.ema[this.emaPeriods[p]];
      if (i === 0) {
        e.values[i] = c;
      } else {
        prev = e.values[i - 1];
        e.values[i] = prev + e.k * (c - prev);
      }
    }
  };

  /** 末根 K 线被 tick 改写后，只重算末位 */
  IndicatorSet.prototype.updateLast = function (i) {
    var s = this.series, c = s.c[i], p, m, e, prev;
    for (p = 0; p < this.maPeriods.length; p++) {
      m = this.ma[this.maPeriods[p]];
      m.sum += (c - m.lastClose);
      m.lastClose = c;
      m.values[i] = (i + 1 >= this.maPeriods[p]) ? m.sum / this.maPeriods[p] : NaN;
    }
    for (p = 0; p < this.emaPeriods.length; p++) {
      e = this.ema[this.emaPeriods[p]];
      if (i === 0) {
        e.values[i] = c;
      } else {
        prev = e.values[i - 1];
        e.values[i] = prev + e.k * (c - prev);
      }
    }
  };

  IndicatorSet.prototype.maValue = function (period, i) {
    var m = this.ma[period];
    return m ? m.values[i] : NaN;
  };

  IndicatorSet.prototype.emaValue = function (period, i) {
    var e = this.ema[period];
    return e ? e.values[i] : NaN;
  };

  /* ======================================================================
   * 3 · 行情源
   * ==================================================================== */

  function Feed() {
    this._h = {};
    this._paused = false;
    this._running = false;
    this.latency = 0;
  }

  Feed.prototype.on = function (evt, cb) {
    (this._h[evt] || (this._h[evt] = [])).push(cb);
    return this;
  };

  Feed.prototype.emit = function (evt, payload) {
    var arr = this._h[evt];
    if (!arr) return;
    for (var i = 0; i < arr.length; i++) arr[i](payload, this);
  };

  Feed.prototype.pause = function () { this._paused = true; this.emit('status', 'paused'); return this; };
  Feed.prototype.resume = function () { this._paused = false; this.emit('status', 'live'); return this; };
  Feed.prototype.isPaused = function () { return this._paused; };
  Feed.prototype.stop = function () { this._running = false; if (this._timer) { clearInterval(this._timer); this._timer = null; } this.emit('status', 'stopped'); return this; };
  Feed.prototype.start = function () { return this; };

  /* ---- MockFeed：本地模拟行情（可复现），用于演示与压测 ---- */

  function MockFeed(opts) {
    Feed.call(this);
    opts = opts || {};
    this.intervalMs = opts.intervalMs || 1000;
    this.tickMs = opts.tickMs || 120;
    this.seed = opts.seed == null ? 20260115 : opts.seed;
    this.startPrice = opts.startPrice == null ? 128.4 : opts.startPrice;
    this.volatility = opts.volatility == null ? 0.0011 : opts.volatility;
    this.baseVolume = opts.baseVolume == null ? 40 : opts.baseVolume;
    this.price = this.startPrice;
    this._rand = rng(this.seed);
    this._volState = 1;
    this._timer = null;
  }
  MockFeed.prototype = Object.create(Feed.prototype);
  MockFeed.prototype.constructor = MockFeed;

  MockFeed.prototype.start = function () {
    if (this._timer) return this;
    var self = this;
    this._running = true;
    this._timer = setInterval(function () { self._tick(); }, this.tickMs);
    this.emit('status', 'live');
    return this;
  };

  MockFeed.prototype._tick = function () {
    if (this._paused) return;
    var t = Date.now();
    // 波动率聚集：常态缓慢变化，偶发尖峰
    this._volState = clamp(this._volState * 0.94 + 0.06 * (0.7 + 0.6 * Math.abs(gauss(this._rand))), 0.35, 3.2);
    // 每 tick 的波动按 sqrt(dt) 缩放，使其与「每根 K 线」的波动口径一致
    var unit = Math.sqrt(this.tickMs / 1000);
    var sigma = this.volatility * this._volState * unit;
    var shock = 0;
    if (this._rand() < 0.004) shock = gauss(this._rand) * sigma * 9;   // 偶发跳价
    var pct = gauss(this._rand) * sigma + shock;
    this.price = Math.max(0.01, this.price * (1 + pct));
    var v = this.baseVolume * (this.tickMs / 1000) * (0.5 + Math.abs(gauss(this._rand)) * 0.6) * (0.6 + this._volState * 0.5);
    this.latency = Date.now() - t;
    this.emit('tick', { t: t, p: this.price, v: v });
  };

  /** 生成历史 K 线（按周期聚合），末根留空给实时流续写 */
  MockFeed.prototype.history = function (count) {
    count = count || 240;
    var rand = rng(this.seed ^ 0x9e3779b9);
    var iv = this.intervalMs;
    var bucket = Math.floor(Date.now() / iv) * iv;
    var bars = [];
    var p = this.startPrice;
    var t0 = bucket - count * iv;
    for (var i = 0; i < count; i++) {
      var o = p;
      var sig = this.volatility * (0.6 + 0.8 * Math.abs(gauss(rand))) * Math.sqrt(iv / 1000);
      var c = Math.max(0.01, o * (1 + gauss(rand) * sig));
      var wick = Math.abs(gauss(rand)) * sig * 0.7;
      var h = Math.max(o, c) * (1 + wick * 0.6);
      var l = Math.min(o, c) * (1 - wick * 0.6);
      var v = this.baseVolume * (iv / 1000) * (0.6 + Math.abs(gauss(rand)) * 0.8);
      bars.push({ t: t0 + i * iv, o: o, h: h, l: l, c: c, v: v });
      p = c;
    }
    this.price = p;
    this._rand = rand;
    return bars;
  };

  /* ---- WSFeed：WebSocket 行情接入（协议可在 parse 里改） ---- */

  function WSFeed(opts) {
    Feed.call(this);
    opts = opts || {};
    this.url = opts.url;
    this.parse = opts.parse || defaultParse;
    this.retryMs = opts.retryMs == null ? 2000 : opts.retryMs;
    this.maxRetryMs = opts.maxRetryMs == null ? 15000 : opts.maxRetryMs;
    this._ws = null;
    this._retry = 0;
    this._timer = null;
    this._closedByUser = false;
  }
  WSFeed.prototype = Object.create(Feed.prototype);
  WSFeed.prototype.constructor = WSFeed;

  /** 默认协议：接受数组 / 单根 K 线 / tick 格式 */
  function defaultParse(raw) {
    var d = raw;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (e) { return []; }
    }
    if (!d) return [];
    if (Object.prototype.toString.call(d) === '[object Array]') {
      var out = [];
      for (var i = 0; i < d.length; i++) {
        var it = normRecord(d[i]);
        if (it) out.push(it);
      }
      return out;
    }
    var one = normRecord(d);
    return one ? [one] : [];
  }

  function normRecord(o) {
    if (!o || typeof o !== 'object') return null;
    var t = o.t != null ? o.t : (o.time != null ? o.time : (o.ts != null ? o.ts : Date.now()));
    if (o.p != null && o.o == null) {
      // tick 形态
      return { tick: true, t: t, p: o.p, v: o.v || o.volume || 0 };
    }
    var oo = o.o != null ? o.o : (o.open != null ? o.open : null);
    var cc = o.c != null ? o.c : (o.close != null ? o.close : (o.price != null ? o.price : null));
    if (oo == null || cc == null) return null;
    var hh = o.h != null ? o.h : (o.high != null ? o.high : Math.max(oo, cc));
    var ll = o.l != null ? o.l : (o.low != null ? o.low : Math.min(oo, cc));
    return { tick: false, t: t, o: oo, h: hh, l: ll, c: cc, v: o.v || o.volume || 0 };
  }

  WSFeed.prototype.start = function () {
    if (this._ws) return this;
    this._closedByUser = false;
    this._connect();
    return this;
  };

  WSFeed.prototype._connect = function () {
    var self = this;
    if (!this.url) { this.emit('status', 'error'); return; }
    try {
      this._ws = new WebSocket(this.url);
    } catch (e) {
      this.emit('status', 'error');
      this._scheduleRetry();
      return;
    }
    this.emit('status', 'connecting');
    this._ws.onopen = function () { self._retry = 0; self.emit('status', 'live'); };
    this._ws.onclose = function () {
      self._ws = null;
      self.emit('status', 'closed');
      if (!self._closedByUser) self._scheduleRetry();
    };
    this._ws.onerror = function () { self.emit('status', 'error'); };
    this._ws.onmessage = function (ev) {
      var recs;
      try { recs = self.parse(ev.data); } catch (e) { recs = []; }
      if (!recs || !recs.length) return;
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        if (r.tick) self.emit('tick', { t: r.t, p: r.p, v: r.v });
        else self.emit('bar', r);
      }
    };
  };

  WSFeed.prototype._scheduleRetry = function () {
    var self = this;
    if (this._timer) return;
    var wait = Math.min(this.maxRetryMs, this.retryMs * Math.pow(1.6, this._retry++));
    this._timer = setTimeout(function () {
      self._timer = null;
      if (!self._closedByUser) self._connect();
    }, wait);
  };

  WSFeed.prototype.stop = function () {
    this._closedByUser = true;
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (this._ws) { try { this._ws.close(); } catch (e) { /* ignore */ } this._ws = null; }
    this._running = false;
    this.emit('status', 'stopped');
    return this;
  };

  /* ======================================================================
   * 4 · 主题（从 CSS 变量读，保证 CSS 是唯一色源）
   * ==================================================================== */

  var FALLBACK_THEME = {
    bg: '#0f1115', bgTop: '#14161a', bgBottom: '#0f1115',
    grid: '#3b4350', line: '#3d434d', line2: '#5a626e',
    ink: '#f3f0e6', dim: '#a8ab9f', acc: '#FFFA00', accLo: '#c9c400',
    onAcc: '#15171c',
    up: '#ff6b5a', down: '#57d68d', cool: '#63b3ff', ma2: '#63b3ff',
    ma5: '#ffb347', ma10: '#63b3ff', ma20: '#c9a7ff',
    volUp: '#ef6c5b', volDown: '#4fc489', wick: '#cfd2c6',
    cross: '#FFFA00', markerHigh: '#ffb347', markerLow: '#63b3ff', markerTrade: '#FFFA00',
    font: '11px ui-monospace, SFMono-Regular, Menlo, Consolas, "Microsoft YaHei", monospace',
    fontLabel: '11px "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'
  };

  var THEME_VARS = {
    bg: '--mc-k-bg', bgTop: '--mc-k-bg-top', bgBottom: '--mc-k-bg-bottom',
    grid: '--mc-k-grid', line: '--mc-line', line2: '--mc-line-2',
    ink: '--mc-bone', dim: '--mc-dim', acc: '--mc-signal', accLo: '--mc-hazard-lo',
    onAcc: '--mc-on-signal',
    up: '--mc-k-up', down: '--mc-k-down', cool: '--mc-k-ma10', ma2: '--mc-k-ma10',
    ma5: '--mc-k-ma5', ma10: '--mc-k-ma10', ma20: '--mc-k-ma20',
    volUp: '--mc-k-vol-up', volDown: '--mc-k-vol-down', wick: '--mc-k-wick',
    cross: '--mc-k-crosshair',
    markerHigh: '--mc-k-marker-high', markerLow: '--mc-k-marker-low', markerTrade: '--mc-k-marker-trade'
  };

  function resolveTheme(el, overrides) {
    var th = {}, k;
    for (k in FALLBACK_THEME) {
      if (Object.prototype.hasOwnProperty.call(FALLBACK_THEME, k)) th[k] = FALLBACK_THEME[k];
    }
    if (el && global.getComputedStyle) {
      var cs = getComputedStyle(el);
      for (k in THEME_VARS) {
        if (!Object.prototype.hasOwnProperty.call(THEME_VARS, k)) continue;
        var v = cs.getPropertyValue(THEME_VARS[k]);
        if (v && v.trim()) th[k] = v.trim();
      }
    }
    if (overrides) {
      for (k in overrides) {
        if (Object.prototype.hasOwnProperty.call(overrides, k)) th[k] = overrides[k];
      }
    }
    return th;
  }

  /* ======================================================================
   * 5 · Chart：渲染 + 交互
   * ==================================================================== */

  var MIN_SPACING = 1.5;
  var MAX_SPACING = 80;
  var DEFAULT_SPACING = 9;

  function Chart(canvas, options) {
    options = options || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.theme = resolveTheme(canvas.parentNode || canvas, options.themeVars);

    this.series = new Series(options.capacity || 512);
    this.ind = new IndicatorSet(this.series, {
      ma: options.ma || [5, 10, 20],
      ema: options.ema || [12, 26]
    });

    this.intervalMs = options.intervalMs || 1000;
    this.emptyText = options.emptyText || '等待行情数据…';
    this.fmtTime = typeof options.fmtTime === 'function' ? options.fmtTime : null;
    this.markers = [];
    this.state = {
      barSpacing: options.barSpacing || DEFAULT_SPACING,
      offset: 0,          // 0 = 贴右跟随；>0 = 往回看（内容右移）
      follow: true,
      showMA: options.showMA !== false,
      showEMA: !!options.showEMA,
      showVol: options.showVol !== false,
      hoverIndex: -1,
      pointerX: -1,
      pointerY: -1,
      hovering: false
    };

    this.cssW = 0; this.cssH = 0; this.dpr = 1;
    this.layout = { price: { x: 0, y: 0, w: 0, h: 0 }, vol: { x: 0, y: 0, w: 0, h: 0 }, priceX: 0, timeH: 0, axisW: 0 };
    this._scale = null;
    this._dirty = true;
    this._raf = 0;
    this._stats = { fps: 0, renderMs: 0, frames: 0, _acc: 0, _last: now() };
    this._lastPricePulse = 0;
    this._grad = null;
    this._listeners = { render: [], state: [] };
    this._pointers = {};
    this._pinch = null;
    this._bound = [];

    this._bindEvents();
    this.resize();
  }

  /* ---- 公共接口 ---- */

  Chart.prototype.on = function (evt, cb) {
    (this._listeners[evt] || (this._listeners[evt] = [])).push(cb);
    return this;
  };

  Chart.prototype._emit = function (evt, payload) {
    var arr = this._listeners[evt];
    if (!arr) return;
    for (var i = 0; i < arr.length; i++) arr[i](payload, this);
  };

  /** 整表替换 */
  Chart.prototype.setBars = function (bars) {
    this.series = new Series(Math.max(256, (bars && bars.length ? bars.length * 2 : 256)));
    this.ind = new IndicatorSet(this.series, {
      ma: this.ind.maPeriods, ema: this.ind.emaPeriods
    });
    for (var i = 0; i < (bars || []).length; i++) {
      this.series.append(bars[i]);
      this.ind.push(this.series.length - 1);
    }
    this.state.offset = 0;
    this.state.follow = true;
    this.invalidate();
    this._emit('state', this.state);
    return this;
  };

  /** 追加一根已聚合的 K 线（带时序防护：重复 / 乱序都不会污染序列） */
  Chart.prototype.pushBar = function (bar) {
    var s = this.series;
    if (s.length === 0) {
      s.append(bar);
      this.ind.push(0);
      this._afterDataChange();
      return this;
    }
    var li = s.length - 1;
    if (bar.t < s.t[li]) {
      return this;                                   // 乱序 / 过期：丢弃
    }
    if (bar.t === s.t[li]) {
      // 同一根 K 线的重复推送：合并高低价，收盘取新值
      s.h[li] = Math.max(s.h[li], bar.h);
      s.l[li] = Math.min(s.l[li], bar.l);
      s.c[li] = bar.c;
      s.v[li] = bar.v || 0;
      this.ind.updateLast(li);
    } else {
      s.append(bar);
      this.ind.push(s.length - 1);
    }
    this._afterDataChange();
    return this;
  };

  /** tick 驱动：按周期聚合成 K 线，末根原地更新 */
  Chart.prototype.pushTick = function (tick) {
    var iv = this.intervalMs;
    var bucket = Math.floor(tick.t / iv) * iv;
    var s = this.series;
    var price = tick.p;
    var vol = tick.v || 0;

    if (s.length === 0) {
      s.append({ t: bucket, o: price, h: price, l: price, c: price, v: vol });
      this.ind.push(0);
      this._afterDataChange();
      return this;
    }
    var li = s.length - 1;
    if (bucket > s.t[li]) {
      s.append({ t: bucket, o: price, h: price, l: price, c: price, v: vol });
      this.ind.push(s.length - 1);
    } else if (bucket === s.t[li]) {
      s.c[li] = price;
      if (price > s.h[li]) s.h[li] = price;
      if (price < s.l[li]) s.l[li] = price;
      s.v[li] += vol;
      this.ind.updateLast(li);
    } else {
      return this;   // 过期 tick，丢弃
    }
    this._afterDataChange();
    return this;
  };

  Chart.prototype._afterDataChange = function () {
    this._lastPricePulse = now();
    this.invalidate();
  };

  Chart.prototype.invalidate = function () {
    this._dirty = true;
    this._schedule();
  };

  /** 重新从 CSS 变量读取色板（换肤后调用） */
  Chart.prototype.refreshTheme = function () {
    this.theme = resolveTheme(this.canvas.parentNode || this.canvas, null);
    this._grad = null;
    this.invalidate();
    return this;
  };

  Chart.prototype.setInterval = function (ms) {
    this.intervalMs = ms;
    return this;
  };

  Chart.prototype.toggle = function (what, on) {
    var st = this.state;
    if (what === 'ma') st.showMA = on == null ? !st.showMA : !!on;
    else if (what === 'ema') st.showEMA = on == null ? !st.showEMA : !!on;
    else if (what === 'vol') st.showVol = on == null ? !st.showVol : !!on;
    this.invalidate();
    this._emit('state', st);
    return this;
  };

  Chart.prototype.resetView = function () {
    this.state.barSpacing = DEFAULT_SPACING;
    this.state.offset = 0;
    this.state.follow = true;
    this.invalidate();
    this._emit('state', this.state);
    return this;
  };

  Chart.prototype.scrollToLatest = function () {
    this.state.offset = 0;
    this.state.follow = true;
    this.invalidate();
    this._emit('state', this.state);
    return this;
  };

  Chart.prototype.getStats = function () {
    var n = this.series.length;
    var range = this._visibleRange();
    return {
      fps: this._stats.fps,
      renderMs: this._stats.renderMs,
      bars: n,
      visible: Math.max(0, range.to - range.from + 1),
      barSpacing: this.state.barSpacing,
      follow: this.state.follow,
      offset: this.state.offset
    };
  };

  /* ---- 布局 ---- */

  Chart.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    // 不取整：保留小数宽度，保证 backing store 与实际盒宽严格对齐（1px 抖动会让线发虚）
    var w = Math.max(1, rect.width || this.canvas.clientWidth || 600);
    var h = Math.max(1, rect.height || this.canvas.clientHeight || 320);
    var dpr = Math.max(1, Math.min(3, global.devicePixelRatio || 1));
    var changed = (Math.abs(w - this.cssW) > 0.01 || Math.abs(h - this.cssH) > 0.01 || dpr !== this.dpr);
    this.cssW = w; this.cssH = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this._computeLayout();
    this._grad = null;
    if (changed) this.invalidate();
    return this;
  };

  Chart.prototype._computeLayout = function () {
    var W = this.cssW, H = this.cssH;
    var axisW = Math.round(clamp(W * 0.075, 54, 78));
    var timeH = 22;
    var padT = 10, padB = 4;
    var innerH = Math.max(40, H - timeH - padT - padB);
    var volH = this.state.showVol ? Math.round(innerH * 0.22) : 0;
    var gap = this.state.showVol ? 10 : 0;
    var priceH = Math.max(40, innerH - volH - gap);
    var plotW = Math.max(10, W - axisW);
    this.layout = {
      price: { x: 0, y: padT, w: plotW, h: priceH },
      vol: { x: 0, y: padT + priceH + gap, w: plotW, h: volH },
      priceX: plotW,
      timeH: timeH,
      axisW: axisW,
      plotBottom: padT + priceH + gap + volH
    };
    // 把价格轴宽度回写给 DOM：读数条 / 状态灯据此避让，不压刻度
    var host = this.canvas.parentNode;
    if (host && host.style && host.style.setProperty) {
      host.style.setProperty('--klx-axis-w', axisW + 'px');
    }
  };

  Chart.prototype.rightSpacePx = function () {
    return Math.max(6, this.state.barSpacing * 0.7);
  };

  /** 末根 K 线的锚点 X（offset 越大，锚点越靠右 = 看越早的数据） */
  Chart.prototype._anchorX = function () {
    return this.layout.priceX - this.rightSpacePx() + this.state.offset * this.state.barSpacing;
  };

  Chart.prototype.xOfIndex = function (i) {
    var n = this.series.length;
    if (!n) return this.layout.priceX - this.rightSpacePx();
    return this._anchorX() - (n - 1 - i) * this.state.barSpacing;
  };

  /** 返回（可能是小数）索引 */
  Chart.prototype.indexAtX = function (x) {
    var n = this.series.length;
    if (!n) return -1;
    return n - 1 - (this._anchorX() - x) / this.state.barSpacing;
  };

  Chart.prototype._visibleRange = function () {
    var n = this.series.length;
    if (!n) return { from: 0, to: 0 };
    var from = Math.floor(this.indexAtX(0));
    var to = Math.ceil(this.indexAtX(this.layout.priceX));
    return { from: clamp(from, 0, n - 1), to: clamp(to, 0, n - 1) };
  };

  /* ---- 缩放 / 平移 ---- */

  Chart.prototype.zoomAt = function (factor, anchorX) {
    var n = this.series.length;
    if (!n) return;
    var bs0 = this.state.barSpacing;
    var bs1 = clamp(bs0 * factor, MIN_SPACING, MAX_SPACING);
    if (bs1 === bs0) return;
    var idx = this.indexAtX(anchorX == null ? this.layout.priceX * 0.6 : anchorX);
    this.state.barSpacing = bs1;
    var rs = this.rightSpacePx();
    var A = anchorX == null ? this._anchorX() : anchorX + (n - 1 - idx) * bs1;
    var offset = (A - this.layout.priceX + rs) / bs1;
    this.state.offset = clamp(offset, 0, Math.max(0, n - 1));
    this.state.follow = this.state.offset <= 0.0001;
    this.invalidate();
    this._emit('state', this.state);
  };

  Chart.prototype.panBy = function (bars) {
    var n = this.series.length;
    this.state.offset = clamp(this.state.offset + bars, 0, Math.max(0, n - 1));
    this.state.follow = this.state.offset <= 0.0001;
    this.invalidate();
    this._emit('state', this.state);
  };

  /* ---- 渲染循环 ---- */

  Chart.prototype._schedule = function () {
    if (this._raf) return;
    var self = this;
    this._raf = global.requestAnimationFrame(function (ts) {
      self._raf = 0;
      self._frame(ts);
    });
  };

  Chart.prototype._pulseDue = function (ts) {
    if (!this._motionEnabled()) return false;
    if (this.series.length === 0) return false;
    return (ts - this._lastPricePulse) < 2600;
  };

  Chart.prototype._motionEnabled = function () {
    if (global.matchMedia) {
      try {
        if (global.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      } catch (e) { /* ignore */ }
    }
    if (global.document && global.document.body &&
      global.document.body.classList &&
      global.document.body.classList.contains('tbx-motion-off')) return false;
    return true;
  };

  Chart.prototype._frame = function (ts) {
    var pulse = this._pulseDue(ts);
    var want = this._dirty || pulse;
    if (want) {
      // 呼吸光点只需 ~24fps，其余按需
      if (this._dirty || !this._lastPulseRender || (ts - this._lastPulseRender) > 42) {
        var t0 = now();
        this._render(ts);
        this._stats.renderMs = now() - t0;
        this._stats.frames++;
        this._dirty = false;
        if (pulse) this._lastPulseRender = ts;
        this._updateFps(ts);
        this._emit('render', this.getStats());
      }
    }
    if (pulse || this._dirty) this._schedule();
  };

  Chart.prototype._updateFps = function (ts) {
    var s = this._stats;
    s._acc++;
    if (ts - s._last >= 500) {
      s.fps = Math.round(s._acc * 1000 / (ts - s._last));
      s._acc = 0;
      s._last = ts;
    }
  };

  Chart.prototype._priceScale = function (range) {
    var s = this.series, th = this.theme;
    var lo = Infinity, hi = -Infinity, i, v;
    var from = Math.max(0, range.from - 1);
    var to = Math.min(s.length - 1, range.to + 1);
    for (i = from; i <= to; i++) {
      if (s.l[i] < lo) lo = s.l[i];
      if (s.h[i] > hi) hi = s.h[i];
    }
    // 指标线也要落在量程内：按可见区间取极值（只取末根会在往回翻看时把 MA 裁掉）
    if (this.state.showMA) {
      var periods = this.ind.maPeriods;
      for (var p = 0; p < periods.length; p++) {
        for (i = from; i <= to; i++) {
          v = this.ind.maValue(periods[p], i);
          if (!isFinite(v)) continue;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    var pad = (hi - lo) * 0.08;
    if (pad <= 0) pad = Math.abs(hi) * 0.01 + 1e-6;
    return niceScale(lo - pad, hi + pad, 6);
  };

  Chart.prototype._render = function (ts) {
    var ctx = this.ctx, L = this.layout, th = this.theme, st = this.state, s = this.series;
    var dpr = this.dpr, W = this.cssW, H = this.cssH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (!this._grad) {
      var g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, th.bgTop);
      g.addColorStop(1, th.bgBottom);
      this._grad = g;
    }
    ctx.fillStyle = this._grad;
    ctx.fillRect(0, 0, W, H);

    if (s.length === 0) {
      ctx.fillStyle = th.dim;
      ctx.font = th.fontLabel;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.emptyText || '等待行情数据…', W / 2, H / 2);
      ctx.textAlign = 'left';
      return;
    }

    var range = this._visibleRange();
    var scale = this._priceScale(range);
    this._scale = scale;
    var plot = L.price;
    var span = scale.max - scale.min || 1;
    var self = this;
    var bodyW = this._bodyW();
    var bodyWv = bodyW;
    var wickW = Math.max(1, Math.round(dpr) / dpr);   // 影线取整设备像素，避免发虚

    function yOf(p) { return plot.y + plot.h * (1 - (p - scale.min) / span); }

    /* --- 网格 --- */
    ctx.save();
    ctx.fillStyle = th.grid;
    var hair = 1 / dpr;
    var i, y, x;
    for (i = 0; i < scale.ticks.length; i++) {
      y = snap(yOf(scale.ticks[i]), dpr);
      ctx.globalAlpha = 0.16;
      ctx.fillRect(0, y, plot.w, hair);
    }
    ctx.globalAlpha = 0.10;
    var labels = this._timeLabels(range);
    for (i = 0; i < labels.length; i++) {
      x = snap(labels[i].x, dpr);
      ctx.fillRect(x, plot.y, hair, L.plotBottom - plot.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    /* --- 量能（独立分幅，裁剪到量能区） --- */
    if (st.showVol && L.vol.h > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(L.vol.x, L.vol.y, L.vol.w, L.vol.h);
      ctx.clip();
      var vmax = 0, vsum = 0, vcount = 0;
      for (i = range.from; i <= range.to; i++) { if (s.v[i] > vmax) vmax = s.v[i]; vsum += s.v[i]; vcount++; }
      var vmean = vcount ? vsum / vcount : 0;
      // 单根异常尖峰会压扁其它柱：用 √ 标度 + 均值上浮做视觉平衡
      var vref = Math.max(vmax, vmean * 1.6, 1e-9);
      if (vmax > 0) {
        ctx.fillStyle = rgba(th.dim, 0.85);
        ctx.font = th.fontLabel;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('VOL ' + fmtVol(vmax), 6, L.vol.y + 2);
      }
      for (i = range.from; i <= range.to; i++) {
        x = this.xOfIndex(i);
        if (x < -this.state.barSpacing || x > plot.w + this.state.barSpacing) continue;
        var up = s.c[i] >= s.o[i];
        var vh = Math.max(1, Math.sqrt(Math.max(0, s.v[i]) / vref) * (L.vol.h - 14));
        ctx.fillStyle = rgba(up ? (th.volUp || th.up) : (th.volDown || th.down), 0.55);
        ctx.fillRect(
          snap(x - bodyWv / 2, dpr),
          snap(L.vol.y + L.vol.h - vh, dpr),
          bodyWv,
          Math.max(1, snap(vh, dpr))
        );
      }
      ctx.restore();
      ctx.fillStyle = rgba(th.line, 0.9);
      ctx.fillRect(0, snap(L.vol.y + L.vol.h, dpr), plot.w, hair);
      ctx.fillRect(0, snap(L.vol.y - 5, dpr), plot.w, hair);   // 价格区 / 量能区分隔线
    }

    /* --- 价格区：以下全部裁剪到价格分幅，避免 MA / 末价线溢到量能区或时间轴 --- */
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();

    /* --- 实时区渐染（右侧光晕，暗示「还在跳」） --- */
    var lastX = this.xOfIndex(s.length - 1);
    if (lastX < plot.w + this.state.barSpacing * 2) {
      var liveW = Math.min(plot.w - lastX + this.state.barSpacing, plot.w);
      if (liveW > 2) {
        var lg = ctx.createLinearGradient(lastX, 0, plot.w, 0);
        lg.addColorStop(0, rgba(th.acc, 0));
        lg.addColorStop(1, rgba(th.acc, 0.05));
        ctx.fillStyle = lg;
        ctx.fillRect(Math.max(plot.x, lastX), plot.y, liveW, plot.h);
      }
    }

    /* --- K 线 --- */
    for (i = range.from; i <= range.to; i++) {
      x = this.xOfIndex(i);
      if (x < -bodyW || x > plot.w + bodyW) continue;
      var rising = s.c[i] >= s.o[i];
      var col = rising ? th.up : th.down;
      var yH = yOf(s.h[i]), yL = yOf(s.l[i]);
      var yO = yOf(s.o[i]), yC = yOf(s.c[i]);
      var top = Math.min(yO, yC);
      var bh = Math.abs(yC - yO);
      if (bh < 1 / dpr) bh = 1 / dpr;
      ctx.fillStyle = col;
      // 影线
      var wickTop = snap(Math.min(yH, yL), dpr);
      var wickBot = snap(Math.max(yH, yL), dpr);
      ctx.fillRect(snap(x, dpr), wickTop, wickW, Math.max(1, wickBot - wickTop));
      // 实体：高度即 |收-开|，对齐设备像素
      ctx.fillRect(snap(x - bodyW / 2, dpr), snap(top, dpr), bodyW, Math.max(1, snap(bh, dpr)));
    }

    /* --- 末根高亮 --- */
    if (s.length) {
      var lx = this.xOfIndex(s.length - 1);
      if (lx > -bodyW && lx < plot.w + bodyW) {
        ctx.strokeStyle = rgba(th.acc, 0.35);
        ctx.lineWidth = 1;
        ctx.strokeRect(snap(lx - bodyW / 2, dpr) - 1.5, snap(yOf(s.h[s.length - 1]), dpr) - 1.5,
          bodyW + 3, snap(yOf(s.l[s.length - 1]), dpr) - snap(yOf(s.h[s.length - 1]), dpr) + 3);
      }
    }

    /* --- 指标线 --- */
    var MA_COLORS = [th.ma5 || th.acc, th.ma10 || th.ma2, th.ma20 || th.dim];
    function drawLine(period, kind) {
      var values = kind === 'ma' ? self.ind.maPeriods : self.ind.emaPeriods;
      if (values.indexOf(period) < 0) return;
      var slot = values.indexOf(period);
      var col = kind === 'ma' ? (MA_COLORS[slot] || th.dim) : th.cool;
      ctx.strokeStyle = col;
      ctx.lineWidth = kind === 'ma' ? 1.2 : 1;
      ctx.globalAlpha = kind === 'ma' ? 0.92 : 0.7;
      ctx.beginPath();
      var started = false;
      for (var k = range.from; k <= range.to; k++) {
        var val = kind === 'ma' ? self.ind.maValue(period, k) : self.ind.emaValue(period, k);
        if (!isFinite(val)) { started = false; continue; }
        var px = self.xOfIndex(k);
        var py = yOf(val);
        if (!started) { ctx.moveTo(px, py); started = true; }
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (st.showMA) {
      var mas = this.ind.maPeriods.slice();
      for (i = 0; i < mas.length; i++) drawLine(mas[i], 'ma');
    }
    if (st.showEMA) {
      var emas = this.ind.emaPeriods.slice();
      for (i = 0; i < emas.length; i++) drawLine(emas[i], 'ema');
    }


    /* --- TALOS markers（开/平/高/低/关键点） --- */
    if (this.markers && this.markers.length) {
      ctx.font = th.font;
      for (i = 0; i < this.markers.length; i++) {
        var mk = this.markers[i];
        if (!mk) continue;
        var mi = mk.index;
        if (typeof mi !== 'number' || mi < range.from || mi > range.to) continue;
        var mx = self.xOfIndex(mi);
        if (mx < -20 || mx > plot.w + 20) continue;
        var mkind = String(mk.kind || 'open').toLowerCase();
        var mside = String(mk.side || '');
        var below = (mkind === 'low') || ((mkind === 'open' || mkind === 'close') && mside === 'buy');
        var yBase = below ? yOf(s.l[mi]) : yOf(s.h[mi]);
        if (!isFinite(yBase)) continue;
        var mcol = mkind === 'high' ? (th.markerHigh || th.up)
          : mkind === 'low' ? (th.markerLow || th.down)
            : (th.markerTrade || th.acc);
        if (mside === 'buy') mcol = th.up;
        else if (mside === 'sell') mcol = th.down;
        var dirY = below ? 1 : -1;
        var ty = yBase + dirY * 7;
        ctx.fillStyle = mcol;
        ctx.strokeStyle = mcol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mx, ty);
        ctx.lineTo(mx - 4, ty + dirY * 7);
        ctx.lineTo(mx + 4, ty + dirY * 7);
        ctx.closePath();
        ctx.fill();
        var mlab = mk.label || '';
        if (mlab) {
          var labY = clamp(ty + dirY * 17, plot.y + 8, plot.y + plot.h - 8);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = mcol;
          ctx.fillText(String(mlab).slice(0, 6), clamp(mx, 14, plot.w - 14), labY);
        }
      }
    }

    /* --- 末价线 + 标签 --- */
    var lastClose = s.c[s.length - 1];
    var ly = snap(yOf(lastClose), dpr);
    ctx.save();
    ctx.strokeStyle = rgba(th.acc, 0.55);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, ly + 0.5);
    ctx.lineTo(plot.w, ly + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    var digits = digitsFor(lastClose);
    var tagTxt = fmtPrice(lastClose, digits);
    ctx.font = th.font;
    var tagH = 16;
    var tagY = clamp(ly - tagH / 2, 0, H - tagH);
    var tagX = plot.w + 1;
    var tagW = L.axisW - 2;

    /* --- 呼吸光点 --- */
    var pulseAge = (ts || now()) - this._lastPricePulse;
    if (this._motionEnabled() && pulseAge < 2600) {
      var phase = (pulseAge % 1600) / 1600;
      var pr = 3 + phase * 9;
      ctx.strokeStyle = rgba(th.acc, 0.5 * (1 - phase));
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(snap(this.xOfIndex(s.length - 1), dpr), ly, pr, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();   // 结束价格分幅裁剪

    /* --- 末价价签（画在价格轴上，不受裁剪影响） --- */
    ctx.fillStyle = th.acc;
    ctx.fillRect(tagX, tagY, tagW, tagH);
    ctx.fillStyle = th.onAcc || '#15171c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagTxt, tagX + tagW / 2, tagY + tagH / 2 + 0.5);

    /* --- 价格轴刻度 --- */
    ctx.font = th.font;
    ctx.fillStyle = th.dim;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (i = 0; i < scale.ticks.length; i++) {
      y = yOf(scale.ticks[i]);
      if (y < plot.y - 2 || y > plot.y + plot.h + 2) continue;
      ctx.fillText(fmtPrice(scale.ticks[i], digits), plot.w + 6, y);
    }

    /* --- 时间轴 --- */
    var tlabels = this._timeLabels(range);
    ctx.fillStyle = th.dim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (i = 0; i < tlabels.length; i++) {
      if (tlabels[i].x < 24 || tlabels[i].x > plot.w - 24) continue;
      ctx.fillText(tlabels[i].text, tlabels[i].x, H - L.timeH + 5);
    }

    /* --- 悬停高亮 + 十字线 --- */
    if (st.hovering && st.hoverIndex >= 0 && st.hoverIndex < s.length) {
      var hx = snap(this.xOfIndex(st.hoverIndex), dpr);
      ctx.fillStyle = rgba(th.ink, 0.035);
      ctx.fillRect(hx - bodyW / 2, plot.y, bodyW, L.plotBottom - plot.y);

      ctx.save();
      ctx.strokeStyle = rgba(th.acc, 0.5);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx + 0.5, plot.y);
      ctx.lineTo(hx + 0.5, L.plotBottom);
      ctx.stroke();
      var hy = snap(clamp(st.pointerY, plot.y, plot.y + plot.h), dpr);
      ctx.beginPath();
      ctx.moveTo(0, hy + 0.5);
      ctx.lineTo(plot.w, hy + 0.5);
      ctx.stroke();
      ctx.restore();

      // 价格轴标签
      var pv = scale.min + span * (1 - (hy - plot.y) / plot.h);
      var ptxt = fmtPrice(pv, digits);
      ctx.font = th.font;
      var pw = ctx.measureText(ptxt).width + 8;
      ctx.fillStyle = th.line2;
      ctx.fillRect(plot.w + 1, hy - 8, Math.min(pw, L.axisW - 2), 16);
      ctx.fillStyle = th.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ptxt, plot.w + (L.axisW - 1) / 2, hy + 0.5);

      // 时间轴标签
      var tt = this.fmtTime ? this.fmtTime(s.t[st.hoverIndex], this.intervalMs) : fmtAxisTime(s.t[st.hoverIndex], this.intervalMs);
      ctx.font = th.font;
      var tw = ctx.measureText(tt).width + 10;
      ctx.fillStyle = th.line2;
      ctx.fillRect(clamp(hx - tw / 2, 0, plot.w - tw), H - L.timeH + 1, tw, 15);
      ctx.fillStyle = th.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tt, clamp(hx - tw / 2, 0, plot.w - tw) + tw / 2, H - L.timeH + 8.5);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  };

  Chart.prototype._bodyW = function () {
    var bs = this.state.barSpacing;
    return Math.max(1, Math.round(bs * 0.68));
  };

  Chart.prototype._timeLabels = function (range) {
    var out = [];
    var bs = this.state.barSpacing;
    var stepBars = Math.max(1, Math.ceil(78 / bs));
    var start = Math.floor(range.from / stepBars) * stepBars;
    var i;
    for (i = start; i <= range.to; i += stepBars) {
      if (i < 0 || i >= this.series.length) continue;
      out.push({ x: this.xOfIndex(i), text: this.fmtTime ? this.fmtTime(this.series.t[i], this.intervalMs) : fmtAxisTime(this.series.t[i], this.intervalMs) });
    }
    return out;
  };

  /* ---- 交互 ---- */

  Chart.prototype._bindEvents = function () {
    var self = this;
    var canvas = this.canvas;

    function onDown(e) {
      canvas.focus && canvas.focus();
      var p = self._toLocal(e);
      self._pointers[e.pointerId] = p;
      if (self._pointerCount() >= 2) {
        self._pinch = self._pinchState();
        self._dragging = false;
      } else {
        self._dragging = true;
        self._dragStartX = p.x;
        self._dragStartOffset = self.state.offset;
        self._moved = false;
      }
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
      e.preventDefault();
    }

    function onMove(e) {
      var p = self._toLocal(e);
      if (self._pointers[e.pointerId]) self._pointers[e.pointerId] = p;

      if (self._pinch && self._pointerCount() >= 2) {
        var st2 = self._pinchState();
        // 双指张开 = 放大（指距变大 → 每根 K 线占的像素变多）
        if (self._pinch.dist > 0) {
          self.zoomAt(st2.dist / self._pinch.dist, st2.mid);
        }
        self._pinch = st2;
        return;
      }

      if (self._dragging) {
        var dx = p.x - self._dragStartX;
        if (Math.abs(dx) > 3) self._moved = true;
        var bs = self.state.barSpacing || 1;
        self.state.offset = clamp(self._dragStartOffset + dx / bs, 0, Math.max(0, self.series.length - 1));
        self.state.follow = self.state.offset <= 0.0001;
        self.invalidate();
        self._emit('state', self.state);
        return;
      }

      self.state.pointerX = p.x;
      self.state.pointerY = p.y;
      self.state.hovering = true;
      var idx = Math.round(self.indexAtX(p.x));
      self.state.hoverIndex = (idx >= 0 && idx < self.series.length) ? idx : -1;
      self.invalidate();
    }

    function onUp(e) {
      delete self._pointers[e.pointerId];
      if (self._pointerCount() < 2) self._pinch = null;
      if (self._pointerCount() === 0) {
        self._dragging = false;
        if (!self._moved) { /* 单击：保持十字线 */ }
      }
    }

    function onLeave() {
      self.state.hovering = false;
      self.state.hoverIndex = -1;
      self.invalidate();
    }

    function onWheel(e) {
      e.preventDefault();
      var p = self._toLocal(e);
      var factor = e.deltaY > 0 ? 1 / 1.14 : 1.14;
      self.zoomAt(factor, p.x);
    }

    function onDblClick() { self.resetView(); }

    function onKey(e) {
      var k = e.key;
      if (k === 'ArrowLeft') { self.panBy(e.shiftKey ? 10 : 1); e.preventDefault(); }
      else if (k === 'ArrowRight') { self.panBy(e.shiftKey ? -10 : -1); e.preventDefault(); }
      else if (k === '+' || k === '=') { self.zoomAt(1.2, self.layout.priceX * 0.6); e.preventDefault(); }
      else if (k === '-' || k === '_') { self.zoomAt(1 / 1.2, self.layout.priceX * 0.6); e.preventDefault(); }
      else if (k === '0') { self.resetView(); e.preventDefault(); }
      else if (k === 'Escape') { onLeave(); e.preventDefault(); }
      else if (k === 'End') { self.scrollToLatest(); e.preventDefault(); }
    }

    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('keydown', onKey);
    canvas.setAttribute('tabindex', '0');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '实时 K 线图，方向键平移，加减号缩放，0 键复位');

    this._bound = [
      ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp],
      ['pointercancel', onUp], ['pointerleave', onLeave], ['wheel', onWheel],
      ['dblclick', onDblClick], ['keydown', onKey]
    ];

    if (global.ResizeObserver) {
      var ro = new global.ResizeObserver(function () { self.resize(); });
      ro.observe(canvas);
      this._ro = ro;
    } else {
      this._onWinResize = function () { self.resize(); };
      global.addEventListener('resize', this._onWinResize);
    }
  };

  Chart.prototype._pointerCount = function () {
    var n = 0;
    for (var k in this._pointers) {
      if (Object.prototype.hasOwnProperty.call(this._pointers, k)) n++;
    }
    return n;
  };

  Chart.prototype._pinchState = function () {
    var ids = [];
    for (var k in this._pointers) {
      if (Object.prototype.hasOwnProperty.call(this._pointers, k)) ids.push(this._pointers[k]);
    }
    if (ids.length < 2) return { dist: 0, mid: 0 };
    var dx = ids[0].x - ids[1].x, dy = ids[0].y - ids[1].y;
    return {
      dist: Math.max(1, Math.sqrt(dx * dx + dy * dy)),
      mid: (ids[0].x + ids[1].x) / 2
    };
  };

  Chart.prototype._toLocal = function (e) {
    var rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  Chart.prototype.setMarkers = function (list) {
    this.markers = Array.isArray(list) ? list : [];
    this.invalidate();
    return this;
  };

  Chart.prototype.pulse = function () {
    this._lastPricePulse = now();
    this.invalidate();
    return true;
  };

  Chart.prototype.destroy = function () {
    var canvas = this.canvas;
    for (var i = 0; i < this._bound.length; i++) {
      canvas.removeEventListener(this._bound[i][0], this._bound[i][1]);
    }
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._onWinResize) { global.removeEventListener('resize', this._onWinResize); }
    if (this._raf) { global.cancelAnimationFrame(this._raf); this._raf = 0; }
  };

  /* ======================================================================
   * 6 · Panel：把引擎装成一整套可用界面（工具条 + 图 + 读数 + 状态栏）
   * ==================================================================== */

  var TIMEFRAMES = [
    { label: '1s', ms: 1000 },
    { label: '5s', ms: 5000 },
    { label: '15s', ms: 15000 },
    { label: '1m', ms: 60000 },
    { label: '5m', ms: 300000 }
  ];

  function createPanel(container, options) {
    options = options || {};
    container = typeof container === 'string' ? global.document.querySelector(container) : container;
    if (!container) throw new Error('KlineEngine.createPanel: 找不到容器');

    var theme = options.theme || 'tbx';
    var symbol = options.symbol || 'TUL-3 · 龙门期货 / 现货';
    var feed = options.feed || new MockFeed({ intervalMs: options.intervalMs || 1000 });

    container.classList.add('klx');
    container.setAttribute('data-theme', theme);
    container.innerHTML = '' +
      '<div class="klx-bar">' +
        '<div class="klx-bar__grp" data-role="tf"></div>' +
        '<div class="klx-bar__grp" data-role="ind"></div>' +
        '<div class="klx-bar__sp"></div>' +
        '<div class="klx-bar__grp" data-role="act"></div>' +
      '</div>' +
      '<div class="klx-stage">' +
        '<canvas class="klx-canvas"></canvas>' +
        '<div class="klx-readout" data-role="readout"></div>' +
        '<div class="klx-live" data-role="live"><i></i><span>实时</span></div>' +
        '<button type="button" class="klx-follow" data-role="follow">回到最新</button>' +
      '</div>' +
      '<div class="klx-status" data-role="status"></div>';

    var canvas = container.querySelector('.klx-canvas');
    var readout = container.querySelector('[data-role="readout"]');
    var statusEl = container.querySelector('[data-role="status"]');
    var liveEl = container.querySelector('[data-role="live"]');
    var followBtn = container.querySelector('[data-role="follow"]');

    var chart = new Chart(canvas, {
      intervalMs: feed.intervalMs || 1000,
      barSpacing: options.barSpacing || DEFAULT_SPACING,
      showMA: options.showMA !== false,
      showEMA: !!options.showEMA,
      showVol: options.showVol !== false,
      themeVars: options.themeVars
    });

    /* --- 工具条 --- */
    var tfGrp = container.querySelector('[data-role="tf"]');
    var indGrp = container.querySelector('[data-role="ind"]');
    var actGrp = container.querySelector('[data-role="act"]');
    var tfButtons = [];

    function mkBtn(text, cls, onClick) {
      var b = global.document.createElement('button');
      b.type = 'button';
      b.className = 'klx-btn' + (cls ? ' ' + cls : '');
      b.textContent = text;
      b.addEventListener('click', onClick);
      return b;
    }

    TIMEFRAMES.forEach(function (tf) {
      var b = mkBtn(tf.label, 'klx-btn--tf', function () {
        setIntervalMs(tf.ms);
      });
      b.dataset.ms = String(tf.ms);
      tfButtons.push(b);
      tfGrp.appendChild(b);
    });

    var maBtn = mkBtn('MA', 'klx-btn--toggle is-on', function () {
      var on = !chart.state.showMA;
      chart.toggle('ma', on);
      maBtn.classList.toggle('is-on', on);
    });
    var emaBtn = mkBtn('EMA', 'klx-btn--toggle', function () {
      var on = !chart.state.showEMA;
      chart.toggle('ema', on);
      emaBtn.classList.toggle('is-on', on);
    });
    var volBtn = mkBtn('量能', 'klx-btn--toggle is-on', function () {
      var on = !chart.state.showVol;
      chart.toggle('vol', on);
      volBtn.classList.toggle('is-on', on);
      chart.resize();
    });
    indGrp.appendChild(maBtn);
    indGrp.appendChild(emaBtn);
    indGrp.appendChild(volBtn);

    var pauseBtn = mkBtn('暂停', 'klx-btn--act', function () {
      togglePause();
    });
    var latestBtn = mkBtn('最新', 'klx-btn--act', function () {
      chart.scrollToLatest();
    });
    var resetBtn = mkBtn('复位', 'klx-btn--act', function () {
      chart.resetView();
    });
    actGrp.appendChild(pauseBtn);
    actGrp.appendChild(latestBtn);
    actGrp.appendChild(resetBtn);

    function setIntervalMs(ms) {
      feed.intervalMs = ms;
      chart.setInterval(ms);
      if (feed.history) {
        // 历史长度按「尽量铺满一小时、但不超 400 根」取
        var count = Math.min(400, Math.max(120, Math.floor(3600 * 1000 / ms)));
        chart.setBars(feed.history(count));
      }
      tfButtons.forEach(function (b) {
        b.classList.toggle('is-on', Number(b.dataset.ms) === ms);
      });
    }

    function togglePause() {
      if (feed.isPaused()) {
        feed.resume();
        pauseBtn.textContent = '暂停';
        liveEl.setAttribute('data-state', 'live');
      } else {
        feed.pause();
        pauseBtn.textContent = '继续';
        liveEl.setAttribute('data-state', 'paused');
      }
    }

    followBtn.addEventListener('click', function () {
      chart.scrollToLatest();
    });

    chart.on('state', function (st) {
      followBtn.classList.toggle('is-on', !st.follow);
      followBtn.style.display = st.follow ? 'none' : '';
      paintReadout();          // 指标开关 / 缩放后读数立刻更新，不等下一帧
    });

    /* --- 数据接入 --- */
    feed.on('tick', function (tick) {
      chart.pushTick(tick);
    });
    feed.on('bar', function (bar) {
      chart.pushBar(bar);
    });
    feed.on('status', function (s) {
      liveEl.setAttribute('data-state', s === 'paused' ? 'paused' : (s === 'live' ? 'live' : 'idle'));
    });

    /* --- 读数与状态栏 --- */
    var lastReadout = '';
    function paintStatus(st) {
      var tf = TIMEFRAMES.filter(function (t) { return t.ms === chart.intervalMs; })[0];
      statusEl.innerHTML =
        '<span>' + (tf ? tf.label : (chart.intervalMs / 1000) + 's') + ' · ' + chart.state.barSpacing.toFixed(1) + 'px/K</span>' +
        '<span>K线 ' + st.bars + '</span>' +
        '<span>可见 ' + st.visible + '</span>' +
        '<span>渲染 ' + st.renderMs.toFixed(1) + 'ms</span>' +
        '<span>' + (st.fps ? st.fps : '—') + ' fps</span>' +
        '<span data-role="lat">延迟 ' + (feed.latency || 0) + 'ms</span>' +
        '<span data-role="conn">链路 ' + (feed.constructor.name === 'WSFeed' ? 'WS' : 'SIM') + '</span>';
    }
    function paintReadout() {
      var s = chart.series;
      if (!s.length) { readout.innerHTML = ''; return; }
      var idx = chart.state.hoverIndex >= 0 ? chart.state.hoverIndex : s.length - 1;
      var b = s.get(idx);
      var prev = idx > 0 ? s.c[idx - 1] : b.o;
      var chg = b.c - prev;
      var pct = prev ? (chg / prev) * 100 : 0;
      var cls = chg > 0 ? 'up' : (chg < 0 ? 'down' : 'flat');
      var html = '<span class="klx-readout__sym">' + symbol + '</span>';
      html += '<span class="klx-readout__tf">' + (chart.fmtTime ? chart.fmtTime(b.t, chart.intervalMs) : fmtAxisTime(b.t, chart.intervalMs)) + '</span>';
      html += '<span class="klx-readout__row">';
      html += '<i>开</i><b>' + fmtPrice(b.o) + '</b>';
      html += '<i>高</i><b>' + fmtPrice(b.h) + '</b>';
      html += '<i>低</i><b>' + fmtPrice(b.l) + '</b>';
      html += '<i>收</i><b class="' + cls + '">' + fmtPrice(b.c) + '</b>';
      html += '<i>量</i><b>' + fmtVol(b.v) + '</b>';
      html += '</span>';
      html += '<span class="klx-readout__chg ' + cls + '">' + (chg >= 0 ? '+' : '') + fmtPrice(chg, digitsFor(b.c)) +
        ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%)</span>';
      if (chart.state.showMA) {
        var parts = [];
        for (var i = 0; i < chart.ind.maPeriods.length; i++) {
          var p = chart.ind.maPeriods[i];
          var v = chart.ind.maValue(p, idx);
          var slot = i % 3;   // 0 黄 / 1 冷蓝 / 2 灰，与图上的线色一致
          parts.push('<i>MA' + p + '</i><b style="color:var(--klx-' +
            (slot === 0 ? 'acc' : slot === 1 ? 'ma2' : 'dim') + ')">' +
            (isFinite(v) ? fmtPrice(v) : '--') + '</b>');
        }
        html += '<span class="klx-readout__ind">' + parts.join('') + '</span>';
      }
      if (chart.state.showEMA) {
        var parts2 = [];
        for (var j = 0; j < chart.ind.emaPeriods.length; j++) {
          var p2 = chart.ind.emaPeriods[j];
          var v2 = chart.ind.emaValue(p2, idx);
          parts2.push('<i>EMA' + p2 + '</i><b>' + (isFinite(v2) ? fmtPrice(v2) : '--') + '</b>');
        }
        html += '<span class="klx-readout__ind klx-readout__ind--ema">' + parts2.join('') + '</span>';
      }
      if (html !== lastReadout) { readout.innerHTML = html; lastReadout = html; }
    }

    chart.on('render', function (st) {
      paintReadout();
      paintStatus(st);
    });
    chart.on('state', function () {
      paintStatus(chart.getStats());
    });

    /* --- 启动 --- */
    tfButtons.forEach(function (b) {
      b.classList.toggle('is-on', Number(b.dataset.ms) === chart.intervalMs);
    });
    if (feed.history) {
      chart.setBars(feed.history(options.history || 240));
    }
    paintStatus(chart.getStats());   // 首帧就给出状态栏，不等第一次 rAF
    paintReadout();
    if (options.autoStart !== false && feed.start) feed.start();

    return {
      chart: chart,
      feed: feed,
      container: container,
      pushTick: function (t) { chart.pushTick(t); },
      pushBar: function (b) { chart.pushBar(b); },
      setIntervalMs: setIntervalMs,
      togglePause: togglePause,
      destroy: function () {
        if (feed.stop) feed.stop();
        chart.destroy();
        container.innerHTML = '';
        container.classList.remove('klx');
      }
    };
  }

  /* ======================================================================
   * 7 · 导出
   * ==================================================================== */

  var _api = {
    version: '1.0.0',
    Series: Series,
    IndicatorSet: IndicatorSet,
    Feed: Feed,
    MockFeed: MockFeed,
    WSFeed: WSFeed,
    Chart: Chart,
    createPanel: createPanel,
    util: {
      clamp: clamp, niceScale: niceScale, niceStep: niceStep,
      fmtPrice: fmtPrice, fmtVol: fmtVol, fmtAxisTime: fmtAxisTime, rng: rng
    },
    DEFAULT_SPACING: DEFAULT_SPACING,
    MIN_SPACING: MIN_SPACING,
    MAX_SPACING: MAX_SPACING
  };
  global.KlineEngine = _api;
  if (typeof module !== 'undefined' && module.exports) module.exports = _api;
})(typeof window !== 'undefined' ? window : globalThis);
