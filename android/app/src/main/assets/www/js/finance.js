/* MARGIN CALL · TALOS — 结算、保证金、银行与分红（无 DOM 依赖，可被 node 直接 require 测试） */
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
  function T() { return MC.trade; }

  /* ---------- 净值与仓位口径（含合约乘数） ---------- */
  function pm(S, p) {
    if (MC.trade && MC.trade.multiplierOf) return MC.trade.multiplierOf(S, p.sym) || 1;
    return (p && p.mult) || 1;
  }
  NS.netValue = function (S) {
    var n = 0;
    for (var i = 0; i < (S.positions || []).length; i++) n += (S.positions[i].qty || 0) * (S.positions[i].mark || 0) * pm(S, S.positions[i]);
    return round2(n);
  };

  NS.equity = function (S) { return round2((S.cash || 0) + NS.netValue(S)); };

  NS.gross = function (S) {
    var n = 0;
    for (var i = 0; i < (S.positions || []).length; i++) n += Math.abs((S.positions[i].qty || 0) * (S.positions[i].mark || 0) * pm(S, S.positions[i]));
    return round2(n);
  };

  NS.recalcEquity = function (S) {
    if (!S) return 0;
    if (!S.stats) S.stats = {};
    var eq = NS.equity(S);
    S.equity = eq;
    if (!(S.peakEquity > 0) || eq > S.peakEquity) S.peakEquity = eq;
    var dd = S.peakEquity ? round4((S.peakEquity - eq) / S.peakEquity) : 0;
    S.stats.drawdown = dd;
    if (!(S.stats.maxDrawdown > dd)) S.stats.maxDrawdown = dd;
    return eq;
  };

  /* 政策利率（取第一个国家，即基准货币发行国） */
  NS.policyRate = function (S) {
    var c = (S.countries && S.countries.length) ? S.countries[0] : null;
    return c ? (c.policyRate || 0) : 0;
  };

  NS.financingApr = function (S) {
    var C0 = C();
    return round2(clamp(NS.policyRate(S) + (C0.FIN_SPREAD_PP || 2.8), C0.FIN_APR_MIN || 0.5, C0.FIN_APR_MAX || 30));
  };

  NS.depositRate = function (S) {
    var r = NS.policyRate(S) - 2.0;
    return round2(clamp(r, 0.05, 5));
  };

  /* ---------- 保证金快照（唯一口径：维持线 4%、目标 125%） ---------- */
  NS.marginSnapshot = function (S) {
    if (!S) return null;
    var C0 = C();
    if (M() && M().markAll) M().markAll(S);
    var net = NS.netValue(S);
    var gross = NS.gross(S);
    var eq = round2((S.cash || 0) + net);
    var maintenance = round2(gross * (C0.MAINT_PCT || 0.04));
    var used = 0, i, p;
    for (i = 0; i < (S.positions || []).length; i++) {
      p = S.positions[i];
      var posMargin = round2(Math.abs((p.qty || 0) * (p.mark || 0) * pm(S, p)) / (p.lev || 1));
      p.margin = posMargin;      /* 单仓保证金占用：UI 顶栏直接读，避免自己再算一套口径 */
      p.marginMult = pm(S, p);
      used += posMargin;
    }
    used = round2(used);
    var target = C0.MARGIN_TARGET || 1.25;
    var health = eq / Math.max(1, maintenance);
    var snap = {
      equity: eq, net: net, gross: gross,
      maintenance: maintenance, required: round2(maintenance * target),
      marginUsed: used, marginAvail: round2(Math.max(0, eq * target - used)),
      surplus: round2(eq - maintenance),
      leverage: gross > EPS() ? round2(gross / Math.max(1, eq)) : round2((S.settings && S.settings.defaultLeverage) || 1),
      health: round4(health),
      cash: round2(S.cash || 0),
      positions: (S.positions || []).length
    };
    /* 写回 S.risk（保留 call/calls/lastCheckTick/breaches/liquidations） */
    if (!S.risk) S.risk = { call: null, calls: [], lastCheckTick: 0, breaches: 0, liquidations: 0 };
    var r = S.risk;
    for (var k in snap) if (Object.prototype.hasOwnProperty.call(snap, k)) r[k] = snap[k];
    S.equity = eq;
    return snap;
  };

  /* ---------- 追保检查（P4） ---------- */
  NS.checkMargin = function (S) {
    if (!S) return { breach: false, code: 'E_NOSTATE' };
    var C0 = C();
    var snap = NS.marginSnapshot(S);
    var risk = S.risk;
    risk.lastCheckTick = S.clock.tick;
    var breach = snap.health < 1 - EPS();
    if (!breach) {
      if (risk.call && risk.call.status === 'open') {
        risk.call.status = 'cured';
        risk.call.closedTick = S.clock.tick;
        if (MC.events) MC.events.log(S, 'margin', 'info', '追保解除：保证金已回到维持线之上', 0, { refId: risk.call.id });
      }
      risk.call = null;
      return { breach: false, health: snap.health, call: null, required: snap.required, equity: snap.equity };
    }
    risk.breaches = (risk.breaches || 0) + 1;
    var call = risk.call;
    if (call && call.status === 'open') {
      call.equity = snap.equity;
      call.maintenance = snap.maintenance;
      call.required = snap.required;
      call.deficit = round2(Math.max(0, snap.required - snap.equity));
      return { breach: true, health: snap.health, call: call, required: snap.required, equity: snap.equity, updated: true };
    }
    /* 冷却：上一场追保结束后 CALL_GAP_TICKS 内不重复发起 */
    var last = risk.calls.length ? risk.calls[risk.calls.length - 1] : null;
    if (last && last.tick > S.clock.tick - (C0.CALL_GAP_TICKS || 1440)) {
      return { breach: true, health: snap.health, call: null, code: 'E_GAP', required: snap.required, equity: snap.equity };
    }
    var nc = {
      id: 'c' + (++S.seq.call),
      tick: S.clock.tick,
      day: S.clock.day,
      deadlineTick: S.clock.tick + (C0.CALL_WINDOW_TICKS || 360),
      equity: snap.equity, maintenance: snap.maintenance, required: snap.required,
      deficit: round2(Math.max(0, snap.required - snap.equity)),
      status: 'open', closedTick: null, sold: []
    };
    risk.calls.push(nc);
    var cap = C0.EPISODE_CAP || 8;
    while (risk.calls.length > cap) risk.calls.shift();
    risk.call = nc;
    if (MC.events) {
      MC.events.log(S, 'margin', 'error',
        '追保通知：权益 ' + nc.equity + ' < 维持线×125% ' + nc.required + '，需补足 ' + nc.deficit + '（今日内）',
        -nc.deficit, { refId: nc.id });
    }
    return { breach: true, health: snap.health, call: nc, required: snap.required, equity: snap.equity, opened: true };
  };

  /* ---------- 追保处理（门面 MC.resolveCall） ---------- */
  NS.resolveCall = function (S, op) {
    var o = op || {};
    if (!S) return { ok: false, code: 'E_NOSTATE' };
    var call = S.risk && S.risk.call;
    if (!call || call.status !== 'open') return { ok: false, code: 'E_STATE' };
    if (o.type === 'deposit' || o.type === 'topup' || o.amount != null) {
      var amt = round2(Number(o.amount));
      if (!(amt > 0)) return { ok: false, code: 'E_CASH' };
      S.cash = round2(S.cash + amt);
      call.deposit = round2((call.deposit || 0) + amt);
      var snap = NS.marginSnapshot(S);
      if (snap.health >= 1 - EPS()) {
        call.status = 'cured';
        call.closedTick = S.clock.tick;
        S.risk.call = null;
      }
      if (MC.events) MC.events.log(S, 'margin', 'info', '追加保证金 ' + amt, amt, { refId: call.id });
      return { ok: true, code: 'OK', call: call, cured: call.status === 'cured', health: snap.health };
    }
    if (o.type === 'liquidate' || o.type === 'sell') {
      call.deadlineTick = S.clock.tick; /* 立即执行 */
      var r = NS.liquidate(S);
      return { ok: true, code: 'OK', call: call, liquidated: r };
    }
    return { ok: false, code: 'E_STATE' };
  };

  /* ---------- 强平引擎（P5）：逐笔卖出直到回到 维持线×125% ---------- */
  NS.liquidate = function (S) {
    if (!S) return { ok: false, code: 'E_NOSTATE', calls: [] };
    var call = S.risk && S.risk.call;
    var out = { ok: true, code: 'OK', calls: [], sold: [] };
    if (!call || call.status !== 'open') return out;
    if (call.deadlineTick > S.clock.tick) return out;
    var C0 = C();
    var target = (C0.MARGIN_TARGET || 1.25);
    var guard = 0;
    var soldTotal = 0;
    while (guard++ < 60) {
      var snap = NS.marginSnapshot(S);
      var goal = round2(snap.maintenance * target);
      if (snap.equity + EPS() >= goal) break;
      /* 选最大风险敞口（|qty|*mark 最大）先砍 */
      var pick = null;
      for (var i = 0; i < S.positions.length; i++) {
        var p = S.positions[i];
        var exp = Math.abs((p.qty || 0) * (p.mark || 0) * pm(S, p));
        if (!pick || exp > pick.exp) pick = { pos: p, exp: exp };
      }
      if (!pick) break;
      var pos = pick.pos;
      var inst = M().find(S, pos.sym);
      if (!inst) break;
      var px = inst.last || pos.mark;
      var need = round2(goal - snap.equity);
      var q = Math.max(1, Math.ceil((need / Math.max(0.01, px * pm(S, pos))) * 1.05));
      q = Math.min(Math.abs(pos.qty), q);
      var r = T().closePosition(S, pos.sym, q, { reason: '强平', px: px, hour: S.clock.hour });
      if (!r.ok) {
        /* 该标的不可交易（停牌）：换下一个 */
        var before = S.positions.length;
        if (before <= 1) break;
        for (var j = 0; j < S.positions.length; j++) if (S.positions[j] === pos) { S.positions.splice(j, 1); break; }
        continue;
      }
      call.sold.push({ sym: pos.sym, qty: r.fill.qty, px: r.fill.px, fillId: r.fill.id, day: S.clock.day });
      soldTotal += r.fill.qty * r.fill.px;
      if (MC.events) MC.events.log(S, 'margin', 'warn', '强平卖出 ' + inst.name + ' ' + r.fill.qty + ' @ ' + r.fill.px, -round2(r.fill.qty * r.fill.px), { sym: pos.sym });
    }
    var fin = NS.marginSnapshot(S);
    var need2 = round2(fin.maintenance * target);
    call.required = need2;
    call.equity = fin.equity;
    call.closedTick = S.clock.tick;
    S.risk.liquidations = (S.risk.liquidations || 0) + 1;
    if (fin.equity + EPS() >= need2) {
      call.status = 'liquidated';
      if (MC.events) MC.events.log(S, 'margin', 'warn', '强平完成：权益 ' + fin.equity + ' ≥ 目标 ' + need2, 0, { refId: call.id });
    } else {
      call.status = 'expired';
      if (!S.meta) S.meta = {};
      if (!S.meta.flags) S.meta.flags = { bankruptcy: false, saveFailed: false };
      S.meta.flags.bankruptcy = true;
      if (!S.meta.bankrupt) S.meta.bankrupt = { day: S.clock.day, tick: S.clock.tick, id: call.id };
      if (MC.events) MC.events.log(S, 'margin', 'error', '强平未足额：权益 ' + fin.equity + ' < 目标 ' + need2 + '，账户进入清算', 0, { refId: call.id });
    }
    S.risk.call = null;
    out.calls.push(call);
    out.sold = call.sold;
    return out;
  };

  /* ---------- 日结算（P3） ---------- */
  NS.accrue = function (S) {
    if (!S) return null;
    var C0 = C();
    var sum = { interest: 0, borrow: 0, deposit: 0, supply: 0, insurance: 0, loans: 0, equity: 0 };
    if (!S.stats) S.stats = {};
    if (!S.ledger) S.ledger = { feesPaid: 0, taxPaid: 0, interest: 0, borrowFee: 0, dividendNet: 0, supplyCost: 0 };

    /* 1. 标记持仓 / 回撤 */
    if (M() && M().markAll) M().markAll(S);
    NS.recalcEquity(S);

    /* 2. 融资利息（负现金） */
    var apr = NS.financingApr(S);
    if (S.cash < -EPS()) {
      var int0 = round2(-S.cash * apr / 100 / 365);
      if (int0 > 0) {
        S.cash = round2(S.cash - int0);
        S.ledger.interest = round2((S.ledger.interest || 0) + int0);
        sum.interest = int0;
        if (MC.events) MC.events.log(S, 'finance', 'warn', '融资利息 ' + int0 + '（年化 ' + apr + '%）', -int0);
      }
    }

    /* 3. 借券费 */
    var borrowFee = 0;
    for (var i = 0; i < S.positions.length; i++) {
      var p = S.positions[i];
      if (!(p.qty < 0)) continue;
      var inst = M().find(S, p.sym);
      var rate = (inst && inst.kind === 'stock') ? (C0.BORROW_EQ || 0.0001) : (C0.BORROW_MACRO || 0.0002);
      var fee = round2(Math.abs(p.qty) * (p.mark || 0) * pm(S, p) * rate);
      if (fee > 0) {
        borrowFee = round2(borrowFee + fee);
        if (p.borrow) p.borrow.feePaid = round2((p.borrow.feePaid || 0) + fee);
      }
    }
    if (borrowFee > 0) {
      S.cash = round2(S.cash - borrowFee);
      S.ledger.borrowFee = round2((S.ledger.borrowFee || 0) + borrowFee);
      sum.borrow = borrowFee;
      if (MC.events) MC.events.log(S, 'finance', 'warn', '融券费用 ' + borrowFee, -borrowFee);
    }

    /* 4. 存款利息（正现金） */
    if (S.cash > EPS()) {
      var dr = NS.depositRate(S);
      var int1 = round2(S.cash * dr / 100 / 365);
      if (int1 > 0) {
        S.cash = round2(S.cash + int1);
        S.ledger.interestIncome = round2((S.ledger.interestIncome || 0) + int1);
        sum.deposit = int1;
      }
    }

    /* 5. 供应链：产能/产销/毛利（影响公司 EPS 与品种供需） */
    if (MC.supply && MC.supply.tick) {
      var sp = MC.supply.tick(S);
      sum.supply = sp ? round2(sp.net || 0) : 0;
    }

    /* 6. 保险：月度保费与冲击（按日调度：day%30 才扣费，日常只检查健康冲击） */
    if (MC.insurance && MC.insurance.tick) {
      var ins = MC.insurance.tick(S);
      sum.insurance = ins && ins.charged ? ins.charged : 0;
    }

    /* 7. 贷款：日计息 + 30 天还款 */
    var loanRes = NS.loanAccrue(S);
    sum.loans = loanRes.paid;

    /* 8. 银行账本 */
    NS.bankAccrue(S);

    /* 9. 账面重算 + 现金比例告警 */
    var eq = NS.recalcEquity(S);
    sum.equity = eq;
    S.meta.lastAccrualDay = S.clock.day;
    return sum;
  };

  /* 贷款日计息与还款 */
  NS.loanAccrue = function (S) {
    var out = { paid: 0, interest: 0, defaulted: 0 };
    if (!S.loans) return out;
    var C0 = C();
    for (var i = 0; i < S.loans.length; i++) {
      var l = S.loans[i];
      if (l.status !== 'open' && l.status !== 'overdue') continue;
      var interest = round2((l.balance || 0) * (l.apr || 0) / 100 / 365);
      l.interestAccrued = round2((l.interestAccrued || 0) + interest);
      l.balance = round2((l.balance || 0) + interest);
      l.days = (l.days || 0) + 1;
      out.interest = round2(out.interest + interest);
      if (l.nextPaymentDay && S.clock.day >= l.nextPaymentDay) {
        var pay = round2(l.balance / Math.max(1, l.paymentsLeft || 1));
        if (S.cash + EPS() >= pay) {
          S.cash = round2(S.cash - pay);
          l.balance = round2(Math.max(0, l.balance - pay));
          l.paymentsLeft = Math.max(0, (l.paymentsLeft || 1) - 1);
          l.nextPaymentDay = S.clock.day + (C0.LOAN_TERM_DAYS || 30);
          l.status = 'open';
          out.paid = round2(out.paid + pay);
          if (l.balance <= EPS()) {
            l.status = 'closed';
            l.closedDay = S.clock.day;
            if (MC.events) MC.events.log(S, 'finance', 'info', '贷款 ' + l.id + ' 已还清', 0, { refId: l.id });
          }
        } else {
          l.missed = (l.missed || 0) + 1;
          l.status = 'overdue';
          l.dpd = (l.dpd || 0) + (C0.LOAN_TERM_DAYS || 30);
          /* 契约 §9 H-49：stage 1/2/3 逾期分级（30/90 天） */
          l.stage = l.dpd >= (C0.STAGE3_DAYS || 90) ? 3 : (l.dpd >= 30 ? 2 : 1);
          if (l.dpd >= (C0.STAGE3_DAYS || 90)) {
            l.status = 'default';
            l.balance = 0;
            l.writtenOff = true;
            out.defaulted++;
            if (MC.events) MC.events.log(S, 'finance', 'error', '贷款 ' + l.id + ' 违约核销', -round2(l.principal || 0), { refId: l.id });
          } else if (MC.events) {
            MC.events.log(S, 'finance', 'warn', '贷款 ' + l.id + ' 逾期（DPD ' + l.dpd + '）', 0, { refId: l.id });
          }
        }
      }
    }
    return out;
  };

  /* 银行指标（CAR / 杠杆率） */
  NS.bankAccrue = function (S) {
    var C0 = C();
    for (var i = 0; i < (S.countries || []).length; i++) {
      var b = S.countries[i].banks;
      if (!b) continue;
      var rwa = Math.max(1, (b.loans || 0) + (b.securities || 0) * 0.5 + (b.cash || 0) * 0.2);
      var cap = (b.capital || 0);
      b.car = round4(cap / rwa);
      b.rwa = round2(rwa);
      var exposure = Math.max(1, (b.loans || 0) + (b.securities || 0));
      b.levRatio = round4(cap / exposure);
      if (b.car < (C0.CAR_MIN || 0.08)) b.status = 'undercapitalised';
      else if (b.levRatio < (C0.BANK_CRIT || 0.02)) b.status = 'critical';
      else b.status = 'ok';
      if (b.car < (C0.CAR_MIN || 0.08) && !b.alerted) {
        b.alerted = true;
        if (MC.events) MC.events.log(S, 'bank', 'warn', S.countries[i].name + ' 银行业资本充足率 ' + round2(b.car * 100) + '% 低于 8%', 0, { refId: S.countries[i].id });
      }
    }
  };

  NS.bankState = function (S, countryId) {
    var c = null;
    for (var i = 0; i < (S.countries || []).length; i++) if (S.countries[i].id === countryId) c = S.countries[i];
    if (!c) c = S.countries ? S.countries[0] : null;
    if (!c || !c.banks) return null;
    var b = c.banks;
    return {
      countryId: c.id, deposits: round2(b.deposits || 0), loans: round2(b.loans || 0),
      capital: round2(b.capital || 0), securities: round2(b.securities || 0), cash: round2(b.cash || 0),
      car: round4(b.car || 0), levRatio: round4(b.levRatio || 0), status: b.status || 'ok',
      carMin: C().CAR_MIN || 0.08, policyRate: c.policyRate || 0, depositRate: NS.depositRate(S),
      finApr: NS.financingApr(S), history: (b.history || []).slice(-30)
    };
  };

  /* ---------- 存贷款 ---------- */
  NS.deposit = function (S, op) {
    var o = op || {};
    var amount = round2(Number(o.amount));
    if (!(amount > 0)) return { ok: false, code: 'E_CASH' };
    if (amount > (S.cash || 0) + EPS()) return { ok: false, code: 'E_CASH', cash: round2(S.cash) };
    S.cash = round2(S.cash - amount);
    var c = S.countries && S.countries[0];
    if (c && c.banks) {
      c.banks.deposits = round2((c.banks.deposits || 0) + amount);
      c.banks.cash = round2((c.banks.cash || 0) + amount);
    }
    if (MC.events) MC.events.log(S, 'bank', 'info', '存入银行 ' + amount, -amount, { refId: c ? c.id : null });
    return { ok: true, code: 'OK', amount: amount, cash: S.cash, ledger: 'deposit' };
  };

  NS.withdraw = function (S, op) {
    var o = op || {};
    var amount = round2(Number(o.amount));
    if (!(amount > 0)) return { ok: false, code: 'E_CASH' };
    var c = S.countries && S.countries[0];
    var pool = (c && c.banks) ? (c.banks.deposits || 0) : 0;
    if (amount > pool + EPS()) return { ok: false, code: 'E_CASH', available: round2(pool) };
    if (c && c.banks) {
      c.banks.deposits = round2(c.banks.deposits - amount);
      c.banks.cash = round2((c.banks.cash || 0) - amount);
    }
    S.cash = round2(S.cash + amount);
    if (MC.events) MC.events.log(S, 'bank', 'info', '从银行取出 ' + amount, amount, { refId: c ? c.id : null });
    return { ok: true, code: 'OK', amount: amount, cash: S.cash, ledger: 'withdraw' };
  };

  /* 信用额度：净值 × (0.3 + 信用分/100)，并受银行资本约束 */
  NS.creditLimit = function (S) {
    var eq = Math.max(0, NS.equity(S));
    /* 评分对外 value 为 0–1（契约 §9），额度用 0–100 尺度 */
    var score = (S.score && (S.score.score100 != null ? S.score.score100 : (S.score.value || 0) * 100)) || 0;
    var limit = round2(eq * clamp(0.3 + score / 100, 0.3, 1.5));
    var c = S.countries && S.countries[0];
    if (c && c.banks) limit = Math.min(limit, round2((c.banks.capital || 0) * 2));
    return limit;
  };

  NS.loanOpen = function (S, op) {
    var o = op || {};
    var amount = round2(Number(o.amount));
    if (!(amount > 0)) return { ok: false, code: 'E_LOAN' };
    var limit = NS.creditLimit(S);
    if (amount > limit) return { ok: false, code: 'E_LOAN', limit: limit };
    var C0 = C();
    var apr = round2((C0.FIN_SPREAD_PP || 2.8) + NS.policyRate(S) + 1.5);
    var loan = {
      id: 'L' + (++S.seq.loan),
      kind: o.kind || 'term',
      principal: amount, balance: amount, apr: apr, termDays: o.termDays || (C0.LOAN_TERM_DAYS || 30),
      startDay: S.clock.day, nextPaymentDay: S.clock.day + (C0.LOAN_TERM_DAYS || 30),
      paymentsLeft: Math.max(1, Math.round((o.termDays || 360) / (C0.LOAN_TERM_DAYS || 30))),
      interestAccrued: 0, days: 0, missed: 0, dpd: 0, status: 'open', collateral: o.collateral || null
    };
    S.loans.push(loan);
    S.cash = round2(S.cash + amount);
    var c = S.countries && S.countries[0];
    if (c && c.banks) c.banks.loans = round2((c.banks.loans || 0) + amount);
    if (MC.events) MC.events.log(S, 'finance', 'info', '贷款 ' + amount + '（年化 ' + apr + '%）', amount, { refId: loan.id });
    return { ok: true, code: 'OK', loan: loan, cash: S.cash };
  };

  NS.loanRepay = function (S, loanId, amount) {
    var l = null;
    for (var i = 0; i < (S.loans || []).length; i++) if (S.loans[i].id === loanId) l = S.loans[i];
    if (!l) return { ok: false, code: 'E_LOAN' };
    if (l.status === 'closed') return { ok: false, code: 'E_LOAN', loan: l };
    var amt = round2(Number(amount) > 0 ? Number(amount) : l.balance);
    amt = Math.min(amt, l.balance);
    if (amt > (S.cash || 0) + EPS()) return { ok: false, code: 'E_CASH', cash: round2(S.cash) };
    S.cash = round2(S.cash - amt);
    l.balance = round2(l.balance - amt);
    if (l.balance <= EPS()) {
      l.status = 'closed';
      l.closedDay = S.clock.day;
    }
    if (MC.events) MC.events.log(S, 'finance', 'info', '还款 ' + amt, -amt, { refId: l.id });
    return { ok: true, code: 'OK', loan: l, cash: S.cash };
  };

  NS.loanSchedule = function (S, loanId) {
    var l = null;
    for (var i = 0; i < (S.loans || []).length; i++) if (S.loans[i].id === loanId) l = S.loans[i];
    if (!l) return [];
    var rows = [];
    var day = l.nextPaymentDay;
    var n = Math.max(0, l.paymentsLeft || 0);
    var per = round2(l.balance / Math.max(1, n));
    for (var k = 0; k < n; k++) {
      rows.push({ day: day + k * (C().LOAN_TERM_DAYS || 30), amount: per, balanceAfter: round2(Math.max(0, l.balance - per * (k + 1))) });
    }
    return rows;
  };

  /* ---------- 分红（P6） ---------- */
  NS.dividends = function (S) {
    if (!S) return { paid: [], declared: [] };
    var C0 = C();
    var out = { paid: [], declared: [] };
    var day = S.clock.day;
    for (var i = 0; i < (S.companies || []).length; i++) {
      var co = S.companies[i];
      var d = co.dividend;
      /* 宣告：每 90 天在财报后 5 天，派息 = EPS × 30%（上一期已派息则重新宣告） */
      if ((!d || d.paid) && day > 0 && day % 90 === ((co.earningsOffset || 0) + 5) % 90) {
        var dps = round2(Math.max(0, (co.eps || 0) * 0.3));
        if (dps > 0) {
          co.dividend = { amountPerShare: dps, exDay: day + 14, payDay: day + 21, paid: false, declaredDay: day };
          out.declared.push({ id: co.id, sym: co.sym, amountPerShare: dps, exDay: day + 14, payDay: day + 21 });
          if (MC.events) MC.events.log(S, 'dividend', 'info', co.name + ' 宣告派息 ' + dps + '/股（除息第 ' + (day + 14) + ' 天）', 0, { refId: co.id, sym: co.sym });
        }
        continue;
      }
      if (!d || d.paid) continue;
      if (d.payDay !== day) continue;
      /* 只按当前持仓派息（除息日已调整价格） */
      var held = 0;
      for (var j = 0; j < S.positions.length; j++) if (S.positions[j].sym === co.sym) held += S.positions[j].qty || 0;
      if (held > 0) {
        var gross = round2(held * (d.amountPerShare || 0));
        var tax = round2(gross * (C0.DIV_TAX || 0.2));
        var net = round2(gross - tax);
        S.cash = round2(S.cash + net);
        S.ledger.dividendNet = round2((S.ledger.dividendNet || 0) + net);
        S.ledger.taxPaid = round2((S.ledger.taxPaid || 0) + tax);
        S.stats.dividends = round2((S.stats.dividends || 0) + net);
        out.paid.push({ id: co.id, sym: co.sym, qty: held, gross: gross, tax: tax, net: net, amountPerShare: d.amountPerShare });
        if (MC.events) {
          MC.events.log(S, 'dividend', 'info', co.name + ' 股息到账 ' + net + '（税前 ' + gross + '，税 20%）', net, { refId: co.id, sym: co.sym });
        }
      }
      d.paid = true;
      d.paidDay = day;
    }
    return out;
  };

  /* ETF/债券等估值辅助（门面用；0.1.0 只做债券 YTM 与 ETF 折溢价近似） */
  NS.bondYtm = function (S, sym) {
    var inst = M().find(S, sym);
    if (!inst) return null;
    var c = (S.countries && S.countries[0]) || null;
    var target = round2((c ? c.policyRate : 3) + 1.2 + (inst.termYear || 5) * 0.06);
    var ytm = round2((target * 0.54) + (inst.coupon || target) * 0.46);
    return { sym: sym, ytm: ytm, price: inst.last, duration: round2((inst.termYear || 5) / (1 + ytm / 100)) };
  };

  NS.etfNav = function (S, sym) {
    var inst = M().find(S, sym);
    if (!inst) return null;
    var nav = inst.anchor;
    return { sym: sym, nav: nav, price: inst.last, premiumPct: round2((inst.last / nav - 1) * 100) };
  };

  /* 未来 days 天的预计收支（UI 现金流日历） */
  NS.accrual = function (S, days) {
    var n = days || 30;
    var apr = NS.financingApr(S);
    var out = { days: n, financing: 0, borrow: 0, deposit: 0, dividend: 0, insurance: 0 };
    if (S.cash < 0) out.financing = round2(-S.cash * apr / 100 / 365 * n);
    if (S.cash > 0) out.deposit = round2(S.cash * NS.depositRate(S) / 100 / 365 * n);
    for (var i = 0; i < S.positions.length; i++) {
      var p = S.positions[i];
      if (p.qty < 0) out.borrow = round2(out.borrow + Math.abs(p.qty * p.mark) * (C().BORROW_EQ || 0.0001) * n);
    }
    for (var j = 0; j < (S.companies || []).length; j++) {
      var d = S.companies[j].dividend;
      if (d && !d.paid && d.payDay) {
        for (var k = 0; k < S.positions.length; k++) {
          if (S.positions[k].sym === S.companies[j].sym && S.positions[k].qty > 0) {
            out.dividend = round2(out.dividend + S.positions[k].qty * d.amountPerShare * 0.8);
          }
        }
      }
    }
    out.insurance = round2((C().INS_PREMIUM || 80) * (n / 30) * ((S.insurances || []).filter(function (x) { return x.status === 'active'; }).length));
    return out;
  };

  /* ============================================================
   * v0.3.0 · 公司账本、股息、公司行动（MC.company）与董事会（MC.board）
   * 契约：docs/v0.3-guide.md §2
   * ============================================================ */
  function DATA() { return root.MCData || {}; }
  function round6(x) { return Math.round((x || 0) * 1000000) / 1000000; }

  /* 确定性哈希 PRNG（不消耗 S.rng，供 AI 回购等非玩家动作使用） */
  function detRand(seed, a, b) {
    var h = ((seed >>> 0) ^ Math.imul((a | 0) + 1, 0x9e3779b1) ^ Math.imul((b | 0) + 1, 0x85ebca6b)) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function finDef() { return DATA().companyFin || {}; }

  function findCompany(S, id) {
    if (!S || !S.companies || id == null) return null;
    var key = String(id);
    for (var i = 0; i < S.companies.length; i++) {
      var co = S.companies[i];
      if (co.id === id || co.ticker === id || co.sym === id || co.instrumentId === id) return co;
      if (String(co.id) === key || String(co.ticker) === key || String(co.sym) === key || String(co.instrumentId) === key) return co;
    }
    return null;
  }

  function symOf(co) { return (co && (co.sym || co.ticker || co.instrumentId)) || ''; }

  function instOf(S, co) {
    if (!co || !M() || !M().find) return null;
    var cands = [co.sym, co.ticker, co.instrumentId];
    for (var i = 0; i < cands.length; i++) {
      if (!cands[i]) continue;
      var inst = M().find(S, cands[i]);
      if (inst) return inst;
    }
    return null;
  }

  function countryOf(S, countryId) {
    var list = (S && S.countries) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === countryId) return list[i];
    return null;
  }

  function countryStability(S, countryId) {
    var c = countryOf(S, countryId);
    if (!c) return 1;
    var risk = (c.risk != null) ? Number(c.risk) : 30;
    var infl = Number(c.inflation == null ? 2 : c.inflation);
    var target = Number(c.target == null ? 2 : c.target);
    return clamp(1.05 - risk / 200 - Math.abs(infl - target) * 0.01, 0.5, 1.05);
  }

  function priceOf(S, co) {
    var inst = instOf(S, co);
    var p = inst ? inst.last : (co ? co.price : 0);
    return Number(p) || 0;
  }

  function finParams(co, L) {
    var d = finDef();
    var sharesRaw = (L && L.shares != null) ? L.shares : ((co && co.shares != null) ? co.shares : d.shares);
    var shares = Number(sharesRaw) || 1000000;
    var payoutRaw;
    if (L && L.payoutRatio != null) payoutRaw = L.payoutRatio;
    else if (co && co.dividend && co.dividend.payoutRatio != null) payoutRaw = co.dividend.payoutRatio;
    else payoutRaw = d.payoutRatio;
    var payoutRatio = Number(payoutRaw);
    if (!isFinite(payoutRatio)) payoutRatio = 0.3;
    payoutRatio = clamp(payoutRatio, 0, 1);
    return {
      shares: shares,
      revenueBase: Number((co && co.revenueBase) || d.revenueBase) || 90000,
      costRatio: (co && co.costRatio != null) ? Number(co.costRatio) : (d.costRatio != null ? Number(d.costRatio) : 0.62),
      taxRate: (co && co.taxRate != null) ? Number(co.taxRate) : (d.taxRate != null ? Number(d.taxRate) : 0.21),
      payoutRatio: payoutRatio,
      quarterDays: Number(d.quarterDays) || 90,
      seatThresholds: Array.isArray(d.seatThresholds) ? d.seatThresholds.slice() : [0.05, 0.15, 0.30],
      controlThreshold: d.controlThreshold != null ? Number(d.controlThreshold) : 0.50,
      boardSeats: Number(d.boardSeats) || 5
    };
  }

  function defaultLedger(co, S) {
    var p = finParams(co, null);
    var annualNet = p.revenueBase * 365 * (1 - p.costRatio);
    var equity = Math.max(1000000, round2(annualNet * 10));
    var day = (S && S.clock && S.clock.day) || 1;
    return {
      shares: p.shares,
      cash: round2(p.revenueBase * 45),
      debt: round2(equity * 0.20),
      equity: equity,
      payoutRatio: p.payoutRatio,
      taxRate: p.taxRate,
      quarters: [],
      dividends: [],
      buybacks: [],
      issues: [],
      period: { revenue: 0, opex: 0, dayStart: day }
    };
  }

  function ensureLedger(S, co) {
    if (!S.companyLedger) S.companyLedger = {};
    var L = S.companyLedger[co.id];
    if (!L) {
      L = defaultLedger(co, S);
      S.companyLedger[co.id] = L;
    }
    if (!Array.isArray(L.quarters)) L.quarters = [];
    if (!Array.isArray(L.dividends)) L.dividends = [];
    if (!Array.isArray(L.buybacks)) L.buybacks = [];
    if (!Array.isArray(L.issues)) L.issues = [];
    if (!L.period) L.period = { revenue: 0, opex: 0, dayStart: (S.clock && S.clock.day) || 1 };
    if (L.period.revenue == null) L.period.revenue = 0;
    if (L.period.opex == null) L.period.opex = 0;
    if (L.period.dayStart == null) L.period.dayStart = (S.clock && S.clock.day) || 1;
    var p = finParams(co, L);
    if (L.shares == null) L.shares = p.shares;
    if (L.payoutRatio == null) L.payoutRatio = p.payoutRatio;
    if (L.taxRate == null) L.taxRate = p.taxRate;
    if (L.cash == null) L.cash = round2(p.revenueBase * 45);
    if (L.debt == null) L.debt = round2(Math.max(1000000, p.revenueBase * 365 * (1 - p.costRatio) * 10) * 0.2);
    if (L.equity == null) L.equity = Math.max(1000000, round2(p.revenueBase * 365 * (1 - p.costRatio) * 10));
    return L;
  }

  function ensureBoard(S, co) {
    if (!S.board) S.board = {};
    var B = S.board[co.id];
    if (!B) {
      B = { seats: Number(finDef().boardSeats) || 5, lastActionDay: 0, proposals: [], proxyUntil: 0 };
      S.board[co.id] = B;
    }
    if (!Array.isArray(B.proposals)) B.proposals = [];
    if (B.seats == null) B.seats = Number(finDef().boardSeats) || 5;
    if (B.lastActionDay == null) B.lastActionDay = 0;
    if (B.proxyUntil == null) B.proxyUntil = 0;
    return B;
  }

  function pushProposal(B, rec) {
    B.proposals.push(rec);
    if (B.proposals.length > 50) B.proposals.shift();
  }

  function heldQty(S, co) {
    var sym = symOf(co);
    var held = 0;
    for (var i = 0; i < (S.positions || []).length; i++) {
      var pos = S.positions[i];
      if (pos.sym === sym && (pos.qty || 0) > 0) held += pos.qty;
    }
    return held;
  }

  /* 价格冲击：同步标的 last/anchor/fair 与公司快照 */
  function applyImpact(S, co, pct) {
    var inst = instOf(S, co);
    if (!inst) return co ? (co.price || 0) : 0;
    var f = 1 + pct;
    var cur = Number(inst.last) || Number(co.price) || 0;
    var last = round2(cur * f);
    if (last <= 0) last = 0.01;
    inst.last = last;
    var anchor = Number(inst.anchor != null ? inst.anchor : (inst.fair != null ? inst.fair : cur));
    if (anchor > 0) {
      var a2 = round2(anchor * f);
      if (a2 <= 0) a2 = 0.01;
      if (inst.anchor != null) inst.anchor = a2;
      if (inst.fair != null) inst.fair = a2;
    }
    if (inst.prevClose != null && inst.prevClose > 0) inst.changePct = round2((last / inst.prevClose - 1) * 100);
    var L = (S.companyLedger && S.companyLedger[co.id]) || null;
    var sh = L ? L.shares : (co.shares || 0);
    co.price = last;
    if (inst.changePct != null) co.changePct = inst.changePct;
    co.mktCap = round2(last * sh);
    return last;
  }

  function hasBoardPower(S, co) {
    var st = CO.stake(S, co.id);
    if (st.seats >= 1 || st.control) return { ok: true };
    return { ok: false, why: '无董事会席位' };
  }

  /* ---------- 公司 API ---------- */
  var CO = {};

  CO.ensure = function (S) {
    if (!S) return S;
    if (!S.companyLedger) S.companyLedger = {};
    if (!S.board) S.board = {};
    var list = S.companies || [];
    for (var i = 0; i < list.length; i++) {
      ensureLedger(S, list[i]);
      ensureBoard(S, list[i]);
    }
    return S;
  };
  CO.init = CO.ensure;
  CO.find = findCompany;
  CO.countryStability = countryStability;
  CO.finParams = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return null;
    var L = ensureLedger(S, co);
    return finParams(co, L);
  };

  CO.stake = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return { shares: 0, pct: 0, seats: 0, control: false };
    var L = ensureLedger(S, co), B = ensureBoard(S, co);
    var p = finParams(co, L);
    var held = heldQty(S, co);
    var pctRaw = L.shares > 0 ? held / L.shares : 0;
    var baseSeats = 0;
    for (var t = 0; t < p.seatThresholds.length; t++) {
      if (pctRaw >= p.seatThresholds[t] - 1e-12) baseSeats++;
    }
    var day = (S.clock && S.clock.day) || 0;
    var proxySeat = (B.proxyUntil && day < B.proxyUntil) ? 1 : 0;
    var seats = baseSeats + proxySeat;
    if (seats > p.boardSeats) seats = p.boardSeats;
    return {
      shares: held, pct: round4(pctRaw), baseSeats: baseSeats, proxySeat: proxySeat,
      seats: seats, control: pctRaw >= p.controlThreshold - 1e-12
    };
  };

  CO.detail = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return null;
    var L = ensureLedger(S, co), B = ensureBoard(S, co), p = finParams(co, L);
    var inst = instOf(S, co);
    var price = priceOf(S, co);
    var st = CO.stake(S, co.id);
    var ctry = countryOf(S, co.countryId);
    var lastQ = L.quarters.length ? L.quarters[L.quarters.length - 1] : null;
    return {
      id: co.id, name: co.name, sym: symOf(co), ticker: co.ticker || symOf(co), instrumentId: co.instrumentId || symOf(co),
      countryId: co.countryId, countryName: ctry ? ctry.name : (co.countryId || ''),
      sector: co.sector, ceo: co.ceo, desc: co.desc || '',
      price: price, changePct: inst ? inst.changePct : (co.changePct || 0),
      mktCap: round2(price * L.shares), shares: L.shares,
      ledger: {
        shares: L.shares, cash: L.cash, debt: L.debt, equity: L.equity,
        quarters: L.quarters.slice(), dividends: L.dividends.slice(), buybacks: L.buybacks.slice(), issues: L.issues.slice(),
        payoutRatio: L.payoutRatio, taxRate: L.taxRate,
        period: { revenue: L.period.revenue, opex: L.period.opex, dayStart: L.period.dayStart }
      },
      quarters: L.quarters, dividends: L.dividends, buybacks: L.buybacks, issues: L.issues,
      cash: L.cash, debt: L.debt, equity: L.equity,
      lastQuarter: lastQ,
      eps: lastQ ? lastQ.eps : null,
      revenue: lastQ ? lastQ.revenue : 0,
      opex: lastQ ? lastQ.opex : 0,
      tax: lastQ ? lastQ.tax : 0,
      netIncome: lastQ ? lastQ.netIncome : 0,
      revenueBase: p.revenueBase, costRatio: p.costRatio, taxRate: p.taxRate, payoutRatio: p.payoutRatio,
      stake: st,
      board: { seats: B.seats, playerSeats: st.seats, lastActionDay: B.lastActionDay, proxyUntil: B.proxyUntil, proposals: B.proposals.slice() }
    };
  };

  CO.list = function (S) {
    var out = [];
    var list = (S && S.companies) || [];
    for (var i = 0; i < list.length; i++) out.push(CO.detail(S, list[i].id));
    return out;
  };

  CO.ledger = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return null;
    var L = ensureLedger(S, co);
    return JSON.parse(JSON.stringify(L));
  };

  CO.dividend = function (S, id, perShare) {
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在' };
    var auth = hasBoardPower(S, co);
    if (!auth.ok) return auth;
    var L = ensureLedger(S, co);
    var ps = Number(perShare);
    if (!(ps > 0) || !isFinite(ps)) return { ok: false, why: '每股股息无效' };
    ps = round6(ps);
    if (!(ps > 0)) return { ok: false, why: '每股股息无效' };
    var total = round2(ps * L.shares);
    if (total <= 0) return { ok: false, why: '每股股息无效' };
    if (total > L.cash + 1e-9) return { ok: false, why: '现金不足' };
    L.cash = round2(L.cash - total);
    L.equity = round2(L.equity - total);
    var day = (S.clock && S.clock.day) || 0;
    var rec = { day: day, perShare: ps, total: total };
    L.dividends.push(rec);
    if (L.dividends.length > 100) L.dividends.shift();
    var held = heldQty(S, co);
    var paid = round2(held * ps);
    if (paid > 0) {
      S.cash = round2((S.cash || 0) + paid);
      if (!S.stats) S.stats = {};
      S.stats.dividends = round2((S.stats.dividends || 0) + paid);
      if (!S.ledger) S.ledger = {};
      S.ledger.dividendNet = round2((S.ledger.dividendNet || 0) + paid);
    }
    var newPrice = applyImpact(S, co, -0.01);
    if (MC.events) MC.events.log(S, 'company', 'info', co.name + ' 董事会派息 ' + ps + '/股（合计 ' + total + '，你获 ' + paid + '）', paid, { refId: co.id, sym: symOf(co) });
    return { ok: true, why: null, perShare: ps, total: total, paid: paid, shares: L.shares, price: newPrice };
  };

  function buybackCore(S, co, qty, ai) {
    var L = ensureLedger(S, co);
    var price = priceOf(S, co);
    var q = Math.floor(Number(qty) || 0);
    if (!(q > 0) || q > L.shares) return { ok: false, why: '数量无效' };
    var cost = round2(q * price);
    if (cost <= 0) return { ok: false, why: '数量无效' };
    if (cost > L.cash + 1e-9) return { ok: false, why: '现金不足' };
    L.cash = round2(L.cash - cost);
    L.shares = L.shares - q;
    co.shares = L.shares;
    var day = (S.clock && S.clock.day) || 0;
    var rec = { day: day, shares: q, price: price, cost: cost, ai: !!ai };
    L.buybacks.push(rec);
    if (L.buybacks.length > 100) L.buybacks.shift();
    var newPrice = applyImpact(S, co, 0.015);
    if (MC.events) MC.events.log(S, 'company', ai ? 'info' : 'warn', co.name + (ai ? ' 启动回购 ' : ' 董事会回购 ') + q + ' 股（均价 ' + price + '），股价 +1.5%', 0, { refId: co.id, sym: symOf(co) });
    return { ok: true, why: null, qty: q, cost: cost, shares: L.shares, price: newPrice, priceImpact: 0.015 };
  }

  CO.buyback = function (S, id, qty) {
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在' };
    var auth = hasBoardPower(S, co);
    if (!auth.ok) return auth;
    return buybackCore(S, co, qty, false);
  };

  CO.issue = function (S, id, qty) {
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在' };
    var auth = hasBoardPower(S, co);
    if (!auth.ok) return auth;
    var L = ensureLedger(S, co);
    var q = Math.floor(Number(qty) || 0);
    if (!(q > 0)) return { ok: false, why: '数量无效' };
    var price = priceOf(S, co);
    if (!(price > 0)) return { ok: false, why: '价格无效' };
    var proceeds = round2(q * price);
    L.shares = L.shares + q;
    co.shares = L.shares;
    L.cash = round2(L.cash + proceeds);
    L.equity = round2(L.equity + proceeds);
    if (!Array.isArray(L.issues)) L.issues = [];
    var day = (S.clock && S.clock.day) || 0;
    L.issues.push({ day: day, shares: q, price: price, proceeds: proceeds });
    if (L.issues.length > 100) L.issues.shift();
    var newPrice = applyImpact(S, co, -0.02);
    if (MC.events) MC.events.log(S, 'company', 'warn', co.name + ' 增发 ' + q + ' 股（募资 ' + proceeds + '），股价 -2%', 0, { refId: co.id, sym: symOf(co) });
    return { ok: true, why: null, qty: q, proceeds: proceeds, shares: L.shares, price: newPrice, priceImpact: -0.02 };
  };

  function closeQuarter(S, co, L, p, day) {
    var rev = round2(L.period.revenue);
    var opex = round2(L.period.opex);
    var base = rev - opex;
    var tax = base > 0 ? round2(base * p.taxRate) : 0;
    var net = round2(base - tax);
    L.cash = round2(L.cash + net);
    L.equity = round2(L.equity + net);
    var q = {
      dayStart: L.period.dayStart != null ? L.period.dayStart : (day - p.quarterDays + 1),
      dayEnd: day,
      revenue: rev, opex: opex, tax: tax, netIncome: net,
      eps: round6(L.shares > 0 ? net / L.shares : 0),
      cash: L.cash, debt: L.debt, equity: L.equity
    };
    L.quarters.push(q);
    if (L.quarters.length > 40) L.quarters.shift();
    L.period = { revenue: 0, opex: 0, dayStart: day + 1 };
    if (MC.events) MC.events.log(S, 'company', 'info', co.name + ' 季度业绩：收入 ' + rev + '，净利 ' + net + '，EPS ' + q.eps + '（第 ' + day + ' 天）', 0, { refId: co.id, sym: symOf(co) });
    return q;
  }

  /* 每日结算：累计收入/opex；季末生成季度并派息（AI 公司自动） */
  CO.dailyAccrue = function (S) {
    var out = { quarters: [], dividends: [] };
    if (!S || !S.companies) return out;
    var day = (S.clock && S.clock.day) || 0;
    for (var i = 0; i < S.companies.length; i++) {
      var co = S.companies[i];
      var L = ensureLedger(S, co);
      var p = finParams(co, L);
      var sent = 0;
      if (MC.events && MC.events.sentimentOf) sent = clamp(MC.events.sentimentOf(S, co.sym), -1, 1);
      var stability = countryStability(S, co.countryId);
      var cf = clamp(0.9 + 0.2 * stability, 0.9, 1.1);
      var rev = Math.max(0, p.revenueBase * (0.85 + 0.30 * sent) * cf);
      var opex = rev * p.costRatio;
      if (!L.period) L.period = { revenue: 0, opex: 0, dayStart: day };
      L.period.revenue = round2(L.period.revenue + rev);
      L.period.opex = round2(L.period.opex + opex);
      if (day > 0 && day % p.quarterDays === 0) {
        var q = closeQuarter(S, co, L, p, day);
        out.quarters.push({ id: co.id, sym: symOf(co), quarter: q });
        if (q.netIncome > 0 && p.payoutRatio > 0) {
          var total = q.netIncome * p.payoutRatio;
          var ps = L.shares > 0 ? total / L.shares : 0;
          if (ps > 0) {
            var rec = { day: day, perShare: round6(ps), total: round2(total) };
            L.dividends.push(rec);
            if (L.dividends.length > 100) L.dividends.shift();
            L.cash = round2(L.cash - rec.total);
            L.equity = round2(L.equity - rec.total);
            var held = heldQty(S, co);
            var paid = round2(held * ps);
            if (paid > 0) {
              S.cash = round2((S.cash || 0) + paid);
              if (!S.stats) S.stats = {};
              S.stats.dividends = round2((S.stats.dividends || 0) + paid);
              if (!S.ledger) S.ledger = {};
              S.ledger.dividendNet = round2((S.ledger.dividendNet || 0) + paid);
            }
            var sym = symOf(co);
            if (MC.events) MC.events.log(S, 'company', 'info', co.name + ' 季度派息：每股 ' + rec.perShare + '（合计 ' + rec.total + '，你获 ' + paid + '）', paid, { refId: co.id, sym: sym });
            out.dividends.push({ id: co.id, sym: sym, day: day, perShare: rec.perShare, total: rec.total, paid: paid });
          }
        }
      }
    }
    return out;
  };

  /* AI 公司随机回购（确定性哈希 PRNG，不消耗 S.rng） */
  CO.aiTick = function (S) {
    var out = [];
    if (!S || !S.companies) return out;
    var day = (S.clock && S.clock.day) || 0;
    var seed = (S.seed == null ? 20261214 : S.seed) >>> 0;
    for (var i = 0; i < S.companies.length; i++) {
      var co = S.companies[i];
      var L = ensureLedger(S, co);
      var r = detRand(seed, day * 131 + i, 17);
      if (r >= 0.04) continue;
      var frac = 0.001 + detRand(seed, day * 131 + i, 29) * 0.002;
      var price = priceOf(S, co);
      if (!(price > 0)) continue;
      /* 现金约束：单次回购不超过公司现金的 25%，数量按可负担规模收敛（保证 AI 回购在正常现金流下可发生） */
      var maxQ = Math.floor((L.cash * 0.25) / price);
      if (maxQ < 1) continue;
      var qty = Math.floor(L.shares * frac);
      if (qty < 1) qty = 1;
      if (qty > maxQ) qty = maxQ;
      var cost = round2(qty * price);
      if (cost <= 0 || cost > L.cash * 0.25 + 1e-6) continue;
      var res = buybackCore(S, co, qty, true);
      if (res.ok) {
        var B = ensureBoard(S, co);
        pushProposal(B, { day: day, type: 'buyback', by: 'ai', qty: qty, price: price, cost: cost });
        out.push({ id: co.id, sym: symOf(co), qty: qty, cost: cost, shares: res.shares });
      }
    }
    return out;
  };

  /* ---------- 董事会 API ---------- */
  var BD = {};

  BD.overview = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return null;
    var L = ensureLedger(S, co), B = ensureBoard(S, co), p = finParams(co, L);
    var st = CO.stake(S, co.id);
    var day = (S.clock && S.clock.day) || 0;
    var price = priceOf(S, co);
    return {
      id: co.id, name: co.name, sym: symOf(co),
      seats: B.seats, stakePct: st.pct, playerSeats: st.seats,
      ownershipSeats: st.baseSeats, proxySeat: st.proxySeat,
      control: st.control, thresholds: p.seatThresholds.slice(),
      controlThreshold: p.controlThreshold, canControl: st.control,
      lastActionDay: B.lastActionDay || 0, proxyUntil: B.proxyUntil || 0,
      proxyActive: !!(B.proxyUntil && day < B.proxyUntil),
      proposals: B.proposals.slice(),
      price: price, mktCap: round2(price * L.shares)
    };
  };

  BD.tenderOffer = function (S, id, targetPct, price) {
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在' };
    var L = ensureLedger(S, co), B = ensureBoard(S, co);
    var inst = instOf(S, co);
    if (!inst) return { ok: false, why: '标的不存在' };
    var tp = Number(targetPct);
    if (!(tp > 0) || !isFinite(tp)) return { ok: false, why: '目标比例无效' };
    if (tp > 0.40 + 1e-12) return { ok: false, why: '超过单次要约上限' };
    var cur = Number(inst.last) || Number(co.price) || 0;
    var px = Number(price);
    if (!(px > 0) || px < cur * 1.05 - 1e-9) return { ok: false, why: '要约价过低' };
    var qty = Math.floor(L.shares * tp + 1e-9);
    if (qty < 1) return { ok: false, why: '目标比例无效' };
    var cost = round2(qty * px);
    if (cost > (S.cash || 0) + 1e-9) return { ok: false, why: '现金不足' };
    var fill = null;
    if (MC.trade && MC.trade.applyFill) {
      fill = MC.trade.applyFill(S, inst, 'buy', qty, px, (S.clock && S.clock.hour) || 0, null);
    } else {
      return { ok: false, why: '交易模块不可用' };
    }
    if (!fill) return { ok: false, why: '交易失败' };
    var day = (S.clock && S.clock.day) || 0;
    var rnd = (MC.rng && MC.rng.next) ? MC.rng.next(S) : 0.5;
    var move = 0.01 + 0.01 * rnd;
    var newPrice = applyImpact(S, co, move);
    var avgPrice = fill.price != null ? fill.price : px;
    var rec = {
      day: day, type: 'tender', targetPct: tp, price: px, avgPrice: avgPrice,
      qty: qty, cost: cost, newPrice: newPrice, pctMove: round4(move)
    };
    pushProposal(B, rec);
    B.lastActionDay = day;
    var st = CO.stake(S, co.id);
    if (MC.events) MC.events.log(S, 'company', 'warn', co.name + ' 要约收购：以 ' + px + ' 买入 ' + qty + ' 股（' + round2(tp * 100) + '% 流通盘），持股升至 ' + round2(st.pct * 100) + '%', 0, { refId: co.id, sym: symOf(co) });
    return {
      ok: true, why: null, qty: qty, price: px, avgPrice: avgPrice, cost: cost,
      shares: st.shares, pct: st.pct, newPrice: newPrice, proposal: rec
    };
  };

  BD.proxyFight = function (S, id) {
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在' };
    var L = ensureLedger(S, co), B = ensureBoard(S, co);
    var st = CO.stake(S, co.id);
    var price = priceOf(S, co);
    var cost = Math.max(2000, round2(price * L.shares * 0.02));
    if ((S.cash || 0) < cost - 1e-9) return { ok: false, why: '现金不足', cost: cost };
    S.cash = round2((S.cash || 0) - cost);
    var sent = 0;
    if (MC.events && MC.events.sentimentOf) sent = MC.events.sentimentOf(S, co.sym) || 0;
    var rate = clamp(0.25 + st.pct * 2 + (sent > 0 ? 0.1 : 0), 0, 0.85);
    var success = (MC.rng && MC.rng.chance) ? MC.rng.chance(S, rate) : false;
    var day = (S.clock && S.clock.day) || 0;
    var proxyUntil = B.proxyUntil || 0;
    if (success) {
      B.proxyUntil = day + 90;
      proxyUntil = B.proxyUntil;
    }
    B.lastActionDay = day;
    var rec = {
      day: day, type: 'proxy', success: success, rate: round4(rate), cost: cost,
      proxyUntil: success ? B.proxyUntil : 0, stakePct: st.pct
    };
    pushProposal(B, rec);
    if (MC.events) MC.events.log(S, 'company', success ? 'warn' : 'info', co.name + ' 代理权争夺' + (success ? '成功，获得 1 个临时席位至第 ' + B.proxyUntil + ' 天' : '失败') + '（花费 ' + cost + '，成功率 ' + round2(rate * 100) + '%）', 0, { refId: co.id, sym: symOf(co) });
    return {
      ok: true, why: success ? null : '代理权争夺失败', success: success,
      rate: round4(rate), cost: cost, proxyUntil: success ? B.proxyUntil : 0,
      stakePct: st.pct, proposal: rec
    };
  };

  BD.propose = function (S, id, type, opts) {
    var o = opts || {};
    var co = findCompany(S, id);
    if (!co) return { ok: false, why: '公司不存在', effect: null };
    var auth = hasBoardPower(S, co);
    if (!auth.ok) return { ok: false, why: auth.why, effect: null };
    var L = ensureLedger(S, co), B = ensureBoard(S, co), p = finParams(co, L);
    var day = (S.clock && S.clock.day) || 0;
    var res, rec, effect, label;
    if (type === 'payout') {
      var ps = Number(o.perShare);
      if (!(ps > 0) && o.amount != null) ps = Number(o.amount) / L.shares;
      if (!(ps > 0) && o.total != null) ps = Number(o.total) / L.shares;
      if (!(ps > 0)) {
        var lastQ = L.quarters.length ? L.quarters[L.quarters.length - 1] : null;
        if (lastQ && lastQ.netIncome > 0 && p.payoutRatio > 0) ps = (lastQ.netIncome * p.payoutRatio) / L.shares;
      }
      res = CO.dividend(S, co.id, ps);
      if (!res.ok) return { ok: false, why: res.why || '议案未通过', effect: null };
      rec = { day: day, type: 'payout', by: 'player', perShare: res.perShare, total: res.total, ok: true };
      effect = { type: 'payout', perShare: res.perShare, total: res.total, paid: res.paid, price: res.price };
      label = '派息 ' + res.perShare + '/股（合计 ' + res.total + '）';
    } else if (type === 'buyback') {
      var qb = o.qty != null ? Number(o.qty) : (o.pct != null ? Math.floor(L.shares * Number(o.pct)) : Math.floor(L.shares * 0.01));
      if (qb < 1) qb = 1;
      res = CO.buyback(S, co.id, qb);
      if (!res.ok) return { ok: false, why: res.why || '议案未通过', effect: null };
      rec = { day: day, type: 'buyback', by: 'player', qty: res.qty, cost: res.cost, ok: true };
      effect = { type: 'buyback', qty: res.qty, cost: res.cost, shares: res.shares, price: res.price };
      label = '回购 ' + res.qty + ' 股（花费 ' + res.cost + '）';
    } else if (type === 'issue') {
      var qi = o.qty != null ? Number(o.qty) : (o.pct != null ? Math.floor(L.shares * Number(o.pct)) : Math.floor(L.shares * 0.01));
      if (qi < 1) qi = 1;
      res = CO.issue(S, co.id, qi);
      if (!res.ok) return { ok: false, why: res.why || '议案未通过', effect: null };
      rec = { day: day, type: 'issue', by: 'player', qty: res.qty, proceeds: res.proceeds, ok: true };
      effect = { type: 'issue', qty: res.qty, proceeds: res.proceeds, shares: res.shares, price: res.price };
      label = '增发 ' + res.qty + ' 股（募资 ' + res.proceeds + '）';
    } else {
      return { ok: false, why: '未知议案', effect: null };
    }
    pushProposal(B, rec);
    B.lastActionDay = day;
    if (MC.events) MC.events.log(S, 'company', 'info', co.name + ' 董事会通过议案：' + label, 0, { refId: co.id, sym: symOf(co) });
    return { ok: true, why: null, type: type, effect: effect, proposal: rec };
  };

  root.MC.company = CO;
  root.MC.board = BD;
  root.MC.finance = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
