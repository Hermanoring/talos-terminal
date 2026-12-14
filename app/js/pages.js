/* MARGIN CALL · TALOS — 13 页渲染器
 * 0.1.0-exp · 契约：docs/endfield-arch.md §2 / §5 / §7
 * 导出：
 *   window.MCPages[id] = { render(S,u), patch(S,u,root), mount(S,u,root) }
 *   window.MCPages.preview(S,u)   —— 交易台输入变化时的即时预览
 *   window.MCPages.actions        —— data-act 扩展动作表（{toast,kind,refresh,open} 控制刷新/弹窗）
 * 约束：确定性（无 Math.random / Date.now）、金额 CR、千分位、文本一律 u.esc、
 *       只用 mc-theme.css 既有类名（禁止内联 style）
 */
(function (global) {
  'use strict';

  var doc = global.document;

  /* ── 桥接助手 ─────────────────────────────────────────────────────── */

  function MC() { return global.MC || null; }

  /* 引擎的「活」状态：动作里必须改它，改 MC.state() 的副本无效 */
  function live() {
    var M = MC();
    return (M && M.engine && typeof M.engine.get === 'function') ? M.engine.get() : null;
  }

  function sk() { return (global.MCUI && global.MCUI.keep) || {}; }

  function day(S) { return (S && S.clock && Number(S.clock.day)) || 1; }

  function quote(S, sym) {
    var M = MC();
    if (!M || !M.market || !sym) return null;
    try { return M.market.quote(S, sym); } catch (e) { return null; }
  }

  function instDef(S, sym) {
    var M = MC();
    if (M && M.market && M.market.find) return M.market.find(S, sym);
    var a = (S && S.instruments) || [];
    for (var i = 0; i < a.length; i++) if (a[i].sym === sym) return a[i];
    return null;
  }

  function quotesOf(S, kind) {
    var M = MC();
    if (!M || !M.market) return [];
    try {
      return kind && kind !== 'all' ? M.market.quotes(S, { kind: kind }) : M.market.quotes(S, {});
    } catch (e) { return []; }
  }

  function tenor(ms) { return ms || {}; }

  function margin(S) {
    var M = MC();
    if (!M || !M.finance || !M.finance.marginSnapshot) return {};
    try { return M.finance.marginSnapshot(S) || {}; } catch (e) { return {}; }
  }

  /* 涨跌着色：正=红（涨红），负=绿（跌绿），由主题 mc-up / mc-dn 语义承载 */
  function colored(u, v, txt) {
    return '<span class="' + u.cls(v) + '">' + txt + '</span>';
  }

  function signedPct(u, v, dp) {
    if (v === null || v === undefined || !isFinite(Number(v))) return '—';
    return (Number(v) > 0 ? '+' : '') + u.num(v, dp == null ? 2 : dp) + '%';
  }

  /* 分段控件（自建，避免依赖 ui.seg 的取值语义） */
  function segs(items, active, act, key) {
    var h = '<div class="mc-seg">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      h += '<button class="mc-seg__btn' + (String(it[0]) === String(active) ? ' on' : '') +
        '" type="button" data-act="' + act + '" data-' + key + '="' + it[0] + '">' +
        it[1] + '</button>';
    }
    return h + '</div>';
  }

  function meterLine(u, label, value, p, kind) {
    return u.meterRow(label, value, p, kind);
  }

  /* 趋势序列 → 折线数值（{day,equity} 或数字都吃） */
  function trendVals(S, cap) {
    var t = (S && S.stats && S.stats.trend) || [];
    var out = [];
    for (var i = 0; i < t.length; i++) {
      var x = t[i];
      var v = (typeof x === 'number') ? x : Number(x && (x.equity != null ? x.equity : x.value));
      if (isFinite(v)) out.push(v);
    }
    // 不再用 [startCash, equity] 补成两个相同的点 —— 那会画出一条贴底平线（看起来像报错）。
    // 少于 2 个点时由 u.spark 走空态：画布中央写「D001 · 推进一天后生成曲线」。
    var k = cap || 90;
    return out.length > k ? out.slice(out.length - k) : out;
  }

  /* 十二分点：0–100 之间的比例 */
  function pctOf(v, total) {
    var t = Number(total) || 0;
    if (t <= 0) return 0;
    return Math.max(0, Math.min(100, (Number(v) || 0) / t * 100));
  }

  /* ── 01 总览 ──────────────────────────────────────────────────────── */

  var overview = {
    render: function (S, u) {
      var ms = margin(S);
      var eq = Number(ms.equity != null ? ms.equity : S.equity) || 0;
      var risk = S.risk || {};
      var pos = S.positions || [];
      var sc = S.score || {};
      var h = '';

      h += u.strip([
        ['净值 NET WORTH', u.num(eq, 2), 'CR', null],
        ['现金 CASH', u.num(S.cash, 2), 'CR', null],
        ['可用保证金', u.num(ms.marginAvail, 2), 'CR', 'ok'],
        ['保证金占用', u.ratioText(eq > 0 ? (Number(ms.marginUsed) || 0) / eq * 100 : (Number(ms.marginUsed) > 0 ? null : 0)), u.num(ms.marginUsed, 0) + ' CR', null],
        ['持仓', u.num(pos.length, 0), u.num(ms.gross, 0) + ' CR 敞口', null],
        ['评级', String(sc.grade || sc.rating || '—'), String(sc.title || ''), 'hazard']
      ]);

      if (risk.call) {
        /* 截止时间一律从绝对 tick 折算成墙钟（引擎只写 deadlineTick，没有 deadlineDay/Hour） */
        h += u.hazard('追加保证金 · 缺口 ' + u.num(risk.call.deficit, 0) + ' CR · 截止 ' +
          u.tickStr(risk.call.deadlineTick));
      } else if (risk.calls && risk.calls.length) {
        h += u.hazard('历史追保 ' + u.num(risk.calls.length, 0) + ' 次 · 强平 ' + u.num(risk.liquidations, 0) + ' 次');
      }

      h += u.card('净值曲线', u.spark('ov-eq', trendVals(S, 90), Number(S.equity) >= (Number(S.meta && S.meta.startCash) || 0) ? 'up' : 'dn', 'D' + u.pad(day(S), 3) + ' · 推进一天后生成曲线'), {
        no: '01',
        sub: 'D001 — D' + u.pad(day(S), 3),
        act: u.btn('风控', 'data-act="go" data-page="risk"', 'ghost')
      });

      var rows = '';
      for (var i = 0; i < pos.length && i < 6; i++) {
        var p = pos[i];
        var pv = Number(p.unrealized) || 0;
        rows += '<tr><td class="mc-code">' + u.esc(p.sym) + '</td>' +
          '<td class="mc-n">' + u.num(p.qty, 0) + '</td>' +
          '<td class="mc-n">' + u.num(p.avgCost, 2) + '</td>' +
          '<td class="mc-n">' + u.num(p.mark, 2) + '</td>' +
          '<td class="mc-n">' + colored(u, pv, u.signedCr(pv, 2)) + '</td>' +
          '<td class="mc-n">' + colored(u, p.unrealizedPct, signedPct(u, p.unrealizedPct, 2)) + '</td></tr>';
      }
      h += u.card('持仓概览', u.tbl(
        ['代码', { t: '数量', n: true }, { t: '均价', n: true }, { t: '现价', n: true },
          { t: '浮盈', n: true }, { t: '浮盈率', n: true }], rows,
        { emptyT: '暂无持仓', emptyH: '到交易台建第一笔仓位', dense: true }),
        { no: '02', act: u.btn('全部', 'data-act="go" data-page="positions"', 'ghost') });

      var feed = [];
      try { feed = MC().news ? MC().news(4) : []; } catch (e) { feed = []; }
      var fh = '';
      for (var j = 0; j < feed.length; j++) {
        var n = feed[j];
        fh += '<div class="mc-log__ln"><span class="mc-log__t">' + u.dayStr(n.day) + '</span>' +
          '<span class="mc-log__p">' + u.esc(kindLabel(n.kind)) + '</span>' +
          '<span class="mc-log__tx"><b>' + u.esc(n.title) + '</b> ' +
          '<span class="mc-dim mc-fs-11">' + u.esc(n.body) + '</span></span></div>';
      }
      h += u.card('今日要闻', fh ? '<div class="mc-log">' + fh + '</div>' : u.empty('今日无新闻', '推进一天试试'),
        { no: '03', act: u.btn('消息中心', 'data-act="openmsg"', 'ghost') });

      h += u.card('轨道交易所 · TALOS-II', u.cg('assets/cg/act1-open.webp', '第 1 幕 · 开盘', 'CG 01'), {
        no: '04', sub: u.version()
      });

      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  var KIND_CN = {
    macro: '宏观', company: '公司', market: '行情', rumor: '传闻',
    regulation: '监管', supply: '供应链', contract: '合约'
  };
  function kindLabel(k) { return KIND_CN[k] || String(k || '—'); }

  /* ── 02 行情 ──────────────────────────────────────────────────────── */

  var KINDS = [['all', '全部'], ['stock', '股票'], ['commodity', '商品'], ['crypto', '加密'],
    ['bond', '债券'], ['fx', '外汇'], ['index', '指数']];

  /* ── v0.2 行情数据兼容层：K 线 / 盘口 / 逐笔（引擎未就绪时返回空态） ── */

  var TF_DEFS = [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h'], ['1D', '1D']];
  var TF_OK = { '1m': 1, '5m': 1, '15m': 1, '1h': 1, '1D': 1 };
  var BOOK_LEVELS = 30;        /* 市场页每边档数（30×2=60 档） */
  var BOOK_LEVELS_TRADE = 10;  /* 交易台紧凑盘口：每边 10 档 */
  var CHART_LIMIT = 120;
  var CHART_WINDOW = 60;       /* v0.3：自适应/全幅 切换时窗口固定 60 根，全幅按全部 bars 取范围 */
  var marketChart = null;
  var tradeChart = null;
  var flashTimer = null;
  var rowTimer = null;

  function prefersReduced() {
    try { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (e) { return false; }
  }

  function scaleNow() { return sk().mkScale === 'wide' ? 'wide' : 'auto'; }

  /* 玩家开/平仓 markers（按当 bar 对齐：t = 订单创建 tick） */
  function markersOf(S, sym) {
    var out = [];
    var orders = (S && S.orders) || [];
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      if (!o || o.sym !== sym) continue;
      if (!(Number(o.filled) > 0)) continue;
      var isClose = o.reason === '平仓' || String(o.id || '').charAt(0) === 'c';
      var px = Number(o.avgFill);
      if (!isFinite(px) || px <= 0) continue;
      out.push({
        t: Number(o.createdAtTick) || 0, price: px,
        kind: isClose ? 'close' : 'open',
        side: o.side === 'sell' ? 'sell' : 'buy',
        label: isClose ? '平' : '开'
      });
    }
    if (out.length > 24) out = out.slice(out.length - 24);
    return out;
  }

  function chartOpts(S, sym, tf, legendEl) {
    var kb = barsOf(S, sym, tf, CHART_LIMIT);
    return {
      bars: kb.bars, tf: tf, ma: [5, 10, 20], volume: true, legend: true, amount: true,
      scale: scaleNow(), window: CHART_WINDOW, markers: markersOf(S, sym), animate: true,
      info: legendEl, empty: '暂无行情 · 推进一分钟生成'
    };
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function snap() {
    var M = MC();
    if (M && typeof M.state === 'function') {
      try { return M.state(); } catch (e) { /* ignore */ }
    }
    return live() || global.G || {};
  }

  function tfNow() {
    var t = sk().mkTf;
    return TF_OK[t] ? t : '1m';
  }

  /* 全局当前标的（market/trade 共享 state.sym；未选时取自选/第一个标的） */
  function marketSym(S) {
    var k = sk();
    if (k.sym && instDef(S, k.sym)) return k.sym;
    var w = (S && S.watch) || [];
    /* v0.2：默认标的优先可交易且有盘口/逐笔数据的自选（TLX.IDX 等指数只作读数，无 LOB/tape） */
    for (var i = 0; i < w.length; i++) if (instDef(S, w[i]) && isTradeable(w[i])) return w[i];
    for (var i2 = 0; i2 < w.length; i2++) if (instDef(S, w[i2])) return w[i2];
    var all = quotesOf(S, 'all');
    for (var j = 0; j < all.length; j++) if (isTradeable(all[j].sym)) return all[j].sym;
    if (all.length) return all[0].sym;
    return '';
  }

  function pxRaw(v) {
    var x = Number(v);
    if (!isFinite(x)) return '';
    return String(Math.round(x * 1e6) / 1e6);
  }

  /* tick（分钟）→ "D001 09:30" */
  function tickHHMM(tick) {
    if (tick == null || !isFinite(Number(tick))) return '—';
    var t = Math.max(0, Math.floor(Number(tick)));
    var C0 = (global.MC && global.MC.CONST) || {};
    var start = C0.START_HOUR == null ? 9 : Number(C0.START_HOUR);
    var h = (start + Math.floor((t % 1440) / 60)) % 24;
    var m = t % 60;
    return 'D' + (Math.floor(t / 1440) + 1) + ' ' + (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
  }

  /* K 线：MC.market.kline(S, sym, tf, limit) → 升序 [{t,o,h,l,c,v}] */
  function barsOf(S, sym, tf, limit) {
    var M = MC();
    var out = { bars: [], ok: false };
    if (!sym || !M || !M.market || typeof M.market.kline !== 'function') return out;
    try {
      var r = M.market.kline(S, sym, tf || '1m', limit || CHART_LIMIT);
      var arr = Array.isArray(r) ? r : (r && Array.isArray(r.bars) ? r.bars : (r && Array.isArray(r.data) ? r.data : null));
      if (arr) { out.bars = arr; out.ok = true; }
    } catch (e) { /* 空态 */ }
    return out;
  }

  function mapBookSide(arr, isBid, levels) {
    var out = [];
    if (!arr || !arr.length) return out;
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it) continue;
      var px = Array.isArray(it) ? Number(it[0]) : Number(it.px != null ? it.px : it.price);
      var qty = Array.isArray(it) ? Number(it[1]) : Number(it.qty != null ? it.qty : it.size);
      if (!isFinite(px) || !isFinite(qty)) continue;
      out.push({ px: px, qty: qty, orders: (!Array.isArray(it) && it.orders != null) ? Number(it.orders) : null });
    }
    out.sort(function (a, b) { return isBid ? b.px - a.px : a.px - b.px; });
    if (out.length > levels) out = out.slice(0, levels);
    var cum = 0;
    for (var j = 0; j < out.length; j++) { cum += out[j].qty; out[j].cum = cum; }
    return out;
  }

  function normalizeBook(raw, levels) {
    var n = Math.max(1, levels || BOOK_LEVELS);
    var bids = mapBookSide(raw && raw.bids, true, n);
    var asks = mapBookSide(raw && raw.asks, false, n);
    var tb = 0, ta = 0, i;
    for (i = 0; i < bids.length; i++) tb += bids[i].qty;
    for (i = 0; i < asks.length; i++) ta += asks[i].qty;
    var bestBid = bids.length ? bids[0].px : NaN;
    var bestAsk = asks.length ? asks[0].px : NaN;
    var spread = (isFinite(bestBid) && isFinite(bestAsk)) ? (bestAsk - bestBid)
      : (raw && raw.spread != null && isFinite(Number(raw.spread)) ? Number(raw.spread) : null);
    var mid = (isFinite(bestBid) && isFinite(bestAsk)) ? (bestBid + bestAsk) / 2
      : (raw && raw.mid != null && isFinite(Number(raw.mid)) ? Number(raw.mid) : null);
    var tot = tb + ta;
    var imbalance = tot > 0 ? tb / tot : null;
    return {
      bids: bids, asks: asks, mid: mid, spread: spread, imbalance: imbalance,
      totalBid: tb, totalAsk: ta, ok: bids.length + asks.length > 0
    };
  }

  /* 盘口：优先 MC.market.book(S,sym)（回退 bookSnapshot）；旧引擎回退 MC().depth */
  function bookOf(S, sym, levels) {
    var M = MC();
    var n = Math.max(1, levels || BOOK_LEVELS);
    var empty = { bids: [], asks: [], mid: null, spread: null, imbalance: null, totalBid: 0, totalAsk: 0, ok: false };
    if (!sym || !M || !M.market) return empty;
    var raw = null;
    try {
      if (typeof M.market.book === 'function') raw = M.market.book(S, sym, n);
      if ((!raw || (!raw.bids && !raw.asks)) && typeof M.market.bookSnapshot === 'function') raw = M.market.bookSnapshot(S, sym, n);
    } catch (e) { raw = null; }
    if (raw) return normalizeBook(raw, n);
    try {
      if (typeof M.depth === 'function') {
        var dep = M.depth(sym, n);
        if (dep) return normalizeBook(dep, n);
      }
    } catch (e2) { /* ignore */ }
    return empty;
  }

  /* 逐笔：MC.market.tape(S, sym, limit) → 最新在前 [{px,qty,side,ts|tick}] */
  function tapeOf(S, sym, limit) {
    var M = MC();
    var n = limit || 30;
    if (!sym || !M || !M.market || typeof M.market.tape !== 'function') return [];
    var r = null;
    try { r = M.market.tape(S, sym, n); } catch (e) { r = null; }
    var arr = Array.isArray(r) ? r : (r && Array.isArray(r.tape) ? r.tape : (r && Array.isArray(r.trades) ? r.trades : null));
    if (!arr) return [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it) continue;
      var px = Number(it.px != null ? it.px : it.price);
      var qty = Number(it.qty != null ? it.qty : it.size);
      if (!isFinite(px) || !isFinite(qty)) continue;
      var side = it.side === 'sell' || it.side === 'S' || it.side === 'ask' || it.side === 'down' ? 'sell' : 'buy';
      var tick = it.tick != null ? it.tick : (it.t != null ? it.t : it.ts);
      out.push({ px: px, qty: qty, side: side, tick: tick });
    }
    if (out.length > n) out = out.slice(0, n);
    return out;
  }

  /* 盘口初始可视定位：卖盘 30 档在上、买盘 30 档在下，默认 scrollTop=0 只会显示最高卖档，
   * 首屏看不到「买一/卖一」中行与买盘。首次渲染（以及用户尚未手动滚动时的再次渲染）把
   * 中行滚到「盘口容器在视口内的可见部分」中央；用户一旦滚动过盘口（scroll 事件）就记住
   * 位置，之后实时刷新/重渲染都保持该位置（refreshMarket/refreshTrade 保留 scrollTop）。 */
  var BOOK_VIEW = {};

  function bookView(id) {
    if (!BOOK_VIEW[id]) BOOK_VIEW[id] = { user: false, pos: 0, auto: 0 };
    return BOOK_VIEW[id];
  }

  function bookBodyOf(id) {
    var host = doc.getElementById(id);
    return host ? host.querySelector('[data-book-body]') : null;
  }

  function armBookScroll(id, body) {
    if (!body || body.__mcBookArmed) return;
    body.__mcBookArmed = true;
    var st = bookView(id);
    body.addEventListener('scroll', function () {
      /* 页面隐藏（display:none）时浏览器会把 scrollTop 归零并派发 scroll，那不是用户滚动意图 */
      if (!(body.clientHeight > 0) || !(body.getBoundingClientRect().height > 0)) return;
      /* 程序定位引发的 scroll（scrollTop 仍等于 auto 目标）不算用户滚动意图 */
      if (Math.abs(body.scrollTop - st.auto) <= 1) return;
      st.user = true;
      st.pos = body.scrollTop;
    });
  }

  function centerBook(id, body) {
    var st = bookView(id);
    if (!body) return false;
    armBookScroll(id, body);
    if (st.user) {
      /* 用户手动滚动过：保持其滚动位置 */
      var max0 = Math.max(0, body.scrollHeight - body.clientHeight);
      var pos = Math.round(Math.max(0, Math.min(max0, st.pos)));
      st.auto = pos;
      body.scrollTop = pos;
      return false;
    }
    var mid = body.querySelector('.mc-book__mid');
    if (!mid) return false;
    var br = body.getBoundingClientRect();
    var mr = mid.getBoundingClientRect();
    if (!(br.height > 0) || !(mr.height > 0)) return false;
    var vh = global.innerHeight || doc.documentElement.clientHeight || br.bottom;
    var y0 = Math.max(br.top, 0);
    var y1 = Math.min(br.bottom, vh);
    if (y1 - y0 < 48) { y0 = br.top; y1 = br.bottom; } /* 容器不在视口内：退化为容器居中 */
    var midTop = mr.top - br.top + body.scrollTop;     /* 中行在滚动内容里的顶部 */
    var want = midTop - ((y0 + y1) / 2 - br.top) + mr.height / 2;
    var max = Math.max(0, body.scrollHeight - body.clientHeight);
    want = Math.round(Math.max(0, Math.min(max, want)));
    /* 对齐到最近档位行的上边界，避免首行被裁半行（偏差限制在半行内，中行仍在可见区） */
    var best = null, bestD = 1e9;
    var rows = body.querySelectorAll('[data-px]');
    for (var i = 0; i < rows.length; i++) {
      var rt = Math.round(rows[i].getBoundingClientRect().top - br.top + body.scrollTop);
      if (rt < 0 || rt > max) continue;
      var dd = Math.abs(rt - want);
      if (dd < bestD) { bestD = dd; best = rt; }
    }
    if (best != null && bestD <= 17) want = best;
    st.auto = want;
    st.pos = want;
    body.scrollTop = want;
    return true;
  }

  /* 盘口梯子（market 30 档/边，trade 10 档/边；深度条宽 = 累计量占比） */
  function bookInnerHtml(u, S, sym, levels) {
    levels = levels || BOOK_LEVELS;
    var b = bookOf(S, sym, levels);
    var h = '';
    var imb = b.imbalance != null
      ? (Math.round(b.imbalance * 100) + '%/' + Math.round((1 - b.imbalance) * 100) + '%') : '—';
    h += '<div class="mc-book__spread">中间价 ' + (b.mid != null ? u.num(b.mid, 2) : '—') +
      ' · 价差 ' + (b.spread != null ? u.num(b.spread, 2) : '—') +
      ' · 失衡 ' + imb + '</div>';
    if (!b.ok) {
      h += '<div class="mc-book__empty mc-dim mc-fs-11">暂无盘口 · 推进一分钟生成</div>';
      return h;
    }
    var maxCum = 0;
    if (b.bids.length) maxCum = Math.max(maxCum, b.bids[b.bids.length - 1].cum);
    if (b.asks.length) maxCum = Math.max(maxCum, b.asks[b.asks.length - 1].cum);

    function row(it, side) {
      var pct = maxCum > 0 ? Math.max(0, Math.min(100, (it.cum / maxCum) * 100)) : 0;
      return '<button class="mc-book__row mc-book__row--' + side + '" type="button"' +
        ' data-act="book-pick" data-sym="' + escHtml(sym) + '" data-px="' + pxRaw(it.px) + '" data-side="' + side + '"' +
        ' data-qty="' + pxRaw(it.qty) + '" style="--mc-book-depth:' + pct.toFixed(1) + '%">' +
        '<i class="depth" aria-hidden="true"></i>' +
        '<span class="px">' + u.num(it.px, 2) + '</span>' +
        '<span class="qty">' + u.num(it.qty, 0) + '</span>' +
        '<span class="cum">' + u.num(it.cum, 0) + '</span></button>';
    }

    h += '<div class="mc-book__cols"><span>价格</span><span>数量</span><span>累计</span></div>';
    h += '<div class="mc-book__side mc-book__asks">';
    if (b.asks.length) {
      for (var ai = b.asks.length - 1; ai >= 0; ai--) h += row(b.asks[ai], 'ask');
    } else h += '<div class="mc-book__none mc-dim mc-fs-11">暂无卖盘</div>';
    h += '</div>';
    h += '<div class="mc-book__mid"><span>买一 ' + (b.bids.length ? u.num(b.bids[0].px, 2) : '—') +
      '</span><span>卖一 ' + (b.asks.length ? u.num(b.asks[0].px, 2) : '—') + '</span></div>';
    h += '<div class="mc-book__side mc-book__bids">';
    if (b.bids.length) {
      for (var bi = 0; bi < b.bids.length; bi++) h += row(b.bids[bi], 'bid');
    } else h += '<div class="mc-book__none mc-dim mc-fs-11">暂无买单</div>';
    h += '</div>';
    return h;
  }

  function bookPanelHtml(u, S, id, sym, levels, head, cls) {
    return '<section class="mc-card mc-panel mc-book' + (cls ? ' ' + cls : '') + '" id="' + id + '">' +
      '<div class="mc-card__hd"><b>盘口</b> <i>' + escHtml(head || ('L2 · ' + levels + ' 档')) + '</i></div>' +
      '<div class="mc-book__body" data-book-body>' + bookInnerHtml(u, S, sym, levels) + '</div>' +
      '</section>';
  }

  function tapeInnerHtml(u, S, sym, limit) {
    var list = tapeOf(S, sym, limit || 30);
    if (!list.length) return '<div class="mc-tape__empty mc-dim mc-fs-11">暂无逐笔成交 · 推进一分钟生成</div>';
    var h = '<div class="mc-tape__cols"><span>时间</span><span>价</span><span>量</span><span>向</span></div>';
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var sell = t.side === 'sell';
      h += '<div class="mc-tape__row mc-tape__row--' + (sell ? 'sell' : 'buy') + '" data-side="' + (sell ? 'sell' : 'buy') +
        '" data-px="' + pxRaw(t.px) + '">' +
        '<span class="t">' + escHtml(tickHHMM(t.tick)) + '</span>' +
        '<span class="px">' + u.num(t.px, 2) + '</span>' +
        '<span class="qty">' + u.num(t.qty, 0) + '</span>' +
        '<span class="dir">' + (sell ? '▼ 卖' : '▲ 买') + '</span></div>';
    }
    return h;
  }

  function tapePanelHtml(u, S, id, sym, limit) {
    return '<section class="mc-card mc-panel mc-tape" id="' + id + '">' +
      '<div class="mc-card__hd"><b>逐笔成交</b> <i>最新 ' + (limit || 30) + ' 条</i></div>' +
      '<div class="mc-tape__body" data-tape-body>' + tapeInnerHtml(u, S, sym, limit) + '</div>' +
      '</section>';
  }

  function qstat(label, value, cls) {
    return '<span class="mc-qstat"><em>' + escHtml(label) + '</em><b' + (cls ? ' class="' + cls + '"' : '') + '>' + value + '</b></span>';
  }

  function quoteHeadHtml(u, S, sym) {
    var q = quote(S, sym);
    if (!q) return '<div class="mc-qhead"><div class="mc-qhead__name mc-dim">未选择标的</div></div>';
    var change = Number(q.change);
    var upCls = change > 0 ? 'mc-up-c' : change < 0 ? 'mc-dn-c' : 'mc-dim';
    var prev = (q.prevClose != null && isFinite(Number(q.prevClose))) ? Number(q.prevClose)
      : (Number(q.last) - (isFinite(change) ? change : 0));
    var senti = (S.sentiment && S.sentiment[q.sym] && S.sentiment[q.sym].score) || 0;
    var h = '<div class="mc-card mc-panel mc-qhead">' +
      '<div class="mc-qhead__row">' +
      '<div class="mc-qhead__id"><span class="mc-code mc-qhead__sym">' + u.esc(q.sym) + '</span>' +
      '<span class="mc-qhead__name">' + u.esc(q.name) + '</span>' +
      u.tag(u.kindName(q.kind), q.kind) + (q.halted ? ' ' + u.tag('停牌', 'bad') : ' ' + u.tag('可交易', 'ok')) +
      '</div>' +
      '<div class="mc-qhead__price ' + upCls + '"><b data-last="1">' + u.num(q.last, 2) + '</b>' +
      '<span class="mc-qhead__chg">' + u.signed(q.change, 2) + ' / ' + signedPct(u, q.changePct, 2) + '</span></div>' +
      '</div>' +
      '<div class="mc-qhead__stats">' +
      qstat('今开', u.num(q.open != null ? q.open : (q.openPx != null ? q.openPx : null), 2)) +
      qstat('最高', u.num(q.high, 2)) +
      qstat('最低', u.num(q.low, 2)) +
      qstat('成交量', u.num(q.volume, 0)) +
      qstat('昨收', u.num(prev, 2)) +
      qstat('买一', u.num(q.bid, 2), 'mc-up-c') +
      qstat('卖一', u.num(q.ask, 2), 'mc-dn-c') +
      qstat('价差', u.num(q.spread, 2)) +
      qstat('情绪', u.ratio(senti, 1)) +
      '</div></div>';
    return h;
  }

  function tradeQuoteInner(u, S, sym) {
    var q = quote(S, sym);
    if (!q) return '<div class="mc-dim mc-fs-11">暂无行情 · 推进一分钟生成</div>';
    var change = Number(q.change);
    var upCls = change > 0 ? 'mc-up-c' : change < 0 ? 'mc-dn-c' : 'mc-dim';
    return '<div class="mc-tq__row">' +
      '<div class="mc-tq__id"><span class="mc-code mc-qhead__sym">' + u.esc(q.sym) + '</span>' +
      '<span class="mc-qhead__name">' + u.esc(q.name) + '</span>' + u.tag(u.kindName(q.kind), q.kind) + '</div>' +
      '<div class="mc-tq__price ' + upCls + '"><b data-last="1">' + u.num(q.last, 2) + '</b>' +
      '<span>' + u.signed(q.change, 2) + ' / ' + signedPct(u, q.changePct, 2) + '</span></div>' +
      '<div class="mc-tq__stats">' +
      qstat('买一', u.num(q.bid, 2), 'mc-up-c') +
      qstat('卖一', u.num(q.ask, 2), 'mc-dn-c') +
      qstat('今开', u.num(q.open, 2)) +
      qstat('昨收', u.num(q.prevClose != null ? q.prevClose : (Number(q.last) - (isFinite(change) ? change : 0)), 2)) +
      '</div></div>';
  }

  function chartPanelHtml(id, canvasId, legendId, sym, tf, cls, tfHtml) {
    var scale = scaleNow();
    var scaleBtn = function (val, label) {
      var on = scale === val;
      return '<button class="mc-seg__btn' + (on ? ' on' : '') + '" type="button" data-act="mk-scale" data-scale="' + val +
        '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
    };
    return '<section class="mc-kline-panel mc-card mc-panel' + (cls ? ' ' + cls : '') + '" id="' + id + '">' +
      '<div class="mc-kline-toolbar">' +
      '<span class="mc-kline-tag mc-kline-tag--solid">K 线</span>' +
      '<span class="mc-kline-tag mc-kline-tag--dim">' + escHtml(sym || '—') + ' · ' + escHtml(tf) + '</span>' +
      '<div class="mc-kline-legend" id="' + legendId + '">暂无行情 · 推进一分钟生成</div>' +
      '<span class="mc-spacer"></span>' + (tfHtml || '') +
      '<div class="mc-seg mc-kline-scale" role="group" aria-label="纵轴范围">' +
      scaleBtn('auto', '自适应') + scaleBtn('wide', '全幅') +
      '</div>' +
      '</div>' +
      '<canvas id="' + canvasId + '" class="mc-chart__canvas" width="720" height="320" aria-label="K 线图"></canvas>' +
      '</section>';
  }

  function listRowsHtml(u, S, sym, kk) {
    var list = quotesOf(S, kk || 'all');
    var lh = '';
    for (var i = 0; i < list.length; i++) {
      var q = list[i];
      var on = q.sym === sym;
      var cp = Number(q.changePct);
      var up = cp > 0 ? 'mc-up' : cp < 0 ? 'mc-dn' : 'mc-dim';
      lh += '<button class="mc-mrow' + (on ? ' on' : '') + '" type="button" data-act="mk-sym" data-sym="' + escHtml(q.sym) + '"' +
        (on ? ' aria-pressed="true"' : '') + '>' +
        '<span class="mc-mrow__sym">' + escHtml(q.sym) + '</span>' +
        '<span class="mc-mrow__name">' + escHtml(q.name) + '</span>' +
        '<span class="mc-mrow__last">' + u.num(q.last, 2) + '</span>' +
        '<span class="mc-mrow__chg ' + up + '">' + signedPct(u, q.changePct, 2) + '</span>' +
        '</button>';
    }
    return lh;
  }

  function initChart(canvasId, legendId, S, sym) {
    var cv = doc.getElementById(canvasId);
    if (!cv || !global.MCChart || typeof global.MCChart.candles !== 'function') return null;
    var tf = tfNow();
    var lg = doc.getElementById(legendId);
    return global.MCChart.candles(cv, chartOpts(S, sym, tf, lg));
  }

  function updateChart(inst, S, sym, tf) {
    if (!inst || typeof inst.update !== 'function') return false;
    try {
      inst.update({
        bars: barsOf(S, sym, tf, CHART_LIMIT).bars, tf: tf,
        markers: markersOf(S, sym), scale: scaleNow(), window: CHART_WINDOW
      });
      return true;
    } catch (e) { return false; }
  }

  /* v0.3 开平动画辅助：金条闪入 / 数字滚动 / 持仓行进入退出 */
  function flashTrade() {
    var el = doc.getElementById('mc-trade-flash');
    if (!el) return;
    if (prefersReduced()) { el.classList.remove('on'); return; }
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    if (flashTimer) global.clearTimeout(flashTimer);
    flashTimer = global.setTimeout(function () { el.classList.remove('on'); flashTimer = null; }, 460);
  }

  function markRowEnter(sym) {
    var k = sk();
    k.posEnter = sym || null;
  }

  function swapHtml(el, html) {
    if (!el) return;
    var oldLast = el.querySelector ? el.querySelector('[data-last]') : null;
    var oldTxt = oldLast ? oldLast.textContent : null;
    el.innerHTML = html;
    var newLast = el.querySelector ? el.querySelector('[data-last]') : null;
    if (newLast && oldTxt != null && newLast.textContent !== oldTxt && !prefersReduced()) {
      newLast.classList.add('mc-roll-num');
      global.setTimeout(function () {
        if (newLast && newLast.classList) newLast.classList.remove('mc-roll-num');
      }, 280);
    }
  }

  function destroyChart(inst) {
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignore */ }
    }
  }

  var market = {
    render: function (S, u) {
      var kk = sk().mkKind || 'all';
      var all = quotesOf(S, 'all');
      var sym = marketSym(S);
      var q = quote(S, sym);
      var tf = tfNow();
      var w = S.watch || [];
      var wh = '';
      for (var j = 0; j < w.length; j++) {
        var wq = quote(S, w[j]);
        if (!wq) continue;
        wh += '<tr><td class="mc-code">' + u.esc(wq.sym) + '</td><td>' + u.esc(wq.name) + '</td>' +
          '<td class="mc-n">' + u.num(wq.last, 2) + '</td>' +
          '<td class="mc-n">' + colored(u, wq.changePct, signedPct(u, wq.changePct, 2)) + '</td>' +
          '<td class="mc-n">' + u.btn('移除', 'data-act="watch-del" data-sym="' + wq.sym + '"', 'ghost') + '</td></tr>';
      }

      var h = '<div id="mc-market-wrap" class="mc-market">';
      h += '<aside class="mc-market__side">';
      h += segs(KINDS, kk, 'mk-kind', 'kind');
      h += '<section class="mc-card mc-panel mc-mlist" id="mc-market-list">' +
        '<div class="mc-card__hd"><b>标的</b> <i>' + u.num(all.length, 0) + ' 支 · 点击切换</i></div>' +
        '<div class="mc-mlist__cols"><span>代码</span><span>名称</span><span>最新</span><span>涨跌</span></div>' +
        '<div class="mc-mlist__body" data-mlist-body>' + listRowsHtml(u, S, sym, kk) + '</div>' +
        '</section>';
      h += u.card('自选', u.tbl(['代码', '名称', { t: '最新', n: true }, { t: '涨跌幅', n: true }, { t: '', n: true }],
        wh, { emptyT: '自选为空', emptyH: '在行情列表里挑几个盯住', dense: true }), { no: '02', cls: 'mc-mwatch' });
      h += '</aside>';
      h += '<div class="mc-market__main">';
      h += '<div id="mc-market-quote">' + quoteHeadHtml(u, S, sym) + '</div>';
      h += chartPanelHtml('mc-market-chart-panel', 'mc-market-chart', 'mc-market-legend', sym, tf, '', segs(TF_DEFS, tf, 'mk-tf', 'tf'));
      h += '<div class="mc-market__detail">' +
        bookPanelHtml(u, S, 'mc-market-book', sym, BOOK_LEVELS, 'L2 · ' + BOOK_LEVELS + ' 档/边') +
        tapePanelHtml(u, S, 'mc-market-tape', sym, 30) +
        '</div>';
      h += '</div></div>';
      return h;
    },
    patch: function () { return false; },
    mount: function (S, a, b) {
      var root = (a && a.querySelector) ? a : (b && b.querySelector) ? b : doc;
      destroyChart(marketChart);
      marketChart = null;
      if (root && (root.id === 'mc-page-market' || (root.closest && root.closest('#mc-page-market'))) && S) {
        marketChart = initChart('mc-market-chart', 'mc-market-legend', S, marketSym(S));
      }
      centerBook('mc-market-book', bookBodyOf('mc-market-book'));
      return false;
    }
  };

  function KIND_LABEL(k) {
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i][1];
    return '全部';
  }

  /* ── 03 交易台 ────────────────────────────────────────────────────── */

  function isTradeable(sym) {
    if (!sym) return false;
    var insts = (global.MCData && global.MCData.instruments) || [];
    for (var i = 0; i < insts.length; i++) if (insts[i].sym === sym) return insts[i].tradeable !== false;
    return true;
  }

  function tradeState() {
    var k = sk();
    // 指数（TLX.IDX/VOL）只作读数不可下单：默认标的必须落在 tradeable 上，
    // 否则首次进交易台就点提交会拿到 E_NOTRADE（qa 03-trade 的成因之一）。
    if (!k.sym || !isTradeable(k.sym)) {
      var S0 = live();
      var w = (S0 && S0.watch) || [];
      var pick = null;
      for (var wi = 0; wi < w.length; wi++) if (isTradeable(w[wi])) { pick = w[wi]; break; }
      if (!pick) {
        var insts = (global.MCData && global.MCData.instruments) || [];
        for (var ii = 0; ii < insts.length; ii++) if (insts[ii].tradeable !== false) { pick = insts[ii].sym; break; }
      }
      k.sym = pick || 'TLX.NEU';
    }
    if (!k.side) k.side = 'buy';
    if (!k.type) k.type = 'market';
    if (!k.lev) k.lev = 2;
    if (!k.qty) k.qty = 100;
    return k;
  }

  function estHtml(S, u) {
    // 票据是「唯一数字源」：所有金额只从这里的一次 preview 结果取，绝不自己乘价格，
    // 否则行情推进后会与 form/引擎对不上（qa 03-trade 的名义金额/总支出矛盾即此类）。
    readTradeForm();
    var k = tradeState();
    var q = quote(S, k.sym);
    if (!q) return u.empty('选择标的', '上面挑一个代码');
    var M = MC();
    var qty = Number(k.qty) || 0;
    var cap = Number(q.lev) || 1;          // 标的最大杠杆（来自行情快照）
    var est = null;
    var lev = Number(k.lev) || 1;
    try {
      est = M.trade.preview(S, { sym: k.sym, side: k.side, type: k.type, qty: qty, lev: lev, limit: k.limit });
    } catch (e) { est = null; }
    // 引擎若回传 maxLev 就以其为准（engine 补字段后自动生效）
    if (est && est.maxLev != null) cap = Number(est.maxLev) || cap;
    var clamped = lev > cap;
    var levUse = clamped ? cap : lev;
    if (clamped) {
      try {
        est = M.trade.preview(S, { sym: k.sym, side: k.side, type: k.type, qty: qty, lev: levUse, limit: k.limit });
      } catch (e) { /* 保留上一次结果 */ }
    }
    var rows = [
      ['标的', u.esc(q.sym + ' · ' + q.name)],
      ['方向', k.side === 'buy' ? '买入 / 做多' : '卖出 / 做空'],
      ['报价', u.num(q.last, 2) + ' · 买 ' + u.num(q.bid, 2) + ' / 卖 ' + u.num(q.ask, 2)],
      ['数量', u.num(qty, 0) + ' ' + u.esc(instDef(S, k.sym) && instDef(S, k.sym).unit || '')],
      ['杠杆', u.num(levUse, 0) + '×（上限 ' + u.num(cap, 0) + '×' + (clamped ? ' · 已按上限' : '') + '）']
    ];
    if (est && est.ok) {
      rows.push(['预估成交价', u.num(est.estPx, 2)]);
      rows.push(['名义金额', u.num(est.estNotional, 2) + ' CR']);
      rows.push(['手续费 / 税', u.num((est.commission || 0) + (est.fee || 0), 2) + ' / ' + u.num(est.tax, 2) + ' CR']);
      rows.push(['初始保证金', u.num(est.marginRequired, 2) + ' CR']);
      rows.push(['总支出', u.num(est.total, 2) + ' CR']);
    } else if (est && est.code) {
      rows.push(['校验', u.tag(u.errOf(est.code), 'bad')]);
    }
    var big = est && est.ok ? u.num(est.total, 2) + ' <small>CR</small>' : '—';
    var ticket = u.ticket({
      title: (k.side === 'buy' ? 'BUY' : 'SELL') + ' ' + k.sym,
      no: 'TICKET',
      rows: rows,
      big: big,
      stamp: est && est.ok ? '已校验' : '待校验',
      stampOk: !!(est && est.ok),
      kind: k.side === 'buy' ? 'ok' : 'bad'
    });
    var ws = (est && est.warn ? est.warn.slice() : []);
    if (clamped) ws.unshift('杠杆 ' + lev + '× 超过该标的上限，已按上限 ' + levUse + '× 预估');
    var warn = ws.length ? '<div class="mc-log">' +
      ws.map(function (w) {
        return '<div class="mc-log__ln"><span class="mc-log__t">!</span><span class="mc-log__p">提示</span>' +
          '<span class="mc-log__tx">' + u.esc(w) + '</span></div>';
      }).join('') + '</div>' : '';
    return ticket + warn;
  }

  var trade = {
    render: function (S, u) {
      var k = tradeState();
      var q = quote(S, k.sym);
      var syms = quotesOf(S, 'all').filter(function (s) { return isTradeable(s.sym); }).slice(0, 26);
      var picker = '';
      for (var i = 0; i < syms.length; i++) {
        var s = syms[i];
        picker += '<button class="mc-seg__btn' + (s.sym === k.sym ? ' on' : '') +
          '" type="button" data-act="td-pick" data-sym="' + s.sym + '">' + u.esc(s.sym) + '</button>';
      }

      var h = '';
      h += u.strip([
        ['当前标的', u.esc(k.sym), q ? q.name : '', null],
        ['最新价', q ? u.num(q.last, 2) : '—', q ? signedPct(u, q.changePct, 2) : '', null],
        ['买一 / 卖一', q ? u.num(q.bid, 2) + ' / ' + u.num(q.ask, 2) : '—', '点差 ' + (q ? u.num(q.spread, 2) : '—'), null],
        ['可做空', q && q.canShort ? '是' : '否', q && q.halted ? '停牌中' : '正常', null]
      ]);

      /* v0.2 行情区：报价头 + 小 K 线 + 10 档紧凑盘口（点档位填 #trade-px） */
      h += '<section class="mc-panel mc-tquote" id="mc-trade-quote">' + tradeQuoteInner(u, S, k.sym) + '</section>';
      h += '<div class="mc-trade__market">' +
        chartPanelHtml('mc-trade-chart-panel', 'mc-trade-chart', 'mc-trade-legend', k.sym, tfNow(), 'mc-chart--sm',
          segs(TF_DEFS, tfNow(), 'mk-tf', 'tf')) +
        bookPanelHtml(u, S, 'mc-trade-book', k.sym, BOOK_LEVELS_TRADE, 'L2 · ' + BOOK_LEVELS_TRADE + ' 档/边', 'mc-book--sm') +
        '</div>';

      var form = '<div class="mc-stack">' +
        '<div class="mc-seg">' +
        '<button class="mc-seg__btn' + (k.side === 'buy' ? ' on' : '') + '" type="button" data-act="td-side" data-side="buy">买入 / 做多</button>' +
        '<button class="mc-seg__btn' + (k.side === 'sell' ? ' on' : '') + '" type="button" data-act="td-side" data-side="sell">卖出 / 做空</button>' +
        '</div>' +
        u.field('数量', 'td-qty', '<input class="mc-input mc-mono" id="td-qty" data-keep="td-qty" type="number" min="1" step="1" value="' + u.esc(k.qty) + '">', '按手数取整') +
        u.field('杠杆', 'td-lev', '<input class="mc-input mc-mono" id="td-lev" data-keep="td-lev" type="number" min="1" max="' +
          u.esc(q ? q.lev : 5) + '" step="1" value="' + u.esc(k.lev) + '">', '上限由标的决定') +
        u.field('委托类型', 'td-type', '<select class="mc-select" id="td-type">' +
          '<option value="market"' + (k.type === 'market' ? ' selected' : '') + '>市价</option>' +
          '<option value="limit"' + (k.type === 'limit' ? ' selected' : '') + '>限价</option></select>', '') +
        u.field('限价', 'trade-px', '<input class="mc-input mc-mono" id="trade-px" data-trade="1" type="number" step="0.01" value="' +
          u.esc(k.limit != null ? k.limit : (q ? q.last : '')) + '">', '限价单用 · 点盘口档位可填入') +
        '</div>';

      // 下单台与凭证并排（--even 两等分）：票据是收据式短栏，铺满整幅会把
      // 标签与金额拉到两端、行高也被拉开；两栏后与盘口深度同宽，首屏能看到更多内容。
      h += '<div class="mc-split mc-split--even">' +
        u.card('下单', form + u.rule() +
          '<div class="mc-row mc-row--between"><span class="mc-dim mc-fs-11">操作</span>' +
          '<span class="mc-mono mc-fs-12">' + u.btn('提交订单', 'id="trade-submit" data-act="trade-submit"', 'hazard') + '</span></div>',
          { no: '01', sub: 'DESK-01' }) +
        u.card('预估凭证', '<div id="td-est">' + estHtml(S, u) + '</div>', { no: '02' }) +
        '</div>';

      var oh = '';
      var orders = S.orders || [];
      for (var oi = 0; oi < orders.length; oi++) {
        var o = orders[oi];
        var live2 = o.status === 'open' || o.status === 'partial';
        oh += '<tr><td class="mc-code">' + u.esc(o.id) + '</td><td>' + u.esc(o.sym) + '</td>' +
          '<td>' + (o.side === 'buy' ? '买' : '卖') + '</td>' +
          '<td class="mc-n">' + u.num(o.qty, 0) + '</td>' +
          '<td class="mc-n">' + u.num(o.filled, 0) + '</td>' +
          '<td class="mc-n">' + (o.limit == null ? '市价' : u.num(o.limit, 2)) + '</td>' +
          '<td>' + u.tag(o.status, live2 ? 'warn' : 'ok') + '</td>' +
          '<td class="mc-n">' + (live2 ? u.btn('撤单', 'data-act="td-cancel" data-id="' + o.id + '"', 'ghost') : '—') + '</td></tr>';
      }
      h += u.card('委托', u.tbl(['单号', '代码', '方向', { t: '数量', n: true }, { t: '已成交', n: true },
        { t: '限价', n: true }, '状态', { t: '', n: true }], oh,
        { emptyT: '没有委托', emptyH: '下单后出现在这里', dense: true }), { no: '03' });

      h += u.card('标的池', '<div class="mc-seg">' + picker + '</div>',
        { no: '04', sub: '点选切换标的' });
      return h;
    },
    patch: function () { return false; },
    mount: function (S, a, b) {
      var root = (a && a.querySelector) ? a : (b && b.querySelector) ? b : doc;
      destroyChart(tradeChart);
      tradeChart = null;
      if (root && (root.id === 'mc-page-trade' || (root.closest && root.closest('#mc-page-trade'))) && S) {
        tradeChart = initChart('mc-trade-chart', 'mc-trade-legend', S, tradeState().sym);
      }
      centerBook('mc-trade-book', bookBodyOf('mc-trade-book'));
      return false;
    }
  };

  /* ── 04 持仓 ──────────────────────────────────────────────────────── */

  var positions = {
    render: function (S, u) {
      var pos = S.positions || [];
      var gross = 0, pnl = 0;
      for (var i = 0; i < pos.length; i++) {
        gross += Math.abs(Number(pos[i].mktValue) || 0);
        pnl += Number(pos[i].unrealized) || 0;
      }
      var rows = '';
      var posEnter = sk().posEnter;
      for (var j = 0; j < pos.length; j++) {
        var p = pos[j];
        rows += '<tr data-sym="' + u.esc(p.sym) + '"' + (posEnter === p.sym ? ' class="mc-row-enter"' : '') + '>' +
          '<td class="mc-code">' + u.esc(p.sym) + '</td>' +
          '<td>' + u.tag(p.kind || 'stock', p.kind === 'crypto' ? 'warn' : null) + '</td>' +
          '<td class="mc-n">' + u.num(p.qty, 0) + '</td>' +
          '<td class="mc-n">' + u.num(p.avgCost, 2) + '</td>' +
          '<td class="mc-n">' + u.num(p.mark, 2) + '</td>' +
          '<td class="mc-n">' + u.num(p.mktValue, 2) + '</td>' +
          '<td class="mc-n">' + colored(u, p.unrealized, u.signedCr(p.unrealized, 2)) + '</td>' +
          '<td class="mc-n">' + colored(u, p.unrealizedPct, signedPct(u, p.unrealizedPct, 2)) + '</td>' +
          '<td class="mc-n">' + u.num(p.lev, 1) + '×</td>' +
          '<td>' + (p.borrow ? u.tag('借券', 'warn') : '—') + '</td>' +
          '<td class="mc-n">' + u.btn('平仓', 'data-act="pos-close" data-sym="' + p.sym + '"', 'ghost') + '</td>' +
          '</tr>';
      }
      var ch = '';
      var closed = (S.closed || []).slice(-12).reverse();
      for (var c = 0; c < closed.length; c++) {
        var t = closed[c];
        ch += '<tr><td>' + u.dayStr(t.closeDay || t.day) + '</td><td class="mc-code">' + u.esc(t.sym) + '</td>' +
          '<td class="mc-n">' + u.num(t.qty, 0) + '</td>' +
          '<td class="mc-n">' + u.num(t.entry != null ? t.entry : t.avgCost, 2) + '</td>' +
          '<td class="mc-n">' + u.num(t.exit != null ? t.exit : t.px, 2) + '</td>' +
          '<td class="mc-n">' + colored(u, t.pnl != null ? t.pnl : t.net, u.signedCr(t.pnl != null ? t.pnl : t.net, 2)) + '</td></tr>';
      }

      var h = u.strip([
        ['持仓数', u.num(pos.length, 0), '笔', null],
        ['总市值', u.num(gross, 2), 'CR', null],
        ['未实现盈亏', u.signedCr(pnl, 2), '', pnl >= 0 ? 'hazard' : null],
        ['已实现', u.signedCr((S.stats && S.stats.realized) || 0, 2), '', null]
      ]);
      h += u.card('当前持仓', u.tbl(['代码', '类别', { t: '数量', n: true }, { t: '均价', n: true },
        { t: '现价', n: true }, { t: '市值', n: true }, { t: '浮盈', n: true }, { t: '浮盈率', n: true },
        { t: '杠杆', n: true }, '融资', { t: '', n: true }], rows,
        { emptyT: '暂无持仓', emptyH: '到交易台建仓', dense: true }), { no: '01' });
      h += u.card('平仓记录', u.tbl(['日期', '代码', { t: '数量', n: true }, { t: '开仓价', n: true },
        { t: '平仓价', n: true }, { t: '净盈亏', n: true }], ch,
        { emptyT: '还没有平仓记录', dense: true }), { no: '02' });
      return h;
    },
    patch: function () { return false; },
    mount: function (S, a, b) {
      /* ui.js decorate(root) 调用形式为 (state(), root, API) */
      var root = (a && a.querySelector) ? a : (b && b.querySelector) ? b : doc;
      if (root && root.querySelector) {
        var en = root.querySelector('.mc-row-enter');
        if (en) {
          if (prefersReduced()) en.classList.remove('mc-row-enter');
          else global.setTimeout(function () { if (en && en.classList) en.classList.remove('mc-row-enter'); }, 220);
          sk().posEnter = null;
        } else {
          sk().posEnter = null;
        }
      }
      return false;
    }
  };

  /* ── 05 风控 ──────────────────────────────────────────────────────── */

  var risk = {
    render: function (S, u) {
      var ms = margin(S);
      var r = S.risk || {};
      var eq = Number(ms.equity) || 0;
      var health = Number(ms.health) || 0;
      var h = '';
      if (r.call) {
        h += u.hazard('追保进行中 · 缺口 ' + u.num(r.call.deficit, 0) + ' CR · 截止 ' +
          u.tickStr(r.call.deadlineTick));
      }
      h += u.strip([
        ['维持保证金', u.num(ms.maintenance, 2), 'CR', null],
        ['已用保证金', u.num(ms.marginUsed, 2), 'CR', null],
        ['可用保证金', u.num(ms.marginAvail, 2), 'CR', 'ok'],
        ['杠杆', u.num(ms.leverage, 2) + '×', '', null],
        ['健康度', u.num(health, 1) + '%', health >= 200 ? '安全' : health >= 100 ? '警戒' : '危险', health >= 200 ? 'ok' : health >= 100 ? null : 'hazard']
      ]);

      h += u.card('保证金结构', '<div class="mc-stack">' +
        meterLine(u, '维持保证金 / 净值', u.pct(pctOf(ms.maintenance, eq), 1), pctOf(ms.maintenance, eq), 'run') +
        meterLine(u, '已用保证金 / MARGIN_TARGET', u.pct(pctOf(ms.marginUsed, ms.marginAvail + ms.marginUsed), 1), pctOf(ms.marginUsed, (Number(ms.marginAvail) || 0) + (Number(ms.marginUsed) || 0)), 'warn') +
        meterLine(u, '健康度', u.num(health, 1) + '%', Math.min(100, health / 3), health >= 200 ? 'ok' : 'bad') +
        '</div>' + u.rule() +
        u.row('总敞口', u.num(ms.gross, 2) + ' CR') +
        u.row('净敞口', u.num(ms.net, 2) + ' CR') +
        u.row('净资产', u.num(eq, 2) + ' CR') +
        u.row('现金', u.num(ms.cash, 2) + ' CR'), { no: '01', sub: '实时' });

      var ch = '';
      var calls = r.calls || [];
      for (var i = 0; i < calls.length; i++) {
        var c = calls[i];
        ch += '<tr><td class="mc-code">' + u.esc(c.id || ('M' + (i + 1))) + '</td>' +
          '<td>' + u.dayStr(c.day) + ' ' + u.pad(c.hour || 0, 2) + ':00</td>' +
          '<td class="mc-n">' + u.num(c.deficit, 2) + '</td>' +
          '<td>' + u.tag(c.status || '—', c.status === 'met' ? 'ok' : c.status === 'expired' ? 'bad' : 'warn') + '</td></tr>';
      }
      h += u.card('追保记录', u.tbl(['编号', '触发时间', { t: '缺口', n: true }, '状态'], ch,
        { emptyT: '从未被追保', emptyH: '杠杆别开太满', dense: true }), { no: '02' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 06 银行 ──────────────────────────────────────────────────────── */

  var bank = {
    render: function (S, u) {
      var M = MC();
      var apr = 0, dr = 0, credit = 0;
      try { apr = M.finance.financingApr(S); } catch (e) { apr = 0; }
      try { dr = M.finance.depositRate(S); } catch (e) { dr = 0; }
      try { credit = M.finance.creditLimit(S); } catch (e) { credit = 0; }
      var loans = S.loans || [];
      var h = u.strip([
        ['现金', u.num(S.cash, 2), 'CR', null],
        ['融资年化', u.pct(apr, 2), 'APR', null],
        ['存款年化', u.pct(dr, 2), 'APR', 'ok'],
        ['信用额度', u.num(credit, 2), 'CR', null],
        ['在贷', u.num(loans.length, 0), '笔', null]
      ]);

      var form = '<div class="mc-stack">' +
        u.field('金额', 'bk-amt', '<input class="mc-input mc-mono" id="bk-amt" data-keep="bk-amt" type="number" min="1" step="100" value="5000">', 'CR') +
        '<div class="mc-row mc-row--between"><span class="mc-dim mc-fs-11">操作</span>' +
        '<span class="mc-mono mc-fs-12">' +
        u.btn('存入', 'data-act="bk-deposit"', 'ghost') + ' ' +
        u.btn('取出', 'data-act="bk-withdraw"', 'ghost') + ' ' +
        u.btn('借款', 'data-act="bk-loan"', 'hazard') + '</span></div></div>';
      h += u.card('资金操作', form, { no: '01', sub: 'BANK' });

      var lh = '';
      for (var i = 0; i < loans.length; i++) {
        var l = loans[i];
        lh += '<tr><td class="mc-code">' + u.esc(l.id) + '</td>' +
          '<td>' + u.esc(l.kind || 'term') + '</td>' +
          '<td class="mc-n">' + u.num(l.principal, 2) + '</td>' +
          '<td class="mc-n">' + u.num(l.balance, 2) + '</td>' +
          '<td class="mc-n">' + u.pct(l.apr, 2) + '</td>' +
          '<td>' + u.dayStr(l.nextPaymentDay) + '</td>' +
          '<td class="mc-n">' + u.num(l.paymentsLeft, 0) + '</td>' +
          '<td class="mc-n">' + u.btn('还款', 'data-act="bk-repay" data-id="' + l.id + '"', 'ghost') + '</td></tr>';
      }
      h += u.card('贷款', u.tbl(['编号', '类型', { t: '本金', n: true }, { t: '余额', n: true },
        { t: 'APR', n: true }, '下期', { t: '期数', n: true }, { t: '', n: true }], lh,
        { emptyT: '没有贷款', emptyH: '可贷额度 ' + u.num(credit, 0) + ' CR', dense: true }), { no: '02' });

      var bh = '';
      var cs = S.countries || [];
      for (var c = 0; c < cs.length; c++) {
        var ct = cs[c];
        var b = ct.banks || {};
        bh += '<tr><td>' + u.esc(ct.name) + '</td><td class="mc-code">' + u.esc(ct.currency) + '</td>' +
          '<td class="mc-n">' + u.ratio(b.car, 1) + '</td>' +
          '<td class="mc-n">' + u.ratio(b.leverageRatio, 1) + '</td>' +
          '<td class="mc-n">' + u.num(b.deposits, 0) + '</td>' +
          '<td class="mc-n">' + u.num(b.loans, 0) + '</td>' +
          '<td>' + u.tag(b.status || 'ok', b.status === 'ok' ? 'ok' : 'warn') + '</td>' +
          '<td class="mc-n">' + u.num(ct.policyRate, 2) + '%</td></tr>';
      }
      h += u.card('各国银行业', u.tbl(['国家', '货币', { t: 'CAR', n: true }, { t: '杠杆率', n: true },
        { t: '存款', n: true }, { t: '贷款', n: true }, '状态', { t: '政策利率', n: true }], bh,
        { emptyT: '无数据', dense: true }), { no: '03' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 07 保险 ──────────────────────────────────────────────────────── */

  var insurance = {
    render: function (S, u) {
      var M = MC();
      var prods = [];
      try { prods = M.insurance.products() || []; } catch (e) { prods = []; }
      var active = S.insurances || [];
      var monthly = 0, cover = 0;
      for (var i = 0; i < active.length; i++) {
        monthly += Number(active[i].premium) || 0;
        cover += Number(active[i].coverage) || 0;
      }
      var health = (S.stats && S.stats.health) || 100;
      var h = u.strip([
        ['在保', u.num(active.length, 0), '份', active.length ? 'ok' : null],
        ['月费', u.num(monthly, 2), 'CR', null],
        ['总覆盖', u.num(cover, 2), 'CR', 'ok'],
        ['健康度', u.num(health, 0), '未投保冲击 -15', health < 60 ? 'hazard' : null]
      ]);

      var cards = '';
      for (var p = 0; p < prods.length; p++) {
        var d = prods[p];
        var owned = null;
        for (var a = 0; a < active.length; a++) if (active[a].productId === d.id || active[a].id === d.id) owned = active[a];
        var rows = [
          ['类别', u.esc(d.coverageType)],
          ['月费', u.num(d.premiumMonthly, 2) + ' CR'],
          ['自付额', u.num(d.copay, 2) + ' CR'],
          ['赔付上限', u.num(d.coverage, 2) + ' CR'],
          ['门槛层级', 'T' + u.num(d.minTier, 0)]
        ];
        cards += u.card(d.name, u.log(rows.map(function (r) {
          return ['·', r[0], r[1], null];
        })) + '<div class="mc-dim mc-fs-11">' + u.esc(d.desc) + '</div>' + u.rule() +
          (owned ? '<span class="mc-row mc-row--between"><span>' + u.tag('在保', 'ok', true) + '</span>' +
            u.btn('退保', 'data-act="ins-cancel" data-id="' + d.id + '"', 'ghost') + '</span>'
            : u.btn('投保', 'data-act="ins-buy" data-id="' + d.id + '"', 'hazard')),
          { no: 'P' + (p + 1), cls: owned ? 'mc-card--on' : null });
      }

      h += u.card('保单一览', u.tbl(['产品', '类别', { t: '月费', n: true }, { t: '覆盖', n: true }, { t: '自付', n: true }],
        active.map(function (x) {
          return '<tr><td>' + u.esc(x.name || x.productId) + '</td><td>' + u.esc(x.coverageType || '—') + '</td>' +
            '<td class="mc-n">' + u.num(x.premium, 2) + '</td><td class="mc-n">' + u.num(x.coverage, 2) + '</td>' +
            '<td class="mc-n">' + u.num(x.copay, 2) + '</td></tr>';
        }).join(''), { emptyT: '尚未投保', emptyH: '未投保时事故自付更高', dense: true }), { no: '01' });

      h += u.card('可投产品', cards || u.empty('无产品', ''), { no: '02', sub: '月度扣费' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 08 供应链 ────────────────────────────────────────────────────── */

  var supply = {
    render: function (S, u) {
      var M = MC();
      var chains = (S.supply && S.supply.chains) || [];
      var h = '';
      var total = 0, avgU = 0;
      for (var i = 0; i < chains.length; i++) {
        total += Number(chains[i].capacity) || 0;
        avgU += Number(chains[i].utilisation) || 0;
      }
      avgU = chains.length ? avgU / chains.length : 0;
      h += u.strip([
        ['产业链', u.num(chains.length, 0), '条', null],
        ['总产能', u.num(total, 0), '单位/日', null],
        ['平均利用率', u.ratio(avgU, 1), '', avgU > 0.9 ? 'hazard' : 'ok']
      ]);

      for (var c = 0; c < chains.length; c++) {
        var ch = chains[c];
        var det = null;
        try { det = M.supply.detail(S, ch.id); } catch (e) { det = null; }
        var lines = (det && det.lines) || [];
        var lr = '';
        for (var l = 0; l < lines.length; l++) {
          var x = lines[l];
          lr += '<tr><td class="mc-code">' + u.esc(x.id) + '</td><td>' + u.esc(x.name) + '</td>' +
            '<td class="mc-n">' + u.num(x.capacity, 0) + '</td>' +
            '<td class="mc-n">' + u.ratio(x.util, 0) + '</td>' +
            '<td class="mc-n">' + u.num(x.output, 0) + '</td>' +
            '<td class="mc-n">' + u.num(x.demand, 0) + '</td>' +
            '<td class="mc-n">' + u.num(x.inv, 0) + '</td>' +
            '<td class="mc-n">' + u.num(x.price, 2) + '</td>' +
            '<td class="mc-n">' + u.num(x.unitCost, 2) + '</td>' +
            '<td class="mc-n">' + colored(u, x.margin, u.ratio(x.margin, 1)) + '</td></tr>';
        }
        h += u.card(ch.name || ch.id,
          '<div class="mc-stack">' +
          meterLine(u, '产能利用率', u.ratio(ch.utilisation, 1), (Number(ch.utilisation) || 0) * 100,
            (Number(ch.utilisation) || 0) > 0.92 ? 'bad' : 'run') +
          meterLine(u, '毛利率', u.ratio(ch.margin, 1), Math.max(0, Math.min(100, (Number(ch.margin) || 0) * 400)), 'ok') +
          '</div>' + u.rule() +
          u.tbl(['产品', '名称', { t: '产能', n: true }, { t: '利用', n: true }, { t: '产出', n: true },
            { t: '需求', n: true }, { t: '库存', n: true }, { t: '售价', n: true }, { t: '成本', n: true },
            { t: '毛利', n: true }], lr, { emptyT: '无产线', dense: true }),
          {
            no: 'C' + (c + 1),
            act: u.btn('扩产', 'data-act="sp-plant" data-chain="' + ch.id + '"', 'ghost')
          });
      }
      if (!chains.length) h += u.card('产业链', u.empty('暂无产业链数据', ''), { no: '01' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 09 公司（总览 / 账本 / 股权董事会） ───────────────────────────── */

  function coList(S) {
    var M = MC();
    if (M && M.company && typeof M.company.list === 'function') {
      try { var out = M.company.list(S); if (out && out.length) return out; } catch (e) { /* fallthrough */ }
    }
    return (S && S.companies) || [];
  }

  function coSel(S) {
    var list = coList(S), pick = sk().cmp, sel = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === pick) sel = list[i];
    return sel || list[0] || null;
  }

  function coDetail(S, id) {
    var M = MC();
    if (M && M.company && typeof M.company.detail === 'function') {
      try { return M.company.detail(S, id); } catch (e) { /* ignore */ }
    }
    return null;
  }

  function coSelect(S, sel, id) {
    var list = coList(S);
    var h = '<select class="mc-select" id="' + id + '" aria-label="选择公司">';
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      h += '<option value="' + escHtml(c.id) + '"' + (sel && c.id === sel.id ? ' selected' : '') + '>' +
        escHtml(String(c.sym || '') + ' · ' + String(c.name || '')) + '</option>';
    }
    return h + '</select>';
  }

  function coPicker(S, sel) {
    return '<div class="mc-row mc-row--between mc-co-pick">' +
      '<span class="mc-dim mc-fs-11">选择公司 · 共 ' + coList(S).length + ' 家</span>' +
      coSelect(S, sel, 'mc-company-sel') + '</div>';
  }

  var company = {
    render: function (S, u) {
      var sel = coSel(S);
      var h = coPicker(S, sel);
      if (!sel) return h + u.card('公司', u.empty('暂无公司数据', ''), { no: '01' });
      var det = coDetail(S, sel.id) || sel;
      var chg = Number(det.changePct) || 0;
      var price = Number(det.price) || 0;
      var eps = Number(det.eps) || 0;
      var pe = eps > 0 ? price / eps : null;
      var st = det.stake || {};
      var bd = det.board || {};
      var seats = st.seats != null ? Number(st.seats) : Number(bd.playerSeats) || 0;
      var totalSeats = Number(bd.seats) || 5;
      var pct = Number(st.pct) || 0;

      h += u.strip([
        ['最新价', u.num(price, 2), String(det.sym || ''), chg >= 0 ? 'up' : 'dn'],
        ['涨跌', signedPct(u, chg, 2), '', chg >= 0 ? 'up' : 'dn'],
        ['总市值', u.num(det.mktCap, 0), 'CR', null],
        ['市盈率', pe == null ? '—' : u.num(pe, 1), '', null],
        ['持股比例', u.ratio(pct, 2), u.num(st.shares, 0) + ' 股', null],
        ['董事会席位', String(seats), '/ ' + totalSeats, seats > 0 ? 'ok' : null]
      ]);

      var actions = u.btn('去交易', 'data-act="mk-pick" data-sym="' + escHtml(String(det.sym || '')) + '"', 'hazard') + ' ' +
        u.btn('公司账本', 'data-act="go" data-page="company-ledger"', 'ghost') + ' ' +
        u.btn('股权与董事会', 'data-act="go" data-page="company-equity"', 'ghost');

      h += u.card(String(det.name || '') + ' · ' + String(det.sym || ''), 
        u.log([
          ['·', '行业', u.esc(det.sector || '—'), null],
          ['·', '国家', u.esc(det.countryName || det.countryId || '—'), null],
          ['·', 'CEO', u.esc(det.ceo || '—'), null],
          ['·', '最新价', '<b data-last="1">' + u.num(price, 2) + '</b> CR ' + colored(u, chg, signedPct(u, chg, 2)), null],
          ['·', '总市值', u.num(det.mktCap, 0) + ' CR', null]
        ]) +
        '<div class="mc-dim mc-fs-11">' + u.esc(det.desc || '') + '</div>' + u.rule() +
        '<div class="mc-btn-row">' + actions + '</div>',
        { no: '01', sub: String(det.ticker || det.sym || '') });

      var fin = [
        ['营收', u.num(det.revenue, 0) + ' CR'],
        ['净利', u.num(det.netIncome, 0) + ' CR'],
        ['净利率', u.ratio(Number(det.revenue) > 0 ? Number(det.netIncome) / Number(det.revenue) : 0, 2)],
        ['EPS', u.num(det.eps, 4)],
        ['现金', u.num(det.cash, 0) + ' CR'],
        ['负债', u.num(det.debt, 0) + ' CR'],
        ['净资产', u.num(det.equity, 0) + ' CR'],
        ['总股本', u.num(det.shares, 0) + ' 股'],
        ['派息率', u.ratio(det.payoutRatio, 1)],
        ['税率', u.ratio(det.taxRate, 1)]
      ];
      var fh = '<div class="mc-fin-grid">';
      for (var i = 0; i < fin.length; i++) {
        var good = fin[i][0] === '净利' ? Number(det.netIncome) >= 0 : true;
        fh += '<div class="mc-fin"><span class="mc-sm-dim">' + fin[i][0] + '</span><b class="' + (good ? '' : 'mc-dn') + '">' + fin[i][1] + '</b></div>';
      }
      fh += '</div>';
      h += u.card('财务摘要（最近一季）', fh, { no: '02', sub: 'CR · 每股口径' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  var companyLedger = {
    render: function (S, u) {
      var sel = coSel(S);
      var h = coPicker(S, sel);
      if (!sel) return h + u.card('公司账本', u.empty('暂无公司数据', ''), { no: '01' });
      var det = coDetail(S, sel.id) || sel;
      var qs = det.quarters || [];
      var last = det.lastQuarter || (qs.length ? qs[qs.length - 1] : null) || {};
      var lastDiv = (det.dividends && det.dividends.length) ? det.dividends[det.dividends.length - 1] : null;

      h += u.strip([
        ['营收（最近季）', u.num(last.revenue, 0), 'CR', null],
        ['净利（最近季）', u.num(last.netIncome, 0), 'CR', Number(last.netIncome) >= 0 ? 'ok' : 'bad'],
        ['EPS', u.num(last.eps, 4), '', null],
        ['每股股息', lastDiv ? u.num(lastDiv.perShare, 4) : '—', lastDiv ? u.dayStr(lastDiv.day) : '', null],
        ['期末现金', u.num(det.cash, 0), 'CR', null],
        ['派息率', u.ratio(det.payoutRatio, 1), '', null]
      ]);

      /* 季度报表（最近 8 季，新→旧） */
      var qr = '';
      var start = Math.max(0, qs.length - 8);
      for (var i = qs.length - 1; i >= start; i--) {
        var q = qs[i];
        qr += '<tr>' +
          '<td>' + u.dayStr(q.dayStart) + '—' + u.dayStr(q.dayEnd) + '</td>' +
          '<td class="mc-n">' + u.num(q.revenue, 0) + '</td>' +
          '<td class="mc-n">' + u.num(q.opex, 0) + '</td>' +
          '<td class="mc-n">' + u.num(q.tax, 0) + '</td>' +
          '<td class="mc-n">' + colored(u, q.netIncome, u.num(q.netIncome, 0)) + '</td>' +
          '<td class="mc-n">' + u.num(q.eps, 4) + '</td>' +
          '<td class="mc-n">' + u.num(q.cash, 0) + '</td>' +
          '<td class="mc-n">' + u.num(q.equity, 0) + '</td></tr>';
      }
      h += u.card('季度报表', u.tbl(['季区间', { t: '收入', n: true }, { t: '运营成本', n: true }, { t: '税', n: true },
        { t: '净利', n: true }, { t: 'EPS', n: true }, { t: '现金', n: true }, { t: '净资产', n: true }], qr,
        { emptyT: '尚无季度报表', emptyH: '推进时间完成首个季度后生成', dense: true, scroll: true }), { no: '01', sub: '最近 8 季' });

      /* 最近 8 季收入 / 净利 CSS 柱状 */
      var last8 = qs.slice(-8);
      var maxV = 0;
      for (var m = 0; m < last8.length; m++) {
        maxV = Math.max(maxV, Math.abs(Number(last8[m].revenue) || 0), Math.abs(Number(last8[m].netIncome) || 0));
      }
      var bars = '';
      for (var b = 0; b < last8.length; b++) {
        var q2 = last8[b];
        var rev = Math.abs(Number(q2.revenue) || 0);
        var net = Math.abs(Number(q2.netIncome) || 0);
        var rh = maxV > 0 ? Math.round(rev / maxV * 100) : 0;
        var nh = maxV > 0 ? Math.round(net / maxV * 100) : 0;
        bars += '<div class="mc-bars__col">' +
          '<div class="mc-bars__pair">' +
          '<i class="mc-bars__bar mc-bars__bar--rev" style="--mc-h:' + Math.max(rh, 2) + '%" title="收入 ' + u.num(q2.revenue, 0) + ' CR"></i>' +
          '<i class="mc-bars__bar mc-bars__bar--net' + (Number(q2.netIncome) < 0 ? ' is-neg' : '') + '" style="--mc-h:' + Math.max(nh, 2) + '%" title="净利 ' + u.num(q2.netIncome, 0) + ' CR"></i>' +
          '</div>' +
          '<span class="mc-bars__lbl">' + u.dayStr(q2.dayEnd) + '</span></div>';
      }
      h += u.card('最近 8 季收入 / 净利', last8.length
        ? '<div class="mc-bars"><div class="mc-bars__legend">' +
          '<span class="mc-bars__key"><i class="mc-bars__swatch mc-bars__swatch--rev"></i>收入</span>' +
          '<span class="mc-bars__key"><i class="mc-bars__swatch mc-bars__swatch--net"></i>净利</span>' +
          '<span class="mc-spacer"></span><span class="mc-dim mc-fs-11">单位 CR · 最近 8 季</span></div>' +
          '<div class="mc-bars__plot">' + bars + '</div></div>'
        : u.empty('尚无季度数据', '完成一个季度后显示柱状图'), { no: '02' });

      /* 分红 / 回购记录 */
      var divs = (det.dividends || []).slice(-10).reverse();
      var dr = '';
      for (var d = 0; d < divs.length; d++) {
        dr += '<tr><td>' + u.dayStr(divs[d].day) + '</td>' +
          '<td class="mc-n">' + u.num(divs[d].perShare, 4) + '</td>' +
          '<td class="mc-n">' + u.num(divs[d].total, 0) + '</td></tr>';
      }
      var bbs = (det.buybacks || []).slice(-10).reverse();
      var br = '';
      for (var k = 0; k < bbs.length; k++) {
        br += '<tr><td>' + u.dayStr(bbs[k].day) + '</td>' +
          '<td class="mc-n">' + u.num(bbs[k].shares, 0) + '</td>' +
          '<td class="mc-n">' + u.num(bbs[k].price, 2) + '</td>' +
          '<td class="mc-n">' + u.num(bbs[k].cost, 0) + '</td>' +
          '<td>' + (bbs[k].ai ? u.tag('AI', 'ghost') : u.tag('董事会', 'warn')) + '</td></tr>';
      }
      h += u.card('分红记录', u.tbl(['日期', { t: '每股股息', n: true }, { t: '合计', n: true }], dr,
        { emptyT: '尚无分红记录', dense: true }), { no: '03' });
      h += u.card('回购记录', u.tbl(['日期', { t: '股数', n: true }, { t: '均价', n: true }, { t: '金额', n: true }, '发起'], br,
        { emptyT: '尚无回购记录', dense: true }), { no: '04' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  function proposalLabel(p) {
    if (!p) return '';
    if (p.type === 'tender') return '要约收购 ' + (Number(p.targetPct) * 100).toFixed(0) + '% @ ' + (p.price != null ? p.price : '');
    if (p.type === 'proxy') return '代理权争夺' + (p.success ? '（成功）' : '（失败）');
    if (p.type === 'payout') return '派息提议 ' + (p.perShare != null ? p.perShare : '') + '/股';
    if (p.type === 'buyback') return (p.by === 'player' ? '股东大会回购 ' : '董事会回购 ') + (p.qty != null ? p.qty + ' 股' : '');
    if (p.type === 'issue') return '增发 ' + (p.qty != null ? p.qty + ' 股' : '');
    return String(p.type || '—');
  }

  var companyEquity = {
    render: function (S, u) {
      var sel = coSel(S);
      var h = coPicker(S, sel);
      if (!sel) return h + u.card('股权与董事会', u.empty('暂无公司数据', ''), { no: '01' });
      var B = null;
      try { B = MC().board.overview(S, sel.id); } catch (e) { B = null; }
      if (!B) return h + u.card('股权与董事会', u.empty('无法读取董事会数据', ''), { no: '01' });

      var pct = Number(B.stakePct) || 0;
      var seats = Number(B.playerSeats) || 0;
      var total = Number(B.seats) || 5;
      var own = Number(B.ownershipSeats) || 0;
      var proxy = (B.proxyActive && Number(B.proxySeat) > 0) ? 1 : 0;
      var thresholds = B.thresholds || [0.05, 0.15, 0.30];
      var ctrl = Number(B.controlThreshold) || 0.5;
      var hasSeat = seats > 0 || !!B.control;

      h += u.strip([
        ['持股比例', u.ratio(pct, 2), '', pct >= ctrl ? 'ok' : null],
        ['董事会席位', String(seats), '/ ' + total, seats > 0 ? 'ok' : null],
        ['控制权', B.control ? '已控股' : '未控股', ctrl ? '控股线 ' + u.ratio(ctrl, 0) : '', B.control ? 'ok' : null],
        ['代理席位', B.proxyActive ? '生效中' : '无', B.proxyUntil ? '至 ' + u.dayStr(B.proxyUntil) : '', B.proxyActive ? 'ok' : null],
        ['现金', u.num(S.cash, 0), 'CR', null],
        ['最新价', u.num(B.price, 2), String(B.sym || ''), null]
      ]);

      /* 持股进度条 + 席位门槛 */
      var thText = '';
      for (var t = 0; t < thresholds.length; t++) {
        thText += (t ? ' / ' : '') + u.ratio(thresholds[t], 0);
      }
      h += u.card('持股进度', '<div class="mc-stack">' +
        meterLine(u, '当前持股（控股线 ' + u.ratio(ctrl, 0) + '）', u.ratio(pct, 2), Math.min(100, pct / Math.max(ctrl, 0.01) * 100), pct >= ctrl ? 'ok' : 'warn') +
        meterLine(u, '席位门槛进度', '已获 ' + seats + ' 席', Math.min(100, seats / Math.max(total, 1) * 100), seats > 0 ? 'ok' : 'warn') +
        '</div><div class="mc-dim mc-fs-11">席位门槛：' + thText + '；控股线：' + u.ratio(ctrl, 0) + '。</div>',
        { no: '01', sub: u.esc(String(B.name || '')) + ' · ' + String(B.sym || '') });

      /* 5 席可视化 */
      var seatHtml = '';
      for (var s = 0; s < total; s++) {
        var cls = 'mc-seat mc-seat--empty';
        var lbl = '其他';
        if (s < own) { cls = 'mc-seat mc-seat--player'; lbl = '你'; }
        else if (s < own + proxy) { cls = 'mc-seat mc-seat--proxy'; lbl = '代理'; }
        seatHtml += '<div class="' + cls + '" title="第 ' + (s + 1) + ' 席 · ' + lbl + '"><b>' + (s + 1) + '</b><span>' + lbl + '</span></div>';
      }
      h += u.card('董事会 ' + total + ' 席', '<div class="mc-seats" role="img" aria-label="董事会席位分布">' + seatHtml + '</div>' +
        '<div class="mc-dim mc-fs-11">你拥有 ' + own + ' 个持股席位' + (proxy ? ' + ' + proxy + ' 个代理席位' : '') + '；其余 ' + Math.max(0, total - own - proxy) + ' 席由其他股东控制。</div>' +
        (B.lastActionDay ? '<div class="mc-dim mc-fs-11">上次公司行动：' + u.dayStr(B.lastActionDay) + '</div>' : ''),
        { no: '02' });

      /* 要约收购表单 */
      var minPrice = (Number(B.price) || 0) * 1.05;
      h += u.card('要约收购', '<div class="mc-form-grid">' +
        u.field('目标比例 %', 'mc-tender-pct', '<input class="mc-input mc-input--num" id="mc-tender-pct" type="number" min="0.1" max="40" step="0.1" value="5">') +
        u.field('要约单价 CR', 'mc-tender-price', '<input class="mc-input mc-input--num" id="mc-tender-price" type="number" min="0" step="0.01" value="' + minPrice.toFixed(2) + '">') +
        '<div class="mc-field"><span class="mc-field__l">操作</span>' + u.btn('发起要约', 'data-act="co-tender" data-id="' + escHtml(String(B.id)) + '"', 'hazard') + '</div>' +
        '</div>' +
        '<div class="mc-dim mc-fs-11">单次要约上限 40% 流通盘；要约价须 ≥ 最新价 × 1.05（当前 ' + u.num(minPrice, 2) + ' CR）；现金不足或超限时直接显示原因。</div>',
        { no: '03', sub: '目标比例与单价' });

      /* 代理权争夺 */
      var proxyCost = Math.max(2000, (Number(B.mktCap) || 0) * 0.02);
      var proxyRate = Math.max(0.25, Math.min(0.85, 0.25 + pct * 2));
      h += u.card('代理权争夺', '<div class="mc-stack">' +
        u.row('基础成功率', u.ratio(proxyRate, 0) + '（受舆情影响，最高 85%）') +
        u.row('预计费用', u.num(proxyCost, 0) + ' CR') +
        u.row('代理席位期限', '成功后 90 天（1 个临时席位）') +
        '</div>' + u.rule() +
        u.btn('发起代理权争夺', 'data-act="co-proxy" data-id="' + escHtml(String(B.id)) + '"', 'ghost'),
        { no: '04' });

      /* 董事会提案：派息 / 回购 / 增发 */
      var dis = hasSeat ? '' : ' disabled';
      var propCls = hasSeat ? '' : ' mc-card--locked';
      var hint = hasSeat ? '' : '<div class="mc-hazard-band mc-hazard-band--label"><span>无董事会席位 · 需持股 ≥ ' +
        u.ratio(thresholds[0] || 0.05, 0) + ' 或赢得代理权争夺后才能提案</span></div>';
      h += u.card('董事会提案', hint +
        '<div class="mc-propose">' +
        '<div class="mc-propose__col"><b>派息</b>' +
        '<input class="mc-input mc-input--num" id="mc-prop-payout" type="number" min="0" step="0.01" placeholder="每股股息（留空用默认）"' + dis + '>' +
        u.btn('提交派息议案', 'data-act="co-propose" data-id="' + escHtml(String(B.id)) + '" data-type="payout"' + dis, 'ghost') +
        '</div>' +
        '<div class="mc-propose__col"><b>回购</b>' +
        '<input class="mc-input mc-input--num" id="mc-prop-buyback" type="number" min="1" step="1" placeholder="股数（留空按 1% 股本）"' + dis + '>' +
        u.btn('提交回购议案', 'data-act="co-propose" data-id="' + escHtml(String(B.id)) + '" data-type="buyback"' + dis, 'ghost') +
        '</div>' +
        '<div class="mc-propose__col"><b>增发</b>' +
        '<input class="mc-input mc-input--num" id="mc-prop-issue" type="number" min="1" step="1" placeholder="股数（留空按 1% 股本）"' + dis + '>' +
        u.btn('提交增发议案', 'data-act="co-propose" data-id="' + escHtml(String(B.id)) + '" data-type="issue"' + dis, 'ghost') +
        '</div>' +
        '</div>' +
        (hasSeat ? '' : '<div class="mc-dim mc-fs-11" id="mc-propose-hint">当前无董事会席位，提案按钮已禁用。</div>'),
        { no: '05', cls: propCls });

      /* 公司行动记录 */
      var props = (B.proposals || []).slice(-10).reverse();
      var pr = '';
      for (var p = 0; p < props.length; p++) {
        var rec = props[p];
        pr += '<tr><td>' + u.dayStr(rec.day) + '</td><td>' + u.esc(proposalLabel(rec)) + '</td>' +
          '<td class="mc-n">' + (rec.success === false ? u.tag('失败', 'bad') : (rec.ok === false ? u.tag('未通过', 'bad') : u.tag('已执行', 'ok'))) + '</td></tr>';
      }
      h += u.card('公司行动记录', u.tbl(['日期', '事项', { t: '结果', n: true }], pr,
        { emptyT: '尚无公司行动记录', dense: true }), { no: '06' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 09e 运营设施 ─────────────────────────────────────────────────── */

  var operations = {
    render: function (S, u) {
      var M = MC();
      var kinds = [];
      try { kinds = M.ops.kinds() || []; } catch (e) { kinds = []; }
      var sum = null;
      try { sum = M.ops.summary(S); } catch (e) { sum = null; }
      if (!sum) sum = { count: 0, incomePerDay: 0, upkeepPerDay: 0, netPerDay: 0, byKind: {} };
      var list = [];
      try { list = M.ops.list(S) || []; } catch (e) { list = S.facilities || []; }
      var countries = S.countries || [];
      var pickC = sk().opsCountry || (countries[0] && countries[0].id) || '';
      var pickK = sk().opsKind || (kinds[0] && kinds[0].kind) || '';

      var h = u.strip([
        ['设施数', u.num(sum.count, 0), '处', null],
        ['日收入', u.num(sum.incomePerDay, 2), 'CR', 'ok'],
        ['日维护', u.num(sum.upkeepPerDay, 2), 'CR', null],
        ['日净收入', u.num(sum.netPerDay, 2), 'CR', Number(sum.netPerDay) >= 0 ? 'ok' : 'bad'],
        ['现金', u.num(S.cash, 0), 'CR', null]
      ]);

      var cOpts = '';
      for (var c = 0; c < countries.length; c++) {
        var ct = countries[c];
        cOpts += '<option value="' + escHtml(ct.id) + '"' + (ct.id === pickC ? ' selected' : '') + '>' + escHtml(ct.name) + '</option>';
      }
      var kOpts = '';
      for (var i = 0; i < kinds.length; i++) {
        var kd = kinds[i];
        kOpts += '<option value="' + escHtml(kd.kind) + '"' + (kd.kind === pickK ? ' selected' : '') + '>' +
          escHtml(kd.name) + ' · ' + u.num(kd.baseCost, 0) + ' CR</option>';
      }

      h += u.card('新建设施',
        '<div class="mc-ops-bar">' +
        '<div class="mc-field"><label class="mc-field__l" for="mc-ops-kind">设施类型</label>' +
        '<select class="mc-select" id="mc-ops-kind">' + kOpts + '</select></div>' +
        '<div class="mc-field"><label class="mc-field__l" for="mc-ops-country">国家</label>' +
        '<select class="mc-select" id="mc-ops-country">' + cOpts + '</select></div>' +
        '<div class="mc-field"><span class="mc-field__l">操作</span>' + u.btn('建设', 'data-act="ops-build"', 'hazard') + '</div>' +
        '</div>' +
        '<div class="mc-dim mc-fs-11">每类设施上限 5 处、总计 12 处；收入随国家稳定性浮动。</div>',
        { no: '01' });

      /* 6 类设施卡片 */
      var byKind = sum.byKind || {};
      var fg = '<div class="mc-fac-grid">';
      for (var k = 0; k < kinds.length; k++) {
        var d = kinds[k];
        var n = Number(byKind[d.kind]) || 0;
        fg += '<div class="mc-fac' + (n >= 5 ? ' mc-fac--max' : '') + '">' +
          '<div class="mc-fac__hd"><b>' + u.esc(d.name) + '</b>' + u.tag('已建 ' + n + ' / 5', n >= 5 ? 'warn' : 'ghost') + '</div>' +
          u.log([
            ['·', '建设成本', u.num(d.baseCost, 0) + ' CR', null],
            ['·', '日产出', u.num(d.baseYield, 2) + ' CR', null],
            ['·', '日维护', u.num(d.baseUpkeep, 2) + ' CR', null],
            ['·', '最高等级', 'Lv.' + u.num(d.maxLevel, 0), null]
          ]) +
          '<div class="mc-dim mc-fs-11">' + u.esc(d.desc || '') + '</div>' +
          '</div>';
      }
      fg += '</div>';
      h += u.card('设施类型（' + kinds.length + ' 类）', kinds.length ? fg : u.empty('暂无设施类型', ''), { no: '02' });

      /* 已建列表 */
      var lr = '';
      for (var li = 0; li < list.length; li++) {
        var f = list[li];
        var cname = '';
        for (var cc = 0; cc < countries.length; cc++) if (countries[cc].id === f.countryId) cname = countries[cc].name;
        var maxed = f.upgradeCost == null;
        var net = (Number(f.incomePerDay) || 0) - (Number(f.upkeepPerDay) || 0);
        lr += '<tr data-fac="' + escHtml(String(f.id)) + '">' +
          '<td>' + u.esc(f.name) + '</td>' +
          '<td>' + u.esc(cname || f.countryId || '—') + '</td>' +
          '<td class="mc-n">Lv.' + u.num(f.level, 0) + '</td>' +
          '<td class="mc-n">' + u.num(f.incomePerDay, 2) + '</td>' +
          '<td class="mc-n">' + u.num(f.upkeepPerDay, 2) + '</td>' +
          '<td class="mc-n">' + colored(u, net, u.num(net, 2)) + '</td>' +
          '<td class="mc-n">' + (maxed ? u.tag('满级', 'ghost') : u.num(f.upgradeCost, 0) + ' CR') + '</td>' +
          '<td class="mc-n">' + u.num(f.sellValue, 0) + ' CR</td>' +
          '<td class="mc-n">' +
        (maxed ? '' : u.btn('升级', 'data-act="ops-upgrade" data-id="' + escHtml(String(f.id)) + '"', 'ghost') + ' ') +
          u.btn('出售', 'data-act="ops-sell" data-id="' + escHtml(String(f.id)) + '"', 'ghost') +
          '</td></tr>';
      }
      h += u.card('已建设施', u.tbl(['设施', '国家', '等级', { t: '日收入', n: true }, { t: '日维护', n: true },
        { t: '日净', n: true }, { t: '升级费', n: true }, { t: '售价', n: true }, { t: '操作', n: true }], lr,
        { emptyT: '尚未建设任何设施', emptyH: '选择类型与国家后点击建设', dense: true, scroll: true }),
        { no: '03', sub: '共 ' + list.length + ' 处' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 10 新闻中心 ──────────────────────────────────────────────────── */

  var NEWS_CATS = ['macro', 'company', 'rumor', 'market', 'regulatory', 'world'];
  var NEWS_CAT_LABEL = { macro: '宏观', company: '公司', rumor: '传闻', market: '市场', regulatory: '监管', world: '世界' };

  function newsState() {
    var k = sk();
    if (k.newsCat == null) k.newsCat = 'all';
    if (k.newsQ == null) k.newsQ = '';
    if (k.newsCo == null) k.newsCo = '';
    return k;
  }

  function newsQuery() {
    var k = newsState();
    return {
      cat: k.newsCat && k.newsCat !== 'all' ? k.newsCat : null,
      companyId: k.newsCo || null,
      q: k.newsQ || null,
      limit: 100
    };
  }

  function newsListHtml(S, u) {
    var list = [];
    try { list = MC().news.list(S, newsQuery()) || []; } catch (e) { list = []; }
    if (!list.length) {
      return u.empty('没有匹配的新闻', (sk().newsQ ? '换个关键词试试' : '推进时间或切换筛选生成新闻'));
    }
    var coNames = {};
    var cos = coList(S);
    for (var ci = 0; ci < cos.length; ci++) coNames[cos[ci].id] = String(cos[ci].sym || '') + ' · ' + String(cos[ci].name || '');
    var h = '';
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      var cat = n.cat || 'macro';
      var coName = n.companyId ? (coNames[n.companyId] || n.companyId) : '';
      h += '<article class="mc-news-card' + (n.read ? '' : ' mc-news-card--unread') + '" data-act="nw-read" data-id="' + escHtml(String(n.id)) + '" tabindex="0" role="button" aria-label="' + escHtml(n.title || '新闻') + '">' +
        '<div class="mc-news-card__hd">' +
        '<span class="mc-news-card__time">' + u.dayStr(n.day) + ' ' + u.pad(n.hour, 2) + ':00</span>' +
        '<span class="mc-news-card__cat">' + u.tag(NEWS_CAT_LABEL[cat] || cat, n.highImpact ? 'bad' : 'ghost') + '</span>' +
        (n.read ? '' : '<span class="mc-news-card__new">' + u.tag('未读', 'warn', true) + '</span>') +
        '<span class="mc-spacer"></span>' +
        (coName ? '<span class="mc-news-card__co">' + u.esc(coName) + '</span>' : '') +
        '<span class="mc-news-card__src">' + u.esc(n.source || 'wire') + '</span>' +
        '</div>' +
        '<div class="mc-news-card__title">' + u.esc(n.title || '') + '</div>' +
        '<div class="mc-news-card__body">' + u.esc(n.body || '') + '</div>' +
        (n.rumor ? '<div class="mc-news-card__foot">' + u.tag('传闻 · 未经证实', 'warn') + '</div>' : '') +
        '</article>';
    }
    return h;
  }

  function refreshNewsList() {
    var S = live();
    if (!S) return;
    var u = (global.MCUI && global.MCUI.u) || null;
    if (!u) return;
    var host = doc.getElementById('mc-news-list');
    if (host) host.innerHTML = newsListHtml(S, u);
    try {
      var sm = MC().news.summary(S);
      var unEl = doc.getElementById('mc-news-unread');
      if (unEl) unEl.textContent = u.num(sm.unread, 0);
      var totEl = doc.getElementById('mc-news-total');
      if (totEl) totEl.textContent = u.num(sm.total, 0);
      var cntEl = doc.getElementById('mc-news-count');
      if (cntEl) cntEl.textContent = u.num(doc.querySelectorAll('#mc-news-list .mc-news-card').length, 0);
    } catch (e) { /* ignore */ }
  }

  var news = {
    render: function (S, u) {
      newsState();
      var k = sk();
      var cats = [['all', '全部']];
      for (var i = 0; i < NEWS_CATS.length; i++) cats.push([NEWS_CATS[i], NEWS_CAT_LABEL[NEWS_CATS[i]]]);
      var sm = null;
      try { sm = MC().news.summary(S); } catch (e) { sm = null; }
      if (!sm) sm = { total: 0, unread: 0, byCat: {} };
      var count = 0;
      try { count = MC().news.list(S, newsQuery()).length; } catch (e) { count = 0; }
      var cos = coList(S);

      var seg = '<div class="mc-seg mc-news-cats" role="group" aria-label="新闻类别">';
      for (var j = 0; j < cats.length; j++) {
        var on = String(cats[j][0]) === String(k.newsCat);
        seg += '<button class="mc-seg__btn' + (on ? ' on' : '') + '" type="button" data-act="nw-cat" data-news-cat="' + cats[j][0] +
          '" aria-pressed="' + (on ? 'true' : 'false') + '">' + cats[j][1] +
          ' <span class="mc-dim">' + (cats[j][0] === 'all' ? u.num(sm.total, 0) : u.num((sm.byCat && sm.byCat[cats[j][0]]) || 0, 0)) + '</span></button>';
      }
      seg += '</div>';

      var coOpts = '<option value="">全部公司</option>';
      for (var c = 0; c < cos.length; c++) {
        coOpts += '<option value="' + escHtml(cos[c].id) + '"' + (k.newsCo === cos[c].id ? ' selected' : '') + '>' +
          escHtml(String(cos[c].sym || '') + ' · ' + String(cos[c].name || '')) + '</option>';
      }

      var h = u.strip([
        ['新闻总数', u.num(sm.total, 0), '条', null],
        ['未读', u.num(sm.unread, 0), '条', sm.unread ? 'hazard' : null],
        ['当前筛选', '<span id="mc-news-count">' + u.num(count, 0) + '</span>', '条', null]
      ]);

      h += u.card('新闻筛选',
        '<div class="mc-news-toolbar">' +
        '<input class="mc-input mc-news-search" id="mc-news-q" type="search" placeholder="搜索标题 / 正文…" value="' + u.esc(k.newsQ) + '" aria-label="搜索新闻">' +
        '<select class="mc-select" id="mc-news-company" aria-label="按公司筛选">' + coOpts + '</select>' +
        '<span class="mc-spacer"></span>' +
        '<span class="mc-dim mc-fs-11">未读 <b id="mc-news-unread">' + u.num(sm.unread, 0) + '</b> / 共 <span id="mc-news-total">' + u.num(sm.total, 0) + '</span> 条</span>' +
        u.btn('全部已读', 'data-act="readall"', 'ghost') +
        '</div>' + seg,
        { no: '01', sub: '类别 · 公司 · 关键词' });

      h += u.card('新闻流',
        '<div class="mc-news-list" id="mc-news-list">' + newsListHtml(S, u) + '</div>',
        { no: '02', sub: '点击卡片标记已读' });
      return h;
    },
    patch: function () { return false; },
    mount: function (root) {
      var q = doc.getElementById('mc-news-q');
      if (q) q.addEventListener('input', function () { sk().newsQ = q.value; refreshNewsList(); });
      var c = doc.getElementById('mc-news-company');
      if (c) c.addEventListener('change', function () { sk().newsCo = c.value; refreshNewsList(); });
      return false;
    }
  };

  /* ── 11 日志 ──────────────────────────────────────────────────────── */

  var LEVELS = [['all', '全部'], ['info', '信息'], ['warn', '警示'], ['bad', '风险']];

  var journal = {
    render: function (S, u) {
      var lv = sk().jrLevel || 'all';
      var all = [];
      try { all = MC().events.all(S) || []; } catch (e) { all = S.journal || []; }
      var rows = [];
      for (var i = all.length - 1; i >= 0; i--) {
        var e = all[i];
        if (lv !== 'all' && e.level !== lv) continue;
        if (rows.length >= 200) break;
        rows.push([
          u.dayStr(e.day) + ' ' + u.pad(e.hour, 2) + ':' + u.pad(e.minute || 0, 2),
          String(e.sym || kindLabel(e.kind) || '·'),
          u.esc(e.text) + (e.amount ? ' <span class="mc-dim mc-fs-11">' + u.signedCr(e.amount, 2) + '</span>' : ''),
          e.level === 'bad' ? 'bad' : e.level === 'warn' ? 'warn' : null
        ]);
      }
      var h = segs(LEVELS, lv, 'jr-level', 'level');
      h += u.strip([['日志条数', u.num(all.length, 0), '条', null], ['本次显示', u.num(rows.length, 0), '条', null]]);
      h += u.card('操作日志', rows.length ? u.log(rows) : u.empty('暂无日志', '交易与结算都会留痕'), { no: '01' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 12 评级 ──────────────────────────────────────────────────────── */

  var rank = {
    render: function (S, u) {
      var sc = S.score || {};
      var dims = sc.dimensions || {};
      var hist = [];
      try { hist = MC().score.history(S) || []; } catch (e) { hist = []; }
      var vals = hist.map(function (x) { return (Number(x.value) || 0) * 100; });
      if (vals.length < 2) vals = [0, (Number(sc.score100) || 0)];

      var h = u.strip([
        ['评级', String(sc.grade || sc.rating || '—'), String(sc.name || ''), 'hazard'],
        ['综合分', u.num(sc.score100, 0), '/100', null],
        ['净值', u.num(sc.netWorth, 2), 'CR', null],
        ['收益率', signedPct(u, sc.totalReturnPct, 2), '', null],
        ['最大回撤', u.pct(sc.maxDrawdownPct, 2), '', null],
        ['胜率', u.ratio(sc.winRate, 1), u.num(sc.trades, 0) + ' 笔', null]
      ]);

      h += u.card('评分走势', u.spark('rk-score', vals, vals[vals.length - 1] >= vals[0] ? 'up' : 'dn'),
        { no: '01', sub: hist.length ? u.dayStr(hist[0].day) + ' — ' + u.dayStr(hist[hist.length - 1].day) : '' });

      var names = { netWorth: '净值规模', ret: '收益率', drawdown: '回撤控制', winRate: '胜率', execution: '执行质量' };
      var mh = '';
      var keys = ['netWorth', 'ret', 'drawdown', 'winRate', 'execution'];
      for (var i = 0; i < keys.length; i++) {
        var d = dims[keys[i]] || {};
        mh += meterLine(u, names[keys[i]] + '（权重 ' + u.ratio(d.weight, 0) + '）',
          u.num(d.score, 0), (Number(d.score) || 0), (Number(d.score) || 0) > 66 ? 'ok' : 'warn');
      }
      h += u.card('评分维度', '<div class="mc-stack">' + mh + '</div>', { no: '02' });

      var tiers = [];
      try { tiers = MC().score.TIERS || []; } catch (e) { tiers = []; }
      var tr = '';
      for (var t = 0; t < tiers.length; t++) {
        var g = tiers[t];
        var on = String(g.tier) === String(sc.tier);
        tr += '<tr' + (on ? ' class="is-on"' : '') + '><td class="mc-n">' + u.num(g.min, 0) + '</td>' +
          '<td>' + u.esc(g.rating || '') + '</td><td>' + u.esc(g.name || '') + '</td>' +
          '<td>' + u.esc(g.title || '') + '</td>' +
          '<td class="mc-n">' + (on ? u.tag('当前', 'warn', true) : '—') + '</td></tr>';
      }
      h += u.card('声誉阶梯', u.tbl([{ t: '门槛', n: true }, '等级', '代号', '称号', { t: '', n: true }], tr,
        { emptyT: '无阶梯数据', dense: true }), { no: '03' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  /* ── 13 设置（页内摘要；完整设置在弹窗里） ────────────────────────── */

  var settings = {
    render: function (S, u) {
      var st = S.settings || {};
      var h = u.strip([
        ['版本', u.version(), 'TALOS-II · 实验版', 'hazard'],
        ['存档位', u.num(slotCount(), 0), '个', null],
        ['默认杠杆', u.num(st.defaultLeverage, 0) + '×', '上限 ' + u.num(st.maxLeverage, 0) + '×', null]
      ]);
      h += u.card('当前设置', u.log([
        ['·', '默认杠杆', u.num(st.defaultLeverage, 0) + '×', null],
        ['·', '下单确认', st.confirmOrder ? '开' : '关', null],
        ['·', '自动存档', st.autosave ? '开' : '关', null],
        ['·', '音效', st.soundOn ? '开' : '关', null],
        ['·', '语言', u.esc(st.locale || 'zh-Hans'), null]
      ]) + u.rule() + u.btn('打开设置', 'data-act="opensettings"', 'hazard'),
        { no: '01' });

      h += u.card('快捷键', u.log([
        ['SPACE', '推进一天', '走完 24 小时并结算', 'ok'],
        ['1–9', '切换页面', '总览 / 行情 / 交易台 …', null],
        ['CTRL+S', '存档', '打开存档面板', null],
        ['S', '设置', '打开设置弹窗', null],
        ['M', '消息中心', '新闻 / 日志 / 日历', null],
        ['ESC', '关闭', '收起当前弹层', null],
        ['F2', '视效档', '切换终端特效强度', null]
      ]), { no: '02' });
      return h;
    },
    patch: function () { return false; },
    mount: function () { return false; }
  };

  function slotCount() {
    try { return Object.keys(MC().slots() || {}).length; } catch (e) { return 0; }
  }

  /* ── 交易台即时预览（app.js onChange → MCPages.preview） ──────────── */

  function readTradeForm() {
    var k = tradeState();
    var el;
    el = doc.getElementById('td-qty');
    if (el && el.value !== '') k.qty = Number(el.value) || k.qty;
    el = doc.getElementById('td-lev');
    if (el && el.value !== '') k.lev = Number(el.value) || k.lev;
    el = doc.getElementById('td-type');
    if (el && el.value) k.type = el.value;
    el = doc.getElementById('trade-px') || doc.getElementById('td-limit');
    if (el && el.value !== '') k.limit = Number(el.value);
    return k;
  }

  function preview(S, u) {
    var host = doc.getElementById('td-est');
    if (!host) return false;
    readTradeForm();
    host.innerHTML = estHtml(S, u);
    return true;
  }

  /* ── v0.2 实时模式局部刷新（ui.js liveBeat 调用；不整页重渲染） ──── */

  function refreshMarket() {
    var u = (global.MCUI && global.MCUI.u) || null;
    if (!u) return false;
    var S = snap();
    var sym = marketSym(S);
    var kk = sk().mkKind || 'all';
    var tf = tfNow();
    var qe = doc.getElementById('mc-market-quote');
    if (qe) swapHtml(qe, quoteHeadHtml(u, S, sym));
    var lb = doc.querySelector('#mc-market-list [data-mlist-body]');
    if (lb) {
      var lsc = lb.scrollTop;
      lb.innerHTML = listRowsHtml(u, S, sym, kk);
      lb.scrollTop = lsc;
    }
    var be = doc.getElementById('mc-market-book');
    if (be) {
      var bb = be.querySelector('[data-book-body]');
      if (bb) {
        armBookScroll('mc-market-book', bb);
        var bst = bookView('mc-market-book');
        var bsc = bb.scrollTop;
        bst.auto = bsc;
        bb.innerHTML = bookInnerHtml(u, S, sym, BOOK_LEVELS);
        bb.scrollTop = bsc;
      }
    }
    var te = doc.getElementById('mc-market-tape');
    if (te) {
      var tb = te.querySelector('[data-tape-body]');
      if (tb) tb.innerHTML = tapeInnerHtml(u, S, sym, 30);
    }
    if (marketChart && typeof marketChart.update === 'function') {
      updateChart(marketChart, S, sym, tf);
    }
    return true;
  }

  function refreshTrade() {
    var u = (global.MCUI && global.MCUI.u) || null;
    if (!u) return false;
    var S = snap();
    var k = tradeState();
    var sym = k.sym;
    var tf = tfNow();
    var qe = doc.getElementById('mc-trade-quote');
    if (qe) swapHtml(qe, tradeQuoteInner(u, S, sym));
    var be = doc.getElementById('mc-trade-book');
    if (be) {
      var bb = be.querySelector('[data-book-body]');
      if (bb) {
        armBookScroll('mc-trade-book', bb);
        var bst = bookView('mc-trade-book');
        var bsc = bb.scrollTop;
        bst.auto = bsc;
        bb.innerHTML = bookInnerHtml(u, S, sym, BOOK_LEVELS_TRADE);
        bb.scrollTop = bsc;
      }
    }
    if (tradeChart && typeof tradeChart.update === 'function') {
      updateChart(tradeChart, S, sym, tf);
    }
    try { preview(S, u); } catch (e2) { /* 输入期容错 */ }
    return true;
  }

  /* ── 动作表 ───────────────────────────────────────────────────────── */

  function numInput(id, fallback) {
    var el = doc.getElementById(id);
    var v = el ? Number(el.value) : NaN;
    return isFinite(v) && v > 0 ? v : fallback;
  }

  function ok(r) { return r && r.ok; }
  function why(r) {
    if (!r) return '未执行';
    if (r.ok) return null;
    if (r.why) return String(r.why);
    var u = (global.MCUI && global.MCUI.u) || null;
    return u ? u.errOf(r.code) : String(r.code || '失败');
  }

  var actions = {
    /* 行情 */
    'mk-kind': function (el) {
      sk().mkKind = el.getAttribute('data-kind') || 'all';
      return { refresh: true };
    },
    'mk-sym': function (el) {
      var sym = el.getAttribute('data-sym');
      if (!sym) return { refresh: false };
      sk().sym = sym;
      return { refresh: true };
    },
    'mk-tf': function (el) {
      var tf = el.getAttribute('data-tf') || '1m';
      if (!TF_OK[tf]) tf = '1m';
      sk().mkTf = tf;
      return { refresh: true };
    },
    'book-pick': function (el) {
      var sym = el.getAttribute('data-sym') || sk().sym;
      var px = Number(el.getAttribute('data-px'));
      var side = el.getAttribute('data-side') === 'ask' ? 'buy' : 'sell';
      if (!sym || !isFinite(px) || px <= 0) return { refresh: false, toast: '无效档位', kind: 'bad' };
      var k = sk();
      k.sym = sym;
      k.side = side;
      k.type = 'limit';
      k.limit = px;
      /* 与交易台 data-keep 回填保持一致（td-type 有 data-keep；trade-px 由 k.limit 渲染） */
      k['td-type'] = 'limit';
      var onTrade = !!(global.MCUI && typeof global.MCUI.page === 'function' && global.MCUI.page() === 'trade');
      if (onTrade) return { refresh: true };
      if (global.MCUI && typeof global.MCUI.go === 'function') global.MCUI.go('trade');
      return { refresh: false };
    },
    'mk-pick': function (el) {
      var sym = el.getAttribute('data-sym');
      sk().sym = sym;
      if (global.MCUI) global.MCUI.go('trade');
      return { refresh: false };
    },
    'watch-del': function (el) {
      var M = MC(), S = live();
      var r = null;
      try { r = M.engine.removeWatch(el.getAttribute('data-sym')); } catch (e) { r = null; }
      return { toast: ok(r) ? '已移出自选' : (why(r) || '移除失败'), kind: ok(r) ? 'ok' : 'bad' };
    },

    /* 交易台 */
    'td-pick': function (el) {
      sk().sym = el.getAttribute('data-sym');
      sk().limit = null;
      return { refresh: true };
    },
    'td-side': function (el) {
      sk().side = el.getAttribute('data-side') === 'sell' ? 'sell' : 'buy';
      return { refresh: true };
    },
    'trade-submit': function (el, u) {
      var S = live();
      var k = readTradeForm();
      var q = quote(S, k.sym);
      var cap = q ? (Number(q.lev) || 1) : Number(k.lev) || 1;
      var levRaw = Number(k.lev) || 1;
      var lev = Math.min(levRaw, cap);
      var req = {
        sym: k.sym, side: k.side, type: k.type, qty: Number(k.qty),
        lev: lev, limit: k.type === 'limit' ? Number(k.limit) : null
      };

      function place() {
        var r = null;
        try { r = MC().order(req); } catch (e) { r = { ok: false, code: 'E_INTERNAL' }; }
        if (!ok(r)) return { toast: '下单失败：' + why(r), kind: 'bad' };
        var filled = Number(r.order && r.order.filled) || 0;
        var msg = (req.side === 'buy' ? '买入 ' : '卖出 ') + req.sym + ' · 成交 ' + filled + ' / ' + req.qty;
        if (lev < levRaw) msg += ' · 杠杆已按上限 ' + lev + '×';
        flashTrade();
        markRowEnter(req.sym);
        return { toast: msg, kind: 'ok' };
      }

      // 下单前二次确认（S.settings.confirmOrder 默认 true）：凭证即确认框正文，数字同源
      if ((S.settings || {}).confirmOrder !== false && u && typeof u.confirm === 'function') {
        u.confirm({
          title: '确认下单 · ' + req.sym,
          body: estHtml(S, u),
          okText: '下单',
          ok: function () {
            var out = place();
            if (u.toast) u.toast(out.toast, out.kind);
            if (global.MCUI && typeof global.MCUI.go === 'function') global.MCUI.go('trade', { silent: true });
          }
        });
        return { refresh: false };
      }
      return place();
    },
    'td-cancel': function (el) {
      var r = null;
      try { r = MC().cancel(el.getAttribute('data-id')); } catch (e) { r = null; }
      return { toast: ok(r) ? '已撤单' : ('撤单失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },

    /* 持仓 */
    'pos-close': function (el) {
      var sym = el.getAttribute('data-sym');
      var r = null;
      try { r = MC().close(sym); } catch (e) { r = null; }
      if (!ok(r)) return { toast: '平仓失败：' + why(r), kind: 'bad' };
      if (!prefersReduced()) {
        var row = el.closest ? el.closest('tr') : null;
        if (row) {
          row.classList.add('mc-row-exit');
          if (rowTimer) global.clearTimeout(rowTimer);
          rowTimer = global.setTimeout(function () {
            rowTimer = null;
            if (global.MCUI && typeof global.MCUI.render === 'function') {
              global.MCUI.render('positions');
              if (typeof global.MCUI.patch === 'function') global.MCUI.patch();
            }
          }, 210);
          return { toast: '已平仓 ' + sym, kind: 'ok', refresh: false };
        }
      }
      return { toast: '已平仓 ' + sym, kind: 'ok' };
    },

    /* K 线纵轴范围切换（自适应 / 全幅） */
    'mk-scale': function (el) {
      var sc = el.getAttribute('data-scale') === 'wide' ? 'wide' : 'auto';
      sk().mkScale = sc;
      return { refresh: true };
    },

    /* 银行 */
    'bk-deposit': function () {
      var amt = numInput('bk-amt', 1000);
      var r = null;
      try { r = MC().deposit({ amount: amt }); } catch (e) { r = null; }
      return { toast: ok(r) ? '存入 ' + amt + ' CR' : ('存款失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },
    'bk-withdraw': function () {
      var amt = numInput('bk-amt', 1000);
      var r = null;
      try { r = MC().withdraw({ amount: amt }); } catch (e) { r = null; }
      return { toast: ok(r) ? '取出 ' + amt + ' CR' : ('取款失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },
    'bk-loan': function () {
      var amt = numInput('bk-amt', 1000);
      var r = null;
      try { r = MC().finance.loanOpen(live(), { amount: amt }); } catch (e) { r = null; }
      return { toast: ok(r) ? '借款 ' + amt + ' CR' : ('借款失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },
    'bk-repay': function (el) {
      var id = el.getAttribute('data-id');
      var amt = numInput('bk-amt', 1000);
      var r = null;
      try { r = MC().finance.loanRepay(live(), id, amt); } catch (e) { r = null; }
      return { toast: ok(r) ? '已还款 ' + amt + ' CR' : ('还款失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },

    /* 保险 */
    'ins-buy': function (el) {
      var r = null;
      try { r = MC().insurance.buy(live(), el.getAttribute('data-id')); } catch (e) { r = null; }
      return { toast: ok(r) ? '投保成功' : ('投保失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },
    'ins-cancel': function (el) {
      var r = null;
      try { r = MC().insurance.cancel(live(), el.getAttribute('data-id')); } catch (e) { r = null; }
      return { toast: ok(r) ? '已退保' : ('退保失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },

    /* 供应链 */
    'sp-plant': function (el) {
      var chain = el.getAttribute('data-chain');
      var r = null;
      try { r = MC().supply.plant(live(), { chainId: chain }); } catch (e) { r = null; }
      return { toast: ok(r) ? '已扩建产线 · ' + chain : ('扩建失败：' + why(r)), kind: ok(r) ? 'ok' : 'bad' };
    },

    /* 公司 */
    'cmp-pick': function (el) {
      var id = '';
      if (el && el.value) id = el.value;
      else if (el && el.getAttribute) id = el.getAttribute('data-id') || '';
      if (id) sk().cmp = id;
      return { refresh: true };
    },
    'co-tender': function (el) {
      var id = el.getAttribute('data-id');
      var pctEl = doc.getElementById('mc-tender-pct');
      var pxEl = doc.getElementById('mc-tender-price');
      var pct = (Number(pctEl ? pctEl.value : 0) || 0) / 100;
      var price = Number(pxEl ? pxEl.value : 0) || 0;
      var r = null;
      try { r = MC().board.tenderOffer(live(), id, pct, price); } catch (e) { r = null; }
      return {
        toast: ok(r) ? ('要约收购成功 · ' + r.qty + ' 股 @ ' + r.avgPrice) : ('要约收购失败：' + why(r)),
        kind: ok(r) ? 'ok' : 'bad'
      };
    },
    'co-proxy': function (el) {
      var id = el.getAttribute('data-id');
      var r = null;
      try { r = MC().board.proxyFight(live(), id); } catch (e) { r = null; }
      if (!ok(r)) return { toast: '代理权争夺失败：' + why(r), kind: 'bad' };
      return { toast: r.success ? '代理权争夺成功 · 获得临时席位' : '代理权争夺失败', kind: r.success ? 'ok' : 'bad' };
    },
    'co-propose': function (el) {
      var id = el.getAttribute('data-id');
      var type = el.getAttribute('data-type') || 'payout';
      var inpId = type === 'payout' ? 'mc-prop-payout' : (type === 'buyback' ? 'mc-prop-buyback' : 'mc-prop-issue');
      var inp = doc.getElementById(inpId);
      var raw = inp && String(inp.value || '').trim() !== '' ? Number(inp.value) : null;
      if (raw != null && !isFinite(raw)) return { toast: '请输入有效数字', kind: 'bad' };
      var opts = {};
      if (type === 'payout') { if (raw != null) opts.perShare = raw; }
      else if (raw != null) { opts.qty = raw; }
      var r = null;
      try { r = MC().board.propose(live(), id, type, opts); } catch (e) { r = null; }
      if (!ok(r)) return { toast: '议案未通过：' + why(r), kind: 'bad' };
      var label = type === 'payout' ? '派息' : (type === 'buyback' ? '回购' : '增发');
      return { toast: '议案通过 · ' + label, kind: 'ok' };
    },

    /* 运营设施 */
    'ops-build': function () {
      var kindEl = doc.getElementById('mc-ops-kind');
      var cEl = doc.getElementById('mc-ops-country');
      var kind = kindEl ? kindEl.value : (sk().opsKind || '');
      var cid = cEl ? cEl.value : (sk().opsCountry || '');
      if (kind) sk().opsKind = kind;
      if (cid) sk().opsCountry = cid;
      var r = null;
      try { r = MC().ops.build(live(), kind, cid); } catch (e) { r = null; }
      return {
        toast: ok(r) ? ('已建成 ' + ((r.facility && r.facility.name) || '设施')) : ('建设失败：' + why(r)),
        kind: ok(r) ? 'ok' : 'bad'
      };
    },
    'ops-upgrade': function (el) {
      var r = null;
      try { r = MC().ops.upgrade(live(), el.getAttribute('data-id')); } catch (e) { r = null; }
      return {
        toast: ok(r) ? ('已升级至 Lv.' + ((r.facility && r.facility.level) || 2)) : ('升级失败：' + why(r)),
        kind: ok(r) ? 'ok' : 'bad'
      };
    },
    'ops-sell': function (el) {
      var r = null;
      try { r = MC().ops.sell(live(), el.getAttribute('data-id')); } catch (e) { r = null; }
      return {
        toast: ok(r) ? ('已出售 · 返还 ' + r.refund + ' CR') : ('出售失败：' + why(r)),
        kind: ok(r) ? 'ok' : 'bad'
      };
    },

    /* 新闻中心 */
    'nw-cat': function (el) {
      sk().newsCat = el.getAttribute('data-news-cat') || 'all';
      return { refresh: true };
    },
    'nw-read': function (el) {
      var id = el.getAttribute('data-id');
      var S = live();
      if (!S || !id) return { refresh: false };
      try {
        if (global.MC && global.MC.news && global.MC.news.markRead) global.MC.news.markRead(S, id);
        else if (global.MC && global.MC.events && global.MC.events.markRead) global.MC.events.markRead(S, id);
      } catch (e) { /* ignore */ }
      refreshNewsList();
      if (global.MCUI && typeof global.MCUI.patch === 'function') global.MCUI.patch();
      return { refresh: false };
    },

    /* 消息 / 日志 */
    'nw-kind': function (el) {
      sk().newsKind = el.getAttribute('data-kind') || 'all';
      return { refresh: true };
    },
    'jr-level': function (el) {
      sk().jrLevel = el.getAttribute('data-level') || 'all';
      return { refresh: true };
    }
  };

  /* ── 导出 ─────────────────────────────────────────────────────────── */

  global.MCPages = {
    overview: overview,
    market: market,
    trade: trade,
    positions: positions,
    risk: risk,
    bank: bank,
    insurance: insurance,
    supply: supply,
    company: company,
    'company-ledger': companyLedger,
    'company-equity': companyEquity,
    operations: operations,
    news: news,
    journal: journal,
    rank: rank,
    settings: settings,
    preview: preview,
    refreshMarket: refreshMarket,
    refreshTrade: refreshTrade,
    refreshNewsList: refreshNewsList,
    actions: actions
  };
})(typeof window !== 'undefined' ? window : this);
