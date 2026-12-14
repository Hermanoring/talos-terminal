/* ============================================================
 * MARGIN CALL · TALOS — v0.3.0 — Electron 主进程
 *
 * 与 Baker Terminal 的桌面壳同构（同一套「本地静态服务器 + BrowserWindow」
 * 结构，因为它的存档稳定性已被 Baker 19.19 实测过），但完全独立：
 *   · appId / userData 目录 / 窗口标题 / 固定端口段 全部换成 TALOS 自己的
 *   · 不读写 Baker 的任何目录（除打包机上的 node_modules，那是构建期依赖）
 *
 * 为什么用 http://127.0.0.1 而不是 file://：
 *   localStorage 按「来源」隔离，端口一变整套存档就换了命名空间。
 *   固定端口段 + 单实例锁，保证 TALOS 的存档永远落在同一个 origin 上；
 *   同时也让 WebView / 桌面 / 浏览器三端的 DOM Storage 行为一致。
 *
 * 冒烟自检（打包后验证用，正常启动不触发）：
 *   $env:TALOS_SMOKE='1'
 *   $env:TALOS_SMOKE_OUT='D:\...\shot.png'
 *   $env:TALOS_SMOKE_JSON='D:\...\shot.json'
 *   -> 加载完成后截图 + 落一份 DOM/版本/URL/JS 错误的自检 JSON，然后退出码 0
 * ========================================================== */
'use strict';

const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen, session } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

/* ── 身份常量：改这里就够了 ───────────────────────────────── */
const APP_NAME = 'TalosMarginCall';           // userData 目录名（%APPDATA%\TalosMarginCall）
const APP_TITLE = 'MARGIN CALL · TALOS';
const APP_ID = 'com.meridian.talos';          // 必须与 package.json build.appId 一致
const APP_VER = '0.3.0';                      // 展示/发布版本（存档命名空间仍是 0.1.0-exp，见 app/js/engine.js）

/* 固定端口段：与 Baker 的 47318-47321 错开，两个终端可同时开 */
const PORTS = [47328, 47329, 47330, 47331];

const ROOT = path.join(__dirname, 'app');     // 打包后在 app.asar/app

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

/* ── 窗口配置持久化（userData/talos-settings.json）─────────────
   frame / width / height / fullscreen / onTop
   只有 frame 需要重启生效（BrowserWindow 的 frame 不能在运行期改），
   其余立即生效。 */
const WIN_DEFAULTS = { frame: true, width: 1280, height: 800, fullscreen: false, onTop: false };

app.setName(APP_NAME);                        // 必须在拿 userData 之前

function settingsPath() {
  return path.join(app.getPath('userData'), 'talos-settings.json');
}

function clampInt(v, lo, hi) {
  const n = Math.round(Number(v) || 0);
  return Math.min(Math.max(n, lo), hi);
}

function readSettings() {
  let o = null;
  try { o = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch (e) { o = null; }
  const s = Object.assign({}, WIN_DEFAULTS);
  if (o && typeof o === 'object') {
    if (typeof o.frame === 'boolean') s.frame = o.frame;
    if (Number.isFinite(Number(o.width))) s.width = clampInt(o.width, 900, 6000);
    if (Number.isFinite(Number(o.height))) s.height = clampInt(o.height, 600, 4000);
    if (typeof o.fullscreen === 'boolean') s.fullscreen = o.fullscreen;
    if (typeof o.onTop === 'boolean') s.onTop = o.onTop;
  }
  return s;
}

function writeSettings(patch) {
  const next = Object.assign(readSettings(), patch || {});
  try { fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8'); } catch (e) { /* 只读目录忽略 */ }
  return next;
}

/* ── 渲染进程能力（见 preload.js → window.talosShell）────────── */
let ipcReady = false;
let win = null;
let server = null;
let serverPort = 0;

function registerIpc() {
  if (ipcReady) return;
  ipcReady = true;

  ipcMain.handle('talos:setSize', (e, w, h) => {
    if (!win || win.isDestroyed()) return { ok: false, error: 'no-window' };
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    const nw = clampInt(w, 900, wa.width);
    const nh = clampInt(h, 600, wa.height);
    const b = win.getBounds();
    const nx = clampInt(b.x, wa.x, wa.x + Math.max(0, wa.width - nw));
    const ny = clampInt(b.y, wa.y, wa.y + Math.max(0, wa.height - nh));
    win.setBounds({ x: nx, y: ny, width: nw, height: nh });
    writeSettings({ width: nw, height: nh });
    return { ok: true, width: nw, height: nh, maxWidth: wa.width, maxHeight: wa.height };
  });

  ipcMain.handle('talos:setFullscreen', (e, on) => {
    if (!win || win.isDestroyed()) return { ok: false, error: 'no-window' };
    win.setFullScreen(!!on);
    const cur = win.isFullScreen();
    writeSettings({ fullscreen: cur });
    return { ok: true, fullscreen: cur };
  });

  ipcMain.handle('talos:setOnTop', (e, on) => {
    if (!win || win.isDestroyed()) return { ok: false, error: 'no-window' };
    win.setAlwaysOnTop(!!on);
    const cur = win.isAlwaysOnTop();
    writeSettings({ onTop: cur });
    return { ok: true, onTop: cur };
  });

  /* 无边框只写配置：frame 不能运行期改，重启后 createWindow 才读到 */
  ipcMain.handle('talos:setFrame', (e, on) => {
    writeSettings({ frame: !!on });
    return { ok: true, frame: !!on, restart: true };
  });

  ipcMain.handle('talos:relaunch', () => {
    setTimeout(() => { try { app.relaunch(); app.quit(); } catch (e) { /* 忽略 */ } }, 30);
    return { ok: true };
  });

  ipcMain.handle('talos:info', () => {
    const cfg = readSettings();
    const alive = !!win && !win.isDestroyed();
    const b = alive ? win.getBounds() : { width: cfg.width, height: cfg.height };
    return {
      ok: true,
      app: APP_NAME,
      title: APP_TITLE,
      appId: APP_ID,
      appVersion: APP_VER,
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      frame: cfg.frame,
      fullscreen: alive ? win.isFullScreen() : !!cfg.fullscreen,
      onTop: alive ? win.isAlwaysOnTop() : !!cfg.onTop,
      width: b.width,
      height: b.height,
      port: serverPort,
      userData: app.getPath('userData'),
      packaged: app.isPackaged
    };
  });
}

/* ── 本地静态服务器 ─────────────────────────────────────────── */
function handler(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch (e) {
    res.writeHead(400); return res.end('bad request');
  }
  if (urlPath === '/') urlPath = '/index.html';
  const rel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 ' + urlPath); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/'
    });
    res.end(buf);
  });
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler);
    srv.once('error', (err) => { try { srv.close(); } catch (e) { /* 忽略 */ } reject(err); });
    srv.listen(port, '127.0.0.1', () => resolve({ srv, port }));
  });
}

async function startServer() {
  for (const p of PORTS) {
    try {
      const r = await listen(p);
      server = r.srv;
      return r.port;
    } catch (e) { /* 端口占用，试下一个 */ }
  }
  const r = await listen(0);                  // 全占用时退回随机端口（会新建一份存档）
  server = r.srv;
  return r.port;
}

/* ── 冒烟自检 ───────────────────────────────────────────────── */
const SMOKE = process.env.TALOS_SMOKE === '1';
const jsErrors = [];

function smokePaths() {
  const dir = app.getPath('temp');
  return {
    png: process.env.TALOS_SMOKE_OUT || path.join(dir, 'talos-smoke.png'),
    json: process.env.TALOS_SMOKE_JSON || path.join(dir, 'talos-smoke.json')
  };
}

function smokeWrite(payload) {
  const p = smokePaths();
  try {
    fs.mkdirSync(path.dirname(p.json), { recursive: true });
    fs.writeFileSync(p.json, JSON.stringify(payload, null, 2), 'utf8');
  } catch (e) { /* 忽略 */ }
}

const SMOKE_PROBE = `(() => {
  const q = (s) => document.querySelectorAll(s).length;
  const txt = document.body ? document.body.innerText : '';
  let appVer = null, day = null, pageOn = null;
  try {
    if (window.MC) {
      appVer = (MC.CONST && MC.CONST.APP_VERSION) || MC.APP_VERSION || MC.VERSION || null;
      const st = MC.state ? MC.state() : null;
      if (st && st.clock) day = st.clock.day;
    }
  } catch (e) { appVer = 'ERR:' + (e && e.message); }
  const splash = document.getElementById('mc-splash');
  const navEls = document.querySelectorAll('#mc-topnav [data-nav]');
  const verEl = document.getElementById('mc-ver');
  return {
    title: document.title,
    url: location.href,
    origin: location.origin,
    hasBrand: txt.indexOf('MARGIN CALL') >= 0,
    topnavCount: navEls.length,
    navItems: Array.prototype.map.call(navEls, (b) => (b.getAttribute('data-nav') || b.textContent || '').trim()).filter(Boolean),
    pageCount: q('.mc-page'),
    pageIdCount: q('[id^="mc-page-"]'),
    pageOn: q('.mc-page.on'),
    scriptCount: document.scripts.length,
    verText: verEl ? (verEl.textContent || '').trim() : null,
    canvasCount: q('canvas'),
    tableRows: q('.mc-tbl tbody tr'),
    appVersion: appVer,
    saveVersion: (window.MC && MC.VERSION) || null,
    day: day,
    bodyChars: txt.length,
    splashVisible: !!(splash && getComputedStyle(splash).display !== 'none'),
    localStorage: (() => { try { return Object.keys(localStorage).length; } catch (e) { return -1; } })(),
    dpr: window.devicePixelRatio,
    viewport: [window.innerWidth, window.innerHeight]
  };
})()`;

async function runSmoke() {
  const p = smokePaths();
  const started = Date.now();
  try {
    win.show();
    await new Promise((r) => setTimeout(r, 3200));   // 等 splash 收起、16 页首渲染完成
    const probe = await win.webContents.executeJavaScript(SMOKE_PROBE, true);
    const img = await win.webContents.capturePage();
    fs.mkdirSync(path.dirname(p.png), { recursive: true });
    fs.writeFileSync(p.png, img.toPNG());
    smokeWrite({
      ok: true,
      exitCode: 0,
      app: APP_NAME,
      title: APP_TITLE,
      appId: APP_ID,
      appVersion: APP_VER,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      packaged: app.isPackaged,
      window: win.getBounds(),
      port: serverPort,
      elapsedMs: Date.now() - started,
      jsErrors: jsErrors,
      png: p.png,
      probe: probe
    });
    app.exit(0);
  } catch (e) {
    smokeWrite({ ok: false, exitCode: 2, error: String((e && e.stack) || e), jsErrors: jsErrors });
    app.exit(2);
  }
}

/* ── 窗口 ───────────────────────────────────────────────────── */
async function createWindow() {
  const port = await startServer();
  serverPort = port;
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'main.log'),
      new Date().toISOString() + ' listen 127.0.0.1:' + port + '\n');
  } catch (e) { /* 忽略 */ }

  const cfg = readSettings();
  win = new BrowserWindow({
    width: cfg.width,
    height: cfg.height,
    minWidth: 900,
    minHeight: 600,
    frame: cfg.frame !== false,          // 无边框由 talos-settings.json 决定（重启生效）
    backgroundColor: '#0b0b0a',
    autoHideMenuBar: true,
    show: false,
    title: APP_TITLE,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  Menu.setApplicationMenu(null);

  win.webContents.on('console-message', (a, b, c) => {
    const lvl = (a && typeof a === 'object' && a.level !== undefined) ? a.level : b;
    const msg = (a && typeof a === 'object' && a.message !== undefined) ? a.message : c;
    if (lvl === 'error' || lvl === 3) jsErrors.push(String(msg).slice(0, 400));
  });
  win.webContents.on('preload-error', (e, p, err) => jsErrors.push('preload: ' + p + ' ' + String(err)));
  win.webContents.on('did-fail-load', (e, code, desc, url) => {
    jsErrors.push('did-fail-load ' + code + ' ' + desc + ' ' + url);
    if (SMOKE) { smokeWrite({ ok: false, exitCode: 3, code: code, desc: desc, url: url, jsErrors: jsErrors }); app.exit(3); }
  });

  win.once('ready-to-show', () => win.show());
  if (cfg.fullscreen) win.setFullScreen(true);
  if (cfg.onTop) win.setAlwaysOnTop(true);
  win.loadURL('http://127.0.0.1:' + port + '/index.html');

  /* 外链走系统浏览器，壳里绝不开第二个页面（离线应用，杜绝把网页装进 WebView） */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://127.0.0.1:' + port)) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.webContents.on('render-process-gone', (e, d) => {
    jsErrors.push('render-process-gone ' + (d && d.reason));
    if (SMOKE) { smokeWrite({ ok: false, exitCode: 4, reason: d && d.reason, jsErrors: jsErrors }); app.exit(4); return; }
    dialog.showMessageBox({ type: 'error', title: '渲染进程异常', message: '界面进程已退出（' + (d && d.reason) + '），请重启应用。' });
  });
  win.on('closed', () => { win = null; });

  /* 关窗前把真实尺寸/全屏/置顶写回配置，下次启动沿用 */
  win.on('close', () => {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    writeSettings({ width: b.width, height: b.height, fullscreen: win.isFullScreen(), onTop: win.isAlwaysOnTop() });
  });

  win.webContents.once('did-finish-load', () => {
    if (SMOKE) runSmoke();
  });

  if (SMOKE) {
    setTimeout(() => {
      smokeWrite({ ok: false, exitCode: 5, error: 'smoke timeout 30s', jsErrors: jsErrors });
      app.exit(5);
    }, 30000);
  }
}

/* ── 启动 ───────────────────────────────────────────────────── */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.setAppUserModelId(APP_ID);
  app.whenReady().then(() => {
    /* 离线应用：一律拒绝摄像头/麦克风/通知等权限请求 */
    try { session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false)); } catch (e) { /* 忽略 */ }
    registerIpc();
    return createWindow();
  }).catch((err) => {
    dialog.showErrorBox('启动失败', String((err && err.stack) || err));
    app.quit();
  });
  app.on('window-all-closed', () => {
    if (server) try { server.close(); } catch (e) { /* 忽略 */ }
    app.quit();
  });
}
