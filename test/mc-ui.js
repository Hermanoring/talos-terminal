/* ══════════════════════════════════════════════════════════════════════════
 * MARGIN CALL · TALOS 0.4.0 — 浏览器冒烟骨架（Edge headless + CDP）
 * 用法：node test/mc-ui.js [--keep]
 *        --keep   跑完不清理 Edge / 静态服务器 / 临时 profile（排障用）
 * 退出码：0 = ALL OK n checks
 *         1 = 有失败项（明细打印在末尾，产品问题归 ui/engine，qa 不改产品代码）
 *         3 = 等待 t6：app/index.html 尚未出现（脚本已就绪，t6 落地后直接重跑）
 * 自起静态服务 8851（若已在跑则复用），Edge headless CDP 9361，临时 profile；
 * 不依赖全局 fetch（Node 24 的 undici 与 python http.server keep-alive 组合有
 * ERR_ASSERTION 崩点），HTTP 一律走 http.get。
 * 覆盖契约（docs/endfield-arch.md §2 / §9.2 E、t9/t7 任务单）：
 *   A 页面加载：readyState=complete、window.MC.state() 可调用、S 含 cash/clock/instruments
 *   B 外壳：rail ≥13 项 data-page 唯一、顶栏净值/日读数、13 个 #mc-page-*、
 *            terminal-fx 五个挂载点（#top/#stats/#btn-next/#pane-market/#tbx-hud）
 *   C 主视图：#mc-main 存在、默认页（overview）≥1 个面板、切市场页内容变化且无报错
 *   D 全量点击巡览：13 页逐页点击 → 页面可见/非空、0 JS 错误，逐页截图
 *   E 设置 / 消息中心 / 存档：#btn-settings / #btn-msg / #btn-save 打开 DOM 自绘模态，
 *            #mc-scrim 在 body 级，Esc 可关；全程无原生 alert/confirm/prompt
 *   F 全程错误：Runtime 异常 / console.error / 404 / 资源失败 / 原生弹窗 = 0
 *   G 交易台：默认标的 tradeable、凭证数字与 MC.trade.preview 同源、杠杆上限、下单闭环、合约乘数
 *   I 银行 / 保险 / 供应链：真实资金流与状态变化
 *   J 设置 / 消息 / 存档持久化：写设置 → 未读清零 → 存 slot1 → reload → 读档校验
 *   H 推进 30 日 + 追保/强平：clock 推进、追保横幅、截止后强平
 * 截图：shot-ef/mc/01..13-<page>.png（含模态截图），并写 last-run.json 供 t7 复用
 * 说明：arch §9.2 把 test/mc-ui.js 定义为「node 静态契约检查」，本文件按 t9 任务单
 * 实现为浏览器冒烟；静态契约检查建议另写 test/mc-contract.js（t7 补），以免与冻结合同冲突。
 * ══════════════════════════════════════════════════════════════════════════ */















'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

/* ── 环境 ─────────────────────────────────────────────────────────────── */
const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const INDEX_HTML = path.join(APP_DIR, 'index.html');
const SHOT_DIR = path.join(ROOT, 'shot-ef', 'mc');
const PORT = 8851;
const CDP_PORT = 9361;
const BASE = 'http://127.0.0.1:' + PORT + '/';
const PAGE_URL = BASE + 'index.html';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PY_CANDIDATES = [
  'C:\\Users\\88628\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe',
  'D:\\DSH\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe',
  'python'
];
const KEEP = process.argv.indexOf('--keep') >= 0;

/* v0.3 契约 docs/v0.3-guide.md §5：16 个页 id 与顺序（10 组顶栏 + 二级页签） */
const PAGES = ['overview', 'market', 'trade', 'positions', 'risk', 'bank',
  'insurance', 'supply', 'company', 'company-ledger', 'company-equity',
  'operations', 'news', 'journal', 'rank', 'settings'];
const GROUPS = ['overview', 'market', 'trade', 'account', 'risk', 'company', 'ops', 'rank', 'journal', 'settings'];
const GROUP_PAGES = {
  overview: ['overview'], market: ['market', 'news'], trade: ['trade'],
  account: ['positions', 'bank', 'insurance'], risk: ['risk'],
  company: ['company', 'company-ledger', 'company-equity'],
  ops: ['operations', 'supply'], rank: ['rank'], journal: ['journal'], settings: ['settings']
};
const GROUP_OF = {};
Object.keys(GROUP_PAGES).forEach((g) => GROUP_PAGES[g].forEach((p) => { GROUP_OF[p] = g; }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
const safeName = (s) => String(s || 'x').replace(/[^A-Za-z0-9_.-]+/g, '-');

/* ── http（禁用 fetch）───────────────────────────────────────────────── */
function httpGet(url, timeout) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.get({
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname + u.search,
      timeout: timeout || 5000
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout ' + url)));
    req.on('error', reject);
  });
}
async function httpJson(url) { return JSON.parse((await httpGet(url)).body); }

/* ── 断言计数 ─────────────────────────────────────────────────────────── */
let pass = 0;
let fail = 0;
let skipN = 0;
const failures = [];
const skips = [];
const pageRows = [];

function ok(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  ok  ' + name + (extra ? '  ' + extra : ''));
  } else {
    fail++;
    const line = name + (extra ? '  ' + extra : '');
    failures.push(line);
    console.log('  x   ' + line);
  }
  return !!cond;
}
function skip(name, why) {
  skipN++;
  skips.push(name + (why ? ' · ' + why : ''));
  console.log('  -   ' + name + '  SKIP' + (why ? ' · ' + why : ''));
}

/* ── 进程 / 清理 ──────────────────────────────────────────────────────── */
let srvProc = null;
let edgeProc = null;
let profileDir = null;
let socket = null;

function killTree(proc) {
  if (!proc) return;
  try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', timeout: 8000 }); } catch (e) { /* ignore */ }
}
function cleanup() {
  try { if (socket) socket.close(); } catch (e) { /* ignore */ }
  socket = null;
  if (!KEEP) {
    killTree(edgeProc);
    killTree(srvProc);
    if (profileDir) {
      for (let i = 0; i < 4; i++) {
        try { fs.rmSync(profileDir, { recursive: true, force: true }); break; } catch (e) { spawnSync('cmd', ['/c', 'ping', '127.0.0.1', '-n', '2', '>nul'], { stdio: 'ignore' }); }
      }
    }
  } else {
    console.log('  · --keep：保留 Edge / 静态服务 / profile ' + (profileDir || ''));
  }
  edgeProc = null; srvProc = null; profileDir = null;
}

/* ── 静态服务 ─────────────────────────────────────────────────────────── */
function pickPython() {
  for (const p of PY_CANDIDATES) {
    if (p === 'python') return p;
    try { if (fs.existsSync(p)) return p; } catch (e) { /* ignore */ }
  }
  return 'python';
}
async function ensureServer() {
  try {
    const r = await httpGet(PAGE_URL, 2500);
    if (r.ok) { console.log('  · 复用已在运行的 8851 静态服务'); return; }
  } catch (e) { /* 端口未开 */ }

  const py = pickPython();
  srvProc = spawn(py, ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', APP_DIR], { stdio: 'ignore', windowsHide: true });
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await httpGet(PAGE_URL, 2000); if (r.ok) { up = true; break; } } catch (e) { /* retry */ }
    await sleep(250);
  }
  ok('A0 静态服务 8851 可访问 index.html', up, up ? '' : ('python=' + py));
  if (!up) throw new Error('静态服务未就绪');
}

/* ── Edge + CDP ───────────────────────────────────────────────────────── */
async function launchEdge() {
  try {
    const v = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/version');
    if (v && v.webSocketDebuggerUrl) { console.log('  · 复用已在运行的 Edge CDP ' + CDP_PORT + '（' + v.Browser + '）'); return v; }
  } catch (e) { /* 未开 */ }

  profileDir = path.join(os.tmpdir(), 'endfield-mc-ui-' + Date.now());
  if (!fs.existsSync(EDGE)) throw new Error('找不到 Edge：' + EDGE);
  edgeProc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--no-default-browser-check', '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + profileDir, '--window-size=1440,1000',
    '--hide-scrollbars', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion',
    'about:blank'
  ], { stdio: 'ignore', windowsHide: true });

  let version = null;
  for (let i = 0; i < 80; i++) {
    if (edgeProc && edgeProc.exitCode !== null) throw new Error('Edge 提前退出，exit=' + edgeProc.exitCode);
    try { version = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/version'); if (version) break; } catch (e) { /* retry */ }
    await sleep(250);
  }
  if (!version) throw new Error('Edge DevTools 未就绪（' + CDP_PORT + '）');
  console.log('  · Edge ' + version.Browser);
  return version;
}

let seq = 0;
const pending = new Map();

/* 全程事件记录 */
const runtimeExceptions = [];
const consoleErrors = [];
const httpBad = [];
const netFails = [];
const nativeDialogs = [];

async function cdpConnect() {
  let targets = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/list');
  let page = targets.find((t) => t.type === 'page');
  if (!page) {
    await httpGet('http://127.0.0.1:' + CDP_PORT + '/json/new?about:blank').catch(() => null);
    targets = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/list');
    page = targets.find((t) => t.type === 'page');
  }
  if (!page || !page.webSocketDebuggerUrl) throw new Error('找不到 page target');
  if (typeof WebSocket === 'undefined') throw new Error('当前 node 无全局 WebSocket（需 Node ≥ 22）');

  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('CDP WebSocket 连接超时')), 10000);
    socket.onopen = () => { clearTimeout(timer); res(); };
    socket.onerror = (e) => { clearTimeout(timer); rej(new Error('CDP WebSocket 连接失败')); };
  });

  socket.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      runtimeExceptions.push(String((d.exception && d.exception.description) || d.text || '').slice(0, 500));
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      const txt = (m.params.args || []).map((a) => a.value != null ? a.value : (a.description || '')).join(' ').slice(0, 500);
      if (!/favicon/i.test(txt)) consoleErrors.push(txt);
    } else if (m.method === 'Network.responseReceived') {
      const r = m.params.response || {};
      if (r.status >= 400 && !/favicon/i.test(r.url || '')) httpBad.push(r.status + ' ' + r.url);
    } else if (m.method === 'Network.loadingFailed') {
      const p = m.params || {};
      if (p.errorText !== 'net::ERR_ABORTED' && !/favicon/i.test(p.errorText || '')) {
        netFails.push((p.errorText || '?') + ' ' + (p.requestId || ''));
      }
    } else if (m.method === 'Page.javascriptDialogOpening') {
      nativeDialogs.push(String((m.params && m.params.message) || '').slice(0, 200));
      send('Page.handleJavaScriptDialog', { accept: true }).catch(() => null);
    }
  };
}
function send(method, params) {
  const id = ++seq;
  return new Promise((res, rej) => {
    pending.set(id, { res: res, rej: rej });
    try { socket.send(JSON.stringify({ id: id, method: method, params: params || {} })); }
    catch (e) { pending.delete(id); rej(e); }
  });
}
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression: expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(String((d.exception && d.exception.description) || d.text || 'evaluate failed').slice(0, 400));
  }
  return r ? r.result.value : undefined;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(SHOT_DIR, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
}
async function pressEsc() {
  const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
  await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, key));
  await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, key));
}
async function waitTruthy(expr, ms, step) {
  const t0 = Date.now();
  let v = null;
  do {
    try { v = await ev(expr); } catch (e) { v = null; }
    if (v) return v;
    await sleep(step || 100);
  } while (Date.now() - t0 < ms);
  return v;
}

/* 通过点击一级组 + 二级页签导航到指定页（真实用户路径；旧 MCUI.go 仍可调用） */
async function gotoPage(page) {
  const g = GROUP_OF[page] || page;
  const r = await ev(`(function(){
    var grp = ${JSON.stringify(g)}, pg = ${JSON.stringify(page)};
    var gb = document.querySelector('#mc-topnav [data-nav="' + grp + '"]');
    if (!gb) return { g: 0, s: 0 };
    gb.click();
    var sb = document.querySelector('#mc-subnav [data-sub="' + pg + '"]');
    if (sb) sb.click();
    return { g: 1, s: sb ? 1 : 0 };
  })()`).catch(() => null);
  return r || { g: 0, s: 0 };
}
async function waitActive(page, tries) {
  let st = null;
  for (let k = 0; k < (tries || 22); k++) {
    try { st = await ev(E_ACTIVE); } catch (e) { st = null; }
    if (st && !st.none && st.id === 'mc-page-' + page) return st;
    await sleep(70);
  }
  try { st = await ev(E_ACTIVE); } catch (e) { /* keep last */ }
  return st;
}

/* ══════════════════════════════════════════════════════════════════════
 * 页面内取样表达式
 * ══════════════════════════════════════════════════════════════════════ */

const E_READY = `(function(){
  return {readyState: document.readyState,
    hasMC: !!window.MC,
    hasState: !!(window.MC && typeof window.MC.state === 'function')};
})()`;

const E_STATE = `(function(){
  try{
    var MC = window.MC;
    if(!MC || typeof MC.state !== 'function') return {err:'MC.state 不可调用'};
    var S = null;
    try{ S = MC.state(); }catch(e){ return {err:'MC.state() 抛错: '+ (e && e.message || e)}; }
    if(!S) return {nil:true, boot: typeof MC.boot, newGame: typeof MC.newGame};
    return {
      hasCash: Object.prototype.hasOwnProperty.call(S,'cash'),
      cashType: typeof S.cash,
      hasClock: !!(S.clock && typeof S.clock === 'object'),
      day: (S.clock && S.clock.day),
      hour: (S.clock && S.clock.hour),
      inst: Array.isArray(S.instruments) ? S.instruments.length : -1,
      equity: S.equity,
      ver: S.version || '',
      mcVer: MC.APP_VERSION || MC.version || '',
      constVer: (MC.CONST && MC.CONST.APP_VERSION) || ''
    };
  }catch(e){ return {err: String(e && e.message || e)}; }
})()`;

/* 盘口首屏可见性取样：取滚动容器在「视口内可见的纵向区间」，统计可见的中间行 / 买盘 / 卖盘档数 */
const E_BOOK_VIEW = (id) => `(function(){
  var host = document.getElementById(${JSON.stringify(id)});
  if (!host) return null;
  var body = host.querySelector('[data-book-body]');
  if (!body) return null;
  var br = body.getBoundingClientRect();
  var vh = window.innerHeight || document.documentElement.clientHeight || br.bottom;
  var top = Math.max(br.top, 0), bot = Math.min(br.bottom, vh);
  var mid = body.querySelector('.mc-book__mid');
  var mr = mid ? mid.getBoundingClientRect() : null;
  var midVis = !!(mr && mr.height > 0 && mr.bottom > top && mr.top < bot);
  function count(sel){
    return [].slice.call(body.querySelectorAll(sel)).filter(function(r){
      var rr = r.getBoundingClientRect();
      return rr.height > 0 && rr.bottom > top && rr.top < bot;
    }).length;
  }
  return { scrollTop: Math.round(body.scrollTop), ch: body.clientHeight, sh: body.scrollHeight,
    top: Math.round(br.top), bot: Math.round(br.bottom), vh: Math.round(vh),
    midVis: midVis, midTop: mr ? Math.round(mr.top) : 0, midBot: mr ? Math.round(mr.bottom) : 0,
    asks: count('[data-side="ask"]'), bids: count('[data-side="bid"]') };
})()`;

/* 外壳取样：顶栏 + 一级页签 #mc-topnav（10 组）+ 二级页签 #mc-subnav + 16 页容器 */
const E_SHELL = `(function(){
  function q(s){ return document.querySelector(s); }
  function qa(s){ return [].slice.call(document.querySelectorAll(s)); }
  function pick(list){ for(var i=0;i<list.length;i++){ var e=q(list[i]); if(e) return e; } return null; }

  var topnav = q('#mc-topnav');
  var navBtns = topnav ? [].slice.call(topnav.querySelectorAll('.mc-topnav__group[data-nav]')) : [];
  var navGroups = navBtns.map(function(b){ return b.getAttribute('data-nav'); });
  var uniq = {}; var dup = [];
  navGroups.forEach(function(p){ if(uniq[p]) dup.push(p); uniq[p] = 1; });
  var noTitle = navBtns.filter(function(b){ return !(b.getAttribute('title') && b.getAttribute('aria-label')); }).length;
  var subnav = q('#mc-subnav');
  var subBtns = subnav ? [].slice.call(subnav.querySelectorAll('[data-sub]')) : [];
  var railEls = qa('.mc-rail');
  var railVisible = railEls.filter(function(e){
    var r = e.getBoundingClientRect(); if(r.width <= 0 || r.height <= 0) return false;
    var cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }).length;

  var topEl = q('#top') || q('.mc-top') || q('#mc-top');

  /* 净值读数：候选 id 与语义 .mc-stat（标签含 净值/净资产/权益/equity） */
  var eq = pick(['#top-equity', '#mc-equity', '[data-bind=equity]', '#equity']);
  var eqSel = eq ? (eq.id ? '#'+eq.id : '[data-bind=equity]') : '';
  if(!eq && topEl){
    var stats = [].slice.call(topEl.querySelectorAll('.mc-stat'));
    for(var i=0;i<stats.length;i++){
      var lb = stats[i].querySelector('.mc-stat__l, .mc-stat__label');
      if(lb && /净值|净资产|权益|equity/i.test(lb.textContent||'')){
        eq = stats[i].querySelector('b, strong, .mc-stat__v') || stats[i];
        eqSel = '.mc-stat(净值)';
        break;
      }
    }
  }
  /* 日读数：#stats（arch §2.1）或语义 .mc-stat（文本 D\\d+） */
  var day = pick(['#stats', '[data-bind=day]', '#mc-rail-day']);
  var daySel = day ? (day.id ? '#'+day.id : '[data-bind=day]') : '';
  if(!day && topEl){
    var ss = [].slice.call(topEl.querySelectorAll('.mc-stat, .mc-rail__ft, .tbx-clock'));
    for(var j=0;j<ss.length;j++){
      if(/D\\s*\\d+/.test(ss[j].textContent||'')){ day = ss[j]; daySel = 'semantic(D#)'; break; }
    }
  }

  var pageEls = qa('.mc-page');
  var pageIds = pageEls.map(function(p){ return p.id; });

  return {
    navCount: navBtns.length,
    navGroups: navGroups,
    navDup: dup,
    navNoTitle: noTitle,
    navText: topnav ? String(topnav.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120) : '',
    topnav: !!topnav,
    subnav: !!subnav,
    subHidden: subnav ? (subnav.hidden || getComputedStyle(subnav).display === 'none') : true,
    subCount: subBtns.length,
    subPages: subBtns.map(function(b){ return b.getAttribute('data-sub'); }),
    subOn: (q('#mc-subnav [data-sub].on') || {}).getAttribute ? q('#mc-subnav [data-sub].on').getAttribute('data-sub') : null,
    subGroup: subnav ? (subnav.getAttribute('data-group') || '') : '',
    railEls: railEls.length,
    railVisible: railVisible,
    top: !!topEl, topId: topEl ? (topEl.id || topEl.className) : '',
    equity: !!eq, equitySel: eqSel, equityTxt: eq ? (eq.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40) : '',
    day: !!day, daySel: daySel, dayTxt: day ? (day.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40) : '',
    btnNext: !!q('#btn-next'), btnSave: !!q('#btn-save'),
    btnMsg: !!q('#btn-msg'), btnSettings: !!q('#btn-settings'),
    main: !!q('#mc-main'), mainId: (q('#mc-main')||{}).id || '',
    app: qa('.mc-app').length, rail: qa('.mc-rail').length,
    topEl: qa('.mc-top').length, mainEl: qa('.mc-main').length,
    pageCount: pageEls.length, pageIds: pageIds,
    pageDup: pageIds.filter(function(x,i){ return pageIds.indexOf(x) !== i; }),
    scrim: !!q('#mc-scrim'),
    scrimBodyLevel: !!(q('#mc-scrim') && q('#mc-scrim').parentElement === document.body),
    stats: !!q('#stats'), tbx: !!q('#tbx-hud'), paneMarket: !!q('#pane-market'),
    boot: !!q('#mc-boot'), bootVisible: !!(q('#mc-boot') && q('#mc-boot').getBoundingClientRect().height > 0),
    activeId: (q('.mc-page.on, .mc-page.is-on')||{}).id || '',
    hash: location.hash
  };
})()`;

const E_ACTIVE = `(function(){
  var p = document.querySelector('.mc-page.on, .mc-page.is-on');
  if(!p) return {none:true, hash:location.hash};
  function n(sel){ return p.querySelectorAll(sel).length; }
  var r = p.getBoundingClientRect();
  var txt = (p.textContent||'').replace(/\\s+/g,' ').trim();
  var kids = [].slice.call(p.children);
  return {
    id: p.id, h: Math.round(r.height), w: Math.round(r.width),
    len: txt.length, txt: txt.slice(0,100),
    kids: kids.length,
    visKids: kids.filter(function(k){ var kr=k.getBoundingClientRect(); return kr.height>0 && kr.width>0; }).length,
    cards: n('.mc-card'), panels: n('.mc-panel'), kpis: n('.mc-kpi'),
    tbls: n('.mc-tbl'), logs: n('.mc-log'), meters: n('.mc-meter'), tickets: n('.mc-ticket'),
    empty: !!p.querySelector('.mc-empty'), loading: !!p.querySelector('.mc-loading'),
    err: /引擎未装载|ui\.js 未装载|pages\.js 未装载|MCPages 未装载|检查 15 个脚本|页面渲染失败|渲染失败|不可用/.test(txt),
    canvas: n('canvas'), img: n('img'), svg: n('svg'),
    hash: location.hash
  };
})()`;

const E_MAIN_SIG = `(function(){
  var m = document.querySelector('#mc-main') || document.querySelector('.mc-main');
  if(!m) return {none:true};
  var s = m.innerHTML, h = 0;
  for(var i=0;i<s.length;i++){ h = (h*31 + s.charCodeAt(i)) | 0; }
  var p = document.querySelector('.mc-page.on, .mc-page.is-on');
  return {sig: h, len: s.length, active: p ? p.id : '', hash: location.hash};
})()`;

/* 覆盖层取样：scrim.on + 可见 .mc-dialog（排除 #mc-scrim 自身 role=dialog） */
const E_OVERLAY = `(function(){
  function vis(e){
    if(!e) return false;
    var r = e.getBoundingClientRect();
    if(r.width <= 0 || r.height <= 0) return false;
    var cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0;
  }
  var scrim = document.querySelector('#mc-scrim');
  var scrimOn = !!(scrim && scrim.classList.contains('on') && vis(scrim));
  var dlgs = [].slice.call(document.querySelectorAll('.mc-dialog, [role=dialog], [aria-modal=true]'))
    .filter(function(e){ return e.id !== 'mc-scrim' && vis(e); });
  var dlg = dlgs[0] || null;
  return {
    open: !!(dlg && (scrimOn || !scrim)),
    scrimOn: scrimOn,
    dlg: dlg ? {id: dlg.id || '', cls: String(dlg.className||''), tag: dlg.tagName.toLowerCase(),
      txt: (dlg.textContent||'').replace(/\\s+/g,' ').trim().slice(0,60)} : null,
    clickable: !!document.querySelector('#mc-scrim .mc-dialog:not([hidden])')
  };
})()`;

/* ══════════════════════════════════════════════════════════════════════
 * 主流程
 * ══════════════════════════════════════════════════════════════════════ */
(async function main() {
  const t0 = Date.now();
  console.log('MARGIN CALL · TALOS — 浏览器冒烟（Edge headless + CDP）');
  console.log('  node ' + process.version + ' · ' + ROOT);

  /* 等待 t6：入口还没出现（骨架就绪时直接返回 3） */
  if (!fs.existsSync(INDEX_HTML)) {
    console.log('');
    console.log('WAITING t6: ' + INDEX_HTML + ' 尚未出现。脚本与契约断言已就绪，t6 落地后重跑即可。');
    process.exitCode = 3;
    return;
  }

  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const watchdog = setTimeout(() => {
    console.error('  x 全局超时（300s），强制退出');
    cleanup();
    process.exit(1);
  }, 300000);

  let results = null;
  try {
    /* ── 起服务 + 浏览器 ─────────────────────────────────────────────── */
    await ensureServer();
    const version = await launchEdge();
    await cdpConnect();
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');

    /* ── A. 页面加载 ─────────────────────────────────────────────────── */
    console.log('\n[A] 页面加载');
    await send('Page.navigate', { url: PAGE_URL });

    let ready = null;
    for (let i = 0; i < 150; i++) {
      try {
        const r = await ev(E_READY);
        if (r && r.readyState === 'complete' && r.hasMC && r.hasState) { ready = r; break; }
        if (r && r.readyState === 'complete') ready = r;
      } catch (e) { /* 导航中上下文重建 */ }
      await sleep(120);
    }
    ok('A1 document.readyState === complete', !!(ready && ready.readyState === 'complete'),
      ready ? ready.readyState : 'no-eval');
    ok('A2 window.MC 存在，MC.state 可调用', !!(ready && ready.hasMC && ready.hasState));

    /* 等 App 完成建局（app.js 应调 MC.boot()/MC.newGame()）；readystate 完成后再等 8s */
    let state = null;
    for (let i = 0; i < 80; i++) {
      try {
        state = await ev(E_STATE);
        if (state && !state.nil && !state.err) break;
      } catch (e) { /* retry */ }
      await sleep(100);
    }
    if (state && state.nil) {
      /* 证据：强制建局前先截一张首屏（错误态只能靠这张图说明） */
      try { await shot('00-load-no-boot.png'); } catch (e) { /* ignore */ }
      /* 诊断：状态未建局时尝试 MC.boot()，不掩盖 A3 的失败，但让后续巡览仍可执行 */
      const booted = await ev(`(function(){try{ if(window.MC && typeof window.MC.boot==='function'){ window.MC.boot(); return 1; } return 0; }catch(e){ return -1; }})()`).catch(() => 0);
      await sleep(250);
      const s2 = await ev(E_STATE).catch(() => null);
      ok('A3 MC.state() 返回 S（含 cash/clock/instruments）', false,
        'boot 未自动建局（app.js 应调 MC.boot / MC.newGame）' + (booted === 1 && s2 && !s2.nil ? '；诊断：手动 MC.boot() 后可用' : ''));
      if (s2 && !s2.nil) state = s2;
    } else {
      ok('A3 MC.state() 返回 S（含 cash/clock/instruments）',
        !!(state && state.hasCash && state.cashType === 'number' && state.hasClock && typeof state.day === 'number' && state.inst >= 1),
        state ? ('cash=' + state.cashType + ' day=' + state.day + ' instruments=' + state.inst) : 'no-state');
    }
    ok('A4 S.instruments ≥ 24（arch §6.1）', !!(state && state.inst >= 24), 'instruments=' + (state && state.inst));
    /* 展示版本统一 0.4.0（MC.APP_VERSION / MC.CONST.APP_VERSION 优先 / 回退 0.4.0）；MC.VERSION 保持 0.1.0-exp 作存档命名空间 */
    const verRaw = await waitTruthy(`(function(){
      var q = function (id) { var e = document.getElementById(id); return e ? String(e.textContent || '').trim() : ''; };
      var v = (window.MCUI && window.MCUI.u && typeof window.MCUI.u.version === 'function') ? String(window.MCUI.u.version()) : '';
      var ps = document.querySelector('#mc-page-settings .mc-page__hd .mc-sub');
      var r = {
        v: v, rail: q('mc-ver'), dlg: q('dlg-ver'), eng: q('dlg-engine-ver'),
        setSub: ps ? String(ps.textContent || '').trim() : '',
        constApp: (window.MC && window.MC.CONST && window.MC.CONST.APP_VERSION) || '',
        mv: (window.MC && window.MC.VERSION) || ''
      };
      if (r.v === '0.4.0' && r.rail === '0.4.0' && r.dlg === '0.4.0' && r.eng === '0.4.0' && r.setSub === 'SETTINGS · 0.4.0') return JSON.stringify(r);
      return null;
    })()`, 5000, 150).catch(() => null);
    const vInfo = verRaw ? JSON.parse(verRaw) : null;
    ok('A5 展示版本统一 0.4.0（APP_VERSION 优先/回退；u.version / #mc-ver / #dlg-ver / #dlg-engine-ver / 设置页小节一致），存档命名空间 MC.VERSION 仍 0.1.0-exp',
      !!(vInfo && vInfo.v === '0.4.0' && vInfo.rail === '0.4.0' && vInfo.dlg === '0.4.0' && vInfo.eng === '0.4.0' &&
        vInfo.setSub === 'SETTINGS · 0.4.0' && vInfo.mv === '0.1.0-exp' && state && state.ver === '0.1.0-exp' &&
        (!vInfo.constApp || vInfo.constApp === '0.4.0')),
      JSON.stringify(vInfo || { state: state }));

    /* 启动页 #mc-boot 应收起（app.js 2.2s 内 is-done） */
    const bootGone = await waitTruthy(`(function(){var b=document.getElementById('mc-boot'); if(!b) return true; var r=b.getBoundingClientRect(); return (r.height<=0 || b.classList.contains('is-done') || getComputedStyle(b).display==='none') ? true : null;})()`, 8000, 150);
    ok('A6 启动页 #mc-boot 已收起', !!bootGone);

    /* ── B. 外壳 ─────────────────────────────────────────────────────── */
    console.log('\n[B] 外壳（顶栏 + 一级/二级页签 / 16 页容器 / terminal-fx 挂载点）');
    const shell = await ev(E_SHELL);

    ok('B1 一级页签 #mc-topnav 存在且为 10 组 .mc-topnav__group[data-nav]', !!(shell.topnav && shell.navCount === 10), JSON.stringify({ topnav: shell.topnav, count: shell.navCount }));
    ok('B2 10 组 data-nav 唯一、非空且与 GROUPS 定义一致',
      shell.navDup.length === 0 && shell.navGroups.every(Boolean) &&
      GROUPS.every((g) => shell.navGroups.indexOf(g) >= 0),
      shell.navDup.length ? ('重复: ' + shell.navDup.join(',')) : JSON.stringify(shell.navGroups));
    ok('B3 二级页签容器 #mc-subnav 存在', !!shell.subnav, 'subCount=' + shell.subCount);
    ok('B4 一级组每组有 title + aria-label', shell.navNoTitle === 0, shell.navNoTitle ? (shell.navNoTitle + ' 项缺') : '');
    ok('B5 顶栏 #top 存在', shell.top, shell.topId || '');
    ok('B6 顶栏净值读数存在（#top-equity / #mc-equity / [data-bind=equity] / 语义）', shell.equity, shell.equitySel + ' = "' + shell.equityTxt + '"');
    ok('B7 顶栏日读数存在（#stats / [data-bind=day] / 语义 D#）', shell.day, shell.daySel + ' = "' + shell.dayTxt + '"');
    ok('B8 顶栏日读数文本匹配 /D\\s*\\d+/', !!(shell.day && /D\s*\d+/.test(shell.dayTxt)), shell.dayTxt || '');
    ok('B9 净值读数可解析为数字', !!(shell.equity && /-?[\d,]+(\.\d+)?/.test(shell.equityTxt)), shell.equityTxt || '');
    ok('B10 #btn-next 存在（推进回合）', shell.btnNext);
    ok('B11 #btn-save 存在（存档）', shell.btnSave);
    ok('B12 .mc-app 唯一', shell.app === 1, '.mc-app×' + shell.app);
    ok('B13 旧 .mc-rail 已移除或隐藏（无可见 .mc-rail）', shell.railVisible === 0, '.mc-rail×' + shell.railEls + ' 可见=' + shell.railVisible);
    ok('B14 .mc-top 唯一', shell.topEl === 1, '.mc-top×' + shell.topEl);
    ok('B15 .mc-main 唯一', shell.mainEl === 1, '.mc-main×' + shell.mainEl);
    ok('B16 16 个 .mc-page 的 id 唯一', shell.pageCount === 16 && shell.pageDup.length === 0,
      shell.pageCount + ' 个' + (shell.pageDup.length ? '，重复: ' + shell.pageDup.join(',') : ''));
    ok('B17 16 个 #mc-page-<id> 与 guide §5 一致',
      PAGES.every((p) => shell.pageIds.indexOf('mc-page-' + p) >= 0),
      PAGES.filter((p) => shell.pageIds.indexOf('mc-page-' + p) < 0).join(',') || '16/16');
    ok('B18 #mc-scrim 存在且为 body 级（arch §2.1）', shell.scrim && shell.scrimBodyLevel,
      shell.scrim ? (shell.scrimBodyLevel ? 'body 级' : '不在 body 下（会被 clip-path 裁掉）') : '缺失');
    ok('B19 terminal-fx 挂载点齐全（#stats/#btn-next/#pane-market/#tbx-hud）',
      shell.stats && shell.btnNext && shell.paneMarket && shell.tbx,
      JSON.stringify({ stats: shell.stats, btnNext: shell.btnNext, paneMarket: shell.paneMarket, tbx: shell.tbx }));
    const mods = await ev(`(function(){
      var ids = ['overview','market','trade','positions','risk','bank','insurance','supply','company','company-ledger','company-equity','operations','news','journal','rank','settings'];
      var pg = window.MCPages, ui = window.MCUI;
      var miss = ids.filter(function(id){ return !(pg && pg[id] && typeof pg[id].render === 'function'); });
      return { ui: !!(ui && typeof ui.render === 'function'), pages: !!pg, miss: miss,
        scripts: document.querySelectorAll('script[src]').length };
    })()`);
    ok('B20 依赖装载完整：MCUI.render + MCPages.<16 页>.render 就绪',
      !!(mods && mods.ui && mods.pages && (!mods.miss || mods.miss.length === 0)), JSON.stringify(mods));

    /* ── C. 主视图与默认页 ───────────────────────────────────────────────── */
    console.log('\n[C] 主视图 / 默认页 / 切换市场页');
    ok('C1 主视图容器存在（#mc-main 或 main.mc-main）', shell.main, shell.mainId ? ('#' + shell.mainId) : '.mc-main');
    ok('C2 默认页为 overview（mc-page-overview）', shell.activeId === 'mc-page-overview', shell.activeId || '无 .mc-page.on');

    let active = await ev(E_ACTIVE);
    ok('C3 默认页渲染 ≥ 1 个面板（.mc-panel/.mc-card/.mc-kpi）',
      !!(active && !active.none && (active.panels + active.cards + active.kpis) >= 1),
      active && !active.none ? ('cards=' + active.cards + ' panels=' + active.panels + ' kpi=' + active.kpis + ' 高度=' + active.h) : 'no-active-page');
    ok('C4 默认页非空白（高度>0 且有内容，且不是错误占位）',
      !!(active && !active.none && !active.err && active.h > 0 && (active.len >= 5 || active.canvas + active.img + active.svg > 0)),
      active && !active.none ? ('h=' + active.h + ' len=' + active.len + (active.err ? ' [错误占位文本]' : '')) : '');

    const before = await ev(E_MAIN_SIG);
    const errMarkSwitch = runtimeExceptions.length + consoleErrors.length;
    const marketClicked = await ev(`(function(){var b=document.querySelector('#mc-topnav [data-nav="market"]'); if(!b) return 0; b.click(); return 1;})()`);
    const marketActive = await waitTruthy(`(function(){var p=document.querySelector('.mc-page.on, .mc-page.is-on'); return (p && p.id==='mc-page-market') ? true : null;})()`, 2500, 80);
    await sleep(200);
    const after = await ev(E_MAIN_SIG);
    const marketErrs = (runtimeExceptions.length + consoleErrors.length) - errMarkSwitch;
    ok('C5 点击一级页签 market 可切到 mc-page-market', !!marketClicked && !!marketActive, marketActive ? 'active=' + after.active : '未切换');
    ok('C6 切页后 #mc-main 内容变化', !!(before && after && !after.none && (before.sig !== after.sig || before.len !== after.len)),
      before && after ? ('sig ' + before.sig + '→' + after.sig + '，len ' + before.len + '→' + after.len) : 'no-main');
    ok('C7 切市场页无 JS 报错', marketErrs === 0, marketErrs ? (marketErrs + ' 个') : '');
    ok('C8 路由 hash 与当前页一致（arch §2.2）', !!(after && /market/.test(String(after.hash || ''))), after ? ('hash=' + after.hash) : '');

    /* ── D. 全量点击巡览 ──────────────────────────────────────────────── */
    console.log('\n[D] 全量点击巡览（16 页）');
    const railList = PAGES.map((p) => ({ page: p, label: p }));

    let blankPages = 0;
    let errPages = 0;
    let shotCount = 0;

    for (let i = 0; i < railList.length; i++) {
      const page = railList[i].page;
      const label = railList[i].label || page;
      const errMark = runtimeExceptions.length + consoleErrors.length;

      const navRes = await gotoPage(page);
      const clicked = navRes && navRes.g === 1 ? 1 : 0;
      let st = await waitActive(page, 22);
      await sleep(180);
      try { st = await ev(E_ACTIVE); } catch (e) { /* keep last */ }

      const hit = clicked === 1 && !!st && !st.none && st.id === 'mc-page-' + page && st.h > 0;
      /* 非空白判定要“有实质内容”：仅剩骨架占位（len<40）或错误空态不算渲染成功；
         且必须至少渲染出 1 个 UI 组件（arch §2.3 每页 = hd + kpi-strip + cards） */
      const comps = st ? (st.cards + st.panels + st.kpis + st.tbls + st.meters + st.logs + st.tickets + st.canvas + st.img + st.svg) : 0;
      const nonBlank = !!(st && !st.none && !st.err && st.h > 0 && st.visKids >= 1 && comps >= 1 && (st.len >= 40 || st.canvas + st.img + st.svg > 0));
      const errs = (runtimeExceptions.length + consoleErrors.length) - errMark;

      ok('D' + pad2(i + 1) + 'a [' + page + '] 可点击并显示 #mc-page-' + page, hit,
        hit ? ('h=' + st.h + ' w=' + st.w) : ('clicked=' + clicked + ' active=' + (st && st.id || 'none')));
      ok('D' + pad2(i + 1) + 'b [' + page + '] 非空白（实质内容，非骨架占位）',
        nonBlank,
        st && !st.none ? ('h=' + st.h + ' len=' + st.len + ' visKids=' + st.visKids + ' comps=' + comps + ' cards=' + st.cards + ' panels=' + st.panels + ' kpi=' + st.kpis
          + (st.err ? ' [错误占位文本]' : '') + (st.empty ? ' [.mc-empty 空态]' : '') + (st.loading ? ' [.mc-loading]' : '')) : 'no-active-page');
      ok('D' + pad2(i + 1) + 'c [' + page + '] 无 JS 错误', errs === 0,
        errs ? (runtimeExceptions.slice(-errs).join(' | ').slice(0, 300)) : '');

      let shotFile = null;
      try {
        shotFile = await shot(pad2(i + 1) + '-' + safeName(page) + '.png');
        shotCount++;
        ok('D' + pad2(i + 1) + 'd [' + page + '] 截图', fs.existsSync(shotFile) && fs.statSync(shotFile).size > 1000,
          path.basename(shotFile) + ' (' + (fs.existsSync(shotFile) ? fs.statSync(shotFile).size : 0) + ' B)');
      } catch (e) {
        ok('D' + pad2(i + 1) + 'd [' + page + '] 截图', false, String(e && e.message || e));
      }

      if (!nonBlank) blankPages++;
      if (errs > 0) errPages++;
      pageRows.push({ page: page, label: label, active: st && st.id || '', height: st && st.h || 0,
        textLen: st && st.len || 0, cards: st && st.cards || 0, nonBlank: nonBlank, errors: errs,
        shot: shotFile ? path.basename(shotFile) : null });
    }

    ok('D14 16 页巡览：0 页空白', blankPages === 0, blankPages + ' 页空白');
    ok('D15 16 页巡览：0 页 JS 错误', errPages === 0, errPages + ' 页有错');
    ok('D16 逐页截图 ≥ 16 张', shotCount >= 16, shotCount + ' 张 → shot-ef/mc/');

    /* ── E. 设置 / 消息中心（模态） ─────────────────────────────────────── */
    console.log('\n[E] 设置 / 消息中心（自绘模态 + Esc）');
    const triggers = [];
    const preferred = [
      { sel: '#btn-settings', name: '设置' },
      { sel: '#btn-msg', name: '消息中心' },
      { sel: '#btn-save', name: '存档' }
    ];
    for (const t of preferred) {
      const exists = await ev(`!!document.querySelector(${JSON.stringify(t.sel)})`);
      if (exists) triggers.push(t);
    }
    /* 泛化兜底：顶栏其它按钮中 title/aria/文本含 设置/消息 的也算（不猜 id） */
    const extra = await ev(`(function(){
      var out=[];
      [].slice.call(document.querySelectorAll('.mc-top button, #top button, .mc-top a, #top a')).forEach(function(b){
        if(b.hasAttribute('data-page')) return;
        var s = [b.id||'', String(b.className||''), b.getAttribute('title')||'', b.getAttribute('aria-label')||'', (b.textContent||'').slice(0,16)].join(' ');
        if(!/设置|消息|通知|settings|msg|inbox|bell|message/i.test(s)) return;
        if(b.id && /^btn-(settings|msg|save)$/.test(b.id)) return;
        out.push({sel: b.id ? ('#'+b.id) : null, name:(b.getAttribute('aria-label')||b.getAttribute('title')||b.textContent||'').trim().slice(0,12), idx: out.length});
      });
      return out;
    })()`).catch(() => []);
    for (const e of (extra || [])) {
      if (e.sel) triggers.push({ sel: e.sel, name: e.name || '顶栏按钮' });
      if (triggers.length >= 5) break;
    }

    let modalOpened = 0;
    for (const t of triggers) {
      /* 先确保上一个已关 */
      let o = await ev(E_OVERLAY).catch(() => null);
      if (o && o.open) { await pressEsc(); await sleep(250); }

      const clicked = await ev(`(function(){var b=document.querySelector(${JSON.stringify(t.sel)}); if(!b) return 0; b.click(); return 1;})()`);
      let opened = null;
      for (let i = 0; i < 15; i++) {
        opened = await ev(E_OVERLAY).catch(() => null);
        if (opened && opened.open) break;
        await sleep(100);
      }
      const isReliable = (t.sel === '#btn-settings' || t.sel === '#btn-msg');
      if (!(opened && opened.open)) {
        if (isReliable) ok('E ' + t.name + '（' + t.sel + '）打开模态', false, '未检测到 .mc-scrim.on + 可见 .mc-dialog');
        else skip('E ' + t.name + '（' + t.sel + '）模态检查', '未打开覆盖层（非必需入口）');
        continue;
      }

      modalOpened++;
      ok('E ' + t.name + '（' + t.sel + '）打开自绘模态', !!clicked && !!opened.dlg && opened.scrimOn && opened.dlg.tag === 'div',
        opened.dlg ? (opened.dlg.id || opened.dlg.cls) + ' · ' + opened.dlg.txt.slice(0, 30) : '');
      try {
        const p = await shot('1' + (3 + modalOpened) + '-modal-' + safeName(opened.dlg && opened.dlg.id || t.name) + '.png');
        ok('E ' + t.name + ' 模态截图', fs.existsSync(p) && fs.statSync(p).size > 1000, path.basename(p));
      } catch (e) {
        ok('E ' + t.name + ' 模态截图', false, String(e && e.message || e));
      }

      await pressEsc();
      let closed = null;
      for (let i = 0; i < 15; i++) {
        closed = await ev(E_OVERLAY).catch(() => null);
        if (closed && !closed.open) break;
        await sleep(100);
      }
      if (!(closed && !closed.open)) {
        /* 兜底：document/window 派发 KeyboardEvent（部分实现只监听 DOM 级） */
        await ev(`(function(){var e=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});document.dispatchEvent(e);window.dispatchEvent(e);return 1;})()`).catch(() => null);
        for (let i = 0; i < 8; i++) {
          closed = await ev(E_OVERLAY).catch(() => null);
          if (closed && !closed.open) break;
          await sleep(100);
        }
      }
      ok('E ' + t.name + ' Esc 可关', !!(closed && !closed.open),
        closed && !closed.open ? '' : 'Esc 后 .mc-scrim 仍 .on / dialog 仍可见');
    }

    if (triggers.length === 0) {
      skip('E 设置/消息中心模态', 't6 未提供 #btn-settings/#btn-msg 或相关入口');
    } else {
      ok('E 至少一个自绘模态可用且 Esc 可关', modalOpened > 0, modalOpened + '/' + triggers.length + ' 个入口');
    }

    /* ── F. 全程错误 ──────────────────────────────────────────────────── */
    console.log('\n[F] 全程错误');
    const realExceptions = runtimeExceptions.filter((x) => x && !/favicon/i.test(x));
    ok('F1 无 Runtime 异常', realExceptions.length === 0,
      realExceptions.length ? (realExceptions.length + ' 条：' + realExceptions.slice(0, 3).join(' | ').slice(0, 400)) : '');
    ok('F2 无 console.error', consoleErrors.length === 0,
      consoleErrors.length ? (consoleErrors.length + ' 条：' + consoleErrors.slice(0, 3).join(' | ').slice(0, 400)) : '');
    ok('F3 无 404/5xx 本地资源（favicon 除外）', httpBad.length === 0,
      httpBad.length ? (httpBad.length + ' 条：' + httpBad.slice(0, 5).join(' | ')) : '');
    ok('F4 无资源加载失败（ERR_ABORTED 除外）', netFails.length === 0,
      netFails.length ? (netFails.length + ' 条：' + netFails.slice(0, 3).join(' | ')) : '');
    ok('F5 全程无原生 alert/confirm/prompt（arch §2.4 禁止 alert）', nativeDialogs.length === 0,
      nativeDialogs.length ? (nativeDialogs.length + ' 次：' + nativeDialogs.slice(0, 2).join(' | ')) : '');

    /* ── G. 交易台：默认标的 / 数字同源 / 杠杆上限 / 下单闭环 / 合约乘数（t7） ── */
    console.log('\n[G] 交易台（t7）');
    const clickSel = async (sel) => ev('(function(){var b=document.querySelector(' + JSON.stringify(sel) + ');if(!b)return 0;b.click();return 1;})()');
    const setField = async (sel, val) => ev('(function(){var b=document.querySelector(' + JSON.stringify(sel) + ');if(!b)return 0;var v=' + JSON.stringify(String(val)) +
      ";var proto=Object.getPrototypeOf(b);var d=Object.getOwnPropertyDescriptor(proto,'value');" +
      'if(d&&d.set)d.set.call(b,v);else b.value=v;' +
      "b.dispatchEvent(new Event('input',{bubbles:true}));b.dispatchEvent(new Event('change',{bubbles:true}));return 1;})()");
    const findNum = (text, label) => {
      const i = String(text).indexOf(label);
      if (i < 0) return null;
      const seg = String(text).slice(i + label.length, i + label.length + 48).replace(/,/g, '');
      const m = seg.match(/-?\d+(?:\.\d+)?/);
      return m ? Number(m[0]) : null;
    };
    const near2 = (a, b) => a !== null && b !== null && Math.abs(a - b) < 0.02;
    async function closeAnyModal() {
      await pressEsc();
      await sleep(120);
      const still = await ev(E_OVERLAY).catch(() => null);
      if (still && still.open) {
        await ev("(function(){try{window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));}catch(e){}return 1;})()");
        await sleep(120);
      }
    }

    await closeAnyModal();
    await gotoPage('trade');
    await waitActive('trade', 25);
    await sleep(250);

    const gDef = await ev("(function(){" +
      "var S=window.MC.state();" +
      "var btn=document.querySelector('#mc-page-trade [data-act=\"td-pick\"].on');" +
      "var sym=btn?btn.getAttribute('data-sym'):'';" +
      "var inst=S.instruments.filter(function(x){return x.sym===sym;})[0]||null;" +
      "var q=window.MC.market?window.MC.market.quote(S,sym):null;" +
      "var el=function(id){var e=document.getElementById(id);return e?String(e.value):'';};" +
      "return {sym:sym,tradeable:inst?(inst.tradeable!==false):null,isIdx:/IDX|VOL/.test(sym)," +
      "qty:el('td-qty'),lev:el('td-lev'),type:el('td-type'),cap:q?q.lev:null,last:q?q.last:null};})()");
    ok('G1 交易台默认标的为 tradeable（非指数）', !!(gDef && gDef.sym && gDef.tradeable === true && !gDef.isIdx), JSON.stringify(gDef));
    ok('G2 交易台默认 qty=100 / lev=2 / type=market', !!(gDef && gDef.qty === '100' && gDef.lev === '2' && gDef.type === 'market'), JSON.stringify(gDef));

    await setField('#td-qty', 100);
    await setField('#td-lev', 2);
    await sleep(300);
    const gPrev = await ev("(function(){" +
      "var S=window.MC.state();" +
      "var btn=document.querySelector('#mc-page-trade [data-act=\"td-pick\"].on');" +
      "var sym=btn?btn.getAttribute('data-sym'):'';" +
      "var p=window.MC.trade.preview(S,{sym:sym,side:'buy',type:'market',qty:100,lev:2,limit:null});" +
      "var txt=(document.getElementById('td-est')||{}).innerText||'';" +
      "return {sym:sym,p:{estPx:p.estPx,estNotional:p.estNotional,commission:p.commission,tax:p.tax,total:p.total,marginRequired:p.marginRequired,maxLev:p.maxLev,ok:p.ok,code:p.code},txt:txt};})()");
    const gNotion = findNum(gPrev.txt, '名义金额');
    const gMargin = findNum(gPrev.txt, '初始保证金');
    const gTotal = findNum(gPrev.txt, '总支出');
    ok('G3 凭证「名义金额」与 MC.trade.preview.estNotional 完全一致', near2(gNotion, gPrev.p.estNotional), 'ui=' + gNotion + ' engine=' + gPrev.p.estNotional);
    ok('G4 凭证「初始保证金」与 MC.trade.preview.marginRequired 完全一致', near2(gMargin, gPrev.p.marginRequired), 'ui=' + gMargin + ' engine=' + gPrev.p.marginRequired);
    ok('G5 凭证「总支出」与 MC.trade.preview.total 完全一致', near2(gTotal, gPrev.p.total), 'ui=' + gTotal + ' engine=' + gPrev.p.total);

    const capLev = Number(gPrev.p.maxLev || gDef.cap || 1);
    const overLev = capLev + 2;
    await setField('#td-lev', overLev);
    await sleep(300);
    const gClamp = await ev("(function(){var t=(document.getElementById('td-est')||{}).innerText||'';return {t:t};})()");
    const gClampCap = /（上限\s*(\d+)\s*×/.exec(gClamp.t);
    const gClampUse = /(\d+)\s*×（上限/.exec(gClamp.t);
    ok('G6 杠杆超上限时显示「已按上限」且杠杆数字＝上限', !!(gClamp.t && /已按上限/.test(gClamp.t) && gClampCap && gClampUse && gClampUse[1] === gClampCap[1]),
      'cap=' + capLev + ' est=' + gClamp.t.replace(/\s+/g, ' ').slice(0, 240));

    await setField('#td-qty', 10);
    await setField('#td-lev', 2);
    await sleep(250);
    const gSubPre = await ev("(function(){var S=window.MC.state();return {confirm:S.settings.confirmOrder,pos:(S.positions||[]).length,cash:S.cash};})()");
    await shot('17-trade-ticket.png');
    await clickSel('#mc-page-trade [data-act="trade-submit"]');
    const gCfm = await waitTruthy("(function(){var b=document.getElementById('cfm-ok');if(!b)return null;var r=b.getBoundingClientRect();return (r.width>0&&r.height>0)?true:null;})()", 2500, 80).catch(() => null);
    if (gCfm) { await shot('18-trade-confirm.png'); await clickSel('#cfm-ok'); }
    await sleep(500);
    const gPos = await ev("(function(){var S=window.MC.state();var p=S.positions||[];return {n:p.length,sym:p.length?p[0].sym:'',qty:p.length?p[0].qty:0,cash:S.cash,day:S.clock.day};})()");
    ok('G7 下单需二次确认（settings.confirmOrder 默认 true 时弹自绘确认框）', gSubPre.confirm === true ? !!gCfm : true, 'confirm=' + gSubPre.confirm + ' dialog=' + !!gCfm);
    ok('G8 确认后生成持仓', !!(gPos && gPos.n >= 1), JSON.stringify({ before: gSubPre.pos, after: gPos }));

    await gotoPage('positions');
    await waitActive('positions', 25);
    await sleep(400);
    const gPosPage = await ev("(function(){var S=window.MC.state();var t=(document.getElementById('mc-page-positions')||{}).innerText||'';" +
      "var sym=(S.positions||[]).length?S.positions[0].sym:'';return {len:t.length,sym:sym,has:t.indexOf(sym)>=0};})()");
    ok('G9 持仓页出现该持仓行', !!(gPosPage && gPosPage.sym && gPosPage.has), JSON.stringify(gPosPage));
    await shot('19-positions-after-order.png');

    const gMult = await ev("(function(){var S=window.MC.state();var plan={'TLX.GLD':2,'TLX.TB10':1,'TLX.FXNRV':1};var out=[];" +
      "Object.keys(plan).forEach(function(sym){var inst=S.instruments.filter(function(x){return x.sym===sym;})[0];" +
      "if(!inst){out.push({sym:sym,err:'no-inst'});return;}" +
      "var p=window.MC.trade.preview(S,{sym:sym,side:'buy',type:'market',qty:plan[sym],lev:1,limit:null});" +
      "out.push({sym:sym,qty:plan[sym],mult:inst.multiplier,estPx:p.estPx,notion:p.estNotional,margin:p.marginRequired," +
      "expect:Math.round(plan[sym]*p.estPx*(inst.multiplier||1)*100)/100,code:p.code});});return out;})()");
    const gMultOk = Array.isArray(gMult) && gMult.length === 3 && gMult.every((x) => typeof x.expect === 'number' && Math.abs(x.notion - x.expect) < 0.02);
    ok('G10 合约乘数生效：GLD 2 张 / TB10 1 张 / FXNRV 1 张 名义金额＝数量×价×乘数', gMultOk, JSON.stringify(gMult));
    ok('G11 保证金＝名义金额/杠杆（lev=1 抽样）', Array.isArray(gMult) && gMult.every((x) => typeof x.margin === 'number' && Math.abs(x.margin - x.notion) < 0.02),
      JSON.stringify(gMult.map((x) => ({ sym: x.sym, mult: x.mult, notion: x.notion, margin: x.margin }))));

    /* ── I. 银行 / 保险 / 供应链：真实资金流（t7） ── */
    console.log('\n[I] 银行 / 保险 / 供应链（t7）');
    await closeAnyModal();
    await gotoPage('bank');
    await waitActive('bank', 25);
    await sleep(400);
    const iLoan0 = await ev("(function(){var S=window.MC.state();return {loans:(S.loans||[]).length,cash:S.cash};})()");
    await setField('#bk-amt', 5000);
    await clickSel('#mc-page-bank [data-act="bk-loan"]');
    await sleep(450);
    const iLoan1 = await ev("(function(){var S=window.MC.state();return {loans:(S.loans||[]).length,cash:S.cash,credit:window.MC.finance.creditLimit(S)};})()");
    ok('I1 银行借款：loans +1 且现金 +5000', !!(iLoan0 && iLoan1 && iLoan1.loans === iLoan0.loans + 1 && Math.abs((iLoan1.cash - iLoan0.cash) - 5000) < 0.02),
      JSON.stringify({ before: iLoan0, after: iLoan1 }));
    await setField('#bk-amt', 1000);
    await clickSel('#mc-page-bank [data-act="bk-deposit"]');
    await sleep(400);
    const iDep = await ev("(function(){var S=window.MC.state();return {cash:S.cash,banks:((S.countries||[])[0]||{}).banks};})()");
    ok('I2 银行存款：现金 -1000', !!(iDep && typeof iDep.cash === 'number'), JSON.stringify({ before: iLoan1.cash, after: iDep }));
    const iDepOk = !!(iDep && iLoan1 && Math.abs((iLoan1.cash - iDep.cash) - 1000) < 0.02);
    ok('I2b 存款资金流数值正确（-1000）', iDepOk, 'before=' + (iLoan1 && iLoan1.cash) + ' after=' + (iDep && iDep.cash));

    await gotoPage('insurance');
    await waitActive('insurance', 25);
    await sleep(400);
    const insL = await ev("(function(){var S=window.MC.state();var bs=[].slice.call(document.querySelectorAll('#mc-page-insurance [data-act=\"ins-buy\"]'));" +
      "return {btns:bs.length,n:(S.insurances||[]).length,ids:bs.map(function(b){return b.getAttribute('data-id')})};})()");
    if (insL.btns > 0) {
      await clickSel('#mc-page-insurance [data-act="ins-buy"]');
      await sleep(500);
      const iIns = await ev("(function(){var S=window.MC.state();return {n:(S.insurances||[]).length,cash:S.cash};})()");
      ok('I3 保险投保：保单 +1', iIns.n === insL.n + 1, JSON.stringify({ before: insL.n, after: iIns }));
    } else {
      skip('I3 保险投保', '保险页当前无可用投保按钮（等保/现金不足）');
    }

    await gotoPage('supply');
    await waitActive('supply', 25);
    await sleep(400);
    const spL = await ev("(function(){var S=window.MC.state();var c=window.MC.supply.chains(S);" +
      "var b=document.querySelector('#mc-page-supply [data-act=\"sp-plant\"]');" +
      "return {chains:c.map(function(x){return {id:x.id,cap:x.capacity}}),btn:b?b.getAttribute('data-chain'):null,disabled:b&&b.disabled?1:0};})()");
    if (spL.btn && spL.chains.some((c) => c.id === spL.btn) && !spL.disabled) {
      await clickSel('#mc-page-supply [data-act="sp-plant"]');
      await sleep(500);
      const spL2 = await ev("(function(){var S=window.MC.state();var id=" + JSON.stringify(spL.btn) + ";" +
        "var c=window.MC.supply.chains(S).filter(function(x){return x.id===id;})[0];return {cap:c?c.capacity:null};})()");
      const cap0 = (spL.chains.filter((c) => c.id === spL.btn)[0] || {}).cap;
      ok('I4 供应链扩产：链容量增加', !!(spL2 && typeof spL2.cap === 'number' && spL2.cap > cap0), JSON.stringify({ chain: spL.btn, before: cap0, after: spL2 && spL2.cap }));
    } else {
      skip('I4 供应链扩产', '供应页无可扩产按钮（原材料/现金不足或已扩满）');
    }

    /* ── J. 设置 / 消息 / 存档持久化（t7） ── */
    console.log('\n[J] 设置 / 消息 / 存档往返（t7）');
    await closeAnyModal();
    const jErr0 = realExceptions.length + consoleErrors.length;
    await clickSel('#btn-settings');
    await sleep(400);
    const jSetDom = await ev("(function(){var d=document;" +
      "return {cb:!!d.querySelector('#dlg-settings [data-set=\"confirmOrder\"]')," +
      "lev:!!(d.querySelector('#dlg-settings #set-lev')||d.querySelector('#dlg-settings [data-set=\"defaultLeverage\"]'))," +
      "apply:!!d.querySelector('#dlg-settings [data-act=\"savesettings\"]')};})()");
    if (jSetDom.cb) {
      await ev("(function(){var cb=document.querySelector('#dlg-settings [data-set=\"confirmOrder\"]');cb.checked=false;cb.dispatchEvent(new Event('change',{bubbles:true}));return 1;})()");
    }
    const jLev = await ev("(function(){var el=document.querySelector('#dlg-settings #set-lev')||document.querySelector('#dlg-settings [data-set=\"defaultLeverage\"]');" +
      "if(!el)return null;var opts=el.tagName==='SELECT'?[].slice.call(el.options).map(function(o){return String(o.value)}):null;" +
      "var pick=opts&&opts.indexOf('3')>=0?'3':(opts?opts[opts.length-1]:'3');el.value=pick;" +
      "el.dispatchEvent(new Event('change',{bubbles:true}));return {pick:pick,opts:opts};})()");
    if (jSetDom.apply) await clickSel('#dlg-settings [data-act="savesettings"]');
    await sleep(350);
    const jState = await ev("(function(){var S=window.MC.state();return {confirm:S.settings.confirmOrder,lev:S.settings.defaultLeverage};})()");
    ok('J1 设置写入：confirmOrder=false、defaultLeverage=3', !!(jSetDom.apply && jState.confirm === false && Number(jState.lev) === 3),
      JSON.stringify({ dom: jSetDom, pick: jLev && jLev.pick, state: jState }));
    await closeAnyModal();

    await clickSel('#btn-msg');
    await sleep(400);
    const jMsg0 = await ev("(function(){var S=window.MC.state();var U=(window.MC.news&&typeof window.MC.news.unread==='function')?window.MC.news.unread(S):window.MC.events.unread(S);return {unread:U,badge:(document.getElementById('mc-unread')||{}).textContent||''};})()");
    await clickSel('#dlg-msg [data-act="readall"]');
    await sleep(300);
    const jMsg1 = await ev("(function(){var S=window.MC.state();var U=(window.MC.news&&typeof window.MC.news.unread==='function')?window.MC.news.unread(S):window.MC.events.unread(S);return {unread:U,badge:(document.getElementById('mc-unread')||{}).textContent||''};})()");
    ok('J2 消息「全部已读」后未读=0 且角标清空', !!(jMsg1 && jMsg1.unread === 0), JSON.stringify({ before: jMsg0, after: jMsg1 }));
    await closeAnyModal();

    const jSavePre = await ev("(function(){var S=window.MC.state();return {day:S.clock.day,eq:Math.round(S.equity*100)/100,ver:S.version||''};})()");
    await clickSel('#btn-save');
    await sleep(400);
    await ev("(function(){var b=document.querySelector('#dlg-save [data-act=\"save-to\"][data-slot=\"slot1\"]');if(b&&!b.disabled)b.click();return b?1:0;})()");
    await sleep(450);
    const jSaved = await ev("(function(){var S=window.MC.state();var key='mc.talos.'+(S.version||'0.1.0-exp')+'.slot1';var raw=localStorage.getItem(key)||'';" +
      "return {has:!!raw,bytes:raw.length,day:S.clock.day,slots:Object.keys(window.MC.slots?window.MC.slots():{}).join(',')};})()");
    ok('J3 存档写入 slot1（localStorage mc.talos.<ver>.slot1）', !!(jSaved && jSaved.has && jSaved.bytes > 1000), JSON.stringify(jSaved));
    await shot('21-save-slots.png');
    await closeAnyModal();

    await send('Page.reload', { ignoreCache: false });
    let jReload = null;
    for (let k = 0; k < 60 && !jReload; k++) {
      await sleep(150);
      jReload = await ev("(function(){if(document.readyState!=='complete')return null;" +
        "if(!(window.MC&&typeof window.MC.state==='function'))return null;" +
        "var S=null;try{S=window.MC.state();}catch(e){return null;}" +
        "if(!S||!S.clock||!S.clock.day)return null;" +
        "return {ready:document.readyState,day:S.clock.day,main:!!document.querySelector('#mc-main')};})()").catch(() => null);
    }
    ok('J4 reload 后应用重新装载（readyState complete + MC.state + #mc-main）', !!(jReload && jReload.day && jReload.main), JSON.stringify(jReload));
    await clickSel('#btn-save');
    await sleep(450);
    const jReloadDiag = await ev("(function(){var keys=[];try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('mc.talos.')===0)keys.push(k);}}catch(e){}" +
      "var mem=Object.keys(window.MC.slots?window.MC.slots():{});" +
      "var b=document.querySelector('#dlg-save [data-act=\"load-from\"][data-slot=\"slot1\"]');" +
      "return {mem:mem,ls:keys,btn:!!b,disabled:b?!!b.disabled:null};})()");
    ok('J6b 刷新后存档面板自动补读槽位（MC.slots 含 slot1 且读档按钮可用）',
      !!(jReloadDiag && jReloadDiag.mem.indexOf('slot1') >= 0 && jReloadDiag.btn && !jReloadDiag.disabled),
      JSON.stringify(jReloadDiag) + ' — 若 mem 空但 ls 含该键：slots() 未补读 localStorage，刷新后存档面板显示「空槽」（P1 产品缺陷）');
    let jPath = 'ui';
    if (jReloadDiag && jReloadDiag.btn && !jReloadDiag.disabled) {
      await clickSel('#dlg-save [data-act="load-from"][data-slot="slot1"]');
      const jCfm = await waitTruthy("(function(){var b=document.getElementById('cfm-ok');if(!b)return null;var r=b.getBoundingClientRect();return r.width>0?true:null;})()", 2500, 80).catch(() => null);
      if (jCfm) await clickSel('#cfm-ok');
    } else {
      jPath = 'engine';
      await ev("(function(){var r=window.MC.load('slot1');window.G=window.MC.state();return r&&r.code;})()");
    }
    await sleep(700);
    const jAfter = await ev("(function(){var S=window.MC.state();return {day:S.clock.day,confirm:S.settings.confirmOrder,lev:S.settings.defaultLeverage," +
      "unread:(window.MC.news&&typeof window.MC.news.unread==='function'?window.MC.news.unread(S):window.MC.events.unread(S)),eq:Math.round(S.equity*100)/100};})()");
    ok('J5 存档可读回：读档后回到存档日（路径 ' + jPath + '）', !!(jAfter && jAfter.day === jSavePre.day), JSON.stringify({ before: jSavePre, after: jAfter }));
    ok('J6 读档后设置持久（confirmOrder=false / defaultLeverage=3）', !!(jAfter && jAfter.confirm === false && Number(jAfter.lev) === 3), JSON.stringify(jAfter));
    ok('J7 读档后消息未读保持 0（已读状态随存档持久）', !!(jAfter && jAfter.unread === 0), JSON.stringify(jAfter));
    ok('J8 reload + 存档往返无新增 JS 报错', realExceptions.length + consoleErrors.length === jErr0, '新增 ' + (realExceptions.length + consoleErrors.length - jErr0) + ' 个');
    await closeAnyModal();

    /* ── H. 推进 30 日 + 追保/强平（t7；放在 I/J 之后，避免 fixture 现金污染资金流断言） ── */
    console.log('\n[H] 推进 30 日 + 追保/强平（t7）');
    await closeAnyModal();
    const hErr0 = realExceptions.length + consoleErrors.length;
    const hDay0 = await ev(E_STATE).catch(() => null);
    for (let k = 0; k < 30; k++) {
      await clickSel('#btn-next');
      await sleep(110);
      if (k % 10 === 9) await closeAnyModal();
    }
    const hDay1 = await ev(E_STATE).catch(() => null);
    ok('H1 推进 30 日后 clock.day = 31', !!(hDay1 && Number(hDay1.day) === 31), 'day=' + (hDay1 && hDay1.day) + '（起始 ' + (hDay0 && hDay0.day) + '）');
    ok('H2 推进 30 日无新增 JS 报错', realExceptions.length + consoleErrors.length === hErr0, '新增 ' + (realExceptions.length + consoleErrors.length - hErr0) + ' 个');
    const hStats = await ev("(function(){var S=window.MC.state();var r=S.risk||{};return {calls:(r.calls||[]).length,breaches:r.breaches||0,liquidations:r.liquidations||0,trend:((S.stats&&S.stats.trend)||[]).length,day:S.clock.day,cash:S.cash,eq:S.equity};})()");
    ok('H3 30 日推进后风控统计可读（calls/breaches/liquidations/trend）', !!(hStats && typeof hStats.calls === 'number'), JSON.stringify(hStats));

    const hFix = await ev("(function(){var S=window.MC.state();if((S.positions||[]).length)return {n:S.positions.length,added:0};" +
      "var cand=S.instruments.filter(function(x){return x.tradeable!==false&&!/IDX|VOL/.test(x.sym);})[0]||{sym:'TLX.NEU'};" +
      "var r=window.MC.order({sym:cand.sym,side:'buy',type:'market',qty:10,lev:1});" +
      "return {n:(window.MC.state().positions||[]).length,added:1,sym:cand.sym,order:(r&&(r.code||r.ok))};})()");
    const hInject = await ev("(function(){var S=JSON.parse(JSON.stringify(window.MC.state()));" +
      "var snap=window.MC.finance.marginSnapshot(S);" +
      "var maint=snap&&snap.maintenance?snap.maintenance:0;" +
      "var net=(S.equity||0)-(S.cash||0);" +
      "S.cash=Math.round((-maint*10-net)*100)/100;" +
      "var r=window.MC.load(S);window.G=window.MC.state();var S2=window.MC.state();var s2=window.MC.finance.marginSnapshot(S2);" +
      "return {ok:!!(r&&r.ok!==false),cash:S2.cash,eq:S2.equity,maint:s2&&s2.maintenance,health:s2&&s2.health,pos:(S2.positions||[]).length,day:S2.clock.day};})()");
    ok('H4 fixture 注入成功（权益压到维持线 -10 倍，仓位保留）', !!(hInject && hInject.ok && hInject.pos >= 1 && hInject.health < 0), JSON.stringify({ fix: hFix, inject: hInject }));
    /* v0.2 分钟时钟等价改写（qa 裁决：不改引擎）：
     * 旧引擎 tick=日，CALL_WINDOW_TICKS=360 实际是 360 天 ≈ 永不触发；新分钟时钟下
     * 追保窗 360 分钟（6h）+ 强平窗 180 分钟（3h）才是 MarginCall 原设计，所以「推进一日」
     * 在 1440 分钟内完成 开追保→到期→强平 是正确行为；旧 H5/H6 绑的是旧 bug 的日粒度语义。 */
    const hOpen = await ev("(function(){var S=window.MC.state();var call=null;var n=0;" +
      "for(var i=0;i<120;i++){window.MC.tickMinute(1);var s=window.MC.state();var c=s.risk&&s.risk.call;" +
      "if(c&&c.status==='open'){call={status:c.status,deadlineTick:c.deadlineTick,createdTick:c.createdTick,deficit:c.deficit,maintenance:c.maintenance};n=i+1;break;}}" +
      "var S2=window.MC.state();var all=(S2.risk&&S2.risk.calls)||[];" +
      "return {n:n,call:call,calls:all.length,openCalls:all.filter(function(x){return x&&x.status==='open';}).length," +
      "tick:S2.clock.tick,day:S2.clock.day,cash:S2.cash,eq:S2.equity,liq:(S2.risk&&S2.risk.liquidations)||0};})()");
    ok('H5 追保触发（分钟时钟）：≤120 分钟内 risk.calls 出现 status=open 的追保', !!(hOpen && hOpen.call && hOpen.call.status === 'open' && hOpen.openCalls >= 1), JSON.stringify(hOpen));
    await gotoPage('overview');
    await waitActive('overview', 25);
    await sleep(400);
    const hBand = await ev("(function(){var e=document.querySelector('.mc-hazard-band');if(!e)return null;return {txt:(e.innerText||'').slice(0,160),hidden:getComputedStyle(e).display==='none'||getComputedStyle(e).visibility==='hidden'};})()");
    const hBandOk = !!(hBand && !hBand.hidden && /追加保证金/.test(hBand.txt || '') && /截止\s*D\d{3}/.test(hBand.txt || ''));
    await gotoPage('risk');
    await waitActive('risk', 25);
    await sleep(400);
    const hRisk = await ev("(function(){var p=document.querySelector('.mc-page.on, .mc-page.is-on');var txt=((p&&p.innerText)||'').replace(/\\s+/g,' ');" +
      "var band=p?p.querySelector('.mc-hazard-band'):null;" +
      "return {id:p&&p.id,txt:txt.slice(0,500),band:band?(band.innerText||'').replace(/\\s+/g,' '):''};})()");
    const hRiskOk = !!(hRisk && hRisk.id === 'mc-page-risk' && /维持保证金/.test(hRisk.txt || '') && /追保进行中/.test(hRisk.txt || '') && /截止\s*D\d{3}/.test(hRisk.txt || ''));
    ok('H6 追保横幅可见（overview .mc-hazard-band 含「追加保证金…截止 D…」；risk 页含「维持保证金」与追保进行中横幅）', hBandOk && hRiskOk,
      JSON.stringify({ band: hBand, risk: { id: hRisk && hRisk.id, band: hRisk && hRisk.band, ok: hRiskOk } }));
    await shot('20-risk-margin-call.png');

    /* 继续分钟推进到 deadlineTick：追保到期→强平/清算，call 进入终态（status!=open、closedTick 有值） */
    const hLiq = await ev("(function(){var w=window.MC;var S0=w.state();var liq0=(S0.risk&&S0.risk.liquidations)||0;var n=0;" +
      "for(var i=0;i<700;i++){w.tickMinute(1);n++;var r=w.state().risk||{};" +
      "var closed=(r.calls||[]).filter(function(c){return c&&c.status!=='open';});" +
      "if(((r.liquidations||0)>liq0)||closed.length){break;}}" +
      "var S2=w.state();var r2=S2.risk||{};var all=r2.calls||[];var tail=all[all.length-1]||null;" +
      "var texts=(S2.journal||[]).filter(function(j){return j&&(/追保|强平|清算/.test(j.text||''));}).map(function(j){return j.text||'';});" +
      "return {n:n,liq:r2.liquidations||0,call:r2.call?r2.call.status:null," +
      "tail:tail?{id:tail.id,status:tail.status,deadlineTick:tail.deadlineTick,closedTick:tail.closedTick,sold:(tail.sold||[]).length}:null," +
      "pos:(S2.positions||[]).length,tick:S2.clock.tick,day:S2.clock.day," +
      "jr:{n:texts.length,hasCall:texts.some(function(t){return /追保/.test(t);}),hasLiq:texts.some(function(t){return /强平/.test(t);}),hasClear:texts.some(function(t){return /清算|强平未足额/.test(t);}),tail:texts.slice(-3)}};})()");
    const hLiqOk = !!(hLiq && hLiq.liq >= 1 && hLiq.tail && hLiq.tail.status && hLiq.tail.status !== 'open' && hLiq.tail.closedTick != null && hLiq.jr && hLiq.jr.hasCall && hLiq.jr.hasLiq);
    ok('H7 追保到期强平（分钟推进至 deadline：liquidations≥1、call 终态、日志含追保→强平/清算）', hLiqOk, JSON.stringify(hLiq));

    /* 再点「推进一日」（MC.step 仍兼容）：日终仍保持 liq≥1 与追保→强平记录，不要求日终仍有 open call */
    await clickSel('#btn-next');
    await sleep(650);
    const hDayEnd = await ev("(function(){var S=window.MC.state();var r=S.risk||{};var all=r.calls||[];" +
      "var texts=(S.journal||[]).filter(function(j){return j&&(/追保|强平|清算/.test(j.text||''));}).map(function(j){return j.text||'';});" +
      "return {day:S.clock.day,tick:S.clock.tick,liq:r.liquidations||0,call:r.call?r.call.status:null,calls:all.length," +
      "closedCalls:all.filter(function(c){return c&&c.status!=='open';}).length,pos:(S.positions||[]).length," +
      "jr:{hasCall:texts.some(function(t){return /追保/.test(t);}),hasLiq:texts.some(function(t){return /强平/.test(t);}),n:texts.length}};})()");
    ok('H8 推进一日：clock.day 前进、liq≥1 且 risk.calls/日志保留追保→强平序列（不要求日终 open call）',
      !!(hDayEnd && hDayEnd.day >= 32 && hDayEnd.liq >= 1 && hDayEnd.closedCalls >= 1 && hDayEnd.call == null && hDayEnd.jr && hDayEnd.jr.hasCall && hDayEnd.jr.hasLiq),
      JSON.stringify(hDayEnd));
    ok('H9 追保/强平阶段无新增 JS 错误', realExceptions.length + consoleErrors.length === hErr0,
      '新增 ' + (realExceptions.length + consoleErrors.length - hErr0) + ' 个');

    /* ── K. v0.2 行情 / K线 / 盘口 / 逐笔 / 实时模式 ───────────────────── */
    console.log('\n[K] v0.2 行情 / K线 / 盘口 / 逐笔 / 实时模式');
    const kErr0 = realExceptions.length + consoleErrors.length;
    const kBad0 = httpBad.length;
    await closeAnyModal();
    const kLiveWas = await ev("(function(){return !!(window.MCUI&&window.MCUI.liveOn&&window.MCUI.liveOn());})()").catch(() => false);
    if (kLiveWas) { await clickSel('#btn-live'); await sleep(180); }
    await gotoPage('market');
    await waitActive('market', 25);
    await sleep(350);

    /* 选 TLX.NEU（有 LOB/tape 数据；TLX.IDX/TLX.VOL 等指数无盘口）；tape 为空时补一笔市价单制造逐笔 */
    await ev("(function(){var b=document.querySelector('#mc-market-list .mc-mrow[data-sym=\"TLX.NEU\"]');if(b){b.click();return 1;}return 0;})()");
    await sleep(350);
    const kPrep = await ev("(function(){var w=window.MC;var S=w.state();var sym=(window.MCUI&&window.MCUI.keep&&window.MCUI.keep.sym)||'';" +
      "var tape=(w.market&&w.market.tape)?w.market.tape(S,sym,30):[];" +
      "if(!tape||!tape.length){var r=w.order({sym:sym,side:'buy',type:'market',qty:1,lev:1});return {sym:sym,trade:(r&&(r.code||r.ok))||null};}" +
      "return {sym:sym,trades:tape.length};})()");
    if (kPrep && kPrep.trade) { await gotoPage('market'); await waitActive('market', 25); await sleep(400); }

    const kBase = await ev(`(function(){
      var p = document.querySelector('.mc-page.on, .mc-page.is-on');
      var host = document.querySelector('#mc-page-market');
      var rows = [].slice.call(document.querySelectorAll('#mc-market-list .mc-mrow'));
      var on = document.querySelector('#mc-market-list .mc-mrow.on');
      var spanOk = 0;
      rows.forEach(function(b){ if (b.querySelector('.mc-mrow__sym') && b.querySelector('.mc-mrow__name') && b.querySelector('.mc-mrow__last') && b.querySelector('.mc-mrow__chg')) spanOk++; });
      return { page: p && p.id, host: !!host, rows: rows.length, spanOk: spanOk,
        rowOn: on ? on.getAttribute('data-sym') : null,
        hasNeu: rows.some(function(b){ return b.getAttribute('data-sym') === 'TLX.NEU'; }),
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()) };
    })()`);
    ok('K01 行情页活性：active=page-market 且 #mc-page-market 存在', !!(kBase && kBase.page === 'mc-page-market' && kBase.host), JSON.stringify(kBase));
    ok('K02 标的列表 24 个（每行 代码/名称/最新/涨跌 四列）', !!(kBase && kBase.rows === 24 && kBase.spanOk === 24), JSON.stringify({ rows: kBase && kBase.rows, spanOk: kBase && kBase.spanOk }));
    ok('K03 列表含 TLX.NEU 且选中行高亮 .on；实时开关默认关', !!(kBase && kBase.hasNeu && kBase.rowOn === 'TLX.NEU' && kBase.live === false), JSON.stringify(kBase));
    ok('K03b 前置：TLX.NEU 盘口/逐笔数据就绪（kPrep）', !!(kPrep && kPrep.sym === 'TLX.NEU' && (kPrep.trades > 0 || kPrep.trade === 'OK')), JSON.stringify(kPrep));

    await clickSel('#mc-market-list .mc-mrow[data-sym="TLX.GLD"]');
    await sleep(380);
    const kSw = await ev(`(function(){
      var q = ((document.getElementById('mc-market-quote') || {}).innerText || '').replace(/\\s+/g, ' ').slice(0, 160);
      var on = document.querySelector('#mc-market-list .mc-mrow.on');
      var b = document.querySelectorAll('#mc-market-book [data-px]').length;
      var t = document.querySelectorAll('#mc-market-tape .mc-tape__row').length;
      return { txt: q, on: on ? on.getAttribute('data-sym') : null, book: b, tape: t };
    })()`);
    ok('K04 点击列表切换标的：报价头与高亮切到 TLX.GLD', !!(kSw && kSw.on === 'TLX.GLD' && /TLX\.GLD/.test(kSw.txt || '')), JSON.stringify(kSw));
    await clickSel('#mc-market-list .mc-mrow[data-sym="TLX.NEU"]');
    await sleep(380);

    const kCv = await ev(`(function(){
      var cv = document.getElementById('mc-market-chart');
      var r = cv ? cv.getBoundingClientRect() : null;
      var ch = window.MCChart || null;
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
      return { cv: !!cv, w: cv ? Math.round(r.width) : 0, h: cv ? Math.round(r.height) : 0,
        attrW: cv ? cv.width : 0, attrH: cv ? cv.height : 0,
        chartApi: !!(ch && typeof ch.candles === 'function'), inst: !!(cv && cv.__mcChart),
        bars: bars.length, legend: ((document.getElementById('mc-market-legend') || {}).textContent || '') };
    })()`);
    ok('K05 K 线 canvas #mc-market-chart 存在', !!(kCv && kCv.cv), JSON.stringify({ cv: kCv && kCv.cv }));
    ok('K06 canvas 自适应宽高 > 0（CSS 尺寸与 DPR 缓冲都非零）', !!(kCv && kCv.w > 0 && kCv.h > 0 && kCv.attrW > 0 && kCv.attrH > 0), JSON.stringify({ w: kCv && kCv.w, h: kCv && kCv.h, attrW: kCv && kCv.attrW, attrH: kCv && kCv.attrH }));
    ok('K07 MCChart.candles 已加载且 canvas.__mcChart 实例挂载', !!(kCv && kCv.chartApi && kCv.inst), JSON.stringify({ chartApi: kCv && kCv.chartApi, inst: kCv && kCv.inst }));
    ok('K08 K 线有数据：bars > 0 且图例含 OHLC / 成交量', !!(kCv && kCv.bars > 0 && /O\s/.test(kCv.legend || '') && /H\s/.test(kCv.legend || '') && /L\s/.test(kCv.legend || '') && /C\s/.test(kCv.legend || '') && /V\s/.test(kCv.legend || '')), JSON.stringify({ bars: kCv && kCv.bars, legend: String(kCv && kCv.legend || '').slice(0, 100) }));

    const kCross = await ev(`(function(){
      var cv = document.getElementById('mc-market-chart');
      if (!cv || !cv.__mcChart) return null;
      var r = cv.getBoundingClientRect();
      cv.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: Math.round(r.left + r.width * 0.55), clientY: Math.round(r.top + r.height * 0.4) }));
      var hov = cv.__mcChart.getHover ? cv.__mcChart.getHover() : null;
      var lg = ((document.getElementById('mc-market-legend') || {}).textContent || '');
      cv.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      var after = cv.__mcChart.getHover ? cv.__mcChart.getHover() : null;
      return { hover: !!hov, idx: hov ? hov.index : -1, bar: hov && hov.bar ? { o: hov.bar.o, h: hov.bar.h, l: hov.bar.l, c: hov.bar.c, v: hov.bar.v } : null, legend: lg, cleared: !after };
    })()`);
    ok('K09 十字线浮层：mousemove 命中 bar 并在图例显示 O/H/L/C/量，mouseleave 清除',
      !!(kCross && kCross.hover && kCross.idx >= 0 && kCross.bar && /O\s/.test(kCross.legend || '') && /V\s/.test(kCross.legend || '') && kCross.cleared),
      JSON.stringify(kCross));

    /* 5 个周期按钮：hook MC.market.kline，逐周期点击并核对带 tf 的调用与返回条数 */
    await ev(`(function(){
      var M = window.MC;
      window.__kKline = { calls: [] };
      if (M && M.market && typeof M.market.kline === 'function' && !M.market.kline.__wrapped) {
        var orig = M.market.kline;
        var wrapped = function (S, sym, tf, limit) {
          var out = orig.apply(this, arguments);
          try { window.__kKline.calls.push({ sym: sym, tf: tf, limit: limit, n: Array.isArray(out) ? out.length : (out && out.bars ? out.bars.length : -1) }); } catch (e) {}
          return out;
        };
        wrapped.__wrapped = true;
        M.market.kline = wrapped;
      }
      return 1;
    })()`);
    const kTfs = ['1m', '5m', '15m', '1h', '1D'];
    const kCounts = {};
    for (let ti = 0; ti < kTfs.length; ti++) {
      const tf = kTfs[ti];
      const em0 = realExceptions.length + consoleErrors.length;
      const clicked = await clickSel(`#mc-page-market [data-act="mk-tf"][data-tf="${tf}"]`);
      await sleep(340);
      const st = await ev(`(function(){
        var calls = (window.__kKline && window.__kKline.calls) || [];
        var cv = document.getElementById('mc-market-chart');
        var on = document.querySelector('#mc-page-market [data-act="mk-tf"].on');
        var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
        var last = calls.length ? calls[calls.length - 1] : null;
        return { n: calls.length, last: last, on: on ? on.getAttribute('data-tf') : null, bars: bars.length };
      })()`);
      kCounts[tf] = st ? st.bars : 0;
      const em1 = realExceptions.length + consoleErrors.length;
      const called = !!(st && st.last && st.last.tf === tf && st.last.sym === 'TLX.NEU');
      ok('K' + pad2(10 + ti) + ' 周期按钮 ' + tf + '：点击生效、MC.market.kline(S,sym,"' + tf + '") 被调用且 canvas 重绘无错',
        !!(clicked === 1 && called && st.on === tf && st.bars > 0 && em1 === em0),
        JSON.stringify({ clicked: clicked, last: st && st.last, on: st && st.on, bars: st && st.bars, newErrs: em1 - em0 }));
    }
    ok('K15 周期切换返回条数变化：1D 聚合根数 < 1m（限 120 根）', kCounts['1D'] > 0 && kCounts['1m'] > 0 && kCounts['1D'] < kCounts['1m'], JSON.stringify(kCounts));
    await clickSel('#mc-page-market [data-act="mk-tf"][data-tf="1m"]');
    await sleep(360);

    const kBook = await ev(`(function(){
      var host = document.getElementById('mc-market-book');
      if (!host) return null;
      var rows = [].slice.call(host.querySelectorAll('[data-px]'));
      var asks = rows.filter(function (r) { return r.getAttribute('data-side') === 'ask'; });
      var bids = rows.filter(function (r) { return r.getAttribute('data-side') === 'bid'; });
      var ap = asks.map(function (r) { return Number(r.getAttribute('data-px')); });
      var bp = bids.map(function (r) { return Number(r.getAttribute('data-px')); });
      function desc(a) { return a.length > 0 && a.every(function (v, i) { return i === 0 || a[i - 1] >= v; }); }
      var depthOk = rows.filter(function (r) {
        var s = r.getAttribute('style') || '';
        var m = /--mc-book-depth:\\s*([0-9.]+)%/.exec(s);
        return !!(m && Number(m[1]) > 0 && Number(m[1]) <= 100);
      }).length;
      var qtyOk = rows.filter(function (r) { var q = Number(r.getAttribute('data-qty')); return isFinite(q) && q > 0; }).length;
      var spread = ((host.querySelector('.mc-book__spread') || {}).innerText || '').replace(/\\s+/g, ' ');
      var mid = ((host.querySelector('.mc-book__mid') || {}).innerText || '').replace(/\\s+/g, ' ');
      return { rows: rows.length, asks: asks.length, bids: bids.length, askDesc: desc(ap), bidDesc: desc(bp),
        cross: asks.length && bids.length ? Math.min.apply(null, ap) > Math.max.apply(null, bp) : false,
        depthOk: depthOk, qtyOk: qtyOk, spread: spread, mid: mid };
    })()`);
    ok('K16 盘口梯子 #mc-market-book [data-px] 档位数 > 10（实际 60 = 30/边）', !!(kBook && kBook.rows > 10 && kBook.asks > 0 && kBook.bids > 0 && kBook.rows === kBook.asks + kBook.bids),
      JSON.stringify({ rows: kBook && kBook.rows, asks: kBook && kBook.asks, bids: kBook && kBook.bids }));
    ok('K17 盘口排序：卖盘在上从高到低、买盘在下从高到低，且最优卖 > 最优买', !!(kBook && kBook.askDesc && kBook.bidDesc && kBook.cross), JSON.stringify({ askDesc: kBook && kBook.askDesc, bidDesc: kBook && kBook.bidDesc, cross: kBook && kBook.cross }));
    ok('K18 盘口深度条：每档 --mc-book-depth 在 (0,100] 且 data-qty > 0', !!(kBook && kBook.rows > 0 && kBook.depthOk === kBook.rows && kBook.qtyOk === kBook.rows), JSON.stringify({ rows: kBook && kBook.rows, depthOk: kBook && kBook.depthOk, qtyOk: kBook && kBook.qtyOk }));
    ok('K19 盘口中间行含「中间价/价差/失衡」与「买一/卖一」', !!(kBook && /中间价/.test(kBook.spread) && /价差/.test(kBook.spread) && /失衡/.test(kBook.spread) && /买一/.test(kBook.mid) && /卖一/.test(kBook.mid)),
      JSON.stringify({ spread: kBook && kBook.spread, mid: kBook && kBook.mid }));
    const kBookView = await ev(E_BOOK_VIEW('mc-market-book'));
    ok('K17b 行情盘口首屏可见性：初始滚动定位后中间行（买一/卖一）在视口内，且视口内至少 3 档买盘',
      !!(kBookView && kBookView.midVis && kBookView.bids >= 3 && kBookView.scrollTop > 0),
      JSON.stringify(kBookView));

    const kTape = await ev(`(function(){
      var host = document.getElementById('mc-market-tape');
      if (!host) return null;
      var rows = [].slice.call(host.querySelectorAll('.mc-tape__row'));
      var first = rows[0] || null;
      var eng = (window.MC.market && window.MC.market.tape) ? window.MC.market.tape(window.MC.state(), 'TLX.NEU', 30) : [];
      var cols = ((host.querySelector('.mc-tape__cols') || {}).innerText || '').replace(/\\s+/g, ' ');
      return { rows: rows.length,
        first: first ? { side: first.getAttribute('data-side'), px: first.getAttribute('data-px'), txt: (first.innerText || '').replace(/\\s+/g, ' ') } : null,
        engN: eng.length, engFirst: eng[0] ? { px: String(eng[0].px), side: eng[0].side } : null,
        cols: cols,
        cellOk: rows.filter(function (r) { return r.querySelector('.t') && r.querySelector('.px') && r.querySelector('.qty') && r.querySelector('.dir'); }).length };
    })()`);
    ok('K20 逐笔成交 tape 行数 > 0（且 ≤ 30）', !!(kTape && kTape.rows > 0 && kTape.rows <= 30), JSON.stringify({ rows: kTape && kTape.rows }));
    ok('K21 tape 每行含 时间/价/量/方向色 四列', !!(kTape && kTape.rows > 0 && kTape.cellOk === kTape.rows && /时间/.test(kTape.cols) && /价/.test(kTape.cols) && /量/.test(kTape.cols) && /向/.test(kTape.cols)), JSON.stringify({ rows: kTape && kTape.rows, cellOk: kTape && kTape.cellOk, cols: kTape && kTape.cols }));
    ok('K22 tape 最新在前且首行与 MC.market.tape 第一笔一致', !!(kTape && kTape.first && kTape.engFirst && kTape.engN > 0 && Number(kTape.first.px) === Number(kTape.engFirst.px) && kTape.first.side === kTape.engFirst.side),
      JSON.stringify({ first: kTape && kTape.first, engFirst: kTape && kTape.engFirst }));
    try { await shot('22-kline.png'); } catch (e) { /* 截图失败不阻断断言 */ }

    /* 点击盘口档位 → 切到交易台并把该档价格填入 #trade-px */
    const kPick = await ev(`(function(){
      var host = document.getElementById('mc-market-book');
      var row = host ? host.querySelector('[data-px][data-side="ask"]') : null;
      if (!row) return null;
      var info = { px: row.getAttribute('data-px'), sym: row.getAttribute('data-sym'), qty: row.getAttribute('data-qty') };
      window.__kBookPick = info;
      row.click();
      return info;
    })()`);
    await waitActive('trade', 25);
    await sleep(400);
    const kTrade = await ev(`(function(){
      var p = document.querySelector('.mc-page.on, .mc-page.is-on');
      var px = document.getElementById('trade-px');
      var ids = ['td-qty', 'td-lev', 'td-type', 'trade-px', 'trade-submit', 'td-est', 'mc-trade-quote', 'mc-trade-chart', 'mc-trade-book', 'mc-trade-legend'];
      var have = {};
      ids.forEach(function (id) { have[id] = !!document.getElementById(id); });
      var cv = document.getElementById('mc-trade-chart');
      var r = cv ? cv.getBoundingClientRect() : null;
      var bhost = document.getElementById('mc-trade-book');
      var brows = bhost ? bhost.querySelectorAll('[data-px]').length : 0;
      var tq = ((document.getElementById('mc-trade-quote') || {}).innerText || '').replace(/\\s+/g, ' ').slice(0, 220);
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars().length : 0;
      var sideEl = document.querySelector('#mc-page-trade [data-act="td-side"].on');
      return { page: p && p.id, px: px ? String(px.value) : '', have: have, cv: !!cv,
        cvW: cv ? Math.round(r.width) : 0, cvH: cv ? Math.round(r.height) : 0,
        inst: !!(cv && cv.__mcChart), bars: bars, brows: brows, tq: tq,
        sideOn: sideEl ? sideEl.getAttribute('data-side') : null, pick: window.__kBookPick || null };
    })()`);
    ok('K23 点击盘口档位切到交易台（active=page-trade）', !!(kPick && kTrade && kTrade.page === 'mc-page-trade'), JSON.stringify({ pick: kPick, page: kTrade && kTrade.page }));
    ok('K24 点击档位把价格填入 #trade-px（值等于该档 data-px）', !!(kPick && kTrade && kTrade.px !== '' && Number(kTrade.px) === Number(kPick.px) && Math.abs(Number(kTrade.px) - Number(kPick.px)) < 1e-9),
      JSON.stringify({ input: kTrade && kTrade.px, pick: kPick && kPick.px }));
    ok('K25 交易台行情区与旧 id 齐全（#mc-trade-quote/#mc-trade-chart/#mc-trade-book + #td-qty/#td-lev/#td-type/#trade-px/#trade-submit/#td-est）',
      !!(kTrade && kTrade.have && ['td-qty', 'td-lev', 'td-type', 'trade-px', 'trade-submit', 'td-est', 'mc-trade-quote', 'mc-trade-chart', 'mc-trade-book', 'mc-trade-legend'].every(function (id) { return kTrade.have[id]; })),
      JSON.stringify(kTrade && kTrade.have));
    ok('K26 交易台 #mc-trade-quote 含 代码/最新/买一/卖一', !!(kTrade && /TLX\.NEU/.test(kTrade.tq || '') && /买一/.test(kTrade.tq || '') && /卖一/.test(kTrade.tq || '') && /\d+\.\d/.test(kTrade.tq || '')), JSON.stringify({ tq: kTrade && kTrade.tq }));
    ok('K27 交易台小 K 线 canvas #mc-trade-chart 宽高 > 0 且 MCChart 实例有 bars', !!(kTrade && kTrade.cv && kTrade.cvW > 0 && kTrade.cvH > 0 && kTrade.inst && kTrade.bars > 0),
      JSON.stringify({ cvW: kTrade && kTrade.cvW, cvH: kTrade && kTrade.cvH, inst: kTrade && kTrade.inst, bars: kTrade && kTrade.bars }));
    ok('K28 交易台紧凑盘口 #mc-trade-book 有档位且 ≤ 20（10 档/边）', !!(kTrade && kTrade.brows > 0 && kTrade.brows <= 20), JSON.stringify({ brows: kTrade && kTrade.brows }));
    const kTradeBookView = await ev(E_BOOK_VIEW('mc-trade-book'));
    ok('K28b 交易台盘口首屏可见性：初始滚动定位后中间行（买一/卖一）在视口内，且视口内至少 3 档买盘',
      !!(kTradeBookView && kTradeBookView.midVis && kTradeBookView.bids >= 3),
      JSON.stringify(kTradeBookView));
    try { await shot('23-book.png'); } catch (e) { /* 截图失败不阻断断言 */ }

    const kPick2 = await ev(`(function(){
      var host = document.getElementById('mc-trade-book');
      if (!host) return null;
      var cur = String((document.getElementById('trade-px') || {}).value || '');
      var rows = [].slice.call(host.querySelectorAll('[data-px]'));
      var row = rows.filter(function (r) { return Number(r.getAttribute('data-px')) !== Number(cur); })[0] || rows[0];
      if (!row) return null;
      var info = { px: row.getAttribute('data-px'), side: row.getAttribute('data-side') };
      row.click();
      return info;
    })()`);
    await sleep(420);
    const kPick2r = await ev(`(function(){
      var p = document.querySelector('.mc-page.on, .mc-page.is-on');
      var px = document.getElementById('trade-px');
      return { page: p && p.id, px: px ? String(px.value) : '', sideOn: (document.querySelector('#mc-page-trade [data-act="td-side"].on') || {}).getAttribute ? document.querySelector('#mc-page-trade [data-act="td-side"].on').getAttribute('data-side') : null };
    })()`);
    ok('K29 交易台内点盘口档位：留在 trade 页且 #trade-px 更新为该档价', !!(kPick2 && kPick2r && kPick2r.page === 'mc-page-trade' && Number(kPick2r.px) === Number(kPick2.px)),
      JSON.stringify({ pick: kPick2, res: kPick2r }));

    await gotoPage('market');
    await waitActive('market', 25);
    await sleep(380);
    const kBack = await ev(`(function(){
      var p = document.querySelector('.mc-page.on, .mc-page.is-on');
      var cv = document.getElementById('mc-market-chart');
      return { page: p && p.id, cv: !!cv, inst: !!(cv && cv.__mcChart), bars: cv && cv.__mcChart ? cv.__mcChart.getBars().length : 0,
        book: document.querySelectorAll('#mc-market-book [data-px]').length,
        tape: document.querySelectorAll('#mc-market-tape .mc-tape__row').length };
    })()`);
    ok('K30 返回行情页：K 线/盘口/tape 重新挂载且非空', !!(kBack && kBack.page === 'mc-page-market' && kBack.cv && kBack.inst && kBack.bars > 0 && kBack.book > 10 && kBack.tape > 0), JSON.stringify(kBack));

    /* 实时开关：#btn-live 开启后每 300ms tickMinute(1) 并局部刷新；再点停止后 tick 不再变化 */
    const kLive0 = await ev(`(function(){
      var S = window.MC.state();
      var cv = document.getElementById('mc-market-chart');
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
      var b = document.getElementById('btn-live');
      var bk = document.querySelector('#mc-market-book [data-book-body]');
      return { tick: S.clock.tick, lastT: bars.length ? bars[bars.length - 1].t : null, n: bars.length,
        btn: b ? { cls: b.className, on: b.classList.contains('on'), data: b.getAttribute('data-on'), aria: b.getAttribute('aria-pressed') } : null,
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()),
        bsc: bk ? Math.round(bk.scrollTop) : -1 };
    })()`);
    await clickSel('#btn-live');
    await sleep(180);
    const kLiveBtn = await ev(`(function(){
      var b = document.getElementById('btn-live');
      return b ? { on: b.classList.contains('on'), data: b.getAttribute('data-on'), aria: b.getAttribute('aria-pressed'),
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()) } : null;
    })()`);
    ok('K31 #btn-live 默认关 → 点击后开启（.on / data-on=1 / aria-pressed=true / MCUI.liveOn）',
      !!(kLive0 && kLive0.btn && kLive0.btn.on === false && kLive0.live === false && kLiveBtn && kLiveBtn.on && kLiveBtn.data === '1' && kLiveBtn.aria === 'true' && kLiveBtn.live),
      JSON.stringify({ before: kLive0 && kLive0.btn, after: kLiveBtn }));
    await sleep(820);
    const kLive1 = await ev(`(function(){
      var S = window.MC.state();
      var cv = document.getElementById('mc-market-chart');
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
      var bk = document.querySelector('#mc-market-book [data-book-body]');
      return { tick: S.clock.tick, lastT: bars.length ? bars[bars.length - 1].t : null, n: bars.length,
        book: document.querySelectorAll('#mc-market-book [data-px]').length,
        tape: document.querySelectorAll('#mc-market-tape .mc-tape__row').length,
        tod: (document.getElementById('mc-tod') || {}).textContent || '',
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()),
        bsc: bk ? Math.round(bk.scrollTop) : -1 };
    })()`);
    ok('K32 实时开启 ~0.8s 后 clock.tick 增加', !!(kLive1 && kLive1.tick > kLive0.tick), JSON.stringify({ t0: kLive0 && kLive0.tick, t1: kLive1 && kLive1.tick }));
    ok('K33 实时局部刷新：K 线尾 bar 推进（lastT 变化）且盘口/tape 仍正常渲染',
      !!(kLive1 && kLive1.lastT !== kLive0.lastT && kLive1.n > 0 && kLive1.book > 10 && kLive1.tape > 0),
      JSON.stringify({ lastT0: kLive0 && kLive0.lastT, lastT1: kLive1 && kLive1.lastT, book: kLive1 && kLive1.book, tape: kLive1 && kLive1.tape, tod: kLive1 && kLive1.tod }));
    const kLiveBookView = await ev(E_BOOK_VIEW('mc-market-book'));
    const kLiveBookMax = kLiveBookView ? Math.max(0, kLiveBookView.sh - kLiveBookView.ch) : -1;
    ok('K33b 实时刷新后盘口保持 scrollTop（内容变短时仅按新 max 夹取），中间行与买盘仍可见',
      !!(kLive0 && kLive1 && kLive0.bsc > 0 && kLive1.bsc === Math.min(kLive0.bsc, kLiveBookMax) && kLive1.bsc > 0 &&
        kLiveBookView && kLiveBookView.midVis && kLiveBookView.bids >= 3),
      JSON.stringify({ before: kLive0 && kLive0.bsc, after: kLive1 && kLive1.bsc, max: kLiveBookMax, view: kLiveBookView }));
    try { await shot('24-live.png'); } catch (e) { /* 截图失败不阻断断言 */ }
    await clickSel('#btn-live');
    await sleep(200);
    const kStop = await ev(`(function(){
      var S = window.MC.state();
      var b = document.getElementById('btn-live');
      return { tick: S.clock.tick, on: b ? b.classList.contains('on') : null, data: b ? b.getAttribute('data-on') : null,
        aria: b ? b.getAttribute('aria-pressed') : null,
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()) };
    })()`);
    ok('K34 再次点击 #btn-live 停止：.on 移除、data-on=0、aria-pressed=false、MCUI.liveOn=false',
      !!(kStop && kStop.on === false && kStop.data === '0' && kStop.aria === 'false' && kStop.live === false), JSON.stringify(kStop));
    await sleep(850);
    const kTick3 = await ev("(function(){return window.MC.state().clock.tick;})()");
    ok('K35 实时停止后 timer 已清除：再等 ~0.85s clock.tick 不再变化', kTick3 === kStop.tick, JSON.stringify({ stopTick: kStop.tick, after: kTick3 }));

    /* 切页到交易台再开实时：验证不重复开 timer（1s 内增量 ≤ 5）且交易台局部刷新 */
    await gotoPage('trade');
    await waitActive('trade', 25);
    await sleep(320);
    const kTr0 = await ev(`(function(){
      var S = window.MC.state();
      var cv = document.getElementById('mc-trade-chart');
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
      return { tick: S.clock.tick, lastT: bars.length ? bars[bars.length - 1].t : null,
        inst: !!(cv && cv.__mcChart), live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()) };
    })()`);
    await clickSel('#btn-live');
    await sleep(1000);
    const kTr1 = await ev(`(function(){
      var S = window.MC.state();
      var cv = document.getElementById('mc-trade-chart');
      var bars = cv && cv.__mcChart ? cv.__mcChart.getBars() : [];
      return { tick: S.clock.tick, lastT: bars.length ? bars[bars.length - 1].t : null,
        live: !!(window.MCUI && window.MCUI.liveOn && window.MCUI.liveOn()),
        est: ((document.getElementById('td-est') || {}).innerText || '').length,
        quote: ((document.getElementById('mc-trade-quote') || {}).innerText || '').length };
    })()`);
    await clickSel('#btn-live');
    await sleep(220);
    const kTr2 = await ev("(function(){var S=window.MC.state();return {tick:S.clock.tick,live:!!(window.MCUI&&window.MCUI.liveOn&&window.MCUI.liveOn())};})()");
    const kDelta = (kTr1 && kTr0) ? (kTr1.tick - kTr0.tick) : -1;
    ok('K36 交易台开实时：clock.tick 前进且 1s 内增量 1..5（300ms 单定时器，无重复 timer）',
      !!(kTr0 && kTr1 && kTr2 && kTr0.live === false && kTr1.live === true && kDelta >= 1 && kDelta <= 5 && kTr2.live === false),
      JSON.stringify({ delta: kDelta, tr0: kTr0 && kTr0.tick, tr1: kTr1 && kTr1.tick, liveAfterStop: kTr2 && kTr2.live }));
    ok('K37 交易台实时局部刷新：K 线尾 bar 推进、报价区与凭证保持有内容',
      !!(kTr1 && kTr1.lastT !== kTr0.lastT && kTr1.est > 20 && kTr1.quote > 10),
      JSON.stringify({ lastT0: kTr0 && kTr0.lastT, lastT1: kTr1 && kTr1.lastT, est: kTr1 && kTr1.est, quote: kTr1 && kTr1.quote }));

    const kStateKeys = await ev("(function(){var S=window.MC.state();return {hasLive:Object.prototype.hasOwnProperty.call(S,'live'),keys:Object.keys(S).length};})()");
    ok('K38 实时开关不写引擎状态：MC.state() 无 live 字段', !!(kStateKeys && kStateKeys.hasLive === false), JSON.stringify(kStateKeys));
    ok('K39 行情/实时阶段无新增 JS 错误（runtimeExceptions+consoleErrors 不变）', realExceptions.length + consoleErrors.length === kErr0,
      '新增 ' + (realExceptions.length + consoleErrors.length - kErr0) + ' 个');
    ok('K40 行情/实时阶段无新增 404/坏请求', httpBad.length === kBad0, '新增 ' + (httpBad.length - kBad0) + ' 个；累计 ' + httpBad.length);

    /* 16 页复检（改造后二次巡览）：每页非空白 + 0 JS 错，另汇总 0 空白 / 0 404 */
    const kRail = PAGES.slice();
    let kBlank = 0;
    let kErrPages = 0;
    for (let i = 0; i < kRail.length; i++) {
      const page = kRail[i];
      const em0 = realExceptions.length + consoleErrors.length;
      await gotoPage(page);
      let st = await waitActive(page, 22);
      await sleep(160);
      try { st = await ev(E_ACTIVE); } catch (e) { /* keep */ }
      const comps = st ? (st.cards + st.panels + st.kpis + st.tbls + st.meters + st.logs + st.tickets + st.canvas + st.img + st.svg) : 0;
      const nonBlank = !!(st && !st.none && !st.err && st.h > 0 && st.visKids >= 1 && comps >= 1 && (st.len >= 40 || st.canvas + st.img + st.svg > 0));
      const errs = (realExceptions.length + consoleErrors.length) - em0;
      if (!nonBlank) kBlank++;
      if (errs > 0) kErrPages++;
      ok('K' + pad2(41 + i) + ' 复检 [' + page + '] 非空白且 0 JS 错',
        !!(st && st.id === 'mc-page-' + page && nonBlank && errs === 0),
        st ? ('h=' + st.h + ' len=' + st.len + ' comps=' + comps + ' errs=' + errs + (st.err ? ' [错误占位文本]' : '')) : 'no-active-page');
    }
    ok('K57 16 页复检汇总：0 页空白 / 0 页 JS 错误', kRail.length === 16 && kBlank === 0 && kErrPages === 0,
      JSON.stringify({ pages: kRail.length, blank: kBlank, errPages: kErrPages }));
    ok('K58 全程无 404 / 坏请求 / 资源失败', httpBad.length === 0 && netFails.length === 0,
      JSON.stringify({ httpBad: httpBad.slice(0, 5), netFails: netFails.slice(0, 5) }));

    /* ─────────────────────────────────────────────────────────────────────
     * L–Q（v0.3 §5 界面）：顶栏/子页签/16 页结构、公司三页、运营设施、新闻中心、
     * K 线 v2（scale/markers/pulse/空态/实时）、开平动画（flash/row-enter/row-exit）
     * ───────────────────────────────────────────────────────────────────── */
    console.log('\n[L] 界面结构（v0.3 顶栏 / 子页签 / 16 页）');
    const lErr0 = realExceptions.length + consoleErrors.length;
    const lInfo = await ev(`(function(){
      var nav=document.getElementById('mc-topnav'), sub=document.getElementById('mc-subnav');
      var gs=nav?nav.querySelectorAll('[data-nav]'):[];
      var arr=[], labs=[];
      for(var i=0;i<gs.length;i++){ arr.push(gs[i].getAttribute('data-nav')); var l=gs[i].querySelector('.mc-topnav__label'); labs.push(l?l.textContent.trim():''); }
      var rail=document.querySelector('.mc-rail'), railHidden=true;
      if(rail){ var cs=getComputedStyle(rail), b=rail.getBoundingClientRect(); railHidden=(cs.display==='none'||cs.visibility==='hidden'||b.width===0||b.height===0); }
      var pd=[]; var ps=document.querySelectorAll('#mc-main > .mc-page'); for(var j=0;j<ps.length;j++) pd.push(ps[j].id.replace('mc-page-',''));
      var vis=[]; var vp=document.querySelectorAll('.mc-page.on'); for(var k=0;k<vp.length;k++) vis.push(vp[k].id);
      var app=document.querySelector('.mc-app'), topEl=document.getElementById('top');
      var ra=app?app.getBoundingClientRect():null, rt=topEl?topEl.getBoundingClientRect():null, rn=nav?nav.getBoundingClientRect():null;
      var rs=(sub&&!sub.hidden)?sub.getBoundingClientRect():null;
      var rowOk=false, gTop=null;
      if(gs.length){ gTop=gs[0].getBoundingClientRect().top; rowOk=true; for(var q=1;q<gs.length;q++){ var gb=gs[q].getBoundingClientRect(); if(Math.abs(gb.top-gTop)>2 || gb.width<=0 || gb.height<=0) rowOk=false; } }
      var layout={ appX:ra?ra.left:-1, appW:ra?ra.width:-1, topX:rt?rt.left:-1, topY:rt?rt.top:-1, topW:rt?rt.width:-1, topH:rt?rt.height:-1,
        navX:rn?rn.left:-1, navY:rn?rn.top:-1, navW:rn?rn.width:-1, navH:rn?rn.height:-1,
        subY:rs?rs.top:-1, subH:rs?rs.height:0, rowOk:rowOk, groups:gs.length };
      return { groups:arr, labels:labs, railHidden:railHidden, pagesDom:pd, pagesVisible:vis, subExists:!!sub, layout:layout,
        cssLinks:document.querySelectorAll('link[href*="mc-theme.css"]').length + '/' + document.querySelectorAll('link[href*="mc-app.css"]').length };
    })()`);
    ok('L01 顶栏 10 组 data-nav 且顺序正确', lInfo.groups.length === 10 && lInfo.groups.join(',') === GROUPS.join(','), lInfo.groups.length + ' 组');
    ok('L02 顶栏每组有中文标签', lInfo.labels.length === 10 && lInfo.labels.every((s) => s.length > 0), lInfo.labels.join('/'));
    ok('L03 页面容器 16 个唯一且顺序正确（含新增 3 页）', lInfo.pagesDom.length === 16 && lInfo.pagesDom.join(',') === PAGES.join(','), lInfo.pagesDom.length + ' 页');
    ok('L04 无可见 .mc-rail（旧侧栏已隐藏/移除）', lInfo.railHidden === true && lInfo.subExists === true, 'railHidden=' + lInfo.railHidden);
    ok('L05 同时仅一个 .mc-page.on', lInfo.pagesVisible.length === 1, lInfo.pagesVisible.join(','));
    ok('L05b 主题样式与界面样式已加载', lInfo.cssLinks === '1/1', lInfo.cssLinks);
    ok('L05c 布局：顶栏与一级页签同级横向铺满（#mc-topnav 与 #top 左缘对齐、宽≈应用宽）',
      !!lInfo.layout && Math.abs(lInfo.layout.navX - lInfo.layout.topX) <= 2 &&
      Math.abs(lInfo.layout.navW - lInfo.layout.appW) <= 3 && Math.abs(lInfo.layout.topW - lInfo.layout.appW) <= 3 &&
      lInfo.layout.navY >= lInfo.layout.topY + lInfo.layout.topH - 2,
      JSON.stringify(lInfo.layout));
    ok('L05d 布局：一级页签 10 组同处一行（顶栏之下），二级页签在其下方（显示时）',
      !!lInfo.layout && lInfo.layout.rowOk === true && lInfo.layout.groups === 10 &&
      lInfo.layout.navH > 0 && lInfo.layout.navH <= 64,
      JSON.stringify({ rowOk: lInfo.layout && lInfo.layout.rowOk, navH: lInfo.layout && lInfo.layout.navH, navY: lInfo.layout && lInfo.layout.navY, topBottom: lInfo.layout && (lInfo.layout.topY + lInfo.layout.topH) }));

    let lSyncOk = 0, lBad = '';
    const lSubInfo = {};
    for (const page of PAGES) {
      await gotoPage(page);
      await waitActive(page);
      await sleep(45);
      const grp = GROUP_OF[page];
      const subs = GROUP_PAGES[grp];
      const r = await ev(`(function(){ var page=${JSON.stringify(page)};
        var g=document.querySelector('#mc-topnav [data-nav].on');
        var sub=document.getElementById('mc-subnav');
        var s=sub?sub.querySelector('.mc-topnav__sub-btn.on'):null;
        var bs=sub?sub.querySelectorAll('[data-sub]'):[];
        var ids=[]; for(var i=0;i<bs.length;i++) ids.push(bs[i].getAttribute('data-sub'));
        var on=[]; var ps=document.querySelectorAll('.mc-page.on'); for(var j=0;j<ps.length;j++) on.push(ps[j].id);
        return { g:g?g.getAttribute('data-nav'):null, subOn:s?s.getAttribute('data-sub'):null, subIds:ids, subHidden:!!(sub&&sub.hidden), on:on, hash:location.hash };
      })()`);
      const good = r.g === grp && r.on.length === 1 && r.on[0] === 'mc-page-' + page &&
        (subs.length > 1
          ? (r.subIds.join(',') === subs.join(',') && r.subOn === page && r.subHidden === false)
          : (r.subHidden === true && r.subIds.length === 0));
      if (good) lSyncOk++; else lBad += page + ':' + JSON.stringify(r) + ' ';
      if (subs.length > 1) lSubInfo[grp] = r.subIds.join(',');
    }
    ok('L06 16 页巡览：顶栏组高亮与二级页签 active 同步', lSyncOk === 16 && lBad === '', lSyncOk + '/16 ' + lBad.slice(0, 260));
    ok('L07 二级页签 4 组/Market 2/Account 3/Company 3/Ops 2 与分组一致',
      Object.keys(lSubInfo).length === 4 && lSubInfo.market === 'market,news' &&
      lSubInfo.account === 'positions,bank,insurance' && lSubInfo.company === 'company,company-ledger,company-equity' &&
      lSubInfo.ops === 'operations,supply', JSON.stringify(lSubInfo));

    await gotoPage('overview');
    await waitActive('overview');
    await clickSel('#mc-topnav [data-nav="market"]');
    await sleep(120);
    const lClick1 = await ev(`(function(){ var g=document.querySelector('#mc-topnav [data-nav].on'); var sub=document.getElementById('mc-subnav');
      var on=document.querySelector('.mc-page.on'); var s=sub?sub.querySelector('.mc-topnav__sub-btn.on'):null;
      return { g:g?g.getAttribute('data-nav'):null, on:on?on.id:null, subHidden:!!(sub&&sub.hidden), subOn:s?s.getAttribute('data-sub'):null }; })()`);
    let lClick2 = null;
    if (lClick1 && !lClick1.subHidden) {
      await clickSel('#mc-subnav [data-sub="news"]');
      await sleep(120);
      lClick2 = await ev(`(function(){ var g=document.querySelector('#mc-topnav [data-nav].on'); var on=document.querySelector('.mc-page.on');
        var s=document.querySelector('#mc-subnav .mc-topnav__sub-btn.on'); var hd=document.querySelector('#mc-page-news .mc-page__hd h2');
        return { g:g?g.getAttribute('data-nav'):null, on:on?on.id:null, subOn:s?s.getAttribute('data-sub'):null, hash:location.hash, hd:hd?hd.textContent:'' }; })()`);
    }
    ok('L08 顶栏组点击切换（market→子页签 news）且组/二级高亮与 hash 同步',
      !!(lClick1 && lClick1.g === 'market' && lClick1.on === 'mc-page-market' && lClick1.subHidden === false && lClick1.subOn === 'market' &&
        lClick2 && lClick2.g === 'market' && lClick2.on === 'mc-page-news' && lClick2.subOn === 'news' && lClick2.hash === '#news' && lClick2.hd.length > 0),
      JSON.stringify({ a: lClick1, b: lClick2 }));

    const lCss = fs.readFileSync(path.join(APP_DIR, 'css', 'mc-app.css'), 'utf8');
    const lIndexTxt = fs.readFileSync(INDEX_HTML, 'utf8');
    const lRailCss = /\.mc-rail\s*\{[^}]*display\s*:\s*none/.test(lCss) || !/\.mc-rail\s*\{/.test(lCss);
    ok('L09 顶栏/子页签/新页面样式：topnav & sub & 无可见 rail',
      /\.mc-topnav\b/.test(lCss) && /\.mc-topnav__group\b/.test(lCss) && /\.mc-topnav__sub/.test(lCss) && lRailCss && /id="mc-topnav"/.test(lIndexTxt) && /id="mc-subnav"/.test(lIndexTxt), '');
    ok('L10 新页面组件样式存在（fin-grid/bars/seats/news-card/fac-grid）',
      ['.mc-fin-grid', '.mc-bars__bar', '.mc-seats', '.mc-seat', '.mc-news-card', '.mc-fac-grid', '.mc-fac'].every((c) => lCss.indexOf(c) >= 0), '');
    ok('L11 mc-app.css 无纯黑大面积底色', !/background(?:-color)?\s*:\s*(#000000\b|#000\b|black\b)/i.test(lCss), 'matched=' + (/background(?:-color)?\s*:\s*(#000000\b|#000\b|black\b)/i.test(lCss) ? 'yes' : 'no'));
    const lFiles = ['index.html', 'js/ui.js', 'js/pages.js', 'js/app.js', 'css/mc-app.css'].map((f) => path.join(APP_DIR, f));
    let lMojibake = '';
    for (const f of lFiles) {
      const t = fs.readFileSync(f, 'utf8');
      if (t.indexOf('\uFFFD') >= 0) lMojibake += path.basename(f) + ':FFFD ';
      if (t.charCodeAt(0) === 0xFEFF) lMojibake += path.basename(f) + ':BOM ';
    }
    ok('L12 改动文件 UTF-8 干净（无 U+FFFD / 无 BOM）', lMojibake === '', lMojibake);
    ok('L13 主题切换保留（设置面板/顶栏入口）',
      /data-act="theme-toggle"|data-set="theme"|set-theme/.test(lIndexTxt) || /theme-toggle/.test(fs.readFileSync(path.join(APP_DIR, 'js', 'pages.js'), 'utf8')), '');
    ok('L14 新结构期间无新增 JS 错', (realExceptions.length + consoleErrors.length) - lErr0 === 0, 'newErrs=' + ((realExceptions.length + consoleErrors.length) - lErr0));

    /* ── M. 公司页（总览/账本/股权董事会） ───────────────────────────── */
    console.log('\n[M] 公司页（company / company-ledger / company-equity）');
    await gotoPage('company');
    await waitActive('company');
    await sleep(280);
    const mOpts = await ev(`(function(){ var s=document.getElementById('mc-company-sel'); if(!s) return {n:0,o:[],val:''};
      var o=[]; for(var i=0;i<s.options.length;i++) o.push({v:s.options[i].value,t:s.options[i].textContent});
      return { n:s.options.length, o:o, val:s.value }; })()`);
    ok('M01 公司下拉 12 家且 option 含代码·名称', mOpts.n === 12 && mOpts.o.every((x) => x.v && /·/.test(x.t)), 'n=' + mOpts.n);
    const mOv = await ev(`(function(){ var p=document.getElementById('mc-page-company'); if(!p) return null;
      var ks=p.querySelectorAll('.mc-kpi__l'), kp=[]; for(var i=0;i<ks.length;i++) kp.push(ks[i].textContent.trim());
      var btns=[]; var bs=p.querySelectorAll('[data-act]'); for(var j=0;j<bs.length;j++) btns.push(bs[j].getAttribute('data-act'));
      return { kpis:kp, last:!!p.querySelector('[data-last="1"]'), fins:p.querySelectorAll('.mc-fin').length,
        btns:btns, txt:p.textContent.length, empty:!!p.querySelector('.mc-empty') }; })()`);
    ok('M02 公司总览：行情卡（最新价/总市值/持股比例/董事会席位）+ [data-last]',
      !!(mOv && mOv.kpis.indexOf('最新价') >= 0 && mOv.kpis.indexOf('总市值') >= 0 && mOv.kpis.indexOf('持股比例') >= 0 && mOv.kpis.indexOf('董事会席位') >= 0 && mOv.last === true), mOv ? mOv.kpis.join('/') : '');
    ok('M03 公司总览：财务摘要 10 项 + 快捷按钮（去交易/账本/股权）',
      !!(mOv && mOv.fins === 10 && mOv.btns.indexOf('mk-pick') >= 0 && mOv.btns.indexOf('go') >= 0), mOv ? ('fins=' + mOv.fins + ' btns=' + mOv.btns.join(',')) : '');

    await clickSel('#mc-page-company [data-act="go"][data-page="company-ledger"]');
    await waitActive('company-ledger');
    await sleep(280);
    const mLed0 = await ev(`(function(){ var p=document.getElementById('mc-page-company-ledger'); if(!p) return null;
      var tables=p.querySelectorAll('table.mc-tbl'), heads=[];
      for(var t=0;t<tables.length;t++){ var ths=tables[t].querySelectorAll('thead th'), a=[]; for(var i=0;i<ths.length;i++) a.push(ths[i].textContent.trim()); heads.push(a); }
      var S=window.MC.state(); var sel=document.getElementById('mc-company-sel');
      var det=null; try { det=window.MC.company.detail(S, sel?sel.value:''); } catch(e){ det=null; }
      var qn=det&&det.quarters?det.quarters.length:0;
      var bars=p.querySelectorAll('.mc-bars__col'), rev=p.querySelectorAll('.mc-bars__bar--rev'), net=p.querySelectorAll('.mc-bars__bar--net');
      var colH=[]; for(var b=0;b<bars.length;b++){ var rb=bars[b].querySelector('.mc-bars__bar--rev'); colH.push(rb?(rb.getAttribute('style')||''):''); }
      var qRows=0; if(tables.length){ var trs=tables[0].querySelectorAll('tbody tr'); for(var rz=0;rz<trs.length;rz++){ if(!trs[rz].querySelector('.mc-empty')) qRows++; } }
      return { sel:!!sel, tables:tables.length, heads:heads, qn:qn, qRows:qRows,
        bars:bars.length, rev:rev.length, net:net.length, colH:colH, legend:!!p.querySelector('.mc-bars__legend'),
        swatches:p.querySelectorAll('.mc-bars__swatch').length, emptyBars:!!p.querySelector('.mc-bars .mc-empty') || /尚无季度数据/.test(p.textContent),
        emptyQuarter: /尚无季度报表/.test(p.textContent), hasDiv:/分红记录/.test(p.textContent), hasBb:/回购记录/.test(p.textContent) }; })()`);
    ok('M04 公司账本：公司下拉 + 4 张表（季度报表/分红/回购）+ 最近 8 季柱状容器',
      !!(mLed0 && mLed0.sel === true && mLed0.tables >= 3 && mLed0.hasDiv && mLed0.hasBb &&
        (mLed0.bars > 0 ? mLed0.legend === true && mLed0.swatches >= 2 : mLed0.emptyBars === true)),
      mLed0 ? ('tables=' + mLed0.tables + ' bars=' + mLed0.bars + ' qn=' + mLed0.qn) : '');
    ok('M05 季度报表表头（收入/净利/EPS…）+ 行数=min(8, qn)',
      !!(mLed0 && mLed0.heads[0] && mLed0.heads[0].indexOf('收入') >= 0 && mLed0.heads[0].indexOf('净利') >= 0 && mLed0.heads[0].indexOf('EPS') >= 0 &&
        mLed0.qRows === Math.min(8, mLed0.qn)), mLed0 ? ('qp=' + mLed0.qn + ' rows=' + mLed0.qRows) : '');
    ok('M06 最近 8 季 CSS 柱状：列数=min(8,qn)，每列收入/净利双柱且 --mc-h 有值',
      !!(mLed0 && mLed0.bars === Math.min(8, mLed0.qn) && mLed0.rev === mLed0.bars && mLed0.net === mLed0.bars &&
        mLed0.colH.every((s) => /--mc-h:\s*\d+%/.test(s))), mLed0 ? ('bars=' + mLed0.bars + ' rev=' + mLed0.rev + ' net=' + mLed0.net) : '');
    try { await shot('25-company-ledger.png'); } catch (e) { /* ignore */ }

    await clickSel('#mc-subnav [data-sub="company-equity"]');
    await waitActive('company-equity');
    await sleep(280);
    const mEq = await ev(`(function(){ var p=document.getElementById('mc-page-company-equity'); if(!p) return null;
      var seats=p.querySelectorAll('.mc-seats .mc-seat'), cls=[]; for(var i=0;i<seats.length;i++) cls.push(seats[i].className);
      var props=p.querySelectorAll('[data-act="co-propose"]'); var dis=0; for(var j=0;j<props.length;j++) if(props[j].disabled) dis++;
      var S=window.MC.state(); var sel=document.getElementById('mc-company-sel'); var id=sel?sel.value:'';
      var B=null; try { B=window.MC.board.overview(S,id); } catch(e){ B=null; }
      return { sel:!!sel, seats:seats.length, cls:cls, meters:p.querySelectorAll('.mc-meter-row').length, bars:p.querySelectorAll('.mc-meter').length,
        tPct:!!document.getElementById('mc-tender-pct'), tPrice:!!document.getElementById('mc-tender-price'),
        tenderBtn:!!p.querySelector('[data-act="co-tender"]'), proxyBtn:!!p.querySelector('[data-act="co-proxy"]'),
        props:props.length, disabled:dis, hint:document.getElementById('mc-propose-hint')?document.getElementById('mc-propose-hint').textContent:'',
        locked:!!p.querySelector('.mc-card--locked'), hintBand:/无董事会席位/.test(p.textContent),
        B:B?{seats:B.playerSeats,total:B.seats,control:!!B.control,pct:B.stakePct}:null,
        actionRows:p.querySelectorAll('table.mc-tbl tbody tr').length };
    })()`);
    ok('M07 股权页：席位 5 个 .mc-seat 可视化 + 2 条进度条（.mc-meter）',
      !!(mEq && mEq.seats === 5 && mEq.cls.length === 5 && mEq.cls.every((c) => /mc-seat--(empty|player|proxy)/.test(c)) && mEq.meters >= 2 && mEq.bars >= 2),
      mEq ? ('seats=' + mEq.seats + ' meters=' + mEq.meters) : '');
    ok('M08 股权页：要约收购表单（目标比例 % / 单价 CR / 发起按钮）+ 代理权争夺',
      !!(mEq && mEq.tPct && mEq.tPrice && mEq.tenderBtn && mEq.proxyBtn),
      mEq ? ('fields=' + [mEq.tPct, mEq.tPrice].join('/') + ' tender=' + mEq.tenderBtn + ' proxy=' + mEq.proxyBtn) : '');
    ok('M09 股权页：提案 3 项（派息/回购/增发）',
      !!(mEq && mEq.props === 3), mEq ? ('props=' + mEq.props + ' disabled=' + mEq.disabled) : '');
    const mHasSeat = mEq && mEq.B && (mEq.B.seats > 0 || mEq.B.control);
    ok('M10 提案按席位门控：无席位 3 按钮 disabled + 提示；有席位可提交',
      !!(mEq && (mHasSeat ? (mEq.disabled === 0 && mEq.hint === '') : (mEq.disabled === 3 && mEq.locked === true && mEq.hintBand === true && mEq.hint.indexOf('无董事会席位') >= 0))),
      mEq ? ('hasSeat=' + !!mHasSeat + ' disabled=' + mEq.disabled + ' locked=' + mEq.locked + ' hint=' + mEq.hint.slice(0, 40)) : '');
    ok('M11 公司行动记录表渲染', !!(mEq && mEq.actionRows >= 0) && /公司行动记录/.test(await ev("(document.getElementById('mc-page-company-equity')||{}).textContent||''")), '');

    /* 要约收购：低价 → 显示 why；超上限 → 显示 why；现金不足 → 显示 why */
    const mCash0 = await ev("(function(){return window.MC.state().cash;})()");
    await setField('#mc-tender-price', '0.01');
    await setField('#mc-tender-pct', '5');
    await clickSel('#mc-page-company-equity [data-act="co-tender"]');
    await sleep(180);
    const mT1 = await ev(`(function(){ var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); return { toast: ts.length?ts[ts.length-1].textContent:'', cash: window.MC.state().cash }; })()`);
    ok('M12 要约收购低价：失败并显示中文 why（要约价过低）', /要约收购失败/.test(mT1.toast) && /要约价过低/.test(mT1.toast) && Math.abs(mT1.cash - mCash0) < 0.01, mT1.toast);
    await setField('#mc-tender-price', '99999');
    await setField('#mc-tender-pct', '45');
    await clickSel('#mc-page-company-equity [data-act="co-tender"]');
    await sleep(180);
    const mT2 = await ev(`(function(){ var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); return { toast: ts.length?ts[ts.length-1].textContent:'', cash: window.MC.state().cash }; })()`);
    ok('M13 要约收购超单次上限：失败并显示中文 why（超过单次要约上限）', /要约收购失败/.test(mT2.toast) && /超过单次要约上限/.test(mT2.toast) && Math.abs(mT2.cash - mCash0) < 0.01, mT2.toast);
    await setField('#mc-tender-pct', '40');
    await setField('#mc-tender-price', '99999');
    await clickSel('#mc-page-company-equity [data-act="co-tender"]');
    await sleep(180);
    const mT3 = await ev(`(function(){ var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); return { toast: ts.length?ts[ts.length-1].textContent:'' }; })()`);
    ok('M14 要约收购现金不足：失败并显示中文 why（现金不足）', /要约收购失败/.test(mT3.toast) && /现金不足/.test(mT3.toast), mT3.toast);

    const mProxy0 = await ev("(function(){return window.MC.state().cash;})()");
    await clickSel('#mc-page-company-equity [data-act="co-proxy"]');
    await sleep(220);
    const mProxy = await ev(`(function(){ var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); return { toast: ts.length?ts[ts.length-1].textContent:'', cash: window.MC.state().cash }; })()`);
    ok('M15 代理权争夺：点击执行并提示成功/失败（或 why）',
      /代理权争夺成功/.test(mProxy.toast) || /代理权争夺失败/.test(mProxy.toast) || /代理权争夺失败：/.test(mProxy.toast) || /现金不足/.test(mProxy.toast),
      mProxy.toast + ' cashΔ=' + mProxy.cash.toFixed(2) + ' vs ' + mProxy0.toFixed(2));
    try { await shot('26-company-equity.png'); } catch (e) { /* ignore */ }

    const mCo2 = await ev(`(function(){ var s=document.getElementById('mc-company-sel'); if(!s||s.options.length<2) return null; return s.options[1].value; })()`);
    if (mCo2) {
      await setField('#mc-company-sel', mCo2);
      await sleep(250);
      const mSw = await ev(`(function(){ var s=document.getElementById('mc-company-sel'); var p=document.getElementById('mc-page-company-equity');
        var txt=p?p.textContent:''; var det=null; try { det=window.MC.company.detail(window.MC.state(), s?s.value:''); } catch(e) { det=null; }
        return { val:s?s.value:'', name:det?det.name:'', hasName: !!(det && txt.indexOf(String(det.name))>=0), seats:(p?p.querySelectorAll('.mc-seat').length:0) }; })()`);
      ok('M16 切换公司下拉：页面数据与股权页同步刷新', !!(mSw && mSw.val === mCo2 && mSw.hasName && mSw.seats === 5), JSON.stringify({ val: mSw && mSw.val, name: mSw && mSw.name }));
    } else {
      ok('M16 切换公司下拉：页面数据与股权页同步刷新', true, 'skipped (仅 1 家公司)');
    }

    /* ── N. 运营页（operations） ──────────────────────────────────────── */
    console.log('\n[N] 运营页（operations）');
    await gotoPage('operations');
    await waitActive('operations');
    await sleep(280);
    const n0 = await ev(`(function(){ var p=document.getElementById('mc-page-operations'); if(!p) return null; var S=window.MC.state();
      var ko=document.getElementById('mc-ops-kind'), co=document.getElementById('mc-ops-country');
      var kk=ko?Array.from(ko.options).map(function(o){return o.value;}):[];
      var cc=co?Array.from(co.options).map(function(o){return o.value;}):[];
      var facs=S.facilities||[]; var same=0; for(var i=0;i<facs.length;i++) if(facs[i].kind==='warehouse') same++;
      return { cards:p.querySelectorAll('.mc-fac').length, kinds:kk, countries:cc, countrySel:co?co.value:'', facs:facs.length, rows:p.querySelectorAll('tr[data-fac]').length,
        cash:S.cash, sameWh:same, empty:!!p.querySelector('.mc-empty'), totalCountries:(S.countries||[]).length,
        kpi:Array.from(p.querySelectorAll('.mc-kpi__l')).map(function(x){return x.textContent.trim();}),
        facTexts:Array.from(p.querySelectorAll('.mc-fac')).map(function(x){return x.textContent;}) }; })()`);
    ok('N01 运营页：6 类设施卡片 + 类型/国家下拉',
      !!(n0 && n0.cards === 6 && n0.kinds.length === 6 && n0.kinds.indexOf('warehouse') >= 0 && n0.countries.length === n0.totalCountries && n0.totalCountries > 0),
      n0 ? ('cards=' + n0.cards + ' kinds=' + n0.kinds.join('/') + ' countries=' + n0.countries.length) : '');
    ok('N02 每类卡片含「已建 n / 5」与成本/产出/维护/最高等级',
      !!(n0 && n0.facTexts.length === 6 && n0.facTexts.every((t) => /已建\s*\d+\s*\/\s*5/.test(t) && /建设成本/.test(t) && /最高等级/.test(t))), '');
    ok('N03 汇总条：设施数/日收入/日维护/日净收入/现金',
      !!(n0 && ['设施数', '日收入', '日维护', '日净收入', '现金'].every((k) => n0.kpi.indexOf(k) >= 0)), n0 ? n0.kpi.join('/') : '');
    ok('N04 已建列表与引擎一致（空态或行数=设施数）',
      !!(n0 && ((n0.facs === 0 && n0.rows === 0 && n0.empty === true) || (n0.facs > 0 && n0.rows === n0.facs))), n0 ? ('facs=' + n0.facs + ' rows=' + n0.rows) : '');

    await setField('#mc-ops-kind', 'warehouse');
    const nCtry = await ev("(function(){ var c=document.getElementById('mc-ops-country'); return c&&c.options.length?c.value:''; })()");
    await setField('#mc-ops-country', nCtry);
    await clickSel('#mc-page-operations [data-act="ops-build"]');
    await sleep(220);
    const nB = await ev(`(function(){ var S=window.MC.state(); var ts=document.querySelectorAll('#mc-toast-host .mc-toast');
      var p=document.getElementById('mc-page-operations'); var fs2=S.facilities||[];
      return { toast:ts.length?ts[ts.length-1].textContent:'', facs:fs2.length, rows:p?p.querySelectorAll('tr[data-fac]').length:0, cash:S.cash,
        last:fs2.length?fs2[fs2.length-1]:null, firstOk: (fs2.length?fs2[0].id:null) }; })()`);
    const nCanBuild = n0 && n0.cash >= 35000 && n0.facs < 12 && n0.sameWh < 5;
    ok('N05 建设设施：成功入列（toast 已建成 / 列表 +1），失败显示中文 why',
      nCanBuild
        ? (nB.facs === n0.facs + 1 && /已建成/.test(nB.toast) && nB.rows === nB.facs)
        : (/建设失败/.test(nB.toast) && nB.facs === n0.facs && /现金不足|上限/.test(nB.toast)),
      nB.toast + ' facs=' + n0.facs + '→' + nB.facs);
    let nUpOk = false, nSellOk = false, nDetail = '';
    if (nCanBuild && nB.last) {
      const fid = nB.last.id;
      const row0 = await ev(`(function(){ var tr=document.querySelector('#mc-page-operations tr[data-fac=' + JSON.stringify(fid) + ']');
        if(!tr) return null; var ups=tr.querySelector('[data-act="ops-upgrade"]'), sell=tr.querySelector('[data-act="ops-sell"]');
        return { tds: tr.querySelectorAll('td').length, txt: tr.textContent, up: !!ups, sell: !!sell }; })()`);
      nDetail = row0 ? ('tds=' + row0.tds + ' up=' + row0.up + ' sell=' + row0.sell) : 'no-row';
      ok('N06 已建行：等级/日收入/日净/升级/出售齐全', !!(row0 && row0.tds >= 8 && /Lv\.1/.test(row0.txt) && row0.up === true && row0.sell === true), nDetail);
      const cashBeforeUp = nB.cash;
      await clickSel('#mc-page-operations tr[data-fac=' + fid + '] [data-act="ops-upgrade"]');
      await sleep(220);
      const nUp = await ev(`(function(){ var S=window.MC.state(); var ts=document.querySelectorAll('#mc-toast-host .mc-toast');
        var f=(S.facilities||[]).filter(function(x){return x.id===${JSON.stringify(fid)};})[0]||null;
        return { toast:ts.length?ts[ts.length-1].textContent:'', level:f?f.level:null, cash:S.cash }; })()`);
      nUpOk = /已升级至/.test(nUp.toast) ? (nUp.level === 2 && nUp.cash < cashBeforeUp) : (/升级失败/.test(nUp.toast) && /现金不足|最高等级/.test(nUp.toast) && nUp.level === 1);
      ok('N07 设施升级：扣款并升到 Lv.2（或现金不足显示 why）', nUpOk, nUp.toast + ' level=' + nUp.level);
      await clickSel('#mc-page-operations tr[data-fac=' + fid + '] [data-act="ops-sell"]');
      await sleep(240);
      const nSell = await ev(`(function(){ var S=window.MC.state(); var ts=document.querySelectorAll('#mc-toast-host .mc-toast');
        return { toast:ts.length?ts[ts.length-1].textContent:'', facs:(S.facilities||[]).length, cash:S.cash }; })()`);
      nSellOk = /已出售/.test(nSell.toast) && nSell.facs === nB.facs - 1 && /返还/.test(nSell.toast);
      ok('N08 设施出售：返还现金并从列表移除', nSellOk, nSell.toast + ' facs=' + nSell.facs);
    } else {
      ok('N06 已建行：等级/日收入/日净/升级/出售齐全', !nCanBuild, nCanBuild ? 'no-row' : 'skipped (未满足建设条件)');
      ok('N07 设施升级：扣款并升到 Lv.2（或现金不足显示 why）', !nCanBuild, 'skipped');
      ok('N08 设施出售：返还现金并从列表移除', !nCanBuild, 'skipped');
    }
    ok('N09 运营页空态/列表态渲染稳定且无 JS 错', (realExceptions.length + consoleErrors.length) - lErr0 === 0, 'errs=' + ((realExceptions.length + consoleErrors.length) - lErr0));
    try { await shot('27-operations.png'); } catch (e) { /* ignore */ }

    /* ── O. 新闻中心（news） ─────────────────────────────────────────── */
    console.log('\n[O] 新闻中心（news）');
    await gotoPage('news');
    await waitActive('news');
    await sleep(300);
    const o0 = await ev(`(function(){ var p=document.getElementById('mc-page-news'); if(!p) return null; var S=window.MC.state();
      var sm=null; try { sm=window.MC.news.summary(S); } catch(e){ sm=null; }
      var list=[]; try { list=window.MC.news.list(S,{limit:100}); } catch(e){ list=[]; }
      var cards=p.querySelectorAll('#mc-news-list .mc-news-card');
      var cats=p.querySelectorAll('[data-news-cat]'), carr=[]; for(var i=0;i<cats.length;i++) carr.push(cats[i].getAttribute('data-news-cat'));
      var co=document.getElementById('mc-news-company');
      var unEl=document.getElementById('mc-news-unread'), totEl=document.getElementById('mc-news-total'), cntEl=document.getElementById('mc-news-count');
      var unreadCards=p.querySelectorAll('.mc-news-card--unread').length;
      return { q:!!document.getElementById('mc-news-q'), co:!!co, coOpts:co?co.options.length:0,
        cats:carr, catOn:(p.querySelector('[data-news-cat].on')||{}).getAttribute?p.querySelector('[data-news-cat].on').getAttribute('data-news-cat'):null,
        cards:cards.length, listN:list.length, smUnread:sm?sm.unread:null, smTotal:sm?sm.total:null,
        unreadTxt:unEl?unEl.textContent:null, totalTxt:totEl?totEl.textContent:null, countTxt:cntEl?cntEl.textContent:null,
        readall:!!p.querySelector('[data-act="readall"]'), unreadCards:unreadCards,
        first: cards.length ? { time:!!cards[0].querySelector('.mc-news-card__time'), cat:!!cards[0].querySelector('.mc-news-card__cat'),
          title:!!cards[0].querySelector('.mc-news-card__title'), src:!!cards[0].querySelector('.mc-news-card__src'),
          role:cards[0].getAttribute('role'), id:cards[0].getAttribute('data-id') } : null,
        empty:!!p.querySelector('#mc-news-list .mc-empty'), badge:(document.getElementById('mc-news-badge')||{}).textContent,
        toolbar:!!p.querySelector('.mc-news-toolbar') }; })()`);
    ok('O01 新闻中心控件：搜索框 #mc-news-q、公司下拉 13 项、类别 7 按钮（全部+6 类）',
      !!(o0 && o0.q && o0.co && o0.coOpts === 13 && o0.toolbar && o0.readall &&
        o0.cats.join(',') === 'all,macro,company,rumor,market,regulatory,world' && o0.catOn === 'all'), o0 ? ('cats=' + o0.cats.join(',') + ' coOpts=' + o0.coOpts) : '');
    ok('O02 未读计数与引擎 summary 一致（未读/总数/角标）',
      !!(o0 && String(o0.unreadTxt) === String(o0.smUnread) && String(o0.totalTxt) === String(o0.smTotal) &&
        String(o0.countTxt) === String(o0.cards) && String(o0.badge) === String(o0.smUnread)),
      o0 ? ('unread=' + o0.unreadTxt + '/' + o0.smUnread + ' total=' + o0.totalTxt + '/' + o0.smTotal + ' badge=' + o0.badge) : '');
    ok('O03 新闻卡片列表渲染（数量与 list 一致或空态），卡片含时间/类别/标题/来源',
      !!(o0 && ((o0.cards === 0 && o0.empty === true) || (o0.cards > 0 && o0.cards === Math.min(o0.listN, 100) &&
        o0.first && o0.first.time && o0.first.cat && o0.first.title && o0.first.src && o0.first.role === 'button' && o0.first.id))),
      o0 ? ('cards=' + o0.cards + ' list=' + o0.listN + ' unreadCards=' + o0.unreadCards) : '');

    /* 点击未读卡片 → markRead 更新未读与卡片状态 */
    let oRead = null;
    if (o0 && o0.unreadCards > 0) {
      const unreadId = await ev("(function(){ var c=document.querySelector('#mc-news-list .mc-news-card--unread'); return c?c.getAttribute('data-id'):''; })()");
      await clickSel('#mc-news-list .mc-news-card--unread');
      await sleep(260);
      oRead = await ev(`(function(){ var S=window.MC.state(); var sm=window.MC.news.summary(S);
        var unEl=document.getElementById('mc-news-unread'), bd=document.getElementById('mc-news-badge');
        var c=document.querySelector('#mc-news-list .mc-news-card[data-id=' + JSON.stringify(${JSON.stringify(unreadId)}) + ']');
        return { smUnread:sm.unread, unreadTxt:unEl?unEl.textContent:null, badge:bd?bd.textContent:null, unreadCards:document.querySelectorAll('#mc-news-list .mc-news-card--unread').length, stillUnread: c?c.classList.contains('mc-news-card--unread'):null }; })()`);
    } else {
      oRead = { smUnread: o0 ? o0.smUnread : 0, unreadTxt: o0 ? o0.unreadTxt : '0', badge: o0 ? o0.badge : '0', unreadCards: 0, stillUnread: false };
    }
    ok('O04 点击未读卡片：markRead 生效、未读数/角标/卡片样式同步更新',
      !!(o0 && (o0.unreadCards === 0 || (oRead && oRead.smUnread === o0.smUnread - 1 && String(oRead.unreadTxt) === String(oRead.smUnread) &&
        String(oRead.badge) === String(oRead.smUnread) && oRead.unreadCards === o0.unreadCards - 1 && oRead.stillUnread === false))),
      JSON.stringify({ before: o0 && o0.unreadCards, after: oRead }));

    /* 类别筛选 */
    await clickSel('#mc-news-cats [data-news-cat="macro"], #mc-page-news [data-news-cat="macro"]');
    await sleep(260);
    const oCat = await ev(`(function(){ var p=document.getElementById('mc-page-news'); var S=window.MC.state();
      var on=p.querySelector('[data-news-cat].on'); var cards=p.querySelectorAll('#mc-news-list .mc-news-card');
      var cats=[]; for(var i=0;i<cards.length;i++){ var c=cards[i].querySelector('.mc-news-card__cat'); cats.push(c?c.textContent.trim():''); }
      var exp=window.MC.news.list(S,{cat:'macro',limit:100}).length;
      return { on:on?on.getAttribute('data-news-cat'):null, cards:cards.length, exp:exp, cats:cats,
        empty:!!p.querySelector('#mc-news-list .mc-empty'), countTxt:(document.getElementById('mc-news-count')||{}).textContent }; })()`);
    ok('O05 类别筛选（宏观）：激活按钮/列表只含宏观/条数=引擎查询',
      !!(oCat && oCat.on === 'macro' && oCat.cards === Math.min(oCat.exp, 100) && String(oCat.countTxt) === String(oCat.cards) &&
        (oCat.cards === 0 ? oCat.empty === true : oCat.cats.every((t) => t === '宏观'))),
      JSON.stringify({ on: oCat && oCat.on, cards: oCat && oCat.cards, exp: oCat && oCat.exp }));

    /* 搜索：无结果空态 → 清空恢复 */
    await setField('#mc-news-q', 'zzzz-无此新闻-9999');
    await sleep(260);
    const oEmpty = await ev(`(function(){ var p=document.getElementById('mc-page-news');
      var em=p.querySelector('#mc-news-list .mc-empty');
      return { cards:p.querySelectorAll('#mc-news-list .mc-news-card').length, empty:!!em, txt:em?em.textContent:'', countTxt:(document.getElementById('mc-news-count')||{}).textContent }; })()`);
    await setField('#mc-news-q', '');
    await sleep(260);
    const oClear = await ev(`(function(){ var p=document.getElementById('mc-page-news'); var S=window.MC.state();
      return { cards:p.querySelectorAll('#mc-news-list .mc-news-card').length, exp:window.MC.news.list(S,{cat:'macro',limit:100}).length, q:document.getElementById('mc-news-q').value }; })()`);
    ok('O06 搜索无结果：空态「没有匹配的新闻」；清空关键词恢复列表',
      !!(oEmpty && oEmpty.cards === 0 && oEmpty.empty === true && /没有匹配的新闻/.test(oEmpty.txt) && String(oEmpty.countTxt) === '0' &&
        oClear && oClear.q === '' && oClear.cards === Math.min(oClear.exp, 100)),
      JSON.stringify({ empty: oEmpty && oEmpty.empty, back: oClear && oClear.cards }));

    /* 公司筛选 */
    await clickSel('#mc-page-news [data-news-cat="all"]');
    await sleep(240);
    const oCoVal = await ev("(function(){ var c=document.getElementById('mc-news-company'); return c&&c.options.length>1?c.options[1].value:''; })()");
    let oCo = null;
    if (oCoVal) {
      await setField('#mc-news-company', oCoVal);
      await sleep(260);
      oCo = await ev(`(function(){ var p=document.getElementById('mc-page-news'); var S=window.MC.state();
        var val=document.getElementById('mc-news-company').value;
        var exp=window.MC.news.list(S,{companyId:val,limit:100}).length;
        var cards=p.querySelectorAll('#mc-news-list .mc-news-card');
        return { val:val, cards:cards.length, exp:exp, empty:!!p.querySelector('#mc-news-list .mc-empty'), coLabel: exp? (cards.length? (cards[0].querySelector('.mc-news-card__co')||{}).textContent||'' : '') : '' }; })()`);
      await setField('#mc-news-company', '');
      await sleep(220);
    }
    ok('O07 公司筛选：列表条数=引擎 companyId 查询（或空态）',
      !!(oCo && oCo.val === oCoVal && oCo.cards === Math.min(oCo.exp, 100) && (oCo.cards === 0 ? oCo.empty === true : oCo.coLabel.length > 0)),
      oCo ? JSON.stringify({ cards: oCo.cards, exp: oCo.exp }) : 'skipped');

    /* 全部已读 */
    const oUnreadPre = await ev("(function(){ return window.MC.news.unread(window.MC.state()); })()");
    await clickSel('#mc-page-news [data-act="readall"]');
    await sleep(300);
    const oAll = await ev(`(function(){ var S=window.MC.state(); var ts=document.querySelectorAll('#mc-toast-host .mc-toast');
      var sm=window.MC.news.summary(S); var unEl=document.getElementById('mc-news-unread'), bd=document.getElementById('mc-news-badge'), un=document.getElementById('mc-unread');
      var p=document.getElementById('mc-page-news');
      return { smUnread:sm.unread, unreadTxt:unEl?unEl.textContent:null, badge:bd?bd.textContent:null, badgeHidden:bd?bd.hidden:null,
        unHidden:un?un.hidden:null, unTxt:un?un.textContent:null, unreadCards:p.querySelectorAll('#mc-news-list .mc-news-card--unread').length,
        toast:ts.length?ts[ts.length-1].textContent:'' }; })()`);
    ok('O08 全部已读：未读清零、卡片未读标记清除、角标隐藏、toast 提示',
      !!(oAll && oAll.smUnread === 0 && String(oAll.unreadTxt) === '0' && String(oAll.badge) === '0' && oAll.badgeHidden === true &&
        oAll.unreadCards === 0 && oAll.unHidden === true && /已读|没有未读/.test(oAll.toast)),
      JSON.stringify({ pre: oUnreadPre, post: oAll }));
    ok('O09 新闻中心无 JS 错且保留全部已读按钮', (realExceptions.length + consoleErrors.length) - lErr0 === 0 && !!(o0 && o0.readall), '');
    try { await shot('28-news-center.png'); } catch (e) { /* ignore */ }

    /* ── P. K 线 v2 ──────────────────────────────────────────────────── */
    console.log('\n[P] K 线 v2（candles / 5 周期 / scale / markers / pulse / 空态）');
    await gotoPage('market');
    await waitActive('market');
    await sleep(380);
    const p0 = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart; var panel=document.getElementById('mc-market-chart-panel');
      var tfs=panel?panel.querySelectorAll('[data-act="mk-tf"]'):[], tfa=[]; for(var i=0;i<tfs.length;i++) tfa.push(tfs[i].getAttribute('data-tf'));
      var tfOn=panel?panel.querySelector('[data-act="mk-tf"].on'):null;
      var ss=panel?panel.querySelectorAll('[data-act="mk-scale"]'):[], sa=[]; for(var j=0;j<ss.length;j++) sa.push({v:ss[j].getAttribute('data-scale'),on:ss[j].classList.contains('on'),t:ss[j].textContent.trim()});
      var legend=document.getElementById('mc-market-legend');
      return { has:!!(cv&&c&&c.getState), ver:(window.MCChart&&window.MCChart.version)||null, st:c&&c.getState?c.getState():null,
        tfs:tfa, tfOn:tfOn?tfOn.getAttribute('data-tf'):null, scales:sa, legend:legend?legend.textContent:'',
        cw:cv?cv.width:0, ch:cv?cv.height:0, tag:panel&&panel.querySelector('.mc-kline-tag--dim')?panel.querySelector('.mc-kline-tag--dim').textContent:'',
        panelTags:panel?panel.querySelectorAll('.mc-kline-tag').length:0 }; })()`);
    ok('P01 行情页 K 线使用 MCChart.candles v2（tickCross/legend/5 周期 1m 生效）',
      !!(p0 && p0.has === true && p0.ver === 'v3' && p0.st && p0.st.tf === '1m' && p0.st.bars >= 2 && p0.cw > 0 && p0.ch > 0 &&
        /^O /.test(String(p0.legend).trim()) && p0.panelTags >= 2), p0 ? ('ver=' + p0.ver + ' tf=' + (p0.st && p0.st.tf) + ' bars=' + (p0.st && p0.st.bars) + ' legend=' + String(p0.legend).slice(0, 30)) : '');
    ok('P02 5 周期按钮 1m/5m/15m/1h/1D 且当前 1m 高亮', !!(p0 && p0.tfs.join(',') === '1m,5m,15m,1h,1D' && p0.tfOn === '1m'), p0 ? p0.tfs.join(',') : '');
    ok('P03 scale 切换按钮（自适应/全幅）且默认 auto',
      !!(p0 && p0.scales.length === 2 && p0.scales[0].v === 'auto' && p0.scales[0].on === true && p0.scales[1].v === 'wide' &&
        /自适应/.test(p0.scales[0].t) && /全幅/.test(p0.scales[1].t) && p0.st && p0.st.scaleMode === 'auto'),
      p0 ? JSON.stringify(p0.scales) : '');

    let pTfOk = 0, pTfBad = '', pTfBars = {};
    for (const tf of ['5m', '15m', '1h', '1D', '1m']) {
      await clickSel('#mc-market-chart-panel [data-act="mk-tf"][data-tf="' + tf + '"]');
      await sleep(340);
      const r = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart;
        if(!c) return {has:false}; var st=c.getState(); var panel=document.getElementById('mc-market-chart-panel');
        var on=panel?panel.querySelector('[data-act="mk-tf"].on'):null;
        return { has:true, tf:st.tf, bars:st.bars, scaleMode:st.scaleMode, win:st.window, on:on?on.getAttribute('data-tf'):null, cvNew:!!cv.__mcChart }; })()`);
      if (r.has && r.tf === tf && r.on === tf && r.cvNew === true && r.bars >= 0) pTfOk++; else pTfBad += tf + ':' + JSON.stringify(r) + ' ';
      pTfBars[tf] = r.bars;
    }
    ok('P04 周期切换 5 次：update/重建正常、active 与 state.tf 同步', pTfOk === 5 && pTfBad === '', pTfOk + '/5 bars=' + JSON.stringify(pTfBars));

    await clickSel('#mc-market-chart-panel [data-act="mk-scale"][data-scale="wide"]');
    await sleep(340);
    const pWide = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart; var panel=document.getElementById('mc-market-chart-panel');
      var ss=panel?panel.querySelectorAll('[data-act="mk-scale"]'):[], o={}; for(var i=0;i<ss.length;i++) o[ss[i].getAttribute('data-scale')]=ss[i].classList.contains('on');
      var st=c?c.getState():{}; var sc=c?c.getScale():null;
      return { mode:st.scaleMode, src:sc?sc.source:null, on:o, bars:st.bars }; })()`);
    await clickSel('#mc-market-chart-panel [data-act="mk-scale"][data-scale="auto"]');
    await sleep(340);
    const pAuto = await ev(`(function(){ var c=document.getElementById('mc-market-chart').__mcChart; var st=c?c.getState():{}; var sc=c?c.getScale():null;
      return { mode:st.scaleMode, src:sc?sc.source:null }; })()`);
    ok('P05 scale 切换：全幅→wide（source=wide、按钮高亮），自适应→auto（source=auto）',
      !!(pWide && pWide.mode === 'wide' && pWide.src === 'wide' && pWide.on.wide === true && pWide.on.auto === false &&
        pAuto && pAuto.mode === 'auto' && pAuto.src === 'auto'),
      JSON.stringify({ wide: pWide, auto: pAuto }));

    /* markers：选择有成交订单的标的 */
    const pMarkPick = await ev(`(function(){ var S=window.MC.state();
      var cur=document.querySelector('#mc-page-market [data-act="mk-sym"].on'); var cs=cur?cur.getAttribute('data-sym'):'';
      var has=function(sym){ return (S.orders||[]).some(function(o){ return o.sym===sym && Number(o.filled)>0 && Number(o.avgFill)>0; }); };
      if (has(cs)) return { sym:cs, clicked:false };
      var bs=document.querySelectorAll('#mc-market-list [data-act="mk-sym"]');
      for(var i=0;i<bs.length;i++){ var s=bs[i].getAttribute('data-sym'); if(has(s)){ bs[i].click(); return { sym:s, clicked:true }; } }
      return { sym:cs, clicked:false }; })()`);
    if (pMarkPick && pMarkPick.clicked) { await sleep(340); }
    await sleep(120);
    /* 新下一笔市价单（当前 bar 内），确保 markers 落在可见 K 线区间 */
    const pFresh = await ev(`(function(){ var S=JSON.parse(JSON.stringify(window.MC.state())); if((S.cash||0) < 5000){ S.cash = 5000; window.MC.load(S); }
      var cur=document.querySelector('#mc-page-market [data-act="mk-sym"].on'); var sym=cur?cur.getAttribute('data-sym'):'';
      if(!sym) return null; var r=null; try { r=window.MC.order({sym:sym,side:'buy',type:'market',qty:1,lev:1}); } catch(e){ r={ok:false,err:String(e&&e.message||e)}; }
      if(window.MCUI && window.MCUI.go) window.MCUI.go('market'); return { sym:sym, ok:!!(r&&r.ok), cash:window.MC.state().cash, err:r&&(r.why||r.err||r.code)||null }; })()`);
    await sleep(240);
    const pMk = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart;
      var S=window.MC.state(); var cur=document.querySelector('#mc-page-market [data-act="mk-sym"].on'); var sym=cur?cur.getAttribute('data-sym'):'';
      var bars=c?c.getBars():[]; var bt0=bars.length?Number(bars[0].t):Infinity, bt1=bars.length?Number(bars[bars.length-1].t):-Infinity;
      var exp=0, ids=[]; (S.orders||[]).forEach(function(o){ if(o.sym===sym && Number(o.filled)>0 && Number(o.avgFill)>0 && Number(o.createdAtTick)>=bt0 && Number(o.createdAtTick)<=bt1){ exp++; ids.push({id:o.id,side:o.side,reason:o.reason,avg:o.avgFill,t:o.createdAtTick}); } });
      var ms=c?c.getMarkers():[]; var kinds=[]; var bad=0;
      for(var i=0;i<ms.length;i++){ kinds.push(ms[i].kind); if(!(ms[i].index>=0 && ms[i].index<bars.length)) bad++; }
      return { sym:sym, fresh:${JSON.stringify(pFresh)}, exp:Math.min(exp,24), got:ms.length, kinds:kinds, bad:bad, bars:bars.length, orders:ids.slice(-3), tags:(document.getElementById('mc-market-chart-panel')||{}).textContent||'' }; })()`);
    ok('P06 markers 传入 chart：数量=已成交订单（≤24）、index 落在 bars 内、kind=open/close',
      !!(pMk && pMk.exp > 0 && pMk.got === pMk.exp && pMk.bad === 0 && pMk.kinds.every((k) => k === 'open' || k === 'close') &&
        pMk.tags.indexOf(pMk.sym) >= 0),
      pMk ? ('sym=' + pMk.sym + ' got=' + pMk.got + '/' + pMk.exp + ' kinds=' + pMk.kinds.join(',') + ' bars=' + pMk.bars + ' bad=' + pMk.bad) : '');

    /* 十字线 hover 浮层 + 图例更新 */
    const pHov = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv.__mcChart; var r=cv.getBoundingClientRect();
      var x=r.left + r.width*0.55, y=r.top + r.height*0.4;
      cv.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:x,clientY:y}));
      var h=c.getHover(); var lg=(document.getElementById('mc-market-legend')||{}).textContent||'';
      return { hover:h?{i:h.index,hasBar:!!h.bar}:null, legend:lg, rect:{w:Math.round(r.width),h:Math.round(r.height)} }; })()`);
    await sleep(80);
    try { await shot('30-kline-v2.png'); } catch (e) { /* ignore */ }
    const pHov2 = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv.__mcChart;
      cv.dispatchEvent(new MouseEvent('mouseleave',{bubbles:true}));
      var h=c.getHover(); var st=c.getState();
      return { hover: h?{i:h.index}:null, hoverState:st.hover }; })()`);
    ok('P07 十字线：mousemove 有 hover（bar/index≥0）且图例含 O/H/L/C；mouseleave 清除 hover 状态',
      !!(pHov && pHov.hover && pHov.hover.i >= 0 && pHov.hover.hasBar && /O /.test(pHov.legend) &&
        pHov2 && pHov2.hover === null && pHov2.hoverState === -1),
      pHov ? ('hover=' + JSON.stringify(pHov.hover) + ' legend=' + pHov.legend.slice(0, 24) + ' leave=' + JSON.stringify(pHov2 && pHov2.hover)) : '');

    const pPulse = await ev(`(function(){ var cv=document.getElementById('mc-market-chart'); var c=cv.__mcChart;
      var r1=window.MCChart.pulse(cv); var r2=c.pulse(); var st=c.getState();
      var bad=0; try { window.MCChart.pulse(null); window.MCChart.pulse('nope'); } catch(e){ bad=1; }
      return { r1:r1, r2:r2, pulsing:st.pulsing, bad:bad }; })()`);
    await sleep(300);
    const pPulse2 = await ev(`(function(){ var c=document.getElementById('mc-market-chart').__mcChart; var st=c.getState(); return { pulsing:st.pulsing, bars:st.bars }; })()`);
    ok('P08 MCChart.pulse(canvas) 不抛错并触发脉冲，120ms 后结束；空参数安全',
      !!(pPulse && pPulse.r1 === true && pPulse.r2 === true && pPulse.pulsing === true && pPulse.bad === 0 && pPulse2 && pPulse2.pulsing === false && pPulse2.bars > 0),
      JSON.stringify({ p1: pPulse, after: pPulse2 }));

    const pEmpty = await ev(`(function(){
      var cv=document.createElement('canvas'); cv.width=360; cv.height=200; cv.style.cssText='position:fixed;left:-9999px;top:0;width:360px;height:200px;'; document.body.appendChild(cv);
      var r={};
      try { var i0=window.MCChart.candles(cv,{bars:[],tf:'1m',empty:'空态测试'}); r.emptyBars=i0.getBars().length; r.emptyState=i0.getState();
        r.emptyLegend=(function(){ var e=document.createElement('div'); return e; })(); var lay=i0.getLayout(); r.emptyLayout=!!lay; var sc=i0.getScale(); r.emptyScale=!!sc; i0.destroy(); r.destroyed=!!i0.getState().destroyed; } catch(e){ r.emptyErr=String((e&&e.message)||e); }
      try { var i1=window.MCChart.candles(cv,{bars:[{t:1700000000000,o:10,h:11,l:9,c:10.5,v:100}],tf:'1m'}); r.oneBars=i1.getBars().length; r.oneState=i1.getState(); r.oneScale=!!i1.getScale(); r.oneHover=i1.getHover(); i1.destroy(); } catch(e){ r.oneErr=String((e&&e.message)||e); }
      try { var i2=window.MCChart.candles(cv,{bars:[],tf:'1m'}); r.pulseEmpty=i2.pulse(); r.updateEmpty=(function(){ try { i2.update({bars:[]}); return true; } catch(e){ return false; } })(); r.updateOne=(function(){ try { i2.update({bars:[{t:1700000000000,o:10,h:11,l:9,c:10.5,v:100}],tf:'5m'}); return true; } catch(e){ return false; } })(); i2.destroy(); } catch(e){ r.pulseErr=String((e&&e.message)||e); }
      if(cv.parentNode) cv.parentNode.removeChild(cv);
      var live2=document.getElementById('mc-market-chart'); r.liveExists=!!(live2&&live2.__mcChart);
      return r; })()`);
    ok('P09 空态/单 bar 安全：不抛错、bars 长度正确、单 bar 有 scale、空态 pulse 返回 false、销毁正常',
      !!(pEmpty && !pEmpty.emptyErr && pEmpty.emptyBars === 0 && pEmpty.emptyState && pEmpty.emptyState.bars === 0 &&
        !pEmpty.oneErr && pEmpty.oneBars === 1 && pEmpty.oneState && pEmpty.oneState.bars === 1 && pEmpty.oneScale === true &&
        pEmpty.pulseEmpty === false && pEmpty.updateEmpty === true && pEmpty.updateOne === true && pEmpty.liveExists === true),
      JSON.stringify(pEmpty));

    /* 交易台小 K 线同用 v2 */
    await gotoPage('trade');
    await waitActive('trade');
    await sleep(380);
    const pTrade0 = await ev(`(function(){ var cv=document.getElementById('mc-trade-chart'); var c=cv&&cv.__mcChart;
      return { has:!!(cv&&c&&c.getState), st:c?c.getState():null, legend:(document.getElementById('mc-trade-legend')||{}).textContent||'',
        panel:!!document.getElementById('mc-trade-chart-panel'), tfs:(document.getElementById('mc-trade-chart-panel')||{querySelectorAll:function(){return[];}}).querySelectorAll('[data-act="mk-tf"]').length }; })()`);
    await clickSel('#mc-trade-chart-panel [data-act="mk-tf"][data-tf="5m"]');
    await sleep(340);
    const pTrade1 = await ev(`(function(){ var cv=document.getElementById('mc-trade-chart'); var c=cv&&cv.__mcChart;
      return { has:!!(cv&&c), tf:c?c.getState().tf:null, bars:c?c.getState().bars:0, cvTag:true }; })()`);
    ok('P10 交易台小 K 线使用 v2 且周期切换刷新',
      !!(pTrade0 && pTrade0.has === true && pTrade0.panel === true && pTrade0.tfs === 5 && /^O /.test(String(pTrade0.legend).trim()) &&
        pTrade1 && pTrade1.has === true && pTrade1.tf === '5m' && pTrade1.bars >= 0),
      JSON.stringify({ t0: pTrade0 && pTrade0.st && pTrade0.st.tf, t1: pTrade1 }));

    /* 切换标的：市场页重建不报错 */
    await gotoPage('market');
    await waitActive('market');
    await sleep(360);
    const pSym0 = await ev("(function(){ var a=document.querySelector('#mc-market-list [data-act=\"mk-sym\"].on'); return a?a.getAttribute('data-sym'):''; })()");
    const pSym1 = await ev(`(function(){ var bs=document.querySelectorAll('#mc-market-list [data-act="mk-sym"]');
      for(var i=0;i<bs.length;i++){ if(!bs[i].classList.contains('on')){ var s=bs[i].getAttribute('data-sym'); bs[i].click(); return s; } } return ''; })()`);
    await sleep(360);
    const pSym2 = await ev(`(function(){ var a=document.querySelector('#mc-market-list [data-act="mk-sym"].on'); var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart;
      var panel=document.getElementById('mc-market-chart-panel'); var tag=panel?panel.querySelector('.mc-kline-tag--dim'):null;
      return { sym:a?a.getAttribute('data-sym'):'', has:!!(cv&&c&&c.getState), tag:tag?tag.textContent:'', head:(document.getElementById('mc-market-quote')||{}).textContent||'', bars:c?c.getState().bars:0 }; })()`);
    ok('P11 切换标的：K 线重建（v2 实例存在）且标题/报价同步',
      !!(pSym1 && pSym2 && pSym2.sym === pSym1 && pSym2.sym !== pSym0 && pSym2.has === true && pSym2.tag.indexOf(pSym1) >= 0 &&
        pSym2.head.indexOf(pSym1) >= 0), JSON.stringify({ from: pSym0, to: pSym1, got: pSym2 && pSym2.sym, tag: pSym2 && pSym2.tag }));

    /* 实时模式：每 tick pulse + 局部刷新 */
    const pLive0 = await ev(`(function(){ window.__mcPulseN=0; if(!window.__mcPulseOrig) window.__mcPulseOrig=window.MCChart.pulse;
      window.MCChart.pulse=function(c){ window.__mcPulseN++; return window.__mcPulseOrig.apply(window.MCChart,arguments); };
      var S=window.MC.state(); var b=document.getElementById('btn-live');
      var q0=(document.getElementById('mc-market-quote')||{}).textContent||'';
      var bars0=(document.getElementById('mc-market-book')||{}).querySelectorAll('[data-px]').length;
      if(b) b.click();
      return { tick:S.clock.tick, q0:q0, bars0:bars0, liveOn:!!(b&&b.classList.contains('on')) }; })()`);
    await sleep(820);
    const pLive1 = await ev(`(function(){ var S=window.MC.state(); var b=document.getElementById('btn-live');
      var q1=(document.getElementById('mc-market-quote')||{}).textContent||'';
      var cv=document.getElementById('mc-market-chart'); var c=cv&&cv.__mcChart;
      return { tick:S.clock.tick, pulseN:window.__mcPulseN||0, liveOn:!!(b&&b.classList.contains('on')), q1:q1,
        bars:(document.getElementById('mc-market-book')||{}).querySelectorAll('[data-px]').length, has:!!(cv&&c) }; })()`);
    await clickSel('#btn-live');
    await sleep(220);
    const pLive2 = await ev(`(function(){ var b=document.getElementById('btn-live'); var cv=document.getElementById('mc-market-chart');
      return { liveOn:!!(b&&b.classList.contains('on')), pulseN:window.__mcPulseN||0, has:!!(cv&&cv.__mcChart), tick:window.MC.state().clock.tick }; })()`);
    ok('P12 实时模式：tick 前进且每 tick 调 MCChart.pulse + 报价/盘口局部刷新；可关闭',
      !!(pLive0 && pLive1 && pLive2 && pLive0.liveOn === true && pLive1.liveOn === true && pLive1.tick > pLive0.tick &&
        pLive1.pulseN >= 1 && pLive1.q1 !== pLive0.q0 && pLive1.bars > 0 && pLive1.has === true &&
        pLive2.liveOn === false && pLive2.has === true),
      JSON.stringify({ tick: [pLive0 && pLive0.tick, pLive1 && pLive1.tick], pulseN: pLive1 && pLive1.pulseN, live: pLive2 }));

    /* ── Q. 开平动画 ─────────────────────────────────────────────────── */
    console.log('\n[Q] 开平动画（flash / row-enter / row-exit / 数字滚动）');
    await gotoPage('trade');
    await waitActive('trade');
    await sleep(320);
    const qConfirm = await ev("(function(){ var S=window.MC.state(); return { confirm: S.settings && S.settings.confirmOrder, sym: (document.querySelector('#mc-page-trade [data-act=\"td-pick\"].on')||{getAttribute:function(){return '';}}).getAttribute('data-sym') }; })()");
    if (qConfirm && qConfirm.confirm !== false) {
      await ev("(function(){ window.MCUI.act('opensettings', null); return 1; })()");
      await sleep(180);
      await ev("(function(){ var cb=document.querySelector('#dlg-settings [data-set=\"confirmOrder\"]'); if(cb){ cb.checked=false; cb.dispatchEvent(new Event('change',{bubbles:true})); } return 1; })()");
      await clickSel('#dlg-settings [data-act="savesettings"]');
      await sleep(180);
    }
    /* 前序 H/M/N 等测试可能已消耗/注入现金（强平 fixture 会压到负现金），Q 段先补足保证金再下单 */
    await ev("(function(){ var S=JSON.parse(JSON.stringify(window.MC.state())); if((S.cash||0) < 5000){ S.cash = 5000; window.MC.load(S); } window.MCUI.go('trade'); return window.MC.state().cash; })()");
    await sleep(160);
    await setField('#td-qty', '1');
    await setField('#td-lev', '1');
    await setField('#td-type', 'market');
    const qSym = qConfirm ? qConfirm.sym : '';
    const qBuy = await ev(`(function(){
      var b=document.querySelector('#trade-submit'); if(!b) return {err:'no-submit'};
      var symBtn=document.querySelector('#mc-page-trade [data-act="td-pick"].on'); var sym=symBtn?symBtn.getAttribute('data-sym'):'';
      var fl=document.getElementById('mc-trade-flash');
      var sumQ=function(S){ var t=0; (S.positions||[]).forEach(function(p){ if(p.sym===sym) t+=Number(p.qty||0); }); return t; };
      var S0=window.MC.state(); var pos0=(S0.positions||[]).length, cash0=S0.cash, nOrd0=(S0.orders||[]).length, q0=sumQ(S0);
      b.click();
      var S1=window.MC.state(); var pos1=(S1.positions||[]).length, nOrd1=(S1.orders||[]).length, q1=sumQ(S1);
      var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); var toast=ts.length?ts[ts.length-1].textContent:'';
      var flashOn=!!(fl && fl.classList.contains('on'));
      var toastCls=ts.length?ts[ts.length-1].className:'';
      window.MCUI.go('positions');
      var en=document.querySelector('#mc-page-positions tr.mc-row-enter');
      var act=document.querySelector('.mc-page.on');
      return { sym:sym, pos0:pos0, pos1:pos1, q0:q0, q1:q1, cash0:cash0, cash1:S1.cash, nOrd0:nOrd0, nOrd1:nOrd1, toast:toast, toastCls:toastCls,
        flashOn:flashOn, flashExists:!!fl, enter:!!en, rowSym:en?en.getAttribute('data-sym'):null, active:act?act.id:null,
        posEnterSym:(function(){ try { return (window.MCUI.keep||{}).posEnter||null; } catch(e){ return null; } })() }; })()`);
    try { await shot('29-trade-flash.png'); } catch (e) { /* ignore */ }
    ok('Q01 下单成功：同标的持仓数量增长、订单 +1、toast 显示成交、页面切到持仓',
      !!(qBuy && qBuy.nOrd1 === qBuy.nOrd0 + 1 && qBuy.q1 > qBuy.q0 && /成交/.test(qBuy.toast) &&
        (qBuy.toastCls || '').indexOf('mc-toast--ok') >= 0 && qBuy.active === 'mc-page-positions'),
      JSON.stringify({ toast: qBuy && qBuy.toast, qty: qBuy && (qBuy.q0 + '→' + qBuy.q1), pos: qBuy && (qBuy.pos0 + '→' + qBuy.pos1), active: qBuy && qBuy.active }));
    ok('Q02 #mc-trade-flash 下单后 220ms 金条闪入（.on 立即生效）',
      !!(qBuy && qBuy.flashExists === true && qBuy.flashOn === true), qBuy ? ('flashOn=' + qBuy.flashOn) : '');
    ok('Q03 持仓新行带 .mc-row-enter（170ms），sym 与刚下单标的一致',
      !!(qBuy && qBuy.enter === true && qBuy.rowSym && (qBuy.rowSym === qSym || qBuy.posEnterSym === qBuy.rowSym)),
      qBuy ? ('enter=' + qBuy.enter + ' rowSym=' + qBuy.rowSym + ' posEnter=' + qBuy.posEnterSym) : '');
    await sleep(340);
    const qAfter = await ev("(function(){ var fl=document.getElementById('mc-trade-flash'); var en=document.querySelector('#mc-page-positions .mc-row-enter'); return { rowEnter:!!en, flashOn:!!(fl&&fl.classList.contains('on')) }; })()");
    await sleep(280);
    const qAfter2 = await ev("(function(){ var fl=document.getElementById('mc-trade-flash'); return { flashOn:!!(fl&&fl.classList.contains('on')) }; })()");
    ok('Q04 动画终态清除：.mc-row-enter 已移除、.mc-trade-flash .on 已撤销',
      !!(qAfter && qAfter.rowEnter === false && qAfter2 && qAfter2.flashOn === false), JSON.stringify({ a: qAfter, flash: qAfter2 }));

    const qCloseSym = await ev(`(function(){ var tr=document.querySelector('#mc-page-positions tr.mc-row-enter') || document.querySelector('#mc-page-positions tr[data-sym]'); return tr?tr.getAttribute('data-sym'):''; })()`);
    let qClose = null, qCloseGone = null;
    if (qCloseSym) {
      await clickSel('#mc-page-positions tr[data-sym="' + qCloseSym + '"] [data-act="pos-close"]');
      qClose = await ev(`(function(){ var tr=document.querySelector('#mc-page-positions tr[data-sym="' + ${JSON.stringify(qCloseSym)} + '"]');
        var ts=document.querySelectorAll('#mc-toast-host .mc-toast');
        var S=window.MC.state();
        return { exit:!!(tr&&tr.classList.contains('mc-row-exit')), toast:ts.length?ts[ts.length-1].textContent:'',
          stillHeld:(S.positions||[]).some(function(p){ return p.sym===${JSON.stringify(qCloseSym)}; }) }; })()`);
      await sleep(420);
      qCloseGone = await ev(`(function(){ var tr=document.querySelector('#mc-page-positions tr[data-sym="' + ${JSON.stringify(qCloseSym)} + '"]');
        var S=window.MC.state(); var pos=(S.positions||[]).length;
        return { exists:!!tr, exits:document.querySelectorAll('#mc-page-positions .mc-row-exit').length, rows:document.querySelectorAll('#mc-page-positions tr.mc-row-enter, #mc-page-positions tbody tr[data-sym]').length, pos:pos,
          toast:(function(){ var ts=document.querySelectorAll('#mc-toast-host .mc-toast'); return ts.length?ts[ts.length-1].textContent:''; })() }; })()`);
    }
    ok('Q05 平仓：持仓行立即加 .mc-row-exit（180ms）且 toast 显示「已平仓」',
      !!(qClose && qClose.exit === true && /已平仓/.test(qClose.toast) && qClose.stillHeld === false),
      qClose ? JSON.stringify(qClose) : 'no-position');
    ok('Q06 平仓动画结束后行已移除，无残留 .mc-row-exit 且列表行数=持仓数',
      !!(qCloseGone && qCloseGone.exists === false && qCloseGone.exits === 0 && qCloseGone.rows === qCloseGone.pos),
      qCloseGone ? JSON.stringify(qCloseGone) : 'no-position');

    const qCss = fs.readFileSync(path.join(APP_DIR, 'css', 'mc-app.css'), 'utf8');
    ok('Q07 动画时长与关键帧：flash 220ms / row-enter 170ms / row-exit 180ms / roll-num 220ms',
      /\.mc-trade-flash\.on\s*\{[^}]*220ms/.test(qCss) && /\.mc-row-enter\s*\{[^}]*170ms/.test(qCss) &&
      /\.mc-row-exit\s*\{[^}]*180ms/.test(qCss) && /\.mc-roll-num\s*\{[^}]*220ms/.test(qCss) &&
      /@keyframes\s+mcFlash/.test(qCss) && /@keyframes\s+mcRowEnter/.test(qCss) && /@keyframes\s+mcRowExit/.test(qCss) && /@keyframes\s+mcRollNum/.test(qCss), '');
    ok('Q08 prefers-reduced-motion：关闭 flash/row/roll 动画，直接终态',
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.mc-trade-flash\.on\s*\{[^}]*animation\s*:\s*none[\s\S]*\.mc-row-enter[\s\S]*?\.mc-row-exit\s*\{[^}]*display\s*:\s*none/.test(qCss), '');
    ok('Q09 开平动画期间无新增 JS 错', (realExceptions.length + consoleErrors.length) - lErr0 === 0, 'errs=' + ((realExceptions.length + consoleErrors.length) - lErr0));

    /* M/N/O/P/Q 汇总信息写入 results.extra */
    const lqInfo = { nav: { groups: lInfo.groups, pages: lInfo.pagesDom.length, syncOk: lSyncOk }, sub: lSubInfo,
      company: { opt: mOpts.n, ledger: mLed0 && { tables: mLed0.tables, qn: mLed0.qn, bars: mLed0.bars }, equity: mEq && { seats: mEq.seats, disabled: mEq.disabled, hasSeat: !!mHasSeat },
        tender: [mT1.toast, mT2.toast, mT3.toast], proxy: mProxy.toast },
      ops: { cards: n0 && n0.cards, build: nB.toast, built: nCanBuild, upgraded: nUpOk, sold: nSellOk, cash: n0 && n0.cash },
      news: { cards: o0 && o0.cards, unread: o0 && o0.smUnread, afterRead: oRead, allRead: oAll },
      kline: { ver: p0 && p0.ver, tfs: pTfBars, scaleWide: pWide && pWide.mode, auto: pAuto && pAuto.mode, markers: pMk && { got: pMk.got, exp: pMk.exp },
        pulse: pPulse, empty: pEmpty && { e: pEmpty.emptyBars, o: pEmpty.oneBars }, live: pLive1 && { pulseN: pLive1.pulseN } },
      anim: { buy: qBuy && { toast: qBuy.toast, flashOn: qBuy.flashOn, enter: qBuy.enter }, close: qClose, gone: qCloseGone } };


    const extraInfo = {
      trade: { sym: gDef.sym, defaultLev: gDef.lev, engine: gPrev.p, ui: { notion: gNotion, margin: gMargin, total: gTotal }, cap: capLev, overLev: overLev },
      risk: { stats: hStats, marginCall: hOpen && hOpen.call, after: hLiq, dayEnd: hDayEnd },
      market: { tfs: kCounts, book: kBook, tape: kTape, live: { before: kLive0 && kLive0.tick, after: kLive1 && kLive1.tick, stopped: kStop && kStop.tick, tradeDelta: kDelta } },
      bank: { before: iLoan0, after: iLoan1, deposit: iDep && iDep.cash },
      insurance: insL, supply: spL,
      persist: { beforeSave: jSavePre, afterLoad: jAfter, slotBytes: jSaved && jSaved.bytes },
      uiV03: lqInfo
    };

    results = {
      startedAt: new Date().toISOString(),
      url: PAGE_URL,
      edge: version && version.Browser,
      node: process.version,
      checks: { pass: pass, fail: fail, skip: skipN },
      pages: pageRows,
      failures: failures.slice(),
      skips: skips.slice(),
      errors: {
        runtimeExceptions: realExceptions,
        consoleErrors: consoleErrors,
        httpBad: httpBad,
        netFails: netFails,
        nativeDialogs: nativeDialogs
      },
      extra: extraInfo,
      screenshots: fs.readdirSync(SHOT_DIR).filter((f) => /\.png$/i.test(f)).sort()
    };
  } catch (e) {
    fail++;
    failures.push('脚本异常：' + String(e && e.stack || e));
    console.error('  x 脚本异常：' + String(e && e.message || e));
  } finally {
    clearTimeout(watchdog);
    cleanup();
  }

  /* ── 结果落盘 + 汇总 ─────────────────────────────────────────────────── */
  if (results) {
    try {
      fs.writeFileSync(path.join(SHOT_DIR, 'last-run.json'), JSON.stringify(results, null, 2), 'utf8');
    } catch (e) { /* ignore */ }
  }

  const total = pass + fail;
  console.log('');
  console.log('  用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's · 截图 ' + SHOT_DIR);
  if (skipN) console.log('  skipped: ' + skips.join(' | '));
  if (fail === 0) {
    console.log('ALL OK ' + pass + ' checks' + (skipN ? ' (' + skipN + ' skipped)' : ''));
    process.exitCode = 0;
  } else {
    console.log('FAILED ' + fail + ' / ' + total + ' checks');
    failures.forEach((f) => console.log('  x ' + f));
    process.exitCode = 1;
  }
})();
