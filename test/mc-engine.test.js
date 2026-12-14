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
  ok(MC.CONST.APP_VERSION === '0.2.0', 'M1 CONST.APP_VERSION=0.2.0', String(MC.CONST.APP_VERSION));
  ok(MC.VERSION === '0.1.0-exp' && MC.CONST.VERSION === MC.VERSION, 'M2 MC.VERSION 别名同源（存档命名空间仍 0.1.0-exp）', MC.VERSION + '/' + MC.CONST.VERSION);
  ok(MC.APP_VERSION === '0.2.0' && MC.CONST.APP_VERSION === '0.2.0' && MC.VERSION === '0.1.0-exp', 'M2b MC.APP_VERSION=0.2.0 且 CONST.VERSION/VERSION 保持 0.1.0-exp（存档空间不变）', MC.APP_VERSION + '/' + MC.VERSION);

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
