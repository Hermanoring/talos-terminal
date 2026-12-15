# ============================================================================
#  MARGIN CALL · TALOS —— 一键打包（Windows 桌面 + Android APK）
#  版本：0.4.0（展示版本；存档命名空间仍为 0.1.0-exp，不改存档键前缀）
#
#  用法：
#    powershell -NoProfile -ExecutionPolicy Bypass -File D:\EndfieldMC\build\build.ps1
#    powershell ... -File build.ps1 -SkipApk        # 只出桌面
#    powershell ... -File build.ps1 -SkipExe        # 只出 APK
#    powershell ... -File build.ps1 -SyncOnly       # 只同步 app 到两处 payload
#
#  做四件事：
#    1) 同步  D:\EndfieldMC\app  →  desktop\app\          （桌面 asar 载荷）
#                              →  android\...\assets\www\ （APK 载荷）
#       +  docs\*.md            →  上面两处的 docs\       （产品内可查阅）
#    2) Android：gradle assembleRelease → release\BAKER-TALOS-0.4.0.apk
#    3) 桌面   ：electron-builder nsis+portable → release\TalosTerminal-*.exe
#    4) 校验   ：aapt2 dump badging / asar 内容 / 冒烟起窗 / SHA256
#
#  铁律：不修改 D:\Baker 下任何文件；只读取其中的 node_modules / jdk17 / gradle / sdk。
# ============================================================================
[CmdletBinding()]
param(
  [switch]$SkipApk,
  [switch]$SkipExe,
  [switch]$SyncOnly,
  [switch]$SkipVerify
)

$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# ---------------------------------------------------------------- 路径常量 --
$VER      = '0.4.0'
$Root     = 'D:\EndfieldMC'
$AppSrc   = Join-Path $Root 'app'
$DocsSrc  = Join-Path $Root 'docs'
$DeskDir  = Join-Path $Root 'desktop'
$DeskApp  = Join-Path $DeskDir 'app'
$AndDir   = Join-Path $Root 'android'
$AndWww   = Join-Path $AndDir  'app\src\main\assets\www'
$BuildDir = Join-Path $Root 'build'
$RelDir   = Join-Path $Root 'release'
$LogDir   = Join-Path $BuildDir 'logs'

# Baker 只读工具链（绝不写入）
$Baker      = 'D:\Baker'
$Node       = 'D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
$JdkHome    = 'D:\Baker\tools\jdk17\jdk-17.0.21.1+2'
$GradleBat  = 'D:\Baker\tools\gradle-8.7\gradle-8.7\bin\gradle.bat'
$AndroidSdk = 'D:\Baker\tools\android-sdk'
$aapt2      = Join-Path $AndroidSdk 'build-tools\34.0.0\aapt2.exe'

$ApkFinal   = Join-Path $RelDir "BAKER-TALOS-$VER.apk"
$SetupFinal = Join-Path $RelDir "TalosTerminal-Setup-$VER.exe"
$PortFinal  = Join-Path $RelDir "TalosTerminal-Portable-$VER.exe"
$HashFile   = Join-Path $RelDir "SHA256-$VER.txt"

$script:t0 = Get-Date

function Section([string]$t) {
  Write-Host ''
  Write-Host ('=' * 78) -ForegroundColor DarkGray
  Write-Host ("  " + $t) -ForegroundColor Cyan
  Write-Host ('=' * 78) -ForegroundColor DarkGray
}
function Ok([string]$t)   { Write-Host ("  [OK]   " + $t) -ForegroundColor Green }
function Info([string]$t) { Write-Host ("  [..]   " + $t) -ForegroundColor Gray }
function Warn([string]$t) { Write-Host ("  [WARN] " + $t) -ForegroundColor Yellow }
function Die([string]$t)  { Write-Host ("  [FAIL] " + $t) -ForegroundColor Red; throw $t }

# robocopy 的 0..7 都是成功码；这里统一翻译，8 以上才算错
# 注意：排除模式必须紧跟在 /XF 之后，否则会被当成「要拷贝的文件名」而一个都不拷。
function Robo([string]$src, [string]$dst, [string[]]$exclude) {
  $rargs = @($src, $dst, '/MIR')
  if ($exclude -and $exclude.Count -gt 0) { $rargs += '/XF'; $rargs += $exclude }
  $rargs += @('/NJH', '/NJS', '/NP', '/R:1', '/W:1', '/NFL', '/NDL')
  $null = & robocopy.exe @rargs 2>&1
  $code = $LASTEXITCODE
  if ($code -ge 8) { Die "robocopy 失败 ($code)：$src -> $dst" }
  return $code
}

function Sha256([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }

# ------------------------------------------------------- 0. 环境与目录准备 --
Section '0 / 环境自检'
Info "版本        $VER"
Info "工作根      $Root"
Info "产物目录    $RelDir"

if (Test-Path Env:ELECTRON_RUN_AS_NODE) {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -Force
  Ok '已清除 ELECTRON_RUN_AS_NODE（否则 electron 会退化成纯 node 进程）'
} else { Ok 'ELECTRON_RUN_AS_NODE 未被设置' }
$env:ELECTRON_RUN_AS_NODE = $null

if (-not (Test-Path $Node))      { Die "缺 node：$Node" }
if (-not (Test-Path $JdkHome))   { Die "缺 JDK17：$JdkHome" }
if (-not (Test-Path $GradleBat)) { Die "缺 gradle：$GradleBat" }
if (-not (Test-Path $AppSrc))    { Die "缺 app 源：$AppSrc" }
if (-not (Test-Path (Join-Path $AppSrc 'index.html'))) { Die '缺 app\index.html' }

foreach ($d in @($LogDir, $RelDir)) {
  if (-not (Test-Path $d)) { $null = New-Item -ItemType Directory -Path $d -Force }
}

$env:JAVA_HOME = $JdkHome
$env:PATH = (Join-Path $JdkHome 'bin') + ';' + $env:PATH
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'          # 无代码签名证书，别让 electron-builder 去搜
$nodeVer = & $Node -v
Ok "node $nodeVer / JDK $JdkHome / gradle 8.7 / sdk $AndroidSdk"

# 构建期依赖：desktop\node_modules（pnpm isolated 布局，必须用 junction 复用，不能 robocopy）
if (-not (Test-Path (Join-Path $DeskDir 'node_modules\electron-builder\out\cli\cli.js'))) {
  Warn 'desktop\node_modules 不可用，先跑 setup-node-modules.ps1'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BuildDir 'setup-node-modules.ps1')
  if ($LASTEXITCODE -ne 0) { Die 'setup-node-modules.ps1 失败' }
}
Ok 'desktop\node_modules 就绪（electron-builder 25.1.8）'

# --------------------------------------------------- 1. 同步 app → 两处载荷 --
Section '1 / 同步 app 与 docs（app 是唯一真源，此处只读它）'

# 开发用文件（_ 开头）不进产物
$excludeFiles = @('_*', '*.map', '*.log', '.DS_Store', 'Thumbs.db')

Info "app  ->  desktop\app"
$c = Robo $AppSrc $DeskApp $excludeFiles
Info ("       robocopy={0}" -f $c)

Info "app  ->  android\assets\www"
$c = Robo $AppSrc $AndWww $excludeFiles
Info ("       robocopy={0}" -f $c)

# docs 随应用一起分发（桌面 app\docs、APK assets/www/docs）：0.1.0/0.2.0/0.3.0/0.4.0 的口径、学习笔记与验收报告
$docFiles = @(Get-ChildItem $DocsSrc -Filter '*.md' -File | Select-Object -ExpandProperty FullName)
Info ("docs ->  两处 docs\（{0} 个 md）" -f $docFiles.Count)
if ($docFiles.Count -lt 13) { Die "docs 里的 md 少于 13 个（当前 $($docFiles.Count)）：$DocsSrc" }
foreach ($pair in @(@($DeskApp), @($AndWww))) {
  $docDst = Join-Path $pair[0] 'docs'
  if (-not (Test-Path $docDst)) { $null = New-Item -ItemType Directory -Path $docDst -Force }
  # 先清掉旧 md，保证包内 docs 与仓库 docs 完全一致（防止残留已删除的旧文档）
  Get-ChildItem $docDst -Filter '*.md' -File -ErrorAction SilentlyContinue | Remove-Item -Force
  foreach ($f in $docFiles) { Copy-Item -LiteralPath $f -Destination $docDst -Force }
}

# 载荷自检：关键文件必须在（v0.4.0：docs 加 v0.4-kline-v3.md；index.html 引用的 17 个脚本、10 组 topnav、16 个页面按实核）
foreach ($payload in @($DeskApp, $AndWww)) {
  foreach ($need in @('index.html', 'js\app.js', 'js\engine.js', 'js\kline-engine.js', 'js\chart.js', 'css\mc-theme.css', 'assets\splash.svg', 'docs\qa-report.md', 'docs\v0.2-audit.md', 'docs\v0.2-plan.md', 'docs\v0.2-guide.md', 'docs\v0.2-team.md', 'docs\v0.3-guide.md', 'docs\v0.4-kline-v3.md', 'docs\pack-notes.md')) {
    $p = Join-Path $payload $need
    if (-not (Test-Path $p)) { Die "载荷缺文件：$p" }
  }
  $idxHtml = [IO.File]::ReadAllText((Join-Path $payload 'index.html'), [Text.Encoding]::UTF8)
  $srcs = @([regex]::Matches($idxHtml, '<script[^>]+src="([^"]+)"') | ForEach-Object { $_.Groups[1].Value })
  if ($srcs.Count -ne 17) { Die "index.html 的脚本不是 17 个（当前 $($srcs.Count)）：$payload" }
  foreach ($s in $srcs) {
    $sp = Join-Path $payload ($s -replace '/', '\')
    if (-not (Test-Path $sp)) { Die "index.html 引用的脚本缺失：$s（$payload）" }
  }
  $navN = ([regex]::Matches($idxHtml, 'data-nav="')).Count
  if ($navN -ne 10) { Die "index.html 的 topnav 不是 10 组（当前 $navN）：$payload" }
  $pageN = ([regex]::Matches($idxHtml, 'id="mc-page-[a-z0-9-]+"')).Count
  if ($pageN -ne 16) { Die "index.html 的页面容器不是 16 个（当前 $pageN）：$payload" }
  $n = (Get-ChildItem $payload -Recurse -File | Measure-Object Length -Sum)
  Ok ("{0}：{1} 文件 / {2:N1} MB" -f $payload.Replace($Root + '\', ''), $n.Count, ($n.Sum / 1MB))
}

# 载荷里绝不能出现 Baker 的痕迹（包名 / 桌面桥接）
$payloadFiles = @(Get-ChildItem $DeskApp -Recurse -File -Include '*.js', '*.html', '*.css')
$hits = @($payloadFiles | Select-String -Pattern 'io\.baker|ai\.baker|BakerTerminal|baker-release' -ErrorAction SilentlyContinue)
if ($hits.Count -gt 0) { Die "载荷里发现 Baker 标识：$($hits[0].Path):$($hits[0].LineNumber)" }
Ok '载荷内无 Baker 包名/桥接残留'

if ($SyncOnly) { Ok 'SyncOnly：同步完成，按参数停止'; return }

# ---------------------------------------------------------- 2. Android APK --
if (-not $SkipApk) {
  Section '2 / Android 打包（gradle assembleRelease）'
  Push-Location $AndDir
  try {
    Info "gradle：$GradleBat"
    $glog = Join-Path $LogDir 'gradle.log'
    # PS 5.1 下 native 命令的 stderr 会被 2>&1 包成 ErrorRecord；EAP=Stop 时 javac 的普通「注:」提示也会中断构建。
    # 这里只按 gradle 的退出码判失败，命令执行期间临时放宽 EAP。
    $eap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      & $GradleBat assembleRelease --no-daemon --console=plain 2>&1 | Tee-Object -FilePath $glog | ForEach-Object { Write-Host "       $_" -ForegroundColor DarkGray }
      $gcode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $eap }
    if ($gcode -ne 0) {
      $tail = (Get-Content $glog -Tail 40) -join "`n"
      Die "gradle 失败（exit $gcode）`n$tail"
    }
  } finally { Pop-Location }

  $apkOut = Join-Path $AndDir 'app\build\outputs\apk\release\app-release.apk'
  if (-not (Test-Path $apkOut)) { Die "没找到 APK：$apkOut" }
  Copy-Item -LiteralPath $apkOut -Destination $ApkFinal -Force
  Ok ("APK -> {0}  ({1:N1} MB)" -f $ApkFinal, ((Get-Item $ApkFinal).Length / 1MB))
} else { Warn 'SkipApk：跳过 APK' }

# ------------------------------------------------------- 3. Windows 桌面双包 --
if (-not $SkipExe) {
  Section '3 / Windows 桌面打包（electron-builder：nsis + portable）'
  $builderCli = Join-Path $DeskDir 'node_modules\electron-builder\out\cli\cli.js'
  if (-not (Test-Path $builderCli)) { Die "缺 electron-builder：$builderCli" }
  # 清掉旧 dist（v0.1 的 exe / win-unpacked 会残留旧载荷），保证本次输出与 verify.ps1 读到的 asar 同源
  $distDir = Join-Path $DeskDir 'dist'
  if (Test-Path $distDir) {
    Remove-Item -LiteralPath $distDir -Recurse -Force
    Info "已清理旧 dist：$distDir"
  }
  Set-Location $DeskDir
  try {
    $blog = Join-Path $LogDir 'electron-builder.log'
    Info "builder：$builderCli"
    # 同 gradle：electron-builder 的警告走 stderr，按退出码判失败
    $eap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      & $Node $builderCli --win nsis portable --x64 2>&1 | Tee-Object -FilePath $blog | ForEach-Object { Write-Host "       $_" -ForegroundColor DarkGray }
      $bcode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $eap }
    if ($bcode -ne 0) {
      $tail = (Get-Content $blog -Tail 40) -join "`n"
      Die "electron-builder 失败（exit $bcode）`n$tail"
    }
  } finally { Set-Location $Root }

  $setup = Get-ChildItem $distDir -Filter "TalosTerminal-Setup-$VER.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  $port  = Get-ChildItem $distDir -Filter "TalosTerminal-Portable-$VER.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $setup) { Die "dist 里没有 Setup $VER exe：$distDir" }
  if (-not $port)  { Die "dist 里没有 Portable $VER exe：$distDir" }
  Copy-Item -LiteralPath $setup.FullName -Destination $SetupFinal -Force
  Copy-Item -LiteralPath $port.FullName  -Destination $PortFinal  -Force
  Ok ("Setup    -> {0}  ({1:N1} MB)" -f $SetupFinal, ((Get-Item $SetupFinal).Length / 1MB))
  Ok ("Portable -> {0}  ({1:N1} MB)" -f $PortFinal,  ((Get-Item $PortFinal).Length  / 1MB))
} else { Warn 'SkipExe：跳过桌面 exe' }

# ------------------------------------------------------------- 4. 哈希清单 --
Section '4 / SHA256 清单'
$targets = @(
  @{ p = $ApkFinal;   n = "BAKER-TALOS-$VER.apk" },
  @{ p = $PortFinal;  n = "TalosTerminal-Portable-$VER.exe" },
  @{ p = $SetupFinal; n = "TalosTerminal-Setup-$VER.exe" }
) | Where-Object { Test-Path $_.p }

# 清单格式严格对齐 v0.1.0-exp：UTF-8 无 BOM、LF 换行、两行注释头 + 三行
# `SHA256<两个空格>字节数<两个空格>文件名`（字节数不补空格；顺序 APK/Portable/Setup）。
$lines = @()
$lines += "# MARGIN CALL · TALOS $VER — $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
$lines += '# 格式：SHA256（大写）  字节数  文件名'
foreach ($t in $targets) {
  $h = Sha256 $t.p
  $b = (Get-Item $t.p).Length
  $lines += ("{0}  {1}  {2}" -f $h, $b, $t.n)
  Ok ("{0}`n       {1} bytes" -f $t.n, $b)
}
[IO.File]::WriteAllText($HashFile, (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))
Ok "清单 -> $HashFile"

# --------------------------------------------------------------- 5. 自检 --
if (-not $SkipVerify -and -not $SkipApk) {
  Section '5 / APK 自检（aapt2 dump badging）'
  if (Test-Path $aapt2) {
    $eap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $badging = & $aapt2 dump badging $ApkFinal 2>&1 | Out-String } finally { $ErrorActionPreference = $eap }
    Set-Content -LiteralPath (Join-Path $LogDir 'apk-badging.txt') -Value $badging -Encoding UTF8
    $line = ($badging -split "`n" | Where-Object { $_ -match '^package:' } | Select-Object -First 1)
    $lbl  = ($badging -split "`n" | Where-Object { $_ -match '^application-label:' } | Select-Object -First 1)
    Info "badging  $line"
    Info "label    $lbl"
    if ($line -notmatch 'versionCode=''4001''')          { Die "versionCode 不是 4001：$line" }
    if ($line -notmatch 'versionName=''0\.4\.0''')       { Die "versionName 不是 0.4.0：$line" }
    if ($line -notmatch 'com\.meridian\.talos')          { Die "applicationId 不是 com.meridian.talos：$line" }
    if ($lbl  -notmatch 'MARGIN CALL')                   { Die "label 里没有 MARGIN CALL：$lbl" }
    Ok 'versionCode 4001 / versionName 0.4.0 / com.meridian.talos / MARGIN CALL · TALOS'
  } else { Warn "缺 aapt2，跳过 badging：$aapt2" }
}

$script:elapsed = [int]((Get-Date) - $script:t0).TotalSeconds
Section ("完成 · $script:elapsed 秒")
Get-ChildItem $RelDir -File | Sort-Object Name | ForEach-Object {
  Write-Host ("  {0,-42} {1,10:N1} MB" -f $_.Name, ($_.Length / 1MB)) -ForegroundColor White
}

# ---------------------------------------------------- 6. 全量产物自检（独立） --
if (-not $SkipVerify) {
  Section '6 / 产物自检（verify.ps1：载荷 + badging + 冒烟）'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BuildDir 'verify.ps1')
  if ($LASTEXITCODE -ne 0) { Die 'verify.ps1 有失败项，产物不可发布' }
  Ok 'verify.ps1 全绿'
}
Write-Host ''
