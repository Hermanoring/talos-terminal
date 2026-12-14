# ============================================================
#  MARGIN CALL · TALOS —— 图标生成器（零外部依赖，只用 System.Drawing）
#
#  产物：
#    desktop/build/icon.ico               多尺寸 ICO（16/32/48/64/128/256，PNG 压缩条目）
#    android/.../mipmap-*/ic_launcher.png 传统启动图标 48/72/96/144/192
#    android/.../mipmap-*/ic_fg.png       自适应图标前景 108/162/216/324/432（透明底，图形缩到 66%）
#    app/assets/icon-512.png             512 母版，便于以后换皮
#
#  设计语汇与 assets/splash.svg 一致：黄（--mc-hazard #F2C024）轨道环 + 骨白（#E8E2D0）
#  六边形核心 + 红（#C8452F）轨道站，底色 --mc-bg #0B0B0A。
#
#  用法： powershell -ExecutionPolicy Bypass -File build\make-icons.ps1
# ============================================================
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root    = Split-Path -Parent $PSScriptRoot          # D:\EndfieldMC
$desktop = Join-Path $root 'desktop'
$android = Join-Path $root 'android'
$appAsst = Join-Path $root 'app\assets'

$BG      = [System.Drawing.ColorTranslator]::FromHtml('#0B0B0A')
$HAZARD  = [System.Drawing.ColorTranslator]::FromHtml('#F2C024')
$BONE    = [System.Drawing.ColorTranslator]::FromHtml('#E8E2D0')
$RED     = [System.Drawing.ColorTranslator]::FromHtml('#C8452F')
$STEEL   = [System.Drawing.ColorTranslator]::FromHtml('#2A2C26')

function New-Canvas([int]$size, [bool]$transparent) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    if (-not $transparent) { $g.Clear($BG) } else { $g.Clear([System.Drawing.Color]::Transparent) }
    return @{ bmp = $bmp; g = $g }
}

# 在 [0,1] 归一化坐标系里画图形；$k 是图形整体缩放系数（自适应图标前景用 0.66）
function Draw-Glyph($g, [double]$size, [double]$k) {
    $c  = $size / 2.0
    $u  = $size * $k                      # 归一化单位长度
    $ringR = $u * 0.30
    $lw    = [Math]::Max(1.0, $u * 0.030)

    # 1) 外围刻度（12 格，像轨道站点）
    $tickPen = New-Object System.Drawing.Pen($STEEL, [Math]::Max(1.0, $u * 0.020))
    for ($i = 0; $i -lt 24; $i++) {
        $a  = ($i * 15.0) * [Math]::PI / 180.0
        $r0 = $u * 0.395
        $r1 = if ($i % 2 -eq 0) { $u * 0.440 } else { $u * 0.420 }
        $x0 = $c + [Math]::Cos($a) * $r0; $y0 = $c + [Math]::Sin($a) * $r0
        $x1 = $c + [Math]::Cos($a) * $r1; $y1 = $c + [Math]::Sin($a) * $r1
        $g.DrawLine($tickPen, [float]$x0, [float]$y0, [float]$x1, [float]$y1)
    }
    $tickPen.Dispose()

    # 2) 轨道环
    $ringPen = New-Object System.Drawing.Pen($HAZARD, [float]$lw)
    $g.DrawEllipse($ringPen, [float]($c - $ringR), [float]($c - $ringR), [float]($ringR * 2), [float]($ringR * 2))
    $ringPen.Dispose()

    # 3) 环上的红色轨道站（左上 225°）
    $ang = 225.0 * [Math]::PI / 180.0
    $sx  = $c + [Math]::Cos($ang) * $ringR
    $sy  = $c + [Math]::Sin($ang) * $ringR
    $ss  = $u * 0.085
    $g.FillRectangle((New-Object System.Drawing.SolidBrush($RED)), [float]($sx - $ss / 2), [float]($sy - $ss / 2), [float]$ss, [float]$ss)

    # 4) 六边形核心（骨白环 + 内核）
    function Hex-Points([double]$cx, [double]$cy, [double]$r) {
        $pts = New-Object 'System.Drawing.PointF[]' 6
        for ($i = 0; $i -lt 6; $i++) {
            $a = (60.0 * $i) * [Math]::PI / 180.0
            $pts[$i] = New-Object System.Drawing.PointF([float]($cx + [Math]::Cos($a) * $r), [float]($cy + [Math]::Sin($a) * $r))
        }
        return $pts
    }
    $rOut = $u * 0.155
    $rIn  = $u * 0.083
    $out  = Hex-Points $c $c $rOut
    $in   = Hex-Points $c $c $rIn
    $brushBone = New-Object System.Drawing.SolidBrush($BONE)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddPolygon($out)
    $path.AddPolygon($in)          # 内多边形反向绕行 → 挖空
    $g.FillPath($brushBone, $path)
    $path.Dispose()
    $brushBone.Dispose()

    # 5) 核心中央一点黄（小，密度足够时可见）
    if ($size -ge 48) {
        $dotR = [Math]::Max(1.0, $u * 0.022)
        $g.FillEllipse((New-Object System.Drawing.SolidBrush($HAZARD)), [float]($c - $dotR), [float]($c - $dotR), [float]($dotR * 2), [float]($dotR * 2))
    }
}

function Render-Png([int]$size, [bool]$transparent, [double]$k, [string]$outPath) {
    $canvas = New-Canvas $size $transparent
    try {
        Draw-Glyph $canvas.g ([double]$size) $k
        $dir = Split-Path -Parent $outPath
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $canvas.bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $canvas.g.Dispose(); $canvas.bmp.Dispose()
    }
    Write-Host ("  png {0,-6} {1}" -f $size, (Split-Path -Leaf $outPath))
}

# ── 1) 512 母版 + Android mipmap ────────────────────────────────
Render-Png 512 $false 1.0 (Join-Path $appAsst 'icon-512.png')

# mipmap: 目录 -> 启动图标边长；自适应前景 108dp 对应 px
$densities = @(
    @{ dir = 'mipmap-mdpi';    launcher = 48;  fg = 108 },
    @{ dir = 'mipmap-hdpi';    launcher = 72;  fg = 162 },
    @{ dir = 'mipmap-xhdpi';   launcher = 96;  fg = 216 },
    @{ dir = 'mipmap-xxhdpi';  launcher = 144; fg = 324 },
    @{ dir = 'mipmap-xxxhdpi'; launcher = 192; fg = 432 }
)
if (Test-Path $android) {
    foreach ($d in $densities) {
        $dir = Join-Path $android ('app\src\main\res\' + $d.dir)
        Render-Png $d.launcher $false 1.0 (Join-Path $dir 'ic_launcher.png')
        # 自适应图标前景：108dp 画布、图形缩到 66%，透明底
        Render-Png $d.fg $true 0.66 (Join-Path $dir 'ic_fg.png')
    }
} else {
    Write-Host '  [skip] android/ 尚未创建，稍后重跑本脚本'
}

# ── 2) desktop/build/icon.ico（多尺寸，PNG 压缩条目）────────────
$sizes = @(16, 32, 48, 64, 128, 256)
$blobs = @()
foreach ($s in $sizes) {
    $canvas = New-Canvas $s $false
    try {
        Draw-Glyph $canvas.g ([double]$s) 1.0
        $ms = New-Object System.IO.MemoryStream
        $canvas.bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $blobs += , ($ms.ToArray())
        $ms.Dispose()
    } finally {
        $canvas.g.Dispose(); $canvas.bmp.Dispose()
    }
}

$iconDir = Join-Path $desktop 'build'
if (-not (Test-Path $iconDir)) { New-Item -ItemType Directory -Path $iconDir -Force | Out-Null }
$icoPath = Join-Path $iconDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
try {
    $bw.Write([UInt16]0)                 # reserved
    $bw.Write([UInt16]1)                 # type = icon
    $bw.Write([UInt16]$sizes.Count)      # count
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $s = $sizes[$i]
        $bw.Write([byte]$(if ($s -ge 256) { 0 } else { $s }))   # width  (0 = 256)
        $bw.Write([byte]$(if ($s -ge 256) { 0 } else { $s }))   # height
        $bw.Write([byte]0)               # colorCount
        $bw.Write([byte]0)               # reserved
        $bw.Write([UInt16]1)             # planes
        $bw.Write([UInt16]32)            # bitCount
        $bw.Write([UInt32]$blobs[$i].Length)
        $bw.Write([UInt32]$offset)
        $offset += $blobs[$i].Length
    }
    foreach ($b in $blobs) { $bw.Write($b) }
} finally {
    $bw.Dispose(); $fs.Dispose()
}
Write-Host ("  ico    {0} bytes -> {1}" -f (Get-Item $icoPath).Length, $icoPath)

Write-Host '图标生成完成。'
