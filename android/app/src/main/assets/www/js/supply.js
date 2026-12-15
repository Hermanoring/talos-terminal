/* MARGIN CALL · TALOS — 供应链（3 条链 / 13 个产品：产能·投入品·产销·毛利）
 * 数据来源：MCData.chains（3 条，含 products/inputs）+ MCData.products（13 条，baseCost/basePrice/elasticity）
 * 作用：影响关联公司 EPS 与关联商品（赤金/源石燃煤/合金/粮食）的供需与价格。
 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function DATA() { return root.MCData || {}; }

  /* 产品 → 可交易标的（供需落地到商品价格） */
  var PROD_TO_SYM = {
    'prd.gold': 'TLX.GLD', 'prd.grain': 'TLX.GRN', 'prd.alloy': 'TLX.ALY',
    'prd.coal': 'TLX.ENR', 'prd.originium': 'TLX.ENR', 'prd.power': 'TLX.ENR'
  };

  function products() { return (DATA().products || []); }
  function chainsDef() { return (DATA().chains || []); }

  function prodDef(id) {
    var p = products();
    for (var i = 0; i < p.length; i++) if (p[i].id === id) return p[i];
    return null;
  }

  /* 建局：生成初始供应链状态（产能按产品单价反比给规模） */
  NS.build = function (S) {
    S.supply = { chains: [], byProduct: {}, net: 0, lastDay: -1 };
    var list = chainsDef();
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var chain = {
        id: d.id, name: d.name, tier: d.tier, countries: (d.countries || []).slice(),
        products: (d.products || []).slice(), capacity: 0, utilisation: 0.85,
        output: 0, revenue: 0, cost: 0, margin: 0, status: 'ok', inventory: 0
      };
      for (var j = 0; j < chain.products.length; j++) {
        var pid = chain.products[j];
        var pd = prodDef(pid) || { id: pid, name: pid, baseCost: 100, basePrice: 120, elasticity: 1 };
        var cap = Math.max(10, Math.round(1200000 / Math.max(1, pd.basePrice)));
        var line = {
          id: pid, name: pd.name, chainId: chain.id,
          capacity: cap, util: 0.85, output: 0, demand: Math.round(cap * 0.9),
          price: pd.basePrice, basePrice: pd.basePrice, cost: pd.baseCost, baseCost: pd.baseCost,
          elasticity: pd.elasticity || 1, inv: Math.round(cap * 0.5),
          revenue: 0, unitCost: pd.baseCost, margin: 0.12, storageRate: pd.storageRatePerDay || 0.00008,
          inputs: (d.inputs && d.inputs[pid]) ? d.inputs[pid].slice() : []
        };
        S.supply.byProduct[pid] = line;
        chain.capacity += cap;
      }
      S.supply.chains.push(chain);
    }
    return S.supply;
  };

  function ensure(S) {
    if (!S.supply || !S.supply.chains || !S.supply.chains.length) NS.build(S);
    return S.supply;
  }

  NS.chains = function (S) {
    var s = ensure(S);
    return s.chains.map(function (c) {
      return {
        id: c.id, name: c.name, tier: c.tier, countries: c.countries.slice(),
        products: c.products.slice(), capacity: c.capacity, utilisation: round4(c.utilisation),
        output: c.output, revenue: round2(c.revenue), cost: round2(c.cost), margin: round4(c.margin),
        status: c.status, inventory: c.inventory,
        /* 口径：人工/维护按营收占比折算（mc-extract §供应链：人工 10%、维护 5%） */
        unitCost: {
          labour: round2(c.revenue * (C().SUPPLY_LABOR || 0.10)),
          maintenance: round2(c.revenue * (C().SUPPLY_MAINT || 0.05)),
          total: round2(c.cost)
        }
      };
    });
  };

  NS.detail = function (S, chainId) {
    var s = ensure(S);
    var c = null;
    for (var i = 0; i < s.chains.length; i++) if (s.chains[i].id === chainId) c = s.chains[i];
    if (!c) return null;
    return {
      id: c.id, name: c.name, tier: c.tier, utilisation: round4(c.utilisation), margin: round4(c.margin),
      status: c.status, output: c.output, revenue: round2(c.revenue), cost: round2(c.cost),
      lines: c.products.map(function (pid) {
        var l = s.byProduct[pid];
        return {
          id: pid, name: l.name, capacity: l.capacity, util: round4(l.util), output: l.output,
          demand: l.demand, inv: l.inv, price: round2(l.price), unitCost: round2(l.unitCost),
          margin: round4(l.margin), inputs: l.inputs.slice()
        };
      })
    };
  };

  function chainOf(S, chainId) {
    var s = ensure(S);
    for (var i = 0; i < s.chains.length; i++) if (s.chains[i].id === chainId) return s.chains[i];
    return null;
  }

  /* 建厂：扩产能（按产品线，成本从现金扣） */
  NS.plant = function (S, opts) {
    var o = opts || {};
    var s = ensure(S);
    var c = chainOf(S, o.chainId) || s.chains[0];
    if (!c) return { ok: false, code: 'E_SUPPLY' };
    var pid = o.productId || c.products[0];
    var line = s.byProduct[pid];
    if (!line) return { ok: false, code: 'E_SUPPLY' };
    var inc = Math.max(10, Math.round((o.capacity || line.capacity * 0.1)));
    var unit = prodDef(pid) || { baseCost: line.baseCost };
    var cost = round2(inc * unit.baseCost * 0.6);
    if (cost > (S.cash || 0)) return { ok: false, code: 'E_CASH', need: cost };
    S.cash = round2(S.cash - cost);
    line.capacity += inc;
    c.capacity += inc;
    S.ledger = S.ledger || {};
    S.ledger.supplyCost = round2((S.ledger.supplyCost || 0) + cost);
    MC.events.log(S, 'supply', 'info', c.name + ' 新增产能 ' + inc + ' ' + (prodDef(pid) || {}).unit + '（' + line.name + '）', -cost, { refId: c.id });
    return { ok: true, code: 'OK', chain: c.id, productId: pid, capacity: line.capacity, cost: cost };
  };

  NS.upgrade = function (S, chainId, opts) {
    var o = opts || {};
    var c = chainOf(S, chainId);
    if (!c) return { ok: false, code: 'E_SUPPLY' };
    var cost = round2(c.capacity * 0.0006);
    if (cost > (S.cash || 0)) return { ok: false, code: 'E_CASH', need: cost };
    S.cash = round2(S.cash - cost);
    for (var i = 0; i < c.products.length; i++) {
      var l = S.supply.byProduct[c.products[i]];
      if (l) l.capacity = Math.round(l.capacity * 1.05);
    }
    c.capacity = round2(c.capacity * 1.05);
    c.level = (c.level || 1) + 1;
    S.ledger = S.ledger || {};
    S.ledger.supplyCost = round2((S.ledger.supplyCost || 0) + cost);
    MC.events.log(S, 'supply', 'info', c.name + ' 升级至 Lv.' + c.level + '（产能 +5%）', -cost, { refId: c.id });
    return { ok: true, code: 'OK', chain: c.id, level: c.level, capacity: c.capacity, cost: cost };
  };

  NS.shutter = function (S, chainId) {
    var c = chainOf(S, chainId);
    if (!c) return { ok: false, code: 'E_SUPPLY' };
    if (c.status === 'shuttered') {
      c.status = 'ok';
      MC.events.log(S, 'supply', 'info', c.name + ' 复产', 0, { refId: c.id });
      return { ok: true, code: 'OK', chain: c.id, status: c.status };
    }
    c.status = 'shuttered';
    MC.events.log(S, 'supply', 'warn', c.name + ' 停产检修', 0, { refId: c.id });
    return { ok: true, code: 'OK', chain: c.id, status: c.status };
  };

  /* 日推进：产能 → 投入品 → 产销 → 毛利 → 公司 EPS / 商品价格 */
  NS.tick = function (S) {
    var s = ensure(S);
    if (!S) return { ready: 0, produced: 0, net: 0, suspends: [] };
    var day = (S.clock && S.clock.day) || 0;
    var out = { ready: 0, produced: 0, net: 0, suspends: [] };
    var i, j, k;
    var C0 = C();
    var labor = C0.SUPPLY_LABOR || 0.10;
    var maint = C0.SUPPLY_MAINT || 0.05;

    for (i = 0; i < s.chains.length; i++) {
      var c = s.chains[i];
      var chainRev = 0, chainCost = 0, chainOut = 0, chainInv = 0;
      for (j = 0; j < c.products.length; j++) {
        var l = s.byProduct[c.products[j]];
        if (!l) continue;
        if (c.status === 'shuttered') { l.output = 0; l.revenue = 0; l.cost = 0; l.margin = 0; continue; }
        /* 利用率推进（每 tick +0.0074，夹 0.45–0.98） */
        l.util = clamp(round4(l.util + (C0.SUPPLY_UTIL_STEP || 0.0074)), 0.45, 0.98);
        var want = Math.round(l.capacity * l.util);
        /* 投入品约束：每单位产出耗 0.5 单位投入品 */
        var maxByInput = want;
        for (k = 0; k < l.inputs.length; k++) {
          var inp = s.byProduct[l.inputs[k]];
          if (!inp) continue;
          var need = Math.ceil(want * 0.5);
          if (inp.inv <= 0) { maxByInput = 0; break; }
          maxByInput = Math.min(maxByInput, Math.floor(inp.inv / 0.5));
        }
        var outQty = Math.min(want, maxByInput);
        if (outQty < 0) outQty = 0;
        for (k = 0; k < l.inputs.length; k++) {
          var inp2 = s.byProduct[l.inputs[k]];
          if (!inp2) continue;
          inp2.inv = Math.max(0, inp2.inv - Math.ceil(outQty * 0.5));
        }
        /* 需求：基础需求 × 情绪/价格弹性 */
        var senti = MC.events ? MC.events.sentimentOf(S, PROD_TO_SYM[l.id] || '') : 0;
        var demand = Math.round(l.capacity * 0.9 * (1 + senti * 0.1));
        demand = Math.max(1, demand);
        /* 价格：向 basePrice 回归 + 供需缺口 + 随机波动 */
        var gap = (demand - outQty) / Math.max(1, outQty);
        var noise = MC.rng ? (MC.rng.norm(S) * 0.004) : 0;
        l.price = round2(clamp(l.price * (1 + gap * 0.02 * (l.elasticity || 1) + noise), l.basePrice * 0.5, l.basePrice * 2));
        /* 成本：基价 × 稀缺度 + 人工 + 维护 + 库存费 */
        var scarcity = clamp(1 - l.inv / Math.max(1, l.capacity * 6), 0, 0.6);
        l.unitCost = round2(l.baseCost * (1 + scarcity) * (1 + labor));
        var storage = round2(l.inv * l.price * (l.storageRate || 0.00008));
        l.revenue = round2(outQty * l.price);
        l.cost = round2(outQty * l.unitCost + storage + l.capacity * maint);
        l.margin = l.revenue > 0 ? round4((l.revenue - l.cost) / l.revenue) : 0;
        l.inv = Math.max(0, l.inv + outQty - demand);
        l.demand = demand;
        l.output = outQty;
        chainRev += l.revenue; chainCost += l.cost; chainOut += outQty; chainInv += l.inv;
        out.produced += outQty;
        if (outQty > 0) out.ready++;
      }
      c.revenue = round2(chainRev);
      c.cost = round2(chainCost);
      c.output = chainOut;
      c.inventory = chainInv;
      c.margin = chainRev > 0 ? round4((chainRev - chainCost) / chainRev) : 0;
      c.utilisation = clamp(round4(chainOut / Math.max(1, c.capacity)), 0, 1);
      if (c.status === 'shuttered') out.suspends.push(c.id);
    }

    /* 公司 EPS 受供应链毛利驱动（每 90 天财报结算时体现，这里做日度漂移） */
    for (i = 0; i < (S.companies || []).length; i++) {
      var co = S.companies[i];
      var sc = co.supplyChain || [];
      if (!sc.length) continue;
      var sum = 0, n = 0;
      for (j = 0; j < sc.length; j++) {
        var ln = s.byProduct[sc[j]];
        if (!ln) continue;
        sum += ln.margin; n++;
      }
      if (!n) continue;
      var m = sum / n;
      co.supplyMargin = round4(m);
      co.eps = round2(Math.max(0.01, (co.eps || 0) * (1 + (m - 0.12) * (C0.SUPPLY_EPS_ELAST || 0.05))));
    }

    /* 关联商品：供需缺口落到情绪 pending（次日行情消化） */
    if (MC.events) {
      for (var sym in PROD_TO_SYM) {
        if (!Object.prototype.hasOwnProperty.call(PROD_TO_SYM, sym)) continue;
        var pl = s.byProduct[sym];
        if (!pl) continue;
        var target = PROD_TO_SYM[sym];
        var dev = (pl.price / pl.basePrice - 1);
        var adj = clamp(dev * 0.1, -0.02, 0.02);
        if (Math.abs(adj) > 1e-6) {
          var v = S.sentiment && S.sentiment[target];
          if (v) v.pending = round4(clamp((v.pending || 0) + adj, -0.6, 0.6));
        }
      }
    }

    s.net = round2(out.produced);
    s.lastDay = day;
    return out;
  };

  /* 汇总（UI） */
  NS.summary = function (S) {
    var s = ensure(S);
    var rev = 0, cost = 0, outq = 0, inv = 0;
    for (var i = 0; i < s.chains.length; i++) { rev += s.chains[i].revenue; cost += s.chains[i].cost; outq += s.chains[i].output; inv += s.chains[i].inventory; }
    return {
      chains: s.chains.length, products: Object.keys(s.byProduct).length,
      revenue: round2(rev), cost: round2(cost), margin: rev > 0 ? round4((rev - cost) / rev) : 0,
      output: outq, inventory: inv,
      byChain: NS.chains(S)
    };
  };

  /* ============================================================
   * v0.3.0 · 运营设施（MC.ops）
   * 契约：docs/v0.3-guide.md §2.4
   * ============================================================ */
  var OPS = {};
  var OPS_MAX_PER_KIND = 5;
  var OPS_MAX_TOTAL = 12;

  function facDefs() { return (DATA().facilities || []); }
  function facDef(kind) {
    var list = facDefs();
    for (var i = 0; i < list.length; i++) if (list[i].kind === kind || list[i].id === kind) return list[i];
    return null;
  }
  function countryById(S, id) {
    var list = (S && S.countries) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function stabilityOf(S, countryId) {
    if (MC.company && MC.company.countryStability) return MC.company.countryStability(S, countryId);
    var c = countryById(S, countryId);
    if (!c) return 1;
    var risk = (c.risk != null) ? Number(c.risk) : 30;
    var infl = Number(c.inflation == null ? 2 : c.inflation);
    var target = Number(c.target == null ? 2 : c.target);
    return clamp(1.05 - risk / 200 - Math.abs(infl - target) * 0.01, 0.5, 1.05);
  }

  OPS.ensure = function (S) {
    if (!S) return S;
    if (!Array.isArray(S.facilities)) S.facilities = [];
    if (!S.stats) S.stats = {};
    if (S.stats.facilityIncome == null) S.stats.facilityIncome = 0;
    if (!S.seq) S.seq = { news: 0, order: 0, trade: 0, journal: 0, claim: 0, loan: 0, call: 0, facility: 0 };
    if (S.seq.facility == null) S.seq.facility = 0;
    return S;
  };
  OPS.stability = stabilityOf;

  OPS.kinds = function () {
    return facDefs().map(function (d) {
      return {
        kind: d.kind, name: d.name, desc: d.desc || '',
        baseCost: d.baseCost, baseUpkeep: d.baseUpkeep, baseYield: d.baseYield, maxLevel: d.maxLevel
      };
    });
  };

  function facIndex(S, id) {
    var list = (S && S.facilities) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
    return -1;
  }
  function facView(S, f) {
    var def = facDef(f.kind);
    var copy = {};
    for (var k in f) if (Object.prototype.hasOwnProperty.call(f, k)) copy[k] = f[k];
    copy.maxLevel = def ? def.maxLevel : (f.level || 1);
    copy.baseCost = def ? def.baseCost : 0;
    copy.baseYield = def ? def.baseYield : 0;
    copy.baseUpkeep = def ? def.baseUpkeep : 0;
    copy.stability = round4(stabilityOf(S, f.countryId));
    copy.upgradeCost = (def && (f.level || 1) < def.maxLevel) ? round2(def.baseCost * (f.level || 1)) : null;
    copy.sellValue = round2((def ? def.baseCost : 0) * (f.level || 1) * 0.6);
    return copy;
  }

  OPS.list = function (S) {
    OPS.ensure(S);
    return S.facilities.map(function (f) { return facView(S, f); });
  };

  function refreshFac(S, f, def) {
    def = def || facDef(f.kind);
    if (!def) return f;
    var lvl = Number(f.level) || 1;
    var st = stabilityOf(S, f.countryId);
    f.incomePerDay = round2(def.baseYield * lvl * (0.85 + 0.30 * st));
    f.upkeepPerDay = round2(def.baseUpkeep * lvl);
    return f;
  }

  OPS.summary = function (S) {
    OPS.ensure(S);
    var byKind = {};
    var defs = facDefs();
    for (var d = 0; d < defs.length; d++) byKind[defs[d].kind] = 0;
    var inc = 0, up = 0;
    for (var i = 0; i < S.facilities.length; i++) {
      var f = S.facilities[i];
      if (!f) continue;
      inc += Number(f.incomePerDay) || 0;
      up += Number(f.upkeepPerDay) || 0;
      byKind[f.kind] = (byKind[f.kind] || 0) + 1;
    }
    inc = round2(inc);
    up = round2(up);
    return {
      count: S.facilities.length,
      incomePerDay: inc,
      upkeepPerDay: up,
      netPerDay: round2(inc - up),
      byKind: byKind
    };
  };

  OPS.build = function (S, kind, countryId) {
    var def = facDef(kind);
    if (!def) return { ok: false, why: '未知设施类型' };
    OPS.ensure(S);
    var cid = countryId || ((S.countries && S.countries[0]) ? S.countries[0].id : null);
    var ctry = cid ? countryById(S, cid) : null;
    if (!ctry) return { ok: false, why: '未知国家' };
    var sameKind = 0;
    for (var i = 0; i < S.facilities.length; i++) if (S.facilities[i].kind === def.kind) sameKind++;
    if (sameKind >= OPS_MAX_PER_KIND) return { ok: false, why: '该类设施已达上限' };
    if (S.facilities.length >= OPS_MAX_TOTAL) return { ok: false, why: '设施总数已达上限' };
    var cost = round2(def.baseCost);
    if ((S.cash || 0) < cost - 1e-9) return { ok: false, why: '现金不足' };
    S.cash = round2((S.cash || 0) - cost);
    S.seq.facility = (S.seq.facility || 0) + 1;
    var lvl = 1;
    var fac = {
      id: 'fac' + S.seq.facility,
      kind: def.kind,
      name: def.name,
      countryId: cid,
      level: lvl,
      builtDay: (S.clock && S.clock.day) || 0,
      incomePerDay: 0,
      upkeepPerDay: 0
    };
    refreshFac(S, fac, def);
    S.facilities.push(fac);
    if (MC.events) MC.events.log(S, 'ops', 'info', '建成 ' + def.name + '（' + ctry.name + '）：花费 ' + cost + '，日净收入 ' + round2(fac.incomePerDay - fac.upkeepPerDay), -cost, { refId: fac.id });
    return { ok: true, why: null, id: fac.id, facility: fac, cost: cost, cash: S.cash };
  };

  OPS.upgrade = function (S, id) {
    OPS.ensure(S);
    var idx = facIndex(S, id);
    if (idx < 0) return { ok: false, why: '设施不存在' };
    var f = S.facilities[idx];
    var def = facDef(f.kind);
    if (!def) return { ok: false, why: '未知设施类型' };
    var lvl = Number(f.level) || 1;
    if (lvl >= def.maxLevel) return { ok: false, why: '设施已达最高等级' };
    var cost = round2(def.baseCost * lvl);
    if ((S.cash || 0) < cost - 1e-9) return { ok: false, why: '现金不足' };
    S.cash = round2((S.cash || 0) - cost);
    f.level = lvl + 1;
    refreshFac(S, f, def);
    if (MC.events) MC.events.log(S, 'ops', 'info', '升级 ' + f.name + ' 至 Lv.' + f.level + '：花费 ' + cost + '，日净收入 ' + round2(f.incomePerDay - f.upkeepPerDay), -cost, { refId: f.id });
    return { ok: true, why: null, id: f.id, facility: f, cost: cost, cash: S.cash };
  };

  OPS.sell = function (S, id) {
    OPS.ensure(S);
    var idx = facIndex(S, id);
    if (idx < 0) return { ok: false, why: '设施不存在' };
    var f = S.facilities[idx];
    var def = facDef(f.kind);
    var refund = round2((def ? def.baseCost : 0) * (Number(f.level) || 1) * 0.6);
    S.cash = round2((S.cash || 0) + refund);
    S.facilities.splice(idx, 1);
    if (MC.events) MC.events.log(S, 'ops', 'info', '出售 ' + f.name + '：返还 ' + refund, refund, { refId: f.id });
    return { ok: true, why: null, id: id, refund: refund, cash: S.cash };
  };

  /* 每日结算：写回每设施 incomePerDay/upkeepPerDay，现金 += income - upkeep，累计 stats.facilityIncome */
  OPS.tick = function (S) {
    OPS.ensure(S);
    if (!S.facilities.length) return { income: 0, upkeep: 0, net: 0, count: 0 };
    var inc = 0, up = 0;
    for (var i = 0; i < S.facilities.length; i++) {
      var f = S.facilities[i];
      if (!f) continue;
      refreshFac(S, f);
      inc += f.incomePerDay;
      up += f.upkeepPerDay;
    }
    inc = round2(inc);
    up = round2(up);
    var net = round2(inc - up);
    S.cash = round2((S.cash || 0) + net);
    S.stats.facilityIncome = round2((S.stats.facilityIncome || 0) + net);
    if (MC.events) {
      MC.events.log(S, 'ops', net >= 0 ? 'info' : 'warn', '设施日结：收入 ' + inc + '，维护 ' + up + '，净 ' + net + '（' + S.facilities.length + ' 处）', net, {});
    }
    return { income: inc, upkeep: up, net: net, count: S.facilities.length };
  };

  root.MC.ops = OPS;
  root.MC.supply = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
