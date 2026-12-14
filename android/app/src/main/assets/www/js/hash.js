/* MARGIN CALL · TALOS — 校验与哈希（无 DOM 依赖，可被 node 直接 require 测试） */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  /* ---------- FNV-1a 32 位（给 UI 做行 key / 短指纹，不用于存档校验） ---------- */
  NS.fnv1a = function (str) {
    var s = String(str == null ? '' : str);
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i) & 0xff;
      h = Math.imul(h, 0x01000193) >>> 0;
      /* UTF-16 高位也走一遍，中文才稳定 */
      h ^= (s.charCodeAt(i) >>> 8) & 0xff;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  };

  NS.fnvHex = function (str) {
    var h = NS.fnv1a(str).toString(16);
    while (h.length < 8) h = '0' + h;
    return h;
  };

  /* ---------- SHA-256（纯 JS，UTF-8 编码后摘要，输出小写 hex） ---------- */
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(str) {
    var s = String(str == null ? '' : str);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
          i++;
        } else {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function rotl(x, n) {
    return ((x << n) | (x >>> (32 - n))) >>> 0;
  }

  NS.sha256Hex = function (str) {
    var bytes = utf8Bytes(str);
    var len = bytes.length;
    var totalLen = ((len + 9 + 63) >> 6) << 6; /* 补 0x80 + 8 字节长度后的 64 字节对齐 */
    var msg = new Array(totalLen);
    var i;
    for (i = 0; i < totalLen; i++) msg[i] = 0;
    for (i = 0; i < len; i++) msg[i] = bytes[i] & 0xff;
    msg[len] = 0x80;
    var bitLenHi = Math.floor(len / 536870912); /* len*8 / 2^32 */
    var bitLenLo = (len * 8) >>> 0;
    msg[totalLen - 8] = (bitLenHi >>> 24) & 0xff;
    msg[totalLen - 7] = (bitLenHi >>> 16) & 0xff;
    msg[totalLen - 6] = (bitLenHi >>> 8) & 0xff;
    msg[totalLen - 5] = bitLenHi & 0xff;
    msg[totalLen - 4] = (bitLenLo >>> 24) & 0xff;
    msg[totalLen - 3] = (bitLenLo >>> 16) & 0xff;
    msg[totalLen - 2] = (bitLenLo >>> 8) & 0xff;
    msg[totalLen - 1] = bitLenLo & 0xff;

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var W = new Array(64);

    for (var off = 0; off < totalLen; off += 64) {
      for (i = 0; i < 16; i++) {
        W[i] = ((msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3]) >>> 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = (rotl(W[i - 15], 7) ^ rotl(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
        var s1 = (rotl(W[i - 2], 17) ^ rotl(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = (rotl(e, 6) ^ rotl(e, 11) ^ rotl(e, 25)) >>> 0;
        var ch = ((e & f) ^ (~e & g)) >>> 0;
        var t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        var S0 = (rotl(a, 2) ^ rotl(a, 13) ^ rotl(a, 22)) >>> 0;
        var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e;
        e = (d + t1) >>> 0;
        d = c; c = b; b = a;
        a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }

    var out = '';
    for (i = 0; i < 8; i++) {
      var v = H[i] >>> 0;
      for (var s = 28; s >= 0; s -= 4) {
        out += ((v >>> s) & 0xf).toString(16);
      }
    }
    return out;
  };

  /* 存档封装用的简写：hex 前 16 位足够（非加密场景，仅防手改） */
  NS.short = function (str) {
    return NS.sha256Hex(str).slice(0, 16);
  };

  root.MC.hash = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
