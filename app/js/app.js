/* MARGIN CALL · TALOS — 启动器（0.1.0-exp）
 * 职责：启动层收起、全局事件委托、快捷键、FX 档位、错误兜底。业务渲染全部在 ui.js / pages.js。
 * 依赖装载顺序：… engine.js → terminal-fx.js → ui.js → pages.js → app.js（docs/endfield-arch.md §10.2）
 */
(function (global) {
  'use strict';

  var doc = global.document;
  if (!doc) return;

  var W = { booted: false, fx: 0 };
  var $ = function (id) { return doc.getElementById(id); };
  var qsa = function (sel, root) {
    return Array.prototype.slice.call((root || doc).querySelectorAll(sel));
  };
  function ui() { return global.MCUI; }
  function toast(msg, kind) { if (ui()) ui().toast(msg, kind); }

  /* ───────────────────────── 启动层：splash + 进度 ─────────────────────── */
  function boot() {
    var pct = $('mc-boot-pct');
    var steps = ['INITIALIZING · TALOS-II', 'LINKING MARKET FEED', 'SEEDING 24 INSTRUMENTS',
      'MOUNTING 16 PANES', 'READY'];
    var n = 0;
    var timer = global.setInterval(function () {
      n++;
      if (pct) pct.textContent = steps[Math.min(n, steps.length - 1)] + (n < steps.length - 1 ? ' · ' + (n * 25) + '%' : '');
      if (n >= steps.length - 1) {
        global.clearInterval(timer);
        finish();
      }
    }, 380);

    function finish() {
      var el = $('mc-boot');
      if (el) el.className = 'mc-boot is-done';
      W.booted = true;
      if (!ui()) {
        var host = doc.querySelector('#mc-page-overview [data-body]');
        if (host) host.innerHTML = '<div class="mc-empty"><b>ui.js 未装载</b><span class="mc-dim mc-fs-11">检查 15 个脚本顺序（§10.2）</span></div>';
        return;
      }
      try {
        ui().boot();
        ui().setSpeed(0);
        var fx = fxGet();
        if (fx) fxApply(fx);
        ui().patch();
      } catch (err) {
        toast('启动失败：' + ((err && err.message) || err), 'bad');
        if (global.console) global.console.error(err);
      }
      /* 首屏提示（只提示一次） */
      try {
        var S = global.G;
        if (S && S.meta && S.meta.flags && S.meta.flags.bankruptcy) {
          toast('上一局已破产 · 建议重开新局', 'bad');
        }
      } catch (e) { /* 静默 */ }
    }
  }

  /* ───────────────────────── 视效档（terminal-fx） ─────────────────────── */
  function fxGet() {
    try { return Number(global.localStorage.getItem('mc.talos.fx') || '0') || 0; } catch (e) { return 0; }
  }
  function fxApply(n) {
    var lv = Math.max(0, Math.min(2, Number(n) || 0));
    W.fx = lv;
    try { global.localStorage.setItem('mc.talos.fx', String(lv)); } catch (e) { /* 忽略 */ }
    if (global.BakerFX && global.BakerFX.setFx) {
      try { global.BakerFX.setFx(lv); } catch (e) { /* 忽略 */ }
    }
    var b = $('btn-fx');
    if (b) {
      b.setAttribute('data-on', lv ? '1' : '0');
      b.setAttribute('data-level', String(lv));
      b.title = '视效档 ' + lv + ' · 点击切换 (F2)';
    }
  }
  function fxCycle() {
    fxApply((W.fx + 1) % 3);
    toast('视效档 ' + W.fx, 'dim');
  }

  /* ───────────────────────── 事件委托 ─────────────────────────────────── */
  function onClick(ev) {
    var el = ev.target;
    /* 1) data-act */
    while (el && el !== doc.body) {
      if (el.getAttribute && el.getAttribute('data-act')) {
        var name = el.getAttribute('data-act');
        /* 表格行内链接不跳转 */
        if (el.tagName === 'A') ev.preventDefault();
        if (ui()) ui().act(name, el);
        return;
      }
      el = el.parentNode;
    }
    /* 2) rail 页面按钮 */
    el = ev.target;
    while (el && el !== doc.body) {
      if (el.getAttribute && el.getAttribute('data-nav')) {
        if (ui() && ui().u && ui().u.groupFirst) {
          var grp = el.getAttribute('data-nav');
          var target = ui().u.groupFirst(grp, ui().page());
          if (target) ui().go(target);
        }
        return;
      }
      if (el.getAttribute && el.getAttribute('data-sub')) {
        if (ui()) ui().go(el.getAttribute('data-sub'));
        return;
      }
      if (el.getAttribute && el.getAttribute('data-page') && !el.closest('#dlg-msg')) {
        if (ui()) ui().go(el.getAttribute('data-page'));
        return;
      }
      if (el.getAttribute && el.getAttribute('data-speed') != null) {
        if (ui()) ui().setSpeed(Number(el.getAttribute('data-speed')));
        return;
      }
      if (el.getAttribute && el.getAttribute('data-msg-tab')) {
        if (ui()) ui().setMsgTab(el.getAttribute('data-msg-tab'));
        qsa('#msg-tabs .mc-tabs__btn').forEach(function (b) {
          b.classList.toggle('on', b === el);
        });
        return;
      }
      el = el.parentNode;
    }
    /* 3) 遮罩空白处关闭 */
    if (ev.target && ev.target.id === 'mc-scrim' && ui()) ui().closeDialog();
  }

  function onChange(ev) {
    var el = ev.target;
    if (!el || !el.getAttribute) return;
    /* 交易台：任何输入/选择变化都重算凭证 */
    var inDesk = el.closest && el.closest('#mc-page-trade');
    if (inDesk || el.getAttribute('data-trade')) {
      if (global.MCPages && global.MCPages.preview && global.G) {
        try { global.MCPages.preview(global.G, global.MCUtil); } catch (e) { /* 输入期容错 */ }
      }
    }
    /* 设置弹窗：主题即时切换 */
    if (el.id === 'set-theme' && ui() && ui().setTheme) {
      ui().setTheme(el.checked ? 'light' : 'dark');
    }
    /* v0.3：公司下拉 / 运营设施下拉 */
    if (el.id === 'mc-company-sel' && ui()) {
      ui().act('cmp-pick', el);
      return;
    }
    if (el.id === 'mc-ops-kind' && ui()) {
      if (ui().keep) ui().keep.opsKind = el.value;
      return;
    }
    if (el.id === 'mc-ops-country' && ui()) {
      if (ui().keep) ui().keep.opsCountry = el.value;
      return;
    }
  }

  function onKey(ev) {
    var tag = (ev.target && ev.target.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (ev.target && ev.target.isContentEditable);
    if (ev.key === 'Escape') {
      if (ui()) { ui().tipOff(); ui().closeDialog(); }
      return;
    }
    if (ev.key === 'F2') { ev.preventDefault(); fxCycle(); return; }
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 's' || ev.key === 'S')) {
      ev.preventDefault();
      if (ui()) ui().openDialog('save');
      return;
    }
    if (typing) return;
    if (ev.key === ' ' || ev.key === 'Spacebar' || ev.key === 'Enter') {
      ev.preventDefault();
      if (ui()) ui().step();
      return;
    }
    if (ev.key === 's' || ev.key === 'S') { if (ui()) ui().openDialog('settings'); return; }
    if (ev.key === 'm' || ev.key === 'M') { if (ui()) ui().openDialog('msg'); return; }
    if (ev.key === ',') { if (ui()) ui().openDialog('settings'); return; }
    if (/^[1-9]$/.test(ev.key) && ui() && ui().u) {
      var pages = ui().u.PAGES;
      var idx = Number(ev.key) - 1;
      if (pages && pages[idx]) { ev.preventDefault(); ui().go(pages[idx]); }
    }
  }

  function bindTop() {
    var b = $('btn-next');
    if (b) b.addEventListener('click', function () { if (ui()) ui().step(); });
    b = $('btn-save');
    if (b) b.addEventListener('click', function () { if (ui()) ui().openDialog('save'); });
    b = $('btn-msg');
    if (b) b.addEventListener('click', function () { if (ui()) ui().openDialog('msg'); });
    b = $('btn-settings');
    if (b) b.addEventListener('click', function () { if (ui()) ui().openDialog('settings'); });
    b = $('btn-fx');
    if (b) b.addEventListener('click', fxCycle);
    b = $('btn-live');
    if (b) b.addEventListener('click', function () { if (ui() && typeof ui().toggleLive === 'function') ui().toggleLive(); });

    var tabs = $('msg-tabs');
    if (tabs) {
      tabs.addEventListener('click', function (ev) {
        var t = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-msg-tab');
        if (!t || !ui()) return;
        ui().setMsgTab(t);
        qsa('#msg-tabs .mc-tabs__btn').forEach(function (x) { x.classList.toggle('on', x === ev.target); });
      });
    }
  }

  function bindHash() {
    global.addEventListener('hashchange', function () {
      if (!ui()) return;
      var id = String(global.location.hash || '').replace('#', '');
      if (id && ui().u && ui().u.PAGES && ui().u.PAGES.indexOf(id) >= 0) ui().go(id, { silent: true });
    });
  }

  /* 错误兜底：不吞异常，但保证界面不白屏 */
  global.addEventListener('error', function (e) {
    if (!W.booted) return;
    var msg = (e && e.message) || '未知错误';
    if (global.console) global.console.error('[TALOS]', e && e.error ? e.error : msg);
    toast('运行时错误：' + msg, 'bad');
  });
  global.addEventListener('unhandledrejection', function (e) {
    if (global.console) global.console.error('[TALOS] promise', e && e.reason);
  });

  function init() {
    bindTop();
    bindHash();
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('change', onChange, true);
    doc.addEventListener('input', onChange, true);
    doc.addEventListener('keydown', onKey);
    /* 启动层进度（若 CSS 动画已完，仍保证状态一致） */
    boot();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : this);
