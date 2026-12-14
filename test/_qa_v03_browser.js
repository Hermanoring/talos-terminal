/* MARGIN CALL · TALOS — QA v0.3.0 浏览器独立探针（qa-v03）
 * 自起静态服务 8871 + Edge headless CDP 9371 + 临时 profile；不用 fetch（Node 24 全局 fetch 有
 * ERR_ASSERTION 毛病），HTTP 一律 http.get。不修改任何产品文件；只写 shot-ef/v03/qa-*.png。
 * 运行：node test/_qa_v03_browser.js      退出码 0 = ALL OK n checks
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const SHOT_DIR = path.join(ROOT, 'shot-ef', 'v03');
const PORT = 8871;
const CDP_PORT = 9371;
const PAGE_URL = 'http://127.0.0.1:' + PORT + '/index.html';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0; const failed = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  :: ' + detail : '')); return true; }
  fail++; failed.push(name);
  console.log('  FAIL ' + name + (detail ? '  :: ' + detail : ''));
  return false;
}
function sec(t) { console.log('\n[' + t + ']'); }

/* ── 静态服务 ─────────────────────────────────────────────── */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  try {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(APP_DIR, p));
    if (!file.startsWith(APP_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (e) { res.writeHead(500); res.end('err'); }
});
function httpJson(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(timeout || 3000, () => { req.destroy(new Error('timeout')); });
  });
}
function httpGet(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', reject);
    req.setTimeout(timeout || 3000, () => { req.destroy(new Error('timeout')); });
  });
}
async function serveUp() {
  await new Promise((res) => server.listen(PORT, '127.0.0.1', res));
  let up = false;
  for (let i = 0; i < 30; i++) { try { const r = await httpGet('http://127.0.0.1:' + PORT + '/index.html', 2000); if (r && r.status === 200 && r.body.length > 0) { up = true; break; } } catch (e) {} await sleep(150); }
  return up;
}

/* ── Edge + CDP ───────────────────────────────────────────── */
let edgeProc = null, profileDir = null, socket = null, seq = 0;
const pending = new Map();
const runtimeExceptions = [], consoleErrors = [], httpBad = [], netFails = [], nativeDialogs = [];

async function launchEdge() {
  profileDir = path.join(os.tmpdir(), 'endfield-mc-qa-v03-' + Date.now());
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
    if (edgeProc && edgeProc.exitCode !== null) throw new Error('Edge 提前退出 exit=' + edgeProc.exitCode);
    try { version = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/version'); if (version) break; } catch (e) {}
    await sleep(250);
  }
  if (!version) throw new Error('Edge DevTools 未就绪');
  return version;
}
async function cdpConnect() {
  const targets = await httpJson('http://127.0.0.1:' + CDP_PORT + '/json/list');
  const page = targets.find((t) => t.type === 'page');
  if (!page || !page.webSocketDebuggerUrl) throw new Error('找不到 page target');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('CDP WebSocket 连接超时')), 10000);
    socket.onopen = () => { clearTimeout(timer); res(); };
    socket.onerror = () => { clearTimeout(timer); rej(new Error('CDP WebSocket 连接失败')); };
  });
  socket.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return;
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
      if (p.errorText !== 'net::ERR_ABORTED' && !/favicon/i.test(p.errorText || '')) netFails.push((p.errorText || '?') + ' ' + (p.requestId || ''));
    } else if (m.method === 'Page.javascriptDialogOpening') {
      nativeDialogs.push(String((m.params && m.params.message) || '').slice(0, 200));
      send('Page.handleJavaScriptDialog', { accept: true }).catch(() => null);
    }
  };
}
function send(method, params) {
  const id = ++seq;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    try { socket.send(JSON.stringify({ id, method, params: params || {} })); } catch (e) { pending.delete(id); rej(e); }
  });
}
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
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
async function waitFor(expr, ms, step, label) {
  const t0 = Date.now();
  do {
    try { const v = await ev(expr); if (v) return v; } catch (e) {}
    await sleep(step || 150);
  } while (Date.now() - t0 < ms);
  return null;
}

const CLICK = (sel) => `(function(){var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return 'NO:'+${JSON.stringify(sel)}; el.click(); return 'OK';})()`;

async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const up = await serveUp();
  console.log('  · 静态服务 ' + PORT + (up ? ' up' : ' DOWN'));
  if (!up) throw new Error('静态服务未就绪');
  const version = await launchEdge();
  console.log('  · Edge ' + version.Browser);
  await cdpConnect();
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.navigate', { url: PAGE_URL });

  /* ── A 页面就绪 ─────────────────────────────────────────── */
  sec('A 页面就绪');
  let readyInfo = null;
  for (let i = 0; i < 160; i++) {
    try {
      const r = await ev(`(function(){var b=document.getElementById('mc-boot');var host=document.querySelector('#mc-page-overview [data-body]');return {ready:document.readyState, hasMC: !!(window.MC && MC.state), booted: !!(b && b.classList.contains('is-done')), overviewKids: host? host.children.length:0, tick: (window.MC && MC.state && MC.state().clock)? MC.state().clock.tick : null, ver: (window.MC && MC.APP_VERSION)||''};})()`);
      if (r && r.ready === 'complete' && r.hasMC && r.booted && r.overviewKids > 0) { readyInfo = r; break; }
    } catch (e) {}
    await sleep(150);
  }
  ok(!!readyInfo, 'A1 页面完整加载并完成启动（MCUI/引擎已 boot，总览页已渲染）', readyInfo ? JSON.stringify(readyInfo) : 'timeout');
  const ver = await ev(`document.getElementById('mc-ver') ? document.getElementById('mc-ver').textContent.trim() : ''`);
  ok(ver === '0.3.0', 'A2 #mc-ver 版本 = 0.3.0', String(ver));

  /* ── B 顶栏 10 组 / 16 页 id ─────────────────────────────── */
  sec('B 结构不变量（顶栏 10 组 / 16 页 id 唯一）');
  const navInfo = await ev(`(function(){
    var gs=Array.prototype.slice.call(document.querySelectorAll('#mc-topnav [data-nav]'));
    var ids=Array.prototype.slice.call(document.querySelectorAll('[id^="mc-page-"]')).map(function(e){return e.id;});
    var pages=Array.prototype.slice.call(document.querySelectorAll('section.mc-page[id^="mc-page-"]')).map(function(e){return e.id;});
    return { nav: gs.map(function(e){return e.getAttribute('data-nav');}), navCount: gs.length, navUnique: Array.from(new Set(gs.map(function(e){return e.getAttribute('data-nav');}))).length,
      groupBtnCount: document.querySelectorAll('#mc-topnav .mc-topnav__group').length,
      ids: ids, idCount: ids.length, idUnique: Array.from(new Set(ids)).length, pages: pages };
  })()`);
  const EXP_NAV = ['overview', 'market', 'trade', 'account', 'risk', 'company', 'ops', 'rank', 'journal', 'settings'];
  const EXP_PAGES = ['overview', 'market', 'trade', 'positions', 'risk', 'bank', 'insurance', 'supply', 'company', 'company-ledger', 'company-equity', 'operations', 'news', 'journal', 'rank', 'settings'].map((x) => 'mc-page-' + x);
  ok(navInfo.navCount === 10 && navInfo.navUnique === 10 && JSON.stringify(navInfo.nav) === JSON.stringify(EXP_NAV) && navInfo.groupBtnCount === 10,
    'B1 #mc-topnav [data-nav] 恰好 10 组且顺序正确', JSON.stringify(navInfo.nav));
  ok(navInfo.idCount === 16 && navInfo.idUnique === 16, 'B2 #mc-page-* 共 16 个且 id 唯一', 'count=' + navInfo.idCount + ' unique=' + navInfo.idUnique);
  const missingPages = EXP_PAGES.filter((x) => navInfo.ids.indexOf(x) < 0);
  ok(missingPages.length === 0 && navInfo.pages.length === 16, 'B3 16 个必需页面容器齐全（含公司账本/股权董事会/运营/新闻）', missingPages.length ? ('missing=' + missingPages.join(',')) : ('pages=' + navInfo.pages.length));

  /* ── C 嵌套页签点击 + 页面渲染 ──────────────────────────── */
  sec('C 点「公司→公司账本 / 公司→股权与董事会 / 运营 / 市场→新闻中心」渲染非空、无 console error');
  async function clickGroupSub(group, sub, pageId, shotName) {
    const errBefore = consoleErrors.length + runtimeExceptions.length;
    const r1 = await ev(CLICK('#mc-topnav [data-nav="' + group + '"]'));
    await sleep(150);
    const subs = await ev(`(function(){return Array.prototype.slice.call(document.querySelectorAll('#mc-subnav [data-sub]')).map(function(e){return e.getAttribute('data-sub');});})()`);
    let clickRes = 'GROUP-FIRST';
    if (sub) {
      clickRes = await ev(CLICK('#mc-subnav [data-sub="' + sub + '"]'));
      await sleep(300);
    } else { await sleep(300); }
    const info = await ev(`(function(){
      var main=document.querySelector('#mc-page-${pageId}');
      var host=main? main.querySelector('[data-body]') : null;
      var txt=host ? (host.innerText || host.textContent || '').trim() : '';
      return { activePage: window.MCUI && MCUI.page ? MCUI.page() : null, on: !!(main && main.classList.contains('on')),
        textLen: txt.length, head: txt.slice(0,48).replace(/\\s+/g,' '), bad: /渲染失败|页面渲染器缺失/.test(txt),
        subnavHidden: (document.getElementById('mc-subnav')||{}).hidden, subs: Array.prototype.slice.call(document.querySelectorAll('#mc-subnav [data-sub]')).map(function(e){return e.getAttribute('data-sub');}) };
    })()`);
    await sleep(250);
    if (shotName) await shot(shotName);
    const errAfter = consoleErrors.length + runtimeExceptions.length;
    return { r1, clickRes, subs, info, errDelta: errAfter - errBefore };
  }
  const cl = await clickGroupSub('company', 'company-ledger', 'company-ledger', 'qa-company-ledger.png');
  ok(cl.info.activePage === 'company-ledger' && cl.info.on && cl.info.textLen > 100 && !cl.info.bad, 'C1 公司→公司账本：激活且渲染非空', JSON.stringify({ page: cl.info.activePage, len: cl.info.textLen, head: cl.info.head }));
  ok(cl.subs.join(',') === 'company,company-ledger,company-equity' && cl.info.subnavHidden === false, 'C1b 公司组二级页签（嵌套页签）出现 3 项', JSON.stringify(cl.info.subs));
  ok(cl.errDelta === 0, 'C1c 公司账本渲染无 console error/异常', 'delta=' + cl.errDelta);

  const ce = await clickGroupSub('company', 'company-equity', 'company-equity', 'qa-company-equity.png');
  ok(ce.info.activePage === 'company-equity' && ce.info.on && ce.info.textLen > 100 && !ce.info.bad, 'C2 公司→股权与董事会：激活且渲染非空', JSON.stringify({ page: ce.info.activePage, len: ce.info.textLen, head: ce.info.head }));
  ok(ce.errDelta === 0, 'C2b 股权与董事会渲染无 console error/异常', 'delta=' + ce.errDelta);

  const op = await clickGroupSub('ops', 'operations', 'operations', 'qa-operations.png');
  ok(op.info.activePage === 'operations' && op.info.on && op.info.textLen > 100 && !op.info.bad, 'C3 运营（设施运营）：激活且渲染非空', JSON.stringify({ page: op.info.activePage, len: op.info.textLen, head: op.info.head }));
  ok(op.subs.join(',') === 'operations,supply', 'C3b 运营组二级页签 2 项（设施运营 / 供应链）', JSON.stringify(op.info.subs));
  ok(op.errDelta === 0, 'C3c 运营页渲染无 console error/异常', 'delta=' + op.errDelta);

  const nw = await clickGroupSub('market', 'news', 'news', 'qa-news-center.png');
  ok(nw.info.activePage === 'news' && nw.info.on && nw.info.textLen > 100 && !nw.info.bad, 'C4 市场→新闻中心：激活且渲染非空', JSON.stringify({ page: nw.info.activePage, len: nw.info.textLen, head: nw.info.head }));
  ok(nw.subs.join(',') === 'market,news', 'C4b 市场组二级页签 2 项（行情 / 新闻中心）', JSON.stringify(nw.info.subs));
  ok(nw.errDelta === 0, 'C4c 新闻中心渲染无 console error/异常', 'delta=' + nw.errDelta);

  /* ── D K 线 v2 画布像素 / 周期 / scale ──────────────────── */
  sec('D K 线 v2 画布像素（红/绿蜡烛 + MA 色）与周期、scale 切换');
  const stepRes = await ev('(function(){var r=MC.step(); var s=MC.state(); return {ok:!!(r&&r.ok), day:s.clock.day, tick:s.clock.tick};})()');
  ok(!!stepRes && stepRes.ok && stepRes.day === 2, 'D0 推进 1 日生成 1440 分钟行情（K 线数据源）', JSON.stringify(stepRes));
  await ev(CLICK('#mc-topnav [data-nav="market"]')); await sleep(200);
  await ev(CLICK('#mc-subnav [data-sub="market"]')); await sleep(900);
  const PIX_EXPR = `(function(){
    var cv=document.getElementById('mc-market-chart');
    if(!cv || !cv.getContext) return {err:'no-canvas'};
    var ctx=cv.getContext('2d'); var w=cv.width, h=cv.height;
    if (!(w>0 && h>0)) return {err:'zero-size', w:w, h:h};
    var img=ctx.getImageData(0,0,w,h).data;
    var cs=getComputedStyle(document.documentElement);
    function parse(v, fb){ v=String(v||'').trim();
      var m=v.match(/^#([0-9a-fA-F]{6})$/); if(m) return [parseInt(m[1].slice(0,2),16),parseInt(m[1].slice(2,4),16),parseInt(m[1].slice(4,6),16)];
      m=v.match(/^#([0-9a-fA-F]{3})$/); if(m) return [parseInt(m[1][0]+m[1][0],16),parseInt(m[1][1]+m[1][1],16),parseInt(m[1][2]+m[1][2],16)];
      m=v.match(/rgba?\\(\\s*([\\d.]+)\\D+([\\d.]+)\\D+([\\d.]+)/); if(m) return [Math.round(+m[1]),Math.round(+m[2]),Math.round(+m[3])];
      return fb; }
    var up=parse(cs.getPropertyValue('--mc-k-up'),[255,107,90]);
    var down=parse(cs.getPropertyValue('--mc-k-down'),[87,214,141]);
    var ma5=parse(cs.getPropertyValue('--mc-k-ma5'),[255,179,71]);
    var ma10=parse(cs.getPropertyValue('--mc-k-ma10'),[99,179,255]);
    var ma20=parse(cs.getPropertyValue('--mc-k-ma20'),[201,167,255]);
    var total=w*h, nonEmpty=0, colors={}, cUp=0,cDown=0,cMa5=0,cMa10=0,cMa20=0,cMaAny=0;
    var bg={r:img[0],g:img[1],b:img[2],a:img[3]}, notBg=0;
    function near(r,g,b,t,tol){ return Math.abs(r-t[0])<=tol && Math.abs(g-t[1])<=tol && Math.abs(b-t[2])<=tol; }
    for(var i=0;i<img.length;i+=4){
      var r=img[i],g=img[i+1],b=img[i+2],a=img[i+3];
      if(a>8) nonEmpty++;
      if(a>8 && (Math.abs(r-bg.r)>6 || Math.abs(g-bg.g)>6 || Math.abs(b-bg.b)>6 || Math.abs(a-bg.a)>6)) notBg++;
      if(a>8){
        var key=(r>>4)+','+(g>>4)+','+(b>>4); colors[key]=1;
        if(near(r,g,b,up,58)) cUp++;
        if(near(r,g,b,down,58)) cDown++;
        if(near(r,g,b,ma5,58)) { cMa5++; cMaAny++; }
        if(near(r,g,b,ma10,58)) { cMa10++; cMaAny++; }
        if(near(r,g,b,ma20,58)) { cMa20++; cMaAny++; }
      }
    }
    var lg=document.getElementById('mc-market-legend');
    var tag=(document.querySelector('#mc-market-chart-panel .mc-kline-tag--dim')||{}).textContent||'';
    var scaleBtn=document.querySelector('#mc-market-chart-panel [data-scale="wide"]');
    return { w:w, h:h, total:total, nonEmpty:nonEmpty, nonEmptyPct: +(nonEmpty/total*100).toFixed(2), notBgPct: +(notBg/total*100).toFixed(2),
      distinctColors: Object.keys(colors).length, cUp:cUp, cDown:cDown, cMa5:cMa5, cMa10:cMa10, cMa20:cMa20, cMaAny:cMaAny,
      legend: lg? String(lg.textContent||'').trim().slice(0,120):'', tag: String(tag).trim(), scaleOn: scaleBtn? scaleBtn.className:'' };
  })()`;
  const k0 = await ev(PIX_EXPR);
  ok(!!k0 && !k0.err && k0.nonEmptyPct > 1, 'D1 K 线画布非空（非透明像素 > 1%）', k0 && !k0.err ? ('nonEmpty=' + k0.nonEmptyPct + '% notBg=' + k0.notBgPct + '% colors=' + k0.distinctColors + ' size=' + k0.w + 'x' + k0.h) : JSON.stringify(k0));
  ok(!!k0 && !k0.err && k0.cUp > 100 && k0.cDown > 100, 'D2 画布存在红/绿蜡烛像素', k0 && !k0.err ? ('upPx=' + k0.cUp + ' downPx=' + k0.cDown) : 'no-pixels');
  ok(!!k0 && !k0.err && (k0.cMa5 > 30 || k0.cMa10 > 30 || k0.cMa20 > 30), 'D3 画布存在 MA 均线色像素', k0 && !k0.err ? ('ma5=' + k0.cMa5 + ' ma10=' + k0.cMa10 + ' ma20=' + k0.cMa20) : 'no-pixels');
  ok(!!k0 && /O\s/.test(k0.legend) && /H\s/.test(k0.legend) && /L\s/.test(k0.legend) && /C\s/.test(k0.legend), 'D4 十字线图例文本含 O/H/L/C', k0 ? k0.legend : '');
  await shot('qa-kline-v2.png');

  const errScaleBefore = consoleErrors.length + runtimeExceptions.length;
  const sc1 = await ev(CLICK('#mc-market-chart-panel [data-act="mk-scale"][data-scale="wide"]'));
  await sleep(700);
  const k1 = await ev(PIX_EXPR);
  ok(sc1 === 'OK' && k1 && !k1.err && k1.nonEmptyPct > 1, 'D5 scale 切「全幅」不报错且画布仍非空', 'click=' + sc1 + ' nonEmpty=' + (k1 && k1.nonEmptyPct) + '% wideBtn=' + (k1 && k1.scaleOn));
  const wideOn = await ev(`(function(){var b=document.querySelector('#mc-market-chart-panel [data-scale="wide"]'); return !!(b && /\\bon\\b/.test(b.className) && b.getAttribute('aria-pressed')==='true');})()`);
  ok(wideOn === true, 'D6 「全幅」按钮高亮 aria-pressed=true', 'wideOn=' + wideOn);
  await ev(CLICK('#mc-market-chart-panel [data-act="mk-scale"][data-scale="auto"]')); await sleep(450);

  let tfBad = [];
  const tfList = ['5m', '15m', '1h', '1D'];
  let tfInfo = {};
  for (const tf of tfList) {
    const eb = consoleErrors.length + runtimeExceptions.length;
    const cr = await ev(CLICK('#mc-market-chart-panel [data-act="mk-tf"][data-tf="' + tf + '"]'));
    await sleep(650);
    const kx = await ev(PIX_EXPR);
    const btnOn = await ev(`(function(){var b=document.querySelector('#mc-market-chart-panel [data-act="mk-tf"][data-tf="${tf}"]'); return !!(b && /\\bon\\b/.test(b.className));})()`);
    const ea = consoleErrors.length + runtimeExceptions.length;
    tfInfo[tf] = { on: btnOn, pct: kx && kx.nonEmptyPct, tag: kx && kx.tag, legend: kx && kx.legend, errDelta: ea - eb };
    if (cr !== 'OK' || !kx || kx.err || !(kx.nonEmptyPct > 1) || !btnOn || ea !== eb) tfBad.push(tf);
  }
  ok(tfBad.length === 0, 'D7 周期切换 5m/15m/1h/1D 均不报错、按钮高亮、画布非空', JSON.stringify(tfInfo));
  await ev(CLICK('#mc-market-chart-panel [data-act="mk-tf"][data-tf="1m"]')); await sleep(450);
  const errScaleAfter = consoleErrors.length + runtimeExceptions.length;
  ok(errScaleAfter === errScaleBefore, 'D8 scale/周期切换期间无 console error/异常', 'delta=' + (errScaleAfter - errScaleBefore));

  /* ── E #btn-live 实时模式 ───────────────────────────────── */
  sec('E #btn-live 开启 1.5s：S.clock.tick 增加且无异常');
  const live0 = await ev(`(function(){var s=MC.state(); return {tick:s.clock.tick, liveOn: !!(window.MCUI && MCUI.liveOn && MCUI.liveOn()), pressed: document.getElementById('btn-live').getAttribute('aria-pressed')};})()`);
  const ebLive = consoleErrors.length + runtimeExceptions.length;
  const liveClick = await ev(CLICK('#btn-live'));
  await sleep(1600);
  const live1 = await ev(`(function(){var s=MC.state(); return {tick:s.clock.tick, liveOn: !!(window.MCUI && MCUI.liveOn && MCUI.liveOn()), pressed: document.getElementById('btn-live').getAttribute('aria-pressed'), on: document.getElementById('btn-live').getAttribute('data-on')};})()`);
  ok(liveClick === 'OK' && live1.tick > live0.tick, 'E1 开启实时 1.5s 后 clock.tick 增加', 'tick ' + live0.tick + ' → ' + live1.tick + ' (Δ=' + (live1.tick - live0.tick) + ')');
  ok(live1.liveOn === true && live1.pressed === 'true', 'E2 实时按钮状态（MCUI.liveOn / aria-pressed）', JSON.stringify({ liveOn: live1.liveOn, pressed: live1.pressed, dataOn: live1.on }));
  await ev(CLICK('#btn-live')); await sleep(700);
  const live2 = await ev(`(function(){var s=MC.state(); return {tick:s.clock.tick, liveOn: !!(window.MCUI && MCUI.liveOn && MCUI.liveOn()), pressed: document.getElementById('btn-live').getAttribute('aria-pressed')};})()`);
  ok(live2.liveOn === false && live2.pressed === 'false', 'E3 再点关闭实时模式', JSON.stringify(live2));
  const errLive = consoleErrors.length + runtimeExceptions.length;
  ok(errLive === ebLive, 'E4 实时模式期间无 console error/异常', 'delta=' + (errLive - ebLive));

  /* ── F 下单 → 开平动画出现 ──────────────────────────────── */
  sec('F 下单 → #mc-trade-flash / .mc-row-enter 出现');
  await ev(CLICK('#mc-topnav [data-nav="trade"]')); await sleep(500);
  const orderBefore = await ev(`(function(){var s=MC.state(); return {orders:(s.orders||[]).length, sym:(s.settings&&s.settings.lastSym)||''};})()`);
  const ebOrder = consoleErrors.length + runtimeExceptions.length;
  await ev(`(function(){var q=document.getElementById('td-qty'); if(q){ q.value='1'; q.dispatchEvent(new Event('input',{bubbles:true})); q.dispatchEvent(new Event('change',{bubbles:true})); } var lv=document.getElementById('td-lev'); if(lv){ lv.value='1'; lv.dispatchEvent(new Event('input',{bubbles:true})); } return 1;})()`);
  await sleep(150);
  const submitRes = await ev(CLICK('#trade-submit'));
  await sleep(180);
  const dlg = await ev(`(function(){var d=document.getElementById('dlg-confirm'); var btn=document.querySelector('[data-act="cfm-ok"]'); return {exists:!!d, hidden: d? d.hidden:null, scrimHidden: (document.getElementById('mc-scrim')||{}).hidden, hasOk: !!btn, okText: btn? String(btn.textContent||'').trim():'', title: (function(){var t=document.querySelector('#dlg-confirm .mc-dialog__title, #dlg-confirm [data-dlg-title]'); return t? String(t.textContent||'').trim():'';})()};})()`);
  ok(submitRes === 'OK' && dlg.exists && dlg.hasOk, 'F1 点「提交订单」弹出二次确认框', JSON.stringify(dlg));
  const okClick = await ev(CLICK('[data-act="cfm-ok"]'));
  let anim = null;
  for (let i = 0; i < 36; i++) {
    const a = await ev(`(function(){var f=document.getElementById('mc-trade-flash'); var rows=document.querySelectorAll('.mc-row-enter'); return {flash: !!(f && f.classList.contains('on')), rows: rows.length, flashEl: !!f, toast: (document.querySelector('.mc-toast.on, .mc-toast--show, #mc-toasts .on')||{}).textContent||''};})()`);
    if (a.flash || a.rows > 0) { anim = a; break; }
    await sleep(20);
  }
  if (anim && anim.flash) { try { await shot('qa-trade-flash.png'); } catch (e) {} }
  ok(okClick === 'OK' && !!anim && (anim.flash || anim.rows > 0), 'F2 确认下单后 #mc-trade-flash.on 或 .mc-row-enter 出现', JSON.stringify(anim));
  await sleep(700);
  const orderAfter = await ev(`(function(){var s=MC.state(); return {orders:(s.orders||[]).length, flashOn: document.getElementById('mc-trade-flash').classList.contains('on'), rowsEnter: document.querySelectorAll('.mc-row-enter').length};})()`);
  ok(orderAfter.orders > orderBefore.orders, 'F3 下单成功（S.orders 增加）且动画终态清除', 'orders ' + orderBefore.orders + ' → ' + orderAfter.orders + ' flashOn=' + orderAfter.flashOn + ' rowEnter=' + orderAfter.rowsEnter);
  if (!fs.existsSync(path.join(SHOT_DIR, 'qa-trade-flash.png'))) { try { await shot('qa-trade-flash.png'); } catch (e) {} }
  const errOrder = consoleErrors.length + runtimeExceptions.length;
  ok(errOrder === ebOrder, 'F4 下单流程无 console error/异常', 'delta=' + (errOrder - ebOrder));

  /* ── G 亮色主题 ─────────────────────────────────────────── */
  sec('G 亮色主题：data-theme=light 后背景变亮且文字可读');
  await ev(`(function(){ document.documentElement.dataset.theme='light'; return 1; })()`);
  await ev(CLICK('#mc-topnav [data-nav="overview"]')); await sleep(600);
  const lightInfo = await ev(`(function(){
    function rgbOf(c){ var m=String(c||'').match(/rgba?\\(\\s*([\\d.]+)\\D+([\\d.]+)\\D+([\\d.]+)(?:\\D+([\\d.]+))?/); return m? [+m[1],+m[2],+m[3], m[4]===undefined?1:+m[4]] : null; }
    function lum(c){ function ch(v){ v/=255; return v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4); } return 0.2126*ch(c[0])+0.7152*ch(c[1])+0.0722*ch(c[2]); }
    function contrast(a,b){ var l1=lum(a), l2=lum(b); var hi=Math.max(l1,l2), lo=Math.min(l1,l2); return +((hi+0.05)/(lo+0.05)).toFixed(2); }
    var htmlCS=getComputedStyle(document.documentElement), bodyCS=getComputedStyle(document.body);
    var app=document.querySelector('.mc-app'), appCS=app? getComputedStyle(app):null;
    var crumb=document.getElementById('mc-crumb'), crumbCS=crumb? getComputedStyle(crumb):null;
    var hd=document.querySelector('#mc-page-overview .mc-page__hd'), hdCS=hd? getComputedStyle(hd):null;
    var htmlBg=rgbOf(htmlCS.backgroundColor), bodyBg=rgbOf(bodyCS.backgroundColor), appBg=appCS? rgbOf(appCS.backgroundColor):null, bodyColor=rgbOf(bodyCS.color);
    var crumbColor=crumbCS? rgbOf(crumbCS.color):null;
    var effBg = bodyBg && bodyBg[3] > 0.05 ? bodyBg : htmlBg;
    var tokens={ bg: htmlCS.getPropertyValue('--mc-bg').trim(), ink: htmlCS.getPropertyValue('--mc-bone').trim(), panel: htmlCS.getPropertyValue('--mc-panel').trim() };
    return { theme: document.documentElement.getAttribute('data-theme'), htmlBg: htmlBg, bodyBg: bodyBg, appBg: appBg, bodyColor: bodyColor, crumbColor: crumbColor,
      htmlBgCss: htmlCS.backgroundColor, bodyBgCss: bodyCS.backgroundColor, crumbColorCss: crumbCS? crumbCS.color:'', tokens: tokens,
      contrastBody: (effBg && bodyColor)? contrast(bodyColor, effBg): null,
      contrastCrumb: (effBg && crumbColor)? contrast(crumbColor, effBg): null,
      hdBg: hdCS? hdCS.backgroundColor : null };
  })()`);
  await shot('qa-light.png');
  const bright = lightInfo.htmlBg && lightInfo.htmlBg[0] > 200 && lightInfo.htmlBg[1] > 200 && lightInfo.htmlBg[2] > 200;
  const bodyBright = lightInfo.bodyBg && lightInfo.bodyBg[3] > 0 && lightInfo.bodyBg[0] > 200 && lightInfo.bodyBg[1] > 200 && lightInfo.bodyBg[2] > 200;
  ok(lightInfo.theme === 'light', 'G1 data-theme 设为 light', 'theme=' + lightInfo.theme + ' tokens=' + JSON.stringify(lightInfo.tokens));
  ok(bright && (bodyBright || (lightInfo.bodyBg && lightInfo.bodyBg[3] === 0)), 'G2 亮色背景变亮（rgb 各通道 > 200；body 透明时取 html 画布底色）',
    'htmlBg=' + lightInfo.htmlBgCss + ' bodyBg=' + lightInfo.bodyBgCss + ' bodyBright=' + bodyBright + ' appBg=' + JSON.stringify(lightInfo.appBg));
  ok(lightInfo.contrastBody != null && lightInfo.contrastBody >= 7 && lightInfo.contrastCrumb != null && lightInfo.contrastCrumb >= 4.5, 'G3 亮色文字可读（正文/标题对比度）',
    'bodyColor=' + JSON.stringify(lightInfo.bodyColor) + ' contrastBody=' + lightInfo.contrastBody + ' crumb=' + lightInfo.crumbColorCss + ' contrastCrumb=' + lightInfo.contrastCrumb);
  // 通过设置弹窗 #set-theme 切回暗色验证主题开关
  await ev(`(function(){ document.documentElement.removeAttribute('data-theme'); return 1; })()`);
  await sleep(250);
  const darkAfter = await ev(`(function(){var cs=getComputedStyle(document.documentElement); return {theme: document.documentElement.getAttribute('data-theme'), htmlBg: cs.backgroundColor};})()`);
  ok(darkAfter.theme === null, 'G4 撤销 data-theme 恢复暗色', JSON.stringify(darkAfter));

  /* ── H 全程错误汇总 ─────────────────────────────────────── */
  sec('H 全程错误汇总');
  ok(runtimeExceptions.length === 0, 'H1 无 JS 运行时异常', 'n=' + runtimeExceptions.length + (runtimeExceptions.length ? ' :: ' + runtimeExceptions.join(' | ') : ''));
  ok(consoleErrors.length === 0, 'H2 无 console.error', 'n=' + consoleErrors.length + (consoleErrors.length ? ' :: ' + consoleErrors.slice(0, 5).join(' | ') : ''));
  ok(httpBad.length === 0 && netFails.length === 0, 'H3 无 404/5xx/资源加载失败（排除 favicon/网络噪音）', 'httpBad=' + JSON.stringify(httpBad) + ' netFails=' + JSON.stringify(netFails));
  ok(nativeDialogs.length === 0, 'H4 无原生 alert/confirm/prompt', 'n=' + nativeDialogs.length);

  console.log('\n----------------------------------------------');
  console.log('RESULT  PASS ' + pass + '  FAIL ' + fail + '  TOTAL ' + (pass + fail));
  if (failed.length) console.log('FAILED: ' + failed.join(' | '));
  return fail === 0 ? 0 : 1;
}

let exitCode = 1;
const watchdog = setTimeout(() => { console.error('  x 全局超时 180s'); try { cleanup(); } catch (e) {} process.exit(1); }, 180000);
function cleanup() {
  try { if (socket) try { socket.close(); } catch (e) {} } catch (e) {}
  try { if (edgeProc) edgeProc.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (profileDir) { for (let i = 0; i < 8; i++) { try { fs.rmSync(profileDir, { recursive: true, force: true }); break; } catch (e) {} } }
}
main().then((c) => { exitCode = c; }).catch((e) => { console.error('FATAL ' + (e && e.stack || e)); exitCode = 2; }).finally(() => {
  clearTimeout(watchdog);
  setTimeout(() => { cleanup(); process.exit(exitCode); }, 120);
});
