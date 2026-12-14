/* MARGIN CALL · TALOS — 行情、限价订单簿（LOB）与分钟级微观模拟（无 DOM 依赖，可被 node 直接 require 测试）
 * v0.2：真实 LOB + 交易驱动主体（MM/信息/动量/逆向/噪音/机构）+ 1m K 线 + tape + flow。
 * 时钟口径：S.clock.tick 为全局分钟；1 日 = 1440 分钟；last 只由成交更新。 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function EPS() { return (MC.CONST && MC.CONST.EPS) || 1e-9; }
  function RNG() { return MC.rng; }

  /* 各资产类别的默认年化波动（数据里有 vol 就用数据的） */
  var VOL_BY_KIND = { stock: 0.32, index: 0.18, commodity: 0.28, crypto: 0.75, fx: 0.09, bond: 0.07, future: 0.30 };
  /* 各资产类别默认点差（bps，数据里有 spreadBps 就用数据的） */
  var SPREAD_BY_KIND = { stock: 6, index: 3, commodity: 8, crypto: 20, fx: 2, bond: 4, future: 8 };

  var TFS = [['1m', 1], ['5m', 5], ['15m', 15], ['1h', 60], ['1D', 1440]];
  var TAPE_CAP = 200;
  var KLINE_CAP = 240;
  var FLOW_WINDOW = 60;
  var MINUTES_PER_DAY = 1440;
  /* 单分钟 K 线聚合上下文（stepMinute 内复用，减少逐笔 5 周期更新；非持久化） */
  var CUR = { sym: null, has: false, o: 0, h: 0, l: 0, c: 0, v: 0, amt: 0 };

  /* 微观主体默认参数（MCData.micro / S.settings.micro 覆盖） */
  var MICRO_DEFAULTS = {
    mmSpreadBps: 60, mmSkew: 0.6, mmInvCap: 2000, mmDrift: 0.0015,
    informedSkill: [0.3, 0.9], infRate: 0.15, infErr: 0.15, infThreshold: 0.003, infQty: [10, 80],
    momRate: 0.15, momLookback: 30, momQty: [20, 120],
    conRate: 0.10, conLookback: 60, conBand: 2, conQty: [20, 120],
    noiseRate: 0.5, noiseQty: [5, 50], noiseSigma: 0.6,
    instQty: [500, 3000], instBatch: 5, instTrigger: 0.03, instExtreme: 0.8
  };

  var _microCache = { dref: null, oref: null, hasOv: false, out: null };
  function microOf(S) {
    var src = root.MCData && root.MCData.micro;
    var ov = S && S.settings && S.settings.micro;
    if (_microCache.out && _microCache.dref === src && _microCache.oref === ov) return _microCache.out;
    var out = {}, k;
    for (k in MICRO_DEFAULTS) if (Object.prototype.hasOwnProperty.call(MICRO_DEFAULTS, k)) out[k] = MICRO_DEFAULTS[k];
    if (src && typeof src === 'object') {
      for (k in src) if (Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined) out[k] = src[k];
    }
    if (ov && typeof ov === 'object') {
      for (k in ov) if (Object.prototype.hasOwnProperty.call(ov, k) && ov[k] !== undefined) out[k] = ov[k];
    }
    _microCache.dref = src; _microCache.oref = ov; _microCache.out = out;
    return out;
  }
  NS.microOf = microOf;

  /* 主体初始属性的确定性来源：由 seed+sym+salt 哈希派生，不推进 S.rng（保证 C3 golden 序列与旧局一致） */
  function seedFrac(S, sym, salt) {
    var h = ((S.seed || 0) >>> 0) ^ 0x9e3779b9;
    var s = String(sym || '');
    for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    h = Math.imul(h ^ (salt || 0), 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function seedNorm(S, sym, salt) {
    var u1 = seedFrac(S, sym, salt);
    var u2 = seedFrac(S, sym, (salt || 0) + 101);
    if (u1 < 1e-12) u1 = 1e-12;
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  function skillFor(S, sym, m, salt) {
    var sk = m.informedSkill || [0.3, 0.9];
    var skill = sk[0] + seedFrac(S, sym, salt || 1) * (sk[1] - sk[0]);
    var err = (1 - skill) * (m.infErr == null ? 0.15 : m.infErr) * seedNorm(S, sym, (salt || 1) + 7);
    return { skill: round4(skill), err: round4(err) };
  }

  /* 点价：数据表提供 tickSize/priceTick 时优先；否则按锚价量级兜底 */
  function tickFor(anchor) {
    if (anchor >= 1000) return 0.5;
    if (anchor >= 100) return 0.1;
    if (anchor >= 10) return 0.02;
    return 0.01;
  }
  function roundTick(px, tick) {
    tick = tick > 0 ? tick : 0.01;
    var v = Math.round(px / tick) * tick;
    return Math.round(v * 1e6) / 1e6;
  }

  /* 由 MCData.instruments 的元素生成运行时标的（引擎建局时调用一次） */
  NS.build = function (src) {
    var inst = {};
    var keys = ['id', 'sym', 'name', 'kind', 'countryId', 'sector', 'currency', 'lot', 'anchor', 'vol',
      'spreadBps', 'depth', 'beta', 'borrowFee', 'dividendYield', 'haltProb', 'haltDays',
      'companyId', 'unit', 'driftBias', 'commissionPct', 'tradeable', 'desc',
      'tickSize', 'priceTick', 'bookLevels'];
    for (var i = 0; i < keys.length; i++) if (src[keys[i]] !== undefined) inst[keys[i]] = src[keys[i]];
    inst.id = inst.id || inst.sym;
    inst.kind = inst.kind || 'stock';
    inst.lot = inst.lot || 1;
    inst.anchor = inst.anchor || 50;
    inst.vol = inst.vol || VOL_BY_KIND[inst.kind] || 0.3;
    inst.spreadBps = inst.spreadBps || SPREAD_BY_KIND[inst.kind] || 5;
    inst.depth = inst.depth || 2000;
    inst.beta = (inst.beta == null) ? 1 : inst.beta;
    inst.priceTick = src.priceTick || src.tickSize || tickFor(inst.anchor);
    if (!(inst.priceTick > 0)) inst.priceTick = 0.01;
    inst.tickSize = inst.priceTick;
    inst.bookLevels = src.bookLevels || 30;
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
    inst.hourRef = inst.anchor;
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

  NS.newsImpact = function (news) {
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

  /* =====================================================================
   *  状态骨架：S.lob / S.kline / S.tape / S.flow / S.agents / S.agentBook
   * ===================================================================== */

  function ensureLevels(S, inst) {
    var n = C().HOURS_PER_DAY || 24;
    if (!Array.isArray(inst.hours) || inst.hours.length < n) {
      var arr = Array.isArray(inst.hours) ? inst.hours.slice() : [];
      while (arr.length < n) arr.push(inst.last || inst.anchor || 0);
      inst.hours = arr;
    }
    if (!(inst.hourRef > 0)) inst.hourRef = inst.prevClose || inst.last || inst.anchor || 1;
    if (!(inst.priceTick > 0)) inst.priceTick = tickFor(inst.anchor || 1);
    if (!(inst.bookLevels > 0)) inst.bookLevels = 30;
  }

  function attachTape(S, sym, lob) {
    if (!S.tape) S.tape = {};
    if (!Array.isArray(S.tape[sym])) {
      S.tape[sym] = (lob && Array.isArray(lob.tape)) ? lob.tape.slice(-TAPE_CAP) : [];
    }
    if (lob) {
      if (Object.prototype.propertyIsEnumerable.call(lob, 'tape')) {
        try { delete lob.tape; } catch (e0) { /* ignore */ }
      }
      if (!Object.prototype.hasOwnProperty.call(lob, 'tape')) {
        try {
          Object.defineProperty(lob, 'tape', {
            get: function () { return S.tape[sym] || []; },
            enumerable: false, configurable: true
          });
        } catch (e1) { /* 老引擎/非对象忽略 */ }
      }
    }
  }

  function genBookId(S, inst) {
    if (!S.lob) S.lob = {};
    var lob = S.lob[inst.sym];
    if (!lob) { lob = { bids: [], asks: [], seq: 0, lastSeq: 0 }; S.lob[inst.sym] = lob; }
    lob.seq = (lob.seq || 0) + 1;
    lob.lastSeq = lob.seq;
    if (!inst._idpfx) inst._idpfx = 'L' + inst.sym + ':';
    return inst._idpfx + lob.seq;
  }

  function levelStep(inst) {
    var tick = inst.priceTick || 0.01;
    var step = Math.max(tick, round2((inst.last || inst.anchor || 1) * 0.0002));
    step = roundTick(step, tick);
    if (step < tick) step = tick;
    return step;
  }
  function baseLevelSize(S, inst) {
    var n = C().DEPTH_LEVELS || 60;
    return Math.max(1, Math.round((inst.depth || 2000) / n));
  }
  function levelTarget(S, inst) {
    var v = (S.settings && S.settings.bookLevels) || inst.bookLevels || 30;
    return Math.max(1, Math.min(120, Math.round(v)));
  }

  function addRestingOrder(S, inst, side, px, qty, owner, id, tickTs) {
    if (!S.lob) S.lob = {};
    var lob = S.lob[inst.sym];
    if (!lob) {
      ensureLob(S, inst);
      lob = S.lob[inst.sym];
    }
    var arr = side === 'buy' ? lob.bids : lob.asks;
    px = roundTick(px, inst.priceTick || 0.01);
    var i = 0, lvl = null;
    if (side === 'buy') {
      while (i < arr.length && arr[i].px > px) i++;
    } else {
      while (i < arr.length && arr[i].px < px) i++;
    }
    if (i < arr.length && Math.abs(arr[i].px - px) < 1e-9) {
      lvl = arr[i];
    } else {
      lvl = { px: px, qty: 0, orders: [] };
      arr.splice(i, 0, lvl);
    }
    lvl.qty = round4((lvl.qty || 0) + qty);
    lvl.orders.push({ id: id, qty: round4(qty), owner: owner, tick: tickTs == null ? (S.clock ? S.clock.tick : 0) : tickTs });
    return lvl;
  }

  function seedLiquidity(S, inst, lob) {
    var tick = inst.priceTick || 0.01;
    var levels = levelTarget(S, inst);
    var baseSize = baseLevelSize(S, inst);
    var step = levelStep(inst);
    var last = inst.last || inst.anchor || 1;
    var bestBid = roundTick(inst.bid > 0 ? inst.bid : Math.max(tick, last - step), tick);
    var bestAsk = roundTick(inst.ask > 0 ? inst.ask : last + step, tick);
    if (!(bestAsk > bestBid)) bestAsk = roundTick(bestBid + tick, tick);
    if (!(bestBid > 0)) bestBid = tick;
    var i, px, qty;
    for (i = 0; i < levels; i++) {
      px = roundTick(bestBid - i * step, tick);
      if (px < tick || px <= 0) break;
      qty = Math.max(1, Math.round(baseSize * (1 + i * 0.05)));
      addRestingOrder(S, inst, 'buy', px, qty, 'book', genBookId(S, inst), 0);
    }
    for (i = 0; i < levels; i++) {
      px = roundTick(bestAsk + i * step, tick);
      qty = Math.max(1, Math.round(baseSize * (1 + i * 0.05)));
      addRestingOrder(S, inst, 'sell', px, qty, 'book', genBookId(S, inst), 0);
    }
    lob.lastSeq = lob.seq || 0;
    syncQuote(S, inst);
  }

  function ensureLob(S, inst) {
    if (!S.lob) S.lob = {};
    if (!S.tape) S.tape = {};
    var lob = S.lob[inst.sym];
    if (!lob || !Array.isArray(lob.bids) || !Array.isArray(lob.asks)) {
      lob = { bids: [], asks: [], seq: 0, lastSeq: 0 };
      S.lob[inst.sym] = lob;
      if (!Array.isArray(S.tape[inst.sym])) S.tape[inst.sym] = [];
      attachTape(S, inst.sym, lob);
      seedLiquidity(S, inst, lob);
    } else {
      lob.seq = lob.seq || 0;
      lob.lastSeq = lob.lastSeq || lob.seq;
      if (!Object.prototype.hasOwnProperty.call(lob, 'tape') || Object.prototype.propertyIsEnumerable.call(lob, 'tape')) {
        attachTape(S, inst.sym, lob);
      }
      /* 已有 lob（即使暂时双边为空）视为已初始化，不自动重铺，避免读档/迁移改变原状态 */
    }
    return lob;
  }
  NS.ensureLob = ensureLob;

  function ensureKline(S, inst) {
    if (!S.kline) S.kline = {};
    var sym = inst.sym;
    if (!S.kline[sym] || typeof S.kline[sym] !== 'object') S.kline[sym] = {};
    var kl = S.kline[sym];
    for (var i = 0; i < TFS.length; i++) {
      if (!Array.isArray(kl[TFS[i][0]])) kl[TFS[i][0]] = [];
    }
    return kl;
  }

  function ensureFlow(S, sym, tick) {
    if (!S.flow) S.flow = {};
    var f = S.flow[sym];
    if (!f || typeof f !== 'object') {
      f = { net: 0, buyVol: 0, sellVol: 0, lastTick: tick || 0, buf: [] };
      S.flow[sym] = f;
    }
    if (!Array.isArray(f.buf)) f.buf = [];
    if (typeof f.net !== 'number') f.net = 0;
    if (typeof f.buyVol !== 'number') f.buyVol = 0;
    if (typeof f.sellVol !== 'number') f.sellVol = 0;
    if (typeof f.lastTick !== 'number') f.lastTick = tick || 0;
    return f;
  }

  function initAgentState(S, inst) {
    if (!S.agents) S.agents = {};
    var m = microOf(S);
    var inf = skillFor(S, inst.sym, m, 1);
    var st = {
      mm: { inv: 0, bidId: null, askId: null },
      informed: { skill: inf.skill, err: inf.err, lastRefreshDay: (S.clock && S.clock.day) || 1 },
      momentum: {},
      contrarian: {},
      noise: {},
      inst: { side: 0, left: 0, batchQty: 0, key: '' }
    };
    S.agents[inst.sym] = st;
    return st;
  }

  /* 给旧存档/新局补齐 S.lob/S.kline/S.tape/S.flow/S.agents/S.agentBook（幂等） */
  NS.ensureMarket = function (S) {
    if (!S) return S;
    if (!S.lob || typeof S.lob !== 'object') S.lob = {};
    if (!S.kline || typeof S.kline !== 'object') S.kline = {};
    if (!S.tape || typeof S.tape !== 'object') S.tape = {};
    if (!S.flow || typeof S.flow !== 'object') S.flow = {};
    if (!S.agents || typeof S.agents !== 'object') S.agents = {};
    if (!S.agentBook || typeof S.agentBook !== 'object') S.agentBook = {};
    var tick = (S.clock && S.clock.tick) || 0;
    var insts = S.instruments || [];
    for (var i = 0; i < insts.length; i++) {
      var inst = insts[i];
      ensureLevels(S, inst);
      ensureKline(S, inst);
      var lob = S.lob[inst.sym];
      if (!lob || !Array.isArray(lob.bids) || !Array.isArray(lob.asks)) {
        lob = { bids: [], asks: [], seq: 0, lastSeq: 0 };
        S.lob[inst.sym] = lob;
        attachTape(S, inst.sym, lob);
        seedLiquidity(S, inst, lob);
      } else {
        lob.seq = lob.seq || 0;
        lob.lastSeq = lob.lastSeq || lob.seq;
        attachTape(S, inst.sym, lob);
        /* 已有 lob（即使双边为空）保持不变：空簿只能由撮合/流动性补充自然恢复 */
      }
      if (!Array.isArray(S.tape[inst.sym])) S.tape[inst.sym] = [];
      else if (S.tape[inst.sym].length > TAPE_CAP * 2) S.tape[inst.sym] = S.tape[inst.sym].slice(-TAPE_CAP * 2);
      ensureFlow(S, inst.sym, tick);
      var ag = S.agents[inst.sym];
      if (!ag || typeof ag !== 'object') {
        initAgentState(S, inst);
      } else {
        if (!ag.mm || typeof ag.mm !== 'object') ag.mm = { inv: 0, bidId: null, askId: null };
        if (!ag.informed || typeof ag.informed !== 'object') {
          var inf2 = skillFor(S, inst.sym, microOf(S), 1);
          ag.informed = { skill: inf2.skill, err: inf2.err, lastRefreshDay: (S.clock && S.clock.day) || 1 };
        }
        if (!ag.inst || typeof ag.inst !== 'object') ag.inst = { side: 0, left: 0, batchQty: 0, key: '' };
        if (!ag.momentum) ag.momentum = {};
        if (!ag.contrarian) ag.contrarian = {};
        if (!ag.noise) ag.noise = {};
      }
    }
    return S;
  };
  NS.migrate = NS.ensureMarket;

  /* 每 20 日刷新一半信息交易者技能 */
  NS.refreshInformed = function (S) {
    if (!S || !S.agents) return 0;
    var m = microOf(S);
    var n = 0;
    var day = (S.clock && S.clock.day) || 0;
    for (var i = 0; i < S.instruments.length; i++) {
      var sym = S.instruments[i].sym;
      var ag = S.agents[sym];
      if (!ag || !ag.informed) continue;
      if (seedFrac(S, sym, 1000 + day) >= 0.5) continue;
      var inf = skillFor(S, sym, m, 2000 + day);
      ag.informed.skill = inf.skill;
      ag.informed.err = inf.err;
      ag.informed.lastRefreshDay = day;
      n++;
    }
    return n;
  };

  /* =====================================================================
   *  报价同步 / 价格带 / tape / flow / K 线
   * ===================================================================== */

  /* 有效参考价：last 优先（正且有限），回退 anchor / prevClose / hourRef，最后 tick */
  function refPrice(inst) {
    var tick = inst.priceTick || 0.01;
    var cands = [inst.last, inst.anchor, inst.prevClose, inst.hourRef];
    for (var i = 0; i < cands.length; i++) {
      var v = Number(cands[i]);
      if (isFinite(v) && v > 0) return v;
    }
    return tick;
  }

  function syncQuote(S, inst) {
    var lob = S.lob && S.lob[inst.sym];
    var tick = inst.priceTick || 0.01;
    var last = refPrice(inst);
    var band = priceBand(inst);
    var lo = Math.max(tick, band.lo);
    var hi = band.hi;
    if (!(hi > lo)) hi = lo + tick;
    var bb = lob && lob.bids.length ? lob.bids[0].px : 0;
    var ba = lob && lob.asks.length ? lob.asks[0].px : 0;
    /* 空簿或越界档位：与 last 同源兜底，避免报价出现 8.57 这类越界值 */
    if (!(bb > 0) || !isFinite(bb) || bb < lo - 1e-9 || bb > hi + 1e-9) bb = 0;
    if (!(ba > 0) || !isFinite(ba) || ba < lo - 1e-9 || ba > hi + 1e-9) ba = 0;
    if (!(bb > 0)) bb = roundTick(Math.min(Math.max(lo, last - tick), Math.max(lo, hi - tick)), tick);
    if (!(ba > 0)) ba = roundTick(Math.min(Math.max(lo + tick, last + tick), hi), tick);
    if (bb < lo) bb = roundTick(Math.min(lo, hi), tick);
    if (ba > hi) ba = roundTick(hi, tick);
    if (ba <= bb) ba = roundTick(Math.min(hi, bb + tick), tick);
    if (ba <= bb) bb = roundTick(Math.max(lo, ba - tick), tick);
    if (!(ba > bb)) { bb = roundTick(Math.max(tick, Math.min(last - tick, hi - tick)), tick); ba = roundTick(Math.max(bb + tick, Math.min(hi, last + tick)), tick); }
    inst.bid = round2(bb);
    inst.ask = round2(ba);
    inst.spread = round2(ba - bb);
    inst.bidSize = lob && lob.bids.length ? Math.max(1, Math.round(lob.bids[0].qty)) : 1;
    inst.askSize = lob && lob.asks.length ? Math.max(1, Math.round(lob.asks[0].qty)) : 1;
    if (!(inst.last > 0)) inst.last = round2((bb + ba) / 2);
  }
  NS.syncQuote = syncQuote;

  function priceBand(inst) {
    var cap = C().MOVE_CAP_HOURLY || 0.10;
    var ref = inst.hourRef > 0 ? inst.hourRef : (inst.prevClose || inst.last || inst.anchor || 1);
    return { lo: Math.max(inst.priceTick || 0.01, round2(ref * (1 - cap))), hi: round2(ref * (1 + cap)) };
  }
  NS.priceBand = priceBand;

  function pushTape(S, sym, entry) {
    if (!S.tape) S.tape = {};
    var arr = S.tape[sym];
    if (!Array.isArray(arr)) { arr = S.tape[sym] = []; }
    arr.push(entry);
    if (arr.length > TAPE_CAP * 2) arr.splice(0, arr.length - TAPE_CAP);
  }

  function pushFlow(S, sym, tick, side, qty) {
    var f = ensureFlow(S, sym, tick);
    if (side === 'buy') f.buyVol = round4(f.buyVol + qty);
    else f.sellVol = round4(f.sellVol + qty);
    f.net = round4(f.buyVol - f.sellVol);
    f.lastTick = tick;
    f.buf.push({ t: tick, s: side === 'buy' ? 1 : -1, q: round4(qty) });
    while (f.buf.length > 400) f.buf.shift();
  }

  function pruneFlow(S, sym, tick) {
    var f = S.flow && S.flow[sym];
    if (!f || !Array.isArray(f.buf)) f = ensureFlow(S, sym, tick);
    var cutoff = tick - (FLOW_WINDOW - 1);
    var buf = f.buf;
    if (buf.length && buf[0].t < cutoff) {
      var bv = f.buyVol, sv = f.sellVol, rm = 0, n = buf.length;
      while (rm < n && buf[rm].t < cutoff) {
        var e = buf[rm];
        if (e.s > 0) { bv -= e.q; if (bv < 0) bv = 0; }
        else { sv -= e.q; if (sv < 0) sv = 0; }
        rm++;
      }
      if (rm > 0) buf.splice(0, rm);
      f.buyVol = Math.round(bv * 10000) / 10000;
      f.sellVol = Math.round(sv * 10000) / 10000;
      f.net = Math.round((f.buyVol - f.sellVol) * 10000) / 10000;
    }
    f.lastTick = tick;
    return f;
  }
  NS.pruneFlow = function (S, sym, tick) {
    if (!S || !S.instruments) return null;
    return pruneFlow(S, sym, tick == null ? ((S.clock && S.clock.tick) || 0) : tick);
  };

  function klineTrade(S, sym, px, qty) {
    var kl = S.kline && S.kline[sym];
    if (!kl || !Array.isArray(kl['1m'])) {
      var inst = NS.find(S, sym);
      if (!inst) return;
      kl = ensureKline(S, inst);
    }
    var m = Math.max(0, (S.clock && S.clock.tick) || 0);
    var amt0 = round2(px * qty);
    for (var i = 0; i < TFS.length; i++) {
      var tf = TFS[i][0], size = TFS[i][1];
      var t = Math.floor(m / size) * size;
      var arr = kl[tf];
      var last = arr.length ? arr[arr.length - 1] : null;
      if (!last || last.t !== t) {
        arr.push({ t: t, o: px, h: px, l: px, c: px, v: round4(qty), amt: amt0 });
        while (arr.length > KLINE_CAP) arr.shift();
      } else {
        if (px > last.h) last.h = px;
        if (px < last.l) last.l = px;
        last.c = px;
        last.v = round4(last.v + qty);
        last.amt = round2(last.amt + amt0);
      }
    }
  }

  function klineEnsure(S, inst, kl) {
    if (!kl) kl = ensureKline(S, inst);
    var px = inst.last;
    if (!(px > 0)) return;
    var m = Math.max(0, ((S.clock && S.clock.tick) || 0) - 1);
    for (var i = 0; i < TFS.length; i++) {
      var tf = TFS[i][0], size = TFS[i][1];
      var t = Math.floor(m / size) * size;
      var arr = kl[tf];
      var last = arr.length ? arr[arr.length - 1] : null;
      if (!last || last.t !== t) {
        arr.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
        while (arr.length > KLINE_CAP) arr.shift();
      } else {
        last.c = px;
        if (px > last.h) last.h = px;
        if (px < last.l) last.l = px;
      }
    }
  }

  /* 单分钟聚合落 K 线（CUR 或空聚合），一次更新 1m/5m/15m/1h/1D（内联，热路径） */
  function commitKline(S, inst, kl, cur) {
    var px = inst.last;
    var m = ((S.clock && S.clock.tick) || 0) - 1;
    if (m < 0) m = 0;
    var has = !!(cur && cur.has);
    var q = has ? Math.round(cur.v * 10000) / 10000 : 0;
    var amt = has ? Math.round(cur.amt * 100) / 100 : 0;
    var co = has ? cur.o : 0, ch = has ? cur.h : 0, cl = has ? cur.l : 0, cc = has ? cur.c : 0;
    var t5 = m - m % 5, t15 = m - m % 15, t60 = m - m % 60, tD = m - m % 1440;
    var a, n, last, t;
    /* 1m */
    a = kl['1m']; n = a.length; last = n ? a[n - 1] : null; t = m;
    if (!last || last.t !== t) {
      if (has) a.push({ t: t, o: co, h: ch, l: cl, c: cc, v: q, amt: amt });
      else if (px > 0) a.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
      if (a.length > KLINE_CAP) a.shift();
    } else if (has) {
      if (ch > last.h) last.h = ch; if (cl < last.l) last.l = cl;
      last.c = cc;
      last.v = Math.round((last.v + q) * 10000) / 10000;
      last.amt = Math.round((last.amt + amt) * 100) / 100;
    } else if (px > 0 && (last.c !== px || px > last.h || px < last.l)) { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
    /* 5m */
    a = kl['5m']; n = a.length; last = n ? a[n - 1] : null; t = t5;
    if (!last || last.t !== t) {
      if (has) a.push({ t: t, o: co, h: ch, l: cl, c: cc, v: q, amt: amt });
      else if (px > 0) a.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
      if (a.length > KLINE_CAP) a.shift();
    } else if (has) {
      if (ch > last.h) last.h = ch; if (cl < last.l) last.l = cl;
      last.c = cc;
      last.v = Math.round((last.v + q) * 10000) / 10000;
      last.amt = Math.round((last.amt + amt) * 100) / 100;
    } else if (px > 0 && (last.c !== px || px > last.h || px < last.l)) { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
    /* 15m */
    a = kl['15m']; n = a.length; last = n ? a[n - 1] : null; t = t15;
    if (!last || last.t !== t) {
      if (has) a.push({ t: t, o: co, h: ch, l: cl, c: cc, v: q, amt: amt });
      else if (px > 0) a.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
      if (a.length > KLINE_CAP) a.shift();
    } else if (has) {
      if (ch > last.h) last.h = ch; if (cl < last.l) last.l = cl;
      last.c = cc;
      last.v = Math.round((last.v + q) * 10000) / 10000;
      last.amt = Math.round((last.amt + amt) * 100) / 100;
    } else if (px > 0 && (last.c !== px || px > last.h || px < last.l)) { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
    /* 1h */
    a = kl['1h']; n = a.length; last = n ? a[n - 1] : null; t = t60;
    if (!last || last.t !== t) {
      if (has) a.push({ t: t, o: co, h: ch, l: cl, c: cc, v: q, amt: amt });
      else if (px > 0) a.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
      if (a.length > KLINE_CAP) a.shift();
    } else if (has) {
      if (ch > last.h) last.h = ch; if (cl < last.l) last.l = cl;
      last.c = cc;
      last.v = Math.round((last.v + q) * 10000) / 10000;
      last.amt = Math.round((last.amt + amt) * 100) / 100;
    } else if (px > 0 && (last.c !== px || px > last.h || px < last.l)) { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
    /* 1D */
    a = kl['1D']; n = a.length; last = n ? a[n - 1] : null; t = tD;
    if (!last || last.t !== t) {
      if (has) a.push({ t: t, o: co, h: ch, l: cl, c: cc, v: q, amt: amt });
      else if (px > 0) a.push({ t: t, o: px, h: px, l: px, c: px, v: 0, amt: 0 });
      if (a.length > KLINE_CAP) a.shift();
    } else if (has) {
      if (ch > last.h) last.h = ch; if (cl < last.l) last.l = cl;
      last.c = cc;
      last.v = Math.round((last.v + q) * 10000) / 10000;
      last.amt = Math.round((last.amt + amt) * 100) / 100;
    } else if (px > 0 && (last.c !== px || px > last.h || px < last.l)) { last.c = px; if (px > last.h) last.h = px; if (px < last.l) last.l = px; }
  }

  /* =====================================================================
   *  LOB：挂单 / 撤单 / 撮合 / 成交落地
   * ===================================================================== */

  function mmAdjustInv(S, sym, owner, side, qty) {
    if (owner !== 'mm') return;
    var ag = S.agents && S.agents[sym];
    if (!ag || !ag.mm) return;
    ag.mm.inv = round4((ag.mm.inv || 0) + (side === 'buy' ? qty : -qty));
  }
  function agentBookAdjust(S, sym, owner, side, qty) {
    if (!owner || owner === 'player' || owner === 'book') return;
    if (!S.agentBook) S.agentBook = {};
    var ob = S.agentBook[owner];
    if (!ob || typeof ob !== 'object') ob = S.agentBook[owner] = {};
    ob[sym] = round4((ob[sym] || 0) + (side === 'buy' ? qty : -qty));
  }

  function executeFill(S, inst, takerSide, aggressorOwner, aggressorId, makerOrder, makerSide, px, qty, opts) {
    var sym = inst.sym;
    var tick = (S.clock && S.clock.tick) || 0;
    inst.last = round2(px);
    if (inst.last > inst.high) inst.high = inst.last;
    if (inst.last < inst.low) inst.low = inst.last;
    var playerInvolved = aggressorOwner === 'player' || makerOrder.owner === 'player';
    if (!playerInvolved) inst.volume = round4((inst.volume || 0) + qty);
    if (CUR.sym === sym) {
      if (!CUR.has) { CUR.has = true; CUR.o = inst.last; CUR.h = inst.last; CUR.l = inst.last; CUR.c = inst.last; }
      else {
        if (inst.last > CUR.h) CUR.h = inst.last;
        if (inst.last < CUR.l) CUR.l = inst.last;
        CUR.c = inst.last;
      }
      CUR.v += qty;
      CUR.amt += inst.last * qty;
    } else {
      klineTrade(S, sym, inst.last, qty);
    }
    pushTape(S, sym, {
      tick: tick, ts: tick, px: inst.last, qty: round4(qty), side: takerSide,
      maker: makerOrder.owner === 'mm' ? 'mm' : (aggressorOwner === 'mm' ? 'mm' : (aggressorOwner === 'player' && makerOrder.owner === 'player' ? 'cross' : 'book'))
    });
    pushFlow(S, sym, tick, takerSide, qty);
    mmAdjustInv(S, sym, aggressorOwner, takerSide, qty);
    mmAdjustInv(S, sym, makerOrder.owner, makerSide, qty);
    agentBookAdjust(S, sym, aggressorOwner, takerSide, qty);
    agentBookAdjust(S, sym, makerOrder.owner, makerSide, qty);
    if (MC.trade && MC.trade.onBookFill) {
      if (makerOrder.owner === 'player') MC.trade.onBookFill(S, sym, makerOrder.id, qty, inst.last);
      if (aggressorOwner === 'player' && !(opts && opts.noSettle)) MC.trade.onBookFill(S, sym, aggressorId, qty, inst.last);
    }
  }

  /* 挂单被吃完时同步清理做市商记录（避免旧报价 id 残留） */
  function makerFilled(S, sym, mo) {
    if (mo.owner !== 'mm') return;
    var ag = S.agents && S.agents[sym];
    if (!ag || !ag.mm) return;
    if (ag.mm.bidId === mo.id) { ag.mm.bidId = null; ag.mm.bidPx = null; }
    if (ag.mm.askId === mo.id) { ag.mm.askId = null; ag.mm.askPx = null; }
  }

  /* 对手盘撮合：价格-时间优先；limitPx=null 表示市价单；超出 ±10% 限幅的档位不成交 */
  function matchBook(S, inst, side, qty, limitPx, owner, orderId, opts) {
    var lob = ensureLob(S, inst);
    var opp = side === 'buy' ? lob.asks : lob.bids;
    var band = priceBand(inst);
    var remaining = qty, fills = [];
    var guard = 0;
    while (remaining > EPS() && opp.length && guard++ < 400) {
      var lvl = opp[0];
      var px = lvl.px;
      if (limitPx != null) {
        if (side === 'buy' && px > limitPx + 1e-9) break;
        if (side === 'sell' && px < limitPx - 1e-9) break;
      }
      if (px > band.hi + 1e-9 || px < band.lo - 1e-9) break;
      while (remaining > EPS() && lvl.orders.length) {
        var mo = lvl.orders[0];
        var q = Math.min(remaining, mo.qty);
        if (!(q > EPS())) { lvl.orders.shift(); continue; }
        executeFill(S, inst, side, owner, orderId, mo, side === 'buy' ? 'sell' : 'buy', px, q, opts);
        mo.qty = round4(mo.qty - q);
        lvl.qty = round4(lvl.qty - q);
        remaining = round4(remaining - q);
        fills.push({ px: px, qty: q, side: side, maker: mo.owner, makerId: mo.id, takerId: orderId });
        if (mo.qty <= EPS()) { makerFilled(S, inst.sym, mo); lvl.orders.shift(); }
      }
      if (!lvl.orders.length || lvl.qty <= EPS()) opp.shift();
      else break;
    }
    return { fills: fills, remaining: round4(remaining), filled: round4(qty - remaining) };
  }

  /* 轻量撮合（主体订单用）：不构造 fills 明细对象；返回剩余未成交量 */
  function fastMatch(S, inst, side, qty, limitPx, owner, orderId) {
    var lob = S.lob[inst.sym];
    var opp = side === 'buy' ? lob.asks : lob.bids;
    var cap = C().MOVE_CAP_HOURLY || 0.10;
    var ref = inst.hourRef > 0 ? inst.hourRef : (inst.prevClose || inst.last || inst.anchor || 1);
    var bandLo = Math.max(inst.priceTick || 0.01, round2(ref * (1 - cap)));
    var bandHi = round2(ref * (1 + cap));
    var remaining = qty;
    var guard = 0;
    while (remaining > EPS() && opp.length && guard++ < 400) {
      var lvl = opp[0];
      var px = lvl.px;
      if (limitPx != null) {
        if (side === 'buy' && px > limitPx + 1e-9) break;
        if (side === 'sell' && px < limitPx - 1e-9) break;
      }
      if (px > bandHi + 1e-9 || px < bandLo - 1e-9) break;
      while (remaining > EPS() && lvl.orders.length) {
        var mo = lvl.orders[0];
        var q = remaining < mo.qty ? remaining : mo.qty;
        if (!(q > EPS())) { lvl.orders.shift(); continue; }
        executeFill(S, inst, side, owner, orderId, mo, side === 'buy' ? 'sell' : 'buy', px, q, null);
        mo.qty = round4(mo.qty - q);
        lvl.qty = round4(lvl.qty - q);
        remaining = round4(remaining - q);
        if (mo.qty <= EPS()) { makerFilled(S, inst.sym, mo); lvl.orders.shift(); }
      }
      if (!lvl.orders.length || lvl.qty <= EPS()) opp.shift();
      else break;
    }
    return remaining;
  }

  /* 主体市价单（无返回值细节） */
  function agentMarket(S, inst, side, qty, owner) {
    var rem = fastMatch(S, inst, side, qty, null, owner, null);
    return qty - rem;
  }
  /* 做市商限价挂单：返回 id（未成交剩余挂入簿）或 null */
  function mmPlace(S, inst, side, qty, px) {
    var orderId = genBookId(S, inst);
    var rem = fastMatch(S, inst, side, qty, px, 'mm', orderId);
    if (rem > EPS()) {
      addRestingOrder(S, inst, side, px, rem, 'mm', orderId, (S.clock && S.clock.tick) || 0);
      return orderId;
    }
    return null;
  }

  function removeBookOrderAt(S, sym, side, levelIdx, orderIdx) {
    var lob = S.lob && S.lob[sym];
    if (!lob) return null;
    var arr = side === 'buy' ? lob.bids : lob.asks;
    var lvl = arr[levelIdx];
    if (!lvl) return null;
    var o = lvl.orders[orderIdx];
    if (!o) return null;
    lvl.qty = round4(Math.max(0, lvl.qty - o.qty));
    lvl.orders.splice(orderIdx, 1);
    var out = { ok: true, sym: sym, side: side, px: lvl.px, qty: o.qty, owner: o.owner };
    if (!lvl.orders.length || lvl.qty <= EPS()) arr.splice(levelIdx, 1);
    return out;
  }

  function removeBookOrder(S, sym, id) {
    var lob = S.lob && S.lob[sym];
    if (!lob) return { ok: false, code: 'E_ORDER' };
    var sides = ['buy', 'sell'], s, i, j;
    for (s = 0; s < 2; s++) {
      var arr = sides[s] === 'buy' ? lob.bids : lob.asks;
      for (i = 0; i < arr.length; i++) {
        var orders = arr[i].orders;
        for (j = 0; j < orders.length; j++) {
          if (orders[j].id === id) return removeBookOrderAt(S, sym, sides[s], i, j);
        }
      }
    }
    return { ok: false, code: 'E_ORDER' };
  }
  /* 快速撤单：已知方向与价位（MM 每 tick 撤旧报价用） */
  function removeBookOrderByPx(S, sym, side, px, id) {
    var lob = S.lob && S.lob[sym];
    if (!lob) return null;
    var arr = side === 'buy' ? lob.bids : lob.asks;
    for (var i = 0; i < arr.length; i++) {
      if (Math.abs(arr[i].px - px) < 1e-9) {
        var orders = arr[i].orders;
        for (var j = 0; j < orders.length; j++) {
          if (orders[j].id === id) return removeBookOrderAt(S, sym, side, i, j);
        }
        return null;
      }
    }
    return null;
  }
  /* 无返回值快速撤单（MM 内部使用） */
  function removeByPxFast(S, sym, side, px, id) {
    var lob = S.lob && S.lob[sym];
    if (!lob) return false;
    var arr = side === 'buy' ? lob.bids : lob.asks;
    for (var i = 0; i < arr.length; i++) {
      var lvl = arr[i];
      if (Math.abs(lvl.px - px) < 1e-9) {
        var orders = lvl.orders;
        for (var j = 0; j < orders.length; j++) {
          if (orders[j].id === id) {
            var o = orders[j];
            lvl.qty = Math.round(Math.max(0, lvl.qty - o.qty) * 10000) / 10000;
            orders.splice(j, 1);
            if (!orders.length || lvl.qty <= 1e-9) arr.splice(i, 1);
            return true;
          }
        }
        return false;
      }
      if (side === 'buy' ? lvl.px < px : lvl.px > px) return false;
    }
    return false;
  }
  NS.removeBookOrder = removeBookOrder;
  NS.cancelBookOrder = function (S, sym, id) {
    if (!S || !sym || !id) return { ok: false, code: 'E_ORDER' };
    var r = removeBookOrder(S, sym, id);
    var inst = NS.find(S, sym);
    if (inst && S.lob && S.lob[sym]) syncQuote(S, inst);
    return r;
  };
  NS.hasBookOrder = function (S, sym, id) {
    var lob = S.lob && S.lob[sym];
    if (!lob) return false;
    var sides = [lob.bids, lob.asks], s, i, j;
    for (s = 0; s < 2; s++) {
      for (i = 0; i < sides[s].length; i++) {
        var orders = sides[s][i].orders;
        for (j = 0; j < orders.length; j++) if (orders[j].id === id) return true;
      }
    }
    return false;
  };

  function normLimitArgs(a, b, c, d, e) {
    if (a && typeof a === 'object') return a;
    return { sym: a, side: b, qty: c, px: d, owner: e };
  }
  function normMarketArgs(a, b, c, d) {
    if (a && typeof a === 'object') return a;
    return { sym: a, side: b, qty: c, owner: d };
  }

  function failOrder(code, extra) {
    var r = { ok: false, code: code, id: null, filled: 0, remaining: 0, fills: [], trades: [], avgPx: 0 };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) r[k] = extra[k];
    return r;
  }

  /* 限价单：能成交立即成交（价格-时间优先），剩余入簿排队。
   * 兼容两种调用：placeLimit(S, sym, side, qty, px, owner?) 或 placeLimit(S, {sym,side,qty,px,owner})。
   * 返回 { ok, code, id, sym, side, qty, px, filled, remaining, resting, fills, trades, avgPx }。 */
  NS.placeLimit = function (S, a, b, c, d, e) {
    if (!S) return failOrder('E_NOSTATE');
    var o = normLimitArgs(a, b, c, d, e);
    var inst = NS.find(S, o.sym);
    if (!inst) return failOrder('E_SYM', { sym: o.sym });
    if (o.side !== 'buy' && o.side !== 'sell') return failOrder('E_SIDE', { sym: inst.sym });
    if (inst.halted) return failOrder('E_HALT', { sym: inst.sym });
    var qty = Number(o.qty);
    if (!isFinite(qty) || !(qty > 0)) return failOrder('E_QTY', { sym: inst.sym });
    var rawPx = Number(o.px);
    if (!isFinite(rawPx) || !(rawPx > 0)) return failOrder('E_PRICE', { sym: inst.sym, side: o.side });
    ensureLob(S, inst);
    var tick = inst.priceTick || 0.01;
    var px = roundTick(rawPx, tick);
    if (px < tick) px = tick;
    var owner = o.owner || 'player';
    var orderId = o.orderId || genBookId(S, inst);
    var res = matchBook(S, inst, o.side, qty, px, owner, orderId, { noSettle: !!o.noSettle });
    var resting = false;
    if (res.remaining > EPS()) {
      addRestingOrder(S, inst, o.side, px, res.remaining, owner, orderId, (S.clock && S.clock.tick) || 0);
      resting = true;
      var lob = S.lob[inst.sym];
      lob.lastSeq = lob.seq || 0;
    }
    if (owner === 'player') syncQuote(S, inst);
    var cost = 0;
    for (var i = 0; i < res.fills.length; i++) cost += res.fills[i].px * res.fills[i].qty;
    var avgPx = res.filled > EPS() ? round2(cost / res.filled) : 0;
    return {
      ok: true, code: 'OK', id: orderId, sym: inst.sym, side: o.side, qty: qty, px: px,
      filled: res.filled, remaining: res.remaining, resting: resting,
      fills: res.fills, trades: res.fills, avgPx: avgPx
    };
  };

  /* 市价单：逐档吃对手盘（成交量加权均价），剩余撤销（不全额成交）。
   * 兼容两种调用：placeMarket(S, sym, side, qty, owner?) 或 placeMarket(S, {sym,side,qty,owner})。 */
  NS.placeMarket = function (S, a, b, c, d) {
    if (!S) return failOrder('E_NOSTATE');
    var o = normMarketArgs(a, b, c, d);
    var inst = NS.find(S, o.sym);
    if (!inst) return failOrder('E_SYM', { sym: o.sym });
    if (o.side !== 'buy' && o.side !== 'sell') return failOrder('E_SIDE', { sym: inst.sym });
    if (inst.halted) return failOrder('E_HALT', { sym: inst.sym });
    var qty = Number(o.qty);
    if (!isFinite(qty) || !(qty > 0)) return failOrder('E_QTY', { sym: inst.sym });
    ensureLob(S, inst);
    var owner = o.owner || 'player';
    var orderId = o.orderId || genBookId(S, inst);
    var res = matchBook(S, inst, o.side, qty, null, owner, orderId, { noSettle: !!o.noSettle });
    if (owner === 'player') syncQuote(S, inst);
    var cost = 0;
    for (var i = 0; i < res.fills.length; i++) cost += res.fills[i].px * res.fills[i].qty;
    var avgPx = res.filled > EPS() ? round2(cost / res.filled) : 0;
    return {
      ok: res.filled > EPS(), code: res.filled > EPS() ? 'OK' : 'E_PRICE',
      id: orderId, sym: inst.sym, side: o.side, qty: qty,
      filled: res.filled, remaining: res.remaining, fills: res.fills, trades: res.fills, avgPx: avgPx
    };
  };

  /* 撤单：优先撤玩家挂单（同步 S.orders + 冻资/冻券），否则撤在簿订单 */
  NS.cancelOrder = function (S, orderId) {
    if (!S) return { ok: false, code: 'E_NOSTATE' };
    if (!orderId) return { ok: false, code: 'E_ORDER' };
    if (S.orders) {
      for (var i = 0; i < S.orders.length; i++) {
        var o = S.orders[i];
        if (o.id !== orderId && o.bookId !== orderId) continue;
        if (o.status !== 'new' && o.status !== 'partial') continue;
        if (MC.trade && MC.trade.cancel) {
          var r = MC.trade.cancel(S, o.id);
          if (r && r.ok) return { ok: true, code: 'OK', order: o, id: orderId, sym: o.sym };
          return r || { ok: false, code: 'E_ORDER' };
        }
      }
    }
    var syms = S.lob ? Object.keys(S.lob) : [];
    for (var k = 0; k < syms.length; k++) {
      var rem = removeBookOrder(S, syms[k], orderId);
      if (rem.ok) {
        var inst = NS.find(S, syms[k]);
        if (inst) syncQuote(S, inst);
        return { ok: true, code: 'OK', id: orderId, sym: syms[k], side: rem.side, px: rem.px, qty: rem.qty };
      }
    }
    return { ok: false, code: 'E_ORDER', id: orderId };
  };

  /* =====================================================================
   *  盘口聚合：book / bookSnapshot / depth / kline / tape
   * ===================================================================== */

  function mapLevelOrders(px, side, orders) {
    var out = [];
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      out.push({
        id: o.id, side: side, px: px, qty: o.qty, owner: o.owner,
        tick: o.tick, ts: o.tick, own: o.owner === 'player'
      });
    }
    return out;
  }

  /* 聚合盘口：默认每边 30 档（inst.bookLevels / settings.bookLevels 可配 30–60） */
  NS.book = function (S, sym, levels) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    var lob = ensureLob(S, inst);
    var perSide = levels != null ? Math.max(1, Math.min(120, Math.round(Number(levels) || levelTarget(S, inst)))) : levelTarget(S, inst);
    var bids = [], asks = [], cumB = 0, cumA = 0, i, qty;
    for (i = 0; i < lob.bids.length && bids.length < perSide; i++) {
      var bl = lob.bids[i];
      qty = round4(bl.qty);
      cumB = round4(cumB + qty);
      bids.push({ px: bl.px, qty: qty, cum: cumB, orders: mapLevelOrders(bl.px, 'buy', bl.orders) });
    }
    for (i = 0; i < lob.asks.length && asks.length < perSide; i++) {
      var al = lob.asks[i];
      qty = round4(al.qty);
      cumA = round4(cumA + qty);
      asks.push({ px: al.px, qty: qty, cum: cumA, orders: mapLevelOrders(al.px, 'sell', al.orders) });
    }
    var sumBid = cumB, sumAsk = cumA;
    var denom = sumBid + sumAsk;
    var imbalance = denom > 0 ? round4(sumBid / denom) : 0.5;
    var bestBid = bids.length ? bids[0].px : 0;
    var bestAsk = asks.length ? asks[0].px : 0;
    var mid = (bestBid > 0 && bestAsk > 0) ? round2((bestBid + bestAsk) / 2) : inst.last;
    var spread = (bestBid > 0 && bestAsk > 0) ? round2(bestAsk - bestBid) : 0;
    return {
      sym: inst.sym, tick: inst.priceTick || 0.01, last: inst.last,
      bids: bids, asks: asks, bestBid: bestBid, bestAsk: bestAsk,
      mid: mid, spread: spread, imbalance: imbalance, ts: (S.clock && S.clock.tick) || 0
    };
  };

  /* 轻量盘口（UI 用）：[[px,qty]] 列表 */
  NS.bookSnapshot = function (S, sym, levels) {
    var b = NS.book(S, sym, levels);
    if (!b) return null;
    var bids = [], asks = [], i;
    for (i = 0; i < b.bids.length; i++) bids.push([b.bids[i].px, b.bids[i].qty]);
    for (i = 0; i < b.asks.length; i++) asks.push([b.asks[i].px, b.asks[i].qty]);
    return {
      sym: b.sym, bids: bids, asks: asks, mid: b.mid, spread: b.spread,
      imb: b.imbalance, imbalance: b.imbalance, bestBid: b.bestBid, bestAsk: b.bestAsk,
      last: b.last, tick: b.tick, ts: b.ts
    };
  };

  /* K 线：返回最近 n 根（升序）。返回值是数组，同时挂 .sym/.tf/.bars/.lastTick 兼容两种约定 */
  NS.kline = function (S, sym, tf, n) {
    var inst = NS.find(S, sym);
    if (!inst) return [];
    var kl = ensureKline(S, inst);
    var key = '1m';
    for (var i = 0; i < TFS.length; i++) if (TFS[i][0] === tf) { key = tf; break; }
    var arr = kl[key] || [];
    var lim = n == null ? 120 : Math.max(0, Math.floor(Number(n) || 0));
    var out = lim > 0 ? arr.slice(-lim) : [];
    var bars = out.slice();
    try {
      bars.sym = inst.sym;
      bars.tf = key;
      bars.lastTick = (S.clock && S.clock.tick) || 0;
      bars.bars = bars;
    } catch (e0) { /* 冻结数组等极端情况忽略 */ }
    return bars;
  };

  /* 逐笔成交：最新在前；默认 40 条（最多 200 条） */
  NS.tape = function (S, sym, n) {
    var arr = S && S.tape ? S.tape[sym] : null;
    if (!Array.isArray(arr)) return [];
    var lim = n == null ? 40 : Math.max(0, Math.floor(Number(n) || 0));
    if (lim > TAPE_CAP) lim = TAPE_CAP;
    if (lim <= 0) return [];
    var start = Math.max(0, arr.length - lim);
    var out = [];
    for (var i = arr.length - 1; i >= start; i--) {
      var e = arr[i];
      out.push({ tick: e.tick, ts: e.ts != null ? e.ts : e.tick, px: e.px, qty: e.qty, side: e.side, maker: e.maker });
    }
    return out;
  };

  /* 旧 60 档盘口接口：直接映射真实 LOB，返回 {px,qty,cum} */
  NS.depth = function (S, sym, levels) {
    var inst = NS.find(S, sym);
    if (!inst) return null;
    var lob = ensureLob(S, inst);
    var perSide = levels != null ? Math.max(1, Math.min(60, Math.round(Number(levels) || 60))) : 60;
    var bids = [], asks = [], cumB = 0, cumA = 0, i;
    for (i = 0; i < lob.bids.length && bids.length < perSide; i++) {
      cumB = round4(cumB + lob.bids[i].qty);
      bids.push({ px: lob.bids[i].px, qty: round4(lob.bids[i].qty), cum: cumB });
    }
    for (i = 0; i < lob.asks.length && asks.length < perSide; i++) {
      cumA = round4(cumA + lob.asks[i].qty);
      asks.push({ px: lob.asks[i].px, qty: round4(lob.asks[i].qty), cum: cumA });
    }
    return { sym: inst.sym, bids: bids, asks: asks, mid: inst.last, spread: round2(lob.asks.length && lob.bids.length ? lob.asks[0].px - lob.bids[0].px : inst.ask - inst.bid) };
  };

  /* =====================================================================
   *  交易驱动主体（每 tick 注入订单到同一 LOB）
   * ===================================================================== */

  function randQty(S, range) {
    var lo = range && range[0] != null ? range[0] : 1;
    var hi = range && range[1] != null ? range[1] : lo;
    return Math.max(1, Math.round(lo + RNG().next(S) * (hi - lo)));
  }

  function bars1m(S, sym) {
    var kl = S.kline && S.kline[sym];
    return (kl && Array.isArray(kl['1m'])) ? kl['1m'] : [];
  }

  function updateFair(S, inst, micro, macroMin) {
    var C0 = C();
    var anchor = inst.anchor || inst.last || 1;
    var fair = inst.fair > 0 ? inst.fair : anchor;
    var base = (C0.KAPPA || 0.08) * (anchor / Math.max(1e-9, fair) - 1) / 1440;
    var macro = (macroMin && macroMin[inst.countryId] ? macroMin[inst.countryId] : 0) * betaFast(inst);
    var sens = S.sentiment && S.sentiment[inst.sym];
    var news = ((sens && sens.pending) || 0) / (C0.HOURS_PER_DAY || 24) / 60;
    var idio = RNG().norm(S) * ((inst.vol || VOL_BY_KIND[inst.kind] || 0.3) / Math.sqrt(365) / Math.sqrt(1440));
    var drift = (micro.mmDrift || 0) / 1440;
    var r = clamp(base + macro + news + idio + drift, -0.005, 0.005);
    var nf = round2(fair * (1 + r));
    if (!(nf >= (inst.priceTick || 0.01))) nf = inst.priceTick || 0.01;
    inst.fair = nf;
  }
  function betaFast(inst) {
    if (inst.kind === 'index') return 1;
    if (inst.kind === 'fx' || inst.kind === 'bond') return 0.2;
    return (inst.beta == null) ? 1 : inst.beta;
  }

  function mmStep(S, inst, micro) {
    var ag = S.agents && S.agents[inst.sym];
    if (!ag || !ag.mm) return;
    var mm = ag.mm;
    var tick = inst.priceTick || 0.01;
    var fair = inst.fair > 0 ? inst.fair : (inst.last || inst.anchor || 1);
    var cap = micro.mmInvCap || 2000;
    var inv = mm.inv || 0;
    var skew = (micro.mmSkew == null ? 0.6 : micro.mmSkew) * clamp(inv / cap, -1, 1);
    var spread = Math.max(2 * tick, round2(fair * (micro.mmSpreadBps == null ? 60 : micro.mmSpreadBps) / 10000));
    var res = fair * (1 - skew * 0.01);
    var band = priceBand(inst);
    var qtyBase = Math.max(1, Math.round((inst.depth || 2000) / (C().DEPTH_LEVELS || 60)));
    var bidPx = roundTick(res - spread / 2, tick);
    var askPx = roundTick(res + spread / 2, tick);
    if (bidPx < tick) bidPx = tick;
    if (askPx <= bidPx) askPx = roundTick(bidPx + tick, tick);
    if (bidPx < band.lo) bidPx = roundTick(band.lo, tick);
    if (bidPx > band.hi) bidPx = roundTick(band.hi, tick);
    if (askPx > band.hi) askPx = roundTick(band.hi, tick);
    if (askPx < band.lo) askPx = roundTick(band.lo, tick);
    if (askPx <= bidPx) {
      if (askPx <= band.hi - tick) askPx = roundTick(bidPx + tick, tick);
      else if (bidPx - tick >= band.lo) bidPx = roundTick(askPx - tick, tick);
    }
    if (askPx <= bidPx) return;
    /* 报价刷新阈值：目标价相对当前报价偏移不足阈值且未交叉时不撤单重挂（降低无效换手） */
    var repriceBps = micro.mmRepriceBps == null ? 12 : micro.mmRepriceBps;
    var minMove = Math.max(2 * tick, round2(fair * repriceBps / 10000));
    var lobMm = S.lob && S.lob[inst.sym];
    var topBid = lobMm && lobMm.bids.length ? lobMm.bids[0].px : 0;
    var topAsk = lobMm && lobMm.asks.length ? lobMm.asks[0].px : 0;
    var wantBid = inv < cap - EPS() && bidPx > 0;
    var reBid = !mm.bidId || mm.bidPx == null || Math.abs(bidPx - mm.bidPx) >= minMove - 1e-9 || (topAsk > 0 && mm.bidPx >= topAsk - 1e-9);
    if (mm.bidId && (!wantBid || reBid)) {
      if (mm.bidPx != null) removeByPxFast(S, inst.sym, 'buy', mm.bidPx, mm.bidId);
      else removeBookOrder(S, inst.sym, mm.bidId);
      mm.bidId = null; mm.bidPx = null;
    }
    if (wantBid && !mm.bidId) {
      var bidId = mmPlace(S, inst, 'buy', qtyBase, bidPx);
      if (bidId) { mm.bidId = bidId; mm.bidPx = bidPx; }
    }
    var wantAsk = inv > -cap + EPS() && askPx > 0;
    var reAsk = !mm.askId || mm.askPx == null || Math.abs(askPx - mm.askPx) >= minMove - 1e-9 || (topBid > 0 && mm.askPx <= topBid + 1e-9);
    if (mm.askId && (!wantAsk || reAsk)) {
      if (mm.askPx != null) removeByPxFast(S, inst.sym, 'sell', mm.askPx, mm.askId);
      else removeBookOrder(S, inst.sym, mm.askId);
      mm.askId = null; mm.askPx = null;
    }
    if (wantAsk && !mm.askId) {
      var askId = mmPlace(S, inst, 'sell', qtyBase, askPx);
      if (askId) { mm.askId = askId; mm.askPx = askPx; }
    }
  }

  function informedStep(S, inst, micro) {
    if (!(micro.infRate > 0)) return;
    if (!RNG().chance(S, micro.infRate)) return;
    var ag = S.agents && S.agents[inst.sym];
    if (!ag || !ag.informed) return;
    var anchor = inst.anchor || inst.last || 1;
    var bias = (inst.driftBias || 0) + NS.sentimentOf(S, inst.sym) * 0.02;
    var perceived = anchor * (1 + bias + (ag.informed.err || 0));
    var last = inst.last || 0;
    if (!(last > 0)) return;
    var sig = perceived / last - 1;
    var thr = micro.infThreshold == null ? 0.003 : micro.infThreshold;
    if (Math.abs(sig) < thr) return;
    var side = sig > 0 ? 'buy' : 'sell';
    var qty = randQty(S, micro.infQty || [10, 80]);
    agentMarket(S, inst, side, qty, 'informed');
  }

  function momentumStep(S, inst, micro) {
    if (!(micro.momRate > 0)) return;
    if (!RNG().chance(S, micro.momRate)) return;
    var bars = bars1m(S, inst.sym);
    if (bars.length < 2) return;
    var lb = Math.max(1, Math.round(micro.momLookback || 30));
    var lastC = bars[bars.length - 1].c;
    var ref = bars[Math.max(0, bars.length - 1 - lb)].c;
    if (!(ref > 0)) return;
    var ret = lastC / ref - 1;
    if (Math.abs(ret) < 0.0002) return;
    var side = ret > 0 ? 'buy' : 'sell';
    var scale = Math.min(1, Math.abs(ret) / 0.01);
    var base = randQty(S, micro.momQty || [20, 120]);
    var qty = Math.max(1, Math.round(base * (0.3 + 0.7 * scale)));
    agentMarket(S, inst, side, qty, 'momentum');
  }

  function contrarianStep(S, inst, micro) {
    if (!(micro.conRate > 0)) return;
    if (!RNG().chance(S, micro.conRate)) return;
    var bars = bars1m(S, inst.sym);
    if (bars.length < 5) return;
    var lb = Math.min(Math.max(5, Math.round(micro.conLookback || 60)), bars.length);
    var start = bars.length - lb;
    var sum = 0, i, c;
    for (i = start; i < bars.length; i++) sum += bars[i].c;
    var mean = sum / lb;
    var varSum = 0;
    for (i = start; i < bars.length; i++) { c = bars[i].c - mean; varSum += c * c; }
    var sd = Math.sqrt(varSum / lb);
    var lastC = bars[bars.length - 1].c;
    if (!(sd > 1e-9)) return;
    var z = (lastC - mean) / sd;
    var band = micro.conBand == null ? 2 : micro.conBand;
    if (Math.abs(z) < band) return;
    var side = z > 0 ? 'sell' : 'buy';
    var qty = randQty(S, micro.conQty || [20, 120]);
    agentMarket(S, inst, side, qty, 'contrarian');
  }

  function noiseStep(S, inst, micro) {
    if (!(micro.noiseRate > 0)) return;
    if (!RNG().chance(S, micro.noiseRate)) return;
    var side = RNG().next(S) < 0.5 ? 'buy' : 'sell';
    var rq = micro.noiseQty || [5, 50];
    var med = Math.sqrt(Math.max(1, rq[0]) * Math.max(1, rq[1]));
    var q = Math.round(Math.exp(Math.log(med) + (micro.noiseSigma == null ? 0.6 : micro.noiseSigma) * RNG().norm(S)));
    q = Math.max(Math.max(1, Math.round(rq[0])), Math.min(Math.round(rq[1]), q));
    if (q < 1) q = 1;
    agentMarket(S, inst, side, q, 'noise');
    if (RNG().chance(S, 0.2)) {
      var side2 = RNG().next(S) < 0.5 ? 'buy' : 'sell';
      var q2 = randQty(S, rq);
      agentMarket(S, inst, side2, q2, 'noise');
    }
  }

  function instStep(S, inst, micro) {
    var ag = S.agents && S.agents[inst.sym];
    if (!ag || !ag.inst) return;
    var st = ag.inst;
    if (!(st.left > 0)) {
      var pending = MC.events && MC.events.pendingOf ? MC.events.pendingOf(S, inst.sym) : 0;
      var score = MC.events && MC.events.sentimentOf ? MC.events.sentimentOf(S, inst.sym) : 0;
      if (st.lastPending !== pending || st.lastScore !== score) {
        st.lastPending = pending;
        st.lastScore = score;
        st.key = round4(pending) + '|' + round4(score);
        var mag = Math.max(Math.abs(pending), Math.abs(score) * 0.5);
        var trig = micro.instTrigger == null ? 0.03 : micro.instTrigger;
        if (mag > trig) {
          var dir = pending !== 0 ? (pending > 0 ? 1 : -1) : (score > 0 ? 1 : -1);
          var ex = micro.instExtreme == null ? 0.8 : micro.instExtreme;
          if (Math.abs(score) >= ex) dir = -dir;
          var iq = micro.instQty || [500, 3000];
          var total = iq[0] + RNG().next(S) * (iq[1] - iq[0]);
          var batches = Math.max(1, Math.round(micro.instBatch || 5));
          st.side = dir > 0 ? 'buy' : 'sell';
          st.batchQty = Math.max(1, Math.round(total / batches));
          st.left = batches;
        }
      }
    }
    if (st.left > 0) {
      var q = st.batchQty;
      st.side = st.side === 'sell' ? 'sell' : 'buy';
      st.left--;
      agentMarket(S, inst, st.side, q, 'inst');
    }
  }

  function purgeOutOfBand(S, inst) {
    var lob = S.lob && S.lob[inst.sym];
    if (!lob) return;
    var band = priceBand(inst);
    var sides = [lob.bids, lob.asks], s, i, j;
    for (s = 0; s < 2; s++) {
      var arr = sides[s];
      for (i = arr.length - 1; i >= 0; i--) {
        var lvl = arr[i];
        var outside = lvl.px > band.hi + 1e-9 || lvl.px < band.lo - 1e-9;
        for (j = lvl.orders.length - 1; j >= 0; j--) {
          if (!outside || lvl.orders[j].owner === 'player') continue;
          lvl.qty = round4(lvl.qty - lvl.orders[j].qty);
          lvl.orders.splice(j, 1);
        }
        if (!lvl.orders.length || lvl.qty <= EPS()) arr.splice(i, 1);
      }
    }
  }

  function replenishLiquidity(S, inst) {
    var lob = S.lob && S.lob[inst.sym];
    if (!lob) return;
    var tick = inst.priceTick || 0.01;
    var target = levelTarget(S, inst);
    var baseSize = Math.max(1, baseLevelSize(S, inst));
    var step = levelStep(inst);
    if (!(step > 0) || !isFinite(step)) step = tick;
    var tickNow = (S.clock && S.clock.tick) || 0;
    var band = priceBand(inst);
    var lo = Math.max(tick, band.lo);
    var hi = band.hi;
    if (!(hi > lo)) hi = lo + tick;
    var ref = refPrice(inst);
    if (ref < lo) ref = lo;
    if (ref > hi) ref = hi;
    var bidHad = lob.bids.length > 0, askHad = lob.asks.length > 0;
    var side, s, i, arr, lvl, need, px;
    for (s = 0; s < 2; s++) {
      side = s === 0 ? 'buy' : 'sell';
      arr = side === 'buy' ? lob.bids : lob.asks;
      var opp = side === 'buy' ? lob.asks : lob.bids;
      /* 1) 补足现有档位数量（仅限价格带内的档位，越界档位不追加） */
      for (i = 0; i < arr.length; i++) {
        lvl = arr[i];
        if (!(lvl.px > 0) || !isFinite(lvl.px) || lvl.px < lo - 1e-9 || lvl.px > hi + 1e-9) continue;
        if (lvl.qty < baseSize - EPS()) {
          need = baseSize - lvl.qty;
          if (need > EPS()) addRestingOrder(S, inst, side, lvl.px, need, 'book', genBookId(S, inst), tickNow);
        }
      }
      /* 对手方在价格带内的最优价（用于单边空簿锚定） */
      var oppBest = 0;
      for (i = 0; i < opp.length; i++) {
        var op = opp[i].px;
        if (op > 0 && isFinite(op) && op >= lo - 1e-9 && op <= hi + 1e-9) { oppBest = op; break; }
      }
      var oppTop = opp.length ? opp[0].px : 0;
      var anchored = side === 'buy' ? askHad : bidHad;
      var anchor = (anchored && oppBest > 0) ? oppBest : ref;
      var guard = 0;
      while (arr.length < target && guard++ < 200) {
        if (arr.length) {
          var outer = arr[arr.length - 1].px;
          px = side === 'buy' ? roundTick(outer - step, tick) : roundTick(outer + step, tick);
        } else if (side === 'buy') {
          px = roundTick(anchor - step, tick);
          if (px < lo) px = roundTick(anchor - tick, tick);
        } else {
          px = roundTick(anchor + step, tick);
          if (px > hi) px = roundTick(anchor + tick, tick);
        }
        if (!(px > 0) || !isFinite(px)) break;
        if (px < lo - 1e-9 || px > hi + 1e-9) break;
        if (side === 'buy') {
          if (oppTop > 0 && px >= oppTop - 1e-9) break;
        } else {
          if (oppTop > 0 && px <= oppTop + 1e-9) break;
        }
        addRestingOrder(S, inst, side, px, baseSize, 'book', genBookId(S, inst), tickNow);
      }
    }
  }

  /* 单个分钟的微观推进（引擎 tickMinute 每个 tick 调用一次；含全部标的） */
  NS.stepMinute = function (S) {
    if (!S || !S.instruments) return;
    if (!S.clock) S.clock = { tick: 0, day: 1, hour: 9, minute: 0 };
    if (!S.lob) S.lob = {};
    if (!S.kline) S.kline = {};
    if (!S.tape) S.tape = {};
    if (!S.flow) S.flow = {};
    if (!S.agents) S.agents = {};
    var tick = S.clock.tick || 0;
    var micro = microOf(S);
    var insts = S.instruments;
    var lobMap = S.lob, klMap = S.kline, flMap = S.flow, agMap = S.agents, tapeMap = S.tape;
    var C_ = CUR;
    var dayTicks = C().TICK_PER_DAY || MINUTES_PER_DAY;
    var hourBoundary = ((tick - 1) % 60 === 0); /* 新交易小时的开始（每 60 分钟） */
    var hourIdx = Math.floor(Math.max(0, tick - 1) % dayTicks / 60);
    var macroMin = {};
    if (S.countries && S.countries.length) {
      for (var ci = 0; ci < S.countries.length; ci++) {
        var ctry = S.countries[ci];
        macroMin[ctry.id] = NS.macroDriftOf(S, ctry.id) / 60;
      }
    }
    for (var i = 0; i < insts.length; i++) {
      var inst = insts[i];
      var sym = inst.sym;
      var lob = lobMap[sym];
      var kl = klMap[sym];
      var fl = flMap[sym];
      var ag = agMap[sym];
      if (!lob || !lob.bids || !lob.asks || !kl || !Array.isArray(kl['1m']) || !fl || !ag || !Array.isArray(fl.buf) || !Array.isArray(inst.hours)) {
        ensureLevels(S, inst);
        ensureLob(S, inst);
        ensureKline(S, inst);
        if (!S.flow[sym]) ensureFlow(S, sym, tick);
        if (!S.agents[sym]) initAgentState(S, inst);
        if (!Array.isArray(tapeMap[sym])) attachTape(S, sym, S.lob[sym]);
        lob = S.lob[sym]; kl = S.kline[sym]; fl = S.flow[sym]; ag = S.agents[sym];
      }
      if (inst.halted) {
        inst.hours[hourIdx] = inst.last;
        commitKline(S, inst, kl, null);
        if (tick % 10 === 0) pruneFlow(S, sym, tick);
        continue;
      }
      if (hourBoundary || tick <= 1) {
        inst.hourRef = inst.last;
        purgeOutOfBand(S, inst);
        replenishLiquidity(S, inst);
      }
      updateFair(S, inst, micro, macroMin);
      C_.sym = sym; C_.has = false; C_.v = 0; C_.amt = 0;
      mmStep(S, inst, micro);
      informedStep(S, inst, micro);
      momentumStep(S, inst, micro);
      contrarianStep(S, inst, micro);
      noiseStep(S, inst, micro);
      instStep(S, inst, micro);
      /* 盘中任一侧被吃空：立即按当前有效价（last / 对侧最优）补齐，避免空簿持续到下一小时边界 */
      if (!lob.bids.length || !lob.asks.length) replenishLiquidity(S, inst);
      /* 内联 syncQuote（每 tick 每标的，热路径） */
      var lq = lob;
      var tickI = inst.priceTick || 0.01;
      var bb = lq.bids.length ? lq.bids[0].px : 0;
      var ba = lq.asks.length ? lq.asks[0].px : 0;
      var lastPx = refPrice(inst);
      var bandI = priceBand(inst);
      var loI = Math.max(tickI, bandI.lo), hiI = bandI.hi;
      if (!(hiI > loI)) hiI = loI + tickI;
      if (!(bb > 0) || !isFinite(bb) || bb < loI - 1e-9 || bb > hiI + 1e-9) bb = 0;
      if (!(ba > 0) || !isFinite(ba) || ba < loI - 1e-9 || ba > hiI + 1e-9) ba = 0;
      if (!(bb > 0)) bb = roundTick(Math.min(Math.max(loI, lastPx - tickI), Math.max(loI, hiI - tickI)), tickI);
      if (!(ba > 0)) ba = roundTick(Math.min(Math.max(loI + tickI, lastPx + tickI), hiI), tickI);
      if (bb < loI) bb = roundTick(Math.min(loI, hiI), tickI);
      if (ba > hiI) ba = roundTick(hiI, tickI);
      if (ba <= bb) ba = roundTick(Math.min(hiI, bb + tickI), tickI);
      if (ba <= bb) bb = roundTick(Math.max(loI, ba - tickI), tickI);
      inst.bid = Math.round(bb * 100) / 100;
      inst.ask = Math.round(ba * 100) / 100;
      inst.spread = Math.round((ba - bb) * 100) / 100;
      inst.bidSize = lq.bids.length ? Math.max(1, Math.round(lq.bids[0].qty)) : 1;
      inst.askSize = lq.asks.length ? Math.max(1, Math.round(lq.asks[0].qty)) : 1;
      if (!(inst.last > 0)) inst.last = Math.round((bb + ba) / 2 * 100) / 100;
      inst.hours[hourIdx] = inst.last;
      commitKline(S, inst, kl, C_);
      C_.sym = null;
      if (tick % 10 === 0) pruneFlow(S, sym, tick);
    }
  };

  /* =====================================================================
   *  停牌 / 除息 / 旧盘口 tick（兼容入口）
   * ===================================================================== */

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
  NS.maybeHalt = maybeHalt;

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
  NS.applyExDiv = applyExDiv;

  /* 旧日级行情 tick（兼容入口）：推进 1440 分钟市场（不跑 P2–P8 日终结算），返回 {moved,halted,hours} */
  NS.tick = function (S) {
    if (!S) return null;
    var C0 = C();
    var hours = C0.HOURS_PER_DAY || 24;
    var dayTicks = C0.TICK_PER_DAY || 1440;
    var i, inst;
    var moved = 0, halted = 0;
    NS.ensureMarket(S);
    for (i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
      inst.prevClose = inst.last;
      inst.volume = 0;
      var g = 0;
      for (var k = 0; k < (S.countries || []).length; k++) if (S.countries[k].id === inst.countryId) g = (S.countries[k].growth || 0) / 100 / 365;
      g = clamp(g, -0.0005, 0.0005);
      inst.anchor = round2(Math.max(0.01, inst.anchor * (1 + g)));
      inst.fair = inst.anchor;
    }
    maybeHalt(S);
    applyExDiv(S, 0);
    for (i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
      inst.open = inst.last;
      inst.high = inst.last;
      inst.low = inst.last;
      inst.hourRef = inst.last;
    }
    for (var m = 0; m < dayTicks; m++) {
      S.clock.tick = (S.clock.tick || 0) + 1;
      S.clock.day = Math.floor(S.clock.tick / dayTicks) + 1;
      var rem = S.clock.tick % dayTicks;
      S.clock.hour = ((C0.START_HOUR == null ? 9 : C0.START_HOUR) + Math.floor(rem / 60)) % 24;
      S.clock.minute = rem % 60;
      NS.stepMinute(S);
      if (rem % 60 === 0 && MC.trade && MC.trade.settleOpenOrders) MC.trade.settleOpenOrders(S, S.clock.hour);
    }
    for (i = 0; i < S.instruments.length; i++) {
      inst = S.instruments[i];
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
    S.clock.minute = 0;
    return { moved: moved, halted: halted, hours: hours };
  };

  root.MC.market = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
