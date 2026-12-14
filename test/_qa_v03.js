/* MARGIN CALL · TALOS — QA v0.3.0 独立不变量核对（qa-v03 探针）
 * 运行：node test/_qa_v03.js      最后一行：PASS n / FAIL m
 * 只读产品对外契约，独立于 test/mc-engine.test.js 重新断言；不改任何产品代码。
 */
'use strict';

require('../app/js/data.js');
['rng', 'hash', 'events', 'market', 'trade', 'finance', 'insurance', 'supply', 'score', 'engine']
  .forEach(function (f) { require('../app/js/' + f + '.js'); });

var MC = globalThis.MC;
var pass = 0, fail = 0, failed = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  :: ' + detail : '')); return true; }
  fail++; failed.push(name);
  console.log('  FAIL ' + name + (detail ? '  :: ' + detail : ''));
  return false;
}
function sec(t) { console.log('\n[' + t + ']'); }
function r2(x) { return Math.round(x * 100) / 100; }
function r6(x) { return Math.round(x * 1e6) / 1e6; }
function fresh(seed) { return MC.newGame({ seed: seed == null ? 20261214 : seed }); }
function finiteAll(o) { return JSON.stringify(o).indexOf('null,"') < 0 && !/NaN|Infinity/.test(JSON.stringify(o)); }

/* ============ QA1. 同 seed 确定性（v0.3 全状态） ============ */
sec('QA1 同 seed 确定性（含公司账本/董事会/设施/新闻）');
(function qa1() {
  fresh(99); for (var k1=0;k1<5;k1++) MC.step();
  var s1 = JSON.stringify(MC.state());
  fresh(99); for (var k1=0;k1<5;k1++) MC.step();
  var s2 = JSON.stringify(MC.state());
  ok(s1 === s2, 'QA1.1 seed=99 两局 5 天后整状态 JSON 逐字节一致', s1.length + ' chars');
  fresh(100); for (var k2=0;k2<5;k2++) MC.step();
  var s3 = JSON.stringify(MC.state());
  ok(s1 !== s3, 'QA1.2 seed=100 快照不同（确定性非常量）', s1.length + ' vs ' + s3.length);
  ok(MC.APP_VERSION === '0.3.0', 'QA1.3 MC.APP_VERSION=0.3.0', String(MC.APP_VERSION));
})();

/* ============ QA2. 公司账本 detail/ledger 结构 ============ */
sec('QA2 MC.company.detail / ledger');
(function qa2() {
  fresh(11);
  var S = MC.state();
  var dId = MC.company.detail(S, 'cmp_neu');
  var dTk = MC.company.detail(S, 'TLX.NEU');
  var dBare = MC.company.detail(S, 'NEU');
  ok(!!dId && typeof dId === 'object', 'QA2.1 detail(S,"cmp_neu") 返回对象', dId ? ('name=' + dId.name + ' sym=' + dId.sym) : 'null');
  ok(!!dTk && dTk.id === 'cmp_neu', 'QA2.2 detail(S,"TLX.NEU") 解析到同一公司', dTk ? ('id=' + dTk.id) : 'null');
  console.log('  info detail(S,"NEU") => ' + (dBare ? JSON.stringify({ id: dBare.id, name: dBare.name }) : 'null'));
  ok(!!dId && dId.ledger && typeof dId.ledger === 'object', 'QA2.3 detail.ledger 存在');
  ok(!!dId && Array.isArray(dId.ledger.quarters) && Array.isArray(dId.quarters), 'QA2.4 detail.ledger.quarters / detail.quarters 为数组', dId ? ('q=' + dId.quarters.length) : '');
  ok(!!dId && typeof dId.price === 'number' && dId.price > 0 && typeof dId.shares === 'number' && dId.shares > 0, 'QA2.5 市值/股价/股本字段', dId ? ('price=' + dId.price + ' shares=' + dId.shares + ' mktCap=' + dId.mktCap) : '');
  var L = MC.company.ledger(S, 'cmp_neu');
  ok(!!L && Array.isArray(L.quarters) && Array.isArray(L.dividends) && Array.isArray(L.buybacks) && typeof L.cash === 'number' && typeof L.equity === 'number', 'QA2.6 ledger(S,id) 结构完整', L ? ('cash=' + L.cash + ' equity=' + L.equity + ' debt=' + L.debt) : '');
  var list = MC.company.list(S);
  ok(Array.isArray(list) && list.length === 12 && list.every(function (x) { return x && x.ledger && Array.isArray(x.quarters); }), 'QA2.7 list 12 家且每家含 ledger/quarters', 'len=' + (list ? list.length : -1));
})();

/* ============ QA3. 董事会 / 要约收购 ============ */
sec('QA3 MC.board 董事会与要约收购');
(function qa3() {
  fresh(21); var S = MC.state();
  var ov0 = MC.board.overview(S, 'cmp_neu');
  ok(!!ov0 && ov0.playerSeats === 0 && Array.isArray(ov0.thresholds) && ov0.seats === 5, 'QA3.1 初始 overview：playerSeats=0 seats=5', ov0 ? ('seats=' + ov0.seats + ' thr=' + JSON.stringify(ov0.thresholds) + ' controlThreshold=' + ov0.controlThreshold) : 'null');
  /* 测试设置：给足现金，用公开 API tenderOffer 取得 ≥5% 仓位（不改 stake 内部字段） */
  S.cash = 1e11;
  var inst = MC.market.find(S, 'TLX.NEU');
  var px = inst.last * 1.10;
  var cashBefore = S.cash;
  var tr = MC.board.tenderOffer(S, 'cmp_neu', 0.06, px);
  ok(tr && tr.ok === true, 'QA3.2 tenderOffer 6% @ 1.10× 成交', tr ? ('ok=' + tr.ok + ' qty=' + tr.qty + ' cost=' + tr.cost + ' pct=' + tr.pct + ' why=' + tr.why) : 'null');
  ok(!!tr && tr.ok && Math.abs((cashBefore - S.cash) - tr.cost) <= 0.02, 'QA3.3 现金扣减 = 成本', tr ? ('Δcash=' + r2(cashBefore - S.cash) + ' cost=' + tr.cost) : '');
  var ov1 = MC.board.overview(S, 'cmp_neu');
  ok(!!ov1 && ov1.playerSeats >= 1, 'QA3.4 买入 ≥5% 后 overview.playerSeats>=1', ov1 ? ('playerSeats=' + ov1.playerSeats + ' stakePct=' + ov1.stakePct + ' ownershipSeats=' + ov1.ownershipSeats + ' control=' + ov1.control) : 'null');
  ok(!!ov1 && ov1.stakePct >= 0.05, 'QA3.5 stakePct≥0.05', ov1 ? String(ov1.stakePct) : '');
  var st = MC.company.stake(S, 'cmp_neu');
  ok(!!st && st.seats === ov1.playerSeats, 'QA3.6 company.stake.seats 与 board.overview 同步', st ? ('shares=' + st.shares + ' pct=' + st.pct + ' seats=' + st.seats) : '');

  /* 低价要约必须被拒且不改持仓/现金 */
  fresh(22); var S2 = MC.state(); S2.cash = 1e11;
  var inst2 = MC.market.find(S2, 'TLX.NEU');
  var lowPx = inst2.last * 1.04;
  var posBefore = JSON.stringify(S2.positions), cashB2 = S2.cash, nOrderBefore = S2.orders.length;
  var trLow = MC.board.tenderOffer(S2, 'cmp_neu', 0.10, lowPx);
  ok(!!trLow && trLow.ok === false && typeof trLow.why === 'string' && trLow.why.length > 0, 'QA3.7 要约价<1.05× → {ok:false,why}', trLow ? ('ok=' + trLow.ok + ' why=' + trLow.why + ' px=' + r2(lowPx) + ' last=' + inst2.last) : 'null');
  ok(JSON.stringify(S2.positions) === posBefore && S2.cash === cashB2 && S2.orders.length === nOrderBefore, 'QA3.8 失败要约不改持仓/现金/订单', 'pos=' + S2.positions.length + ' cashΔ=' + r2(S2.cash - cashB2) + ' orders=' + S2.orders.length);
  /* 越上限 40% 也要拒绝 */
  var trBig = MC.board.tenderOffer(S2, 'cmp_neu', 0.50, inst2.last * 1.2);
  ok(!!trBig && trBig.ok === false && typeof trBig.why === 'string', 'QA3.9 要约>40% → {ok:false,why}', trBig ? ('why=' + trBig.why) : 'null');
  /* 无席位提案被拒 */
  fresh(23); var S3 = MC.state();
  var pr = MC.board.propose(S3, 'cmp_neu', 'buyback', { qty: 1000 });
  ok(!!pr && pr.ok === false && pr.why === '无董事会席位', 'QA3.10 无席位 propose → 无董事会席位', pr ? JSON.stringify({ ok: pr.ok, why: pr.why }) : 'null');
})();

/* ============ QA4. 运营设施 ============ */
sec('QA4 MC.ops 运营设施');
(function qa4() {
  fresh(31); var S = MC.state();
  var kinds = MC.ops.kinds();
  ok(Array.isArray(kinds) && kinds.length === 6, 'QA4.1 kinds().length===6', 'kinds=' + (kinds || []).map(function (k) { return k.kind; }).join(','));
  ok(kinds.every(function (k) { return k.kind && k.name && k.baseCost > 0 && k.baseUpkeep > 0 && k.baseYield > 0 && k.maxLevel === 5; }), 'QA4.2 设施定义字段完整 maxLevel=5');
  /* 现金不足 */
  S.cash = 1000; var facBefore = S.facilities.length;
  var b0 = MC.ops.build(S, 'mine', S.countries[0].id);
  ok(!!b0 && b0.ok === false && b0.why === '现金不足' && S.cash === 1000 && S.facilities.length === facBefore, 'QA4.3 现金不足 build → {ok:false,why:"现金不足"} 且不扣钱', b0 ? JSON.stringify(b0) : 'null');
  /* 成功 */
  S.cash = 500000; var cashB = S.cash;
  var b1 = MC.ops.build(S, 'mine', S.countries[0].id);
  ok(!!b1 && b1.ok === true && b1.facility && b1.facility.kind === 'mine' && b1.facility.level === 1, 'QA4.4 build mine 成功', b1 ? ('id=' + b1.id + ' cost=' + b1.cost) : 'null');
  ok(!!b1 && b1.ok && Math.abs((cashB - S.cash) - b1.cost) <= 0.02 && Math.abs(b1.cost - 60000) <= 0.02, 'QA4.5 现金扣减=成本=baseCost(60000)', 'Δcash=' + r2(cashB - S.cash) + ' cost=' + (b1 ? b1.cost : '?'));
  var sum = MC.ops.summary(S);
  var list = MC.ops.list(S);
  var netOk = list.length === 1 && Math.abs((list[0].incomePerDay - list[0].upkeepPerDay) - sum.netPerDay) <= 0.02;
  ok(sum.count === 1 && sum.byKind.mine === 1 && sum.netPerDay === r2(sum.incomePerDay - sum.upkeepPerDay), 'QA4.6 summary 与设施列表一致', JSON.stringify({ count: sum.count, income: sum.incomePerDay, upkeep: sum.upkeepPerDay, net: sum.netPerDay, byKind: sum.byKind }));
  ok(netOk && list[0].incomePerDay > 0 && list[0].upkeepPerDay > 0, 'QA4.7 单设施日收入/维护与 summary 自洽', list[0] ? ('income=' + list[0].incomePerDay + ' upkeep=' + list[0].upkeepPerDay) : '');
  var u = MC.ops.upgrade(S, b1.id);
  ok(!!u && u.ok === true && u.facility.level === 2 && Math.abs(u.cost - 60000) <= 0.02, 'QA4.8 upgrade 到 Lv2 成本=baseCost×1', u ? ('cost=' + u.cost + ' level=' + u.facility.level) : 'null');
  var cashB2 = S.cash;
  var sold = MC.ops.sell(S, b1.id);
  ok(!!sold && sold.ok === true && S.facilities.length === 0 && Math.abs((S.cash - cashB2) - 60000 * 2 * 0.6) <= 0.02, 'QA4.9 sell 返还 baseCost×level×0.6', sold ? ('refund=' + sold.refund + ' Δcash=' + r2(S.cash - cashB2)) : 'null');
  /* 每日结算：设施净收入进入现金与 stats.facilityIncome */
  fresh(32); var S4 = MC.state(); S4.cash = 500000;
  MC.ops.build(S4, 'warehouse', S4.countries[0].id);
  var cashPreStep = S4.cash, sum4 = MC.ops.summary(S4), fi0 = S4.stats.facilityIncome || 0;
  var st1 = MC.step();
  ok(st1 && st1.ok && !!st1.ops && st1.ops.count === 1, 'QA4.10 step() 含 ops 日结', st1 && st1.ops ? JSON.stringify(st1.ops) : 'null');
  ok(Math.abs((S4.stats.facilityIncome - fi0) - sum4.netPerDay) <= 0.02, 'QA4.11 stats.facilityIncome 累计=日净收入', 'Δ=' + r2(S4.stats.facilityIncome - fi0) + ' netPerDay=' + sum4.netPerDay);
})();

/* ============ QA5. 新闻中心 ============ */
sec('QA5 MC.news 新闻中心');
(function qa5() {
  fresh(41); var S = MC.state();
  for (var k3=0;k3<12;k3++) MC.step();
  var unread = MC.news.unread(S), sum = MC.news.summary(S);
  ok(S.news.length > 0, 'QA5.1 推进 12 天后有新闻', 'news=' + S.news.length);
  var unreadList = MC.news.list(S, { unreadOnly: true });
  ok(unreadList.length === unread, 'QA5.2 list(unreadOnly).length === unread(S)', unreadList.length + ' vs ' + unread);
  ok(sum.total === S.news.length && sum.unread === unread, 'QA5.3 summary total/unread 一致', JSON.stringify(sum));
  var cats = MC.news.categories || [];
  var allCatOk = S.news.every(function (n) { return n.cat && cats.indexOf(n.cat) >= 0 && typeof n.read === 'boolean' && typeof n.tone === 'number'; });
  ok(allCatOk, 'QA5.4 每条新闻有 cat(合法)/read(bool)/tone(number)', 'cats=' + cats.join(','));
  var first = unreadList[0];
  var changed = MC.news.markRead(S, first.id);
  ok(changed === 1 && MC.news.unread(S) === unread - 1, 'QA5.5 markRead 一条 → unread-1', 'changed=' + changed + ' unread ' + unread + '→' + MC.news.unread(S));
  var cleared = MC.news.markAllRead(S);
  ok(MC.news.unread(S) === 0 && MC.news.list(S, { unreadOnly: true }).length === 0, 'QA5.6 markAllRead → unread=0 且无未读列表', 'cleared=' + cleared);
  /* 搜索与过滤（若新闻非空） */
  var one = MC.news.list(S, { limit: 1 })[0];
  if (one) {
    var kw = String(one.title || '').slice(0, 2);
    var qh = kw ? MC.news.list(S, { q: kw.toLowerCase() }).length : 0;
    var qhUpper = kw ? MC.news.list(S, { q: kw.toUpperCase() }).length : 0;
    ok(qh > 0 && qh === qhUpper, 'QA5.7 搜索 q 忽略大小写命中', 'kw=' + kw + ' lower=' + qh + ' upper=' + qhUpper);
    var catList = MC.news.list(S, { cat: one.cat });
    ok(catList.length > 0 && catList.every(function (x) { return x.cat === one.cat; }), 'QA5.8 cat 筛选只返回该类别', 'cat=' + one.cat + ' n=' + catList.length + '/' + S.news.length);
  } else { ok(false, 'QA5.7/5.8 无可测新闻'); }
})();

/* ============ QA6. step() 日累计与季度记录（真实推进 89 天） ============ */
sec('QA6 step() 日累计与季度报表（真实推进到 day 90）');
(function qa6() {
  fresh(51); var S = MC.state();
  var st = MC.step();
  var L0 = S.companyLedger['cmp_neu'];
  ok(st && st.ok && S.clock.day === 2 && L0 && L0.period.revenue > 0 && L0.period.opex > 0, 'QA6.1 第 1 次 step：日累计 revenue/opex>0', L0 ? ('period rev=' + L0.period.revenue + ' opex=' + L0.period.opex + ' dayStart=' + L0.period.dayStart) : '');
  var rev1 = L0.period.revenue;
  MC.step();
  ok(L0.period.revenue > rev1, 'QA6.2 第 2 天继续累计', rev1 + '→' + L0.period.revenue);
  for (var d = 3; d <= 89; d++) MC.step();
  ok(S.clock.day === 90 && S.clock.tick === 89 * 1440, 'QA6.3 推进 89 步后 day=90 tick=' + (89 * 1440), 'day=' + S.clock.day + ' tick=' + S.clock.tick);
  var bad = [], qcount = 0, divcount = 0, checked = 0;
  for (var i = 0; i < S.companies.length; i++) {
    var co = S.companies[i];
    var L = S.companyLedger[co.id];
    if (!L || !Array.isArray(L.quarters) || L.quarters.length < 1) { bad.push(co.id + ':no-quarter'); continue; }
    qcount += L.quarters.length;
    var q = L.quarters[L.quarters.length - 1];
    var base = q.revenue - q.opex;
    /* 季末收盘时的股本：引擎在日结后还会由 AI 回购/增发改变股本，故用当日回购/增发记录还原 */
    var buy90 = 0, iss90 = 0;
    (L.buybacks || []).forEach(function (r) { if (r.day === 90) buy90 += r.shares; });
    (L.issues || []).forEach(function (r) { if (r.day === 90) iss90 += r.shares; });
    var sharesClose = L.shares + buy90 - iss90;
    var taxExp = base > 0 ? r2(base * (L.taxRate != null ? L.taxRate : 0.21)) : 0;
    var netExp = r2(base - taxExp);
    if (q.dayEnd !== 90) bad.push(co.id + ':dayEnd=' + q.dayEnd);
    if (Math.abs(q.tax - taxExp) > 0.02) bad.push(co.id + ':tax ' + q.tax + '!=' + taxExp);
    if (Math.abs(q.netIncome - netExp) > 0.02) bad.push(co.id + ':net ' + q.netIncome + '!=' + netExp);
    if (Math.abs(q.eps - r6(q.netIncome / sharesClose)) > 1e-6) bad.push(co.id + ':eps ' + q.eps + '!=' + r6(q.netIncome / sharesClose));
    if (!(q.revenue >= 0 && q.opex >= 0 && q.cash > 0 && q.equity > 0)) bad.push(co.id + ':neg/NaN');
    if (L.period.revenue > q.revenue * 0.2) bad.push(co.id + ':period-not-reset');
    if (q.netIncome > 0) {
      var lastDiv = L.dividends.length ? L.dividends[L.dividends.length - 1] : null;
      if (lastDiv && lastDiv.day === 90) {
        divcount++;
        var expPs = r6(q.netIncome * (L.payoutRatio != null ? L.payoutRatio : 0.3) / sharesClose);
        if (Math.abs(lastDiv.perShare - expPs) > 2e-6) bad.push(co.id + ':div ps ' + lastDiv.perShare + '!=' + expPs);
      }
      if (q.netIncome <= 0) bad.push(co.id + ':loss-div');
    }
    checked++;
  }
  ok(checked === 12 && qcount >= 12, 'QA6.4 12 家公司各生成季度记录', 'checked=' + checked + ' totalQuarters=' + qcount);
  ok(bad.length === 0, 'QA6.5 季度字段/税/EPS/净利/派息/period 重置全部自洽', bad.length ? bad.join(' | ') : ('dividends@90=' + divcount + ' ✓'));
  ok(finiteAll(S.companyLedger), 'QA6.6 companyLedger 无 NaN/Infinity');
  console.log('  info sample cmp_neu LQ=' + JSON.stringify(S.companyLedger['cmp_neu'].quarters[S.companyLedger['cmp_neu'].quarters.length - 1]));
})();

/* ============ QA7. 旧存档迁移（去掉 v0.3 新字段） ============ */
sec('QA7 旧存档（无 companyLedger/board/facilities/新闻新字段）迁移');
(function qa7() {
  fresh(61); for (var k4=0;k4<8;k4++) MC.step();
  var raw = JSON.parse(JSON.stringify(MC.state()));
  var nNews = raw.news.length;
  delete raw.companyLedger; delete raw.board; delete raw.facilities;
  if (raw.stats) delete raw.stats.facilityIncome;
  if (raw.seq) delete raw.seq.facility;
  raw.news.forEach(function (n) { delete n.cat; delete n.tone; delete n.companyId; delete n.read; });
  var r = MC.load(JSON.stringify({ v: MC.VERSION, state: raw }));
  var S = MC.state();
  ok(!!r && r.ok === true, 'QA7.1 去掉新字段的旧档 MC.load 成功不崩', r ? ('code=' + r.code + ' day=' + r.day + ' equity=' + r.equity) : 'null');
  ok(!!S.companyLedger && Object.keys(S.companyLedger).length === 12, 'QA7.2 companyLedger 自动补齐 12 家', 'keys=' + Object.keys(S.companyLedger || {}).length);
  ok(!!S.board && Object.keys(S.board).length === 12 && S.board[Object.keys(S.board)[0]].seats === 5, 'QA7.3 board 自动补齐 12 家 seats=5', 'keys=' + Object.keys(S.board || {}).length);
  ok(Array.isArray(S.facilities) && S.facilities.length === 0 && typeof S.stats.facilityIncome === 'number', 'QA7.4 facilities=[] / stats.facilityIncome 补齐', 'facilities=' + (S.facilities ? S.facilities.length : 'undef') + ' fi=' + (S.stats ? S.stats.facilityIncome : 'undef'));
  var newsOk = S.news.length === nNews && S.news.every(function (n) { return typeof n.read === 'boolean' && !!n.cat && typeof n.tone === 'number' && Object.prototype.hasOwnProperty.call(n, 'companyId'); });
  ok(newsOk, 'QA7.5 旧新闻补齐 cat/tone/companyId/read', 'news=' + S.news.length + ' sample=' + JSON.stringify(S.news[0] ? { cat: S.news[0].cat, tone: S.news[0].tone, companyId: S.news[0].companyId, read: S.news[0].read } : null));
  var st = MC.step();
  ok(!!st && st.ok === true, 'QA7.6 迁移后 step() 正常推进', st ? ('day=' + st.day + ' cash=' + st.cash) : 'null');
  var det = MC.company.detail(S, 'cmp_neu');
  var ov = MC.board.overview(S, 'cmp_neu');
  ok(!!det && Array.isArray(det.quarters) && !!ov && typeof ov.playerSeats === 'number', 'QA7.7 迁移后 company.detail / board.overview 可用', det ? ('quarters=' + det.quarters.length + ' playerSeats=' + ov.playerSeats) : '');
  var b = MC.ops.build(S, 'warehouse', S.countries[0].id);
  ok(!!b && b.ok === true, 'QA7.8 迁移后可 build 设施', b ? ('id=' + b.id + ' cost=' + b.cost) : 'null');
})();

console.log('\n----------------------------------------------');
console.log('RESULT  PASS ' + pass + '  FAIL ' + fail + '  TOTAL ' + (pass + fail));
if (fail > 0) { console.log('FAILED: ' + failed.join(' | ')); process.exitCode = 1; }
