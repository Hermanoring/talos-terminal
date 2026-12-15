/* ===========================================================================
 *  MARGIN CALL · TALOS —— asar 载荷自检
 *
 *  用途：验证桌面端的 resources\app.asar 里到底装进去了什么。
 *    node build\asar-check.js <app.asar> [--json out.json]
 *
 *  检查项（任一失败 exit 1）：
 *    1. app\index.html 存在；app\main.js / app\preload.js 存在
 *    2. index.html 含 "MARGIN CALL" / "TALOS" / mc-topnav；10 组 data-nav；16 个 #mc-page-* 页面；展示版本 0.4.0；
 *       17 个脚本（含 kline-engine.js/chart.js）且 index.html 引用的脚本都在 asar
 *    3. js\app.js / js\engine.js / js\chart.js / css\mc-theme.css / assets\splash.svg 存在
 *    4. app\docs\*.md 数量 ≥ 13（含 v0.3-guide.md）；qa-report.md 存在且字节数与源 docs\qa-report.md 一致
 *    5. 应用代码/配置（js/html/css/json）里不含 Baker 的包名残渣（docs/*.md 说明文档除外）
 *    6. app\package.json version = 0.4.0
 *
 *  v0.2.0 起 summary 额外输出 indexSha256 / qaReportBytes / docs，供 verify.ps1 做三处同一性核对；v0.3.0 追加 version。
 * =========================================================================== */
'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

function loadAsar() {
  // electron-builder 25 用 @electron/asar；老版本用 asar，两个都试。
  // pnpm isolated 布局下它不是顶层包，所以要带上 .pnpm\node_modules 兜底。
  const nmRoot = [
    path.join(__dirname, '..', 'desktop', 'node_modules'),
    path.join(__dirname, '..', '..', 'desktop', 'node_modules')
  ];
  const tries = [];
  for (const name of ['@electron/asar', 'asar']) {
    tries.push({ name: name, from: null });
    for (const root of nmRoot) {
      tries.push({ name: name, from: [root, path.join(root, '.pnpm', 'node_modules')] });
    }
  }
  for (const t of tries) {
    try {
      if (!t.from) return require(t.name);
      for (const p of t.from) {
        try { return require(require.resolve(t.name, { paths: [p] })); } catch (e) { /* 下一个 */ }
      }
    } catch (e) { /* 继续 */ }
  }
  throw new Error('找不到 asar 模块（检查 desktop\\node_modules，或先跑 build\\setup-node-modules.ps1）');
}

const target = process.argv[2];
if (!target) {
  console.error('用法: node asar-check.js <app.asar> [--json out.json]');
  process.exit(2);
}
const asarPath = path.resolve(target);
if (!fs.existsSync(asarPath)) {
  console.error('asar 不存在: ' + asarPath);
  process.exit(2);
}

const asar = loadAsar();
// asar 内部路径统一用 \ 前缀表示（listPackage 返回的是 / 分隔，这里统一成 /）
const entries = asar.listPackage(asarPath).map((p) => p.replace(/\\/g, '/'));
const set = new Set(entries);

const checks = [];
function check(name, ok, detail) {
  checks.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? '  — ' + detail : ''));
}

// @electron/asar 3.x 在 Windows 上按 path.sep 拆分层级：嵌套路径必须用反斜杠，
// 顶层路径（如 app/index.html）用斜杠也能命中。统一按本机分隔符传参最稳。
function extractBuf(inner) {
  const native = inner.replace(/\\/g, '/').split('/').join(path.sep);
  return asar.extractFile(asarPath, native);
}

function read(inner) {
  const key = '/' + inner.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!set.has(key)) return null;
  return extractBuf(inner).toString('utf8');
}

// 1. index.html
const idxKey = '/app/index.html';
check('app/index.html 存在', set.has(idxKey));
const html = set.has(idxKey) ? read('app/index.html') : '';

// 2. 品牌 / topnav 10 组 / 16 页 / 展示版本
check('index.html 含 "MARGIN CALL"', !!html && html.indexOf('MARGIN CALL') >= 0);
check('index.html 含 "TALOS"', !!html && html.indexOf('TALOS') >= 0);
check('index.html 含 mc-topnav', !!html && html.indexOf('mc-topnav') >= 0);
const navGroups = html ? (html.match(/data-nav="/g) || []).length : 0;
check('topnav 10 组（data-nav）', navGroups === 10, 'data-nav 命中 ' + navGroups);
const pages = html ? (html.match(/id="mc-page-[a-z0-9-]+"/g) || []).length : 0;
check('页面容器 16 个（#mc-page-*）', pages === 16, '#mc-page-* 命中 ' + pages);
const scriptTags = html ? (html.match(/<script[^>]+src=/g) || []).length : 0;
check('脚本 17 个', scriptTags === 17, 'script src 命中 ' + scriptTags);
const verM = html ? html.match(/id="mc-ver"[^>]*>([^<]+)</) : null;
const verText = verM ? verM[1].trim() : '';
check('index.html 展示版本 0.4.0', verText === '0.4.0', 'mc-ver=' + (verText || '缺失'));

// 2b. index.html 引用的 17 个脚本必须都在 asar 里
const scriptNames = [];
if (html) {
  const sre = /<script[^>]+src="([^"]+)"/g;
  let sm;
  while ((sm = sre.exec(html)) !== null) scriptNames.push(sm[1]);
}
const missingScripts = scriptNames.filter((s) => !set.has('/app/' + s.replace(/\\/g, '/')));
check('index.html 引用的脚本都在 asar', scriptNames.length === 17 && missingScripts.length === 0,
  '共 ' + scriptNames.length + ' 个，缺失: ' + (missingScripts.join(', ') || '无'));

// 2c. 壳文件与版本
check('main.js 存在', set.has('/main.js'));
check('preload.js 存在', set.has('/preload.js'));
let pkgVersion = '';
if (set.has('/package.json')) {
  try { pkgVersion = JSON.parse(extractBuf('package.json').toString('utf8')).version || ''; } catch (e) { pkgVersion = ''; }
}
check('package.json version 0.4.0', pkgVersion === '0.4.0', 'version=' + (pkgVersion || '缺失'));

// 3. 关键资源（v0.2.0 新增 K 线模块 app/js/chart.js；v0.3.0 保持 16 脚本）
[
  'app/js/app.js',
  'app/js/engine.js',
  'app/js/kline-engine.js',
  'app/js/chart.js',
  'app/js/pages.js',
  'app/js/ui.js',
  'app/js/data.js',
  'app/css/mc-theme.css',
  'app/css/mc-app.css',
  'app/assets/splash.svg'
].forEach(function (f) {
  check(f + ' 存在', set.has('/' + f));
});

// 4. docs（v0.3.0：13 个 md，新增 v0.3-guide.md）
const docs = entries.filter((p) => /^\/app\/docs\/[^/]+\.md$/.test(p));
check('app/docs/*.md ≥ 13', docs.length >= 13, '实际 ' + docs.length + ' 个');
check('app/docs/v0.3-guide.md 存在', set.has('/app/docs/v0.3-guide.md'));
check('app/docs/v0.4-kline-v3.md 存在', set.has('/app/docs/v0.4-kline-v3.md'));
const qaKey = '/app/docs/qa-report.md';
check('app/docs/qa-report.md 存在', set.has(qaKey));
let qaReportBytes = 0;
if (set.has(qaKey)) {
  qaReportBytes = extractBuf('app/docs/qa-report.md').length;
  const srcQa = path.join(__dirname, '..', 'docs', 'qa-report.md');
  if (fs.existsSync(srcQa)) {
    const srcBytes = fs.statSync(srcQa).size;
    check('app/docs/qa-report.md 与源文件同尺寸', qaReportBytes === srcBytes, qaReportBytes + ' vs ' + srcBytes);
  }
}

// 5. 无 Baker 残留（只扫应用代码/配置；docs/*.md 的打包说明会合法提到 Baker 模板来源，不参与扫描）
const suspects = [];
for (const p of entries) {
  if (!/\.(js|html|css|json)$/i.test(p)) continue;
  const rel = p.replace(/^\//, '');
  let text = '';
  try { text = read(rel) || ''; } catch (e) { continue; }
  if (/io\.baker|ai\.baker|BakerTerminal|baker-release/i.test(text)) suspects.push(rel);
}
check('无 Baker 包名残留', suspects.length === 0, suspects.slice(0, 5).join(', '));

const failed = checks.filter((c) => !c.ok);
const indexSha256 = set.has(idxKey)
  ? crypto.createHash('sha256').update(extractBuf('app/index.html')).digest('hex')
  : '';
const summary = {
  asar: asarPath,
  bytes: fs.statSync(asarPath).size,
  entries: entries.length,
  docs: docs.length,
  qaReportBytes: qaReportBytes,
  indexSha256: indexSha256,
  version: pkgVersion,
  checks: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  items: checks
};

const jsonFlag = process.argv.indexOf('--json');
if (jsonFlag > 0 && process.argv[jsonFlag + 1]) {
  fs.writeFileSync(path.resolve(process.argv[jsonFlag + 1]), JSON.stringify(summary, null, 2), 'utf8');
}

console.log('\n  ' + summary.passed + '/' + summary.checks + ' 通过，' + entries.length + ' 个条目，' + (summary.bytes / 1048576).toFixed(1) + ' MB');
process.exit(failed.length === 0 ? 0 : 1);
