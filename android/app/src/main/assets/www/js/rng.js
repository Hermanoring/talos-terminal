/* MARGIN CALL · TALOS — 确定性随机（无 DOM 依赖，可被 node 直接 require 测试） */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  /* 约定：随机状态只有一个 32 位整数 S.rng，所有函数第一个参数都是含 rng 字段的状态对象 S。
     算法为 mulberry32：周期 2^32，分布均匀、无浮点状态、可 JSON 往返。
     禁止 Math.random / Date.now —— 全项目随机唯一来源就在这里。 */

  var TWO_PI = Math.PI * 2;
  /* 零参兜底：契约 §9 允许 MC.rng.next() / MC.rng.norm() 直接调用（模块级状态，seed 固定） */
  var MOD = { rng: 0 };
  var SPARE = null; /* 注意：这是模块级缓存，engien 在每次 step 前调 resetSpare()；见 NS.resetSpare */

  /* 由 seed 生成初始状态（seed 为 0 时换一个非零常量，避免退化） */
  NS.make = function (seed) {
    var s = (seed | 0) >>> 0;
    if (s === 0) s = 0x9e3779b9;
    /* 先搅两轮，避免相邻 seed 首几个随机数高度相关 */
    s = (Math.imul(s ^ (s >>> 16), 0x21f0aaad) + 0x6d2b79f5) >>> 0;
    s = (Math.imul(s ^ (s >>> 15), 0x735a2d97) + 0x6d2b79f5) >>> 0;
    return s >>> 0;
  };

  /* 取一个 [0,1) 的均匀随机数，并把新状态写回 S.rng */
  NS.next = function (S) {
    if (S == null) S = MOD;
    var a = (S.rng = ((S.rng >>> 0) + 0x6d2b79f5) >>> 0);
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    var out = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    S.rng = a >>> 0;
    return out;
  };

  /* [0,1) 纯函数版：不改 S（用于需要一个「虚拟」随机数但不想推进流水的场合） */
  NS.peek = function (S) {
    if (S == null) S = MOD;
    var a = ((S.rng >>> 0) + 0x6d2b79f5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /* 整数 [0,n) */
  NS.int = function (S, n) {
    if (!(n > 0)) return 0;
    var v = Math.floor(NS.next(S) * n);
    return v >= n ? n - 1 : v;
  };

  /* [a,b) 实数 */
  NS.range = function (S, a, b) {
    return a + (b - a) * NS.next(S);
  };

  /* 标准正态：Box-Muller，每条样本消耗 2 个均匀数（无跨 step 缓存） */
  NS.norm = function (S) {
    var u1 = NS.next(S);
    var u2 = NS.next(S);
    if (u1 < 1e-12) u1 = 1e-12;
    var mag = Math.sqrt(-2 * Math.log(u1));
    return mag * Math.cos(TWO_PI * u2);
  };

  /* 概率 p 命中 */
  NS.chance = function (S, p) {
    if (!(p > 0)) return false;
    if (p >= 1) return true;
    return NS.next(S) < p;
  };

  /* 等概率取数组元素 */
  NS.pick = function (S, arr) {
    if (!arr || !arr.length) return null;
    return arr[NS.int(S, arr.length)];
  };

  /* 按权重取元素；weightFn 可省略（默认读 item.weight） */
  NS.weighted = function (S, arr, weightFn) {
    if (!arr || !arr.length) return null;
    var i, w, total = 0;
    for (i = 0; i < arr.length; i++) {
      w = weightFn ? weightFn(arr[i]) : arr[i].weight;
      if (!(w > 0)) w = 0;
      total += w;
    }
    if (total <= 0) return arr[NS.int(S, arr.length)];
    var r = NS.next(S) * total;
    for (i = 0; i < arr.length; i++) {
      w = weightFn ? weightFn(arr[i]) : arr[i].weight;
      if (!(w > 0)) w = 0;
      if (r < w) return arr[i];
      r -= w;
    }
    return arr[arr.length - 1];
  };

  /* 从数组里不放回地取 k 个（返回新数组，不改原数组） */
  NS.sample = function (S, arr, k) {
    var pool = arr.slice();
    var out = [];
    while (out.length < k && pool.length) {
      out.push(pool.splice(NS.int(S, pool.length), 1)[0]);
    }
    return out;
  };

  /* 正态截断 */
  NS.normClamp = function (S, mu, sigma, lo, hi) {
    var v = mu + sigma * NS.norm(S);
    if (v < lo) v = lo;
    if (v > hi) hi === lo ? (v = lo) : (v = hi);
    return v;
  };

  /* 兼容占位：确保模块不残留跨 step 缓存（当前实现无缓存，保留 API 供 engine 每步调用） */
  NS.resetSpare = function () {
    SPARE = null;
  };

  root.MC.rng = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
