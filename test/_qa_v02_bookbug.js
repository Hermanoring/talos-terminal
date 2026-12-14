/* _qa_v02_bookbug.js — TALOS v0.2.0 独立 QA 复现脚本（只读产品代码，不改 app/）
 * 复现：小时边界空簿补流动性把卖档锚在 0 上（market.js replenishLiquidity），
 * 产生 8.57/17.14/... 的越界卖档，使盘口交叉且玩家市价买单被拒（E_PRICE）。
 * 运行：node test/_qa_v02_bookbug.js   （发现异常退出码 1）
 */
require('../app/js/data.js');
['rng','hash','events','market','trade','finance','insurance','supply','score','engine'].forEach(function(f){ require('../app/js/'+f+'.js'); });
var MC = globalThis.MC;

function anomalies(S) {
  var out = [];
  S.instruments.forEach(function (inst) {
    var b = MC.market.book(S, inst.sym, 60);
    if (!b) return;
    var cross = b.bestBid > 0 && b.bestAsk > 0 && b.bestBid >= b.bestAsk;
    var lowAsk = b.bestAsk > 0 && b.bestAsk < b.last * 0.5;
    var highBid = b.bestBid > 0 && b.bestBid > b.last * 1.5;
    if (cross || lowAsk || highBid) {
      out.push(inst.sym + ' bid=' + b.bestBid + ' ask=' + b.bestAsk + ' last=' + b.last +
        (cross ? ' [cross]' : '') + (lowAsk ? ' [lowAsk]' : '') + (highBid ? ' [highBid]' : ''));
    }
  });
  return out;
}

console.log('== A. seed=7 逐分钟扫描（QNT 181 小时边界 / 200 时点） ==');
MC.newGame({ seed: 7 });
var firstBad = {}, badCount = 0;
for (var t = 1; t <= 200; t++) {
  MC.tickMinute(1);
  var S = MC.state();
  if (t === 180 || t === 181 || t === 200) {
    var raw = S.lob['TLX.QNT'];
    var q = MC.market.quote(S, 'TLX.QNT');
    console.log('t=' + t + ' QNT raw bids=' + raw.bids.length + (raw.bids.length ? (' bestBid=' + raw.bids[0].px) : '') +
      ' asks=' + raw.asks.length + (raw.asks.length ? (' bestAsk=' + raw.asks[0].px + ' worstAsk=' + raw.asks[raw.asks.length - 1].px) : '') +
      ' | quote bid/ask/last=' + q.bid + '/' + q.ask + '/' + q.last);
    if (raw.asks.length && raw.asks[0].px < q.last * 0.5) {
      console.log('        raw asks[0..3]=' + JSON.stringify(raw.asks.slice(0, 4).map(function (l) { return { px: l.px, qty: l.qty, owners: l.orders.map(function (o) { return o.owner; }) }; })));
    }
  }
  if (t === 200) {
    var b = MC.market.book(S, 'TLX.QNT', 60);
    console.log('t=200 MC.market.book QNT: bestBid=' + b.bestBid + ' bestAsk=' + b.bestAsk + ' spread=' + b.spread + ' mid=' + b.mid + ' ask levels=' + b.asks.length + ' bid levels=' + b.bids.length);
    var buy = MC.order({ sym: 'TLX.QNT', side: 'buy', type: 'market', qty: 1, lev: 1 });
    console.log('t=200 MC.order QNT market BUY 1: ok=' + buy.ok + ' code=' + buy.code + ' reason=' + (buy.order && buy.order.reason) + ' filled=' + (buy.order && buy.order.filled));
    var sell = MC.order({ sym: 'TLX.QNT', side: 'sell', type: 'market', qty: 1, lev: 1 });
    console.log('t=200 MC.order QNT market SELL 1: ok=' + sell.ok + ' code=' + sell.code + ' avg=' + (sell.order && sell.order.avgFill) + ' filled=' + (sell.order && sell.order.filled));
    var S3 = MC.state();
    console.log('t=200 market snapshot anomalies: ' + JSON.stringify(anomalies(S3)));
  }
  var hit = anomalies(S);
  for (var i = 0; i < hit.length; i++) {
    var sym = hit[i].split(' ')[0];
    if (!firstBad[sym]) { firstBad[sym] = { tick: t, detail: hit[i] }; badCount++; }
  }
}
console.log('seed=7 tick 1..200 首次异常标的: ' + JSON.stringify(firstBad));

console.log('');
console.log('== B. 其他种子整日 1440 分钟扫描（t=1440） ==');
[1, 2, 3, 7].forEach(function (seed) {
  MC.newGame({ seed: seed });
  for (var t = 1; t <= 1440; t++) MC.tickMinute(1);
  var bad = anomalies(MC.state());
  console.log('seed=' + seed + ' t=1440 anomalies=' + bad.length + (bad.length ? ' :: ' + bad.join(' | ') : ''));
});
console.log('');
console.log('RESULT: TLX.QNT / 多标的在正常推进中会出现越界卖档与盘口交叉（engine market.js replenishLiquidity 空簿补单锚点 0）。');
process.exit(badCount > 0 ? 1 : 0);
