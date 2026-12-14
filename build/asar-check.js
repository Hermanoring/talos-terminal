/* ===========================================================================
 *  MARGIN CALL · TALOS —— asar 载荷自检
 *
 *  用途：验证桌面端的 resources\app.asar 里到底装进去了什么。
 *    node build\asar-check.js <app.asar> [--json out.json]
 *
 *  检查项（任一失败 exit 1）：
 *    1. app\index.html 存在
 *    2. index.html 含 "MARGIN CALL" 与 rail 的 13 个页面按钮；16 个脚本（v0.2.0 新增 chart.js）
 *    3. js\app.js / js\engine.js / js\chart.js / css\mc-theme.css / assets\splash.svg 存在
 *    4. app\docs\*.md 数量 ≥ 11；qa-report.md 存在且字节数与源 docs\qa-report.md 一致
 *    5. 应用代码/配置（js/html/css/json）里不含 Baker 的包名残渣（docs/*.md 说明文档除外）
 *
 *  v0.2.0 起 summary 额外输出 indexSha256 / qaReportBytes / docs，供 verify.ps1 做三处同一性核对。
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

// 2. 品牌与 13 页 rail
check('index.html 含 "MARGIN CALL"', !!html && html.indexOf('MARGIN CALL') >= 0);
check('index.html 含 "TALOS"', !!html && html.indexOf('TALOS') >= 0);
const railBtns = html ? (html.match(/mc-rail__btn/g) || []).length : 0;
check('rail 页面按钮 13 个', railBtns === 13, 'mc-rail__btn 命中 ' + railBtns);
const scriptTags = html ? (html.match(/<script[^>]+src=/g) || []).length : 0;
check('脚本 16 个', scriptTags === 16, 'script src 命中 ' + scriptTags);

// 3. 关键资源（v0.2.0：新增 K 线模块 app/js/chart.js）
[
  'app/js/app.js',
  'app/js/engine.js',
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

// 4. docs
const docs = entries.filter((p) => /^\/app\/docs\/[^/]+\.md$/.test(p));
check('app/docs/*.md ≥ 11', docs.length >= 11, '实际 ' + docs.length + ' 个');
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
