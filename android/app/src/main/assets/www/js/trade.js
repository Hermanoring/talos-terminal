/* MARGIN CALL · TALOS — 下单、撮合与保证金口径（无 DOM 依赖，可被 node 直接 require 测试） */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function EPS() { return C().EPS || 1e-9; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function M() { return MC.market; }

  var COMM_BY_KIND = { stock: 'COMM_STOCK', index: 'COMM_STOCK', future: 'COMM_FUTURE', commodity: 'COMM_COMMODITY', crypto: 'COMM_CRYPTO', bond: 'COMM_BOND', fx: 'COMM_FX' };
  var CLOSED_CAP = 200;

  function commRate(kind) {
    var key = COMM_BY_KIND[kind] || 'COMM_STOCK';
    return C()[key] || 0;
  }

  /* 优先用标的自带费率（MCData.instruments[].commissionPct），否则回落到种类表 */
  function commOf(inst) {
    if (inst && inst.commissionPct != null && inst.commissionPct >= 0) return inst.commissionPct;
    return commRate(inst ? inst.kind : 'stock');
  }

  /* 数量规整：股票取整且必须是手数整数倍，其余保留 2 位 */
  function normQty(inst, qty) {
    var q = Number(qty);
    if (!isFinite(q) || q <= 0) return 0;
    if (inst.kind === 'stock' || inst.kind === 'index') {
      var lot = inst.lot || 1;
      q = Math.floor(q / lot) * lot;
      return q < 0 ? 0 : q;
    }
    return round4(q);
  }

  function getPos(S, sym) {
    for (var i = 0; i < (S.positions || []).length; i++) if (S.positions[i].sym === sym) return S.positions[i];
    return null;
  }

  /* ---------- 账户口径（与 finance 的同名口径保持一致，先算在这里避免循环依赖） ---------- */
  function netValue(S) {
    var n = 0;
    for (var i = 0; i < (S.positions || []).length; i++) n += (S.positions[i].qty || 0) * (S.positions[i].mark || 0);
    return round2(n);
  }

  NS.equity = function (S) { return round2((S.cash || 0) + netValue(S)); };

  function frozenCash(S) {
    var n = 0;
    for (var i = 0; i < (S.orders || []).length; i++) {
      var o = S.orders[i];
      if (o.status === 'new' || o.status === 'partial') n += (o.frozenCash || 0);
    }
    return round2(n);
  }

  function marginUsed(S) {
    var n = 0;
    for (var i = 0; i < (S.positions || []).length; i++) {
      var p = S.positions[i];
      var lev = p.lev || 1;
      n += Math.abs((p.qty || 0) * (p.mark || 0)) / lev;
    }
    return round2(n);
  }

  NS.buyingPower = function (S) {
    var eq = NS.equity(S);
    var target = C().MARGIN_TARGET || 1.25;
    var used = marginUsed(S);
    var fz = frozenCash(S);
    var avail = round2(Math.max(0, eq * target - used));
    var free = round2((S.cash || 0) - fz);
    var bp = round2(Math.max(0, free) + avail);
    return {
      cash: round2(S.cash || 0), freeCash: free, equity: eq,
      marginUsed: used, marginAvail: avail, buyingPower: bp
    };
  };

  NS.position = function (S, sym) {
    var p = getPos(S, sym);
    return p ? p : null;
  };

  NS.positions = function (S) { return (S.positions || []).slice(); };

  /* ---------- 盘口吃单 ---------- */
  NS.depthWalk = function (S, sym, side, qty) {
    var inst = M().find(S, sym);
    if (!inst) return { avgPx: 0, filled: 0, worstPx: 0, levels: 0, code: 'E_SYM' };
    var book = M().depth(S, sym, C().DEPTH_LEVELS || 60);
    if (!book) return { avgPx: 0, filled: 0, worstPx: 0, levels: 0, code: 'E_SYM' };
    var sideBook = side === 'buy' ? book.asks : book.bids;
    var remaining = qty, cost = 0, filled = 0, levels = 0, worst = 0;
    for (var i = 0; i < sideBook.length && remaining > EPS(); i++) {
      var lvl = sideBook[i];
      var take = Math.min(remaining, lvl.qty);
      cost += take * lvl.px;
      filled += take;
      remaining -= take;
      worst = lvl.px;
      levels++;
    }
    return {
      avgPx: filled > EPS() ? round2(cost / filled) : 0,
      filled: filled, worstPx: worst, levels: levels,
      code: filled > EPS() ? 'OK' : 'E_PRICE',
      mid: inst.last
    };
  };

  /* 预览（UI 一键下单前的确认条） */
  NS.preview = function (S, req) {
    var r = req || {};
    var inst = M().find(S, r.sym);
    if (!inst) return { ok: false, code: 'E_SYM' };
    var side = r.side === 'sell' ? 'sell' : 'buy';
    var qty = normQty(inst, r.qty);
    if (qty <= 0) return { ok: false, code: 'E_QTY' };
    var type = r.type === 'limit' ? 'limit' : 'market';
    var lev = (r.lev == null) ? (inst.leverage || 1) : Number(r.lev);
    var estPx, warn = [];
    if (type === 'limit') {
      if (!(Number(r.limit) > 0)) return { ok: false, code: 'E_LIMIT' };
      estPx = round2(Number(r.limit));
    } else {
      var w = NS.depthWalk(S, inst.sym, side, qty);
      estPx = w.avgPx || inst.last;
      if (w.filled < qty - EPS()) warn.push('盘口深度不足，可能只成交 ' + w.filled + '/' + qty);
    }
    var notional = round2(qty * estPx * (inst.multiplier || 1));
    var commission = round2(notional * commOf(inst));
    var tax = 0;
    var pos = getPos(S, inst.sym);
    if (side === 'sell' && pos && pos.qty > 0) {
      var t = NS.taxOnClose(S, pos, Math.min(qty, pos.qty), estPx);
      tax = t.tax;
    }
    var marginRequired = round2(notional / (lev || 1));
    var maxLev = NS.maxLevOf(S, inst.sym);
    var execPx = type === 'limit' ? estPx : round2(side === 'buy' ? (inst.ask || inst.last) : (inst.bid || inst.last));
    if (lev > maxLev + EPS()) warn.push('杠杆 ' + lev + '× 超过该标的上限 ' + maxLev + '×');
    var bp = NS.buyingPower(S);
    var ok = true, code = 'OK';
    if (side === 'buy' && marginRequired > bp.buyingPower + EPS()) { ok = false; code = 'E_MARGIN'; }
    if (side === 'sell' && (!pos || pos.qty <= 0)) {
      var cs = NS.canShort(S, inst.sym);
      if (!cs.ok) { ok = false; code = cs.code; }
    }
    return {
      ok: ok, code: code, sym: inst.sym, side: side, type: type, qty: qty,
      estPx: estPx, execPx: execPx, maxLev: maxLev, estNotional: notional, commission: commission, tax: tax,
      fee: round2(commission + tax), total: side === 'buy' ? round2(notional + commission + tax) : round2(notional - commission - tax),
      marginRequired: marginRequired, buyingPower: bp.buyingPower, lev: lev, warn: warn
    };
  };

  /* ---------- 卖空可用量 ---------- */
  NS.canShort = function (S, sym) {
    var inst = M().find(S, sym);
    if (!inst) return { ok: false, code: 'E_SYM', available: 0 };
    if (!inst.canShort) return { ok: false, code: 'E_NOSHORT', available: 0 };
    var pool = inst.borrowPool != null ? inst.borrowPool : inst.depth * 0.5;
    var borrowed = 0;
    for (var i = 0; i < (S.positions || []).length; i++) {
      if (S.positions[i].sym === sym && S.positions[i].qty < 0) borrowed += -S.positions[i].qty;
    }
    var avail = round2(Math.max(0, pool - borrowed));
    if (avail <= EPS()) return { ok: false, code: 'E_NOBORROW', available: 0, rate: inst.borrowFee };
    return { ok: true, code: 'OK', available: avail, rate: inst.borrowFee };
  };

  /* ---------- 费用与税 ---------- */
  NS.feesFor = function (S, req) {
    var r = req || {};
    var inst = M().find(S, r.sym);
    if (!inst) return { commission: 0, tax: 0, total: 0 };
    var qty = normQty(inst, r.qty);
    var px = Number(r.px) > 0 ? Number(r.px) : inst.last;
    var notional = round2(qty * px * (inst.multiplier || 1));
    var commission = round2(notional * commOf(inst));
    var tax = 0;
    var pos = getPos(S, inst.sym);
    if (r.side === 'sell' && pos && pos.qty > 0) tax = NS.taxOnClose(S, pos, Math.min(qty, pos.qty), px).tax;
    return { commission: commission, tax: tax, total: round2(commission + tax), notional: notional };
  };

  /* 平仓税费：只对 stock 的盈利部分预扣（短 45% / 长 25%），亏损登记结转 */
  NS.taxOnClose = function (S, position, qty, px) {
    if (!position || !(qty > 0)) return { tax: 0, gross: 0, term: 'st', holdDays: 0, basis: 0 };
    var C0 = C();
    var sign = position.qty > 0 ? 1 : -1;
    var basis = position.avgCost || 0;
    var holdDays = Math.max(0, (S.clock ? S.clock.day : 0) - (position.openDay || 0));
    var term = holdDays >= (C0.LT_HOLD_DAYS || 365) ? 'lt' : 'st';
    var gross = round2((px - basis) * Math.min(qty, Math.abs(position.qty)) * sign);
    var inst = M().find(S, position.sym);
    var taxable = NS.taxableGain(S, term, gross);
    var tax = 0;
    if (inst && inst.kind === 'stock' && taxable > 0) {
      tax = round2(taxable * (term === 'lt' ? (C0.TAX_LT || 0.25) : (C0.TAX_ST || 0.45)));
    }
    return { tax: tax, gross: gross, term: term, holdDays: holdDays, basis: basis, taxable: taxable };
  };

  /* 资本亏损结转（同 term 内抵扣当年及前 5 年） */
  function carryStore(S) {
    if (!S.stats) S.stats = {};
    if (!S.stats.lossCarry) S.stats.lossCarry = { st: [], lt: [] };
    if (!S.stats.lossCarry.st) S.stats.lossCarry.st = [];
    if (!S.stats.lossCarry.lt) S.stats.lossCarry.lt = [];
    return S.stats.lossCarry;
  }

  NS.lossCarry = function (S) {
    var st = carryStore(S);
    var year = (S.clock && S.clock.year) || 0;
    var maxAge = C().LOSS_CARRY_YEARS || 5;
    function clean(list) {
      return list.filter(function (e) { return year - e.year <= maxAge; });
    }
    st.st = clean(st.st);
    st.lt = clean(st.lt);
    return { st: st.st.slice(), lt: st.lt.slice() };
  };

  NS.taxableGain = function (S, term, gross) {
    if (!(gross > 0)) {
      if (gross < 0) {
        var s = carryStore(S);
        var year = (S.clock && S.clock.year) || 0;
        (term === 'lt' ? s.lt : s.st).push({ year: year, amount: round2(-gross) });
      }
      return 0;
    }
    var store = carryStore(S);
    var list = term === 'lt' ? store.lt : store.st;
    var remaining = gross;
    var used = 0;
    for (var i = 0; i < list.length && remaining > EPS(); i++) {
      var take = Math.min(list[i].amount, remaining);
      list[i].amount = round2(list[i].amount - take);
      remaining = round2(remaining - take);
      used += take;
    }
    store[term === 'lt' ? 'lt' : 'st'] = list.filter(function (e) { return e.amount > EPS(); });
    S.stats && (S.stats.carryUsed = round2((S.stats.carryUsed || 0) + used));
    return Math.max(0, remaining);
  };

  /* 合约乘数：bond 100 / fx 1000 / commodity 10，其余 1（名义金额 = 数量 × 价格 × 乘数） */
  function multOf(inst) { return (inst && inst.multiplier) || 1; }
  NS.multiplierOf = function (S, sym) { return multOf(M().find(S, sym)); };
  NS.contractValue = function (S, sym, qty, px) {
    return round2(Math.abs(Number(qty) || 0) * (Number(px) || 0) * (NS.multiplierOf(S, sym) || 1));
  };
  /* 标的允许的最大杠杆：与 place() 校验同源（inst.leverage，夹在 LEV_MIN..LEV_MAX），不新造一套 */
  NS.maxLevOf = function (S, sym) {
    var C0 = C();
    var i = M().find(S, sym);
    var lv = (i && i.leverage) || 1;
    return Math.max(C0.LEV_MIN || 1, Math.min(lv, C0.LEV_MAX || 20));
  };

  /* ---------- 成交落地（唯一改仓位的入口） ---------- */
  NS.applyFill = function (S, inst, side, qty, px, hour, order) {
    if (!S) return { ok: false, code: 'E_NOSTATE' };
    if (!inst) return { ok: false, code: 'E_SYM' };
    var C0 = C();
    var dir = side === 'buy' ? 1 : -1;
    var q = normQty(inst, qty);
    if (q <= 0) return { ok: false, code: 'E_QTY' };
    px = round2(px);
    var mult = inst.multiplier || 1;
    var notional = round2(q * px * mult);
    var commission = round2(notional * commOf(inst));
    if (!S.stats) S.stats = {};
    if (!S.ledger) S.ledger = {};
    if (!S.closed) S.closed = [];
    if (!S.positions) S.positions = [];

    var pos = getPos(S, inst.sym);
    var reduce = 0, openQ = q;
    if (pos && pos.qty !== 0 && (pos.qty > 0 ? 1 : -1) !== dir) {
      reduce = Math.min(Math.abs(pos.qty), q);
      openQ = q - reduce;
    }
    var tax = 0, gross = 0, term = 'st', holdDays = 0, basis = 0;
    if (reduce > 0) {
      var tx = NS.taxOnClose(S, pos, reduce, px);
      tax = tx.tax; gross = tx.gross; term = tx.term; holdDays = tx.holdDays; basis = tx.basis;
      /* 记录一笔已平仓交易 */
      var rec = {
        id: 't' + (++S.seq.trade),
        sym: inst.sym, kind: inst.kind, qty: reduce, side: (pos.qty > 0 ? 'long' : 'short'),
        openDay: pos.openDay || 0, closeDay: S.clock.day, holdDays: holdDays,
        basis: round2(basis), px: px, gross: gross, fee: round2(commission * reduce / q),
        tax: tax, net: round2(gross - tax - commission * reduce / q), term: term
      };
      S.closed.push(rec);
      while (S.closed.length > CLOSED_CAP) S.closed.shift();
      S.stats.trades = (S.stats.trades || 0) + 1;
      if (gross > 0) {
        S.stats.wins = (S.stats.wins || 0) + 1;
        S.stats.grossProfit = round2((S.stats.grossProfit || 0) + gross);
      } else if (gross < 0) {
        S.stats.losses = (S.stats.losses || 0) + 1;
        S.stats.grossLoss = round2((S.stats.grossLoss || 0) + (-gross));
      }
      S.stats.realized = round2((S.stats.realized || 0) + rec.net);
      if (!S.stats.kinds) S.stats.kinds = {};
      S.stats.kinds[inst.kind] = true;
    }

    /* 现金：买入付钱（dir=+1 减少现金），卖出收钱 */
    S.cash = round2((S.cash || 0) - dir * notional - commission - tax);

    /* 仓位 */
    if (reduce > 0) {
      pos.qty = pos.qty + dir * reduce; /* 减仓：多头卖出(-1)减、空头买入(+1)补 */
      pos.realized = round2((pos.realized || 0) + gross);
      if (Math.abs(pos.qty) <= EPS()) {
        var idx = S.positions.indexOf(pos);
        if (idx >= 0) S.positions.splice(idx, 1);
        pos = null;
      }
    }
    if (openQ > 0) {
      if (!pos) {
        pos = {
          sym: inst.sym, kind: inst.kind, qty: dir * openQ, avgCost: px, mark: px, mult: mult,
          openDay: S.clock.day, lev: (order && order.lev) || inst.leverage || 1,
          realized: 0, unrealized: 0, unrealizedPct: 0, mktValue: round2(px * dir * openQ * mult),
          borrow: dir < 0 ? { sinceDay: S.clock.day, feePaid: 0 } : null
        };
        S.positions.push(pos);
      } else {
        var oldAbs = Math.abs(pos.qty);
        pos.avgCost = round2((pos.avgCost * oldAbs + px * openQ) / (oldAbs + openQ));
        pos.qty = pos.qty + dir * openQ;
      }
    }
    if (pos) {
      pos.mark = px;
      pos.mktValue = round2(pos.qty * px);
      pos.unrealized = round2((px - pos.avgCost) * pos.qty);
      pos.unrealizedPct = pos.avgCost ? round2((px / pos.avgCost - 1) * 100) : 0;
      if (!pos.borrow && pos.qty < 0) pos.borrow = { sinceDay: S.clock.day, feePaid: 0 };
    }

    /* 统计与账本 */
    inst.volume = (inst.volume || 0) + q;
    var mid = inst.last || px;
    var slip = mid ? Math.abs(px - mid) / mid * 10000 : 0;
    S.stats.fills = (S.stats.fills || 0) + 1;
    S.stats.slipBpsSum = round2((S.stats.slipBpsSum || 0) + slip);
    S.ledger.feesPaid = round2((S.ledger.feesPaid || 0) + commission);
    S.ledger.taxPaid = round2((S.ledger.taxPaid || 0) + tax);
    S.ledger.turnover = round2((S.ledger.turnover || 0) + notional);
    S.ledger.tradeCount = (S.ledger.tradeCount || 0) + 1;

    var fill = {
      id: 'f' + S.ledger.tradeCount,
      orderId: order ? order.id : null,
      sym: inst.sym, side: side, qty: q, px: px, notional: notional,
      commission: commission, tax: tax, fee: round2(commission + tax),
      slipBps: round2(slip), day: S.clock.day, hour: hour == null ? S.clock.hour : hour,
      cashAfter: S.cash, code: 'OK'
    };
    if (MC.events) {
      MC.events.log(S, 'trade', 'info',
        (side === 'buy' ? '买入 ' : '卖出 ') + inst.name + ' ' + q + ' @ ' + px +
        (fill.fee ? '（费 ' + fill.fee + '）' : ''), -round2(dir * notional), { sym: inst.sym, refId: fill.id });
    }
    return fill;
  };

  /* ---------- 下单 ---------- */
  NS.place = function (S, req) {
    if (!S) return { ok: false, code: 'E_NOSTATE' };
    var r = req || {};
    var inst = M().find(S, r.sym);
    if (!inst) return { ok: false, code: 'E_SYM' };
    if (inst.tradeable === false) return { ok: false, code: 'E_NOTRADE', sym: inst.sym };
    if (inst.halted) return { ok: false, code: 'E_HALT' };
    /* 整数手：lot=1 的标的拒绝小数（契约 §9 E-31） */
    if (inst.lot === 1 && r.qty != null && isFinite(Number(r.qty)) && Math.abs(Number(r.qty) - Math.round(Number(r.qty))) > 1e-9) {
      return { ok: false, code: 'E_QTY', qty: r.qty };
    }
    if (r.side !== 'buy' && r.side !== 'sell') return { ok: false, code: 'E_SIDE' };
    var type = r.type === 'limit' ? 'limit' : 'market';
    if (r.type && r.type !== 'market' && r.type !== 'limit') return { ok: false, code: 'E_TYPE' };
    var qty = normQty(inst, r.qty);
    if (!(Number(r.qty) > 0)) return { ok: false, code: 'E_QTY' };
    if (qty <= 0) return { ok: false, code: 'E_QTY' };
    var C0 = C();
    var lev = (r.lev == null) ? (inst.leverage || 1) : Number(r.lev);
    if (!isFinite(lev) || lev < (C0.LEV_MIN || 1) || lev > (C0.LEV_MAX || 20)) return { ok: false, code: 'E_LEV' };
    var limit = null;
    if (type === 'limit') {
      if (!(Number(r.limit) > 0)) return { ok: false, code: 'E_LIMIT' };
      limit = round2(Number(r.limit));
      var dev = Math.abs(limit / inst.last - 1);
      if (dev > 0.5) return { ok: false, code: 'E_LIMIT_RANGE' };
    }
    if (r.side === 'sell') {
      var pos = getPos(S, inst.sym);
      var holding = pos && pos.qty > 0 ? pos.qty : 0;
      if (qty > holding + EPS()) {
        var cs = NS.canShort(S, inst.sym);
        if (!cs.ok) return { ok: false, code: cs.code, available: cs.available };
        if (qty - holding > cs.available + EPS()) return { ok: false, code: 'E_NOBORROW', available: cs.available };
      }
    }
    var bp = NS.buyingPower(S);
    if (r.side === 'buy') {
      var estPx = type === 'limit' ? limit : (NS.depthWalk(S, inst.sym, 'buy', qty).avgPx || inst.last);
      var checkNotional = round2(qty * estPx * multOf(inst));
      var marginRequired = round2(checkNotional / lev);
      if (marginRequired > bp.buyingPower + EPS()) {
        return { ok: false, code: bp.buyingPower <= EPS() ? 'E_CASH' : 'E_MARGIN', required: marginRequired, available: bp.buyingPower };
      }
    }

    var order = {
      id: 'o' + (++S.seq.order),
      sym: inst.sym, side: r.side, type: type, qty: qty, filled: 0, limit: limit, lev: lev,
      status: 'new', frozenCash: 0, frozenShares: 0, avgFill: 0,
      createdAtTick: S.clock.tick, day: S.clock.day, hour: S.clock.hour, reason: ''
    };

    if (type === 'market') {
      /* 市价单：在真实 LOB 逐档吃对手盘，按成交量加权均价成交；剩余撤销 */
      var raw = M().placeMarket(S, { sym: inst.sym, side: r.side, qty: qty, owner: 'player', orderId: order.id, noSettle: true });
      var rawFills = (raw && raw.fills) || [];
      var totalQty = 0, cost = 0;
      for (var wi = 0; wi < rawFills.length; wi++) {
        totalQty += rawFills[wi].qty;
        cost += rawFills[wi].px * rawFills[wi].qty;
      }
      totalQty = round4(totalQty);
      if (!(totalQty > EPS())) {
        order.status = 'cancelled';
        order.reason = '盘口无深度';
        S.orders.push(order);
        while (S.orders.length > 60) S.orders.shift();
        return { ok: false, code: 'E_PRICE', order: order };
      }
      var avgPx = round2(cost / totalQty);
      var fill = NS.applyFill(S, inst, r.side, totalQty, avgPx, S.clock.hour, order);
      order.filled = totalQty;
      order.avgFill = avgPx;
      order.status = totalQty >= qty - EPS() ? 'filled' : 'partial';
      if (order.status === 'partial') order.reason = '盘口深度不足，余量已撤';
      S.orders.push(order);
      while (S.orders.length > 60) S.orders.shift();
      return { ok: true, code: 'OK', order: order, fills: [fill], bookFills: rawFills };
    }

    /* 限价单：冻结资金或券；穿价部分立即在 LOB 成交，余量入簿排队等后续撮合 */
    if (r.side === 'buy') order.frozenCash = round2(qty * limit);
    else order.frozenShares = qty;
    S.orders.push(order);
    while (S.orders.length > 60) S.orders.shift();
    if (MC.events) {
      MC.events.log(S, 'order', 'info', '挂单 ' + (r.side === 'buy' ? '买' : '卖') + ' ' + inst.name + ' ' + qty + ' @ ' + limit, 0, { sym: inst.sym, refId: order.id });
    }
    var fills = [];
    var res = M().placeLimit(S, { sym: inst.sym, side: r.side, qty: qty, px: limit, owner: 'player', orderId: order.id, noSettle: true });
    if (!res || !res.ok) {
      order.status = 'cancelled';
      order.frozenCash = 0;
      order.frozenShares = 0;
      order.reason = (res && res.code) || 'E_ORDER';
      return { ok: false, code: order.reason, order: order };
    }
    var rf = res.fills || [];
    for (var li = 0; li < rf.length; li++) {
      var f2 = applyOrderFill(S, order, inst, rf[li].qty, rf[li].px, S.clock.hour);
      if (f2) fills.push(f2);
      if (order.status === 'filled') break;
    }
    order.bookId = res.resting ? res.id : null;
    if (!res.resting && !(order.filled >= order.qty - EPS()) && order.status !== 'filled') {
      /* 极端情况：未成交且未入簿（如限价被拒）→ 视为撤单 */
      order.status = 'cancelled';
      order.frozenCash = 0;
      order.frozenShares = 0;
      order.reason = '未能入簿';
    }
    return { ok: true, code: 'OK', order: order, fills: fills, bookId: order.bookId };
  };

  /* 门面用：市价单直接吃盘口，限价单挂簿 */
  NS.market = function (S, req) {
    var r = {};
    for (var k in req) if (Object.prototype.hasOwnProperty.call(req, k)) r[k] = req[k];
    r.type = 'market';
    return NS.place(S, r);
  };

  NS.cancel = function (S, orderId) {
    if (!S) return { ok: false, code: 'E_NOSTATE' };
    for (var i = 0; i < S.orders.length; i++) {
      var o = S.orders[i];
      if (o.id !== orderId) continue;
      if (o.status !== 'new' && o.status !== 'partial') return { ok: false, code: 'E_ORDER', order: o };
      o.status = 'cancelled';
      o.frozenCash = 0;
      o.frozenShares = 0;
      o.reason = '手动撤单';
      if (o.bookId && M().cancelBookOrder) M().cancelBookOrder(S, o.sym, o.bookId);
      o.bookId = null;
      if (MC.events) MC.events.log(S, 'order', 'info', '撤单 ' + o.id + ' ' + o.sym, 0, { sym: o.sym, refId: o.id });
      return { ok: true, code: 'OK', order: o };
    }
    return { ok: false, code: 'E_ORDER' };
  };

  /* 订单成交落地：applyFill 记账 + 更新委托 filled/avgFill/status/冻资（冻券） */
  function applyOrderFill(S, o, inst, qty, px, hour) {
    var remain = round2(o.qty - o.filled);
    var q = Math.min(remain, qty);
    if (!(q > EPS())) return null;
    var f = NS.applyFill(S, inst, o.side, q, px, hour == null ? S.clock.hour : hour, o);
    var prev = o.filled || 0;
    o.filled = round2(prev + q);
    o.avgFill = o.filled > 0 ? round2(((o.avgFill || 0) * prev + px * q) / o.filled) : 0;
    if (o.filled >= o.qty - EPS()) {
      o.status = 'filled';
      o.frozenCash = 0;
      o.frozenShares = 0;
      o.bookId = null;
    } else {
      o.status = 'partial';
      if (o.side === 'buy') o.frozenCash = round2((o.qty - o.filled) * o.limit);
      else { o.frozenShares = o.qty - o.filled; o.frozenCash = 0; }
    }
    return f;
  }
  NS.applyOrderFill = applyOrderFill;

  /* LOB 成交回调：玩家挂在簿上的限价单被对手盘吃单时由 market.executeFill 同步结算 */
  NS.onBookFill = function (S, sym, orderId, qty, px) {
    if (!S || !S.orders) return null;
    var o = null;
    for (var i = 0; i < S.orders.length; i++) {
      if (S.orders[i].id === orderId) { o = S.orders[i]; break; }
    }
    if (!o) return null;
    if (o.status !== 'new' && o.status !== 'partial') return null;
    var inst = M().find(S, o.sym || sym);
    if (!inst) return null;
    return applyOrderFill(S, o, inst, qty, px, S.clock.hour);
  };

  /* 旧兼容：把未入簿的限价单（迁移旧存档 / 手工构造）补进 LOB 并结算立即成交部分 */
  function ensureOrderInBook(S, o, inst, hour) {
    var fills = [];
    if (!o || o.type !== 'limit') return fills;
    if (o.status !== 'new' && o.status !== 'partial') return fills;
    var remain = round2(o.qty - o.filled);
    if (!(remain > EPS())) { o.status = 'filled'; o.frozenCash = 0; o.frozenShares = 0; return fills; }
    if (o.bookId && M().hasBookOrder && M().hasBookOrder(S, o.sym, o.bookId)) return fills;
    var id = o.bookId || o.id;
    var res = M().placeLimit(S, { sym: inst.sym, side: o.side, qty: remain, px: o.limit, owner: 'player', orderId: id, noSettle: true });
    if (!res || !res.ok) return fills;
    var rf = res.fills || [];
    for (var i = 0; i < rf.length; i++) {
      var f = applyOrderFill(S, o, inst, rf[i].qty, rf[i].px, hour);
      if (f) fills.push(f);
      if (o.status === 'filled') break;
    }
    if (o.status === 'filled') o.bookId = null;
    else if (res.resting && res.remaining > EPS()) o.bookId = res.id;
    return fills;
  }

  /* 单笔限价单撮合（兼容入口）：未入簿的订单重新送入 LOB，返回一笔 fill 或 null */
  NS.matchLimit = function (S, o, inst, hour) {
    if (!S || !o) return null;
    var i = inst || M().find(S, o.sym);
    if (!i || i.halted) return null;
    if (o.type !== 'limit') return null;
    if (o.status !== 'new' && o.status !== 'partial') return null;
    var fs = ensureOrderInBook(S, o, i, hour == null ? S.clock.hour : hour);
    return fs.length ? fs[fs.length - 1] : null;
  };

  /* 每小时簿同步（兼容入口）：把尚未入簿的限价单补进 LOB；已入簿的订单由 LOB 逐分钟自动撮合 */
  NS.settleOpenOrders = function (S, hour) {
    if (!S || !S.orders) return [];
    var filled = [];
    for (var i = 0; i < S.orders.length; i++) {
      var o = S.orders[i];
      if (o.status !== 'new' && o.status !== 'partial') continue;
      if (o.type !== 'limit') continue;
      var inst = M().find(S, o.sym);
      if (!inst || inst.halted) continue;
      var fs = ensureOrderInBook(S, o, inst, hour == null ? S.clock.hour : hour);
      for (var j = 0; j < fs.length; j++) filled.push(fs[j]);
    }
    return filled;
  };

  /* 平掉某标的：opts.qty 省略则全平；返回最后一笔 fill */
  NS.closePosition = function (S, sym, qty, opts) {
    var pos = getPos(S, sym);
    if (!pos) return { ok: false, code: 'E_ORDER' };
    var inst = M().find(S, sym);
    if (!inst) return { ok: false, code: 'E_SYM' };
    var q = (qty == null) ? Math.abs(pos.qty) : Math.min(Math.abs(pos.qty), Math.abs(qty));
    if (!(q > 0)) return { ok: false, code: 'E_QTY' };
    var side = pos.qty > 0 ? 'sell' : 'buy';
    var o = opts || {};
    var order = {
      id: 'c' + (++S.seq.order), sym: sym, side: side, type: 'market', qty: q, filled: 0,
      limit: null, lev: pos.lev || 1, status: 'new', frozenCash: 0, frozenShares: 0, avgFill: 0,
      createdAtTick: S.clock.tick, day: S.clock.day, hour: S.clock.hour, reason: o.reason || '平仓'
    };
    var fill = NS.applyFill(S, inst, side, q, o.px || inst.last, o.hour == null ? S.clock.hour : o.hour, order);
    order.filled = q;
    order.avgFill = fill.px;
    order.status = 'filled';
    S.orders.push(order);
    while (S.orders.length > 60) S.orders.shift();
    fill.orderId = order.id;
    return { ok: true, code: 'OK', order: order, fill: fill };
  };

  /* 借券（门面 MC.borrow）：返回可借量与费率，不改仓位 */
  NS.borrow = function (S, sym, qty) {
    var cs = NS.canShort(S, sym);
    if (!cs.ok) return { ok: false, code: cs.code, available: cs.available || 0, rate: cs.rate || 0 };
    var want = Number(qty);
    if (want > 0 && want > cs.available + EPS()) return { ok: false, code: 'E_NOBORROW', available: cs.available, rate: cs.rate };
    return { ok: true, code: 'OK', available: cs.available, rate: cs.rate };
  };

  /* 归还融券（与开仓对冲：这里只做可用量口径的查询侧记账） */
  NS.repay = function (S, sym, qty) {
    var pos = getPos(S, sym);
    if (!pos || pos.qty >= 0) return { ok: false, code: 'E_NOBORROW' };
    var q = Math.min(Math.abs(pos.qty), Number(qty) > 0 ? Number(qty) : Math.abs(pos.qty));
    var r = NS.closePosition(S, sym, q);
    if (!r.ok) return r;
    return { ok: true, code: 'OK', qty: q, fill: r.fill, closed: true };
  };

  /* 契约 §9 别名：MC.trade.order(req) / MC.trade.trade(req) 等价 place */
  NS.order = NS.place;
  NS.trade = NS.place;

  root.MC.trade = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
