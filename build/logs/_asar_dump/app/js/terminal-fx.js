/* ============================================================================
 * v19.16 · 终端 UI 美术实装 · 行为层
 * ----------------------------------------------------------------------------
 * 参照实现，与 web/terminal-fx.js 同构：window.BakerFX，约 500 行 IIFE。
 *
 * DOM 契约（换皮只改 CSS，不动本文件）：
 *   #top                顶栏，HUD 注入这里
 *   #stats              回合信息文本（取 D\d+ 作为回合号）
 *   #pane-market        行情面板，存在才装载（剧情舞台不受影响）
 *   #btn-next           推进回合
 *   .tbx-board          行情大盘：.tbx-board__k 代码 / .tbx-board__n 大字价
 *   #tbx-rate #tbx-rv #tbx-rq #tbx-rc   大字价 / 方向 / 涨跌幅 / 结算
 *   .tbx-dot>canvas#tbx-dotcv           点阵脉搏 28×10
 *   .tbx-stagger        表格，行入场 stagger
 *   .tbx-seal           存档印章（.on 触发）
 *   .tbx-cmdk           命令面板
 *   body.tbx-on-rain / body.tbx-on-crt / body.tbx-motion-off
 *
 * 性能预算（硬指标）：单帧 JS ≤2ms；常驻 rAF ≤1（这里为 0，点阵只在
 * decorate() 推帧时重绘一次）；CSS 并发动画 ≤8；一次 decorate() 新增 DOM ≤40。
 * ========================================================================== */
(function (global) {
  'use strict';

  var doc = global.document;
  var REDUCE = global.matchMedia
    ? global.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  var FX_KEY = 'tbx.fx';
  var MOTION_KEY = 'tbx.motion';

  /* 点阵规格（§4.3） */
  var DOT_COLS = 28;
  var DOT_ROWS = 10;
  var DOT_W = 196;
  var DOT_H = 70;
  var DOT_PAD = 6;
  var DOT_SIZE = 3;

  var C_ACC = '#f5e300';
  var C_EMPTY = 'rgba(120,125,100,.14)';

  function qs(sel, root) { return (root || doc).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function roundOf() {
    // #stats 里是 `D01<i>/∞</i>`，直接 slice 会得到 `D01/`，故用正则
    var el = qs('#stats');
    var m = el && String(el.textContent || '').match(/D\d+/);
    return m ? m[0] : 'D01';
  }

  /* ------------------------------------------------------------------ 时钟 */

  var clockTimer = null;

  function startClock() {
    var el = qs('.tbx-clock');
    if (!el || clockTimer) return;
    function tick() {
      var d = new Date();
      var hh = String(d.getHours()).padStart(2, '0');
      var mm = String(d.getMinutes()).padStart(2, '0');
      var ss = String(d.getSeconds()).padStart(2, '0');
      el.innerHTML = '<b>' + roundOf() + '</b> · ' + hh + ':' + mm + ':' + ss;
    }
    tick();
    clockTimer = setInterval(tick, 1000);
  }

  /* -------------------------------------------------------- 点阵脉搏（canvas） */

  var dotState = {
    cv: null,
    ctx: null,
    frames: []
  };

  function dotInit() {
    var cv = qs('#tbx-dotcv');
    if (!cv) return;
    var dpr = global.devicePixelRatio || 1;
    cv.width = DOT_W * dpr;
    cv.height = DOT_H * dpr;
    cv.style.width = DOT_W + 'px';
    cv.style.height = DOT_H + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dotState.cv = cv;
    dotState.ctx = ctx;
    dotDraw();                       // 先画一帧静态底纹，保证「非空白」
  }

  function dotColor(row) {
    // 上 1/3 满黄 / 中 1/3 .45 / 下 1/3 .18（行号自下而上）
    if (row >= 7) return C_ACC;
    if (row >= 4) return 'rgba(245,227,0,.45)';
    return 'rgba(245,227,0,.18)';
  }

  function dotDraw() {
    var ctx = dotState.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, DOT_W, DOT_H);
    var stepX = (DOT_W - DOT_PAD * 2) / DOT_COLS;
    var stepY = (DOT_H - DOT_PAD * 2) / DOT_ROWS;
    for (var c = 0; c < DOT_COLS; c++) {
      var v = clamp(dotState.frames[c] || 0, 0, 1);
      var lit = Math.round(v * DOT_ROWS);
      for (var r = 0; r < DOT_ROWS; r++) {
        // r 自下而上：点柱从底部长高，越靠上越亮
        var on = r < lit;
        ctx.fillStyle = on ? dotColor(r) : C_EMPTY;
        ctx.fillRect(
          DOT_PAD + c * stepX + (stepX - DOT_SIZE) / 2,
          DOT_PAD + (DOT_ROWS - 1 - r) * stepY + (stepY - DOT_SIZE) / 2,
          DOT_SIZE,
          DOT_SIZE
        );
      }
    }
  }

  /* 推一帧：新列从右侧挤入，一帧完成，不做补间 */
  function dotPush(value) {
    dotState.frames.push(value);
    while (dotState.frames.length > DOT_COLS) dotState.frames.shift();
    dotDraw();
  }

  /* ------------------------------------------------------------ 行情大盘 */

  /* v19.18 · 读数去闪动 —— 大盘大字价「只写变化、只染方向」。
     旧版每次调用都 remove('tbx-flash') → void offsetWidth（强制回流）→ add，
     而调用方在 2s 轮询 / 每次重渲染 / 每次点击后都会调它，于是「价格没变」
     也整串闪一次亮黄。现在：
       · 文本没变 → 一个字节都不写（不触发 MutationObserver、不重排、不加类）；
       · 真变了 → 交给 fx-price.js 做 220ms 数值插值与 200ms 方向色带；
       · 本文件不再添加 tbx-flash（残留的顺手摘掉）。 */
  /* 数值写入的唯一出口：托管给 fx-price.js（220ms 插值 / 抖动剔除），
     它没加载或拒绝接管时才直写。离散字样（▲ 涨 / — 持平）不走插值。 */
  function putText(el, txt) {
    if (!el) return;
    var t = String(txt);
    var BP = global.BakerPrice;
    if (BP && BP.setText && BP.setText(el, t)) return;
    if (el.textContent !== t) el.textContent = t;
  }

  function setQuote(value, dir, opts) {
    var o = opts || {};
    var rate = qs('#tbx-rate');
    var rv = qs('#tbx-rv');
    var rq = qs('#tbx-rq');
    var rc = qs('#tbx-rc');
    var next = String(o.text != null ? o.text : value);
    if (rate) {
      putText(rate, next);
      if (rate.classList.contains('tbx-flash')) rate.classList.remove('tbx-flash');
    }
    if (rv) {
      var rvTxt = dir === 'up' ? '▲ 涨' : dir === 'down' ? '▼ 跌' : '— 持平';
      if (rv.textContent !== rvTxt) rv.textContent = rvTxt;
      var rvDir = dir || 'flat';
      if (rv.getAttribute('data-dir') !== rvDir) rv.setAttribute('data-dir', rvDir);
    }
    if (rq && o.change != null) {
      var rqTxt = (o.change >= 0 ? '+' : '') + o.change.toFixed(2) + '%';
      putText(rq, rqTxt);
      var rqDir = o.change >= 0 ? 'up' : 'down';
      if (rq.getAttribute('data-dir') !== rqDir) rq.setAttribute('data-dir', rqDir);
    }
    if (rc && o.close != null) putText(rc, String(o.close));
  }

  function cssMs(name, fallback) {
    var raw = getComputedStyle(doc.documentElement).getPropertyValue(name);
    var n = parseFloat(raw);
    if (isNaN(n)) return fallback;
    return raw.indexOf('ms') > -1 ? n : n * 1000;
  }

  function cssNum(name, fallback) {
    var n = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue(name));
    return isNaN(n) ? fallback : n;
  }

  /* -------------------------------------------------------------- 行入场 */

  function stagger(table) {
    if (!table) return;
    var body = table.tBodies && table.tBodies.length ? table.tBodies[0] : table;
    var step = cssMs('--tbx-row-delay', 22);   // §3 D1：22ms/行
    var max = cssNum('--tbx-row-max', 12);     // 12 行后不再延迟
    qsa('tbody tr', table).forEach(function (tr, i) {
      // 用长写：animation 简写会把 animation-delay 一并清空
      tr.style.animationName = 'none';
      tr.style.animationDelay = (i < max ? i * step : max * step) + 'ms';
      void tr.offsetWidth;
      tr.style.animationName = '';
    });
    void body;
  }

  /* ---------------------------------------------------------------- 盖章 */

  function seal(text) {
    var el = qs('.tbx-seal');
    if (!el) return;
    el.textContent = text || ('已存档 · ' + roundOf());
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    // 1.1s 后淡出
    setTimeout(function () {
      el.classList.remove('on');
      el.style.opacity = '';
      el.style.transition = 'opacity 240ms ease-out';
      el.style.opacity = '0';
    }, 1100);
    setTimeout(function () { el.style.transition = ''; }, 1400);
  }

  /* -------------------------------------------------------------- toast 队列 */

  var toastChain = Promise.resolve();

  function toast(message, kind, duration) {
    toastChain = toastChain.then(function () {
      var el = doc.createElement('div');
      el.className = 'tbx-toast';
      if (kind) el.setAttribute('data-kind', kind);
      el.textContent = message;
      doc.body.appendChild(el);
      return new Promise(function (resolve) {
        setTimeout(function () {
          el.style.transition = 'opacity 200ms ease-out';
          el.style.opacity = '0';
          setTimeout(function () {
            if (el.parentNode) el.parentNode.removeChild(el);
            resolve();
          }, 220);
        }, duration || 1700);
      });
    });
    return toastChain;
  }

  /* ------------------------------------------------------------ 命令面板 */

  var paletteState = null;

  function openPalette(items) {
    if (paletteState) closePalette(null);
    var list = items.slice();
    var ov = doc.createElement('div');
    ov.className = 'tbx-cmdk';
    var card = doc.createElement('div');
    card.className = 'tbx-cmdk__card';
    var input = doc.createElement('input');
    input.className = 'tbx-cmdk__input';
    input.type = 'text';
    input.placeholder = '命令…  ↑↓ 选择 · ←→ 跳标签 · Enter 执行 · Esc 关闭';
    input.autocomplete = 'off';
    var ul = doc.createElement('ul');
    ul.className = 'tbx-cmdk__list';
    card.appendChild(input);
    card.appendChild(ul);
    ov.appendChild(card);
    doc.body.appendChild(ov);

    var sel = 0;

    function tags() {
      var out = [];
      list.forEach(function (it) { if (out.indexOf(it.tag) < 0) out.push(it.tag); });
      return out;
    }

    function render() {
      ul.innerHTML = '';
      if (!list.length) {
        var li = doc.createElement('li');
        li.className = 'tbx-cmdk__it';
        li.textContent = '没有匹配的命令';
        ul.appendChild(li);
        return;
      }
      list.forEach(function (it, i) {
        var li = doc.createElement('li');
        li.className = 'tbx-cmdk__it' + (i === sel ? ' on' : '');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', i === sel ? 'true' : 'false');
        var tag = doc.createElement('span');
        tag.className = 'tbx-cmdk__tag';
        tag.textContent = it.tag || '';
        var name = doc.createElement('span');
        name.textContent = it.label || it.name;
        li.appendChild(tag);
        li.appendChild(name);
        if (it.hint) {
          var hint = doc.createElement('span');
          hint.className = 'tbx-cmdk__hint';
          hint.textContent = it.hint;
          li.appendChild(hint);
        }
        li.addEventListener('click', function () { closePalette(it); });
        ul.appendChild(li);
      });
    }

    function filter() {
      var kw = input.value.trim().toLowerCase();
      list = items.filter(function (it) {
        if (!kw) return true;
        return (it.label || it.name).toLowerCase().indexOf(kw) >= 0 ||
               (it.tag || '').toLowerCase().indexOf(kw) >= 0;
      });
      sel = 0;
      render();
    }

    function closePalette(picked) {
      doc.removeEventListener('keydown', onKey, true);
      if (ov.parentNode) ov.parentNode.removeChild(ov);
      paletteState = null;
      if (picked && picked.run) {
        var out = picked.run();
        if (out && out.then) out.catch(function (e) { console.error(e); });
      }
    }

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); closePalette(null); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        // 两栏标签跳转：在分类之间跳
        e.preventDefault();
        var ts = tags();
        if (!ts.length) return;
        var curTag = (list[sel] && list[sel].tag) || ts[0];
        var idx = ts.indexOf(curTag);
        var dir = e.key === 'ArrowRight' ? 1 : -1;
        var next = ts[(idx + dir + ts.length) % ts.length];
        for (var i = 0; i < list.length; i++) {
          if ((list[i].tag || '') === next) { sel = i; break; }
        }
        render();
      }
      else if (e.key === 'Enter') { e.preventDefault(); closePalette(list[sel] || null); }
    }

    input.addEventListener('input', filter);
    ov.addEventListener('click', function (e) { if (e.target === ov) closePalette(null); });
    doc.addEventListener('keydown', onKey, true);
    render();
    input.focus();
    paletteState = { close: closePalette };
  }

  /* ------------------------------------------------------------ 视效档位 */

  function fxLevel() {
    var v = 0;
    try { v = parseInt(localStorage.getItem(FX_KEY) || '0', 10) || 0; } catch (e) { v = 0; }
    return clamp(v, 0, 2);
  }

  function setFx(level) {
    var lv = clamp(level, 0, 2);
    doc.body.classList.toggle('tbx-on-rain', lv >= 1);
    doc.body.classList.toggle('tbx-on-crt', lv >= 2);
    try { localStorage.setItem(FX_KEY, String(lv)); } catch (e) { /* 忽略隐私模式 */ }
    var btn = qs('.tbx-fx');
    if (btn) {
      btn.setAttribute('data-on', lv > 0 ? '1' : '0');
      btn.setAttribute('data-level', String(lv));
      btn.setAttribute('title', '视效档 ' + lv + '（点击切换）');
    }
    return lv;
  }

  function setMotion(on) {
    var state = on == null ? !doc.body.classList.contains('tbx-motion-off') : !!on;
    doc.body.classList.toggle('tbx-motion-off', !state);
    try { localStorage.setItem(MOTION_KEY, state ? 'on' : 'off'); } catch (e) { /* 忽略 */ }
    return state;
  }

  /* ------------------------------------------------------------ HUD 注入 */

  function buildHud() {
    var top = qs('#top');
    if (!top) return null;
    var hud = qs('#tbx-hud');
    if (!hud) {
      hud = doc.createElement('div');
      hud.id = 'tbx-hud';
      hud.className = 'tbx-hud';
      hud.innerHTML =
        '<i class="tbx-lamp" data-state="run" title="行情链路"></i>' +
        '<i class="tbx-lamp" data-state="warn" title="旧账待核"></i>' +
        '<i class="tbx-lamp" data-state="off" title="闸机"></i>' +
        '<span class="tbx-clock">D01 · --:--:--</span>' +
        '<button class="tbx-fx" data-on="0" type="button" title="视效档 0">FX</button>';
      top.appendChild(hud);
      var fxBtn = qs('.tbx-fx', hud);
      fxBtn.addEventListener('click', function () {
        var next = (fxLevel() + 1) % 3;
        setFx(next);
        toast('视效档 ' + next + (next === 0 ? '（关闭）' : next === 1 ? '（雨幕）' : '（雨幕 + CRT）'), 'good');
      });
    }
    startClock();
    setFx(fxLevel());
    return hud;
  }

  /* ---------------------------------------------------------- 回合推进 */

  function advanceTurn() {
    var table = qs('.tbx-stagger');
    if (table) stagger(table);
    var btn = qs('#btn-next');
    if (btn) {
      btn.textContent = '推进回合 · ' + roundOf();
    }
    return true;
  }

  /* --------------------------------------------------------------- 装载 */

  function install(options) {
    var opts = options || {};
    // 守卫：只在行情面板存在时装载，剧情舞台不受影响
    if (!qs('#pane-market')) return null;

    dotInit();
    buildHud();

    // 视效档位与动效开关恢复
    var motion = true;
    try { motion = localStorage.getItem(MOTION_KEY) !== 'off'; } catch (e) { motion = true; }
    setMotion(motion);
    setFx(fxLevel());

    // 命令面板
    var commands = opts.commands || defaultCommands();
    doc.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        openPalette(commands);
      }
    });

    // 推进回合
    var next = qs('#btn-next');
    if (next) next.addEventListener('click', function () { advanceTurn(); });

    // 存档盖章
    qsa('[data-tbx-save]').forEach(function (el) {
      el.addEventListener('click', function () { seal(); });
    });

    stagger(qs('.tbx-stagger'));
    return { advanceTurn: advanceTurn, openPalette: function () { openPalette(commands); } };
  }

  function defaultCommands() {
    return [
      { tag: '回合', label: '推进回合', hint: '#btn-next', run: function () { advanceTurn(); return '已推进。'; } },
      { tag: '回合', label: '存档', hint: '盖印', run: function () { seal(); return '已存档。'; } },
      { tag: '视效', label: '视效档 0/1/2', hint: '雨幕 / CRT', run: function () { return '当前档 ' + fxLevel(); } },
      { tag: '视效', label: '动效开关', hint: '冻结装饰动画', run: function () { return setMotion(null) ? '动效开启。' : '动效已冻结。'; } },
      { tag: '行情', label: '刷新点阵', hint: 'decorate', run: function () { dotPush(Math.random()); return '已推一帧。'; } }
    ];
  }

  global.BakerFX = {
    install: install,
    setQuote: setQuote,
    decorate: dotPush,
    dotPush: dotPush,
    dotDraw: dotDraw,
    /* 适配层用：面板被 ui 重渲染后 canvas 是新的，需要重新绑定 ctx */
    dotInit: dotInit,
    stagger: stagger,
    seal: seal,
    toast: toast,
    openPalette: openPalette,
    setFx: setFx,
    fxLevel: fxLevel,
    setMotion: setMotion,
    advanceTurn: advanceTurn,
    roundOf: roundOf,
    spec: { DOT_COLS: DOT_COLS, DOT_ROWS: DOT_ROWS, DOT_W: DOT_W, DOT_H: DOT_H }
  };
})(window);
