/* MARGIN CALL · TALOS — 评分与称号（净值/收益率/回撤/胜率/执行）
 * 权重：净值 0.35 · 收益率 0.25 · 回撤 0.25 · 胜率 0.15 · 执行 0.06
 * 七档：0 / 12 / 26 / 40 / 56 / 70 / 86
 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function C() { return MC.CONST || {}; }

  var WEIGHTS = { netWorth: 0.35, ret: 0.25, drawdown: 0.25, winRate: 0.15, execution: 0.06 };

  var TIERS = [
    { min: 0, tier: 0, rating: 'D', name: 'Pariah', title: '见习挂单员' },
    { min: 12, tier: 1, rating: 'C-', name: 'Discredited', title: '街边报价员' },
    { min: 26, tier: 2, rating: 'C', name: 'Aspirant', title: '自营交易员' },
    { min: 40, tier: 3, rating: 'B', name: 'Operator', title: '高级头寸经理' },
    { min: 56, tier: 4, rating: 'A', name: 'Professional', title: '合伙人' },
    { min: 70, tier: 5, rating: 'AA', name: 'Kingpin', title: '交易所理事' },
    { min: 86, tier: 6, rating: 'AAA', name: 'Renowned', title: '塔卫二传奇' }
  ];

  NS.TIERS = TIERS;
  NS.WEIGHTS = WEIGHTS;

  function startCash(S) {
    var m = (root.MCData && root.MCData.meta) || {};
    return (S && S.meta && S.meta.startCash) || m.startCash || 100000;
  }

  function equityOf(S) {
    if (MC.finance && MC.finance.equity) return MC.finance.equity(S);
    var net = 0;
    for (var i = 0; i < (S.positions || []).length; i++) net += (S.positions[i].qty || 0) * (S.positions[i].mark || 0);
    return round2((S.cash || 0) + net);
  }

  /* 净值维度：以起始资金为 1 的 log2 进步分（2 倍 = 50 分，4 倍 = 100 分） */
  function netWorthDim(S) {
    var base = startCash(S);
    var eq = equityOf(S);
    if (eq <= 0) return 0;
    var ratio = Math.max(0.01, eq / base);
    return round2(clamp(50 * Math.log(ratio) / Math.LN2, 0, 100));
  }

  function retDim(S) {
    var base = startCash(S);
    var eq = equityOf(S);
    var ret = base > 0 ? (eq / base - 1) * 100 : 0;
    return { score: round2(clamp(ret * 1.5, 0, 100)), pct: round2(ret) };
  }

  function drawdownDim(S) {
    var dd = (S.stats && S.stats.maxDrawdown) || 0;
    return { score: round2(clamp(100 - dd * 400, 0, 100)), pct: round4(dd * 100) };
  }

  function winRateDim(S) {
    var st = S.stats || {};
    var w = st.wins || 0, l = st.losses || 0;
    var n = w + l;
    var wr = n ? w / n : 0;
    /* 样本不足向 0 收缩，避免 1 笔交易就满分 */
    var shrink = Math.min(1, n / 20);
    var score = (wr - 0.4) * 160 * shrink;
    return { score: round2(clamp(score, 0, 100)), winRate: round4(wr), trades: n };
  }

  function execDim(S) {
    var st = S.stats || {};
    var led = S.ledger || {};
    var eq = Math.max(1, equityOf(S));
    var fees = (led.feesPaid || 0) + (led.taxPaid || 0);
    var drag = fees / eq;
    var slip = st.fills ? (st.slipBpsSum || 0) / st.fills : 0;
    var score = 100 - drag * 300 - Math.abs(slip) * 1.5;
    return { score: round2(clamp(score, 0, 100)), feeDragPct: round4(drag * 100), slipBps: round2(slip) };
  }

  /* 契约 §9：tierOf 接受 0–100 或 0–1 两种口径（≤1 视为比例） */
  NS.tierOf = function (value) {
    var x = (value == null ? 0 : value);
    if (x > 0 && x <= 1) x = x * 100;
    var t = TIERS[0];
    for (var i = 0; i < TIERS.length; i++) if (x >= TIERS[i].min) t = TIERS[i];
    return t;
  };

  NS.history = function (S) {
    return (S.score && S.score.history) ? S.score.history.slice() : [];
  };

  /* 评分（纯函数，可重复调用） */
  NS.compute = function (S) {
    if (!S) return null;
    var nw = netWorthDim(S);
    var rt = retDim(S);
    var dd = drawdownDim(S);
    var wr = winRateDim(S);
    var ex = execDim(S);
    var raw = nw * WEIGHTS.netWorth + rt.score * WEIGHTS.ret + dd.score * WEIGHTS.drawdown
      + wr.score * WEIGHTS.winRate + ex.score * WEIGHTS.execution;
    raw = round2(clamp(raw, 0, 100));
    /* 契约 §9：对外 value ∈ [0,1]；score100 供 UI 显示；tier 按 0–100 分档 */
    var value = round4(raw / 100);
    var tier = NS.tierOf(raw);
    var st = S.stats || {};
    var equity = equityOf(S);
    return {
      value: value,
      score100: raw,
      components: {
        netWorth: round4(nw / 100),
        ret: round4(rt.score / 100),
        drawdown: round4(dd.score / 100),
        winRate: round4(wr.score / 100),
        execution: round4(ex.score / 100)
      },
      rating: tier.rating,
      name: tier.name,
      title: tier.title,
      tier: tier.tier,
      grade: tier.rating,
      netWorth: equity,
      startCash: startCash(S),
      totalReturnPct: rt.pct,
      peakEquity: round2(S.peakEquity || equity),
      maxDrawdownPct: dd.pct,
      winRate: wr.winRate,
      trades: wr.trades,
      feesPaid: round2((S.ledger && S.ledger.feesPaid) || 0),
      days: (S.clock && S.clock.day) || 0,
      bankrupt: !!(S.meta && S.meta.flags && S.meta.flags.bankruptcy),
      dimensions: {
        netWorth: { score: nw, weight: WEIGHTS.netWorth },
        ret: { score: rt.score, weight: WEIGHTS.ret, value: rt.pct },
        drawdown: { score: dd.score, weight: WEIGHTS.drawdown, value: dd.pct },
        winRate: { score: wr.score, weight: WEIGHTS.winRate, value: wr.winRate },
        execution: { score: ex.score, weight: WEIGHTS.execution, slipBps: ex.slipBps }
      },
      tierList: TIERS.map(function (t) { return { min: t.min, tier: t.tier, rating: t.rating, name: t.name, title: t.title }; })
    };
  };

  /* 写回 S.score（日循环 P7 调用） */
  NS.update = function (S, opts) {
    var o = opts || {};
    if (!S) return null;
    var prev = S.score || {};
    var c = NS.compute(S);
    if (!c) return null;
    c.prev = prev.value == null ? c.value : prev.value;
    c.delta = round2(c.value - c.prev);
    c.history = (prev.history || []).slice();
    c.day = (S.clock && S.clock.day) || 0;
    if (!c.history.length || c.history[c.history.length - 1].day !== c.day || o.force) {
      c.history.push({ day: c.day, value: c.value, tier: c.tier });
      while (c.history.length > (C().SCORE_HISTORY_CAP || 240)) c.history.shift();
    }
    S.score = c;
    /* 声誉档位升/降通知 */
    var oldTier = prev.tier;
    if (oldTier != null && oldTier !== c.tier) {
      if (c.tier > oldTier) MC.events.log(S, 'score', 'info', '声誉提升：' + c.title + '（' + c.rating + '）', 0);
      else MC.events.log(S, 'score', 'warn', '声誉下滑：' + c.title + '（' + c.rating + '）', 0);
    }
    return c;
  };

  /* 主动刷新（页面/门面调用；不写历史） */
  NS.score = function (S) {
    var c = NS.compute(S);
    if (!c) return null;
    c.prev = (S.score && S.score.value != null) ? S.score.value : c.value;
    c.delta = round2(c.value - c.prev);
    return c;
  };

  NS.title = function (S) {
    var c = NS.compute(S);
    return c ? c.title : '';
  };

  NS.rating = function (S) {
    var c = NS.compute(S);
    return c ? c.rating : '';
  };

  NS.broken = function (S) {
    var st = S.stats || {};
    var broke = !!(S.meta && S.meta.flags && S.meta.flags.bankruptcy);
    return {
      bankrupt: broke,
      bankruptInfo: (S.meta && S.meta.bankrupt) || null,
      marginCalls: (S.risk && S.risk.breaches) || 0,
      liquidations: (S.risk && S.risk.liquidations) || 0,
      defaults: (S.loans || []).filter(function (l) { return l.status === 'default'; }).length,
      uninsuredShocks: round2(st.uninsuredShocks || 0)
    };
  };

  NS.grade = function (value) { return NS.tierOf(value).rating; };

  root.MC.score = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
