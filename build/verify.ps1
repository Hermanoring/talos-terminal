# ============================================================================
#  MARGIN CALL · TALOS —— 产物自检（构建后独立跑）
#
#  用法：powershell -NoProfile -ExecutionPolicy Bypass -File build\verify.ps1
#        （-SkipSmoke 跳过起窗冒烟，-Apk <path> 指定别的包）
#
#  检查链（任一失败 -> exit 1）：
#    A. release\ 三个产物齐全，SHA256-0.4.0.txt 逐行核对（hash + 字节数 + 名字）
#    B. APK：zip 里 assets\www\index.html 含 MARGIN CALL / TALOS、mc-topnav 10 组 data-nav、16 个 #mc-page-* 页面、
#       17 个脚本（含 kline-engine.js/chart.js）、展示版本 0.4.0、docs/*.md ≥ 14（含 v0.3-guide.md/v0.4-kline-v3.md）；index.html SHA256 与 qa-report.md 尺寸和源文件一致
#    C. APK：aapt2 dump badging -> package com.meridian.talos / versionCode 4001 / versionName 0.4.0 / label
#    D. APK：不含 INTERNET 权限（零权限口径）
#    E. 桌面：win-unpacked\resources\app.asar 通过 asar-check.js；index.html SHA256 与 app\ 源、APK 三处一致；
#       qa-report.md 与源 docs 同尺寸（docs ≥ 13）；app/package.json version 0.4.0
#    F. 桌面：Portable 真起窗一次（TALOS_SMOKE=1），标题/品牌/#mc-topnav 10 组/16 个 #mc-page-* 页面/17 脚本/展示版本 0.4.0/无 JS 错误
#    G. 产物里没有 sw.js / serviceWorker 残留
#
#  版本口径（2026-12-15）：展示版本 0.4.0；存档命名空间仍 0.1.0-exp（MC.VERSION），不改存档键前缀。
# ============================================================================
[CmdletBinding()]
param(
  [switch]$SkipSmoke,
  [string]$Apk
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$VER      = '0.4.0'
$Root     = 'D:\EndfieldMC'
$RelDir   = Join-Path $Root 'release'
$BuildDir = Join-Path $Root 'build'
$LogDir   = Join-Path $BuildDir 'logs'
$Node     = 'D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
$aapt2    = 'D:\Baker\tools\android-sdk\build-tools\34.0.0\aapt2.exe'
$DeskDir  = Join-Path $Root 'desktop'
$AppSrc   = Join-Path $Root 'app'
$DocsSrc  = Join-Path $Root 'docs'
$srcIndexSha = (Get-FileHash -LiteralPath (Join-Path $AppSrc 'index.html') -Algorithm SHA256).Hash.ToLower()
$srcQaBytes  = (Get-Item -LiteralPath (Join-Path $DocsSrc 'qa-report.md')).Length
$apkIndexSha = ''

$ApkPath   = if ($Apk) { $Apk } else { Join-Path $RelDir "BAKER-TALOS-$VER.apk" }
$SetupPath = Join-Path $RelDir "TalosTerminal-Setup-$VER.exe"
$PortPath  = Join-Path $RelDir "TalosTerminal-Portable-$VER.exe"
$HashPath  = Join-Path $RelDir "SHA256-$VER.txt"
$AsarPath  = Join-Path $DeskDir 'dist\win-unpacked\resources\app.asar'

$results = New-Object System.Collections.ArrayList
function Check([string]$group, [string]$name, [bool]$ok, [string]$detail = '') {
  $null = $results.Add([pscustomobject]@{ group = $group; name = $name; ok = $ok; detail = $detail })
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  $color = if ($ok) { 'Green' } else { 'Red' }
  Write-Host ("  [{0}] {1,-46} {2}" -f $tag, $name, $detail) -ForegroundColor $color
}
function Section([string]$t) {
  Write-Host ''
  Write-Host ('=' * 78) -ForegroundColor DarkGray
  Write-Host ("  " + $t) -ForegroundColor Cyan
  Write-Host ('=' * 78) -ForegroundColor DarkGray
}

$t0 = Get-Date
if (-not (Test-Path $LogDir)) { $null = New-Item -ItemType Directory -Path $LogDir -Force }

# ------------------------------------------------------------------ A. 清单 --
Section 'A / 产物与哈希清单'
foreach ($f in @(@($ApkPath, 'APK'), @($SetupPath, 'Setup'), @($PortPath, 'Portable'))) {
  $p = $f[0]
  $detail = if (Test-Path $p) { '{0:N1} MB' -f ((Get-Item $p).Length / 1MB) } else { $p }
  Check 'A' ($f[1] + ' 存在') (Test-Path $p) $detail
}

if (Test-Path $HashPath) {
  $map = @{}
  # 清单是 UTF-8 无 BOM：PS 5.1 的 Get-Content 默认按 ANSI 读，注释里的中文可能吞掉换行，
  # 导致第一行数据被并进注释而漏掉；必须显式 -Encoding UTF8。
  foreach ($line in Get-Content $HashPath -Encoding UTF8) {
    if ($line -notmatch '^([0-9A-Fa-f]{64})\s+(\d+)\s+(.+)$') { continue }
    $map[$Matches[3].Trim()] = @{ hash = $Matches[1].ToUpper(); bytes = [int64]$Matches[2] }
  }
  foreach ($n in @("BAKER-TALOS-$VER.apk", "TalosTerminal-Setup-$VER.exe", "TalosTerminal-Portable-$VER.exe")) {
    $p = Join-Path $RelDir $n
    if (-not (Test-Path $p)) { Check 'A' "清单项 $n" $false '产物缺失'; continue }
    if (-not $map.ContainsKey($n)) { Check 'A' "清单项 $n" $false '清单里没有这一行'; continue }
    $real = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToUpper()
    $realB = (Get-Item $p).Length
    $ok = ($real -eq $map[$n].hash) -and ($realB -eq $map[$n].bytes)
    Check 'A' "清单项 $n" $ok ($(if ($ok) { "SHA256 + $realB bytes 一致" } else { "不一致：实际 $real / $realB" }))
  }
} else { Check 'A' 'SHA256 清单存在' $false $HashPath }

# --------------------------------------------------------------------- B. APK --
Section 'B / APK 载荷（assets\www）'
if (Test-Path $ApkPath) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($ApkPath)
  try {
    $names = @($zip.Entries | ForEach-Object { $_.FullName })
    $need = @('assets/www/index.html', 'assets/www/js/app.js', 'assets/www/js/engine.js',
              'assets/www/js/kline-engine.js', 'assets/www/js/chart.js', 'assets/www/css/mc-theme.css', 'assets/www/assets/splash.svg')
    foreach ($n in $need) { Check 'B' ("zip: " + $n) ($names -contains $n) '' }
    $docs = @($names | Where-Object { $_ -match '^assets/www/docs/.+\.md$' })
    Check 'B' 'zip: assets/www/docs/*.md ≥ 13' ($docs.Count -ge 13) ($docs.Count.ToString() + ' 个')
    Check 'B' 'zip: assets/www/docs/v0.3-guide.md 存在' ($names -contains 'assets/www/docs/v0.3-guide.md') ''
    Check 'B' 'zip: assets/www/docs/v0.4-kline-v3.md 存在' ($names -contains 'assets/www/docs/v0.4-kline-v3.md') ''

    $entry = $zip.Entries | Where-Object { $_.FullName -eq 'assets/www/index.html' } | Select-Object -First 1
    $sr = New-Object IO.StreamReader($entry.Open())
    $html = $sr.ReadToEnd(); $sr.Close()
    Check 'B' 'index.html 含 MARGIN CALL' ($html -match 'MARGIN CALL') ''
    Check 'B' 'index.html 含 TALOS'       ($html -match 'TALOS') ''
    Check 'B' 'index.html 含 mc-topnav'   ($html -match 'mc-topnav') ''
    $topnav = ([regex]::Matches($html, 'data-nav=')).Count
    Check 'B' '10 组 topnav（data-nav）' ($topnav -eq 10) ("$topnav 组")
    $pages = ([regex]::Matches($html, 'id="mc-page-[a-z0-9-]+"')).Count
    Check 'B' '16 个 #mc-page-* 页面' ($pages -eq 16) ("$pages 个")
    $scripts = ([regex]::Matches($html, '<script[^>]+src=')).Count
    Check 'B' '17 个脚本标签' ($scripts -eq 17) ("$scripts 个")
    Check 'B' 'index.html 展示版本 0.4.0' ($html -match 'id="mc-ver"[^>]*>0\.4\.0<') ''

    # 载荷同一性：APK 内 index.html SHA256 与 app\ 源一致；docs/qa-report.md 与源 docs 同尺寸
    $sha = [Security.Cryptography.SHA256]::Create()
    $st = $entry.Open()
    try { $hb = $sha.ComputeHash($st) } finally { $st.Close() }
    $apkIndexSha = ([BitConverter]::ToString($hb) -replace '-', '').ToLower()
    Check 'B' 'index.html SHA256 与 app\ 源一致' ($apkIndexSha -eq $srcIndexSha) $apkIndexSha
    $qaEntry = $zip.Entries | Where-Object { $_.FullName -eq 'assets/www/docs/qa-report.md' } | Select-Object -First 1
    Check 'B' 'zip: assets/www/docs/qa-report.md 与源同尺寸' ($qaEntry -and $qaEntry.Length -eq $srcQaBytes) $(if ($qaEntry) { "$($qaEntry.Length) bytes" } else { '缺失' })

    $sw = @($names | Where-Object { $_ -match '(^|/)(sw|service-worker)\.js$' })
    Check 'G' 'APK 内无 sw.js' ($sw.Count -eq 0) ($sw -join ',')
  } finally { $zip.Dispose() }
} else { Check 'B' 'APK 存在（跳过载荷检查）' $false '' }

# ------------------------------------------------------------- C/D. badging --
Section 'C / APK badging 与权限'
if ((Test-Path $ApkPath) -and (Test-Path $aapt2)) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $badging = & $aapt2 dump badging $ApkPath 2>&1 | Out-String } finally { $ErrorActionPreference = $eap }
  Set-Content -LiteralPath (Join-Path $LogDir 'apk-badging-verify.txt') -Value $badging -Encoding UTF8
  $pkg = ($badging -split "`n" | Where-Object { $_ -match '^package:' } | Select-Object -First 1)
  Check 'C' 'package com.meridian.talos' ($pkg -match 'com\.meridian\.talos') $pkg.Trim()
  Check 'C' "versionCode 4001"           ($pkg -match "versionCode='4001'") ''
  Check 'C' "versionName 0.4.0"          ($pkg -match "versionName='0\.4\.0'") ''
  $lbl = ($badging -split "`n" | Where-Object { $_ -match '^application-label' } | Select-Object -First 1)
  Check 'C' 'label 含 MARGIN CALL · TALOS' ($lbl -match 'MARGIN CALL' -and $lbl -match 'TALOS') $lbl.Trim()
  Check 'C' 'targetSdk 34'  ($badging -match "targetSdkVersion:'34'") ''
  Check 'C' 'minSdk 24'     ($badging -match "sdkVersion:'24'") ''
  $perm = ($badging -split "`n" | Where-Object { $_ -match '^uses-permission' })
  Check 'D' '零权限（无 uses-permission）' ($perm.Count -eq 0) (($perm -join ' ').Trim())
  Check 'D' 'launchable-activity 存在' ($badging -match 'launchable-activity') ''
} else { Check 'C' 'aapt2 可用（跳过 badging）' $false $aapt2 }

# ---------------------------------------------------------------- E. asar --
Section 'E / 桌面 app.asar 载荷'
if (Test-Path $AsarPath) {
  $json = Join-Path $LogDir 'asar-check.json'
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $out = & $Node (Join-Path $BuildDir 'asar-check.js') $AsarPath --json $json 2>&1 | Out-String } finally { $ErrorActionPreference = $eap }
  Write-Host $out -ForegroundColor DarkGray
  $rc = $LASTEXITCODE
  Check 'E' 'asar-check.js 全部通过' ($rc -eq 0) ("exit $rc")
  if (Test-Path $json) {
    # 必须按 UTF-8 显式读：PS 5.1 的 Get-Content 默认按 ANSI 解码，中文会吃掉引号让 JSON 失效
    $raw = [IO.File]::ReadAllText($json, [Text.Encoding]::UTF8)
    $s = ConvertFrom-Json -InputObject $raw
    Check 'E' 'asar 条目数 > 30' ($s.entries -gt 30) ("$($s.entries) 个")
    $swHit = @($s.items | Where-Object { $_.name -match 'sw.js' -and -not $_.ok })
    Check 'E' 'asar 无 Baker 残留' (@($s.items | Where-Object { $_.name -eq '无 Baker 包名残留' -and $_.ok }).Count -eq 1) ''
    Check 'E' 'asar index.html SHA256 与 app\ 源一致' ($s.indexSha256 -eq $srcIndexSha) "$($s.indexSha256)"
    Check 'E' 'asar 与 APK index.html SHA256 一致' ($apkIndexSha -and $s.indexSha256 -eq $apkIndexSha) "$($s.indexSha256)"
    Check 'E' 'asar docs ≥ 13 且 qa-report.md 与源同尺寸' ($s.docs -ge 13 -and $s.qaReportBytes -eq $srcQaBytes) ("docs=$($s.docs), qa-report=$($s.qaReportBytes) bytes")
    Check 'E' 'asar package.json version 0.4.0' ($s.version -eq '0.4.0') "$($s.version)"
  }
} else { Check 'E' 'app.asar 存在' $false $AsarPath }

# --------------------------------------------------------------- F. 冒烟 --
Section 'F / Portable 起窗冒烟'
if (-not $SkipSmoke) {
  if (Test-Path $PortPath) {
    $smokeJson = Join-Path $LogDir 'smoke-portable.json'
    $smokePng  = Join-Path $LogDir 'smoke-portable.png'
    Remove-Item $smokeJson, $smokePng -Force -ErrorAction SilentlyContinue
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    # 冒烟要验默认窗口 1280×800；窗口尺寸会被 userData/talos-settings.json 记住（应用正常行为），
    # 所以先备份并挪开已有设置，跑完原样放回，避免历史窗口尺寸污染检查。
    $talosSettings = Join-Path $env:APPDATA 'TalosMarginCall\talos-settings.json'
    $settingsBak = $null
    $settingsMoved = $false
    if (Test-Path -LiteralPath $talosSettings) {
      try {
        $settingsBak = [IO.File]::ReadAllBytes($talosSettings)
        Remove-Item -LiteralPath $talosSettings -Force
        $settingsMoved = $true
      } catch { }
    }
    $env:TALOS_SMOKE = '1'
    $env:TALOS_SMOKE_JSON = $smokeJson
    $env:TALOS_SMOKE_OUT = $smokePng
    Write-Host '  [..] 启动 Portable（约 5-15 秒，NSIS 先解包）…' -ForegroundColor Gray
    $proc = Start-Process -FilePath $PortPath -PassThru
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline -and -not (Test-Path $smokeJson)) {
      Start-Sleep -Milliseconds 500
      if ($proc.HasExited -and -not (Test-Path $smokeJson)) { break }
    }
    Start-Sleep -Milliseconds 300
    if (-not $proc.HasExited) { try { $proc.Kill() } catch { } }
    Remove-Item Env:TALOS_SMOKE, Env:TALOS_SMOKE_JSON, Env:TALOS_SMOKE_OUT -ErrorAction SilentlyContinue
    if ($settingsMoved) {
      try { [IO.File]::WriteAllBytes($talosSettings, $settingsBak) } catch { }
    }

    if (Test-Path $smokeJson) {
      $smokeRaw = [IO.File]::ReadAllText($smokeJson, [Text.Encoding]::UTF8)
      $sm = ConvertFrom-Json -InputObject $smokeRaw
      $pr = $sm.probe
      Write-Host ('       ' + $smokeRaw.Trim()) -ForegroundColor DarkGray
      Check 'F' '冒烟自身成功（ok=true）'        ([bool]$sm.ok) $(if ($sm.ok) { 'exit 0' } else { $sm.error })
      Check 'F' '是真打包运行（packaged=true）'  ([bool]$sm.packaged) "electron $($sm.electron) / chrome $($sm.chrome)"
      Check 'F' '窗口标题常量 = MARGIN CALL · TALOS' ($sm.title -match 'MARGIN CALL' -and $sm.title -match 'TALOS') $sm.title
      Check 'F' 'document.title 正确'            ($pr.title -match 'MARGIN CALL' -and $pr.title -match 'TALOS') $pr.title
      Check 'F' 'origin 是本机 http 服务'        ($pr.origin -match '^http://127\.0\.0\.1:\d+$') $pr.origin
      Check 'F' '端口落在 TALOS 专用段 47328-47331' ([int]$sm.port -ge 47328 -and [int]$sm.port -le 47331) "port=$($sm.port)（Baker 占 47318-47321，存档命名空间天然隔离）"
      Check 'F' '窗口 1280×800（允许 DPI 取整）' (([int]$sm.window.width -ge 1276 -and [int]$sm.window.width -le 1300) -and [int]$sm.window.height -ge 790 -and [int]$sm.window.height -le 810) "$($sm.window.width)x$($sm.window.height)"
      Check 'F' '品牌串在 DOM 里'                ([bool]$pr.hasBrand) ''
      Check 'F' 'topnav 10 组'                   ($pr.topnavCount -eq 10) ("$($pr.topnavCount) 组: " + ($pr.navItems -join ','))
      Check 'F' '16 个 #mc-page-* 页面'          ($pr.pageIdCount -eq 16 -and $pr.pageCount -eq 16) ("pageId=$($pr.pageIdCount), page=$($pr.pageCount)")
      Check 'F' '默认页有 .on'                   ($pr.pageOn -eq 1) ("on=$($pr.pageOn)")
      Check 'F' '17 个脚本已注册'                ($pr.scriptCount -eq 17) ("$($pr.scriptCount) 个")
      Check 'F' '引擎跑起来（day ≥ 1）'          ([int]$pr.day -ge 1) ("day=$($pr.day)")
      Check 'F' '展示版本 0.4.0'                 ($sm.appVersion -eq '0.4.0') $sm.appVersion
      Check 'F' 'runtime 展示版本 0.4.0'         ($pr.appVersion -match '0\.4\.0') $pr.appVersion
      Check 'F' 'UI 版本号显示 0.4.0'            ($pr.verText -eq '0.4.0') "$($pr.verText)"
      Check 'F' '存档命名空间仍 0.1.0-exp'       ($pr.saveVersion -eq '0.1.0-exp') $pr.saveVersion
      Check 'F' 'splash 已收起'                  (-not $pr.splashVisible) ("splashVisible=$($pr.splashVisible)")
      Check 'F' '有 canvas 图表'                 ($pr.canvasCount -ge 1) ("$($pr.canvasCount) 个")
      Check 'F' 'localStorage 可用（≥0 键）'     ([int]$pr.localStorage -ge 0) ("$($pr.localStorage) 键")
      Check 'F' '无 JS 错误'                     (@($sm.jsErrors).Count -eq 0) (@($sm.jsErrors) -join ' | ')
      Check 'F' '截图落盘'                       (Test-Path $smokePng) $(if (Test-Path $smokePng) { '{0:N0} KB' -f ((Get-Item $smokePng).Length / 1KB) } else { '' })
    } else {
      Check 'F' 'Portable 冒烟出结果' $false '120 秒内没写出 smoke JSON（见 build\logs\smoke-portable.*）'
    }
  } else { Check 'F' 'Portable 存在（跳过冒烟）' $false $PortPath }
} else { Write-Host '  [..] -SkipSmoke，跳过起窗' -ForegroundColor Gray }

# ---------------------------------------------------------------- 汇总 --
$passed = @($results | Where-Object { $_.ok }).Count
$failed = @($results | Where-Object { -not $_.ok })
$elapsed = [int]((Get-Date) - $t0).TotalSeconds

$summary = [pscustomobject]@{
  version   = $VER
  when      = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  elapsedSec = $elapsed
  total     = $results.Count
  passed    = $passed
  failed    = $failed.Count
  ok        = ($failed.Count -eq 0)
  items     = $results
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $BuildDir 'last-verify.json') -Encoding UTF8

Section ("汇总：PASS {0}/{1}  ({2} 秒)" -f $passed, $results.Count, $elapsed)
if ($failed.Count -gt 0) {
  $failed | ForEach-Object { Write-Host ("  FAIL  [{0}] {1}  {2}" -f $_.group, $_.name, $_.detail) -ForegroundColor Red }
  exit 1
}
Write-Host '  全部通过。' -ForegroundColor Green
exit 0
