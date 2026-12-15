/* ═══════════════════════════════════════════════════════════════════════════
 * MARGIN CALL · TALOS — app/js/ui.js
 * UI 工具箱：格式化 / 组件片段 / 路由 / 渲染循环 / 浮层 / 弹窗 / 设置 /
 *            消息中心 / 存档袖 / 动作分发。
 * 约束：只用 mc-theme.css 既有类名与 --mc-* 令牌；不改引擎、不碰 data。
 * 依赖：window.MC（引擎门面）、window.BakerFX（可选装饰层）、window.MCPages。
 * ══════════════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  var doc = global.document;

  /* ───────────────────────────── 常量 ─────────────────────────────────── */

  /* v0.3：16 页（guide §5.1）。顺序即快捷键 1-9 的取用顺序与页面容器顺序 */
  var PAGES = [
    'overview', 'market', 'trade', 'positions', 'risk', 'bank', 'insurance',
    'supply', 'company', 'company-ledger', 'company-equity', 'operations',
    'news', 'journal', 'rank', 'settings'
  ];

  var META = {
    overview: ['总览', 'OVERVIEW'],
    market: ['行情', 'MARKET'],
    trade: ['交易台', 'DESK-01'],
    positions: ['持仓', 'POSITIONS'],
    risk: ['风控', 'RISK'],
    bank: ['银行', 'BANK'],
    insurance: ['保险', 'INSURANCE'],
    supply: ['供应链', 'SUPPLY'],
    company: ['公司', 'COMPANY'],
    'company-ledger': ['公司账本', 'LEDGER'],
    'company-equity': ['股权与董事会', 'EQUITY'],
    operations: ['运营设施', 'OPERATIONS'],
    news: ['新闻中心', 'NEWS'],
    journal: ['日志', 'JOURNAL'],
    rank: ['评级', 'RATING'],
    settings: ['设置', 'SETTINGS']
  };

  /* 顶栏 10 组与组内页签（guide §5.1） */
  var GROUPS = ['overview', 'market', 'trade', 'account', 'risk', 'company', 'ops', 'rank', 'journal', 'settings'];
  var GROUP_PAGES = {
    overview: ['overview'],
    market: ['market', 'news'],
    trade: ['trade'],
    account: ['positions', 'bank', 'insurance'],
    risk: ['risk'],
    company: ['company', 'company-ledger', 'company-equity'],
    ops: ['operations', 'supply'],
    rank: ['rank'],
    journal: ['journal'],
    settings: ['settings']
  };
  var SUB_LABEL = {
    market: '行情', news: '新闻中心',
    positions: '持仓', bank: '银行', insurance: '保险',
    company: '公司总览', 'company-ledger': '账本', 'company-equity': '股权董事会',
    operations: '设施运营', supply: '供应链'
  };

  function groupOf(pid) {
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUP_PAGES[GROUPS[i]].indexOf(pid) >= 0) return GROUPS[i];
    }
    return 'overview';
  }

  var SLOT_NAMES = ['auto', 'slot1', 'slot2', 'slot3'];

  var U = {
    page: 'overview',
    ready: false,
    bound: false,
    keep: {},
    msgTab: 'news',
    dlg: null,
    auto: { speed: 1, timer: null },
    lastAuto: -1,
    tipTimer: null,
    confirmCb: null,
    audio: null,
    /* v0.2 实时模式（300ms / 分钟推进）：默认关 */
    live: { on: false, timer: null, busy: false }
  };

  /* ───────────────────────────── 小工具 ───────────────────────────────── */

  function pad(v, w) {
    var s = String(v);
    while (s.length < w) s = '0' + s;
    return s;
  }

  function $(id) { return doc.getElementById(id); }

  function qsa(sel, root) {
    return Array.prototype.slice.call((root || doc).querySelectorAll(sel));
  }

  function state() {
    return (global.MC && global.MC.state) ? global.MC.state() : (global.G || null);
  }

  /* 引擎真正在跑的局（动作要改它；MC.state() 是深拷贝，改了不会持久） */
  function liveState() {
    return (global.MC && global.MC.engine && typeof global.MC.engine.get === 'function')
      ? global.MC.engine.get() : state();
  }

  function setTxt(id, v) {
    var el = $(id);
    if (el && el.textContent !== String(v)) el.textContent = String(v);
  }

  function setHtml(id, v) {
    var el = $(id);
    if (el) el.innerHTML = v;
  }

  /* ───────────────────────────── 格式化 ───────────────────────────────── */

  var ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return ENT[ch]; });
  }

  function finite(v) {
    return typeof v === 'number' ? isFinite(v) : (v !== null && v !== '' && v !== undefined && isFinite(Number(v)));
  }

  /* 千分位整数/定点；非数字一律破折号。四舍五入后为 0 时不留负号（避免 -0 / -0.00） */
  function num(v, dp) {
    if (!finite(v)) return '—';
    var d = dp == null ? 0 : dp;
    var x = Number(v);
    var s = Math.abs(x).toFixed(d);
    var neg = x < 0 && !/^0(\.0*)?$/.test(s);
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + parts.join('.');
  }

  /* 金额：千分位 + CR 后缀 */
  function cr(v, dp) {
    return num(v, dp == null ? 2 : dp) + ' CR';
  }

  /* 已是百分数（12.3 → 12.30%） */
  function pct(v, dp) {
    return num(v, dp == null ? 2 : dp) + '%';
  }

  /* 比率（0.123 → 12.3%） */
  function ratio(v, dp) {
    return finite(v) ? num(Number(v) * 100, dp == null ? 1 : dp) + '%' : '—';
  }

  /* 占比（已是百分数）：非零但不足 0.1% 时不许显示成 0.0%，写 <0.1%；分母无效时写 — */
  function ratioText(v) {
    if (!finite(v)) return '—';
    var x = Number(v);
    if (x <= 0) return '0.0%';
    if (x < 0.1) return '<0.1%';
    return num(x, 1) + '%';
  }

  /* tick → 游戏内墙钟。引擎口径：clock.tick=(day-1)*1440，一日自 START_HOUR(09:00) 起算，
     所以 日 = floor(tick/1440)+1，小时 = (START_HOUR + floor(tick%1440/60)) % 24。 */
  function tickClock(tick) {
    var t = Math.max(0, Math.floor(Number(tick) || 0));
    var C0 = (global.MC && global.MC.CONST) || {};
    var start = C0.START_HOUR == null ? 9 : Number(C0.START_HOUR);
    return {
      day: Math.floor(t / 1440) + 1,
      hour: (start + Math.floor((t % 1440) / 60)) % 24,
      minute: t % 60
    };
  }

  /* tick → "D005 15:00"（追保截止等绝对时点用） */
  function tickStr(tick) {
    var c = tickClock(tick);
    return 'D' + pad(c.day, 3) + ' ' + pad(c.hour, 2) + ':' + pad(c.minute, 2);
  }

  function signed(v, dp) {
    if (!finite(v)) return '—';
    return (Number(v) > 0 ? '+' : '') + num(v, dp);
  }

  function signedCr(v, dp) {
    if (!finite(v)) return '—';
    return (Number(v) > 0 ? '+' : '') + num(v, dp == null ? 0 : dp) + ' CR';
  }

  function cls(v) {
    var x = Number(v);
    if (!isFinite(x) || x === 0) return 'mc-flat';
    return x > 0 ? 'mc-up' : 'mc-dn';
  }

  function arrow(v) {
    var x = Number(v);
    if (!isFinite(x) || x === 0) return '·';
    return x > 0 ? '▲' : '▼';
  }

  /* 状态点：run=正常 / warn=警示 / hot=高危 / pass=完成 / off=离线 */
  function dot(kind, title) {
    return '<i class="mc-dot mc-dot--' + (kind || 'off') + '"' +
      (title ? ' title="' + esc(title) + '"' : '') + '></i>';
  }

  function dayStr(day) { return 'D' + pad(day == null ? 1 : day, 3); }

  function clockStr(S) {
    var c = (S && S.clock) || { day: 1, hour: 9, minute: 0 };
    return dayStr(c.day) + ' ' + pad(c.hour, 2) + ':' + pad(c.minute, 2);
  }

  function kindName(k) {
    var e = global.MCData && global.MCData.enums && global.MCData.enums.instrumentKind;
    if (e && e[k]) return e[k];
    var map = {
      stock: '股票', commodity: '商品', crypto: '加密', bond: '债券',
      fx: '外汇', index: '指数', etf: 'ETF', future: '期货'
    };
    return map[k] || String(k || '—');
  }

  function errOf(code) {
    var list = (global.MC && global.MC.errors) || {};
    return list[code] || code || '未知错误';
  }

  /* 展示版本：统一 0.4.0。MC.CONST.APP_VERSION（引擎 v0.2 新增）优先；
   * MC.VERSION / CONST.VERSION 是存档命名空间（0.1.0-exp），不作为展示版本；
   * 引擎尚未落盘 APP_VERSION 时回退 0.4.0。 */
  var APP_VERSION_FALLBACK = '0.4.0';
  function version() {
    var M = global.MC || {};
    var C = M.CONST || {};
    var list = [C.APP_VERSION, M.APP_VERSION, M.VERSION, C.VERSION];
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (v == null || v === '') continue;
      v = String(v);
      if (v === '0.1.0-exp') continue; /* 存档命名空间，不作展示版本 */
      return v;
    }
    return APP_VERSION_FALLBACK;
  }

  /* ───────────────────────────── 组件片段 ─────────────────────────────── */

  function tag(text, kind, withDot) {
    return '<span class="mc-tag' + (kind ? ' mc-tag--' + kind : '') + '">' +
      (withDot ? '<i class="mc-tag__dot"></i>' : '') + esc(text) + '</span>';
  }

  function kpi(label, value, sub, kind) {
    return '<div class="mc-kpi' + (kind ? ' mc-kpi--' + kind : '') + '">' +
      '<span class="mc-kpi__l">' + esc(label) + '</span>' +
      '<span class="mc-kpi__v">' + value + '</span>' +
      (sub ? '<span class="mc-kpi__d">' + sub + '</span>' : '') +
      '</div>';
  }

  function strip(items) {
    var h = '<div class="mc-kpi-strip">';
    for (var i = 0; i < items.length; i++) h += kpi(items[i][0], items[i][1], items[i][2], items[i][3]);
    return h + '</div>';
  }

  function card(title, body, opts) {
    var o = opts || {};
    // arch §2 用 .mc-panel 指代卡片；主题实现类名为 .mc-card。此处双写别名，
    // 让两套契约都能命中同一元素（不新增样式，mc-theme.css 不动）。
    var h = '<section class="mc-card mc-panel' + (o.cls ? ' ' + o.cls : '') + '">';
    if (title) {
      h += '<div class="mc-card__hd"><b>' + esc(title) + '</b>' +
        (o.sub ? '<span class="mc-dim mc-fs-11">' + esc(o.sub) + '</span>' : '') +
        '<span class="mc-spacer"></span>' +
        (o.no ? '<span class="mc-card__no">' + esc(o.no) + '</span>' : '') +
        (o.act || '') + '</div>';
    }
    h += body;
    if (o.ft) h += '<div class="mc-card__ft">' + o.ft + '</div>';
    return h + '</section>';
  }

  function tbl(cols, rows, opts) {
    var o = opts || {};
    var c = 'mc-tbl' + (o.zebra === false ? '' : ' mc-tbl--zebra') +
      (o.dense ? ' mc-tbl--dense' : '') + (o.full ? ' mc-tbl--full' : '');
    var h = '<div class="mc-tbl-wrap' + (o.scroll ? ' mc-tbl-wrap--scroll' : '') + '">' +
      '<table class="' + c + '"><thead><tr>';
    for (var i = 0; i < cols.length; i++) {
      var col = typeof cols[i] === 'string' ? { t: cols[i] } : cols[i];
      h += '<th' + (col.n ? ' class="mc-n"' : '') + (col.w ? ' style="width:' + col.w + '"' : '') + '>' +
        esc(col.t) + '</th>';
    }
    h += '</tr></thead><tbody>';
    if (rows) {
      h += rows;
    } else {
      h += '<tr><td colspan="' + cols.length + '">' +
        empty(o.emptyT || '暂无数据', o.emptyH || '') + '</td></tr>';
    }
    h += '</tbody></table></div>';
    return h;
  }

  function empty(title, hint) {
    return '<div class="mc-empty"><b>' + esc(title || '暂无数据') + '</b>' +
      (hint ? '<span class="mc-dim mc-fs-11">' + esc(hint) + '</span>' : '') + '</div>';
  }

  function log(rows) {
    var h = '<div class="mc-log">';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      h += '<div class="mc-log__ln' + (r[3] ? ' mc-log__ln--' + r[3] : '') + '">' +
        '<span class="mc-log__t">' + esc(r[0]) + '</span>' +
        '<span class="mc-log__p">' + esc(r[1]) + '</span>' +
        '<span class="mc-log__tx">' + r[2] + '</span></div>';
    }
    return h + '</div>';
  }

  function meter(p, kind, variant) {
    var w = Math.max(0, Math.min(100, Number(p) || 0));
    return '<div class="mc-meter' + (variant ? ' mc-meter--' + variant : '') +
      (kind ? ' is-' + kind : '') + '"><i style="--mc-v:' + w.toFixed(1) + '%"></i></div>';
  }

  function meterRow(label, value, p, kind) {
    return '<div class="mc-meter-row">' +
      '<span class="mc-meter-row__l">' + esc(label) + '</span>' +
      '<span class="mc-meter-row__v">' + value + '</span>' +
      meter(p, kind) + '</div>';
  }

  function row(k, v, kcls) {
    return '<div class="mc-row mc-row--between">' +
      '<span class="' + (kcls || 'mc-dim mc-fs-11') + '">' + k + '</span>' +
      '<span class="mc-mono mc-fs-12">' + v + '</span></div>';
  }

  function sec(title, act) {
    return '<div class="mc-sec"><b>' + esc(title) + '</b>' +
      '<span class="mc-spacer"></span>' + (act || '') + '</div>';
  }

  function rule(kind) {
    return '<div class="mc-rule' + (kind ? ' mc-rule--' + kind : '') + '"></div>';
  }

  function hazard(text, kind) {
    return '<div class="mc-hazard-band mc-hazard-band--label' +
      (kind ? ' mc-hazard-band--' + kind : '') + '"><span>' + esc(text) + '</span></div>';
  }

  function btn(label, attrs, variant) {
    return '<button class="mc-btn mc-btn--sm' + (variant ? ' mc-btn--' + variant : '') +
      '" type="button" ' + (attrs || '') + '>' + label + '</button>';
  }

  function field(label, id, control, hint) {
    return '<div class="mc-field">' +
      '<label class="mc-field__l"' + (id ? ' for="' + esc(id) + '"' : '') + '>' + esc(label) + '</label>' +
      control +
      (hint ? '<span class="mc-field__hint">' + hint + '</span>' : '') + '</div>';
  }

  function seg(items, active, attr) {
    var h = '<div class="mc-seg">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      h += '<button class="mc-seg__btn' + (String(it[0]) === String(active) ? ' on' : '') +
        '" type="button" ' + attr + '="' + esc(it[0]) + '">' + esc(it[1]) + '</button>';
    }
    return h + '</div>';
  }

  function swRow(label, name, checked, keep) {
    return '<label class="mc-switch"><input type="checkbox" data-set="' + esc(name) + '"' +
      (keep ? ' data-keep="' + esc(keep) + '"' : '') + (checked ? ' checked' : '') +
      '><span>' + esc(label) + '</span></label>';
  }

  function cg(src, cap, no) {
    return '<div class="mc-cg mc-cg--frame">' +
      '<img src="' + esc(src) + '" alt="' + esc(cap) + '" loading="lazy">' +
      (no ? '<span class="mc-cg__no">' + esc(no) + '</span>' : '') +
      '<div class="mc-cg__cap"><b>' + esc(cap) + '</b></div></div>';
  }

  function stage(bg, ch, title, text, choices) {
    return '<section class="mc-stage">' +
      '<div class="mc-stage__bg"><img src="' + esc(bg) + '" alt=""></div>' +
      '<div class="mc-stage__panel">' +
      '<div class="mc-stage__ch">' + esc(ch) + '</div>' +
      '<h3 class="mc-stage__title">' + esc(title) + '</h3>' +
      '<p class="mc-stage__txt">' + text + '</p>' +
      '<div class="mc-stage__choices">' + (choices || '') + '</div>' +
      '</div></section>';
  }

  function ticket(o) {
    var h = '<div class="mc-ticket' + (o.kind ? ' mc-ticket--' + o.kind : '') + '">' +
      '<div class="mc-ticket__hd">' + esc(o.title) +
      (o.no ? '<span class="mc-ticket__no">' + esc(o.no) + '</span>' : '') + '</div>';
    for (var i = 0; i < (o.rows || []).length; i++) {
      h += '<div class="mc-ticket__row"><span class="mc-ticket__k">' + esc(o.rows[i][0]) +
        '</span><span class="mc-ticket__v">' + o.rows[i][1] + '</span></div>';
    }
    if (o.big) h += '<div class="mc-ticket__big">' + o.big + '</div>';
    /* 撕口默认不出：.mc-ticket__cut 两端的半圆缺口正好压在票据左缘的黄色语义条上，
       会把那条竖线咬断成「竖线 + !」的观感（qa 03-trade 左下角）。确需撕口时用 o.cut 显式打开。 */
    if (o.cut) h += '<div class="mc-ticket__cut"></div>';
    if (o.stamp) h += '<div class="mc-ticket__stamp' + (o.stampOk ? ' mc-ticket__stamp--ok' : '') + '">' +
      esc(o.stamp) + '</div>';
    if (o.ft) h += '<div class="mc-ticket__ft">' + o.ft + '</div>';
    return h + '</div>';
  }

  /* ───────────────────────────── 图表 ─────────────────────────────────── */

  function seriesToAttr(vals) {
    var out = [];
    for (var i = 0; i < (vals || []).length; i++) {
      var v = Number(vals[i]);
      if (isFinite(v)) out.push(Math.round(v * 100) / 100);
    }
    return out.join(',');
  }

  /* 折线图：canvas[data-spark][data-vals="a,b,c"]，颜色取主题令牌。
     少于 2 个真实点时不再画基线（单点会被压成贴底横线、看起来像报错），
     改为在画布中央写空态文案；caller 通过 emptyText 传入「D001 · 推进一天后生成曲线」这类说明。 */
  function spark(id, vals, kind, emptyText) {
    var arr = [];
    for (var i = 0; i < (vals || []).length; i++) if (isFinite(Number(vals[i]))) arr.push(Number(vals[i]));
    var empty = arr.length < 2;
    return '<div class="mc-chart">' +
      '<canvas data-spark="' + esc(id || '') + '" data-vals="' + seriesToAttr(arr) + '"' +
      ' data-tone="' + esc(kind || 'flat') + '"' +
      (empty ? ' data-empty="' + esc(emptyText || '尚无曲线') + '"' +
        (arr.length ? ' data-empty-val="' + esc(num(arr[0], 2)) + '"' : '') : '') +
      ' width="620" height="150"></canvas>' +
      '<div class="mc-chart__legend">' +
      (empty
        ? '<span class="mc-dim mc-fs-11">待生成</span>'
        : '<i class="' + (kind === 'dn' ? 'dn' : 'up') + '"></i>' +
          '<span class="mc-dim mc-fs-11">' + esc(kind === 'dn' ? '下行' : '上行') + '</span>') +
      '</div></div>';
  }

  function cssVar(el, name, fallback) {
    try {
      var v = global.getComputedStyle(el).getPropertyValue(name);
      return (v && v.trim()) || fallback;
    } catch (e) { return fallback; }
  }

  function drawSpark(cv) {
    var vals = String(cv.getAttribute('data-vals') || '').split(',')
      .map(Number).filter(function (v) { return isFinite(v); });
    var w = cv.clientWidth || 600;
    var h = cv.clientHeight || 150;
    var dpr = global.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    var ctx = cv.getContext && cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var tone = cv.getAttribute('data-tone') || 'flat';
    var col = tone === 'up' ? cssVar(cv, '--mc-up', '#c8452f')
      : tone === 'dn' ? cssVar(cv, '--mc-dn', '#4e8f5c')
        : cssVar(cv, '--mc-hazard', '#f2c024');
    var grid = cssVar(cv, '--mc-line', '#33352c');
    var padY = 10;
    var innerH = h - padY * 2;

    function gridLines() {
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.55;
      for (var g = 0; g <= 3; g++) {
        var gy = Math.round(padY + (innerH / 3) * g) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* 空态：真实点数 < 2 —— 不画贴底基线，只在网格中央写一行说明（+ 单点净值） */
    if (vals.length < 2) {
      gridLines();
      // 只写 caller 给的一句（已含日期与建议），不再追加第二行，避免同义重复
      var label = cv.getAttribute('data-empty') || '尚无曲线';
      var one = cv.getAttribute('data-empty-val') || '';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cssVar(cv, '--mc-bone', '#e8e2d0');
      ctx.font = '600 13px monospace';
      var ly0 = h / 2 - (one ? 12 : 0);
      ctx.fillText(label, w / 2, ly0);
      if (one) {
        ctx.fillStyle = col;
        ctx.font = '600 20px monospace';
        ctx.fillText(one + ' CR', w / 2, ly0 + 28);
      }
      return;
    }

    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    /* 全平序列（含 1 值补成的 2 点）不能让 span=1 把线压到底边，居中处理 */
    if (!(max - min > 0)) { min -= 1; max += 1; }
    var span = max - min;

    gridLines();

    function px(i) { return (w * i) / (vals.length - 1); }
    function py(v) { return padY + innerH - ((v - min) / span) * innerH; }

    ctx.beginPath();
    ctx.moveTo(px(0), py(vals[0]));
    for (var i = 1; i < vals.length; i++) ctx.lineTo(px(i), py(vals[i]));
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.lineTo(px(vals.length - 1), h);
    ctx.lineTo(px(0), h);
    ctx.closePath();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = col;
    ctx.fill();
    ctx.globalAlpha = 1;

    var lx = px(vals.length - 1);
    var ly = py(vals[vals.length - 1]);
    ctx.beginPath();
    ctx.arc(lx, ly, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  }

  /* ─────────────────────── 渲染：捕获 / 回填 / 装饰 ───────────────────── */

  function captureKeep(root) {
    var els = qsa('[data-keep]', root);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var k = el.getAttribute('data-keep');
      U.keep[k] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value;
    }
  }

  function applyKeep(root) {
    var els = qsa('[data-keep]', root);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var k = el.getAttribute('data-keep');
      if (!(k in U.keep)) continue;
      if (el.type === 'checkbox') el.checked = U.keep[k] === '1';
      else el.value = U.keep[k];
    }
  }

  function decorate(root, id) {
    var cvs = qsa('canvas[data-spark]', root);
    for (var i = 0; i < cvs.length; i++) drawSpark(cvs[i]);
    if ($('tbx-dotcv') && global.BakerFX && global.BakerFX.dotInit) {
      try { global.BakerFX.dotInit(); } catch (e) { /* 装饰层可缺省 */ }
    }
    var P = global.MCPages && global.MCPages[id];
    if (P && typeof P.mount === 'function') {
      try { P.mount(state(), root, API); } catch (e) { if (global.console) global.console.error(e); }
    }
  }

  function render(pid) {
    var id = PAGES.indexOf(pid) >= 0 ? pid : 'overview';
    var host = doc.querySelector('#mc-page-' + id + ' [data-body]');
    if (!host) return false;
    var P = global.MCPages && global.MCPages[id];
    captureKeep(host);
    var html;
    try {
      if (P && typeof P.render === 'function') html = P.render(state(), API);
      else html = empty('页面渲染器缺失', id + ' · MCPages.' + id);
    } catch (err) {
      html = empty('渲染失败', String((err && err.message) || err));
      if (global.console) global.console.error('[MCPages.' + id + ']', err);
    }
    host.innerHTML = html;
    applyKeep(host);
    if (P && typeof P.patch === 'function') {
      try { P.patch(state(), API, host); } catch (e) { if (global.console) global.console.error(e); }
    }
    decorate(host, id);
    return true;
  }

  /* 顶栏 / 角标 / 脚印刷新 */
  function patch() {
    var S = state();
    if (!S) return;
    var c = S.clock || { day: 1, hour: 9, minute: 0 };
    setTxt('stats', dayStr(c.day));
    setTxt('mc-tod', pad(c.hour, 2) + ':' + pad(c.minute, 2));
    setTxt('mc-equity', num(S.equity, 2));

    var trend = (S.stats && S.stats.trend) || [];
    var prev = trend.length > 1 ? trend[trend.length - 2].equity : (S.meta && S.meta.startCash) || 0;
    var delta = Number(S.equity || 0) - Number(prev || 0);
    var deltaPct = prev ? (delta / prev) * 100 : 0;
    /* 负零/尘埃量归一：|Δ|<0.005 CR 与 |Δ%|<0.05% 一律写 0，避免顶栏出现「-0 -0.0%」 */
    if (Math.abs(delta) < 0.005) delta = 0;
    if (Math.abs(deltaPct) < 0.05) deltaPct = 0;
    var pnl = $('mc-pnl');
    if (pnl) {
      pnl.innerHTML = signed(delta, 0) + ' <em>' + signed(deltaPct, 1) + '%</em>';
    }
    var pnlStat = $('mc-pnl-stat');
    if (pnlStat) {
      /* 颜色跟「显示出来的数」走：-0.2 CR 四舍五入成 0 时不能染成跌色 */
      var dShow = Number(delta.toFixed(0)), pShow = Number(deltaPct.toFixed(1));
      pnlStat.className = 'mc-stat ' + (dShow > 0 || pShow > 0 ? 'mc-stat--up' : dShow < 0 || pShow < 0 ? 'mc-stat--dn' : 'mc-stat--dim');
    }

    /* 已用保证金：以引擎写回的 S.risk.marginUsed 为准（逐仓 p.margin 求和），
       不再自己按 lev 除一次；缺失时才回落到 MC.margin() 快照。 */
    var used = Number(S.risk && S.risk.marginUsed);
    if (!isFinite(used) || used <= 0) {
      try {
        var msTop = (global.MC && global.MC.margin) ? global.MC.margin() : null;
        used = Number((msTop && msTop.marginUsed) || 0);
      } catch (e) { used = 0; }
    }
    var eq = Number(S.equity) || 0;
    /* 权益被击穿（≤0）时占比无意义，写 — 而不是假装 0.0% */
    var ratioUsed = eq > 0 ? (used / eq) * 100 : (used > 0 ? null : 0);
    setTxt('mc-margin', ratioText(ratioUsed));
    var mStat = $('mc-margin-stat');
    if (mStat) mStat.className = 'mc-stat ' + ((ratioUsed != null && ratioUsed >= 60) ? 'mc-stat--up' : !(used > 0) ? 'mc-stat--dim' : 'mc-stat--hot');

    var unread = 0;
    if (global.MC && global.MC.news && global.MC.news.unread) unread = global.MC.news.unread(S) || 0;
    else if (global.MC && global.MC.events && global.MC.events.unread) unread = global.MC.events.unread(S) || 0;
    var un = $('mc-unread');
    if (un) {
      un.textContent = String(unread);
      un.hidden = unread <= 0;
    }
    var nb = $('mc-news-badge');
    if (nb) {
      nb.textContent = String(unread);
      nb.hidden = unread <= 0;
    }
    var call = S.risk && S.risk.call;
    var rb = $('mc-risk-badge');
    if (rb) rb.hidden = !(call || (S.risk && S.risk.health != null && S.risk.health < 1));

    var ver = version();
    setTxt('mc-ver', ver.toUpperCase());
    var setSub = doc.querySelector('#mc-page-settings .mc-page__hd .mc-sub');
    if (setSub) {
      var setSubTxt = 'SETTINGS · ' + ver.toUpperCase();
      if (setSub.textContent !== setSubTxt) setSub.textContent = setSubTxt;
    }
    /* 风险角标：追保/低健康时点亮 */
    var riskG = doc.querySelector('#mc-topnav [data-nav="risk"]');
    if (riskG) riskG.classList.toggle('mc-topnav__group--alert', !!(S.risk && (S.risk.call || (S.risk.health != null && S.risk.health < 1))));
    doc.title = 'MARGIN CALL · TALOS — ' + dayStr(c.day);
  }

  /* ───────────────────────────── 路由 ─────────────────────────────────── */

  function syncNav(id) {
    var g = groupOf(id);
    var nav = $('mc-topnav');
    if (nav) {
      var gs = qsa('.mc-topnav__group', nav);
      for (var i = 0; i < gs.length; i++) {
        var b = gs[i];
        var on = b.getAttribute('data-nav') === g;
        b.classList.toggle('on', on);
        if (on) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      }
    }
    var sub = $('mc-subnav');
    if (sub) {
      var subs = GROUP_PAGES[g] || [];
      if (subs.length > 1) {
        var html = '';
        for (var k = 0; k < subs.length; k++) {
          var p = subs[k];
          var m = META[p] || [p, p];
          var onP = p === id;
          html += '<button class="mc-topnav__sub-btn' + (onP ? ' on' : '') + '" type="button" data-sub="' + p + '"' +
            (onP ? ' aria-current="page"' : '') + ' role="tab" aria-selected="' + (onP ? 'true' : 'false') + '">' +
            esc(SUB_LABEL[p] || m[0]) + '</button>';
        }
        if (sub.getAttribute('data-group') !== g || sub.innerHTML !== html) {
          sub.innerHTML = html;
          sub.setAttribute('data-group', g);
        }
        sub.hidden = false;
      } else {
        sub.innerHTML = '';
        sub.removeAttribute('data-group');
        sub.hidden = true;
      }
    }
  }

  function go(pid, opts) {
    var o = opts || {};
    var id = PAGES.indexOf(pid) >= 0 ? pid : 'overview';
    U.page = id;
    for (var i = 0; i < PAGES.length; i++) {
      var el = $('mc-page-' + PAGES[i]);
      if (el) el.classList.toggle('on', PAGES[i] === id);
    }
    syncNav(id);
    var meta = META[id] || [id, id];
    setTxt('mc-crumb', meta[0]);
    setTxt('mc-session', meta[1]);
    /* 先归零页面滚动，再渲染：盘口首屏居中按“容器在视口内的可见部分”计算 */
    var main = $('mc-main');
    if (main) main.scrollTop = 0;
    render(id);
    patch();
    if (!o.silent) {
      var hash = '#' + id;
      if (global.location && global.location.hash !== hash) global.location.hash = hash;
    }
    return id;
  }

  /* ───────────────────────────── 推进 ─────────────────────────────────── */

  function scoreVal() {
    var S = state();
    return (S && S.score && finite(S.score.value)) ? S.score.value : 0;
  }

  function beep() {
    var S = state();
    if (!S || !S.settings || !S.settings.soundOn) return;
    try {
      var Ctor = global.AudioContext || global.webkitAudioContext;
      if (!Ctor) return;
      if (!U.audio) U.audio = new Ctor();
      var ctx = U.audio;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.value = 0.02;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.04);
    } catch (e) { /* 静默 */ }
  }

  function step(opts) {
    var o = opts || {};
    if (!global.MC || typeof global.MC.step !== 'function') return null;
    var out;
    try {
      out = global.MC.step();
    } catch (err) {
      toast('推进失败：' + ((err && err.message) || err), 'bad');
      return null;
    }
    if (!out || out.ok === false) {
      toast('推进失败：' + errOf(out && out.code), 'bad');
      return out;
    }
    global.G = global.MC.state();
    patch();
    render(U.page);
    beep();
    if (global.BakerFX && global.BakerFX.decorate) {
      try { global.BakerFX.decorate(scoreVal()); } catch (e) { /* 忽略 */ }
    }
    var liq = out.liquidation;
    var evs = out.events && out.events.length ? out.events : null;
    // 「今日晨报」= 推进一天后的单条事件提示（浮层，2.6s 自动消失）。
    // 它是有意的即时反馈，但若当前页已经把新闻摆在正文里（news/overview），就不再叠一层挡住内容。
    var onNewsPage = U.page === 'news' || U.page === 'overview';
    if (liq && liq.sold && liq.sold.length) {
      toast('强制平仓 ' + liq.sold.length + ' 笔 · 余额 ' + cr(liq.cash), 'bad');
    } else if (out.margin && out.margin.breach) {
      toast('保证金追缴 ' + cr(out.margin.required) + ' · 6 小时内补足', 'bad');
    } else if (evs && !onNewsPage) {
      var ev = evs[0];
      toast(dayStr(out.day) + ' · ' + (ev.title || ev.text || ev.kind || '新事件'), 'dim');
    } else if (!o.quiet && !onNewsPage) {
      toast(dayStr(out.day) + ' · 净值 ' + cr(out.equity), 'ok');
    }
    var S = state();
    var auto = S && S.settings ? (S.settings.autoSave != null ? S.settings.autoSave : S.settings.autosave) : false;
    if (auto && S.clock.day % 5 === 0 && U.lastAuto !== S.clock.day) {
      U.lastAuto = S.clock.day;
      try { global.MC.save('auto'); } catch (e) { /* 忽略 */ }
    }
    return out;
  }

  function setSpeed(n) {
    var speed = Number(n) || 0;
    U.auto.speed = speed;
    if (U.auto.timer) {
      global.clearInterval(U.auto.timer);
      U.auto.timer = null;
    }
    if (speed > 0) {
      var every = speed >= 4 ? 380 : 1500;
      U.auto.timer = global.setInterval(function () {
        if (U.dlg) return;
        step({ quiet: true });
      }, every);
    }
    var btns = qsa('#top-speed [data-speed]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', Number(btns[i].getAttribute('data-speed')) === speed);
    }
  }

  /* ───────────────────────────── 实时模式 ───────────────────────────── */

  function liveBtn() { return $('btn-live'); }

  function liveSyncBtn() {
    var b = liveBtn();
    if (!b) return;
    var on = !!U.live.on;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('data-on', on ? '1' : '0');
    b.title = on ? '实时模式 开 · 每 300ms 推进 1 分钟 (点击停止)' : '实时模式 关 · 点击开启';
  }

  function setLiveFlag(on) {
    /* v0.2 裁决：S 由引擎校验/迁移，不能写入引擎不认识的字段。
     * 实时开关属于界面模块状态，权威值只在 MCUI.liveOn() / 闭包 U.live.on。 */
    void on;
  }

  function tickMinuteFn() {
    var M = global.MC;
    if (!M) return null;
    if (typeof M.tickMinute === 'function') return { fn: M.tickMinute, ctx: M };
    if (M.engine && typeof M.engine.tickMinute === 'function') return { fn: M.engine.tickMinute, ctx: M.engine };
    return null;
  }

  function liveRefresh(dayChanged) {
    patch();
    var P = global.MCPages;
    if (dayChanged) {
      render(U.page);
    } else {
      try {
        if (U.page === 'market' && P && typeof P.refreshMarket === 'function') P.refreshMarket();
        else if (U.page === 'trade' && P && typeof P.refreshTrade === 'function') P.refreshTrade();
      } catch (e) {
        if (global.console) global.console.error('[live]', e);
      }
    }
    /* v0.3 实时：每 tick 对可见 K 线调 MCChart.pulse（局部刷新，不重建） */
    var cvId = U.page === 'market' ? 'mc-market-chart' : (U.page === 'trade' ? 'mc-trade-chart' : '');
    if (cvId && global.MCChart && typeof global.MCChart.pulse === 'function') {
      var cv = doc.getElementById(cvId);
      if (cv) {
        try { global.MCChart.pulse(cv); } catch (e2) { /* ignore */ }
      }
    }
  }

  function liveBeat() {
    if (!U.live.on || U.live.busy) return;
    var t = tickMinuteFn();
    if (!t) { stopLive(); return; }
    var S0 = state();
    var day0 = S0 && S0.clock ? S0.clock.day : null;
    U.live.busy = true;
    var out = null;
    try {
      out = t.fn.call(t.ctx, 1);
    } catch (err) {
      U.live.busy = false;
      stopLive();
      toast('实时推进失败：' + ((err && err.message) || err), 'bad');
      return;
    }
    U.live.busy = false;
    try {
      var S1 = global.MC && global.MC.state ? global.MC.state() : global.G;
      if (S1) global.G = S1;
    } catch (e) { /* ignore */ }
    var S = state();
    if (!S) return;
    var dayChanged = day0 != null && S.clock && Number(S.clock.day) !== Number(day0);
    liveRefresh(dayChanged);
    if (out && typeof out === 'object' && out.code && out.ok === false) {
      /* 引擎拒绝推进：保留开关但提示一次，避免每 300ms 刷屏 */
      if (!U.live.warned) { U.live.warned = true; toast('实时推进受阻：' + errOf(out.code), 'bad'); }
    } else {
      U.live.warned = false;
    }
  }

  function stopLive(silent) {
    if (U.live.timer) {
      global.clearInterval(U.live.timer);
      U.live.timer = null;
    }
    var was = !!U.live.on;
    U.live.on = false;
    U.live.warned = false;
    setLiveFlag(false);
    liveSyncBtn();
    if (was && silent !== true) toast('实时模式 关', 'dim');
    return false;
  }

  function toggleLive(force) {
    var want = (force === true || force === false) ? force : !U.live.on;
    if (!want) return stopLive();
    if (U.live.on) { liveSyncBtn(); return true; }
    if (!tickMinuteFn()) {
      toast('实时引擎未就绪（MC.tickMinute）', 'bad');
      U.live.on = false;
      liveSyncBtn();
      return false;
    }
    if (U.live.timer) { global.clearInterval(U.live.timer); U.live.timer = null; }
    U.live.on = true;
    U.live.warned = false;
    setLiveFlag(true);
    liveSyncBtn();
    U.live.timer = global.setInterval(liveBeat, 300);
    toast('实时模式 开 · 每 300ms 推进 1 分钟', 'ok');
    return true;
  }

  /* ───────────────────────────── 浮层 ─────────────────────────────────── */

  function toast(msg, kind) {
    var host = $('mc-toast-host');
    if (!host) return;
    var el = doc.createElement('div');
    el.className = 'mc-toast' + (kind ? ' mc-toast--' + kind : '');
    el.textContent = String(msg);
    host.appendChild(el);
    while (host.children.length > 4) host.removeChild(host.firstChild);
    global.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3200);
  }

  function tip(html, anchor) {
    var host = $('mc-tip-host');
    var el = $('mc-tip');
    if (!host || !el) return;
    // 容错：允许 (anchor, html) 反序调用（元素首参即视为锚点）
    if (html && html.nodeType === 1) {
      var tmp = html;
      html = anchor;
      anchor = tmp;
    }
    el.innerHTML = html == null ? '' : String(html);
    if (anchor && anchor.getBoundingClientRect) {
      var r = anchor.getBoundingClientRect();
      var left = Math.max(8, Math.min(Math.round(r.left), (global.innerWidth || 1200) - 280));
      host.style.left = left + 'px';
      host.style.top = Math.round(r.bottom) + 'px';
    }
    el.classList.add('mc-tip--on');
    if (U.tipTimer) global.clearTimeout(U.tipTimer);
    U.tipTimer = global.setTimeout(tipOff, 2600);
  }

  function tipOff() {
    var el = $('mc-tip');
    if (el) el.classList.remove('mc-tip--on');
  }

  /* ───────────────────────────── 弹窗 ─────────────────────────────────── */

  function dialogEls() {
    return qsa('#mc-scrim > .mc-dialog, #mc-scrim > #dlg-confirm > .mc-dialog');
  }

  function openDialog(name) {
    var scrim = $('mc-scrim');
    if (!scrim) return;
    var els = dialogEls();
    var keep = 'dlg-' + name;
    for (var i = 0; i < els.length; i++) {
      var id = els[i].parentNode && els[i].parentNode.id === 'dlg-confirm' ? 'confirm' : els[i].id;
      els[i].hidden = id !== keep && !(name === 'confirm' && id === 'confirm');
    }
    if (name === 'settings') { settingsSync(); renderSlots('dlg-slots'); }
    if (name === 'save') renderSlots('save-slots');
    if (name === 'msg') renderMsg();
    scrim.classList.add('on');
    U.dlg = name;
    var focus = null;
    var box = $('dlg-' + name) || $('dlg-confirm');
    if (box) focus = box.querySelector('.mc-dialog__x, .mc-dialog__ft .mc-btn');
    if (focus && focus.focus) {
      try { focus.focus(); } catch (e) { /* 忽略 */ }
    }
  }

  function closeDialog() {
    var scrim = $('mc-scrim');
    if (scrim) scrim.classList.remove('on');
    var els = dialogEls();
    for (var i = 0; i < els.length; i++) els[i].hidden = true;
    U.dlg = null;
    U.confirmCb = null;
  }

  function confirm(opts) {
    var box = $('dlg-confirm');
    if (!box) return;
    U.confirmCb = typeof opts.ok === 'function' ? opts.ok : null;
    box.innerHTML =
      '<div class="mc-dialog mc-dialog--narrow">' +
      '<div class="mc-dialog__hd"><b>' + esc(opts.title || '确认操作') + '</b>' +
      '<span class="mc-spacer"></span>' +
      '<button class="mc-dialog__x" type="button" data-act="close" aria-label="关闭">×</button></div>' +
      '<div class="mc-dialog__bd">' + (opts.body || '') + '</div>' +
      '<div class="mc-dialog__ft"><span class="mc-spacer"></span>' +
      '<button class="mc-btn mc-btn--sm" type="button" data-act="cfm-no" id="cfm-no">取消</button>' +
      '<button class="mc-btn mc-btn--sm ' + (opts.danger ? 'mc-btn--danger' : 'mc-btn--primary') +
      '" type="button" data-act="cfm-ok" id="cfm-ok">' + esc(opts.okText || '确认') + '</button>' +
      '</div></div>';
    openDialog('confirm');
    var no = $('cfm-no');
    if (no && no.focus) { try { no.focus(); } catch (e) { /* 忽略 */ } }
  }

  function confirmOk() {
    var cb = U.confirmCb;
    closeDialog();
    if (cb) cb();
  }

  /* ──────────────────── 设置 / 存档槽 / 消息中心 ──────────────────────── */

  /* ───────────────────────────── 主题（v0.3 亮/暗） ──────────────────── */

  function themeGet() {
    try {
      return (doc.documentElement && doc.documentElement.getAttribute('data-theme') === 'light') ? 'light' : 'dark';
    } catch (e) { return 'dark'; }
  }

  function applyTheme(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    try {
      if (t === 'light') doc.documentElement.setAttribute('data-theme', 'light');
      else doc.documentElement.removeAttribute('data-theme');
      var cb = $('set-theme');
      if (cb) cb.checked = (t === 'light');
    } catch (e) { /* 忽略 */ }
    return t;
  }

  function setTheme(theme, opts) {
    var t = applyTheme(theme);
    try { global.localStorage.setItem('mc.talos.theme', t); } catch (e) { /* 忽略 */ }
    try {
      var L = liveState();
      if (L) { L.settings = L.settings || {}; L.settings.theme = t; }
    } catch (e) { /* 忽略 */ }
    if (!opts || opts.toast !== false) toast(t === 'light' ? '已切换亮色主题' : '已切换暗色主题', 'dim');
    patch();
    return t;
  }

  function themeInit() {
    var t = 'dark';
    try {
      var saved = global.localStorage.getItem('mc.talos.theme');
      if (saved === 'light' || saved === 'dark') t = saved;
    } catch (e) { /* 忽略 */ }
    var S = state();
    if (S && S.settings && (S.settings.theme === 'light' || S.settings.theme === 'dark')) {
      try { if (!global.localStorage.getItem('mc.talos.theme')) t = S.settings.theme; } catch (e2) { /* 忽略 */ }
    }
    applyTheme(t);
    return t;
  }

  function settingsSync() {
    var S = state();
    if (!S) return;
    var st = S.settings || {};
    var els = qsa('[data-set]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var k = el.getAttribute('data-set');
      var v = st[k];
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v == null ? '' : v;
    }
    var cb = $('set-theme');
    if (cb) cb.checked = themeGet() === 'light';
    setTxt('dlg-ver', version().toUpperCase());
    setTxt('dlg-engine-ver', version());
    var d = global.MCData || {};
    setTxt('dlg-counts', [
      (d.instruments || []).length,
      (d.companies || []).length,
      (d.events || []).length
    ].join(' / '));
  }

  function settingsWrite(root) {
    var S = state();
    if (!S) return;
    var st = S.settings || (S.settings = {});
    var els = qsa('[data-set]', root || doc);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var k = el.getAttribute('data-set');
      if (el.type === 'checkbox') st[k] = !!el.checked;
      else if (k === 'defaultLeverage') st[k] = Math.max(1, Math.min(5, Number(el.value) || 1));
      else st[k] = el.value;
    }
    var tcb = $('set-theme');
    if (tcb) {
      var t = tcb.checked ? 'light' : 'dark';
      applyTheme(t);
      st.theme = t;
      try { global.localStorage.setItem('mc.talos.theme', t); } catch (e2) { /* 忽略 */ }
      try { var L = liveState(); if (L) { L.settings = L.settings || {}; L.settings.theme = t; } } catch (e3) { /* 忽略 */ }
    }
  }

  function slotsMap() {
    try { return (global.MC && global.MC.slots && global.MC.slots()) || {}; } catch (e) { return {}; }
  }

  function renderSlots(hostId) {
    var host = $(hostId);
    if (!host) return;
    var map = slotsMap();
    var out = [];
    for (var i = 0; i < SLOT_NAMES.length; i++) {
      var nm = SLOT_NAMES[i];
      var s = map[nm];
      var has = !!(s && s.exists);
      var meta = has ? (dayStr(s.day) + ' · ' + num(s.equity, 0) + ' CR · ' + num((s.bytes || 0) / 1024, 1) + 'KB') : '空槽';
      out.push('<div class="mc-row">' +
        '<span class="mc-mono mc-fs-11">' + esc(nm) + '</span>' +
        '<span class="mc-dim mc-fs-11">' + esc(meta) + '</span>' +
        '<span class="mc-spacer"></span>' +
        '<button class="mc-btn mc-btn--sm" type="button" data-act="save-to" data-slot="' + nm + '">存</button>' +
        '<button class="mc-btn mc-btn--sm" type="button" data-act="load-from" data-slot="' + nm + '"' +
        (has ? '' : ' disabled') + '>读</button>' +
        '<button class="mc-btn mc-btn--sm mc-btn--danger" type="button" data-act="del-slot" data-slot="' + nm + '"' +
        (has ? '' : ' disabled') + '>删</button>' +
        '</div>');
    }
    host.innerHTML = out.join('');
  }

  function saveTo(slot) {
    if (!global.MC || !global.MC.save) return;
    try {
      var payload = global.MC.save(slot);
      var S = state();
      if (!payload) { toast('存档失败：无返回', 'bad'); return; }
      toast('已存档 · ' + slot + ' · ' + clockStr(S), 'ok');
      if (global.BakerFX && global.BakerFX.seal) {
        try { global.BakerFX.seal('已存档 · ' + slot); } catch (e) { /* 忽略 */ }
      }
      renderSlots('dlg-slots');
      renderSlots('save-slots');
    } catch (err) {
      toast('存档失败：' + ((err && err.message) || err), 'bad');
    }
  }

  function loadFrom(slot) {
    confirm({
      title: '读取存档 ' + slot,
      body: '<p class="mc-dim mc-fs-12">当前未存档的进度将丢失，确定读档？</p>',
      okText: '读档',
      ok: function () {
        try {
          var r = global.MC.load(slot);
          if (!r || r.ok === false) { toast('读档失败：' + errOf(r && r.code), 'bad'); return; }
          global.G = global.MC.state();
          U.keep = {};
          U.lastAuto = -1;
          closeDialog();
          go(U.page, { silent: true });
          toast('已读档 · ' + slot + ' · ' + clockStr(state()), 'ok');
        } catch (err) {
          toast('读档失败：' + ((err && err.message) || err), 'bad');
        }
      }
    });
  }

  function delSlot(slot) {
    confirm({
      title: '删除存档 ' + slot,
      body: '<p class="mc-dim mc-fs-12">删除后不可恢复。</p>',
      okText: '删除',
      danger: true,
      ok: function () {
        try {
          if (global.MC.deleteSlot) global.MC.deleteSlot(slot);
          toast('已删除 · ' + slot, 'dim');
          renderSlots('dlg-slots');
          renderSlots('save-slots');
        } catch (err) { toast('删除失败', 'bad'); }
      }
    });
  }

  function renderMsg() {
    var S = state();
    var host = $('msg-list');
    if (!S || !host) return;
    var tabs = qsa('#msg-tabs .mc-tabs__btn');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('on', tabs[i].getAttribute('data-msg-tab') === U.msgTab);
    }
    var unread = 0;
    if (global.MC && global.MC.news && global.MC.news.unread) unread = global.MC.news.unread(S) || 0;
    else if (global.MC && global.MC.events && global.MC.events.unread) unread = global.MC.events.unread(S) || 0;
    setTxt('msg-unread-tag', unread + ' 未读');

    var html = '';
    if (U.msgTab === 'log') {
      var jr = (global.MC.journal && global.MC.journal(60)) || [];
      html = jr.length ? jr.map(function (e) {
        return '<div class="mc-row mc-row--top">' +
          '<span class="mc-tag mc-tag--steel">' + esc(dayStr(e.day)) + ' · ' + esc(e.kind || '') + '</span>' +
          '<span class="mc-fs-12 mc-grow">' + esc(e.text || '') + '</span></div>';
      }).join('') : empty('暂无记录', '交易、事件与追缴都会写进日志');
    } else if (U.msgTab === 'cal') {
      var calRes = (global.MC.events && global.MC.events.calendar) ? global.MC.events.calendar(S, 40) : null;
      var cal = (calRes && calRes.items) || [];
      html = cal.length ? cal.map(function (c) {
        return '<div class="mc-row mc-row--between">' +
          '<span class="mc-mono mc-fs-11">' + esc(dayStr(c.day)) + '</span>' +
          '<span class="' + (c.kind === 'macro' ? 'mc-hazard-txt' : 'mc-dim') + ' mc-fs-11">' + esc(c.kind || '') + '</span>' +
          '<span class="mc-spacer"></span>' +
          '<span class="mc-fs-12">' + esc(c.title || c.id || '') + '</span></div>';
      }).join('') : empty('日程为空', '');
    } else {
      var feed = (global.MC.events && global.MC.events.feed) ? global.MC.events.feed(S, { limit: 40 }) : [];
      html = feed.length ? feed.map(function (n) {
        return '<div class="mc-row mc-row--top" data-msg-id="' + esc(n.id) + '"' +
          ' title="' + (n.read ? '已读' : '点击标记已读') + '">' +
          '<span class="mc-tag ' + (n.highImpact ? 'mc-tag--red' : 'mc-tag--steel') + '">' +
          esc(dayStr(n.day)) + '</span>' +
          '<span class="' + (n.read ? 'mc-dim' : '') + ' mc-fs-12 mc-grow">' +
          '<b>' + esc(n.title) + '</b><br>' +
          '<span class="mc-dim mc-fs-11">' + esc(n.body || '') + '</span></span>' +
          '<span class="mc-fs-11 ' + cls(n.sentiment) + '">' + signed(n.magnitude, 2) + '</span>' +
          '</div>';
      }).join('') : empty('暂无消息', '推进回合后事件会出现在这里');
    }
    host.innerHTML = html;
  }

  function readAll() {
    var S = liveState();
    if (!S) return;
    var n = 0;
    if (global.MC && global.MC.news && global.MC.news.markAllRead) n = global.MC.news.markAllRead(S) || 0;
    else if (global.MC && global.MC.events && global.MC.events.markRead) n = global.MC.events.markRead(S) || 0;
    else return;
    toast(n ? ('已标记 ' + n + ' 条为已读') : '没有未读消息', n ? 'ok' : 'dim');
    renderMsg();
    patch();
    if (U.page === 'news') render('news');
  }

  /* ───────────────────────────── 动作分发 ─────────────────────────────── */

  var CORE = {
    'close': function () { closeDialog(); },
    'go': function (el) {
      go(el.getAttribute('data-page'));
      if (el.getAttribute('data-close')) closeDialog();
    },
    'step': function () { step(); },
    'refresh': function () { render(U.page); patch(); toast('已刷新 · ' + clockStr(state()), 'dim'); },
    'print': function () { try { global.print(); } catch (e) { toast('打印不可用', 'bad'); } },
    'readall': function () { readAll(); },
    'openmsg': function () { openDialog('msg'); },
    'opensettings': function () { openDialog('settings'); },
    'savesettings': function () { settingsWrite(doc); toast('设置已保存', 'ok'); },
    'theme-toggle': function () { setTheme(themeGet() === 'light' ? 'dark' : 'light'); return { refresh: false }; },
    'newgame': function () {
      confirm({
        title: '重开新局',
        body: '<p class="mc-dim mc-fs-12">当前进度不会被保留（已有存档槽不受影响）。</p>',
        okText: '重开',
        danger: true,
        ok: function () {
          try {
            global.MC.newGame();
            global.G = global.MC.state();
            U.keep = {};
            U.lastAuto = -1;
            closeDialog();
            go('overview', { silent: true });
            toast('新局已开 · ' + clockStr(state()), 'ok');
          } catch (err) { toast('重开失败：' + ((err && err.message) || err), 'bad'); }
        }
      });
    },
    'save-to': function (el) { saveTo(el.getAttribute('data-slot')); },
    'load-from': function (el) { loadFrom(el.getAttribute('data-slot')); },
    'del-slot': function (el) { delSlot(el.getAttribute('data-slot')); },
    'cfm-ok': function () { confirmOk(); },
    'cfm-no': function () { closeDialog(); }
  };

  function act(name, el) {
    var fn = null;
    var ext = global.MCPages && global.MCPages.actions;
    if (ext && typeof ext[name] === 'function') fn = ext[name];
    else if (CORE[name]) fn = CORE[name];
    if (!fn) {
      toast('未实现的操作：' + name, 'dim');
      return;
    }
    try {
      var res = fn(el || doc.body, API);
      if (res && res.toast) toast(res.toast, res.kind || 'ok');
      if (res && res.refresh !== false && !res.open) {
        render(U.page);
        patch();
      }
      if (res && res.open) openDialog(res.open);
    } catch (err) {
      toast('操作失败：' + ((err && err.message) || err), 'bad');
      if (global.console) global.console.error(err);
    }
  }

  /* ───────────────────────────── 启动 ─────────────────────────────────── */

  function boot() {
    if (U.ready) return state();
    /* 引擎门面：arch §5.1 约定为 MC.boot（engine.js 内部名 bootstrap，只导出 boot） */
    var bootFn = global.MC && (global.MC.boot || global.MC.bootstrap);
    if (typeof bootFn !== 'function') {
      var host = doc.querySelector('#mc-page-overview [data-body]');
      if (host) host.innerHTML = empty('引擎未装载', '检查 15 个脚本的装载顺序（§10.2）');
      return null;
    }
    var S = bootFn.call(global.MC) || (global.MC.newGame && global.MC.newGame());
    global.G = global.MC.state ? global.MC.state() : S;
    U.ready = true;
    themeInit();
    settingsSync();
    patch();
    liveSyncBtn();
    var hash = String((global.location && global.location.hash) || '').replace('#', '');
    go(PAGES.indexOf(hash) >= 0 ? hash : 'overview', { silent: true });
    patch();
    return state();
  }

  /* ───────────────────────────── 导出 ─────────────────────────────────── */

  var API = {
    /* 格式化 */
    esc: esc, num: num, cr: cr, pct: pct, ratio: ratio, ratioText: ratioText,
    signed: signed, signedCr: signedCr,
    cls: cls, arrow: arrow, dot: dot, dayStr: dayStr, clockStr: clockStr,
    tickClock: tickClock, tickStr: tickStr,
    kindName: kindName, errOf: errOf, version: version,
    /* 组件 */
    tag: tag, kpi: kpi, strip: strip, card: card, tbl: tbl, empty: empty, log: log,
    meter: meter, meterRow: meterRow, row: row, sec: sec, rule: rule, hazard: hazard,
    btn: btn, field: field, seg: seg, swRow: swRow, cg: cg, stage: stage, ticket: ticket,
    spark: spark, pad: pad,
    /* 页面动作可用：需要二次确认时就地弹 .mc-dialog（如交易台下单） */
    confirm: confirm, toast: toast,
    /* 常量 */
    PAGES: PAGES, META: META, GROUPS: GROUPS, GROUP_PAGES: GROUP_PAGES,
    groupOf: groupOf,
    groupFirst: function (g, current) {
      var pages = GROUP_PAGES[g] || [];
      if (!pages.length) return null;
      if (groupOf(current || U.page) === g && pages.indexOf(current) >= 0) return current;
      return pages[0];
    }
  };

  global.MCUI = {
    /* 生命周期 */
    boot: boot,
    go: go,
    render: render,
    patch: patch,
    step: step,
    setSpeed: setSpeed,
    toggleLive: toggleLive,
    stopLive: stopLive,
    liveOn: function () { return !!U.live.on; },
    act: act,
    /* 浮层 */
    toast: toast,
    tip: tip,
    tipOff: tipOff,
    /* 弹窗 */
    openDialog: openDialog,
    closeDialog: closeDialog,
    confirm: confirm,
    /* 设置 / 存档 / 消息 */
    settingsSync: settingsSync,
    settingsWrite: settingsWrite,
    setTheme: setTheme,
    themeGet: themeGet,
    applyTheme: applyTheme,
    renderSlots: renderSlots,
    saveTo: saveTo,
    loadFrom: loadFrom,
    delSlot: delSlot,
    renderMsg: renderMsg,
    readAll: readAll,
    /* 视图状态 */
    state: state,
    page: function () { return U.page; },
    ui: U,
    keep: U.keep,
    setMsgTab: function (t) { U.msgTab = t || 'news'; renderMsg(); },
    preview: function () {
      if (global.MCPages && typeof global.MCPages.preview === 'function') {
        try { global.MCPages.preview(state(), API); } catch (e) { if (global.console) global.console.error(e); }
      }
    },
    get ready() { return U.ready; },
    /* 助手集（pages.js 用） */
    u: API
  };

  /* 兼容 §10.2 的 MCUtil 命名（文档提到 pages 依赖 MCUtil） */
  global.MCUtil = API;

  /* 页面卸载/隐藏时清掉实时定时器（避免后台定时器泄漏） */
  try {
    global.addEventListener('pagehide', function () { stopLive(true); });
    global.addEventListener('beforeunload', function () { stopLive(true); });
  } catch (e) { /* ignore */ }
})(typeof window !== 'undefined' ? window : this);
