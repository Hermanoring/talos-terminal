/* MARGIN CALL · TALOS — 引擎回归测试（纯 node，无浏览器 API、无第三方依赖）
 * 运行：node test/mc-engine.test.js     （最后一行必须是 ALL OK）
 * 分组 A–L 对应 docs/endfield-arch.md §9；断言只依赖引擎对外契约（window.MC / MCData）。
 */
'use strict';

require('../app/js/data.js');
['rng', 'hash', 'events', 'market', 'trade', 'finance', 'insurance', 'supply', 'score', 'engine']
  .forEach(function (f) { require('../app/js/' + f + '.js'); });

var MC = globalThis.MC;
var D = globalThis.MCData;

var pass = 0;
var fail = 0;
var failed = [];

function ok(cond, name, detail) {
  if (cond) { pass++; return true; }
  fail++;
  failed.push(name + (detail ? ' :: ' + detail : ''));
  console.log('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
  return false;
}
function group(t) { console.log('\n[' + t + ']'); }
function near(a, b, tol) { return Math.abs(a - b) <= tol; }
function fresh(seed) { return MC.newGame({ seed: seed == null ? 20261214 : seed }); }

/* ============================ A. 常量与数据 ============================ */
group('A. 常量与数据');
ok(Object.isFrozen(MC.CONST), 'A1 MC.CONST 冻结');
ok(MC.CONST.MAINT_PCT === 0.04, 'A1b MAINT_PCT=0.04', String(MC.CONST.MAINT_PCT));
ok(MC.CONST.CALL_WINDOW_HOURS === 6, 'A1c CALL_WINDOW_HOURS=6');
ok(MC.CONST.SELLOUT_HOURS === 3, 'A1d SELLOUT_HOURS=3');
ok(MC.CONST.FIN_SPREAD_PP === 2.8, 'A1e FIN_SPREAD_PP=2.8');
ok(MC.CONST.TAX_ST === 0.45 && MC.CONST.TAX_LT === 0.25, 'A1f TAX_ST/TAX_LT');
ok(MC.CONST.DIV_TAX === 0.20, 'A1g DIV_TAX=0.20');
ok(MC.CONST.TICK_PER_DAY === 1440, 'A1h TICK_PER_DAY=1440');
ok(MC.CONST.START_CASH === 100000, 'A1i START_CASH=100000');
ok(Object.isFrozen(D.instruments[0]), 'A2 MCData 深度冻结');
ok(D.countries.length === 5, 'A3a 5 国', String(D.countries.length));
ok(D.instruments.length >= 24, 'A3b >=24 标的', String(D.instruments.length));
ok(D.companies.length === 12, 'A3c 12 公司', String(D.companies.length));
ok(D.events.length >= 44, 'A3d >=44 事件模板', String(D.events.length));
ok(D.chains.length === 3, 'A3e 3 产业链');
ok(D.products.length >= 9, 'A3f >=9 商品');
ok(D.insurance.length >= 2, 'A3g >=2 保险产品');

(function refIntegrity() {
  var instBy = {};
  D.instruments.forEach(function (x) { instBy[x.sym] = x; });
  var coSym = {};
  D.companies.forEach(function (c) { coSym[c.sym] = c; });
  var badSym = D.companies.filter(function (c) { return !instBy[c.sym] || instBy[c.sym].kind !== 'stock'; });
  ok(badSym.length === 0, 'A4a 公司 sym 命中股票标的', JSON.stringify(badSym.map(function (x) { return x.sym; })));
  var badCo = D.instruments.filter(function (x) { return x.kind === 'stock' && x.companyId && !coSym[x.sym]; });
  ok(badCo.length === 0, 'A4b 股票 companyId 命中公司');
  var cids = {};
  D.countries.forEach(function (c) { cids[c.id] = 1; });
  var badC = D.instruments.filter(function (x) { return x.countryId && !cids[x.countryId]; });
  ok(badC.length === 0, 'A4c 标的 countryId 命中国家');
  var pids = {};
  D.products.forEach(function (p) { pids[p.id] = 1; });
  var dangling = [];
  D.chains.forEach(function (c) {
    (c.products || []).forEach(function (p) { if (!pids[p]) dangling.push(c.id + '>' + p); });
  });
  ok(dangling.length === 0, 'A4d 产业链产品无悬挂', dangling.join(','));
  var symSet = {};
  var dup = [];
  D.instruments.forEach(function (x) {
    if (symSet[x.sym]) dup.push(x.sym);
    symSet[x.sym] = 1;
  });
  ok(dup.length === 0, 'A5a sym 唯一', dup.join(','));
  var re = /^TLX\.[A-Z0-9]{2,6}$/;
  ok(D.instruments.every(function (x) { return re.test(x.sym); }), 'A5b sym 命名规范');
  ok(D.instruments.filter(function (x) { return x.kind === 'index'; }).every(function (x) { return x.tradeable === false; }), 'A6 指数不可交易');
  ok(D.meta.startCash === MC.CONST.START_CASH, 'A7 meta.startCash 与 CONST 一致');
  var codes = Object.keys(MC.errors || {});
  ok(codes.length >= 20 && codes.indexOf('E_MARGIN') >= 0 && codes.indexOf('E_NOSHORT') >= 0 && codes.indexOf('E_HASH') >= 0,
    'A8 错误码目录', String(codes.length));
})();

/* ============================ B. 开局与确定性 ============================ */
group('B. 开局与确定性');
(function b() {
  var S = fresh(1);
  ok(S.cash === 100000 && S.equity === 100000, 'B1 开局现金/净值 100000');
  ok(S.clock.day === 1, 'B1b clock.day===1', String(S.clock.day));
  ok(S.positions.length === 0 && S.orders.length === 0, 'B1c 开局无持仓无挂单');
  var j1 = JSON.stringify(fresh(1));
  var j2 = JSON.stringify(fresh(1));
  ok(j1 === j2, 'B2 同 seed 两次建局一致');
  ok(JSON.stringify(fresh(2)) !== j1, 'B2b 不同 seed 不同');

  fresh(99); for (var i = 0; i < 3; i++) MC.step();
  var snap1 = JSON.stringify(MC.save().state);
  fresh(99); for (var k = 0; k < 3; k++) MC.step();
  var snap2 = JSON.stringify(MC.save().state);
  ok(snap1 === snap2, 'B3 重放确定性（同 seed 同 3 步 → 状态逐字节相同）');

  var anchor0 = D.instruments[0].anchor;
  fresh(5); MC.state().cash = 1; fresh(5);
  ok(D.instruments[0].anchor === anchor0, 'B4 MCData 未被局面污染');

  var S5 = fresh(3);
  var d0 = S5.meta.playedDays || 0;
  MC.step(); MC.step();
  ok((S5.meta.playedDays || 0) === d0 + 2, 'B5 playedDays 每 step +1', String(S5.meta.playedDays));
  ok(MC.state() === S5, 'B5b state() 返回同一局面对象');
  var a1 = fresh(11).clock.day, a2 = fresh({ seed: 11 }).clock.day;
  ok(a1 === a2, 'B6 newGame(11) 与 newGame({seed:11}) 等价');
})();

/* ============================ C. RNG ============================ */
group('C. RNG');
(function c() {
  var S = fresh(42);
  var sum = 0, bad = 0;
  for (var i = 0; i < 10000; i++) {
    var v = MC.rng.next(S);
    if (!(v >= 0 && v < 1)) bad++;
    sum += v;
  }
  var mean = sum / 10000;
  ok(bad === 0, 'C1 next 值域 [0,1)');
  ok(mean > 0.47 && mean < 0.53, 'C1b next 均值', mean.toFixed(4));
  var S2 = fresh(42), s2 = 0;
  for (var j = 0; j < 10000; j++) { var x = MC.rng.norm(S2); s2 += x * x; }
  var sd = Math.sqrt(s2 / 10000);
  ok(sd > 0.9 && sd < 1.1, 'C2 norm 标准差≈1', sd.toFixed(4));
  var S3 = fresh(42);
  var golden = [0.35304147657, 0.838281146716, 0.202368327882, 0.667861481896, 0.251408232609];
  var hit = golden.every(function (g, idx) { return near(MC.rng.next(S3), g, 1e-9); });
  ok(hit, 'C3 同 seed golden 序列不变');
  ok(typeof MC.rng.next() === 'number', 'C3b 零参 MC.rng.next() 可用');
})();

/* ============================ D. 行情 ============================ */
group('D. 行情');
(function d() {
  var S = fresh(7);
  MC.step();
  var allPos = S.instruments.every(function (x) { return x.last > 0; });
  ok(allPos, 'D1 所有标的 last>0');
  var capBad = 0;
  S.instruments.forEach(function (x) {
    var prev = x.prevClose;
    for (var h = 0; h < x.hours.length; h++) {
      if (!(prev > 0)) continue;
      if (Math.abs(x.hours[h] / prev - 1) > 0.1001) capBad++;
      prev = x.hours[h];
    }
  });
  ok(capBad === 0, 'D2 单小时涨跌 ≤10%', String(capBad));
  var q = MC.market.quote(S, 'TLX.NEU');
  ok(q.bid <= q.ask && q.spread >= 0.01 && q.bid > 0, 'D3 盘口 bid<=ask 且 spread>=0.01');
  var dp = MC.market.depth(S, 'TLX.NEU', 60);
  ok(dp.bids.length <= 60 && dp.asks.length <= 60, 'D4a 盘口最多 60 档');
  ok(dp.bids[0].px < dp.asks[0].px, 'D4b 买一 < 卖一');
  ok(dp.bids.every(function (x, idx) { return idx === 0 || x.cum > dp.bids[idx - 1].cum; }), 'D4c cum 单调递增');
  var sum = S.cash;
  S.positions.forEach(function (p) { sum += p.qty * p.mark; });
  var eqNow = MC.finance.equity(S);
  ok(near(eqNow, Math.round(sum * 100) / 100, 0.01), 'D5 equity = cash + Σqty*mark', eqNow + ' vs ' + Math.round(sum * 100) / 100);
  var inst = MC.market.find(S, 'TLX.HBC');
  inst.haltProb = 1; inst.haltDays = 3;
  MC.market.tick(S);
  var haltedSeen = inst.halted === true;
  var last1 = inst.last;
  MC.market.tick(S);
  ok(haltedSeen && inst.halted === true && inst.last === last1, 'D6 停牌时 last 不变', 'halted=' + haltedSeen + ' last=' + last1 + '->' + inst.last);
  inst.haltDays = 1;
  inst.haltProb = 0; inst.halted = false;
  var h0 = MC.market.find(S, 'TLX.NEU').hist.length;
  MC.step();
  var h1 = MC.market.find(S, 'TLX.NEU').hist.length;
  ok(h1 > h0 && h1 <= 240, 'D7 hist 递增且 ≤240', h0 + '->' + h1);
})();

/* ============================ E. 交易 ============================ */
group('E. 交易');
(function e() {
  var S = fresh(7);
  var q = MC.market.quote(S, 'TLX.NEU');
  var r = MC.trade.place(S, { sym: 'TLX.NEU', side: 'buy', qty: 100, type: 'market' });
  ok(r.ok, 'E1 市价买入成功', r.code);
  var f = r.fills[0];
  ok(near(S.cash, 100000 - f.notional - f.commission, 0.02), 'E1b 现金减少 = 名义 + 佣金', String(S.cash));
  ok(S.positions.length === 1 && S.positions[0].qty === 100, 'E1c 持仓 1 笔 100 股');
  ok(Math.abs(f.px - q.ask) < 5, 'E1d 成交价贴近卖一');

  var S2 = fresh(7);
  MC.market.find(S2, 'TLX.NEU').canShort = false;
  var cash0 = S2.cash;
  var r2 = MC.trade.place(S2, { sym: 'TLX.NEU', side: 'sell', qty: 100, type: 'market' });
  ok(!r2.ok && r2.code === 'E_NOSHORT', 'E2 不可做空 → E_NOSHORT', r2.code);
  ok(S2.cash === cash0 && S2.positions.length === 0, 'E2b 拒单不改状态');

  var S3 = fresh(7);
  var q3 = MC.market.quote(S3, 'TLX.NEU');
  var lim = Math.round(q3.last * 0.97 * 100) / 100;
  var r3 = MC.trade.place(S3, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'limit', limit: lim });
  ok(r3.ok && r3.order.status === 'new', 'E3 限价单挂单成功', r3.code + '/' + (r3.order && r3.order.status));
  ok(S3.orders.length === 1, 'E3b orders 1 笔');
  ok(near(r3.order.frozenCash, 10 * lim, 0.02), 'E3c frozenCash = qty*limit', String(r3.order.frozenCash));
  ok(S3.cash === 100000, 'E3d 挂单不扣现金', String(S3.cash));

  var S4 = fresh(7);
  var q4 = MC.market.quote(S4, 'TLX.NEU');
  var buyLimit = Math.round(q4.ask * 1.02 * 100) / 100;
  MC.trade.place(S4, { sym: 'TLX.NEU', side: 'buy', qty: 200, type: 'limit', limit: buyLimit });
  var traded = S4.positions.reduce(function (a, p) { return a + Math.abs(p.qty); }, 0);
  if (!traded) { MC.step(); traded = S4.positions.reduce(function (a, p) { return a + Math.abs(p.qty); }, 0); }
  ok(traded > 0, 'E4 穿价限价单当日成交', String(traded));

  var S5 = fresh(7);
  var q5 = MC.market.quote(S5, 'TLX.NEU');
  var r5 = MC.trade.place(S5, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'limit', limit: Math.round(q5.last * 0.95 * 100) / 100 });
  var c5 = MC.trade.cancel(S5, r5.order.id);
  ok(c5.ok, 'E5 撤单成功');
  ok(S5.orders.length === 0 || S5.orders[0].status === 'cancelled', 'E5b orders 清空/已撤');
  ok(S5.cash === 100000, 'E5c 撤单后现金复原', String(S5.cash));

  var S6 = fresh(7);
  var pv = MC.trade.preview(S6, { sym: 'TLX.NEU', side: 'buy', qty: 100, type: 'market' });
  var r6 = MC.trade.place(S6, { sym: 'TLX.NEU', side: 'buy', qty: 100, type: 'market' });
  ok(near(pv.estNotional, r6.fills[0].notional, Math.abs(pv.estNotional) * 0.02 + 0.5), 'E6 preview 与成交偏差 ≤2%');

  var S7 = fresh(7);
  var q7 = MC.market.quote(S7, 'TLX.NEU');
  var r7 = MC.trade.place(S7, { sym: 'TLX.NEU', side: 'buy', qty: 5000, type: 'market' });
  ok(r7.ok, 'E7 大单成交', r7.code);
  ok(r7.fills[0].avgPx === undefined ? r7.order.avgFill > q7.ask : r7.fills[0].px > q7.ask, 'E7b 大单均价高于卖一（滑点）', String(r7.order.avgFill));
  var slip = (r7.fills[r7.fills.length - 1].slipBps != null ? r7.fills[r7.fills.length - 1].slipBps : 0);
  ok(slip > 0, 'E7c slipBps>0', String(slip));

  var S8 = fresh(7);
  var q8 = MC.market.quote(S8, 'TLX.NEU');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'limit', limit: Math.round(q8.last * 2 * 100) / 100 }).code === 'E_LIMIT_RANGE', 'E8 限价超区间 → E_LIMIT_RANGE');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: 0, type: 'market' }).code === 'E_QTY', 'E9a qty=0 → E_QTY');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: -5, type: 'market' }).code === 'E_QTY', 'E9b qty<0 → E_QTY');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: 1.5, type: 'market' }).code === 'E_QTY', 'E9c 股票小数手 → E_QTY');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: 10, lev: 0 }).code === 'E_LEV', 'E10a lev=0 → E_LEV');
  ok(MC.trade.place(S8, { sym: 'TLX.NEU', side: 'buy', qty: 10, lev: 21 }).code === 'E_LEV', 'E10b lev=21 → E_LEV');
  ok(MC.trade.place(S8, { sym: 'TLX.IDX', side: 'buy', qty: 1, type: 'market' }).code === 'E_NOTRADE', 'E11 指数拒单 → E_NOTRADE');
})();

/* ============================ F. 费用与税 ============================ */
group('F. 费用与税');
(function f() {
  var S = fresh(7);
  var r = MC.trade.place(S, { sym: 'TLX.NEU', side: 'buy', qty: 100, type: 'market' });
  ok(r.fills[0].commission === 0, 'F1a 股票佣金 0');
  var S2 = fresh(7);
  var rc = MC.trade.place(S2, { sym: 'TLX.GLD', side: 'buy', qty: 1, type: 'market' });
  ok(near(rc.fills[0].commission, rc.fills[0].notional * 0.0008, 0.01), 'F1b 商品佣金 0.08%', String(rc.fills[0].commission));
  var S3 = fresh(7);
  var rx = MC.trade.place(S3, { sym: 'TLX.QNT', side: 'buy', qty: 1, type: 'market' });
  ok(near(rx.fills[0].commission, rx.fills[0].notional * 0.0025, 0.01), 'F1c 加密佣金 0.25%', String(rx.fills[0].commission));

  function roundTrip(holdDays) {
    var G = fresh(7);
    MC.trade.place(G, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'market' });
    G.positions[0].openDay = G.clock.day - holdDays;
    var inst = MC.market.find(G, 'TLX.NEU');
    inst.last = Math.round(inst.last * 1.2 * 100) / 100;
    inst.bid = Math.round((inst.last - 0.01) * 100) / 100;
    inst.ask = Math.round((inst.last + 0.02) * 100) / 100;
    MC.trade.closePosition(G, 'TLX.NEU', 10);
    return G.closed[0];
  }
  var st = roundTrip(10);
  ok(st.term === 'st', 'F2a 持有 10 天 = 短期', st.term);
  ok(near(st.tax, st.gross * 0.45, 0.02), 'F2b 短期税 45%', String(st.tax));
  var lt = roundTrip(400);
  ok(lt.term === 'lt', 'F3a 持有 400 天 = 长期', lt.term);
  ok(near(lt.tax, lt.gross * 0.25, 0.02), 'F3b 长期税 25%', String(lt.tax));

  var L = fresh(7);
  MC.trade.place(L, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'market' });
  L.positions[0].openDay = L.clock.day - 10;
  var li = MC.market.find(L, 'TLX.NEU');
  li.last = Math.round(li.last * 0.8 * 100) / 100; li.bid = li.last - 0.01; li.ask = li.last + 0.02;
  MC.trade.closePosition(L, 'TLX.NEU', 10);
  ok(L.closed[0].tax === 0, 'F4a 亏损平仓不收税');
  var carry = MC.trade.lossCarry(L);
  ok(carry && carry.st && carry.st.length > 0, 'F4b 亏损计入结转', JSON.stringify(carry && carry.st));

  var S4 = fresh(7);
  var t0 = S4.stats.trades;
  MC.trade.place(S4, { sym: 'TLX.NEU', side: 'buy', qty: 10, type: 'market' });
  MC.trade.closePosition(S4, 'TLX.NEU', 10);
  ok(S4.stats.trades === t0 + 1, 'F5a stats.trades 递增', String(S4.stats.trades));
  ok(S4.stats.wins + S4.stats.losses <= S4.stats.trades, 'F5b wins+losses<=trades');
  ok(S4.closed.length >= 1, 'F5c closed[] 有记录');
})();

/* ============================ G. 保证金与强平 ============================ */
group('G. 保证金与强平');
(function g() {
  var S = fresh(7);
  MC.trade.place(S, { sym: 'TLX.QNT', side: 'buy', qty: 2, type: 'market' });
  var ms = MC.finance.marginSnapshot(S);
  var gross = 0;
  S.positions.forEach(function (p) { gross += Math.abs(p.qty * p.mark); });
  ok(near(ms.maintenance, gross * 0.04, 0.02), 'G1a maintenance = 总敞口×4%', ms.maintenance + ' vs ' + gross * 0.04);
  ok(near(ms.health, ms.equity / Math.max(1, ms.maintenance), 1e-4), 'G1b health = equity/maintenance', String(ms.health));

  var S2 = fresh(7);
  MC.trade.place(S2, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market' });
  var q2 = MC.market.find(S2, 'TLX.QNT');
  q2.last = 19260; q2.bid = 19259; q2.ask = 19261;
  var cm = MC.finance.checkMargin(S2);
  ok(cm.breach && cm.call && cm.call.status === 'open', 'G2a 触发追保通知');
  ok(cm.call.deficit > 0 && cm.call.required >= cm.call.maintenance, 'G2b 缺口与补仓目标量级正确', cm.call.deficit + '/' + cm.call.required);
  ok(cm.call.deadlineTick === S2.clock.tick + 360, 'G2c deadline = tick + 6 小时', String(cm.call.deadlineTick));
  var n = S2.risk.calls.length;
  MC.finance.checkMargin(S2);
  ok(S2.risk.calls.length === n, 'G3 同日不重复开通知');
  var dummies = [];
  for (var i = 0; i < 10; i++) dummies.push({ id: 'x' + i, status: 'cured', sold: [] });
  S2.risk.calls = dummies;
  S2.risk.call = null;
  S2.risk.lastCheckTick = 0;
  S2.clock.tick = 999999;
  MC.finance.checkMargin(S2);
  ok(S2.risk.calls.length <= 8, 'G4 通知队列上限 8', String(S2.risk.calls.length));

  var S5 = fresh(7);
  MC.trade.place(S5, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market' });
  var q5 = MC.market.find(S5, 'TLX.QNT');
  q5.last = 19260; q5.bid = 19259; q5.ask = 19261;
  S5.risk.call = null; S5.risk.lastCheckTick = 0;
  MC.finance.checkMargin(S5);
  var pos0 = S5.positions.reduce(function (a, p) { return a + Math.abs(p.qty); }, 0);
  S5.risk.call.deadlineTick = S5.clock.tick;
  var cash1 = S5.cash;
  var liq = MC.finance.liquidate(S5);
  ok(liq.ok, 'G5a 强平执行', liq.code);
  ok(S5.risk.calls[0].status === 'liquidated' || S5.risk.calls[0].status === 'expired', 'G5b 追保单已终结', S5.risk.calls[0].status);
  ok((S5.risk.calls[0].sold || []).length >= 1, 'G5c sold[] 有成交');
  var pos1 = S5.positions.reduce(function (a, p) { return a + Math.abs(p.qty); }, 0);
  ok(pos1 < pos0, 'G5d 持仓规模下降', pos0 + '->' + pos1);
  ok(S5.cash > cash1, 'G5e 平仓后现金增加', cash1 + '->' + S5.cash);

  var S6 = fresh(7);
  MC.trade.place(S6, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market' });
  var q6 = MC.market.find(S6, 'TLX.QNT');
  q6.last = 22000; q6.bid = 21999; q6.ask = 22001;
  S6.risk.call = null; S6.risk.lastCheckTick = 0;
  MC.finance.checkMargin(S6);
  S6.risk.call.deadlineTick = S6.clock.tick;
  MC.finance.liquidate(S6);
  var ms6 = MC.finance.marginSnapshot(S6);
  ok(ms6.health >= 1.25 || S6.positions.length === 0, 'G6 强平到位即停（health≥125% 或清空）', String(ms6.health));

  var S7 = fresh(7);
  MC.trade.place(S7, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market' });
  var q7 = MC.market.find(S7, 'TLX.QNT');
  q7.last = 19260; q7.bid = 19259; q7.ask = 19261;
  S7.risk.call = null; S7.risk.lastCheckTick = 0;
  MC.finance.checkMargin(S7);
  var need = S7.risk.call.deficit + 200;
  var rsv = MC.finance.resolveCall(S7, { action: 'topup', amount: need });
  ok(rsv.ok && rsv.cured === true && rsv.call.status === 'cured', 'G7a 补仓解除追保', rsv.code);
  ok(S7.cash === -114728.08 + need, 'G7b 补仓现金同步', String(S7.cash));

  var S8 = fresh(7);
  MC.trade.place(S8, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market' });
  var q8 = MC.market.find(S8, 'TLX.QNT');
  q8.last = 12000; q8.bid = 11999; q8.ask = 12001;
  S8.risk.call = null; S8.risk.lastCheckTick = 0;
  MC.finance.checkMargin(S8);
  S8.risk.call.deadlineTick = S8.clock.tick;
  MC.finance.liquidate(S8);
  ok(S8.risk.calls[0].status === 'expired' && S8.meta.flags.bankruptcy === true, 'G8 卖光仍不足 → expired + 破产标记');
})();

/* ============================ H. 计息/贷款/保险/供应链 ============================ */
group('H. 计息/贷款/保险/供应链');
(function h() {
  var S = fresh(7);
  MC.trade.place(S, { sym: 'TLX.QNT', side: 'buy', qty: 3, type: 'market' });
  var inst = MC.market.find(S, 'TLX.QNT');
  S.cash = -50000;
  MC.finance.marginSnapshot(S);
  var cash0 = S.cash;
  var before = S.ledger.interest;
  MC.finance.accrue(S);
  var apr = MC.finance.financingApr(S);
  var paid = S.ledger.interest - before;
  ok(near(paid, 50000 * apr / 100 / 365, 0.02), 'H1 负现金融资利息 = 负债×APR/365', paid + ' @' + apr);
  ok(near(S.cash, cash0 - paid, 0.02), 'H1b 利息从现金扣除');

  var S2 = fresh(7);
  S2.cash = 80000;
  var inc0 = S2.ledger.interestIncome;
  var c2 = S2.cash;
  MC.finance.accrue(S2);
  var rate = MC.finance.depositRate(S2);
  var got = S2.ledger.interestIncome - inc0;
  ok(near(got, c2 * rate / 100 / 365, 0.02), 'H3 正现金存款利息入账', got + ' @' + rate);

  var S3 = fresh(7);
  var L = MC.finance.loanOpen(S3, { amount: 5000 });
  ok(L.ok && L.loan.balance === 5000, 'H4a 贷款放款 5000', L.code);
  S3.cash = 0;
  S3.clock.day = 31; MC.finance.loanAccrue(S3);
  ok(S3.loans[0].dpd > 0 && S3.loans[0].stage === 2 && S3.loans[0].status === 'overdue', 'H4b 首期未还 dpd=30 且 stage2/overdue', S3.loans[0].dpd + '/' + S3.loans[0].stage + '/' + S3.loans[0].status);
  S3.clock.day = 61; MC.finance.loanAccrue(S3);
  ok(S3.loans[0].stage === 2, 'H4c 30 天逾期 stage=2', String(S3.loans[0].stage));
  S3.clock.day = 91; MC.finance.loanAccrue(S3);
  ok(S3.loans[0].stage === 3 && S3.loans[0].status === 'default', 'H4d 90 天逾期 stage=3 并违约', S3.loans[0].stage + '/' + S3.loans[0].status);

  var S4 = fresh(7);
  MC.insurance.buy(S4, 'med.basic');
  var cash4 = S4.cash;
  S4.clock.day = 30;
  var t30 = MC.insurance.tick(S4);
  ok(t30.charged === 80 && S4.cash === cash4 - 80, 'H5a 第 30 天扣保费 80', String(t30.charged));
  var cash5 = S4.cash;
  MC.insurance.tick(S4);
  ok(S4.cash === cash5, 'H5b 同日不重复扣费');

  var S5 = fresh(7);
  MC.insurance.buy(S5, 'med.basic');
  var cash6 = S5.cash;
  var cl = MC.insurance.claim(S5, { amount: 5000, kind: 'health_shock' });
  ok(cl.ok && cl.amount === 2000, 'H6a 投保理赔到账 2000', String(cl.amount));
  ok(near(S5.cash, cash6 + 2000, 0.02), 'H6b 现金增加 2000', String(S5.cash));
  var cl2 = MC.insurance.claim(S5, { amount: 5000, kind: 'health_shock' });
  ok(!cl2.ok && cl2.code === 'E_COOLDOWN', 'H6c 理赔冷却生效', cl2.code);
  var S6 = fresh(7);
  var sh = MC.insurance.shock(S6, 'health_shock', { amount: 2000 });
  ok(sh.uninsured === true && S6.cash === 98000 && S6.stats.health === 85, 'H6d 未投保冲击 −2000 且健康 −15', S6.cash + '/' + S6.stats.health);

  var S7 = fresh(7);
  for (var i = 0; i < 6; i++) MC.supply.tick(S7);
  var ch = MC.supply.chains(S7);
  ok(ch.length === 3, 'H7a 3 条产业链');
  ok(ch.every(function (c) { return c.utilisation >= 0 && c.utilisation <= 1.0001; }), 'H7b 链级 utilisation ∈[0,1]（投入品断供可到 0）', JSON.stringify(ch.map(function (c) { return c.utilisation; })));
  var pu = ch[0].products.map(function (id) { return S.supply.byProduct[id].util; });
  ok(pu.length > 0 && pu.every(function (u) { return u >= 0.45 && u <= 0.9801; }), 'H7b2 产品级 util ∈[0.45,0.98]', JSON.stringify(pu));
  ok(ch.some(function (c) { return c.unitCost && near(c.unitCost.labour, c.revenue * 0.10, 0.02); }), 'H7c 人工成本 = 营收 10%');
  ok(ch.every(function (c) { return c.revenue >= 0 && c.cost >= 0; }), 'H7d 产销为正');
})();

/* ============================ I. 事件与宏观 ============================ */
group('I. 事件与宏观');
(function i() {
  var S = fresh(7);
  var cal = MC.events.calendar(S, 30);
  ok(cal && cal.items && cal.items.length > 0, 'I1a 日历非空', String(cal && cal.items && cal.items.length));
  ok(cal.items.every(function (x, idx) { return idx === 0 || x.day >= cal.items[idx - 1].day; }), 'I1b 日历按 day 升序');
  ok(cal.items.some(function (x) { return x.kind === 'company'; }) && cal.items.some(function (x) { return x.kind === 'macro'; }), 'I1c 日历含公司/宏观事件', JSON.stringify([...new Set(cal.items.map(function (x) { return x.kind; }))]));

  var S2 = fresh(7);
  var c0 = S2.countries[0];
  var rate0 = c0.policyRate;
  MC.events.centralBankMeeting(S2, c0.id, { force: true });
  ok(Math.abs(c0.policyRate - rate0) <= 0.5 + 1e-9 && c0.policyRate >= 0 && c0.policyRate <= 20, 'I2 央行会议调幅 ≤0.5pp', rate0 + '->' + c0.policyRate);

  var S3 = fresh(7);
  var n = MC.events.spawn(S3, 'ev.macro.rate.up.sm', {});
  ok(n && n.kind === 'macro' && n.impact && n.impact.key === 'rate', 'I3a 宏观看涨利率新闻生成', JSON.stringify(n && n.impact));
  ok(n.scope && n.scope.type === 'country', 'I3b news.scope 为对象');
  ok(S3.sentiment && typeof S3.sentiment === 'object', 'I3c 情绪表已建立');

  var S4 = fresh(7);
  var n4 = MC.events.spawn(S4, 'ev.macro.rate.up.sm', {});
  var m0 = n4.magnitude;
  for (var k = 0; k < 5; k++) MC.events.decay(S4);
  ok(near(n4.magnitude, m0 * Math.pow(0.8, 5), 0.01), 'I4 新闻 5 天衰减至 0.8^5', m0 + '->' + n4.magnitude);

  var S5 = fresh(7);
  var ru = MC.events.rumor(S5, { sym: 'TLX.NEU' });
  ok(ru && ru.rumor && ru.rumor.settleDay >= S5.clock.day, 'I5a 传闻带结算日');
  S5.clock.day = ru.rumor.settleDay;
  MC.events.settleRumors(S5);
  ok(ru.rumor.settled === true && ru.rumor.settleDay === S5.clock.day && typeof ru.rumor.wasTrue === 'boolean', 'I5b 传闻到期结算', JSON.stringify(ru.rumor) + ' day=' + S5.clock.day);

  var S6 = fresh(7);
  var kinds = {}, dirs = { up: 0, down: 0 };
  for (var j = 0; j < 150; j++) {
    var e = MC.events.random(S6);
    if (!e) continue;
    kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    if ((e.sentiment || 0) > 0) dirs.up++;
    else if ((e.sentiment || 0) < 0) dirs.down++;
  }
  ok(Object.keys(kinds).length >= 3, 'I6a 事件种类多样', JSON.stringify(kinds));
  ok(dirs.down > 0 && dirs.up > 0, 'I6b 正负情绪事件都能抽中（非单向）', JSON.stringify(dirs));
})();

/* ============================ J. 评分 ============================ */
group('J. 评分');
(function j() {
  var S = fresh(7);
  var sc = MC.score.update(S);
  ok(sc && typeof sc.value === 'number' && sc.value >= 0 && sc.value <= 1, 'J1 value ∈[0,1]', String(sc.value));
  var comps = sc.components;
  ok(comps && ['netWorth', 'ret', 'drawdown', 'winRate', 'execution'].every(function (k) { return comps[k] >= 0 && comps[k] <= 1; }),
    'J2 components 五项 ∈[0,1]', JSON.stringify(comps));
  var w = MC.score.WEIGHTS;
  var recalc = comps.netWorth * w.netWorth + comps.ret * w.ret + comps.drawdown * w.drawdown + comps.winRate * w.winRate + comps.execution * w.execution;
  ok(near(recalc, sc.value, 0.002), 'J3 加权公式可复算', recalc.toFixed(4) + ' vs ' + sc.value);
  ok(MC.score.tierOf(0).name === 'Pariah', 'J4a tierOf(0)=Pariah');
  ok(MC.score.tierOf(12).name === 'Discredited', 'J4b tierOf(12)=Discredited');
  ok(MC.score.tierOf(86).name === 'Renowned', 'J4c tierOf(86)=Renowned');
  ok(MC.score.tierOf(100).name === 'Renowned', 'J4d tierOf(100)=Renowned');
  ok(MC.score.tierOf(0).title.length > 0, 'J4e 中文称号保留');
  var h0 = (S.score && S.score.history || []).length;
  MC.score.update(S);
  var h1 = (S.score && S.score.history || []).length;
  ok(h1 === h0, 'J5 同日重复评分不重复记历史', h0 + '->' + h1);
  var sv = MC.step();
  ok(sv.ok && MC.state().score && MC.state().score.value >= 0, 'J6 step 后评分写回 S.score');
  ok(S.stats.trend.length >= 1, 'J6b 评分曲线有记录');
})();

/* ============================ K. 存档 ============================ */
group('K. 存档');
(function k() {
  var S = fresh(7);
  MC.step(); MC.step();
  var sv = MC.save('slot1');
  ok(sv.ok && sv.slot === 'slot1', 'K1a save(slot) 成功', sv.code);
  var slots = MC.slots();
  ok(slots.slot1 && slots.slot1.exists === true, 'K1b slots() 可见 slot1');
  ok(slots.slot1.bytes > 1000, 'K1c 存档体积合理', String(slots.slot1.bytes));
  var before = JSON.stringify(sv.state);
  var L = MC.load('slot1');
  ok(L.ok, 'K2a load(slot) 成功', L.code);
  ok(JSON.stringify(MC.save().state) === before, 'K2b 存档往返逐字节一致');
  MC.step();
  ok(MC.state().clock.day === sv.savedDay + 1, 'K2c 读档后继续推进', String(MC.state().clock.day));

  var bad = JSON.parse(JSON.stringify(sv));
  bad.sha256 = 'deadbeef';
  var r = MC.load(JSON.stringify(bad));
  ok(!r.ok && r.code === 'E_HASH', 'K3 篡改 sha256 → E_HASH', r.code);
  ok(MC.load('nope') && MC.load('nope').code === 'E_NOSLOT', 'K4 不存在的槽 → E_NOSLOT');
  ok(sv.v === MC.CONST.VERSION && sv.savedDay > 0, 'K5 存档头含版本与日期');
  ok(typeof MC.slots === 'function' && typeof MC.deleteSlot === 'function', 'K6 槽管理 API 齐备');
})();

/* ============================ L. 综合与日循环 ============================ */
group('L. 综合与日循环');
(function l() {
  var S = fresh(7);
  var day0 = S.clock.day;
  for (var i = 0; i < 5; i++) {
    var r = MC.step();
    if (!r.ok) { ok(false, 'L1 step 第 ' + i + ' 次失败', r.code); return; }
  }
  ok(S.clock.day === day0 + 5, 'L1 5 次 step → day+5', String(S.clock.day));
  ok(isFinite(S.equity) && S.equity > 0, 'L2 净值有限且为正', String(S.equity));
  ok(S.journal.length > 0, 'L3 journal 有记录（唯一写入口 MC.events.push）');
  var e = MC.events.push(S, { kind: 'test', level: 'info', text: '断言写入' });
  ok(e && e.id && S.journal[S.journal.length - 1].text === '断言写入', 'L3b MC.events.push 可写 journal');
  ok(S.news.length > 0, 'L4 新闻流非空', String(S.news.length));
  ok(S.countryHistory.length > 0 || S.countries.length === 5, 'L5 宏观快照已建立');
  var orders0 = S.orders.length;
  for (var j = 0; j < 3; j++) MC.step();
  ok(S.orders.length <= Math.max(orders0, 60), 'L6 挂单队列受控');
  ok(MC.CONST.TICK_PER_DAY === 1440 && S.clock.hour === MC.CONST.START_HOUR, 'L7 收盘回到开市小时', String(S.clock.hour));
})();

/* ==================== M. 契约补丁（qa 反馈） ==================== */
group('M. 契约补丁');
(function m() {
  ok(MC.CONST.APP_VERSION === '0.4.0', 'M1 CONST.APP_VERSION=0.4.0（v0.4.0 版本升级等价替换）', String(MC.CONST.APP_VERSION));
  ok(MC.VERSION === '0.1.0-exp' && MC.CONST.VERSION === MC.VERSION, 'M2 MC.VERSION 别名同源（存档命名空间仍 0.1.0-exp）', MC.VERSION + '/' + MC.CONST.VERSION);
  ok(MC.APP_VERSION === '0.4.0' && MC.CONST.APP_VERSION === '0.4.0' && MC.VERSION === '0.1.0-exp', 'M2b MC.APP_VERSION=0.4.0 且 CONST.VERSION/VERSION 保持 0.1.0-exp（存档空间不变；v0.3.0 版本升级等价替换）', MC.APP_VERSION + '/' + MC.VERSION);

  var S = fresh(11);
  var idx = MC.market.find(S, 'TLX.IDX');
  var q = MC.market.quote(S, 'TLX.IDX');
  var pv = MC.trade.preview(S, { sym: 'TLX.IDX', qty: 100, lev: 2 });
  ok(pv.maxLev === 1, 'M3a preview.maxLev 来自标的上限（指数 1×）', String(pv.maxLev));
  ok(pv.warn.some(function (w) { return w.indexOf('上限') >= 0; }), 'M3b 超上限杠杆给出 warn', JSON.stringify(pv.warn));
  ok(pv.execPx === q.ask, 'M3c 市价买入 execPx=对手价 ask', pv.execPx + ' vs ' + q.ask);
  ok(pv.estNotional === Math.round(100 * pv.estPx * 100) / 100, 'M4a estNotional === qty*estPx（样例 100×2）', pv.estNotional + '/' + (100 * pv.estPx));
  ok(pv.marginRequired === Math.round(pv.estNotional / pv.lev * 100) / 100, 'M4b marginRequired === estNotional/lev', pv.marginRequired + '/' + (pv.estNotional / pv.lev));
  /* v0.2：报价来自真实 LOB（指数锚 1000、tick 0.01、spread 4bps → ask 由盘口决定）。
   * 用当次 quote.ask 自洽推导期望值，保留 qa 样例公式（qty×ask×mult / lev）不变。 */
  var expNotional = Math.round(100 * q.ask * 1 * 100) / 100;
  var expMargin = Math.round(expNotional / 2 * 100) / 100;
  ok(pv.estNotional === expNotional && pv.marginRequired === expMargin, 'M4c qa 样例数值可由当次 ask 复算（qty×ask/lev）', pv.estNotional + '/' + pv.marginRequired + ' ask=' + q.ask);

  var g = MC.trade.preview(S, { sym: 'TLX.GLD', qty: 2, lev: 8 });
  var gq = MC.market.quote(S, 'TLX.GLD');
  ok(g.estNotional === Math.round(2 * g.estPx * 10 * 100) / 100, 'M5a 乘数标的 notional 含 ×10 合约乘数', g.estNotional + '/' + (2 * g.estPx * 10));
  ok(g.marginRequired === Math.round(g.estNotional / 8 * 100) / 100, 'M5b 乘数标的 marginRequired=estNotional/lev', g.marginRequired + '/' + (g.estNotional / 8));
  ok(g.maxLev === 8, 'M5c 商品上限 8×', String(g.maxLev));

  var big = MC.trade.preview(S, { sym: 'TLX.GLD', qty: 1000, lev: 8 });
  var ord = MC.trade.place(S, { sym: 'TLX.GLD', side: 'buy', qty: 1000, lev: 8 });
  ok(ord.ok === false && ord.code === 'E_MARGIN' && ord.required === big.marginRequired, 'M6 下单校验与 preview 保证金同源', ord.code + ' ' + ord.required + '/' + big.marginRequired);

  var P = fresh(11);
  MC.trade.place(P, { sym: 'TLX.GLD', side: 'buy', qty: 2, lev: 8 });
  var pos = P.positions[0];
  ok(pos && pos.mult === 10, 'M7 持仓记录合约乘数', pos && pos.mult);
  if (!pos) return;
  ok(MC.finance.netValue(P) === Math.round(pos.qty * pos.mark * 10 * 100) / 100, 'M8 乘数持仓净值口径一致', MC.finance.netValue(P) + '/' + (pos.qty * pos.mark * 10));
})();

/* ============== N. 存档分槽（J6b 回归：刷新后 slots 仍可见） ============== */
group('N. 存档分槽');
(function n() {
  function FakeStore() {
    var m = {};
    return {
      get length() { return Object.keys(m).length; },
      key: function (i) { return Object.keys(m)[i] || null; },
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; }
    };
  }
  var had = globalThis.localStorage;
  var store = FakeStore();
  globalThis.localStorage = store;
  try {
    var S = MC.newGame({ seed: 424242 });
    S.clock.day = 37; S.cash = 12345.67;
    var sv = MC.save(S, 'slot1');
    ok(sv.ok === true && store.getItem('mc.talos.0.1.0-exp.slot1') != null, 'N1 save 写入 localStorage（键含版本前缀）', String(store.length));
    var list0 = MC.slots();
    ok(list0.slot1 && list0.slot1.exists === true, 'N2 内存态 slots 可见 slot1');

    MC.__clearSlotCache();  /* 模拟刷新：内存槽全清，localStorage 保留 */
    var list1 = MC.slots();
    ok(list1.slot1 && list1.slot1.exists === true && list1.slot1.day === 37, 'N3 清空内存槽后 slots() 仍从 localStorage 读到 slot1', JSON.stringify(list1.slot1));

    store.setItem('mc.other.key', '{"x":1}');
    var list2 = MC.slots();
    ok(!list2['other'] && !list2['mc.other.key'] && Object.keys(list2).length === 1, 'N4 非本版本/无关键不计入 slots（前缀过滤）', JSON.stringify(Object.keys(list2)));

    var ld = MC.load('slot1');
    ok(ld.ok === true && MC.state().clock.day === 37 && Math.abs(MC.state().cash - 12345.67) < 1e-9, 'N5 load("slot1") 经 localStorage 恢复日期/现金', ld.ok + ' day=' + MC.state().clock.day + ' cash=' + MC.state().cash);

    store.setItem('mc.talos.0.1.0-exp.slot2', JSON.stringify({ v: '0.1.0-exp', savedDay: 99, savedTick: 12, seed: 1, equity: 1000, state: { state: 1 } }));
    var list3 = MC.slots();
    ok(list3.slot2 && list3.slot2.day === 99 && list3.slot1 && Object.keys(list3).length === 2, 'N6 localStorage 中其他槽一并列出（含已恢复的 slot1）', JSON.stringify(Object.keys(list3)));
    MC.__clearSlotCache();
    var list4 = MC.slots();
    ok(list4.slot1 && list4.slot2, 'N7 重复清理后两槽仍可见', JSON.stringify(Object.keys(list4)));
  } finally {
    if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had;
  }
})();

/* ==================== O. LOB 限价订单簿 ==================== */
group('O. LOB 限价订单簿');
(function o() {
  function r2(x) { return Math.round(x * 100) / 100; }
  function r4(x) { return Math.round(x * 10000) / 10000; }

  var S = fresh(7);
  var b = MC.market.book(S, 'TLX.NEU');
  ok(b && b.bids.length === 30 && b.asks.length === 30, 'O1 book 默认每边 30 档（共 60 档）', b && (b.bids.length + '/' + b.asks.length));
  var desc = true, asc = true, i;
  for (i = 1; i < b.bids.length; i++) if (!(b.bids[i].px < b.bids[i - 1].px)) desc = false;
  for (i = 1; i < b.asks.length; i++) if (!(b.asks[i].px > b.asks[i - 1].px)) asc = false;
  ok(desc, 'O2 bids 价格严格降序');
  ok(asc, 'O3 asks 价格严格升序');
  ok(b.bestBid === b.bids[0].px && b.bestAsk === b.asks[0].px && b.bestBid < b.bestAsk, 'O4 bestBid/bestAsk 与档位一致且不交叉', b.bestBid + '/' + b.bestAsk);
  var cumOk = true, sumOk = true;
  [b.bids, b.asks].forEach(function (side) {
    var run = 0;
    side.forEach(function (l) {
      run = r4(run + l.qty);
      if (Math.abs(run - l.cum) > 1e-6) cumOk = false;
      var os = 0;
      l.orders.forEach(function (o2) { os += o2.qty; });
      if (Math.abs(r4(os) - l.qty) > 1e-6) sumOk = false;
    });
  });
  ok(cumOk, 'O5 cum 为档位量累计');
  ok(sumOk, 'O6 档位 qty 等于档内 orders qty 之和');
  var lo = b.bids[0].orders[0];
  ok(lo && lo.id && lo.side === 'buy' && lo.px === b.bids[0].px && lo.qty > 0 && lo.owner === 'book' && typeof lo.tick === 'number' && typeof lo.ts === 'number' && lo.own === false, 'O7 档内订单字段完整 {id,side,px,qty,owner,tick,ts,own}');
  var snap = MC.market.bookSnapshot(S, 'TLX.NEU', 5);
  ok(snap && snap.bids.length === 5 && snap.bids[0][0] === b.bids[0].px && snap.bids[0][1] === b.bids[0].qty && snap.asks[0][0] === b.asks[0].px && snap.asks[0][1] === b.asks[0].qty && snap.bids[0].length === 2, 'O8 bookSnapshot 与 book 前 5 档一致（[[px,qty]]）');
  ok(snap.imbalance === b.imbalance && snap.imb === b.imbalance && Math.abs(b.imbalance - 0.5) < 1e-9, 'O9 失衡 imbalance 一致（平衡盘 0.5）', String(b.imbalance));
  var d = MC.market.depth(S, 'TLX.NEU');
  ok(d && d.bids.length === 30 && d.asks.length === 30 && d.bids[0].px === b.bids[0].px && typeof d.bids[0].cum === 'number' && d.bids[0].orders === undefined, 'O10 depth 旧接口映射真实 LOB（无 orders）');
  ok(b.mid === r2((b.bestBid + b.bestAsk) / 2) && b.spread === r2(b.bestAsk - b.bestBid), 'O11 mid/spread 推导正确');

  var S2 = fresh(7);
  var bi = MC.market.book(S2, 'TLX.IDX');
  var px = r2(bi.bestAsk - bi.tick);
  var r = MC.market.placeLimit(S2, { sym: 'TLX.IDX', side: 'buy', qty: 100, px: px, owner: 'tester' });
  ok(r.ok && r.resting && r.filled === 0 && !!r.id && r.px === px, 'O12 盘内限价买单挂入簿（resting，filled 0）', r.id + '@' + r.px);
  var b1 = MC.market.book(S2, 'TLX.IDX', 5);
  ok(b1.bestBid === px && b1.bids[0].orders[b1.bids[0].orders.length - 1].id === r.id && b1.bids[0].orders[b1.bids[0].orders.length - 1].owner === 'tester', 'O13 挂单成为最优买档并带 owner');
  var r2b = MC.market.placeLimit(S2, { sym: 'TLX.IDX', side: 'buy', qty: 150, px: px, owner: 'tester2' });
  var b2 = MC.market.book(S2, 'TLX.IDX', 3);
  var ids = b2.bids[0].orders.map(function (x) { return x.id; });
  ok(r2b.ok && ids.indexOf(r.id) >= 0 && ids.indexOf(r2b.id) > ids.indexOf(r.id), 'O14 同价挂单按时间先后排队（FIFO）');
  var m = MC.market.placeMarket(S2, { sym: 'TLX.IDX', side: 'sell', qty: 120, owner: 'tester3' });
  ok(m.ok && m.filled === 120 && m.remaining === 0 && m.fills.length === 2 && m.fills[0].qty === 100 && m.fills[0].px === px && Math.abs(m.avgPx - px) < 1e-9, 'O15 市价卖单按 FIFO 吃两笔同价单（100+20），均价=该价', JSON.stringify({ avg: m.avgPx, f: m.fills.length }));
  ok(m.fills[0].maker === 'tester' && m.fills[1].maker === 'tester2' && Math.abs(m.fills[1].qty - 20) < 1e-9, 'O16 首笔吃完 100 后第二笔部分成交 20');
  var b3 = MC.market.book(S2, 'TLX.IDX', 3);
  var left = b3.bids[0].orders[0];
  ok(left && left.id === r2b.id && left.qty === 130, 'O17 部分成交后剩余 130 留在簿中', left && left.qty);
  var r3 = MC.market.placeLimit(S2, { sym: 'TLX.IDX', side: 'sell', qty: 40, px: r2(bi.bestAsk + bi.tick), owner: 'tester4' });
  var c1 = MC.market.cancelOrder(S2, r3.id);
  var inBook = false;
  b3 = MC.market.book(S2, 'TLX.IDX', 10);
  b3.bids.concat(b3.asks).forEach(function (l) { l.orders.forEach(function (x) { if (x.id === r3.id) inBook = true; }); });
  ok(c1.ok && c1.code === 'OK' && !inBook, 'O18 cancelOrder 撤单后订单从簿中移除');
  ok(MC.market.cancelOrder(S2, r3.id).ok === false, 'O19 重复撤单返回 ok:false');

  var S3 = fresh(7);
  MC.market.placeLimit(S3, { sym: 'TLX.NEU', side: 'buy', qty: 20, px: 41.17, owner: 'p1' });
  MC.market.placeLimit(S3, { sym: 'TLX.NEU', side: 'buy', qty: 20, px: 41.18, owner: 'p2' });
  var bp = MC.market.book(S3, 'TLX.NEU', 4);
  ok(bp.bids[0].px === 41.19 && bp.bids[1].px === 41.18 && bp.bids[2].px === 41.17, 'O20 限价挂单后买档仍降序（价格优先排序）');
  var mp = MC.market.placeMarket(S3, { sym: 'TLX.NEU', side: 'sell', qty: 660, owner: 'seller' });
  var mi1 = -1, mi2 = -1;
  mp.fills.forEach(function (f, i2) {
    if (f.maker === 'p2' && mi2 < 0) mi2 = i2;
    if (f.maker === 'p1' && mi1 < 0) mi1 = i2;
  });
  ok(mp.filled === 660 && mi2 >= 0 && mi1 > mi2, 'O21 价格优先：41.18 的 p2 先于 41.17 的 p1 成交', JSON.stringify({ mi1: mi1, mi2: mi2 }));
  var expCost = 0;
  mp.fills.forEach(function (f) { expCost += f.px * f.qty; });
  ok(mp.avgPx === r2(expCost / mp.filled), 'O22 穿档均价=成交量加权（round2）', mp.avgPx + '/' + r2(expCost / mp.filled));
  var lf = mp.fills[mp.fills.length - 1];
  ok(lf.px === 41.17 && lf.qty === 10 && lf.maker === 'p1', 'O23 最后一档 41.17 部分成交 10 股（p1）');

  var S4 = fresh(7);
  var b4 = MC.market.book(S4, 'TLX.IDX', 10);
  var l0 = b4.asks[0], l1 = b4.asks[1];
  var half1 = Math.floor(l1.qty / 2);
  var qtyM = l0.qty + half1;
  var expM = l0.px * l0.qty + l1.px * half1;
  var m4 = MC.market.placeMarket(S4, { sym: 'TLX.IDX', side: 'buy', qty: qtyM, owner: 'buyer' });
  ok(m4.ok && m4.filled === qtyM && m4.remaining === 0 && m4.fills.length >= 2, 'O24 市价买单穿 2 档成交', m4.filled + '/' + qtyM);
  ok(m4.fills[0].px === l0.px && m4.fills[0].qty === l0.qty && m4.fills[1].px === l1.px && m4.fills[1].qty === half1, 'O25 市价单先吃最优档再吃次档');
  ok(m4.avgPx === r2(expM / qtyM), 'O26 市价穿档 avgPx=Σ(px·qty)/成交量', m4.avgPx + '/' + r2(expM / qtyM));
  ok(MC.market.find(S4, 'TLX.IDX').last === l1.px, 'O27 last 更新为最后一笔成交价');

  var S5 = fresh(7);
  var avail = 0;
  MC.market.book(S5, 'TLX.ARS', 60).asks.forEach(function (l) { avail += l.qty; });
  avail = r4(avail);
  var huge = MC.market.placeMarket(S5, { sym: 'TLX.ARS', side: 'buy', qty: avail * 2 + 1000, owner: 'whale' });
  ok(huge.ok && huge.remaining > 0 && Math.abs(huge.filled - avail) < 1e-6, 'O28 市价单不足时部分成交、剩余撤销', huge.filled + '/' + avail);
  var restInBook = false;
  MC.market.book(S5, 'TLX.ARS', 60).asks.concat(MC.market.book(S5, 'TLX.ARS', 60).bids).forEach(function (l) {
    l.orders.forEach(function (x) { if (x.id === huge.id) restInBook = true; });
  });
  ok(!restInBook, 'O29 市价单剩余不挂簿');

  var S6 = fresh(7);
  ok(MC.market.placeLimit(S6, { sym: 'NOPE', side: 'buy', qty: 1, px: 10 }).ok === false, 'O30 非法标的返回 ok:false');
  ok(MC.market.placeLimit(S6, { sym: 'TLX.NEU', side: 'x', qty: 1, px: 10 }).ok === false, 'O31 非法方向返回 ok:false');
  ok(MC.market.placeLimit(S6, { sym: 'TLX.NEU', side: 'buy', qty: 0, px: 40 }).ok === false, 'O32 非法数量返回 ok:false');
  ok(MC.market.placeLimit(S6, { sym: 'TLX.NEU', side: 'buy', qty: 1, px: -5 }).ok === false, 'O33 非法价格返回 ok:false');

  var S7 = fresh(77);
  var pr = MC.trade.place(S7, { sym: 'TLX.NEU', side: 'buy', type: 'limit', qty: 100, limit: 40, lev: 1 });
  ok(pr.ok === true && !!pr.bookId, 'O34 玩家限价单经 trade.place 进入 LOB（bookId）', String(pr.bookId));
  var b7 = MC.market.book(S7, 'TLX.NEU', 60);
  var entry = null;
  b7.bids.forEach(function (l) { l.orders.forEach(function (x) { if (x.owner === 'player' && x.id === pr.bookId) entry = { px: l.px, own: x.own }; }); });
  ok(entry && entry.px === 40 && entry.own === true, 'O35 账簿中玩家订单 owner=player 且 own=true');
  var c7 = MC.market.cancelOrder(S7, S7.orders[S7.orders.length - 1].id);
  var stillP = false;
  MC.market.book(S7, 'TLX.NEU', 60).bids.forEach(function (l) { l.orders.forEach(function (x) { if (x.owner === 'player') stillP = true; }); });
  ok(c7.ok === true && !stillP && S7.orders[S7.orders.length - 1].status === 'cancelled', 'O36 撤单同步撤销 S.orders 与账簿');

  var S8 = fresh(7);
  MC.tickMinute(30);
  var bad = 0, counted = 0;
  Object.keys(S8.lob).forEach(function (sym) {
    var bb = MC.market.book(S8, sym, 60);
    if (!bb) return;
    counted++;
    var k;
    for (k = 1; k < bb.bids.length; k++) if (!(bb.bids[k].px < bb.bids[k - 1].px)) bad++;
    for (k = 1; k < bb.asks.length; k++) if (!(bb.asks[k].px > bb.asks[k - 1].px)) bad++;
    if (bb.bestBid && bb.bestAsk && !(bb.bestBid < bb.bestAsk)) bad++;
    if (bb.bids.length && bb.asks.length && bb.spread !== r2(bb.bestAsk - bb.bestBid)) bad++;
  });
  ok(bad === 0 && counted === S8.instruments.length, 'O37 模拟 30 分钟后全标的盘口仍有序、不交叉', counted + ' 标的');
})();

/* ==================== P. 交易驱动主体与 flow ==================== */
group('P. 交易驱动主体与 flow');
(function p() {
  function r4(x) { return Math.round(x * 10000) / 10000; }
  var S = fresh(7);
  var mo = MC.market.microOf(S);
  ok(mo.mmSpreadBps === 60 && mo.mmInvCap === 2000 && Array.isArray(mo.informedSkill) && Array.isArray(mo.instQty) && mo.noiseRate === 0.5, 'P1 microOf 默认参数完整（含兜底）');
  var dm = D.micro;
  if (dm && typeof dm === 'object') {
    ok(mo.mmSpreadBps === (dm.mmSpreadBps != null ? dm.mmSpreadBps : 60), 'P2a microOf 读取 MCData.micro 覆盖', String(mo.mmSpreadBps));
  } else {
    ok(true, 'P2a MCData.micro 未提供时使用默认值兜底');
  }
  var S2 = fresh(7);
  S2.settings.micro = { noiseRate: 0.123 };
  ok(MC.market.microOf(S2).noiseRate === 0.123, 'P2b S.settings.micro 可覆盖主体参数');

  var S3 = fresh(7);
  S3.settings.micro = { noiseRate: 0, momRate: 0, conRate: 0, infRate: 0, instTrigger: 0, mmSpreadBps: 300 };
  var inst = MC.market.find(S3, 'TLX.NEU');
  MC.tickMinute(1);
  var last01 = inst.last, tape01 = MC.market.tape(S3, 'TLX.NEU', 200).length;
  var f01 = S3.flow['TLX.NEU'];
  var f0 = { net: f01.net, b: f01.buyVol, s: f01.sellVol };
  MC.tickMinute(9);
  var kBefore = MC.market.kline(S3, 'TLX.NEU', '1m', 1);
  kBefore = kBefore.length ? kBefore[kBefore.length - 1] : null;
  var f12 = S3.flow['TLX.NEU'];
  ok(inst.last === last01 && MC.market.tape(S3, 'TLX.NEU', 200).length === tape01, 'P3 无成交时 last 不变、tape 不增（last 只由成交更新）', 'last=' + inst.last);
  ok(f12.net === f0.net && f12.buyVol === f0.b && f12.sellVol === f0.s, 'P4 无成交时 flow 主动买卖量不变');
  ok(kBefore && kBefore.t === 9 && kBefore.v === 0, 'P5 无成交时 1m K 线量为 0');

  var mr = MC.market.placeMarket(S3, { sym: 'TLX.NEU', side: 'buy', qty: 5, owner: 'tester' });
  ok(mr.ok && mr.filled === 5 && inst.last !== last01, 'P6 零主体期市价单仍可穿簿成交并更新 last');
  ok(MC.market.tape(S3, 'TLX.NEU', 200).length === tape01 + 1, 'P7 成交写入 tape');
  MC.tickMinute(1);
  var kAfterArr = MC.market.kline(S3, 'TLX.NEU', '1m', 3);
  var kAfter = null;
  kAfterArr.forEach(function (x) { if (x.t === 10) kAfter = x; });
  ok(kAfter && Math.abs(kAfter.v - 5) < 1e-6, 'P8 外部成交计入当分钟 1m K 线成交量', kAfter && (kAfter.t + ':' + kAfter.v));
  var fNow = S3.flow['TLX.NEU'];
  ok(fNow && fNow.buyVol >= 5 && Math.abs(fNow.net - r4(fNow.buyVol - fNow.sellVol)) < 1e-6, 'P9 主动买入记入 flow（buyVol/net=买-卖）');

  var S4 = fresh(7);
  MC.tickMinute(5);
  var ag = S4.agents['TLX.NEU'];
  ok(ag && ag.mm && ag.informed && ag.momentum && ag.contrarian && ag.noise && ag.inst && typeof ag.informed.skill === 'number' && ag.informed.skill >= 0.3 && ag.informed.skill <= 0.9, 'P10 S.agents 为每标的初始化主体状态与知情 skill');
  ok(S4.agentBook && typeof S4.agentBook === 'object' && Object.keys(S4.agentBook).length >= 1, 'P11 S.agentBook 记录主体净持仓', Object.keys(S4.agentBook || {}).join(','));

  var S5 = fresh(7);
  MC.tickMinute(3);
  var mmFound = false;
  var b5 = MC.market.book(S5, 'TLX.NEU', 30);
  b5.bids.concat(b5.asks).forEach(function (l) { l.orders.forEach(function (x) { if (x.owner === 'mm') mmFound = true; }); });
  ok(mmFound, 'P12 做市商报价以 owner=mm 挂入 LOB');

  var S6 = fresh(7);
  MC.tickMinute(120);
  var tape = MC.market.tape(S6, 'TLX.NEU', 200);
  var makerSet = {};
  Object.keys(S6.tape).forEach(function (sym) {
    (S6.tape[sym] || []).forEach(function (t) { makerSet[t.maker] = (makerSet[t.maker] || 0) + 1; });
  });
  ok(tape.length > 0 && makerSet.mm > 0, 'P13 主体参与成交并写入 tape（做市商 maker 标记）', JSON.stringify(makerSet));
  var hasAgentAvail = false;
  Object.keys(S6.agentBook || {}).forEach(function (owner) {
    Object.keys(S6.agentBook[owner]).forEach(function (sym) { if (Math.abs(S6.agentBook[owner][sym]) > 0) hasAgentAvail = true; });
  });
  ok(hasAgentAvail, 'P14 主体交易形成净持仓（agentBook 非零）');
  var fl = S6.flow['TLX.NEU'];
  ok(fl && typeof fl.net === 'number' && typeof fl.buyVol === 'number' && typeof fl.sellVol === 'number' && Array.isArray(fl.buf) && fl.buf.length <= 70, 'P15 S.flow 记录主动买卖量与窗口缓冲', fl && fl.buf.length);
  ok(Math.abs(fl.net - r4(fl.buyVol - fl.sellVol)) < 1e-6, 'P16 flow.net === round4(buyVol - sellVol)', fl.net + '/' + r4(fl.buyVol - fl.sellVol));
  ok(fl.buf.every(function (x) { return typeof x.t === 'number' && (x.s === 1 || x.s === -1) && x.q > 0; }), 'P17 flow.buf 条目 {t,s,q} 合法');

  var S7 = fresh(77);
  MC.tickMinute(40);
  var fl7 = S7.flow['TLX.NEU'];
  var b7 = MC.market.book(S7, 'TLX.NEU', 30);
  var imbSum = 0, imbB = 0, imbA = 0;
  b7.bids.forEach(function (l) { imbB += l.qty; });
  b7.asks.forEach(function (l) { imbA += l.qty; });
  if (imbB + imbA > 0) imbSum = r4(imbB / (imbB + imbA));
  ok(fl7 && typeof fl7.net === 'number' && b7.imbalance === imbSum, 'P18 盘口失衡 imbalance=Σbid/(Σbid+Σask)', b7.imbalance + '/' + imbSum);
})();

/* ==================== Q. 分钟时钟 / K 线 / tape / step / 迁移 ==================== */
group('Q. 分钟时钟 / K 线 / tape / step / 迁移');
(function q() {
  function r2(x) { return Math.round(x * 100) / 100; }
  function near(a, b, tol) { return Math.abs(a - b) <= tol; }
  function verifyAgg(S, sym, size, tf) {
    var mb = MC.market.kline(S, sym, '1m', 999);
    var ab = MC.market.kline(S, sym, tf, 999);
    if (!ab.length) return false;
    for (var i = 0; i < ab.length; i++) {
      var b = ab[i];
      var sub = mb.filter(function (x) { return x.t >= b.t && x.t < b.t + size; });
      if (!sub.length) continue;
      var o = sub[0].o, c = sub[sub.length - 1].c, h = -Infinity, l = Infinity, v = 0, amt = 0;
      sub.forEach(function (x) { if (x.h > h) h = x.h; if (x.l < l) l = x.l; v += x.v; amt += x.amt; });
      if (!near(b.o, o, 1e-9) || !near(b.h, h, 1e-9) || !near(b.l, l, 1e-9) || !near(b.c, c, 1e-9)) return false;
      if (!near(b.v, v, 1e-4 * Math.max(1, v))) return false;
      if (!near(b.amt, amt, 0.05 + 1e-6)) return false;
    }
    return true;
  }

  var S = fresh(7);
  ok(S.clock.tick === 0 && S.clock.day === 1 && S.clock.hour === 9 && S.clock.minute === 0, 'Q1 新局时钟 tick=0 / day=1 / 09:00');
  var r1 = MC.tickMinute(1);
  ok(r1 && r1.ok === true && r1.ticks === 1 && r1.tick === 1 && r1.day === 1, 'Q2 tickMinute(1) 返回 {ok,ticks,tick,day}');
  ok(S.clock.tick === 1 && S.clock.hour === 9 && S.clock.minute === 1, 'Q3 时钟推进 1 分钟（09:01）');
  MC.tickMinute(59);
  ok(S.clock.tick === 60 && S.clock.hour === 10 && S.clock.minute === 0, 'Q4 60 分钟后到 10:00');
  var r0 = MC.tickMinute(0);
  ok(r0.ok === true && r0.ticks === 0 && S.clock.tick === 60, 'Q5 tickMinute(0) 空操作安全');
  MC.tickMinute(5);
  var k1 = MC.market.kline(S, 'TLX.NEU', '1m', 999);
  ok(k1.length === 65 && k1[0].t === 0 && k1[k1.length - 1].t === 64, 'Q6 tickMinute(65) 生成 65 根 1m K 线', k1.length);
  var tfs = ['1m', '5m', '15m', '1h', '1D'];
  var tfOk = true, tAsc = true;
  tfs.forEach(function (tf) {
    var arr = MC.market.kline(S, 'TLX.NEU', tf, 999);
    if (!arr.length) tfOk = false;
    for (var i = 1; i < arr.length; i++) if (!(arr[i].t > arr[i - 1].t)) tAsc = false;
    for (var j = 0; j < arr.length; j++) {
      var x = arr[j];
      if (!(x.h >= Math.max(x.o, x.c) - 1e-9) || !(x.l <= Math.min(x.o, x.c) + 1e-9) || x.v < 0 || x.h < x.l) tfOk = false;
    }
  });
  ok(tfOk, 'Q7 各周期 K 线 OHLCV 内部自洽（h>=o,c；l<=o,c；v>=0）');
  ok(tAsc, 'Q8 各周期 K 线时间升序');
  ok(verifyAgg(S, 'TLX.NEU', 5, '5m'), 'Q9 5m K 线与 1m 聚合守恒（OHLCV/amt）');
  ok(verifyAgg(S, 'TLX.NEU', 15, '15m'), 'Q10 15m K 线与 1m 聚合守恒');
  ok(verifyAgg(S, 'TLX.NEU', 60, '1h'), 'Q11 1h K 线与 1m 聚合守恒');
  ok(verifyAgg(S, 'TLX.NEU', 1440, '1D'), 'Q12 1D K 线与 1m 聚合守恒');

  var tape = MC.market.tape(S, 'TLX.NEU', 200);
  var tapeOrder = true, tapeFields = true;
  for (var ti = 0; ti < tape.length; ti++) {
    var e = tape[ti];
    if (!(e.px > 0) || !(e.qty > 0) || (e.side !== 'buy' && e.side !== 'sell') || typeof e.ts !== 'number' || typeof e.tick !== 'number') tapeFields = false;
    if (ti > 0 && e.ts > tape[ti - 1].ts) tapeOrder = false;
  }
  ok(tape.length > 0 && tape.length <= 200 && tapeFields, 'Q13 tape 条目字段完整 {px,qty,side,ts,tick}', tape.length);
  ok(tapeOrder, 'Q14 tape 最新在前（ts 非增）');
  ok(MC.market.tape(S, 'TLX.NEU', 5).length === 5 && MC.market.tape(S, 'TLX.NEU').length <= 40 && MC.market.tape(S, 'TLX.NEU', 999).length <= 200, 'Q15 tape limit 生效且上限 200');
  ok(MC.market.tape(S, 'NOPE', 10).length === 0, 'Q16 tape 未知标的返回空数组');

  var S2 = fresh(7);
  MC.tickMinute(260);
  var k1c = MC.market.kline(S2, 'TLX.NEU', '1m', 999);
  ok(k1c.length === 240 && k1c[0].t === 20 && k1c[k1c.length - 1].t === 259, 'Q17 1m K 线 cap 240 且滑动窗口正确', k1c.length + ':' + k1c[0].t + '-' + k1c[k1c.length - 1].t);
  var allCap = true;
  tfs.forEach(function (tf) { if (MC.market.kline(S2, 'TLX.NEU', tf, 999).length > 240) allCap = false; });
  ok(allCap, 'Q18 各周期 K 线均不超过 240 根');
  var lim = MC.market.kline(S2, 'TLX.NEU', '1m', 5);
  ok(lim.length === 5 && lim[0].t < lim[4].t && lim[4].t === 259, 'Q19 kline limit 取最近 n 根并保持升序');
  ok(MC.market.kline(S2, 'TLX.NEU', '2m', 5).tf === '1m' && MC.market.kline(S2, 'TLX.NEU', '1m', 0).length === 0, 'Q20 未知周期回退 1m；limit 0 返回空');

  var S3 = fresh(7);
  var sr = MC.step();
  ok(sr && sr.ok === true && sr.day === 2 && S3.clock.day === 2 && S3.clock.tick === 1440, 'Q21 MC.step() 推进一日（day 2、tick 1440）', String(S3.clock.tick));
  ok(S3.clock.hour === 9 && S3.clock.minute === 0, 'Q22 step 后时钟回到开市小时 09:00');
  ok(sr.market && sr.market.hours === 24 && sr.market.moved >= 0 && sr.market.halted >= 0, 'Q23 step 返回旧 P1 结构 {moved,halted,hours}');
  ok(typeof sr.equity === 'number' && typeof sr.cash === 'number' && typeof sr.positions === 'number' && typeof sr.orders === 'number' && typeof sr.news === 'number' && !!sr.score && typeof sr.score === 'object', 'Q24 step 返回旧日终字段（equity/cash/positions/orders/news/score）');
  var tapeDay = MC.market.tape(S3, 'TLX.NEU', 999);
  ok(tapeDay.length === 200, 'Q25 一日后 tape 上限 200', tapeDay.length);
  var sr2 = MC.step();
  ok(sr2.day === 3 && S3.clock.day === 3 && S3.clock.tick === 2880, 'Q26 连续 step 日推进（day 3、tick 2880）');

  var S4 = fresh(7);
  delete S4.lob; delete S4.kline; delete S4.tape; delete S4.flow; delete S4.agents; delete S4.agentBook;
  S4.orders.push({ id: 'legacy1', sym: 'TLX.NEU', side: 'buy', type: 'limit', qty: 3, limit: 40, filled: 0, status: 'new', day: S4.clock.day, bookId: null });
  S4.orders.push({ id: 'legacy2', sym: 'TLX.NEU', side: 'buy', type: 'limit', qty: 3, limit: 40, filled: 3, status: 'filled', day: S4.clock.day, bookId: null });
  var mr = MC.migrate(S4);
  ok(typeof MC.migrate === 'function' && mr === S4 && !!S4.lob && !!S4.kline && !!S4.tape && !!S4.flow && !!S4.agents, 'Q27 migrate 补齐 lob/kline/tape/flow/agents 并返回原对象');
  var bm = MC.market.book(S4, 'TLX.NEU', 60);
  var hasL = false, hasFilled = false;
  bm.bids.forEach(function (l) { l.orders.forEach(function (x) { if (x.owner === 'player' && x.id === 'legacy1') hasL = true; if (x.id === 'legacy2') hasFilled = true; }); });
  ok(hasL && S4.orders[0].bookId === 'legacy1', 'Q28 migrate 将旧未成交限价单放入 LOB 并回填 bookId');
  ok(!hasFilled, 'Q29 旧已成交订单不重复入簿');
  MC.migrate(S4);
  var cntLegacy = 0;
  MC.market.book(S4, 'TLX.NEU', 60).bids.forEach(function (l) { l.orders.forEach(function (x) { if (x.id === 'legacy1') cntLegacy++; }); });
  ok(cntLegacy === 1, 'Q30 migrate 幂等（重复迁移不重复挂单）');
  var rm = MC.tickMinute(5);
  ok(rm.ok === true && S4.clock.tick === 5 && S4.clock.day === 1, 'Q31 migrate 后 tickMinute 正常运行');
})();

/* ==================== R. 追保 / 强平窗口（分钟口径） ==================== */
group('R. 追保 / 强平窗口（分钟口径）');
(function r() {
  function hasMarginJournal(S, level, word) {
    return S.journal.some(function (j) { return j.kind === 'margin' && j.level === level && String(j.text).indexOf(word) >= 0; });
  }
  var S = fresh(7);
  S.cash = 500000;
  var pr = MC.trade.place(S, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market', lev: 4 });
  ok(pr.ok === true && S.positions.length === 1, 'R1 构造高杠杆持仓成功');
  S.cash -= 10000000;
  var r1 = MC.tickMinute(60);
  var call = S.risk.call;
  ok(r1.ok === true && !!call && call.status === 'open' && call.tick === 60 && call.deadlineTick === 420 && (call.deadlineTick - call.tick) === 360, 'R2 第 60 分钟开追保 call，窗口=360 分钟', call && (call.tick + '→' + call.deadlineTick));
  ok(r1.margin && r1.margin.breach === true && r1.margin.opened === true, 'R3 tickMinute 返回 margin.breach/opened');
  ok(hasMarginJournal(S, 'error', '追保通知'), 'R4 journal 记录追保通知（margin/error）');
  var r2 = MC.tickMinute(360);
  ok(S.clock.tick === 420 && !r2.liquidation && S.risk.call && S.risk.call.status === 'open' && S.risk.liquidations === 0, 'R5 tick=420 到期但仍在 3h 宽限内不强平', String(S.clock.tick));
  var r3 = MC.tickMinute(179);
  ok(S.clock.tick === 599 && !r3.liquidation && S.risk.call && S.risk.call.status === 'open', 'R6 tick=599（到期+179 分钟）仍未强平', String(S.clock.tick));
  var r4 = MC.tickMinute(1);
  ok(S.clock.tick === 600 && !!r4.liquidation && S.risk.liquidations === 1, 'R7 tick=600（到期+180 分钟）触发强平', String(S.clock.tick));
  ok(S.clock.tick - 60 === 540 && 540 === 360 + 180, 'R8 开 call→强平 tick 差=540=360+180');
  var lastCall = (S.risk.calls || [])[S.risk.calls.length - 1];
  ok(lastCall && lastCall.tick === 60 && lastCall.deadlineTick === 420 && lastCall.closedTick === 600 && (lastCall.status === 'liquidated' || lastCall.status === 'expired') && Array.isArray(lastCall.sold) && lastCall.sold.length === 1, 'R9 risk.call 归档：deadline 420 / closedTick 600 / sold 1 笔', lastCall && lastCall.status);
  ok(S.risk.call === null, 'R10 强平后 risk.call 清空');
  ok(hasMarginJournal(S, 'warn', '强平卖出'), 'R11 journal 记录强平卖出（margin/warn）');
  ok(hasMarginJournal(S, 'error', '强平未足额') || hasMarginJournal(S, 'info', '强平完成'), 'R12 journal 记录强平结果（未足额/完成）');

  var S2 = fresh(7);
  S2.cash = 500000;
  MC.trade.place(S2, { sym: 'TLX.QNT', side: 'buy', qty: 5, type: 'market', lev: 4 });
  S2.cash -= 10000000;
  MC.tickMinute(60);
  ok(S2.risk.call && S2.risk.call.status === 'open', 'R13 复核场景：tick 60 开 call');
  S2.cash = 2000000;
  var rc = MC.tickMinute(60);
  ok(S2.risk.call === null && rc.margin && rc.margin.breach === false && S2.risk.liquidations === 0 && S2.positions.length === 1 && hasMarginJournal(S2, 'info', '追保解除'), 'R14 追保期内补足现金→call cured 且不强平');
  var lc2 = (S2.risk.calls || [])[S2.risk.calls.length - 1];
  ok(lc2 && lc2.status === 'cured', 'R15 cured call 归档 status=cured');
})();

/* ==================== S. 确定性与性能基准 ==================== */
group('S. 确定性与性能基准');
(function s() {
  function snap(S) {
    var o = {};
    S.instruments.forEach(function (ins) {
      var q = MC.market.quote(S, ins.sym);
      var b = MC.market.book(S, ins.sym, 3);
      var k = MC.market.kline(S, ins.sym, '1m', 3);
      var t = MC.market.tape(S, ins.sym, 5);
      var f = S.flow[ins.sym];
      o[ins.sym] = [
        q.last, q.bid, q.ask, q.volume,
        b.bids.map(function (l) { return [l.px, l.qty]; }),
        b.asks.map(function (l) { return [l.px, l.qty]; }),
        k.map(function (x) { return [x.t, x.o, x.h, x.l, x.c, x.v, x.amt]; }),
        t,
        f ? [f.net, f.buyVol, f.sellVol] : null,
        S.agentBook
      ];
    });
    return JSON.stringify(o);
  }
  var Sa = fresh(99);
  MC.tickMinute(200);
  var sa = snap(Sa);
  var Sb = fresh(99);
  MC.tickMinute(200);
  var sb = snap(Sb);
  ok(sa === sb, 'S1 确定性：同种子 200 分钟后报价/盘口/1m K 线/tape/flow/agentBook 完全一致', sa.length + '/' + sb.length);

  function bench(seed) {
    fresh(seed);
    var t0 = Date.now();
    MC.tickMinute(1440);
    return Date.now() - t0;
  }
  var b1 = bench(20261214);
  var b2 = bench(20261214);
  var best = Math.min(b1, b2);
  console.log('  [perf] 1440 tick: run1=' + b1 + 'ms run2=' + b2 + 'ms best=' + best + 'ms');
  ok(best <= 200, 'S2 性能：1440 tick ≤ 200ms', 'best=' + best + 'ms (run1=' + b1 + ', run2=' + b2 + ')');
})();

/* ============== T. 盘口空簿补单回归（P1：小时边界空簿锚点越界/交叉） ============== */
group('T. 盘口空簿补单回归（P1）');
(function t() {
  function r2(x) { return Math.round(x * 100) / 100; }

  /* T1：双边空簿（tick=0 清零，tick=1 为小时边界）→ 以 last 为锚两侧铺档 */
  var S1 = fresh(7);
  var sym1 = 'TLX.QNT';
  var inst1 = MC.market.find(S1, sym1);
  S1.lob[sym1].bids.length = 0;
  S1.lob[sym1].asks.length = 0;
  MC.tickMinute(1);
  var b1 = MC.market.book(S1, sym1, 60);
  ok(b1.bestBid > 0 && b1.bestAsk > 0 && b1.bestBid < b1.bestAsk, 'T1a 双边空簿补单后 bid/ask 均>0 且 bestBid<bestAsk', 'bid=' + b1.bestBid + ' ask=' + b1.bestAsk + ' last=' + inst1.last);
  var lv1 = b1.bids.concat(b1.asks);
  ok(lv1.length >= 2 && lv1.every(function (l) { return l.px > inst1.last * 0.8 && l.px < inst1.last * 1.2 && l.qty > 0; }), 'T1b 空簿补单全部档位 px 在 last×[0.8,1.2] 内且 qty>0', 'last=' + inst1.last + ' min=' + (b1.bids.length ? b1.bids[b1.bids.length - 1].px : 0) + ' max=' + (b1.asks.length ? b1.asks[b1.asks.length - 1].px : 0));

  /* T2：仅卖侧空（保留买侧）→ 以对侧最优价 bestBid 为锚补卖档且不交叉 */
  var S2 = fresh(7);
  MC.tickMinute(1);
  var sym2 = 'TLX.NEU';
  var inst2 = MC.market.find(S2, sym2);
  S2.lob[sym2].asks.length = 0;
  MC.tickMinute(1);
  var b2 = MC.market.book(S2, sym2, 60);
  var tick2 = inst2.priceTick || 0.01;
  var band2lo = Math.round(inst2.hourRef * 0.9 * 100) / 100, band2hi = Math.round(inst2.hourRef * 1.1 * 100) / 100;
  ok(b2.bestBid > 0 && b2.asks.length >= 2 && b2.bestAsk > b2.bestBid && (b2.bestAsk - b2.bestBid) <= Math.max(tick2 * 2, inst2.last * 0.01) + 1e-9 && b2.asks.every(function (l) { return l.px >= band2lo - 1e-9 && l.px <= band2hi + 1e-9; }), 'T2 单边空簿补卖侧以 bestBid 为锚、不交叉且在价格带内', 'bid=' + b2.bestBid + ' ask=' + b2.bestAsk + ' gap=' + r2(b2.bestAsk - b2.bestBid) + ' asks=' + b2.asks.length);

  /* T3：QA 复现路径 seed=1 推进 200 分钟后市价买 1 手 TLX.QNT */
  var S3 = fresh(1);
  MC.tickMinute(200);
  var sym3 = 'TLX.QNT';
  var inst3 = MC.market.find(S3, sym3);
  var last3 = inst3.last;
  var b3 = MC.market.book(S3, sym3, 60);
  var ord3 = MC.order({ sym: sym3, side: 'buy', type: 'market', qty: 1, lev: 1 });
  ok(ord3 && ord3.ok === true && ord3.order && Math.abs(ord3.order.filled - 1) < 1e-9, 'T3a seed=1 t=200 市价买 1 手 TLX.QNT 成交（不再 E_PRICE 盘口无深度）', 'code=' + (ord3 && ord3.code) + ' filled=' + (ord3 && ord3.order && ord3.order.filled));
  ok(b3.bestBid > 0 && b3.bestAsk > 0 && b3.bestBid < b3.bestAsk && b3.bestAsk > 0 && Math.abs(b3.bestAsk / last3 - 1) <= 0.25, 'T3b seed=1 t=200 book.bestAsk 与 last 同量级且盘口不交叉', 'last=' + last3 + ' bid=' + b3.bestBid + ' ask=' + b3.bestAsk);

  /* T4：seeds [1,3,7] 各推进整日 1440 tick，全标的盘口双边有效且 bestAsk 在 last ±25% 内 */
  var t4bad = [];
  [1, 3, 7].forEach(function (seed) {
    var S4 = MC.newGame({ seed: seed });
    MC.tickMinute(1440);
    S4.instruments.forEach(function (ins) {
      var bk = MC.market.book(S4, ins.sym, 60);
      var good = bk.bestBid > 0 && bk.bestAsk > 0 && bk.bestBid < bk.bestAsk && isFinite(ins.last) && ins.last > 0 && Math.abs(bk.bestAsk / ins.last - 1) <= 0.25;
      if (!good) t4bad.push('seed=' + seed + ':' + ins.sym + ' bid=' + bk.bestBid + ' ask=' + bk.bestAsk + ' last=' + ins.last);
    });
  });
  ok(t4bad.length === 0, 'T4 seeds [1,3,7] 推进 1440 tick 后全标的 bestBid>0、bestAsk>0、bestBid<bestAsk、bestAsk 在 last ±25% 内', t4bad.slice(0, 4).join(' | '));
})();

/* ============== U. v0.3.0 模拟引擎（公司账本/董事会/设施/新闻/迁移/确定性/性能） ============== */
group('U. v0.3.0 模拟引擎（公司账本/董事会/设施/新闻/迁移/确定性/性能）');
(function u() {
  function r2(x) { return Math.round(x * 100) / 100; }
  function r4(x) { return Math.round(x * 10000) / 10000; }
  function r6(x) { return Math.round(x * 1000000) / 1000000; }
  function clampN(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function prepCo(S, idx) {
    var co = S.companies[idx || 0];
    var L = S.companyLedger[co.id];
    L.shares = 1000000;
    co.shares = 1000000;
    return { co: co, L: L, id: co.id, sym: co.ticker };
  }
  function addPos(S, sym, qty) {
    var inst = MC.market.find(S, sym);
    var px = inst ? inst.last : 1;
    var p = MC.trade.position(S, sym);
    if (p) {
      p.qty = qty; p.mark = px; p.mktValue = r2(qty * px);
      return p;
    }
    p = {
      sym: sym, kind: 'stock', qty: qty, avgCost: px, mark: px, mult: 1,
      openDay: S.clock.day, lev: 1, realized: 0, unrealized: 0, unrealizedPct: 0,
      mktValue: r2(qty * px), borrow: null
    };
    S.positions.push(p);
    return p;
  }
  function forceNext(S, rate, wantSuccess) {
    var guard = 0;
    while (guard++ < 1000) {
      var v = MC.rng.peek(S);
      if (wantSuccess ? (v < rate) : (v >= rate)) return;
      MC.rng.next(S);
    }
  }
  function expRate(S, id) {
    var st = MC.company.stake(S, id);
    var co = MC.company.find(S, id);
    var sent = MC.events.sentimentOf(S, co.sym) || 0;
    return clampN(0.25 + st.pct * 2 + (sent > 0 ? 0.1 : 0), 0, 0.85);
  }

  /* ---------- U1 公司账本 / 详情 ---------- */
  var S1 = fresh(20261214);
  var cl = MC.company.list(S1);
  ok(cl.length === D.companies.length, 'U1a MC.company.list 返回全部公司', String(cl.length));
  ok(cl.every(function (c) {
    return c.ledger && Array.isArray(c.ledger.quarters) && Array.isArray(c.ledger.dividends) &&
      c.cash > 0 && c.equity > 0 && c.debt > 0 && c.shares > 0 && typeof c.price === 'number';
  }), 'U1b 每家公司账本有合理初值（cash/equity/debt/shares>0 且季度/股息数组存在）');
  var co0 = S1.companies[0];
  ok(MC.company.detail(S1, co0.ticker).id === co0.id && MC.company.detail(S1, co0.id).id === co0.id && MC.company.detail(S1, 'no_such_co') === null,
    'U1c detail 支持 id/ticker 且未知公司返回 null');
  var lgCopy = MC.company.ledger(S1, co0.id);
  lgCopy.cash = -999;
  ok(MC.company.ledger(S1, co0.id).cash !== -999 && MC.company.ledger(S1, co0.id).cash === S1.companyLedger[co0.id].cash,
    'U1d ledger 返回深拷贝（修改副本不影响账本）');

  /* ---------- U2 季度结算 / 税 / EPS / 分红 ---------- */
  var Sq = fresh(20261214);
  var cq = prepCo(Sq, 0);
  cq.co.revenueBase = -1; /* 冻结当日收入/opex 为 0（finParams 对负值不回落默认） */
  cq.L.payoutRatio = 0.5;
  cq.L.period = { revenue: 1000000, opex: 600000, dayStart: 1 };
  addPos(Sq, cq.sym, 100000);
  var cashBeforeQ = Sq.cash;
  var ledCash0 = cq.L.cash, ledEq0 = cq.L.equity;
  Sq.clock.day = 90;
  var qRes = MC.company.dailyAccrue(Sq);
  var q = cq.L.quarters[cq.L.quarters.length - 1];
  ok(!!q && q.dayStart === 1 && q.dayEnd === 90, 'U2a 季末日终生成季度（dayStart=1 dayEnd=90）', q ? q.dayStart + '-' + q.dayEnd : 'none');
  ok(q.revenue === 1000000 && q.opex === 600000, 'U2b 季度收入 1,000,000 / opex 600,000', q.revenue + '/' + q.opex);
  ok(q.tax === 84000 && q.netIncome === 316000, 'U2c 税率 21%：税 84,000 / 净利 316,000', q.tax + '/' + q.netIncome);
  ok(q.eps === 0.316, 'U2d EPS = 净利/股数 = 0.316（100 万股）', String(q.eps));
  ok(q.cash === r2(ledCash0 + 316000) && q.debt === cq.L.debt && q.equity === r2(ledEq0 + 316000),
    'U2e 季度快照 cash/debt/equity 与净利结转一致');
  var divRec = cq.L.dividends[cq.L.dividends.length - 1];
  ok(divRec && divRec.day === 90 && divRec.perShare === 0.158 && divRec.total === 158000,
    'U2f 净利>0 派息 50%：perShare 0.158 / total 158,000', JSON.stringify(divRec));
  ok(divRec && cq.L.cash === r2(ledCash0 + 316000 - 158000) && cq.L.equity === r2(ledEq0 + 316000 - 158000),
    'U2g 派息后公司现金/权益扣减 158,000');
  ok(Sq.cash === r2(cashBeforeQ + 15800) && Sq.stats.dividends === 15800 && Sq.ledger.dividendNet === 15800,
    'U2h 持仓 10 万股获现金 15,800 并累计 stats.dividends/ledger.dividendNet', String(Sq.cash - cashBeforeQ));
  ok(cq.L.period.revenue === 0 && cq.L.period.opex === 0 && cq.L.period.dayStart === 91, 'U2i 季末后 period 重置且 dayStart=91');
  var qOut = qRes.quarters.filter(function (x) { return x.id === cq.id; })[0];
  var dOut = qRes.dividends.filter(function (x) { return x.id === cq.id; })[0];
  ok(!!qOut && qOut.quarter.eps === 0.316 && !!dOut && dOut.paid === 15800 && dOut.day === 90 && dOut.perShare === 0.158,
    'U2j dailyAccrue 返回 quarters/dividends（含持仓者实付 paid）', JSON.stringify(dOut));
  ok(Sq.journal.some(function (j) { return j.text.indexOf('季度业绩') >= 0; }) &&
    Sq.journal.some(function (j) { return j.text.indexOf('季度派息') >= 0; }), 'U2k journal 记录季度业绩与季度派息');
  var detQ = MC.company.detail(Sq, cq.id);
  ok(detQ.lastQuarter && detQ.eps === 0.316 && detQ.netIncome === 316000 && detQ.quarters.length === 1,
    'U2l detail 暴露 lastQuarter/eps/netIncome/quarters');

  /* 亏损季：无税、净利为负、不派息、现金/权益减少 */
  var Sl = fresh(20261214);
  var cl2 = prepCo(Sl, 1);
  cl2.co.revenueBase = -1;
  cl2.L.payoutRatio = 0.5;
  cl2.L.period = { revenue: 500000, opex: 600000, dayStart: 1 };
  var lcash0 = cl2.L.cash, leq0 = cl2.L.equity;
  Sl.clock.day = 90;
  var lRes = MC.company.dailyAccrue(Sl);
  var ql = cl2.L.quarters[cl2.L.quarters.length - 1];
  ok(ql.revenue === 500000 && ql.opex === 600000 && ql.tax === 0 && ql.netIncome === -100000 && ql.eps === -0.1,
    'U2m 亏损季：tax=0 / netIncome=-100,000 / eps=-0.1', JSON.stringify(ql));
  ok(ql.cash === r2(lcash0 - 100000) && ql.equity === r2(leq0 - 100000), 'U2n 亏损季现金/权益减少 100,000');
  ok(cl2.L.dividends.length === 0 && lRes.dividends.every(function (x) { return x.id !== cl2.id; }), 'U2o 亏损季不派息（dividends 长度 0）');
  ok(cl2.L.period.dayStart === 91 && cl2.L.period.revenue === 0, 'U2p 亏损季同样重置 period');

  /* ---------- U3 股权与董事会 ---------- */
  var Ss = fresh(20261214);
  var cs = prepCo(Ss, 0);
  var st0 = MC.company.stake(Ss, cs.id);
  ok(st0.shares === 0 && st0.pct === 0 && st0.seats === 0 && st0.control === false, 'U3a 无持仓：shares/pct/seats 0、control false');
  addPos(Ss, cs.sym, 40000);
  var st4 = MC.company.stake(Ss, cs.id);
  ok(st4.seats === 0 && st4.control === false && st4.pct === 0.04, 'U3b 4% 持仓无席位', JSON.stringify(st4));
  addPos(Ss, cs.sym, 50000);
  var st5 = MC.company.stake(Ss, cs.sym);
  ok(st5.seats === 1 && st5.shares === 50000 && st5.pct === 0.05 && JSON.stringify(st5) === JSON.stringify(MC.company.stake(Ss, cs.id)),
    'U3c 5%→1 席；ticker 与 id 查询一致', JSON.stringify(st5));
  addPos(Ss, cs.sym, 150000);
  ok(MC.company.stake(Ss, cs.id).seats === 2, 'U3d 15%→2 席');
  addPos(Ss, cs.sym, 300000);
  ok(MC.company.stake(Ss, cs.id).seats === 3, 'U3e 30%→3 席');
  addPos(Ss, cs.sym, 500000);
  var st50 = MC.company.stake(Ss, cs.id);
  ok(st50.seats === 3 && st50.pct === 0.5 && st50.control === true, 'U3f 50%：3 席且 control=true', JSON.stringify(st50));
  var ov1 = MC.board.overview(Ss, cs.id);
  ok(ov1.seats === 5 && ov1.stakePct === 0.5 && ov1.playerSeats === 3 && ov1.control === true && ov1.canControl === true &&
    ov1.thresholds.join(',') === '0.05,0.15,0.3', 'U3g board.overview 字段（seats=5 / thresholds / playerSeats / control / canControl）', JSON.stringify(ov1.thresholds));
  var So15 = fresh(20261214);
  var c15 = prepCo(So15, 0);
  addPos(So15, c15.sym, 150000);
  var ov15 = MC.board.overview(So15, c15.id);
  ok(ov15.playerSeats === 2 && ov15.control === false && ov15.canControl === false && ov15.stakePct === 0.15 && ov15.seats === 5,
    'U3h board.overview 15%→2 席、canControl=false', JSON.stringify(ov15));

  /* 权限：无席位（含 4% 边界）不能 dividend/buyback/issue/propose */
  var Sp = fresh(20261214);
  var cp = prepCo(Sp, 0);
  addPos(Sp, cp.sym, 40000);
  var pd = MC.company.dividend(Sp, cp.id, 0.01);
  var pb = MC.company.buyback(Sp, cp.id, 100);
  var pi = MC.company.issue(Sp, cp.id, 100);
  var pp = MC.board.propose(Sp, cp.id, 'payout', { perShare: 0.01 });
  ok(pd.ok === false && pd.why === '无董事会席位', 'U3i 无席位 dividend 被拒（why=无董事会席位）', JSON.stringify(pd));
  ok(pb.ok === false && pb.why === '无董事会席位', 'U3j 无席位 buyback 被拒', JSON.stringify(pb));
  ok(pi.ok === false && pi.why === '无董事会席位', 'U3k 无席位 issue 被拒', JSON.stringify(pi));
  ok(pp.ok === false && pp.why === '无董事会席位' && pp.effect === null, 'U3l 无席位 propose 被拒且 effect=null', JSON.stringify(pp));

  /* 有席位操作：dividend / buyback / issue */
  var Sd = fresh(20261214);
  var cd = prepCo(Sd, 0);
  addPos(Sd, cd.sym, 50000);
  Sd.cash = 1000000;
  var pBeforeD = MC.market.find(Sd, cd.sym).last;
  var cashBeforeD = Sd.cash;
  var lcashBeforeD = cd.L.cash;
  var dv = MC.company.dividend(Sd, cd.id, 0.01);
  ok(dv.ok === true && dv.perShare === 0.01 && dv.total === 10000 && dv.paid === 500 && dv.price === r2(pBeforeD * 0.99),
    'U3m dividend 1 分/股：total 10,000 / paid 500 / 股价 -1%', JSON.stringify(dv));
  ok(Sd.cash === r2(cashBeforeD + 500) && cd.L.cash === r2(lcashBeforeD - 10000) && cd.L.dividends[cd.L.dividends.length - 1].perShare === 0.01,
    'U3n dividend 现金流（玩家 +500、公司 -10,000、账本记录）');
  var pBeforeB = MC.market.find(Sd, cd.sym).last;
  var lcashBeforeB = cd.L.cash;
  var bb = MC.company.buyback(Sd, cd.id, 1000);
  ok(bb.ok === true && bb.qty === 1000 && bb.cost === r2(1000 * pBeforeB) && bb.shares === 999000 && bb.price === r2(pBeforeB * 1.015),
    'U3o buyback 1000 股：成本 1000×现价、股数 -1000、股价 +1.5%', JSON.stringify(bb));
  ok(cd.L.shares === 999000 && cd.co.shares === 999000 && cd.L.cash === r2(lcashBeforeB - bb.cost) &&
    cd.L.buybacks.length === 1 && cd.L.buybacks[0].shares === 1000, 'U3p buyback 账本：L.shares/co.shares/现金/buybacks 一致');
  ok(MC.company.stake(Sd, cd.id).shares === 50000 && MC.company.stake(Sd, cd.id).pct === r4(50000 / 999000),
    'U3q buyback 后持仓股数不变、pct 按新总股本计算', String(MC.company.stake(Sd, cd.id).pct));
  var pBeforeI = MC.market.find(Sd, cd.sym).last;
  var lcashBeforeI = cd.L.cash, leqBeforeI = cd.L.equity;
  var isu = MC.company.issue(Sd, cd.id, 1000);
  ok(isu.ok === true && isu.qty === 1000 && isu.proceeds === r2(1000 * pBeforeI) && isu.shares === 1000000 && isu.price === r2(pBeforeI * 0.98),
    'U3r issue 1000 股：募资 1000×现价、股数 +1000、股价 -2%', JSON.stringify(isu));
  ok(cd.L.shares === 1000000 && cd.L.cash === r2(lcashBeforeI + isu.proceeds) && cd.L.equity === r2(leqBeforeI + isu.proceeds) && cd.L.issues.length === 1,
    'U3s issue 账本：现金/权益 + 募资、股数恢复 100 万、issues 记录');

  /* ---------- U4 要约收购 tenderOffer ---------- */
  var St = fresh(20261214);
  var ct = prepCo(St, 0);
  St.cash = 1e12;
  var curT = MC.market.find(St, ct.sym).last;
  var offerPx = r2(curT * 1.06);
  var tLow = MC.board.tenderOffer(St, ct.id, 0.05, r2(curT * 1.04));
  ok(tLow.ok === false && tLow.why === '要约价过低', 'U4a 要约价 < 现价×1.05 被拒（why=要约价过低）', JSON.stringify(tLow));
  var tOver = MC.board.tenderOffer(St, ct.id, 0.41, offerPx);
  ok(tOver.ok === false && tOver.why === '超过单次要约上限', 'U4b 单次 >40% 被拒（why=超过单次要约上限）', JSON.stringify(tOver));
  var Sm = fresh(20261214);
  var cm = prepCo(Sm, 0);
  var curM = MC.market.find(Sm, cm.sym).last;
  var tPoor = MC.board.tenderOffer(Sm, cm.id, 0.05, r2(curM * 1.06));
  ok(tPoor.ok === false && tPoor.why === '现金不足' && Sm.cash === 100000, 'U4c 现金不足被拒（why=现金不足，现金不变）', JSON.stringify(tPoor));
  var Ssucc = fresh(20261214);
  var csucc = prepCo(Ssucc, 0);
  Ssucc.cash = 1e12;
  var curS = MC.market.find(Ssucc, csucc.sym).last;
  var pxS = r2(curS * 1.06);
  var cashBeforeT = Ssucc.cash;
  var tOk = MC.board.tenderOffer(Ssucc, csucc.id, 0.05, pxS);
  ok(tOk.ok === true && tOk.qty === 50000 && tOk.pct === 0.05 && tOk.cost === r2(50000 * pxS) && tOk.price === pxS,
    'U4d 要约成功：5% 流通盘=50,000 股、按均价扣现金', JSON.stringify({ ok: tOk.ok, qty: tOk.qty, pct: tOk.pct, cost: tOk.cost }));
  ok(Ssucc.cash === r2(cashBeforeT - tOk.cost) && MC.trade.position(Ssucc, csucc.sym).qty === 50000 && MC.company.stake(Ssucc, csucc.id).shares === 50000,
    'U4e 要约成交：现金减少 cost、持仓 +50,000 股');
  ok(tOk.newPrice > curS && tOk.newPrice >= r2(curS * 1.01) - 0.011 && tOk.newPrice <= r2(curS * 1.02) + 0.011 && tOk.newPrice === MC.market.find(Ssucc, csucc.sym).last,
    'U4f 要约后现价 +1%–2% 且写回标的', 'cur=' + curS + ' new=' + tOk.newPrice);
  ok(Ssucc.board[csucc.id].proposals.length === 1 && Ssucc.board[csucc.id].proposals[0].type === 'tender' &&
    Ssucc.board[csucc.id].lastActionDay === Ssucc.clock.day && Ssucc.journal.some(function (j) { return j.text.indexOf('要约收购') >= 0; }),
    'U4g 要约记入 proposals/lastActionDay 与 journal');
  ok(MC.company.stake(Ssucc, csucc.id).seats === 1, 'U4h 要约后 5% 持仓获得 1 席');
  ok(JSON.stringify(tLow).length > 0 && St.companyLedger[ct.id].shares === 1000000, 'U4i 失败要约不改变股本');

  /* ---------- U5 代理权争夺 proxyFight ---------- */
  var Sf = fresh(20261214);
  var cf = prepCo(Sf, 0);
  Sf.cash = 1e9;
  var rateF = expRate(Sf, cf.id);
  var priceF = MC.market.find(Sf, cf.sym).last;
  var costF = Math.max(2000, r2(priceF * 1000000 * 0.02));
  forceNext(Sf, rateF, true);
  var cashBeforeF = Sf.cash;
  var pfWin = MC.board.proxyFight(Sf, cf.id);
  ok(pfWin.ok === true && pfWin.success === true && pfWin.rate === r4(rateF) && pfWin.rate >= 0.25 && pfWin.rate <= 0.85 &&
    pfWin.cost === costF && pfWin.proxyUntil === Sf.clock.day + 90, 'U5a proxyFight 成功：成功率 0.25、cost=2%市值、proxyUntil=day+90', JSON.stringify({ rate: pfWin.rate, cost: pfWin.cost, until: pfWin.proxyUntil }));
  ok(Sf.cash === r2(cashBeforeF - costF), 'U5b proxyFight 扣款 cost 正确', 'delta=' + r2(cashBeforeF - Sf.cash));
  var stF = MC.company.stake(Sf, cf.id);
  var ovF = MC.board.overview(Sf, cf.id);
  ok(stF.seats === 1 && stF.proxySeat === 1 && stF.baseSeats === 0 && ovF.playerSeats === 1 && ovF.proxyActive === true && ovF.proxyUntil === Sf.clock.day + 90,
    'U5c 成功获得临时 1 席（baseSeats 0 + proxySeat 1）且 board.overview 同步', JSON.stringify(stF));
  ok(Sf.board[cf.id].proposals.length === 1 && Sf.board[cf.id].proposals[0].type === 'proxy' && Sf.board[cf.id].proposals[0].success === true &&
    Sf.journal.some(function (j) { return j.text.indexOf('代理权争夺') >= 0; }), 'U5d 代理权争夺记入 proposals 与 journal');
  Sf.clock.day = Sf.board[cf.id].proxyUntil;
  var stExp = MC.company.stake(Sf, cf.id);
  ok(stExp.seats === 0 && stExp.proxySeat === 0 && MC.board.overview(Sf, cf.id).proxyActive === false,
    'U5e proxyUntil 到期（day>=until）后临时席位失效');

  var Sf2 = fresh(20261214);
  var cf2 = prepCo(Sf2, 0);
  Sf2.cash = 1e9;
  var rateF2 = expRate(Sf2, cf2.id);
  var costF2 = Math.max(2000, r2(MC.market.find(Sf2, cf2.sym).last * 1000000 * 0.02));
  forceNext(Sf2, rateF2, false);
  var cashBeforeF2 = Sf2.cash;
  var pfLose = MC.board.proxyFight(Sf2, cf2.id);
  ok(pfLose.ok === true && pfLose.success === false && pfLose.why === '代理权争夺失败' && pfLose.proxyUntil === 0 && pfLose.rate >= 0.25 && pfLose.rate <= 0.85,
    'U5f proxyFight 失败：返回 success=false/why，无临时席位且 rate∈[0.25,0.85]', JSON.stringify(pfLose));
  ok(Sf2.cash === r2(cashBeforeF2 - costF2) && MC.company.stake(Sf2, cf2.id).seats === 0 && Sf2.board[cf2.id].proxyUntil === 0 &&
    Sf2.board[cf2.id].proposals[0].success === false, 'U5g 失败同样扣款 cost、无席位、proposal 记录 success=false');

  var Sf3 = fresh(20261214);
  var cf3 = prepCo(Sf3, 0);
  addPos(Sf3, cf3.sym, 600000);
  Sf3.cash = 1e9;
  var rateF3 = expRate(Sf3, cf3.id);
  var pfCap = MC.board.proxyFight(Sf3, cf3.id);
  ok(rateF3 === 0.85 && pfCap.rate === 0.85, 'U5h 60% 持仓成功率上限 clamp 到 0.85', 'rate=' + pfCap.rate);
  ok(MC.company.stake(Sf3, cf3.id).control === true, 'U5i 60% 持仓 control=true');

  var Sf4 = fresh(20261214);
  var cf4 = prepCo(Sf4, 0);
  var priceF4 = MC.market.find(Sf4, cf4.sym).last;
  var costF4 = Math.max(2000, r2(priceF4 * 1000000 * 0.02));
  var pfPoor = MC.board.proxyFight(Sf4, cf4.id);
  ok(costF4 > 100000 && pfPoor.ok === false && pfPoor.why === '现金不足' && pfPoor.cost === costF4 && Sf4.cash === 100000,
    'U5j 代理权争夺现金不足：报错且不扣钱', JSON.stringify(pfPoor));

  /* ---------- U6 propose 三种议案 ---------- */
  var Sb = fresh(20261214);
  var cb = prepCo(Sb, 0);
  addPos(Sb, cb.sym, 50000);
  Sb.cash = 1000000;
  var cashBeforePay = Sb.cash;
  var pr1 = MC.board.propose(Sb, cb.id, 'payout', { perShare: 0.01 });
  ok(pr1.ok === true && pr1.why === null && pr1.type === 'payout' && pr1.effect && pr1.effect.type === 'payout' &&
    pr1.effect.perShare === 0.01 && pr1.effect.total === 10000 && pr1.effect.paid === 500,
    'U6a propose payout：effect.perShare/total/paid 正确', JSON.stringify(pr1.effect));
  ok(Sb.cash === r2(cashBeforePay + 500) && cb.L.dividends[cb.L.dividends.length - 1].total === 10000, 'U6b propose payout 实际派息入账');

  var priceB = MC.market.find(Sb, cb.sym).last;
  var sharesB = cb.L.shares;
  var pr2 = MC.board.propose(Sb, cb.id, 'buyback', { qty: 1000 });
  ok(pr2.ok === true && pr2.effect.type === 'buyback' && pr2.effect.qty === 1000 && pr2.effect.cost === r2(1000 * priceB) &&
    pr2.effect.shares === sharesB - 1000 && pr2.effect.price === r2(priceB * 1.015),
    'U6c propose buyback：effect qty/cost/shares/price 正确', JSON.stringify(pr2.effect));

  var priceI = MC.market.find(Sb, cb.sym).last;
  var sharesI = cb.L.shares;
  var pr3 = MC.board.propose(Sb, cb.id, 'issue', { qty: 1000 });
  ok(pr3.ok === true && pr3.effect.type === 'issue' && pr3.effect.qty === 1000 && pr3.effect.proceeds === r2(1000 * priceI) &&
    pr3.effect.shares === sharesI + 1000 && pr3.effect.price === r2(priceI * 0.98),
    'U6d propose issue：effect qty/proceeds/shares/price 正确', JSON.stringify(pr3.effect));
  ok(Sb.board[cb.id].proposals.length === 3 && Sb.board[cb.id].proposals.every(function (p) { return p.by === 'player'; }) &&
    Sb.board[cb.id].proposals.map(function (p) { return p.type; }).join(',') === 'payout,buyback,issue',
    'U6e 三项议案按序记入 board.proposals（by=player）');
  ok(Sb.board[cb.id].lastActionDay === Sb.clock.day && Sb.journal.filter(function (j) { return j.text.indexOf('董事会通过议案') >= 0; }).length === 3,
    'U6f propose 更新 lastActionDay 并写 journal 3 条');
  var pr4 = MC.board.propose(Sb, cb.id, 'unknown', {});
  ok(pr4.ok === false && pr4.why === '未知议案' && pr4.effect === null, 'U6g 未知议案被拒（why=未知议案）', JSON.stringify(pr4));

  /* ---------- U7 AI 回购（确定性、+1.5%、不消耗 S.rng） ---------- */
  var Sa = fresh(20261214), Sb2 = fresh(20261214);
  var sameAi = true, rngKept = true, aiCount = 0, firstAi = null;
  for (var dAi = 1; dAi <= 90; dAi++) {
    Sa.clock.day = dAi; Sb2.clock.day = dAi;
    var beforeLastAi = {};
    Sa.companies.forEach(function (c) { beforeLastAi[c.id] = MC.market.find(Sa, c.ticker).last; });
    var rngA0 = Sa.rng;
    var ea = MC.company.aiTick(Sa);
    var eb = MC.company.aiTick(Sb2);
    if (Sa.rng !== rngA0) rngKept = false;
    if (JSON.stringify(ea) !== JSON.stringify(eb)) sameAi = false;
    aiCount += ea.length;
    if (ea.length && !firstAi) {
      var ev0 = ea[0];
      firstAi = {
        day: dAi, id: ev0.id, sym: ev0.sym, qty: ev0.qty, cost: ev0.cost,
        before: beforeLastAi[ev0.id],
        after: MC.market.find(Sa, ev0.sym).last,
        rec: Sa.companyLedger[ev0.id].buybacks[Sa.companyLedger[ev0.id].buybacks.length - 1],
        proposal: Sa.board[ev0.id].proposals[Sa.board[ev0.id].proposals.length - 1],
        ledgerAtTime: null
      };
    }
  }
  ok(aiCount > 0, 'U7a 90 天内 AI 公司发生随机回购（次数>0）', 'aiCount=' + aiCount);
  ok(sameAi === true, 'U7b AI 回购完全确定（两个同 seed 状态 90 天逐日 aiTick 结果一致）');
  ok(rngKept === true, 'U7c aiTick 不消耗 S.rng（确定性独立通道）');
  ok(!!firstAi && firstAi.rec && firstAi.rec.ai === true && firstAi.rec.day === firstAi.day && firstAi.rec.shares === firstAi.qty &&
    firstAi.rec.price === firstAi.before && firstAi.rec.cost === firstAi.cost,
    'U7d AI 回购账本记录 {ai:true, day, shares, price, cost}', firstAi ? JSON.stringify(firstAi.rec) : 'none');
  ok(!!firstAi && firstAi.after === r2(firstAi.before * 1.015), 'U7e AI 回购后股价 +1.5%', firstAi ? firstAi.before + '→' + firstAi.after : 'none');
  ok(!!firstAi && firstAi.proposal && firstAi.proposal.type === 'buyback' && firstAi.proposal.by === 'ai' &&
    JSON.stringify(Sa.companies.map(function (c) { return c.price; })) === JSON.stringify(Sb2.companies.map(function (c) { return c.price; })) &&
    JSON.stringify(Sa.companyLedger) === JSON.stringify(Sb2.companyLedger),
    'U7f AI 回购写入 board.proposals（by=ai），两状态 90 天后价格/账本一致');

  /* ---------- U8 运营设施 ops ---------- */
  var Ok = MC.ops.kinds();
  ok(Ok.length === 6 && Ok.every(function (k) { return k.kind && k.name && k.baseCost > 0 && k.baseYield > 0 && k.baseUpkeep > 0 && k.maxLevel === 5; }),
    'U8a MC.ops.kinds() 返回 6 类设施定义', String(Ok.length));
  var kMine = Ok.filter(function (k) { return k.kind === 'mine'; })[0];
  var dMine = D.facilities.filter(function (k) { return k.kind === 'mine'; })[0];
  kMine.baseCost = -1;
  ok(dMine && MC.ops.kinds().filter(function (k) { return k.kind === 'mine'; })[0].baseCost === dMine.baseCost && dMine.baseCost === 60000,
    'U8b kinds() 返回副本（修改不影响下次调用）且 mine.baseCost=60000');

  var Sok = fresh(20261214);
  var sum0 = MC.ops.summary(Sok);
  ok(sum0.count === 0 && sum0.incomePerDay === 0 && sum0.upkeepPerDay === 0 && sum0.netPerDay === 0 &&
    Object.keys(sum0.byKind).length === 6 && Object.keys(sum0.byKind).every(function (k) { return sum0.byKind[k] === 0; }),
    'U8c 空设施 summary：count/income/upkeep/net 0 且 byKind 6 类均为 0', JSON.stringify(sum0));
  Sok.cash = 1e9;
  var cidOk = Sok.countries[0].id;
  var stabOk = MC.ops.stability(Sok, cidOk);
  var expInc1 = r2(2200 * 1 * (0.85 + 0.30 * stabOk));
  var cashBeforeB = Sok.cash;
  var bMine = MC.ops.build(Sok, 'mine', cidOk);
  ok(bMine.ok === true && bMine.id === 'fac1' && bMine.cost === 60000 && Sok.cash === r2(cashBeforeB - 60000) &&
    Sok.seq.facility === 1 && Sok.facilities.length === 1, 'U8d build mine：扣 60,000、id=fac1、seq.facility=1', JSON.stringify({ ok: bMine.ok, id: bMine.id, cost: bMine.cost }));
  var f1 = Sok.facilities[0];
  ok(f1.kind === 'mine' && f1.name === '矿场' && f1.countryId === cidOk && f1.level === 1 && f1.builtDay === 1 &&
    f1.incomePerDay === expInc1 && f1.upkeepPerDay === 900 && f1.id === 'fac1',
    'U8e 设施字段完整且 income=baseYield×(0.85+0.30×stability)、upkeep=900', JSON.stringify({ inc: f1.incomePerDay, exp: expInc1, stab: stabOk }));
  ok(MC.ops.build(Sok, 'nope', cidOk).why === '未知设施类型', 'U8f build 未知类型→未知设施类型');
  ok(MC.ops.build(Sok, 'mine', 'ZZ_NO').why === '未知国家', 'U8g build 未知国家→未知国家');
  ok(Sok.journal.some(function (j) { return j.kind === 'ops' && j.text.indexOf('建成') >= 0; }), 'U8h build 写 journal（kind=ops）');
  var sum1 = MC.ops.summary(Sok);
  ok(sum1.count === 1 && sum1.incomePerDay === f1.incomePerDay && sum1.upkeepPerDay === 900 &&
    sum1.netPerDay === r2(f1.incomePerDay - 900) && sum1.byKind.mine === 1 && sum1.byKind.refinery === 0,
    'U8i 有设施 summary：count/incomePerDay/upkeepPerDay/netPerDay/byKind.mine=1', JSON.stringify(sum1));

  var Sopoor = fresh(20261214);
  var bPoor = MC.ops.build(Sopoor, 'datacenter', Sopoor.countries[0].id);
  ok(bPoor.ok === false && bPoor.why === '现金不足' && Sopoor.cash === 100000 && Sopoor.facilities.length === 0,
    'U8j 现金不足 build datacenter（120,000>100,000）被拒且不扣钱', JSON.stringify(bPoor));

  var cashUp1 = Sok.cash;
  var up1 = MC.ops.upgrade(Sok, 'fac1');
  var expInc2 = r2(2200 * 2 * (0.85 + 0.30 * stabOk));
  ok(up1.ok === true && up1.cost === 60000 && Sok.cash === r2(cashUp1 - 60000) && f1.level === 2 &&
    f1.incomePerDay === expInc2 && f1.upkeepPerDay === 1800, 'U8k upgrade Lv1→2：cost=baseCost×1、产出/维护翻倍', JSON.stringify({ cost: up1.cost, inc: f1.incomePerDay }));
  var cashUp2 = Sok.cash;
  var up2 = MC.ops.upgrade(Sok, 'fac1');
  ok(up2.ok === true && up2.cost === 120000 && Sok.cash === r2(cashUp2 - 120000) && f1.level === 3 && f1.upkeepPerDay === 2700,
    'U8l upgrade Lv2→3：cost=baseCost×2');
  var up3 = MC.ops.upgrade(Sok, 'fac1');
  var up4 = MC.ops.upgrade(Sok, 'fac1');
  ok(up3.ok === true && up3.cost === 180000 && up4.ok === true && up4.cost === 240000 && f1.level === 5 &&
    f1.incomePerDay === r2(2200 * 5 * (0.85 + 0.30 * stabOk)),
    'U8m upgrade Lv3→4→5：cost=baseCost×3/×4、level=5', JSON.stringify({ lvl: f1.level, inc: f1.incomePerDay }));
  var upMax = MC.ops.upgrade(Sok, 'fac1');
  ok(upMax.ok === false && upMax.why === '设施已达最高等级', 'U8n level=5 再升级被拒（why=设施已达最高等级）', JSON.stringify(upMax));
  var cashSell = Sok.cash;
  var sell1 = MC.ops.sell(Sok, 'fac1');
  ok(sell1.ok === true && sell1.refund === 180000 && Sok.cash === r2(cashSell + 180000) &&
    Sok.facilities.length === 0, 'U8o sell Lv5 mine：返还 60000×5×0.6=180,000 并移除', JSON.stringify({ refund: sell1.refund }));
  ok(MC.ops.sell(Sok, 'fac1').why === '设施不存在' && MC.ops.upgrade(Sok, 'fac1').why === '设施不存在',
    'U8p sell/upgrade 不存在的设施→设施不存在');

  var Slim = fresh(20261214);
  Slim.cash = 1e12;
  var limCid = Slim.countries[0].id;
  var ok5Mines = true, ok5Ref = true, ok2Dc = true;
  for (var iM = 0; iM < 5; iM++) if (!MC.ops.build(Slim, 'mine', limCid).ok) ok5Mines = false;
  for (var iR = 0; iR < 5; iR++) if (!MC.ops.build(Slim, 'refinery', limCid).ok) ok5Ref = false;
  for (var iD = 0; iD < 2; iD++) if (!MC.ops.build(Slim, 'datacenter', limCid).ok) ok2Dc = false;
  ok(ok5Mines && ok5Ref && ok2Dc && Slim.facilities.length === 12, 'U8q 每类≤5、总数≤12：5 矿场+5 精炼厂+2 数据中心=12 可建');
  var lim6 = MC.ops.build(Slim, 'mine', limCid);
  ok(lim6.ok === false && lim6.why === '该类设施已达上限', 'U8r 第 6 座矿场被拒（why=该类设施已达上限）', JSON.stringify(lim6));
  var lim13 = MC.ops.build(Slim, 'logistics', limCid);
  ok(lim13.ok === false && lim13.why === '设施总数已达上限', 'U8s 第 13 处设施被拒（why=设施总数已达上限）', JSON.stringify(lim13));
  var sumLim = MC.ops.summary(Slim);
  ok(sumLim.count === 12 && sumLim.byKind.mine === 5 && sumLim.byKind.refinery === 5 && sumLim.byKind.datacenter === 2 &&
    sumLim.byKind.logistics === 0, 'U8t 上限状态 summary 计数正确（12 处）', JSON.stringify(sumLim.byKind));

  var Stk = fresh(20261214);
  Stk.cash = 1e9;
  var tkCid = Stk.countries[0].id;
  MC.ops.build(Stk, 'mine', tkCid);
  MC.ops.build(Stk, 'refinery', tkCid);
  var incSum = r2(Stk.facilities[0].incomePerDay + Stk.facilities[1].incomePerDay);
  var upkSum = r2(Stk.facilities[0].upkeepPerDay + Stk.facilities[1].upkeepPerDay);
  var netSum = r2(incSum - upkSum);
  var cashBeforeTick = Stk.cash;
  var opTick1 = MC.ops.tick(Stk);
  ok(opTick1.income === incSum && opTick1.upkeep === upkSum && opTick1.net === netSum && opTick1.count === 2,
    'U8u MC.ops.tick 返回 {income,upkeep,net,count}（2 处设施合计）', JSON.stringify(opTick1));
  ok(Stk.cash === r2(cashBeforeTick + netSum) && Stk.stats.facilityIncome === netSum && Stk.facilities.every(function (f) { return f.incomePerDay > 0 && f.upkeepPerDay > 0; }),
    'U8v 日结：现金 += net、写回每设施收入/维护、stats.facilityIncome=net');
  var opTick2 = MC.ops.tick(Stk);
  ok(opTick2.net === netSum && Stk.stats.facilityIncome === r2(netSum * 2) && Stk.cash === r2(cashBeforeTick + netSum * 2) &&
    Stk.journal.some(function (j) { return j.kind === 'ops' && j.text.indexOf('设施日结') >= 0; }),
    'U8w 连续两日：stats.facilityIncome 累计 2×net，journal 记录设施日结');
  var SnoOp = fresh(20261214);
  var noJ = SnoOp.journal.length, noCash = SnoOp.cash;
  var opTick0 = MC.ops.tick(SnoOp);
  ok(opTick0.income === 0 && opTick0.net === 0 && opTick0.count === 0 && SnoOp.cash === noCash && SnoOp.journal.length === noJ,
    'U8x 无设施时 tick 返回零且不动现金/日志');

  var Sint = fresh(20261214);
  Sint.cash = 1e9;
  var intCid = Sint.countries[0].id;
  MC.ops.build(Sint, 'mine', intCid);
  var intFac = Sint.facilities[0];
  var intNet = r2(intFac.incomePerDay - intFac.upkeepPerDay);
  var stepRes = MC.step();
  ok(stepRes.ok === true && stepRes.day === 2 && stepRes.ops && stepRes.ops.count === 1 && stepRes.ops.net === intNet &&
    stepRes.ops.income === intFac.incomePerDay && stepRes.ops.upkeep === intFac.upkeepPerDay,
    'U8y MC.step 日终接入设施结算：返回 ops 且 net 一致', JSON.stringify(stepRes.ops));
  ok(stepRes.company && Array.isArray(stepRes.company.quarters) && Array.isArray(stepRes.company.dividends) && Array.isArray(stepRes.aiBuybacks),
    'U8z MC.step 返回 company{quarters,dividends} 与 aiBuybacks 数组');
  ok(Sint.stats.facilityIncome === intNet && Sint.companyLedger[Sint.companies[0].id].period.revenue > 0 &&
    Sint.companyLedger[Sint.companies[0].id].quarters.length === 0 && Sint.clock.day === 2,
    'U8aa step 后 stats.facilityIncome=net、公司当日收入计入 period、day 2 未到季末',
    'facIncome=' + Sint.stats.facilityIncome + ' periodRev=' + Sint.companyLedger[Sint.companies[0].id].period.revenue);

  /* ---------- U9 新闻中心 ---------- */
  var Sn = fresh(30303);
  ok(MC.news.categories.length === 6, 'U9a news.categories 6 类');
  var tplMacro = {
    id: 'ev.test.macro', kind: 'macro', scope: { type: 'country', countryId: 'CON' }, direction: 'up',
    weight: 0.2, magnitude: 0.5, lo: 0.1, hi: 0.2, newsCat: 'macro', title: '利率决议测试', body: '宏观正文内容',
    targets: [], source: 'wire'
  };
  var tplSearch = {
    id: 'ev.test.search', kind: 'macro', scope: { type: 'country', countryId: 'NRV' }, direction: 'up',
    weight: 0.1, magnitude: 0.3, lo: 0.1, hi: 0.2, newsCat: 'macro', title: 'AlphaBeta 冲击测试', body: '正文 CaseSensitive 关键字',
    targets: [], source: 'wire'
  };
  var nUp = MC.events.spawn(Sn, 'ev.company.neu.order');
  var nDown = MC.events.spawn(Sn, 'ev.company.neu.cost');
  var nMacro = MC.events.spawn(Sn, tplMacro);
  var nSearch = MC.events.spawn(Sn, tplSearch);
  var nRumor = MC.events.rumor(Sn);
  ok(Sn.news.length === 5 && !!nUp && !!nDown && !!nMacro && !!nSearch && !!nRumor, 'U9b 生成 5 条新闻（公司×2/宏观×2/传闻×1）', String(Sn.news.length));
  var CATS = ['macro', 'company', 'rumor', 'market', 'regulatory', 'world'];
  ok(Sn.news.every(function (n) {
    return CATS.indexOf(n.cat) >= 0 && typeof n.tone === 'number' && n.tone >= -1 && n.tone <= 1 &&
      Object.prototype.hasOwnProperty.call(n, 'companyId') && n.read === false;
  }), 'U9c 每条新闻包含合法 cat/tone/companyId/read:false');
  ok(nUp.cat === 'company' && nUp.companyId === 'cmp_neu' && nUp.tone > 0, 'U9d 公司利好新闻：cat=company、companyId=cmp_neu、tone>0', nUp.tone);
  ok(nDown.cat === 'company' && nDown.companyId === 'cmp_neu' && nDown.tone < 0, 'U9e 公司利空新闻：cat=company、companyId=cmp_neu、tone<0', nDown.tone);
  ok(nMacro.cat === 'macro' && nMacro.companyId === null && nSearch.cat === 'macro' && nSearch.companyId === null,
    'U9f 宏观新闻：cat=macro、companyId=null');
  ok(nRumor.kind === 'rumor' && nRumor.cat === 'rumor', 'U9g 传闻：kind=rumor、cat=rumor');
  var feedRows = MC.events.feed(Sn, { limit: 5 });
  ok(feedRows.length === 5 && feedRows.every(function (r) { return CATS.indexOf(r.cat) >= 0 && typeof r.tone === 'number' && Object.prototype.hasOwnProperty.call(r, 'companyId'); }),
    'U9h MC.events.feed 视图同步带 cat/tone/companyId');
  var listAll = MC.news.list(Sn);
  ok(listAll.length === 5 && listAll[0].id === Sn.news[Sn.news.length - 1].id && listAll.every(function (x) { return x.read === false; }),
    'U9i news.list 默认倒序返回全部（最新在前）');
  var listCo = MC.news.list(Sn, { cat: 'company' });
  ok(listCo.length === 2 && listCo.every(function (x) { return x.cat === 'company'; }) &&
    listCo.some(function (x) { return x.id === nUp.id; }) && listCo.some(function (x) { return x.id === nDown.id; }),
    'U9j news.list({cat:company}) 过滤出 2 条公司新闻', String(listCo.length));
  var listNeu = MC.news.list(Sn, { companyId: 'cmp_neu' });
  ok(listNeu.length >= 2 && listNeu.every(function (x) { return x.companyId === 'cmp_neu'; }) &&
    listNeu.some(function (x) { return x.id === nUp.id; }) && listNeu.some(function (x) { return x.id === nDown.id; }),
    'U9k news.list({companyId:cmp_neu}) 命中公司新闻', String(listNeu.length));
  ok(MC.news.list(Sn, { q: 'alphabeta' }).length === 1 && MC.news.list(Sn, { q: 'alphabeta' })[0].id === nSearch.id,
    'U9l q 忽略大小写匹配 title（alphabeta→AlphaBeta）');
  ok(MC.news.list(Sn, { q: 'casesensitive' }).length === 1 && MC.news.list(Sn, { q: 'casesensitive' })[0].id === nSearch.id,
    'U9m q 忽略大小写匹配 body（casesensitive→CaseSensitive）');
  ok(MC.news.list(Sn, { q: 'no-such-token-xyz' }).length === 0, 'U9n q 无匹配返回空数组');
  var sumN = MC.news.summary(Sn);
  var catSum = 0;
  Object.keys(sumN.byCat).forEach(function (k) { catSum += sumN.byCat[k]; });
  ok(sumN.total === 5 && sumN.unread === 5 && catSum === 5 && Object.keys(sumN.byCat).length === 6 &&
    sumN.byCat.company === 2 && sumN.byCat.rumor === 1 && sumN.byCat.macro === 2,
    'U9o news.summary：total/unread/byCat（6 类、company 2、rumor 1、macro 2）', JSON.stringify(sumN));
  ok(MC.news.unread(Sn) === 5, 'U9p unread=5');
  ok(MC.news.markRead(Sn, nUp.id) === 1 && nUp.read === true && MC.news.unread(Sn) === 4 &&
    MC.news.markRead(Sn, nUp.id) === 0 && MC.news.markRead(Sn, 'no_such_news') === 0,
    'U9q markRead 单条：首次返回 1、重复/不存在返回 0、unread 递减');
  var unreadList = MC.news.list(Sn, { unreadOnly: true });
  ok(unreadList.length === 4 && unreadList.every(function (x) { return x.read === false; }) && MC.news.list(Sn, { unreadOnly: true, limit: 2 }).length === 2,
    'U9r unreadOnly 过滤与 limit 生效');
  ok(MC.news.markAllRead(Sn) === 4 && MC.news.unread(Sn) === 0 && MC.news.list(Sn, { unreadOnly: true }).length === 0 &&
    MC.news.summary(Sn).unread === 0 && MC.news.summary(Sn).total === 5 && MC.news.list(Sn).length === 5,
    'U9s markAllRead 返回剩余未读数 4；之后 unread=0、历史仍可读');

  /* ---------- U10 旧档迁移 / 存档往返 ---------- */
  var old = JSON.parse(JSON.stringify(fresh(777)));
  delete old.companyLedger;
  delete old.board;
  delete old.facilities;
  delete old.stats.facilityIncome;
  delete old.seq.facility;
  old.news = [{
    id: 'nold1', day: 3, hour: 9, kind: 'company', scope: { type: 'company', syms: ['TLX.NEU'], countryId: null, companyId: null },
    source: 'wire', title: '旧闻', body: '旧闻正文 NEU', sentiment: 0.2, magnitude: 0.4, highImpact: false, rumor: null, tplId: 'ev.old'
  }];
  var retM = MC.migrate(old);
  ok(retM === old, 'U10a migrate 返回原对象');
  ok(old.companyLedger && Object.keys(old.companyLedger).length === 12 &&
    Object.keys(old.companyLedger).every(function (k) { var L = old.companyLedger[k]; return L.cash > 0 && L.equity > 0 && L.shares > 0 && Array.isArray(L.quarters); }),
    'U10b 旧档补 companyLedger（12 家公司账本、合理初值）');
  ok(old.board && Object.keys(old.board).length === 12 &&
    Object.keys(old.board).every(function (k) { var B = old.board[k]; return B.seats === 5 && Array.isArray(B.proposals) && B.proxyUntil === 0; }),
    'U10c 旧档补 board（12 家、seats=5/proposals/proxyUntil）');
  ok(Array.isArray(old.facilities) && old.facilities.length === 0 && old.stats.facilityIncome === 0 && old.seq.facility === 0,
    'U10d 旧档补 facilities=[]、stats.facilityIncome=0、seq.facility=0');
  var oldN = old.news[0];
  ok(oldN.cat === 'company' && typeof oldN.tone === 'number' && oldN.tone === 0.2 && oldN.companyId === 'cmp_neu' &&
    oldN.read === false && oldN.scope.companyId === 'cmp_neu', 'U10e 旧新闻补齐 cat/tone/companyId/read（companyId 由 syms 反查）', JSON.stringify({ cat: oldN.cat, tone: oldN.tone, cid: oldN.companyId }));
  var oldStr = JSON.stringify(old);
  MC.migrate(old);
  ok(JSON.stringify(old) === oldStr, 'U10f migrate 幂等（二次调用状态逐字节一致）');

  var old2 = JSON.parse(JSON.stringify(fresh(778)));
  delete old2.companyLedger; delete old2.board; delete old2.facilities; delete old2.news;
  delete old2.stats.facilityIncome; delete old2.seq.facility;
  var retOld2 = null, old2Err = null;
  try { retOld2 = MC.migrate(old2); } catch (e1) { old2Err = e1; }
  ok(!old2Err && retOld2 === old2 && Array.isArray(old2.news) && old2.news.length === 0 && old2.companyLedger && old2.board &&
    Array.isArray(old2.facilities) && old2.stats.facilityIncome === 0 && old2.seq.facility === 0,
    'U10g 缺 news 字段旧档 migrate 不崩并补默认（news=[]/ledger/board/facilities）', old2Err ? String(old2Err) : '');
  var ldOld = MC.load({ v: '0.1.0-exp', state: old });
  ok(ldOld.ok === true && MC.state() === old, 'U10h 旧档 MC.load 成功（初始档版本迁移兜底）', JSON.stringify(ldOld));
  var oldStep = MC.step();
  ok(oldStep.ok === true && oldStep.day === 2 && MC.state().clock.day === 2 &&
    MC.company.list(MC.state()).length === 12 && Array.isArray(MC.state().facilities),
    'U10i 迁移后的旧档可继续 MC.step 推进到 day 2（公司/设施/新闻齐全）', JSON.stringify({ ok: oldStep.ok, day: oldStep.day }));

  var Srt = fresh(20261215);
  Srt.cash = 1e9;
  MC.ops.build(Srt, 'mine', Srt.countries[0].id);
  MC.events.spawn(Srt, tplSearch);
  Srt.clock.day = 90;
  MC.company.dailyAccrue(Srt);
  var saveP1 = MC.save(Srt, 'v03rt');
  var ld1 = MC.load('v03rt');
  var st1 = MC.state();
  ok(ld1.ok === true && st1.facilities.length === 1 && st1.companyLedger[Srt.companies[0].id].quarters.length === 1 &&
    st1.news.length === 1 && st1.board && st1.stats.facilityIncome === 0,
    'U10j save→load 保留 v0.3.0 新字段（facilities/companyLedger/board/news）', JSON.stringify({ ok: ld1.ok, day: ld1.day }));
  var saveP2 = MC.save('v03rt2');
  ok(JSON.stringify(saveP2.state.companyLedger) === JSON.stringify(saveP1.state.companyLedger) &&
    JSON.stringify(saveP2.state.board) === JSON.stringify(saveP1.state.board) &&
    JSON.stringify(saveP2.state.facilities) === JSON.stringify(saveP1.state.facilities) &&
    JSON.stringify(saveP2.state.news) === JSON.stringify(saveP1.state.news) &&
    saveP2.state.stats.facilityIncome === saveP1.state.stats.facilityIncome,
    'U10k save→load→save：新字段往返一致');
  ok(MC.ops.summary(st1).count === 1 && MC.news.summary(st1).total === 1 && MC.company.list(st1).length === 12,
    'U10l 读档后 MC.ops/MC.news/MC.company API 正常');

  /* ---------- U11 同 seed 确定性（新系统）与性能 ---------- */
  function snapV03(S) {
    return JSON.stringify({
      rng: S.rng,
      ledgers: S.companyLedger,
      boards: S.board,
      facilities: S.facilities,
      facilityIncome: S.stats.facilityIncome,
      news: S.news.map(function (n) { return [n.id, n.kind, n.cat, n.tone, n.companyId, n.read]; }),
      companies: S.companies.map(function (c) { return [c.price, c.shares]; })
    });
  }
  var D1 = fresh(4242);
  MC.tickMinute(1440);
  var dSnap1 = snapV03(D1);
  var D2 = fresh(4242);
  MC.tickMinute(1440);
  var dSnap2 = snapV03(D2);
  ok(dSnap1 === dSnap2, 'U11a 同 seed 推进一日：companyLedger/board/facilities/news/ai 回购/价格完全一致', dSnap1.length + '/' + dSnap2.length);
  ok(D1.rng === D2.rng, 'U11b 同 seed 一日后 RNG 状态一致');

  function benchV03(seed) {
    fresh(seed);
    var t0 = Date.now();
    MC.tickMinute(1440);
    return Date.now() - t0;
  }
  var v1 = benchV03(20261214);
  var v2 = benchV03(20261214);
  var vBest = Math.min(v1, v2);
  console.log('  [perf] v0.3.0 1440 tick: run1=' + v1 + 'ms run2=' + v2 + 'ms best=' + vBest + 'ms');
  ok(vBest <= 400, 'U11c 性能：1440 tick ≤ 400ms（含公司账本/设施/新闻日结）', 'best=' + vBest + 'ms (run1=' + v1 + ', run2=' + v2 + ')');
})();

/* ============================ 汇总 ============================ */
console.log('\n----------------------------------------');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) {
  console.log('\n失败明细：');
  failed.forEach(function (x) { console.log(' - ' + x); });
  console.log('\nTESTS FAILED');
  process.exitCode = 1;
} else {
  console.log('ALL OK');
}
