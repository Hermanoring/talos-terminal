# ============================================================================
#  MARGIN CALL · TALOS —— 准备 desktop\node_modules（构建期依赖）
#
#  为什么要这一步：D:\Baker\desktop\node_modules 是 pnpm 的 isolated 布局
#  （真实文件在 .pnpm\ 下，顶层 electron / electron-builder 是绝对路径 junction）。
#  直接用 robocopy 拷贝会把 junction 解引用成真目录，node 的 realpath 解析链
#  随之断裂（实测：Cannot find module 'builder-util'，或加载到错误的 .ts 源文件）。
#
#  因此这里用 **目录联接（junction）** 复用 Baker 的 node_modules：
#    * 只读引用，不向 D:\Baker 写入任何字节；
#    * electron-builder 的解析行为与 Baker 自己打包时完全一致；
#    * 产物（release\*.exe）是自包含的，运行期完全不依赖 Baker。
#  若将来要彻底脱离 Baker，可在一个有网机器上 `npm i --offline` 后整棵替换。
#
#  用法：powershell -NoProfile -ExecutionPolicy Bypass -File build\setup-node-modules.ps1
# ============================================================================
[CmdletBinding()]
param(
  [string]$BakerNodeModules = 'D:\Baker\desktop\node_modules',
  [string]$Target          = 'D:\EndfieldMC\desktop\node_modules'
)

$ErrorActionPreference = 'Stop'
$Node = 'D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe'

function Say([string]$m, [string]$c = 'Gray') { Write-Host $m -ForegroundColor $c }

if (-not (Test-Path $BakerNodeModules)) { throw "模板 node_modules 不存在：$BakerNodeModules" }

if (Test-Path $Target) {
  $i = Get-Item $Target -Force
  if ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    Say ("已是联接 -> {0}（跳过）" -f $i.Target) Green
  } else {
    Say '目标已存在且是实体目录，删除后重建联接…' Yellow
    $null = & cmd.exe /c "rmdir /s /q `"$Target`"" 2>&1
    $null = & cmd.exe /c "mklink /J `"$Target`" `"$BakerNodeModules`"" 2>&1
    Say ("已建联接 -> {0}" -f $BakerNodeModules) Green
  }
} else {
  $null = New-Item -ItemType Directory -Path (Split-Path -Parent $Target) -Force
  $null = & cmd.exe /c "mklink /J `"$Target`" `"$BakerNodeModules`"" 2>&1
  Say ("已建联接 -> {0}" -f $BakerNodeModules) Green
}

# 验证：electron-builder CLI 能跑、electron 二进制在、asar 模块可加载
Say '验证 electron-builder / electron / asar…' Cyan
$cli = Join-Path $Target 'electron-builder\out\cli\cli.js'
if (-not (Test-Path $cli)) { throw "缺 electron-builder：$cli" }
$ver = & $Node $cli --version 2>&1 | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { throw "electron-builder 不可用：$ver" }
Say ("  electron-builder {0}" -f $ver) DarkGray
if (-not (Test-Path (Join-Path $Target 'electron\dist\electron.exe'))) { throw '缺 electron 二进制' }
Say '  electron dist OK' DarkGray
$code = @'
const path = require('path');
const nm = process.argv[2];
const cands = [nm, path.join(nm, '.pnpm', 'node_modules')];
for (const c of cands) {
  try { const a = require(require.resolve('@electron/asar', { paths: [c] })); if (a.listPackage) { console.log('  asar OK -> ' + c); process.exit(0); } } catch (e) {}
}
console.log('  asar FAIL'); process.exit(1);
'@
$probe = Join-Path $env:TEMP ('talos-asar-' + [guid]::NewGuid().ToString('N') + '.js')
[IO.File]::WriteAllText($probe, $code, (New-Object System.Text.UTF8Encoding($false)))
& $Node $probe $Target
$rc = $LASTEXITCODE
Remove-Item $probe -Force -ErrorAction SilentlyContinue
if ($rc -ne 0) { throw '@electron/asar 不可加载（asar-check.js 会失败）' }

Say 'node_modules 就绪' Green
