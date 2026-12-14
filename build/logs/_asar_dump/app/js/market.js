/* MARGIN CALL · TALOS — 行情与盘口（无 DOM 依赖，可被 node 直接 require 测试） */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function EPS() { return (MC.CONST && MC.CONST.EPS) || 1e-9; }

  /* 各资产类别的默认年化波动（数据里有 vol 就用数据的） */
  var VOL_BY_KIND = { stock: 0.32, index: 0.18, commodity: 0.28, crypto: 0.75, fx: 0.09, bond: 0.07, future: 0.30 };
  /* 各资产类别默认点差（bps，数据里有 spreadBps 就用数据的） */
  var SPREAD_BY_KIND = { stock: 6, index: 3, commodity: 8, crypto: 20, fx: 2, bond: 4, future: 8 };

  /* 点价：按锚价量级给最小变动价位（数据表未提供 priceTick） */
  function tickFor(anchor) {
    if (anchor >= 1000) return 0.5;
    if (anchor >= 100) return 0.1;
    if (anchor >= 10) return 0.02;
    return 0.01;
  }

  /* 由 MCData.instruments 的元素生成运行时标的（引擎建局时调用一次） */
  NS.build = function (src) {
    var inst = {};
    var keys = ['id', 'sym', 'name', 'kind', 'countryId', 'sector', 'currency', 'lot', 'anchor', 'vol',
      'spreadBps', 'depth', 'beta', 'borrowFee', 'dividendYield', 'haltProb', 'haltDays',
      'companyId', 'unit', 'driftBias', 'commissionPct', 'tradeable', 'desc'];
    for (var i = 0; i < keys.length; i++) if (src[keys[i]] !== undefined) inst[keys[i]] = src[keys[i]];
    inst.id = inst.id || inst.sym;
    inst.kind = inst.kind || 'stock';
    inst.lot = inst.lot || 1;
    inst.anchor = inst.anchor || 50;
    inst.vol = inst.vol || VOL_BY_KIND[inst.kind] || 0.3;
    inst.spreadBps = inst.spreadBps || SPREAD_BY_KIND[inst.kind] || 5;
    inst.depth = inst.depth || 2000;
    inst.beta = (inst.beta == null) ? 1 : inst.beta;
    inst.priceTick = src.priceTick || tickFor(inst.anchor);
    inst.commissionPct = (inst.commissionPct == null) ? null : inst.commissionPct;
    inst.tradeable = inst.tradeable !== false;

    /* 合约参数：保证金率 → 杠杆；乘数 */
    var ct = src.contract || {};
    inst.contract = { multiplier: ct.multiplier || 1, marginRate: ct.marginRate || 0, maturity: ct.maturity || null };
    inst.multiplier = inst.contract.multiplier || 1;
    inst.marginRate = inst.contract.marginRate || 0;
    inst.leverage = inst.marginRate > 0 ? Math.max(1, Math.round(1 / inst.marginRate)) : 1;

    /* 借券：数据表 borrowRate（日费率）；不能做空的标的不提供券源 */
    inst.borrowFee = (src.borrowRate != null) ? src.borrowRate : ((inst.borrowFee == null) ? 0.0001 : inst.borrowFee);
    var shortable = inst.kind === 'stock' || inst.kind === 'commodity' || inst.kind === 'crypto' || inst.kind === 'future';
    inst.canShort = inst.tradeable && shortable;
    inst.borrowPool = inst.canShort ? Math.round((inst.depth || 0) * 0.5) : 0;
    inst.dividendPerShare = (typeof src.dividend === 'number') ? src.dividend : 0;
    inst.dividendYield = inst.anchor > 0 ? Math.round(inst.dividendPerShare / inst.anchor * 10000) / 100 : 0;

    /* 运行时字段 */
    inst.last = inst.anchor;
    inst.prevClose = inst.anchor;
    inst.open = inst.anchor;
    inst.high = inst.anchor;
    inst.low = inst.anchor;
    inst.fair = inst.anchor;
    inst.spread = Math.max(inst.priceTick, round2(inst.anchor * inst.spreadBps / 10000));
    inst.bid = round2(Math.max(inst.priceTick, inst.anchor - inst.spread / 2));
    inst.ask = round2(inst.bid + inst.spread);
    inst.bidSize = Math.max(1, Math.round(inst.depth / (C().DEPTH_LEVELS || 60)));
    inst.askSize = inst.bidSize;
    inst.volume = 0;
    inst.halted = false;
    inst.suspendReason = '';
    inst.hours = [];
    for (var h = 0; h < (C().HOURS_PER_DAY || 24); h++) inst.hours.push(inst.anchor);
    inst.hist = [];
    return inst;
  };


  NS.find = function (S, sym) {
    if (!S || !S.instruments) return null;
    for (var i = 0; i < S.instruments.length; i++) if (S.instruments[i].sym === sym) return S.instruments[i];
    return null;
  };

  NS.instrument = function (S, sym) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    return {
      sym: inst.sym, name: inst.name, kind: inst.kind, countryId: inst.countryId, sector: inst.sector,
      currency: inst.currency, last: inst.last, prevClose: inst.prevClose, anchor: inst.anchor,
      bid: inst.bid, ask: inst.ask, priceTick: inst.priceTick, lot: inst.lot, multiplier: inst.multiplier,
      canShort: inst.canShort, leverage: inst.leverage, halted: inst.halted, suspendReason: inst.suspendReason,
      borrowFee: inst.borrowFee, dividendYield: inst.dividendYield
    };
  };

  NS.quote = function (S, sym) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    var chg = round2(inst.last - inst.prevClose);
    return {
      sym: inst.sym, name: inst.name, kind: inst.kind, currency: inst.currency,
      last: inst.last, prevClose: inst.prevClose, change: chg,
      changePct: inst.prevClose ? round2((inst.last / inst.prevClose - 1) * 100) : 0,
      open: inst.open, high: inst.high, low: inst.low,
      bid: inst.bid, ask: inst.ask, bidSize: inst.bidSize, askSize: inst.askSize,
      spread: round2(inst.ask - inst.bid), close: inst.last,
      volume: inst.volume, halted: inst.halted, lot: inst.lot, canShort: inst.canShort,
      lev: inst.leverage, sentiment: MC.events ? MC.events.sentimentOf(S, inst.sym) : 0
    };
  };

  NS.quotes = function (S, filter) {
    var out = [];
    var f = filter || {};
    for (var i = 0; i < S.instruments.length; i++) {
      var inst = S.instruments[i];
      if (f.kind && inst.kind !== f.kind) continue;
      if (f.sector && inst.sector !== f.sector) continue;
      if (f.countryId && inst.countryId !== f.countryId) continue;
      var q = NS.quote(S, inst.sym);
      if (q) out.push(q);
    }
    return out;
  };

  /* 标记全部持仓的 mark / 浮动盈亏（P3 第一步用） */
  NS.markAll = function (S) {
    var n = 0, up = 0, down = 0;
    for (var i = 0; i < (S.positions || []).length; i++) {
      var p = S.positions[i];
      var inst = NS.find(S, p.sym);
      if (!inst) continue;
      p.mark = inst.last;
      var mlt = inst.multiplier || 1;
      p.unrealized = round2((inst.last - p.avgCost) * p.qty * mlt);
      p.unrealizedPct = p.avgCost ? round2((inst.last / p.avgCost - 1) * 100) : 0;
      p.mktValue = round2(inst.last * p.qty * mlt);
      p.kind = p.kind || inst.kind;
      n++;
      if (p.unrealized > 0) up++;
      else if (p.unrealized < 0) down++;
    }
    return { count: n, up: up, down: down };
  };

  NS.spreadOf = function (S, sym) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    var abs = round2(inst.ask - inst.bid);
    return { abs: abs, bps: inst.last ? round2(abs / inst.last * 10000) : 0 };
  };

  NS.volOf = function (S, inst) {
    var i = (typeof inst === 'string') ? NS.find(S, inst) : inst;
    if (!i) return 0.3;
    return i.vol || VOL_BY_KIND[i.kind] || 0.3;
  };

  NS.betaOf = function (S, inst) {
    var i = (typeof inst === 'string') ? NS.find(S, inst) : inst;
    if (!i) return 1;
    if (i.kind === 'index') return 1;
    if (i.kind === 'fx' || i.kind === 'bond') return 0.2;
    return (i.beta == null) ? 1 : i.beta;
  };

  /* 宏观漂移（每小时，含日上限折算）：beta × 增长缺口 /100/24，夹 ±日上限/24 */
  NS.macroDriftOf = function (S, countryId) {
    var C0 = C();
    var c = null;
    for (var i = 0; i < (S.countries || []).length; i++) if (S.countries[i].id === countryId) c = S.countries[i];
    if (!c) return 0;
    var gap = ((c.growth || 0) - (C0.POTENTIAL_GROWTH || 2)) / 100;
    var perHour = gap / 24 * (C0.BETA_SCALE || 1);
    var cap = (C0.MACRO_DRIFT_CAP_DAILY || 0.0015) / 24;
    return clamp(perHour, -cap, cap);
  };

  /* 新闻情绪对价格的当期冲击（按小时摊，24 小时用尽） */
  NS.applyPending = function (S, sym) {
    var p = MC.events ? MC.events.pendingOf(S, sym) : 0;
    return p / (C().HOURS_PER_DAY || 24);
  };

  NS.consumePending = function (S) {
    if (MC.events && MC.events.consumePending) MC.events.consumePending(S);
  };

  NS.sentimentOf = function (S, sym) {
    return MC.events ? MC.events.sentimentOf(S, sym) : 0;
  };

  NS.newsImpact = function (S, news) {
    if (!news) return null;
    return {
      sym: (news.scope && news.scope.sym) ? news.scope.sym : '*',
      pct: round2((news.sentiment || 0) * (news.magnitude || 0) * 100)
    };
  };

  /* 指数点位：指数标的直接取 last，否则用成分等权（基点 1000） */
  NS.indexLevel = function (S, indexId) {
    var inst = NS.find(S, indexId);
    if (inst) return inst.last;
    var kinds = ['stock'];
    var sum = 0, n = 0;
    for (var i = 0; i < S.instruments.length; i++) {
      var x = S.instruments[i];
      if (kinds.indexOf(x.kind) < 0) continue;
      if (!x.anchor) continue;
      sum += x.last / x.anchor;
      n++;
    }
    return n ? round2(1000 * sum / n) : 1000;
  };

  /* 单个标的的 1 小时价格推进（返回 r，涨跌幅已夹 ±MOVE_CAP_HOURLY） */
  function hourStep(S, inst, h) {
    var C0 = C();
    var cap = C0.MOVE_CAP_HOURLY || 0.10;
    if (inst.halted) {
      inst.hours[h] = inst.last;
      return 0;
    }
    var fair = inst.fair || inst.anchor;
    var base = (C0.KAPPA || 0.08) * (fair / inst.last - 1) / (C0.HOURS_PER_DAY || 24);
    var macro = NS.macroDriftOf(S, inst.countryId) * NS.betaOf(S, inst);
    var news = NS.applyPending(S, inst.sym);
    var idio = MC.rng.norm(S) * (NS.volOf(S, inst) / Math.sqrt(365) / Math.sqrt(C0.HOURS_PER_DAY || 24));
    var r = clamp(base + macro + news + idio, -cap, cap);
    var px = round2(inst.last * (1 + r));
    if (px < inst.priceTick) px = inst.priceTick;
    inst.last = px;
    /* 盘口 */
    var spreadAbs = Math.max(inst.priceTick, round2(inst.last * inst.spreadBps / 10000));
    inst.spread = spreadAbs;
    inst.bid = round2(Math.max(inst.priceTick, inst.last - spreadAbs / 2));
    inst.ask = round2(Math.max(inst.bid + inst.priceTick, inst.last + spreadAbs / 2));
    var lvl = Math.max(1, Math.round(inst.depth / (C0.DEPTH_LEVELS || 60)));
    inst.bidSize = lvl;
    inst.askSize = lvl;
    inst.hours[h] = inst.last;
    if (inst.last > inst.high) inst.high = inst.last;
    if (inst.last < inst.low) inst.low = inst.last;
    return r;
  }

  /* 停牌判定：每个标的每日给出 haltProb（缺省 0） */
  function maybeHalt(S) {
    var inst;
    for (var i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
      if (inst.halted) {
        inst.haltLeft = (inst.haltLeft || 1) - 1;
        if (inst.haltLeft <= 0) {
          inst.halted = false;
          inst.suspendReason = '';
          MC.events.log(S, 'market', 'info', inst.name + ' 复牌', 0, { sym: inst.sym });
        }
        continue;
      }
      if (!(inst.haltProb > 0)) continue;
      if (MC.rng.chance(S, inst.haltProb)) {
        inst.halted = true;
        inst.haltLeft = Math.max(1, inst.haltDays || 1);
        inst.suspendReason = '异常波动 · 临时停牌';
        MC.events.log(S, 'market', 'warn', inst.name + ' 临时停牌', 0, { sym: inst.sym });
      }
    }
  }

  /* 除息：h=0 时把 last 下调 dps（dps 由 finance 在 P6 写到 company.dividend） */
  function applyExDiv(S, h) {
    if (h !== 0) return;
    for (var i = 0; i < (S.companies || []).length; i++) {
      var co = S.companies[i];
      var d = co.dividend;
      if (!d || !d.exDay || d.exDay !== S.clock.day || d.paid) continue;
      var dps = d.amountPerShare != null ? d.amountPerShare : d.amount;
      if (!dps) continue;
      var inst = NS.find(S, co.sym);
      if (!inst) continue;
      inst.last = round2(Math.max(inst.priceTick, inst.last - dps));
      inst.exDiv = dps;
      MC.events.log(S, 'market', 'info', co.name + ' 除息 ' + dps + '/股（价格已下调）', 0, { sym: co.sym });
    }
  }

  /* 日推进：24 个小时子步，先算全市场价格，再撮合挂单（P1） */
  NS.tick = function (S) {
    if (!S) return null;
    var C0 = C();
    var hours = C0.HOURS_PER_DAY || 24;
    var i, h, inst;
    var moved = 0, halted = 0;

    /* 日的准备：prevClose / open / high / low / volume / 公允值跟随名义增长（≤0.05%/日） */
    for (i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
      inst.prevClose = inst.last;
      inst.volume = 0;
      var g = 0;
      for (var k = 0; k < (S.countries || []).length; k++) if (S.countries[k].id === inst.countryId) g = (S.countries[k].growth || 0) / 100 / 365;
      g = clamp(g, -0.0005, 0.0005);
      inst.anchor = round2(Math.max(0.01, inst.anchor * (1 + g)));
      inst.fair = inst.anchor;
      inst.high = inst.last;
      inst.low = inst.last;
    }
    maybeHalt(S);

    for (h = 0; h < hours; h++) {
      S.clock.hour = h;
      applyExDiv(S, h);
      for (i = 0; i < S.instruments.length; i++) hourStep(S, S.instruments[i], h);
      if (MC.trade && MC.trade.settleOpenOrders) MC.trade.settleOpenOrders(S, h);
    }

    /* 收盘：写 open / hist / 情绪清零 / 同步公司股价 */
    for (i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
      inst.open = inst.hours.length ? inst.hours[0] : inst.last;
      inst.hist.push({ d: S.clock.day, o: inst.open, h: inst.high, l: inst.low, c: inst.last });
      var cap = inst.kind === 'stock' ? (C0.HIST_CAP || 240) : 60;
      while (inst.hist.length > cap) inst.hist.shift();
      if (inst.halted) halted++;
      if (Math.abs(inst.prevClose ? inst.last / inst.prevClose - 1 : 0) > EPS()) moved++;
    }
    for (i = 0; i < (S.companies || []).length; i++) {
      var q = NS.find(S, S.companies[i].sym);
      if (q) {
        S.companies[i].price = q.last;
        S.companies[i].changePct = q.prevClose ? round2((q.last / q.prevClose - 1) * 100) : 0;
        S.companies[i].mktCap = round2(q.last * (S.companies[i].shares || 0));
      }
    }
    NS.consumePending(S);
    S.clock.hour = C0.START_HOUR == null ? 9 : C0.START_HOUR;
    return { moved: moved, halted: halted, hours: hours };
  };

  /* 60 档盘口（UI 与撮合共用；深度来自 inst.depth） */
  NS.depth = function (S, sym, levels) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    var C0 = C();
    var n = Math.min(C0.DEPTH_LEVELS || 60, levels || C0.DEPTH_LEVELS || 60);
    var tick = inst.priceTick || C0.PRICE_TICK || 0.01;
    var step = Math.max(tick, round2(inst.last * 0.0002));
    var size = Math.max(1, Math.round(inst.depth / (C0.DEPTH_LEVELS || 60)));
    var bids = [], asks = [], cumB = 0, cumA = 0, i, px, qty;
    for (i = 0; i < n; i++) {
      px = round2(inst.bid - i * step);
      if (px <= 0) break;
      qty = Math.max(1, Math.round(size * (1 + i * 0.05)));
      cumB += qty;
      bids.push({ px: px, qty: qty, cum: cumB });
    }
    for (i = 0; i < n; i++) {
      px = round2(inst.ask + i * step);
      qty = Math.max(1, Math.round(size * (1 + i * 0.05)));
      cumA += qty;
      asks.push({ px: px, qty: qty, cum: cumA });
    }
    return { sym: inst.sym, bids: bids, asks: asks, mid: inst.last, spread: round2(inst.ask - inst.bid) };
  };

  root.MC.market = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
