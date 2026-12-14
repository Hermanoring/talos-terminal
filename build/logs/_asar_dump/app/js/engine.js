/* MARGIN CALL · TALOS — 引擎（建局 / 日循环 / 存档），无 DOM 依赖，可被 node 直接 require 测试
 * 日循环 P0–P8：开盘 → 行情(24h) → 事件 → 结算 → 追保 → 强平 → 分红 → 评分 → 存档标记
 * 确定性：所有随机数走 MC.rng（种子在 S.rng）；禁用 Math.random / Date.now。
 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  var VERSION = '0.1.0-exp';

  /* ---------- 常量表（引擎与 UI 共用的唯一真源） ---------- */
  var CONST = {
    VERSION: VERSION,
    EPS: 1e-9,
    START_CASH: 100000,
    HOURS_PER_DAY: 24,
    START_HOUR: 9,
    MOVE_CAP_HOURLY: 0.10,
    KAPPA: 0.08,
    POTENTIAL_GROWTH: 2.0,
    BETA_SCALE: 1,
    MACRO_DRIFT_CAP_DAILY: 0.0015,
    DEPTH_LEVELS: 60,
    PRICE_TICK: 0.01,
    HIST_CAP: 240,
    MAINT_PCT: 0.04,
    MARGIN_TARGET: 1.25,
    CALL_WINDOW_TICKS: 360,
    CALL_GAP_TICKS: 1440,
    EPISODE_CAP: 8,
    FIN_SPREAD_PP: 2.8,
    FIN_APR_MIN: 0.5,
    FIN_APR_MAX: 30,
    BORROW_EQ: 0.0001,
    BORROW_MACRO: 0.0002,
    DIV_TAX: 0.2,
    COMM_STOCK: 0,
    COMM_COMMODITY: 0.0008,
    COMM_CRYPTO: 0.0025,
    COMM_BOND: 0.001,
    COMM_FX: 0.0005,
    COMM_FUTURE: 0.0005,
    TAX_SHORT: 0.45,
    TAX_LONG: 0.25,
    CARRY_DAYS: 365,
    LOSS_ST_YEARS: 5,
    LOSS_LT_YEARS: 3,
    CAR_MIN: 0.08,
    BANK_CRIT: 0.02,
    LOAN_TERM_DAYS: 30,
    STAGE3_DAYS: 90,
    INS_PREMIUM: 80,
    INS_DEDUCT: 200,
    UNINSURED_SHOCK: 2000,
    HEALTH_LOSS: 15,
    HEALTH_SHOCK_P: 0.08,
    SENT_DECAY: 0.2,
    RUMOR_TRUE_P: 0.55,
    RUMOR_DAYS: 3,
    RUMOR_INTERVAL: 7,
    EVENT_EXTRA_P: 0.35,
    MEETING_DAYS: 42,
    SCORE_HISTORY_CAP: 240,
    SUPPLY_UTIL_STEP: 0.0074,
    SUPPLY_LABOR: 0.10,
    SUPPLY_MAINT: 0.05,
    SUPPLY_EPS_ELAST: 0.05,
    MAX_LEVERAGE: 5,
    MAX_ORDERS: 60,
    /* ---- 契约 §9 别名（同值双键，禁止分叉） ---- */
    TICK_PER_DAY: 1440,
    TICK_PER_MIN: 1,
    CALL_WINDOW_HOURS: 6,
    SELLOUT_HOURS: 3,
    TAX_ST: 0.45,
    TAX_LT: 0.25,
    PENALTY_BPS: 25,
    INS_CLAIM_COOLDOWN_DAYS: 30
  };
  CONST.APP_VERSION = VERSION;
  MC.CONST = CONST;
  MC.VERSION = VERSION;
  try { Object.freeze(CONST); } catch (e0) { /* 老引擎忽略 */ }

  function C() { return MC.CONST || CONST; }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }

  function DATA() {
    if (root.MCData) return root.MCData;
    if (MC.data) return MC.data;
    return {};
  }

  var GAME = null;
  var MIGRATIONS = []; /* {from, to, up(S)} */

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  /* 稳定序列化（键排序）→ 存档哈希 */
  function stable(x) {
    if (x === null || typeof x !== 'object') return JSON.stringify(x);
    if (Array.isArray(x)) {
      var a = [];
      for (var i = 0; i < x.length; i++) a.push(stable(x[i]));
      return '[' + a.join(',') + ']';
    }
    var keys = Object.keys(x).sort();
    var parts = [];
    for (var k = 0; k < keys.length; k++) parts.push(JSON.stringify(keys[k]) + ':' + stable(x[keys[k]]));
    return '{' + parts.join(',') + '}';
  }

  /* ---------- 建局 ---------- */
  NS.newGame = function (seed) {
    var src = DATA();
    /* 契约：MC.newGame() / MC.newGame(123) / MC.newGame({seed:123}) 等价 */
    var opt = (seed && typeof seed === 'object') ? seed : null;
    var rawSeed = opt ? opt.seed : seed;
    if (!src || !src.instruments) throw new Error('MCData 缺失：无法建局');
    var startCash = (src.meta && src.meta.startCash) || C().START_CASH;
    var sd = (rawSeed == null ? ((src.meta && src.meta.seed) || 20261214) : rawSeed) >>> 0;
    if (!sd) sd = 20261214;

    var S = {
      version: VERSION,
      seed: sd,
      rng: MC.rng.make(sd),
      clock: { tick: 0, day: 1, hour: C().START_HOUR, minute: 0 },
      cash: round2(startCash),
      equity: round2(startCash),
      peakEquity: round2(startCash),
      positions: [],
      orders: [],
      closed: [],
      journal: [],
      news: [],
      instruments: (src.instruments || []).map(function (x) { return MC.market.build(x); }),
      companies: [],
      countries: [],
      countryHistory: [],
      sentiment: {},
      watch: [],
      settings: {
        defaultLeverage: 1,
        maxLeverage: C().MAX_LEVERAGE,
        confirmOrder: true,
        autosave: true,
        soundOn: false,
        locale: 'zh-Hans'
      },
      score: { value: 0, tier: 1, rating: 'C-', title: '街边报价员', history: [] },
      loans: [],
      insurances: [],
      risk: { call: null, calls: [], lastCheckTick: 0, breaches: 0, liquidations: 0 },
      stats: {
        trades: 0, wins: 0, losses: 0, grossProfit: 0, grossLoss: 0, fills: 0, slipBpsSum: 0,
        maxDrawdown: 0, drawdown: 0, realized: 0, dividends: 0, claims: 0, health: 100,
        carryUsed: 0, lossCarry: { st: [], lt: [] }, kinds: {}, trend: [], uninsuredShocks: 0
      },
      ledger: {
        feesPaid: 0, taxPaid: 0, turnover: 0, tradeCount: 0, interest: 0, borrowFee: 0,
        interestIncome: 0, dividendNet: 0, supplyCost: 0, insurance: 0, penalty: 0
      },
      seq: { news: 0, order: 0, trade: 0, journal: 0, claim: 0, loan: 0, call: 0 },
      meta: {
        startCash: round2(startCash), startDay: 1, createdAtTick: 0, lastStepDay: 1, playedDays: 0,
        flags: { bankruptcy: false, saveFailed: false }, autosaveDay: 0, lastEventDay: 0
      }
    };

    /* 公司（含财报偏移与派息计划） */
    for (var i = 0; i < (src.companies || []).length; i++) {
      var co = clone(src.companies[i]);
      co.earningsOffset = (i * 7) % 90;
      if (co.dividend && co.dividend.amount > 0) {
        co.dividend = {
          amount: co.dividend.amount,
          amountPerShare: co.dividend.amount,
          yieldPct: co.dividend.yieldPct,
          payoutRatio: co.dividend.payoutRatio,
          exDay: co.dividend.exDay == null ? 46 : co.dividend.exDay,
          payDay: (co.dividend.exDay == null ? 46 : co.dividend.exDay) + 7,
          paid: false
        };
      } else {
        co.dividend = null;
      }
      S.companies.push(co);
    }

    /* 国家与银行（资本按 CAR 反推，保证 car 与数据一致） */
    for (var j = 0; j < (src.countries || []).length; j++) {
      var c = clone(src.countries[j]);
      var b = c.banks || {};
      var dep = round2((c.gdpPerCapita || 0) * (c.population || 0) * 0.4);
      var loans = round2(dep * 0.65);
      b.deposits = dep;
      b.loans = loans;
      b.capital = round2(loans * (b.car == null ? 0.12 : b.car));
      b.securities = 0;
      b.cash = 0;
      b.rwa = loans;
      b.levRatio = round4(b.capital / Math.max(1, loans));
      b.status = 'ok';
      b.alerted = false;
      b.history = [];
      c.banks = b;
      c.nextMeetingDay = C().MEETING_DAYS;
      c.target = c.target == null ? 2 : c.target;
      S.countries.push(c);
      S.countryHistory.push({ day: 0, countryId: c.id, key: 'policyRate', from: c.policyRate, to: c.policyRate });
    }

    /* 自选：指数 + 前 3 支股票 */
    var stocks = S.instruments.filter(function (x) { return x.kind === 'stock'; }).slice(0, 3);
    var idxs = S.instruments.filter(function (x) { return x.kind === 'index'; }).slice(0, 1);
    S.watch = idxs.concat(stocks).map(function (x) { return x.sym; });

    /* 供应链与情绪初始化 */
    if (MC.supply && MC.supply.build) MC.supply.build(S);
    for (var k = 0; k < S.instruments.length; k++) S.sentiment[S.instruments[k].sym] = { score: 0, magnitude: 0, pending: 0, day: 0 };
    S.sentiment['*'] = { score: 0, magnitude: 0, pending: 0, day: 0 };

    /* 首日：一次评分（不推进） */
    if (MC.score && MC.score.update) MC.score.update(S, { force: true });
    MC.events.log(S, 'system', 'info', '开户成功：现金 ' + S.cash + '，交易日第 0 天', S.cash);
    GAME = S;
    return S;
  };

  NS.get = function () { return GAME; };
  NS.state = function () { return GAME; };
  NS.constants = function () { return CONST; };

  /* ---------- 日循环 ---------- */
  function dayOpen(S) {
    S.clock.day += 1;
    S.clock.tick = (S.clock.day - 1) * 24 * 60;
    S.clock.hour = C().START_HOUR;
    S.clock.minute = 0;
    /* 挂单：隔日失效（下单次日撮合，再隔一日作废） */
    for (var i = 0; i < S.orders.length; i++) {
      var o = S.orders[i];
      if (o.status !== 'open') continue;
      if (o.day < S.clock.day - 1) {
        o.status = 'expired';
        o.expiredDay = S.clock.day;
        if (o.type === 'limit') MC.trade.cancel(S, o.id);
      }
    }
    return { day: S.clock.day };
  }

  NS.step = function (opts) {
    var o = opts || {};
    if (!S_ok()) return { ok: false, code: 'E_NOSTATE' };
    var S = GAME;
    var out = { ok: true, code: 'OK', day: 0 };

    /* P0 开盘 */
    dayOpen(S);
    out.day = S.clock.day;

    /* P1 行情：24 个小时子步（含限价撮合） */
    var mk = MC.market.tick(S);
    out.market = mk;

    /* P2 事件与新闻 */
    var ev = MC.events.tick(S, { force: o.events || null });
    out.events = ev;

    /* P3 结算：利息 / 借券费 / 存款息 / 供应链 / 保险 / 贷款 / 银行 */
    out.accrual = MC.finance.accrue(S);

    /* P4 追保检查 */
    var mc0 = MC.finance.checkMargin(S);
    out.margin = mc0;

    /* P5 强平 */
    if (S.risk && S.risk.call && S.risk.call.status === 'open' && S.risk.call.deadlineTick <= S.clock.tick) {
      out.liquidation = MC.finance.liquidate(S);
    }

    /* P6 分红 */
    out.dividends = MC.finance.dividends(S);

    /* P7 评分与曲线 */
    out.score = MC.score.update(S);
    S.stats.trend.push({ day: S.clock.day, value: out.score.value, equity: round2(S.equity), tier: out.score.tier });
    while (S.stats.trend.length > (C().SCORE_HISTORY_CAP || 240)) S.stats.trend.shift();

    /* P8 存档标记 */
    S.meta.lastStepDay = S.clock.day;
    S.meta.playedDays = (S.meta.playedDays || 0) + 1;
    if (o.autosave && S.meta.autosaveDay !== S.clock.day && (S.clock.day % 5 === 0)) {
      S.meta.autosaveDay = S.clock.day;
      S.meta.autosaveAt = S.clock.day;
    }

    out.equity = round2(S.equity);
    out.cash = round2(S.cash);
    out.positions = S.positions.length;
    out.orders = S.orders.filter(function (x) { return x.status === 'open'; }).length;
    out.news = S.news.length;
    out.bankrupt = !!(S.meta.flags && S.meta.flags.bankruptcy);
    return out;
  };

  function S_ok() { return !!GAME; }

  /* 连续推进 n 天（测试与模拟用） */
  NS.run = function (days, opts) {
    var n = days || 1;
    var last = null;
    for (var i = 0; i < n; i++) last = NS.step(opts);
    return last;
  };

  /* ---------- 存档 / 读档 ---------- */
  NS.serialize = function (S) {
    var st = S || GAME;
    if (!st) return null;
    return { v: VERSION, savedDay: st.clock.day, savedTick: st.clock.tick, state: st };
  };

  /* ---------- 存档分槽（契约 §9：MC.save('slot1') / MC.load('slot1') / MC.slots()） ---------- */
  var SLOTS = {};
  /* 存储键前缀是唯一真源：版本变化自动换命名空间，别处禁止写死 'mc.talos.' */
  var STORAGE_PREFIX = 'mc.talos.' + VERSION + '.';
  function slotKey(name) { return STORAGE_PREFIX + String(name || 'auto'); }
  function storeSlot(name, payload) {
    SLOTS[name] = payload;
    try {
      if (root && root.localStorage) root.localStorage.setItem(slotKey(name), JSON.stringify(payload));
    } catch (e) { /* 无 localStorage（node）时只留内存槽 */ }
    return payload;
  }
  function readSlot(name) {
    if (SLOTS[name]) return SLOTS[name];
    try {
      if (root && root.localStorage) {
        var raw = root.localStorage.getItem(slotKey(name));
        if (raw) { SLOTS[name] = JSON.parse(raw); return SLOTS[name]; }
      }
    } catch (e2) { /* ignore */ }
    return null;
  }

  NS.save = function (S, slotName) {
    var name = (typeof S === 'string') ? S : (slotName || null);
    var st = (typeof S === 'string') ? GAME : (S || GAME);
    if (!st) return { ok: false, code: 'E_NOSTATE' };
    st.meta.lastSaveDay = st.clock.day;
    var body = stable(st);
    var payload = {
      v: VERSION, savedDay: st.clock.day, savedTick: st.clock.tick,
      seed: st.seed, equity: round2(st.equity),
      sha256: MC.hash.sha256Hex(body), bytes: body.length,
      state: JSON.parse(body)
    };
    payload.ok = true;
    if (name) { storeSlot(name, payload); payload.slot = name; }
    return payload;
  };

  NS.load = function (json) {
    var data = json;
    if (typeof json === 'string') {
      var t = json.trim();
      if (t.charAt(0) !== '{' && t.charAt(0) !== '[') {
        var slot = readSlot(t);
        if (!slot) return { ok: false, code: 'E_NOSLOT', slot: t };
        data = slot;
      } else {
        try { data = JSON.parse(t); } catch (e) { return { ok: false, code: 'E_SAVE' }; }
      }
    }
    if (!data || typeof data !== 'object') return { ok: false, code: 'E_SAVE' };
    var st = data.state || data;
    if (!st || typeof st !== 'object' || !st.instruments || !st.clock) return { ok: false, code: 'E_SAVE' };
    var ver = data.v || st.version || '';
    if (ver && ver !== VERSION) {
      var applied = 0;
      for (var i = 0; i < MIGRATIONS.length; i++) {
        if (MIGRATIONS[i].from === ver) { st = MIGRATIONS[i].up(st); applied++; }
      }
      if (applied === 0) return { ok: false, code: 'E_VERSION', version: ver };
    }
    if (data.sha256) {
      var expect = MC.hash.sha256Hex(stable(st));
      if (expect !== data.sha256) {
        st.meta = st.meta || { flags: {} };
        st.meta.flags = st.meta.flags || { bankruptcy: false, saveFailed: true };
        st.meta.flags.saveFailed = true;
        MC.events.log(st, 'system', 'error', '存档校验失败（sha256 不匹配），已按上次状态继续', 0);
        return { ok: false, code: 'E_HASH', state: st, expected: expect, actual: data.sha256 };
      }
    }
    /* 缺字段兜底（向后兼容） */
    st.version = VERSION;
    if (!st.risk) st.risk = { call: null, calls: [], lastCheckTick: 0, breaches: 0, liquidations: 0 };
    if (!st.loans) st.loans = [];
    if (!st.insurances) st.insurances = [];
    if (!st.watch) st.watch = [];
    if (!st.countryHistory) st.countryHistory = [];
    if (!st.stats) st.stats = { trades: 0, wins: 0, losses: 0, grossProfit: 0, grossLoss: 0, fills: 0, slipBpsSum: 0, maxDrawdown: 0, drawdown: 0, realized: 0, dividends: 0, claims: 0, health: 100, lossCarry: { st: [], lt: [] }, kinds: {}, trend: [] };
    if (!st.stats.lossCarry) st.stats.lossCarry = { st: [], lt: [] };
    if (!st.ledger) st.ledger = { feesPaid: 0, taxPaid: 0, turnover: 0, tradeCount: 0, interest: 0, borrowFee: 0, interestIncome: 0, dividendNet: 0, supplyCost: 0, insurance: 0, penalty: 0 };
    if (!st.seq) st.seq = { news: 0, order: 0, trade: 0, journal: 0, claim: 0, loan: 0, call: 0 };
    if (!st.settings) st.settings = { defaultLeverage: 1, maxLeverage: CONST.MAX_LEVERAGE, autosave: true };
    if (!st.sentiment) st.sentiment = {};
    if (!st.supply && MC.supply) MC.supply.build(st);
    GAME = st;
    if (MC.finance && MC.finance.marginSnapshot) MC.finance.marginSnapshot(st);
    return { ok: true, code: 'OK', day: st.clock.day, equity: round2(st.equity), seed: st.seed };
  };

  function summarizeSlot(name, p) {
    return {
      exists: true, slot: name, day: p.savedDay, tick: p.savedTick, seed: p.seed,
      equity: p.equity, bytes: p.bytes, sha256: p.sha256, version: p.v
    };
  }

  NS.slots = function () {
    var out = {}, i, k, nm, payload;
    /* 先扫 localStorage（刷新后内存 SLOTS 为空也必须能看见槽位） */
    try {
      var ls = root && root.localStorage;
      if (ls && typeof ls.length === 'number') {
        for (i = 0; i < ls.length; i++) {
          k = ls.key(i);
          if (!k || k.indexOf(STORAGE_PREFIX) !== 0) continue; /* 只认本版本前缀，mc.other.key 之类不计入 */
          nm = k.slice(STORAGE_PREFIX.length);
          if (!nm) continue;
          payload = readSlot(nm); /* 懒读 + JSON 解析（坏数据返回 null，不抛） */
          if (payload && typeof payload === 'object') out[nm] = summarizeSlot(nm, payload);
        }
      }
    } catch (e) { /* 隐私模式 / 无 storage：退化为内存槽 */ }
    /* 内存槽优先合并（同名的内存态覆盖 localStorage 摘要） */
    for (var name in SLOTS) if (Object.prototype.hasOwnProperty.call(SLOTS, name)) {
      out[name] = summarizeSlot(name, SLOTS[name]);
    }
    return out;
  };

  /* 调试/测试钩子：清空内存槽缓存，模拟页面刷新（localStorage 不受影响） */
  NS.__clearSlotCache = function () { SLOTS = {}; return true; };

  NS.deleteSlot = function (name) {
    delete SLOTS[name];
    try { if (root && root.localStorage) root.localStorage.removeItem(slotKey(name)); } catch (e3) { /* ignore */ }
    return { ok: true, code: 'OK' };
  };

  NS.reset = function (seed) {
    GAME = null;
    return NS.newGame(seed);
  };

  NS.bootstrap = function () {
    if (GAME) return GAME;
    return NS.newGame();
  };

  /* ---------- 便捷门面（UI 调用，内部全部委托给模块） ---------- */
  function need() { return GAME; }

  NS.price = function (sym) {
    if (!GAME) return null;
    return MC.market.quote(GAME, sym);
  };

  NS.watch = function () {
    if (!GAME) return [];
    return GAME.watch.map(function (s) { return MC.market.quote(GAME, s); }).filter(Boolean);
  };

  NS.watchlist = function () { return GAME ? GAME.watch.slice() : []; };

  NS.addWatch = function (sym) {
    if (!GAME) return { ok: false, code: 'E_NOSTATE' };
    if (GAME.watch.indexOf(sym) >= 0) return { ok: true, code: 'OK' };
    if (!MC.market.find(GAME, sym)) return { ok: false, code: 'E_SYM' };
    GAME.watch.push(sym);
    return { ok: true, code: 'OK', watch: GAME.watch.slice() };
  };

  NS.removeWatch = function (sym) {
    if (!GAME) return { ok: false, code: 'E_NOSTATE' };
    var i = GAME.watch.indexOf(sym);
    if (i >= 0) GAME.watch.splice(i, 1);
    return { ok: true, code: 'OK', watch: GAME.watch.slice() };
  };

  NS.order = function (req) {
    if (!GAME) return { ok: false, code: 'E_NOSTATE' };
    return MC.trade.place(GAME, req);
  };

  NS.cancel = function (id) {
    if (!GAME) return { ok: false, code: 'E_NOSTATE' };
    return MC.trade.cancel(GAME, id);
  };

  NS.close = function (sym, qty, opts) {
    if (!GAME) return { ok: false, code: 'E_NOSTATE' };
    return MC.trade.closePosition(GAME, sym, qty, opts);
  };

  NS.news = function (limit, kind) {
    if (!GAME) return [];
    return MC.events.feed(GAME, { limit: limit, kind: kind });
  };

  NS.journal = function (limit) {
    if (!GAME) return [];
    return MC.events.recent(GAME, limit || 30);
  };

  NS.log = function (kind, level, text, amount, opts) {
    if (!GAME) return null;
    return MC.events.log(GAME, kind, level, text, amount, opts);
  };

  NS.margin = function () {
    if (!GAME) return null;
    return MC.finance.marginSnapshot(GAME);
  };

  NS.score = function () {
    if (!GAME) return null;
    return MC.score.score(GAME);
  };

  NS.depth = function (sym, levels) {
    if (!GAME) return null;
    return MC.market.depth(GAME, sym, levels);
  };

  root.MC.engine = NS;
  /* 错误码目录（契约 §5.10 / §9 A-8） */
  root.MC.errors = {
    E_NOSTATE: '尚未建局：先调用 MC.newGame(seed)',
    E_SAVE: '存档格式不可解析',
    E_NOSLOT: '存档槽不存在',
    E_HASH: '存档校验失败（sha256 不匹配）',
    E_VERSION: '存档版本不兼容且无迁移路径',
    E_SYM: '未知标的代码',
    E_NOTRADE: '该标的不可交易（指数/波动率指数）',
    E_SIDE: '买卖方向必须为 buy/sell',
    E_TYPE: '委托类型必须为 market/limit',
    E_QTY: '数量非法（须为正且满足最小单位）',
    E_PRICE: '价格缺失或非法',
    E_LIMIT_RANGE: '限价超出允许区间（现价 ±50%）',
    E_LEV: '杠杆倍数越界',
    E_CASH: '现金不足',
    E_MARGIN: '可用保证金不足',
    E_NOSHORT: '不可做空：该标的未开放借券',
    E_NOPOS: '没有该标的持仓',
    E_OVERSELL: '卖出数量超过持仓',
    E_ORDER: '委托不存在或已终结',
    E_NOTFILLED: '委托未能成交',
    E_GAP: '追保冷却期内，暂不重复开通知',
    E_NOCALL: '没有待处理的追保通知',
    E_LOAN: '贷款操作失败',
    E_INSURANCE: '投保操作失败',
    E_BANKRUPT: '账户已破产，无法继续',
    E_READONLY: '该字段只读',
    E_INTERNAL: '引擎内部错误'
  };
  root.MC.slots = NS.slots;
  root.MC.__clearSlotCache = NS.__clearSlotCache;
  root.MC.deleteSlot = NS.deleteSlot;
  /* 顶层门面（契约 §5.1） */
  root.MC.newGame = NS.newGame;
  root.MC.step = NS.step;
  root.MC.state = NS.state;
  root.MC.save = NS.save;
  root.MC.load = NS.load;
  root.MC.reset = NS.reset;
  root.MC.boot = NS.bootstrap;
  root.MC.order = NS.order;
  root.MC.cancel = NS.cancel;
  root.MC.close = NS.close;
  root.MC.price = NS.price;
  root.MC.quote = function (sym) { return GAME ? MC.market.quote(GAME, sym) : null; };
  root.MC.depth = NS.depth;
  root.MC.news = NS.news;
  root.MC.journal = NS.journal;
  root.MC.watch = NS.watch;
  root.MC.watchlist = NS.watchlist;
  root.MC.watchAdd = NS.addWatch;
  root.MC.watchRemove = NS.removeWatch;
  root.MC.margin = NS.margin;
  root.MC.scoreNow = NS.score;
  root.MC.resolveCall = function (op) { return GAME ? MC.finance.resolveCall(GAME, op) : { ok: false, code: 'E_NOSTATE' }; };
  root.MC.deposit = function (op) { return GAME ? MC.finance.deposit(GAME, op) : { ok: false, code: 'E_NOSTATE' }; };
  root.MC.withdraw = function (op) { return GAME ? MC.finance.withdraw(GAME, op) : { ok: false, code: 'E_NOSTATE' }; };
  root.MC.trade = MC.trade;
  root.MC.events = MC.events;
  root.MC.insurance = MC.insurance;
  root.MC.supply = MC.supply;
  root.MC.finance = MC.finance;
  root.MC.market = MC.market;
  root.MC.rng = MC.rng;
  root.MC.hash = MC.hash;

  /* 可调用模块：MC.score() 取评分对象，同时保留 MC.score.update / .title 等；MC.trade(req) 等价 place */
  function callable(mod, callFn) {
    var fn = function () { return callFn.apply(null, arguments); };
    for (var k in mod) if (Object.prototype.hasOwnProperty.call(mod, k)) fn[k] = mod[k];
    return fn;
  }
  root.MC.score = callable(MC.score, function (S) { return MC.score.score(S || GAME); });
  root.MC.tradeFn = MC.trade.place;

  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
