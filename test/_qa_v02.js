/* MARGIN CALL · TALOS — QA v0.2.0 独立不变量核对（qa-v02 临时脚本）
 * 运行：node test/_qa_v02.js      最后一行：PASS n / FAIL m
 * 不修改任何产品代码；只读 MC / MCData 公开契约，独立于 test/mc-engine.test.js 重新断言。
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
function r4(x) { return Math.round(x * 10000) / 10000; }
function fresh(seed) { return MC.newGame({ seed: seed == null ? 20261214 : seed }); }

/* ============ QA1. 同种子确定性（200 分钟快照一致） ============ */
sec('QA1 同种子确定性（200 分钟）');
(function qa1() {
  function snap(S) {
    var out = { clock: S.clock, cash: S.cash, equity: S.equity, instruments: [] };
    S.instruments.forEach(function (ins) {
      var sym = ins.sym;
      var q = MC.market.quote(S, sym);
      var b = MC.market.book(S, sym, 5);
      var t = MC.market.tape(S, sym, 20);
      var kl = {};
      ['1m', '5m', '15m', '1h', '1D'].forEach(function (tf) {
        kl[tf] = MC.market.kline(S, sym, tf, 999).map(function (x) {
          return [x.t, x.o, x.h, x.l, x.c, x.v, x.amt];
        });
      });
      out.instruments.push({
        sym: sym,
        q: [q.last, q.bid, q.ask, q.volume],
        bids: b.bids.map(function (l) { return [l.px, l.qty, l.cum, l.orders.length]; }),
        asks: b.asks.map(function (l) { return [l.px, l.qty, l.cum, l.orders.length]; }),
        tape: t.map(function (e) { return [e.tick, e.px, e.qty, e.side, e.ts]; }),
        kline: kl,
        flow: S.flow && S.flow[sym] ? [S.flow[sym].net, S.flow[sym].buyVol, S.flow[sym].sellVol, S.flow[sym].lastTick] : null,
        agent: S.agents ? S.agents[sym] : null
      });
    });
    return JSON.stringify(out);
  }
  fresh(99); MC.tickMinute(200);
  var s1 = snap(MC.state());
  var full1 = JSON.stringify(MC.state());
  fresh(99); MC.tickMinute(200);
  var s2 = snap(MC.state());
  var full2 = JSON.stringify(MC.state());
  ok(s1 === s2, 'QA1.1 同 seed=99 两局 200 分钟后市场快照完全一致（24 标的报价/5档盘口/tape/K线5周期/flow/agents）', s1.length + ' chars');
  ok(full1 === full2, 'QA1.2 同上：整状态 JSON 逐字节一致（含 journal/rng/lob/kline）', full1.length + ' chars');
  fresh(100); MC.tickMinute(200);
  var s3 = snap(MC.state());
  ok(s1 !== s3, 'QA1.3 不同 seed=100 的市场快照不同（确定性不是常量）', s1.length + ' vs ' + s3.length);
})();

/* ============ QA2. 盘口不变量 ============ */
sec('QA2 盘口不变量（bestBid < bestAsk 且 cum 递增）');
(function qa2() {
  function checkBook(S, sym, tag, bad) {
    var b = MC.market.book(S, sym, 60);
    if (!b || !Array.isArray(b.bids) || !Array.isArray(b.asks)) { bad.push(sym + ':' + tag + ':bad-shape'); return null; }
    function side(rows, dir) {
      var run = 0, prev = dir === 'bid' ? Infinity : -Infinity;
      for (var i = 0; i < rows.length; i++) {
        var l = rows[i];
        if (!(l.qty > 0)) return dir + '#' + i + ' qty<=0';
        if (dir === 'bid' && !(l.px < prev)) return dir + '#' + i + ' px not desc';
        if (dir === 'ask' && !(l.px > prev)) return dir + '#' + i + ' px not asc';
        prev = l.px;
        run = r4(run + l.qty);
        if (Math.abs(run - l.cum) > 1e-4) return dir + '#' + i + ' cum ' + run + ' != ' + l.cum;
        var os = 0;
        for (var j = 0; j < l.orders.length; j++) os += l.orders[j].qty;
        if (Math.abs(r4(os) - l.qty) > 1e-3) return dir + '#' + i + ' qty != sum(orders)';
      }
      return null;
    }
    var e1 = side(b.bids, 'bid'); if (e1) bad.push(sym + ':' + tag + ':' + e1);
    var e2 = side(b.asks, 'ask'); if (e2) bad.push(sym + ':' + tag + ':' + e2);
    if (b.bids.length && b.asks.length) {
      if (!(b.bestBid === b.bids[0].px && b.bestAsk === b.asks[0].px)) bad.push(sym + ':' + tag + ':best!=first');
      if (!(b.bestBid < b.bestAsk)) bad.push(sym + ':' + tag + ':crossed ' + b.bestBid + '/' + b.bestAsk);
      if (Math.abs(b.spread - r2(b.bestAsk - b.bestBid)) > 1e-9) bad.push(sym + ':' + tag + ':spread');
      if (!(b.mid > 0 && b.imbalance >= 0 && b.imbalance <= 1)) bad.push(sym + ':' + tag + ':imb/mid');
    }
    return b;
  }
  fresh(7); MC.tickMinute(200);
  var S = MC.state();
  var bad = [], twoSided = 0;
  S.instruments.forEach(function (ins) {
    var b = checkBook(S, ins.sym, 't200', bad);
    if (b && b.bids.length && b.asks.length) twoSided++;
  });
  ok(bad.length === 0, 'QA2.1 24 标的 × 60 档：px 有序 / qty>0 / cum=Σqty 严格递增 / qty=Σorders / bestBid<bestAsk / spread/mid/imbalance 自洽', 'bad=' + bad.length + (bad.length ? ' → ' + bad.slice(0, 6).join('; ') : ''));
  ok(twoSided >= 20, 'QA2.2 双边有盘口的标的 ≥ 20/24', twoSided + '/24');

  var syms = ['TLX.NEU', 'TLX.IDX', 'TLX.ARS'];
  syms.forEach(function (sym) {
    checkBook(S, sym, 'before', bad);
    var m = MC.market.placeMarket(S, { sym: sym, side: 'buy', qty: 500, owner: 'qa' });
    var b2 = MC.market.book(S, sym, 60);
    ok(m && m.ok === true && m.filled > 0 && b2.bids.length && b2.asks.length && b2.bestBid < b2.bestAsk,
      'QA2.3 ' + sym + ' 市价买 500 冲击后盘口仍不交叉', 'filled=' + m.filled + ' avg=' + (m.avgPx != null ? m.avgPx : m.avg) + ' bid/ask=' + b2.bestBid + '/' + b2.bestAsk);
    MC.tickMinute(10);
    checkBook(MC.state(), sym, 'after10', bad);
  });
  ok(bad.length === 0, 'QA2.4 冲击与 10 tick 推进后盘口不变量仍成立', 'bad=' + bad.length + (bad.length ? ' → ' + bad.slice(0, 6).join('; ') : ''));

  // 限价单入簿后：不交叉 + 自挂单在簿
  fresh(7); MC.tickMinute(20);
  var S2 = MC.state();
  var b0 = MC.market.book(S2, 'TLX.NEU', 5);
  var px = r2(b0.bestBid - 0.50);
  var r = MC.market.placeLimit(S2, { sym: 'TLX.NEU', side: 'buy', qty: 7, px: px, owner: 'qa' });
  var b1 = MC.market.book(S2, 'TLX.NEU', 60);
  var inBook = false;
  b1.bids.forEach(function (l) { l.orders.forEach(function (o) { if (o.id === r.id) inBook = true; }); });
  ok(r.ok && r.resting === true && inBook && b1.bestBid < b1.bestAsk, 'QA2.5 限价买单 ' + px + ' 入簿（id 在簿、盘口不交叉）', 'id=' + r.id + ' bid/ask=' + b1.bestBid + '/' + b1.bestAsk);
})();

/* ============ QA3. MC.step() 日+1 且 kline 1D 新增 ============ */
sec('QA3 MC.step() 日 +1 且 kline 1D 新增');
(function qa3() {
  fresh(7);
  var S = MC.state();
  var d0 = S.clock.day;
  var k0 = MC.market.kline(S, 'TLX.NEU', '1D', 999);
  var s1 = MC.step();
  var k1 = MC.market.kline(S, 'TLX.NEU', '1D', 999);
  ok(s1 && s1.ok === true && S.clock.day === d0 + 1 && S.clock.tick === 1440, 'QA3.1 首次 step：day ' + d0 + '→' + S.clock.day + '，tick=' + S.clock.tick + '（1440）');
  ok(k1.length === k0.length + 1 && k1[k1.length - 1].t === 0, 'QA3.2 首次 step：1D K 线新增 1 根（t=0）', '1D ' + k0.length + '→' + k1.length + ' lastT=' + (k1.length ? k1[k1.length - 1].t : 'n/a'));
  var s2 = MC.step();
  var k2 = MC.market.kline(S, 'TLX.NEU', '1D', 999);
  var asc = true, self = true;
  k2.forEach(function (x, i) {
    if (!(x.h >= Math.max(x.o, x.c) - 1e-9) || !(x.l <= Math.min(x.o, x.c) + 1e-9) || x.v < 0 || x.h < x.l) self = false;
    if (i && !(x.t > k2[i - 1].t)) asc = false;
  });
  ok(s2 && s2.ok === true && S.clock.day === d0 + 2 && S.clock.tick === 2880, 'QA3.3 第二次 step：day ' + d0 + '→' + S.clock.day + '，tick=' + S.clock.tick + '（2880）');
  ok(k2.length === k1.length + 1 && k2[k2.length - 1].t === 1440, 'QA3.4 第二次 step：1D 再新增 1 根（t=1440）', '1D ' + k1.length + '→' + k2.length + ' lastT=' + k2[k2.length - 1].t);
  ok(asc && self, 'QA3.5 1D K 线时间严格升序且 OHLCV 自洽', k2.length + ' bars');
  var q = MC.market.kline(S, 'TLX.NEU', '1D', 1);
  ok(q.length === 1 && q[0].t === 1440, 'QA3.6 kline(1D, n=1) 返回末根升序', JSON.stringify({ t: q[0].t, o: q[0].o, c: q[0].c, v: q[0].v }));
})();

/* ============ QA4. tickMinute(1) 返回 {ok,ticks,tick} ============ */
sec('QA4 tickMinute(1) 返回 {ok,ticks,tick}');
(function qa4() {
  fresh(7);
  var r = MC.tickMinute(1);
  ok(r && r.ok === true && r.ticks === 1 && r.tick === 1, 'QA4.1 tickMinute(1)：ok=true / ticks=1 / tick=1', JSON.stringify({ ok: r.ok, ticks: r.ticks, tick: r.tick, day: r.day }));
  ok(typeof r.tick === 'number' && typeof r.ticks === 'number' && MC.state().clock.tick === 1 && MC.state().clock.day === 1, 'QA4.2 返回值与 S.clock 同步（tick=1, day=1）');
  var r3 = MC.tickMinute(3);
  ok(r3 && r3.ok === true && r3.ticks === 3 && r3.tick === 4 && MC.state().clock.tick === 4, 'QA4.3 tickMinute(3)：ticks=3 / tick=4', JSON.stringify({ ok: r3.ok, ticks: r3.ticks, tick: r3.tick }));
  ok(r && Object.prototype.hasOwnProperty.call(r, 'ok') && Object.prototype.hasOwnProperty.call(r, 'ticks') && Object.prototype.hasOwnProperty.call(r, 'tick'), 'QA4.4 返回对象含 ok/ticks/tick 三个自有键', Object.keys(r).join(','));
})();

/* ============ QA5. 旧存档（v0.1 形状）可 load ============ */
sec('QA5 旧存档（v0.1 形状：无 lob/kline/tape/flow/agents/agentBook）可 load');
(function qa5() {
  fresh(7);
  MC.tickMinute(30);
  var S = MC.state();
  var b0 = MC.market.book(S, 'TLX.NEU', 1);
  var legacyPx = r2(b0.bestBid - 0.50);
  S.orders.push({ id: 'qa-legacy-open', sym: 'TLX.NEU', side: 'buy', type: 'limit', qty: 5, limit: legacyPx, filled: 0, status: 'new', day: S.clock.day, bookId: null });
  var sv = MC.save(S, '__qa_old_tmp');
  var old = JSON.parse(JSON.stringify(sv.state));
  ['lob', 'kline', 'tape', 'flow', 'agents', 'agentBook'].forEach(function (k) { delete old[k]; });
  if (old.settings) delete old.settings.micro;
  old.version = MC.CONST.VERSION;
  var legacyPayload = { v: MC.CONST.VERSION, savedDay: old.clock.day, savedTick: old.clock.tick, seed: old.seed, equity: old.equity, state: old };
  var ld = MC.load(legacyPayload);
  var S2 = MC.state();
  ok(ld && ld.ok === true && ld.code === 'OK', 'QA5.1 load 旧形状存档成功（{v,savedDay,savedTick,seed,equity,state}，state 无新字段）', 'code=' + (ld && ld.code) + ' day=' + (ld && ld.day) + ' tick=' + (S2 && S2.clock && S2.clock.tick));
  ok(!!S2.lob && !!S2.kline && !!S2.tape && !!S2.flow && !!S2.agents && !!S2.agentBook, 'QA5.2 load 后自动补齐 lob/kline/tape/flow/agents/agentBook');
  var kl = S2.kline && S2.kline['TLX.NEU'];
  ok(kl && ['1m', '5m', '15m', '1h', '1D'].every(function (tf) { return Array.isArray(kl[tf]) && kl[tf].length === 0; }), 'QA5.3 迁移后 kline 各周期为空数组（旧存档无历史 bar）', kl ? Object.keys(kl).map(function (tf) { return tf + '=' + kl[tf].length; }).join(' ') : 'none');
  var bo = MC.market.book(S2, 'TLX.NEU', 60);
  var legacyInBook = false;
  bo.bids.concat(bo.asks).forEach(function (l) { l.orders.forEach(function (o) { if (o.id === 'qa-legacy-open') legacyInBook = true; }); });
  var ord = S2.orders.filter(function (x) { return x.id === 'qa-legacy-open'; })[0];
  ok(legacyInBook && ord && ord.bookId === 'qa-legacy-open', 'QA5.4 旧未成交限价单 ' + legacyPx + ' 迁入 LOB 并回填 bookId', 'inBook=' + legacyInBook + ' bookId=' + (ord && ord.bookId));
  ok(ord && S2.orders.filter(function (x) { return x.id === 'qa-legacy-open'; }).length === 1, 'QA5.5 旧订单未被重复创建/丢失');
  var rm = MC.tickMinute(5);
  ok(rm && rm.ok === true && S2.clock.tick === 35 && S2.clock.day === 1, 'QA5.6 迁移后 tickMinute(5) 正常推进（tick 30→' + S2.clock.tick + '）');
  var mr = MC.migrate(S2);
  var count = 0;
  MC.market.book(S2, 'TLX.NEU', 60).bids.forEach(function (l) { l.orders.forEach(function (o) { if (o.id === 'qa-legacy-open') count++; }); });
  ok(mr === S2 && count === 1, 'QA5.7 重复 migrate 幂等（旧挂单仍只有 1 笔）', 'count=' + count);
  // 未知版本头：现状 MIGRATIONS 为空 → E_VERSION（记录风险，供 pack 升版本号时参考）
  var badVer = JSON.parse(JSON.stringify(sv));
  badVer.v = '0.0.0-unknown';
  delete badVer.sha256;
  var vr = MC.load(badVer);
  ok(vr && vr.ok === false && vr.code === 'E_VERSION', 'QA5.8 未知版本头返回 E_VERSION（现状 MIGRATIONS=[]；若升 VERSION 需补 0.1.0-exp→0.2.0 迁移）', 'code=' + (vr && vr.code) + ' VERSION=' + MC.CONST.VERSION);
  MC.deleteSlot('__qa_old_tmp');
})();

/* ============ QA6. MC.slots() 仍能读 localStorage ============ */
sec('QA6 MC.slots() 读取 localStorage');
(function qa6() {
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
    fresh(424242);
    MC.tickMinute(15);
    var S = MC.state();
    S.cash = 12345.67;
    var day = S.clock.day, tick = S.clock.tick;
    var sv = MC.save(S, 'qaSlot');
    var key = 'mc.talos.' + MC.CONST.VERSION + '.qaSlot';
    ok(sv && sv.ok === true && store.getItem(key) != null, 'QA6.1 save 写入 localStorage（键=' + key + '，键数=' + store.length + '）');
    MC.__clearSlotCache();
    var list = MC.slots();
    ok(list.qaSlot && list.qaSlot.exists === true && list.qaSlot.day === day && list.qaSlot.tick === tick, 'QA6.2 清内存槽缓存后 slots() 从 localStorage 读回 qaSlot', JSON.stringify(list.qaSlot));
    fresh(1);
    var ld = MC.load('qaSlot');
    var S3 = MC.state();
    ok(ld.ok === true && S3.clock.day === day && S3.clock.tick === tick && Math.abs(S3.cash - 12345.67) < 1e-6, 'QA6.3 load("qaSlot") 经 localStorage 恢复 day/tick/cash', JSON.stringify({ day: S3.clock.day, tick: S3.clock.tick, cash: S3.cash }));
    MC.deleteSlot('qaSlot');
    MC.__clearSlotCache();
    var list2 = MC.slots();
    ok(!list2.qaSlot && store.getItem(key) == null, 'QA6.4 deleteSlot 后 slots() 与 localStorage 均不可见');
    var raw = store.getItem(key);
    ok(raw == null, 'QA6.5 localStorage 键已清理');
  } finally {
    if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had;
  }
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
