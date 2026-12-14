/* MARGIN CALL · TALOS — 保险（投保/月缴/理赔，无 DOM 依赖）
 * 产品来源：MCData.insurance（8 条：kind health/property，coverageType 人身/财产/信用/仓位/经营中断/政治风险）
 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function EPS() { return C().EPS || 1e-9; }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function DATA() { return root.MCData || {}; }

  /* coverageType → 可理赔的触发键 */
  var TRIGGERS = {
    '人身': ['health_shock', 'accident', 'death', 'sick'],
    '财产': ['property_loss', 'fire', 'storm', 'cargo_loss'],
    '信用': ['credit_loss', 'default', 'counterparty'],
    '仓位': ['margin_call', 'liquidation', 'position_loss'],
    '经营中断': ['business', 'interruption', 'outage'],
    '政治风险': ['political', 'expropriation', 'war']
  };

  function products() {
    var d = DATA();
    return (d.insurance && d.insurance.length) ? d.insurance : [];
  }

  NS.products = function () { return products().slice(); };

  function defOf(iid) {
    var list = products();
    var id = String(iid || '').replace(/^POL-/, '');
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id || list[i].id === 'POL-' + id) return list[i];
    }
    return null;
  }

  NS.find = function (S, iid) {
    var id = String(iid || '').replace(/^POL-/, '');
    for (var i = 0; i < (S.insurances || []).length; i++) {
      var p = S.insurances[i];
      if (p.id === id || p.productId === id) return p;
    }
    return null;
  };

  NS.active = function (S) {
    return (S.insurances || []).filter(function (p) { return p.status === 'active'; });
  };

  /* 健康度（0–100）：未投保的冲击会掉健康 */
  NS.health = function (S) {
    if (!S.stats) S.stats = {};
    if (typeof S.stats.health !== 'number') S.stats.health = 100;
    return S.stats.health;
  };

  function triggersOf(def) { return (TRIGGERS[def.coverageType] || [def.coverageType, def.kind]); }

  /* 报价：风险系数按健康度（未投保越久越贵） */
  NS.quote = function (S, iid) {
    var def = defOf(iid);
    if (!def) return { ok: false, code: 'E_INS' };
    var h = NS.health(S);
    var risk = clamp(1 + (100 - h) / 200, 0.6, 2.5);
    var premium = round2((def.premiumMonthly || 80) * risk);
    var tier = (S.score && S.score.tier) || 0;
    var existing = NS.find(S, iid);
    var owned = existing && existing.status === 'active';
    return {
      ok: true, code: 'OK', productId: def.id, id: def.id, pid: def.id,
      name: def.name, kind: def.kind, coverageType: def.coverageType,
      premium: premium, premiumMonthly: def.premiumMonthly, risk: round2(risk),
      coverage: def.coverage, copay: def.copay, healthLossWhenUninsured: def.healthLossWhenUninsured,
      minTier: def.minTier || 0, tier: tier, canBuy: !owned && tier >= (def.minTier || 0),
      owned: !!owned, trigger: triggersOf(def), health: h, policy: existing || null
    };
  };

  NS.buy = function (S, iid) {
    var def = defOf(iid);
    if (!def) return { ok: false, code: 'E_INS' };
    var q = NS.quote(S, iid);
    if ((S.score && S.score.tier || 0) < (def.minTier || 0)) return { ok: false, code: 'E_TIER', minTier: def.minTier };
    if (q.owned) return { ok: false, code: 'E_INS', policy: q.policy };
    if (q.premium > (S.cash || 0) + EPS()) return { ok: false, code: 'E_CASH', need: q.premium };
    S.cash = round2(S.cash - q.premium);
    if (!S.ledger) S.ledger = { feesPaid: 0, taxPaid: 0, interest: 0, borrowFee: 0, dividendNet: 0, supplyCost: 0 };
    S.ledger.insurance = round2((S.ledger.insurance || 0) + q.premium);
    var policy = {
      id: def.id, productId: def.id, name: def.name, kind: def.kind, coverageType: def.coverageType,
      premium: q.premium, coverage: def.coverage, copay: def.copay,
      trigger: q.trigger, status: 'active',
      sinceDay: (S.clock && S.clock.day) || 0,
      lastChargedDay: (S.clock && S.clock.day) || 0,
      paid: q.premium, claims: []
    };
    S.insurances.push(policy);
    MC.events.log(S, 'insurance', 'info', '投保 ' + def.name + '（月缴 ' + q.premium + '，保额 ' + def.coverage + '，自付 ' + def.copay + '）', -q.premium, { refId: policy.id });
    return { ok: true, code: 'OK', policy: policy, premium: q.premium };
  };

  NS.cancel = function (S, iid) {
    var p = NS.find(S, iid);
    if (!p) return { ok: false, code: 'E_INS' };
    if (p.status !== 'active') return { ok: false, code: 'E_INS', policy: p };
    p.status = 'cancelled';
    p.cancelledDay = (S.clock && S.clock.day) || 0;
    MC.events.log(S, 'insurance', 'info', '退保 ' + p.name, 0, { refId: p.id });
    return { ok: true, code: 'OK', policy: p };
  };

  /* 理赔：事件 kind 命中产品触发键才赔；赔款 = min(保额, max(0, 损失 − 自付)） */
  NS.claim = function (S, ev) {
    var e = ev || {};
    var kind = e.kind || e.trigger || e.productId || '';
    var amtIn = (e.amount != null ? e.amount : (e.loss != null ? e.loss : e.value));
    var amount = round2(Number(amtIn) > 0 ? Number(amtIn) : 0);
    var pol = null;
    for (var i = 0; i < (S.insurances || []).length; i++) {
      var p = S.insurances[i];
      if (p.status !== 'active') continue;
      var trig = (p.trigger || triggersOf(defOf(p.id) || { coverageType: p.coverageType, kind: p.kind }));
      if (trig.indexOf(kind) >= 0 || p.productId === kind || p.id === kind) { pol = p; break; }
    }
    if (!pol) return { ok: false, code: 'E_CLAIM', kind: kind, amount: amount };
    /* 理赔冷却：同一保单 30 天内只赔一次，避免无限刷保 */
    var day0 = (S.clock && S.clock.day) || 0;
    var cd = pol.claimCooldownDays == null ? (C().INS_CLAIM_COOLDOWN_DAYS || 30) : pol.claimCooldownDays;
    if (pol.lastClaimDay != null && day0 - pol.lastClaimDay < cd) {
      return { ok: false, code: 'E_COOLDOWN', kind: kind, amount: amount, lastClaimDay: pol.lastClaimDay, cooldownDays: cd };
    }
    pol.lastClaimDay = day0;
    var copay = pol.copay == null ? (C().INS_DEDUCT || 200) : pol.copay;
    var covered = Math.min(pol.coverage || 0, Math.max(0, amount - copay));
    var payout = round2(covered);
    var claim = {
      id: 'clm' + (++S.seq.claim), pid: pol.id, productId: pol.productId, kind: kind,
      day: (S.clock && S.clock.day) || 0, gross: amount, copay: round2(Math.min(copay, amount)),
      amount: payout, selfPaid: round2(Math.max(0, amount - payout)), status: 'paid',
      refId: e.refId || null
    };
    pol.claims = pol.claims || [];
    pol.claims.push(claim);
    pol.paid = round2((pol.paid || 0) + payout);
    if (payout > 0) {
      S.cash = round2((S.cash || 0) + payout);
      if (!S.stats) S.stats = {};
      S.stats.claims = round2((S.stats.claims || 0) + payout);
      MC.events.log(S, 'insurance', 'info', pol.name + ' 理赔到账 ' + payout + '（损失 ' + amount + '，自付 ' + claim.selfPaid + '）', payout, { refId: claim.id });
    }
    return { ok: true, code: 'OK', claim: claim, amount: payout, policy: pol };
  };

  /* 未投保冲击：健康 −15，且自担损失（默认 2000） */
  NS.shock = function (S, kind, opts) {
    /* 兼容 NS.shock(S, 'health_shock', {amount}) 与 NS.shock(S, {kind, amount}) */
    var o = opts || {};
    if (kind && typeof kind === 'object') { o = kind; kind = o.kind || o.trigger || ''; }
    var amt = round2(Number(o.amount) > 0 ? Number(o.amount) : (C().UNINSURED_SHOCK || 2000));
    var cov = NS.active(S).filter(function (p) { return (p.trigger || []).indexOf(kind) >= 0; });
    if (cov.length) return NS.claim(S, { kind: kind, amount: amt, refId: o.refId });
    if (!S.stats) S.stats = {};
    var loss = 0;
    for (var i = 0; i < products().length; i++) {
      if (products()[i].healthLossWhenUninsured) { loss = products()[i].healthLossWhenUninsured; break; }
    }
    S.stats.health = clamp(NS.health(S) - (loss || C().HEALTH_LOSS || 15), 0, 100);
    if (o.pay !== false) {
      S.cash = round2((S.cash || 0) - amt);
      S.stats.uninsuredShocks = round2((S.stats.uninsuredShocks || 0) + amt);
      MC.events.log(S, 'insurance', 'error', '未投保冲击 −' + amt + '（健康 ' + S.stats.health + '）', -amt);
    }
    return { ok: true, code: 'OK', uninsured: true, amount: o.pay === false ? 0 : -amt, shock: amt, health: S.stats.health };
  };

  /* 日检查：每 30 天扣月费；月费日 8% 概率健康冲击 */
  NS.tick = function (S, opts) {
    var o = opts || {};
    var out = { charged: 0, lapse: [], claims: [], day: (S.clock && S.clock.day) || 0 };
    if (!S) return out;
    var day = out.day;
    var due = o.force || (day > 0 && day % 30 === 0);
    if (!due) return out;
    var active = NS.active(S);
    for (var i = 0; i < active.length; i++) {
      var p = active[i];
      if (p.lastChargedDay === day) continue;
      var fee = round2(p.premium || 0);
      if (fee > (S.cash || 0) + EPS()) {
        p.status = 'lapsed';
        out.lapse.push(p.id);
        MC.events.log(S, 'insurance', 'warn', p.name + ' 因余额不足失效', 0, { refId: p.id });
        continue;
      }
      S.cash = round2(S.cash - fee);
      if (!S.ledger) S.ledger = {};
      S.ledger.insurance = round2((S.ledger.insurance || 0) + fee);
      p.paid = round2((p.paid || 0) + fee);
      p.lastChargedDay = day;
      p.lastCharged = fee;
      out.charged = round2(out.charged + fee);
    }
    if (MC.rng && MC.rng.chance(S, (C().HEALTH_SHOCK_P || 0.08))) {
      var hasHealth = NS.active(S).filter(function (x) { return (x.trigger || []).indexOf('health_shock') >= 0; });
      var r = hasHealth.length
        ? NS.claim(S, { kind: 'health_shock', amount: 1000 + MC.rng.int(S, 2000) })
        : NS.shock(S, 'health_shock');
      if (r && r.ok) out.claims.push(r.claim || { shock: r.shock });
    }
    return out;
  };

  NS.monthlyTick = function (S) { return NS.tick(S, { force: true }); };

  /* 汇总视图（UI 用） */
  NS.summary = function (S) {
    var active = NS.active(S);
    var monthly = 0, coverage = 0, paid = 0;
    for (var i = 0; i < active.length; i++) {
      monthly = round2(monthly + (active[i].premium || 0));
      coverage = round2(coverage + (active[i].coverage || 0));
      paid = round2(paid + (active[i].paid || 0));
    }
    return {
      count: active.length, monthlyPremium: monthly, totalCoverage: coverage, paidToDate: paid,
      health: NS.health(S), policies: (S.insurances || []).map(function (p) {
        return { id: p.id, name: p.name, status: p.status, premium: p.premium, coverage: p.coverage, copay: p.copay, claims: (p.claims || []).length };
      })
    };
  };

  root.MC.insurance = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
