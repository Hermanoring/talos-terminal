# 主题说明 · MARGIN CALL · TALOS（终末地工业终端皮肤）

版本 `0.1.0-exp` ／ 主题文件 `app/css/mc-theme.css`（单文件、零依赖、无 JS、无位图）
配套资产 `app/assets/splash.svg`（纯矢量启动屏）、`app/assets/cg/*.webp`（15 张 1600×900）

本文件是「怎么用这套皮肤」的唯一说明。契约色与契约类名以 `docs/endfield-arch.md` 为准；
该文件由 t2（架构）产出，落地前本文件即为事实标准，落地后若有出入以架构文档为准并回改 CSS。

---

## 0. 装配：一个 HTML 文件怎么接上

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <title>MARGIN CALL · TALOS</title>
  <link rel="stylesheet" href="css/mc-theme.css">
</head>
<body class="mc">
  <div class="mc-app">
    <!-- rail / top / main 三块，顺序与 grid-template-areas 对应 -->
  </div>
  <script src="js/terminal-fx.js" defer></script>
</body>
</html>
```

- 根类 `.mc` 挂在 `<body>`，直接子级必须是 `.mc-app`（CSS Grid 外壳）。
- 不要给 `.mc-app` 加 `display:flex`；`.mc-shell` 只是旧外壳的 flex 兜底，新页面别用。
- 主题不含任何页面逻辑；页面切换、状态、数据全部由 `app/js` 负责。

---

## 1. 色板

### 1.1 契约色（勿改值）

| 变量 | 值 | 用途 |
|---|---|---|
| `--mc-bg` | `#0b0b0a` | 画布底（暖炭黑，禁纯黑） |
| `--mc-bone` | `#e8e2d0` | 主文字 / 纸感 |
| `--mc-hazard` | `#f2c024` | 信号黄：强调、选中、警示 |
| `--mc-steel` | `#2a2c26` | 钢灰：结构面、次级面板 |
| `--mc-red` | `#c8452f` | 锈红：危险、亏损、拒绝 |
| `--mc-dim` | `#7d7a6a` | 减速字：标签、次级信息 |
| `--mc-line` | `#33352c` | 1px 缝线 |
| `--mc-cut` | `10px` | 切角基准 |

### 1.2 派生色（同色相族，深 → 浅）

| 变量 | 值 | 说明 |
|---|---|---|
| `--mc-ink` | `#070706` | 最深：遮罩、输入内胆、舞台底 |
| `--mc-panel` | `#111210` | 面板底（`.mc-card` 默认） |
| `--mc-panel-2` | `#16170f` | 次级面板 / 表头 / 票据底 |
| `--mc-panel-3` | `#1d1e16` | 悬浮、输入、键帽 |
| `--mc-steel-2` | `#3a3c33` | 缝线加强 / hover 描边 |
| `--mc-line-2` | `#474a3d` | 强调缝线：表格外框、卡片描边 |
| `--mc-bone-2` | `#cfc9b6` | 正文（比骨白低半档） |
| `--mc-dim-2` | `#9b9784` | 小字号辅助（比 `--mc-dim` 高对比） |
| `--mc-hazard-hi` | `#ffd94a` | 黄的亮部：hover / 发光 |
| `--mc-hazard-lo` | `#a3820f` | 黄的暗部：描边 / 次级强调 |
| `--mc-red-hi` | `#e4604a` | 红的亮部：文字可读性 |
| `--mc-red-lo` | `#8a2c1d` | 红的暗部 |
| `--mc-ok` | `#7d8f5e` | 苔绿：通过 / 盈利（低饱和，非荧光） |
| `--mc-ok-hi` | `#9db47a` | 绿的亮部 |
| `--mc-cool` | `#6f8f96` | 冷钢蓝：情报 / 链路，极少量 |
| `--mc-paper` | `#ded7c2` | 票据纸色（仅 `.mc-ticket--paper`） |

### 1.3 涨跌语义

```css
--mc-up:   var(--mc-red);   /* 国内习惯：红涨 */
--mc-dn:   var(--mc-ok);    /* 绿跌 */
--mc-flat: var(--mc-dim);
```

要切成国际配色（绿涨红跌），只在页面或 `body` 上覆盖这三个变量即可，无需改组件：

```css
body.mc.intl { --mc-up: var(--mc-ok); --mc-up-hi: var(--mc-ok-hi);
               --mc-dn: var(--mc-red); --mc-dn-hi: var(--mc-red-hi); }
```

### 1.4 半透明派生（组件内禁止写死 rgba）

`--mc-hazard-a04/a07/a12/a22/a40` · `--mc-bone-a06/a10/a14` ·
`--mc-red-a10/a40` · `--mc-ok-a10/a40` · `--mc-line-a55` · `--mc-ink-a82`

### 1.5 颜色使用纪律

1. 黄色是**信号**不是装饰：一屏内黄色面积不超过 ~8%。
2. 一屏只有一个「主黄块」（选中态或主按钮），其余用描边/细条。
3. 红只给危险与亏损；绿只给通过；冷蓝只给链路/情报，且面积最小。
4. 禁：赛博紫、糖果色、霓虹渐变、彩虹描边。

---

## 2. 刻度

### 2.1 字号（px，终端读数优先）

| 变量 | 值 | 用途 |
|---|---|---|
| `--mc-fs-9` | 9px | 角标 / 徽标数字 |
| `--mc-fs-10` | 10px | 全大写字距标签（rail 标签、stat label） |
| `--mc-fs-11` | 11px | 辅助说明 / 表格头 |
| `--mc-fs-12` | 12px | 表体 / 按钮 / 正文小 |
| `--mc-fs-13` | 13px | 正文基准（`body` 默认） |
| `--mc-fs-15` | 15px | 卡片标题 / 强调 |
| `--mc-fs-17` | 17px | 页面标题 |
| `--mc-fs-20` | 20px | KPI 大数 |
| `--mc-fs-24` | 24px | 区块主数（票据金额） |
| `--mc-fs-30` | 30px | 行情大字价 |
| `--mc-fs-40` | 40px | 启动屏 / 极少数巨数 |

行高：`--mc-lh-tight: 1.18` · `--mc-lh-snug: 1.4` · `--mc-lh: 1.6`
字距：`--mc-ls-tight: .02em` · `--mc-ls: .08em` · `--mc-ls-wide: .16em` · `--mc-ls-xwide: .28em`
（大写字距标签用 `.mc-ls-wide` 对应的 `letter-spacing`；中文正文一律 `--mc-ls-tight` 或不加。）

### 2.2 间距（4 的倍数 + 2 收口）

`--mc-sp-1: 2` · `--mc-sp-2: 4` · `--mc-sp-3: 8` · `--mc-sp-4: 12` · `--mc-sp-5: 16` ·
`--mc-sp-6: 20` · `--mc-sp-7: 24` · `--mc-sp-8: 32` · `--mc-sp-9: 40` · `--mc-sp-10: 56`（px）

### 2.3 切角

`--mc-cut: 10px`（基准）· `--mc-cut-sm: 6px`（小件）· `--mc-cut-lg: 16px`（大件）
· `--mc-cut-pill: 999px`（**仅**状态灯/圆点；全局保持直角）

### 2.4 骨架尺寸

| 变量 | 值 | 说明 |
|---|---|---|
| `--mc-rail-w` | 84px | 侧栏宽（≤900px 折叠为底部条） |
| `--mc-top-h` | 48px | 顶栏高 |
| `--mc-rail-h-mobile` | 56px | 移动端底栏高 |
| `--mc-page-pad` | 16px | 页面内边距 |
| `--mc-gap` | 12px | 区块间距 |
| `--mc-side-w` | 320px | 分栏侧栏宽 |
| `--mc-bw` | 1px | 统一描边宽 |

动效：`--mc-dur-1: 120ms` … `--mc-dur-6: 2.4s`；缓动 `--mc-ease` / `--mc-ease-out` / `--mc-ease-in-out`。
层级：`--mc-z-rail: 20` · `top: 30` · `sticky: 40` · `scrim: 90` · `dialog: 100` · `toast: 110` · `fx: 9000`。

---

## 3. 布局骨架

```
.mc-app        grid 84px | 1fr  ×  48px | 1fr
               areas:  "rail top" / "rail main"
.mc-rail       侧栏（grid-area: rail）
.mc-top        顶栏（grid-area: top）
.mc-main       内容区（grid-area: main，overflow: hidden）
.mc-page       页面（在 .mc-main 内，height:100%，纵向滚动，默认 display:none）
.mc-page.on    当前页（.is-on 亦可）
```

```html
<div class="mc-app">
  <aside class="mc-rail">…</aside>
  <header class="mc-top">…</header>
  <main class="mc-main">
    <section class="mc-page on">…</section>
    <section class="mc-page">…</section>
  </main>
</div>
```

`.mc-page` 的直接子级自动获得 12px 竖向间距（`.mc-page > * + *`），页面里不用写 flex 列。

---

## 4. 组件用法（可直接复制）

### 4.1 侧栏 rail

```html
<aside class="mc-rail">
  <div class="mc-rail__brand">
    <span class="mc-rail__mark"></span>          <!-- 黄三角标（纯 CSS） -->
    <span class="mc-rail__name">TALOS-II</span>  <!-- 竖排小字，可省 -->
  </div>

  <nav class="mc-rail__nav">
    <button class="mc-rail__btn on" type="button">
      <span class="mc-rail__ico">▤</span>        <!-- 或内联 <svg>，两种都支持 -->
      <span class="mc-rail__label">交易台</span>
      <span class="mc-rail__badge">3</span>      <!-- 可选：红点数字 -->
    </button>
    <button class="mc-rail__btn" type="button">
      <span class="mc-rail__ico">◈</span><span class="mc-rail__label">订单簿</span>
    </button>
  </nav>

  <div class="mc-rail__spacer"></div>
  <div class="mc-rail__ft">D12<br><span class="mc-rail__ver">0.1.0-EXP</span></div>
</aside>
```

- 选中态：`.on`（黄底黑字 + 左缘断线）。**一屏只允许一个 `.on`。**
- 图标位固定 17×17，文本字形与 `<svg>` 都居中；用 `<svg>` 时保证 `viewBox` 存在。

### 4.2 顶栏 top / 统计 stat

```html
<header class="mc-top">
  <div class="mc-top__title"><b>MARGIN CALL</b><span>TALOS-II</span></div>
  <div class="mc-top__crumbs">轨道终端 <i>/</i> 交易台 <i>/</i> D12</div>
  <div class="mc-top__spacer"></div>

  <div class="mc-stat"><span class="mc-stat__l">净值</span><b>48,200.00</b></div>
  <div class="mc-stat mc-stat--up"><span class="mc-stat__l">当日</span><b>+2.84<em>%</em></b></div>
  <div class="mc-stat mc-stat--hot"><span class="mc-stat__l">保证金</span><b>61.4<em>%</em></b></div>

  <div class="mc-top__seg">                    <!-- 紧凑开关组 -->
    <button class="on" type="button">1×</button>
    <button type="button">2×</button>
  </div>

  <div class="mc-top__acts">
    <span class="tbx-hud"><i class="tbx-lamp" data-state="run"></i>RUN</span>
    <span class="mc-tag mc-tag--hazard">0.1.0-EXP</span>
  </div>
</header>
```

- `.mc-stat` 变体：`--up`（红）/ `--dn`（绿）/ `--hot`（黄）/ `--dim`（次级）。
- `b` 内 `<em>` 把单位染成黄色；数值一律等宽数字（CSS 已开 `tabular-nums`）。
- 每个 `.mc-stat` 自带左侧 1px 竖线，第一个自动去掉。

### 4.3 页面头 page__hd

```html
<div class="mc-page__hd">
  <h2>交易台</h2>
  <span class="mc-sub">DESK-01 / 结算窗口 06:41:12</span>
  <span class="mc-spacer"></span>
  <div class="mc-page__acts">
    <button class="mc-btn mc-btn--sm" type="button">刷新</button>
    <button class="mc-btn mc-btn--sm mc-btn--primary" type="button">下一回合</button>
  </div>
</div>
```

`h1/h2` 前自动生成 6×6 黄方块（终末地式编号锚点），不用手写。
`.mc-page__hd` 是 sticky 的（`--mc-z-sticky`），滚动时贴顶。

### 4.4 警示带 hazard-band

```html
<!-- 纯斜纹条（默认 8px）-->
<div class="mc-hazard-band"></div>
<!-- 带文字：黑底黄字（22px 高，左端自动接一段斜纹小旗）-->
<div class="mc-hazard-band mc-hazard-band--label"><span>保证金预警 · MAINTENANCE MARGIN 78%</span></div>
```

变体：`--thin`(4px) `--wide`(12px) `--soft`(半透明) `--red`(红黑) `--v`(竖向 6px，给票据/侧栏边)。
语义：黄 = 提醒，红 = 告警；同屏最多一条，放在页面头下方或卡片顶部。

### 4.5 卡片 card

```html
<section class="mc-card">
  <div class="mc-card__hd">
    <b>账户</b>
    <span class="mc-spacer"></span>
    <span class="mc-hd-act">ACCT-7719</span>
  </div>

  <div class="mc-meter-row">
    <span class="mc-meter-row__l">保证金占用</span>
    <span class="mc-meter-row__v">61.4%</span>
    <div class="mc-meter is-warn"><i style="--mc-v:61.4%"></i></div>
  </div>

  <div class="mc-ticket__row"><span class="mc-ticket__k">可用</span><span class="mc-ticket__v">12,480.00</span></div>

  <div class="mc-card__ft">
    <button class="mc-btn mc-btn--sm mc-btn--primary" type="button">入金</button>
    <button class="mc-btn mc-btn--sm" type="button">出金</button>
  </div>
</section>
```

- 切角：默认 10px（左上 + 右下）。真 1px 描边由 `::before` 的 mask 挖空实现。
- 改局部描边色：`style="--mc-edge: var(--mc-red)"`；改切角：`style="--mc-cut-local: 16px"`。
- 变体：`--flat` `--big` `--tight` `--ink` `--steel` `--cut-lg` `--nocut` `--hot` `--warn` `--ok` `--focus` `--bar-left`（左缘 3px 强调条，可叠 `.is-warn` / `.is-ok`）。
- 卡内纵向节奏：`.mc-card > * + *` 自动补 12px（与 `__hd` / `__ft` 自带外边距折叠，不会加倍）。**不要再手写 `margin-top`。**
- 右上角编号贴：`.mc-card__no`（绝对定位，`001` / 合约号）。

### 4.6 KPI 条

```html
<div class="mc-kpi-strip">
  <div class="mc-kpi"><span class="mc-kpi__l">可用余额</span><span class="mc-kpi__v">12,480<small>CR</small></span><span class="mc-kpi__d">+320.00</span></div>
  <div class="mc-kpi mc-kpi--hot"><span class="mc-kpi__l">维持率</span><span class="mc-kpi__v">78<small>%</small></span><span class="mc-kpi__d">警戒 75%</span></div>
  <div class="mc-kpi mc-kpi--alert"><span class="mc-kpi__l">追缴</span><span class="mc-kpi__v">4,280</span><span class="mc-kpi__d">06:41:12 截止</span></div>
</div>
```

`--hot/--up/--dn/--dim` 改数值色；`--alert` 加 2px 顶部红条。≤900px 自动折成 2 列。

### 4.7 表格 tbl

```html
<div class="mc-tbl-wrap">          <!-- 外框 + 横向滚动；--scroll 限量纵向滚动 -->
  <table class="mc-tbl mc-tbl--zebra">
    <thead><tr><th>标的</th><th>方向</th><th align="right">价格</th><th align="right">数量</th><th>状态</th></tr></thead>
    <tbody>
      <tr data-sel="1">
        <td class="mc-code">TALOS-ORE</td>
        <td class="mc-up">买</td>
        <td align="right" class="mc-n">134.18</td>
        <td align="right" class="mc-n">120</td>
        <td><span class="mc-tag mc-tag--ok">已成交</span></td>
      </tr>
    </tbody>
  </table>
</div>
```

- 数值列：`td.mc-n` / `align="right"`（等宽 + 右对齐）。
- 代码列：`.mc-code`（等宽 + 骨白）。
- 选中行：`tr.on` 或 `tr[data-sel="1"]`（左缘黄线）。变灰：`tr.is-dim`；失效：`tr.is-off`。
- 变体：`--zebra` `--dense` `--full`；`caption` 默认贴底，做数据来源注。

### 4.8 票据 ticket

```html
<div class="mc-ticket mc-ticket--buy">
  <div class="mc-ticket__hd">保证金追缴<span class="mc-ticket__no">#MC-000412</span></div>
  <div class="mc-ticket__row"><span class="mc-ticket__k">申报日</span><span class="mc-ticket__v">D12</span></div>
  <div class="mc-ticket__row"><span class="mc-ticket__k">标的</span><span class="mc-ticket__v">TALOS-ORE</span></div>
  <span class="mc-ticket__big">4,280.00</span>
  <div class="mc-ticket__cut"></div>            <!-- 虚线撕口 + 两端半圆缺口 -->
  <div class="mc-ticket__row"><span class="mc-ticket__k">截止</span><span class="mc-ticket__v">06:41:12</span></div>
  <div class="mc-ticket__ft"><button class="mc-btn mc-btn--sm mc-btn--primary" type="button">确认划转</button></div>
  <div class="mc-ticket__stamp">PENDING</div>    <!-- 红色盖章，旋转 -7° -->
</div>
```

左缘语义条：默认黄（中性），`--buy` 红，`--sell` 绿，`--void` 灰 + 55% 透明；
`--paper` 纸色版（打印/结算单用），此时 `__stamp` 自动切 multiply 混合。

### 4.9 标签 tag

```html
<span class="mc-tag">默认（钢灰）</span>
<span class="mc-tag mc-tag--hazard">3× 杠杆</span>
<span class="mc-tag mc-tag--red">HIGH</span>
<span class="mc-tag mc-tag--ok">已成交</span>
<span class="mc-tag mc-tag--cool">链路</span>
<span class="mc-tag mc-tag--solid">实心</span>
<span class="mc-tag mc-tag--lg">大字</span>
<span class="mc-tag"><i class="mc-tag__dot"></i>带灯</span>
```

### 4.10 计量条 meter

```html
<div class="mc-meter"><i style="--mc-v:24%"></i></div>                 <!-- 默认黄 -->
<div class="mc-meter is-bad"><i style="--mc-v:78%"></i></div>          <!-- 红 -->
<div class="mc-meter is-ok mc-meter--tall"><i style="--mc-v:92%"></i></div>
<div class="mc-meter mc-meter--seg"><i style="--mc-v:72%"></i></div>   <!-- 十格刻线 -->
```

**宽度只由 `--mc-v` 驱动**（JS 只改这一个自定义属性，别去改 `width`）。
变体：`--tall`(10px) `--thin`(3px 无边框)；颜色类：`.is-ok` `.is-warn` `.is-bad` `.is-cool`。
带标题的写法用 `.mc-meter-row`（`__l` + `__v`，条自动换行占满整行）。

### 4.11 日志 log

```html
<div class="mc-log">
  <div class="mc-log__ln"><span class="mc-log__t">00:01</span><span class="mc-log__p">SYS</span><span class="mc-log__tx">BOOT SEQUENCE OK</span></div>
  <div class="mc-log__ln"><span class="mc-log__t">00:09</span><span class="mc-log__p">RSK</span><span class="mc-log__tx">MARGIN 78% &gt; 75% · WARN</span></div>
</div>
```

三列：时间 / 来源 / 正文；正文里的 `<b>`、`.mc-hazard-txt`、`.mc-red-txt` 可用于高亮。

### 4.12 按钮 / 表单 / 分段 / 开关

```html
<button class="mc-btn" type="button">次要</button>
<button class="mc-btn mc-btn--primary" type="button">主行动</button>
<button class="mc-btn mc-btn--ghost" type="button">幽灵</button>
<button class="mc-btn mc-btn--danger" type="button">危险</button>
<button class="mc-btn mc-btn--buy" type="button">买入</button>
<button class="mc-btn mc-btn--sell" type="button">卖出</button>
<button class="mc-btn mc-btn--sm" type="button">小</button>
<button class="mc-btn mc-btn--block" type="button">通栏</button>
<button class="mc-btn" type="button" disabled>禁用</button>

<div class="mc-field">
  <label class="mc-field__l" for="qty">数量</label>
  <input class="mc-input" id="qty" type="text" inputmode="numeric" value="120">
  <span class="mc-field__hint">最小 10 · 步长 10</span>
</div>

<select class="mc-select"><option>TALOS-ORE</option></select>
<textarea class="mc-textarea" rows="3"></textarea>

<div class="mc-seg"><button class="mc-seg__btn on" type="button">全部</button><button class="mc-seg__btn" type="button">持仓</button></div>
<nav class="mc-tabs"><button class="mc-tabs__btn on" type="button">行情</button><button class="mc-tabs__btn" type="button">成交</button></nav>

<label class="mc-switch"><input type="checkbox" checked><span>动效</span></label>
<label class="mc-check"><input type="checkbox" checked><span>我已知悉风险</span></label>
```

输入框有切角 + 聚焦黄描边 + `is-bad` / `is-ok` 校验态；`--bare` 变体用于表格内联编辑。

### 4.13 对话框 / 轻提示 / 空态 / 键帽

```html
<div class="mc-scrim on">                      <!-- 无 .on 时为 display:none -->
  <div class="mc-dialog">
    <div class="mc-dialog__hd">确认划转<button class="mc-dialog__x" type="button">×</button></div>
    <div class="mc-dialog__bd">将从可用余额划出 <b class="mc-hazard-txt">4,280.00</b>。</div>
    <div class="mc-dialog__ft">
      <span class="mc-spacer"></span>
      <button class="mc-btn mc-btn--sm" type="button">取消</button>
      <button class="mc-btn mc-btn--sm mc-btn--primary" type="button">确认</button>
    </div>
  </div>
</div>

<div class="mc-toast mc-toast--ok">已提交</div>   <!-- --ok / --bad / --dim -->
<div class="mc-empty"><b>暂无挂单</b><span>下一次撮合后刷新</span></div>
<kbd class="mc-kbd">Ctrl</kbd><kbd class="mc-kbd">K</kbd>
```

`--narrow` / `--wide` 控宽；`.mc-toast` 由 JS 控制出现与移除。

### 4.14 CG 舞台

```html
<!-- 单图展示（16:9 锁定，自动 cover 裁切 + 压暗 + 颗粒）-->
<div class="mc-cg mc-cg--frame">
  <img src="assets/cg/act1-open.webp" alt="第一幕开场">
  <span class="mc-cg__no">A1-01</span>
  <div class="mc-cg__cap"><b>第一幕</b><span>抵达塔罗斯轨道站 · ARRIVAL</span></div>
</div>

<!-- 剧情舞台：满幅 CG + 底部字幕板 -->
<section class="mc-stage">
  <div class="mc-stage__bg"><img src="assets/cg/act2-open.webp" alt=""></div>
  <div class="mc-stage__panel">
    <div class="mc-stage__ch">CH.02 · 结算室</div>
    <h3 class="mc-stage__title">追加保证金</h3>
    <p class="mc-stage__txt">…台词…</p>
    <div class="mc-stage__choices">
      <button class="mc-stage__choice" type="button">接受追缴 <small>现金 -4,280</small></button>
      <button class="mc-stage__choice" type="button">部分平仓 <small>敞口 -32%</small></button>
    </div>
  </div>
</section>
```

`.mc-cg` 用 `aspect-ratio:16/9` + `object-fit:cover`，任何宽度都不变形；
`--plain` 只留底边渐隐（纯展示），`--frame` 加四角黄刻线。

### 4.15 启动屏

```html
<!-- A. 贴片：一张图铺满 16:9 区域 -->
<div class="mc-splash"><img src="assets/splash.svg" alt="MARGIN CALL · TALOS"></div>

<!-- B. 全屏启动覆盖层：结束时加 .is-done -->
<div class="mc-boot">
  <div class="mc-boot__art"></div>              <!-- 背景已指向 assets/splash.svg -->
  <div class="mc-boot__pct">INITIALIZING 88%</div>
  <div class="mc-boot__bar"><i></i></div>
</div>
```

`.mc-boot` 是 `position:fixed; inset:0; pointer-events:none`，`z-index:9998`；
`.is-done` 直接 `display:none`。进度条动画 `mc-boot-bar` 固定 2.2s，纯 CSS。

---

## 5. 状态与语义类

| 类别 | 写法 | 说明 |
|---|---|---|
| 选中（导航/页签/分段/页面） | `.on`（页面亦接受 `.is-on`） | 黄底黑字 |
| 行情方向 | `.mc-up` / `.mc-dn` / `.mc-flat` | 自动加 ▲/▼；要纯文字加 `.mc-arrow-off` |
| 报价闪烁 | `.mc-flash-up` / `.mc-flash-dn` | 一次性动画，播放后由 JS 移除 |
| 校验 | `.is-bad` / `.is-ok` | 输入框、计量条 |
| 表格行 | `tr.on` / `tr[data-sel="1"]` / `tr.is-dim` / `tr.is-off` | 选中 / 次级 / 失效 |
| 状态灯 | `.mc-dot--run/--warn/--hot/--pass/--off`、`.mc-dot--square` | 圆点，`--square` 变方 |
| 卡状态 | `--hot` `--warn` `--ok` `--focus` + `--bar-left` | 描边色 + 左缘条 |
| 禁用 | `[disabled]` / `aria-disabled="true"` | 自动降透明 + 禁止 hover |

---

## 6. `terminal-fx.js` 兼容层（不改脚本，只换皮）

`app/js/terminal-fx.js` 只做两件事：切换 `body` 类、往既有 DOM 上打标记。CSS 侧已完全对接：

| 脚本行为 | CSS 承载点 |
|---|---|
| `body.tbx-on-rain` | `html:has(body.tbx-on-rain)::before` 画雨幕（非位图，纯渐变动画） |
| `body.tbx-on-crt` | `html:has(body.tbx-on-crt)::after` 画 CRT 扫描/弧光 |
| `body.tbx-motion-off` | `§17` 冻结全部 `tbx-*` 动画与过渡 |
| `.tbx-fx[data-on]` 开关按钮 | 已换皮为终末地小方块 |
| `.tbx-lamp[data-state]` | run/warn/hot/pass/off 五态配色 |
| `.tbx-board` / `__k` / `__n` / `__mid` / `__sub` | 行情条重绘为「标的 / 大价 / 涨跌 / 副行」四行格 |
| `.tbx-dir[data-dir]` | up 红 / down 绿 / flat 灰 |
| `#tbx-rate` / `#tbx-rv` `#tbx-rq` `#tbx-rc` | 报价板加切角与黄描边 |
| `.tbx-dot > canvas#tbx-dotcv` | 迷你走势图容器加内胆与网格底 |
| `.tbx-table` / `.tbx-stagger tbody tr` | 与 `.mc-tbl` 同款行高与描边 |
| `.tbx-seal.on` | 盖章落纸动画 |
| `.tbx-cmdk` 系列 | 命令面板：`.mc-dialog` 同一套骨架 |
| `.tbx-toast[data-kind]` | good/bad 两态映射到 `--mc-ok` / `--mc-red` |

> 注意：脚本**不创建**任何 `.tbx-fx-layer` 元素，所以雨幕/CRT 只能挂在 `html::before/::after` 上
> （Chromium 111+ 支持 `:has()`；老内核走 `.tbx-fx-layer` 回退分支，页面若需要可自行加一个空 div）。

---

## 7. 资产

### 7.1 CG（15 张，1600×900 / 16:9）

来源：`D:\Baker\web\assets\story2\cg` → 已逐字节（MD5）复制到 `app/assets/cg/`，含 `manifest.json`。

| 幕 | 开场 | 回合 | 收尾 |
|---|---|---|---|
| 第一幕 | `act1-open.webp` | `act1-turn.webp` | `act1-close.webp` |
| 第二幕 | `act2-open.webp` | `act2-turn.webp` | `act2-close.webp` |
| 第三幕 | `act3-open.webp` | `act3-turn.webp` | `act3-close.webp` |
| 第四幕 | `act4-open.webp` | `act4-turn.webp` | `act4-close.webp` |
| 第五幕 | `act5-open.webp` | `act5-turn.webp` | `act5-close.webp` |

用法：一律 `object-fit: cover` + 5% 安全区（原始构图在边缘留了余量），配 `.mc-cg` 或 `.mc-stage__bg`。
色温约定（来自 story2 美术指南）：1–2 幕黄褐、3 幕青黑、4 幕冷蓝、5 幕暖金——不要把不同幕混在一屏。

### 7.2 启动屏 `app/assets/splash.svg`

- `viewBox="0 0 1600 900"`，纯矢量、零外链、无脚本，约 16 KB。
- 构成：TALOS-II 轨道环（刻度圈 / 游标圈 / 站点 / 六边形核心 / 双倾斜椭圆环）、
  `MARGIN CALL` 主标 + `终末地 · 轨道交易所` 副标、`0.1.0-EXP` 黄标签、上下黑黄警示条、
  工程网格、底部刻度尺、四角套准标记、行情折线。
- 内联 `<style>` 里只有两个动画（`mcDash` 游标流动、`mcPulse` 呼吸），
  在 `prefers-reduced-motion: reduce` 下自动停用；作为 `background-image` 引用时动画不跑，静态构图依然完整。
- 三种用法：`.mc-boot__art` 背景（已内置路径）、`.mc-splash > img`、或任意 `<img src=".../splash.svg">`。

---

## 8. 响应式断点

| 断点 | 变化 |
|---|---|
| ≤1280px | 侧栏保持 84px，卡片内边距与 KPI 字号微收 |
| ≤1100px | `.mc-split` 折成单列；侧栏收窄为图标 + 更小标签 |
| ≤900px | **rail 折到底部**（高 56px，五等分横排、图标在上文字在下）；`.mc-kpi-strip` 折 2 列；顶栏隐藏面包屑 |
| ≤640px | 页面内边距 12px；KPI 折 1 列；表格切 `.mc-tbl--dense` 观感；按钮通栏 |

底部 rail 用的是同一个 `.mc-rail` 结构，不需要额外标记（CSS 改 `grid-template-areas` 即可），
所以 **HTML 只有一套**，桌面/移动/安卓 WebView 共用。

---

## 9. 降级

1. **`prefers-reduced-motion: reduce`**：所有动画/过渡压到 `.001ms`，扫描光束、颗粒、
   舞台呼吸、雨幕、CRT 全部 `animation: none`，`scroll-behavior: auto`。
2. **手动关动效**：`body.mc-motion-off`（主题自己的开关）与 `body.tbx-motion-off`
   （终端脚本的开关）任一存在都会冻结，交错行恢复 `opacity:1; transform:none`。
3. **`forced-colors: active`**：切角卡、对话框、票据改用系统色描边，保留结构、放弃纹理。
4. **无 `:has()` 的内核**：雨幕/CRT 不生效（内容不受影响），可选加 `.tbx-fx-layer` 回退。

---

## 10. 与架构契约的对齐状态

- 关节色 8 个（`--mc-bg/bone/hazard/steel/red/dim/line/cut`）与本文件 §1.1 完全一致，
  它们是**契约色**，只能改值之外的派生，不能改名。
- 契约类名 `.mc-rail` `.mc-rail__btn` `.mc-top` `.mc-stat` `.mc-page` `.mc-card` `.mc-card__hd`
  `.mc-tbl` `.mc-ticket` `.mc-tag` `.mc-meter` `.mc-hazard-band` 全部就位，且每个都有明确的父子结构（见 §4）。
- `docs/endfield-arch.md` 尚未产出（t2 未完成）。若其中出现本节之外的类名或命名风格，
  处理顺序为：**架构文档优先 → 本文件回改 → CSS 增补别名**，不要私自发明第三套命名。

---

## 11. 验证记录（本版实测）

| 项 | 方法 | 结果 |
|---|---|---|
| CG 资产 | 16 文件逐个 MD5 对比 `D:\Baker\web\assets\story2\cg` | 全部一致（15 webp + manifest.json） |
| CSS 语法 | 括号配平（618 对）+ 浏览器实际解析 | 通过 |
| 桌面渲染 | Edge headless 1600×1100 截图（rail/top/page/kpi/card/tbl/ticket/log/cg 全组件） | 通过 |
| 移动渲染 | Edge headless 860×1200 截图（rail 沉底、KPI 两列、卡片单列） | 通过 |
| splash.svg | `[xml]` 装载校验 + 1600×900 直接渲染 | 结构合法，构图完整 |
| 动效降级 | 检查 `@media (prefers-reduced-motion)` 与 `body.mc-motion-off` 覆盖面 | 覆盖全部常驻动画 |

截图不入库（`%TEMP%` 临时目录），如需复现：浏览器打开任一页面，缩放到 1600×1100 与 860×1200 各截一张。

---

## 12. 架构缺口补齐（追加单：tooltip / 打印 / toast 堆栈）

三块均为**新增选择器**，位于 `mc-theme.css` §19（文件末尾），不回改既有规则。
旧行为全部保留：单条 `.mc-toast` 仍是 fixed 居中，`.mc-card` 仍是切角卡。

### 12.1 读数浮层 `.mc-tip`

任何 `position: relative` 容器都可以放；推荐给锚点加 `.mc-has-tip`（自带 `position: relative`）。

```html
<div class="mc-stat mc-has-tip" tabindex="0">
  <span class="mc-stat__l">维持率</span>
  <b>78<em>%</em></b>
  <span class="mc-tip mc-tip--up" role="tooltip">
    <span class="mc-tip__k">maintenance margin</span>
    <span class="mc-tip__v">78.0% · 警戒线 75%</span>
    <span class="mc-tip__v mc-hazard-txt">+3.0 pct 高于警戒</span>
  </span>
</div>
```

| 项 | 值 / 行为 |
|---|---|
| 定位 | `position:absolute`，默认在锚点下方 9px；父级 `:hover` / `:focus-within` 或 `.mc-tip--on` 触发 |
| 尺寸 | `min-width:140px`、`max-width:260px`（`--wide` 提到 200px） |
| 外观 | 底 `--mc-panel-3`（#1d1e16 回退）、描边 1px `--mc-line-2`、外投影 `0 8px 22px rgba(0,0,0,.55)`、切角按 `--mc-cut`（左上 + 右下斜切）、字号 11px、内距 6px 8px |
| 指针 | `pointer-events:none`，不挡下面的点击 |
| 方向 | 默认向下；`.mc-tip--up` 向上、`.mc-tip--right` 右对齐；小三角跟随方向贴角 |
| 内部排版 | `.mc-tip__k`（10px 灰大写标签）、`.mc-tip__v`（12px 等宽数字）、`.mc-tip__v.mc-hazard-txt`（黄） |
| 触屏 | `@media (hover: none)` 下 hover 不触发，只有 `.mc-tip--on` 显示，宽度限制在视口内 |
| 实现要点 | 底板画在 `::before` 上（带 `clip-path` 切角），小三角在 `::after` 上 —— 若切角直接加在 `.mc-tip` 上，`clip-path` 会把三角一起裁掉 |
| 裁切容器 | `.mc-kpi-strip`（`overflow:hidden`）、`.mc-card`（`clip-path` 切角）会吃掉浮层。给这类容器加 `.mc-tip-host`（`overflow:visible` + `clip-path:none`）即可露出浮层 |
| 顶栏内 | `.mc-top` 自带 `z-index:30` 层叠上下文，会被 sticky 的 `.mc-page__hd`（40）盖住：有浮层时主题自动把顶栏抬到 `--mc-z-sticky + 1`。顶栏只有 48px，向上弹会跑出视口，因此 `.mc-top` 内的 `--up` 会被强制改回向下并翻转三角 —— 顶栏里请直接用默认向下 |
| 纸面 | 打印态浮层一律 `display:none`：纸上没有 hover，且它的底板会印成一块黑 |

### 12.2 打印 `@media print`

目标：`window.print()` / 另存 PDF 得到**白纸黑字**的正式单据，而不是黑屏截图。

| 处理 | 细节 |
|---|---|
| 隐藏 | `.mc-rail` `.mc-top` `.mc-hazard-band` `.mc-toast-stack` `.mc-toast` `.mc-scrim` `.mc-boot`，以及颗粒/扫描/网格/等高线纹理层与 `body::before/::after` |
| 骨架 | `.mc-app` / `.mc-main` 改为 `display:block`、`height:auto`；`.mc-page` 全部展开（不再只显示 `.on`），`page-break-after: always`，最后一页不加 |
| 面板 | 去底色、去阴影、去 `clip-path`、去 `::before/::after` 装饰；`.mc-card` 改 1px 灰描边 + `8pt 10pt` 内距 |
| 文字 | 一律 `#111`；`.mc-dim/__l/__k/th/caption` 用 `#555`；涨跌改深红 `#a01a0a` / 深绿 `#0d5a2a`，并保留 ▲▼（不靠颜色单通道） |
| 表格 | `.mc-tbl` 与 `.mc-tbl-wrap` 1px **实线**外框，表头 1px 黑下框，行隔线 1px `#bbb`，斑马纹取消 |
| 计量条 | 描边框 + 实心深条（`#333`），不依赖黄色语义 |
| 分页 | `.mc-card` / `.mc-ticket` / `.mc-log` / `tr` 加 `break-inside: avoid` |
| **色彩方案** | `html { color-scheme: light !important }`。站点 `<meta name="color-scheme" content="dark">` 会让 Chromium 把**纸张画布**按深色主题刷成近黑，页面顶部/两侧出现黑边（实测色值 `#121212`，且不受任何元素 `background` 影响）。掰回 light 才是纯白纸 |
| 浮层 | `.mc-tip` 及其 `::before/::after` 全部隐藏；`.mc-app` / `.mc-main` / `.mc-page` / `.mc-rail` / `.mc-top` 背景补白；选中行去底色与左黄条 |

> 打印时若页面用了 `body.mc` 之外的深色容器，记得给那个容器也补一条 `background:#fff !important`；
> 本主题自己的容器已全部覆盖。
> 截图验证走的是 Chromium 的 print 媒体：`msedge --headless --print-to-pdf`，再把 PDF 首页转 PNG 看实际排布。

### 12.3 toast 堆栈 `.mc-toast-stack`

```html
<div class="mc-toast-stack">
  <div class="mc-toast mc-toast--ok">已提交 · 成交回报 #MC-000412</div>
  <div class="mc-toast">行情延迟 620ms</div>
  <div class="mc-toast mc-toast--bad">保证金率 78% 超过警戒线</div>
</div>
```

| 项 | 值 |
|---|---|
| 容器 | `position:fixed; top:56px; right:16px; z-index:70`（介于 sticky 40 与 scrim 90 之间） |
| 排布 | `display:flex; flex-direction:column; gap:8px`，新 toast 追加到末尾即向下堆叠，互不覆盖 |
| 指针 | 容器 `pointer-events:none`，单条 `.mc-toast` 恢复 `auto`（可点关闭） |
| 单条 | `position:static`、`max-width:100%`、`animation: mc-toast-in 180ms both` |
| 上限 | 第 4 条起 `opacity:.55`（视觉降级，DOM 不删） |
| 旧行为 | 不放进 `.mc-toast-stack` 的 `.mc-toast` 仍是 fixed 居中，无需改动老代码 |

> 附带修掉一处悬空引用：原 `.mc-toast` 写了 `animation: mc-toast-in ...`，但主题里从未定义
> `@keyframes mc-toast-in`（只有响应式用的 `mc-toast-in-flat`）。§19.2 已补上
> `mc-toast-in`（`translateY(-6px)` → `0`），老的单条 toast 现在也真的有入场动画了。

### 12.4 本节验证（8848 实机回归）

| 项 | 方法 | 结果 |
|---|---|---|
| CSS 语法 | 括号配平 + 浏览器解析 | **691 / 691** 配平，无解析错误；文件 109,553 B |
| tooltip 基本形态 | 1600×1150 截图：`.mc-card` 内三个 `.mc-stat`，分别挂向下 `.mc-tip--on`、向上 `.mc-tip--up.mc-tip--wide.mc-tip--on`、hover 态 | 底板切角、投影、三角朝向、11/12px 两级排版正常；黄字 `+3.0 pct 高于警戒` 未被卡片作用域规则压掉 |
| tooltip 裁切 | 把浮层挂进 `.mc-kpi-strip` | 首轮被 `overflow:hidden` 裁掉 → 加 `.mc-tip-host` 后完整露出（**真实缺陷，已修**） |
| tooltip 顶栏 | 把 `--up` 浮层挂进 `.mc-top` | 首轮浮层跑到视口外（顶栏仅 48px）→ 主题内强制改向下 + 顶栏抬到 sticky 之上（**真实缺陷，已修**） |
| toast 堆栈 | 同页放 3 条，截图核对纵向堆叠与间距 | 依次堆叠、8px 间距、互不覆盖；第 4 条起降透明度 |
| 打印 | `--print-to-pdf` 出 PDF（2 页）→ 逐页转 PNG | 白底黑字、表格 1px 实线框、rail/top/警示带/toast 全部消失、`page-break-after` 生效 |
| 打印黑边 | 首轮 PDF 首页顶部有 48px 近黑条（`#121212`，全纸宽，任何元素 `background` 都改不动） | 定位为 `<meta name="color-scheme" content="dark">` 导致的纸张画布着色；打印态 `html{color-scheme:light}` 后**首页/次页四角全部纯白**（实测 `255,255,255`） |
| 打印浮层 | 首轮浮层底板印成一块实心黑 | 打印态隐藏 `.mc-tip` 及其伪元素后消除 |
| 服务方式 | Node（`ELECTRON_RUN_AS_NODE=1` 驱动，本机无独立 node.exe）静态服务 8848 | `/`、`/css/mc-theme.css`、`/assets/splash.svg`、`/assets/cg/*.webp` 均 200 |

截图 / 产物（`%TEMP%\mc-theme-demo\`）：

- `addon-tip-toast-final.png` — 1600×1150，浮层三态 + 三条 toast
- `addon-print6.pdf` / `addon-print6-p1.png` / `addon-print6-p2.png` — 打印两页（白纸黑字 + 分页）

---

## 13. v0.2 Design System 变更（终末地 DS v2）

> 任务单称「§12 v0.2 Design System 变更」；本文档已有 §12「架构缺口补齐」，故顺延为 §13。
> 只改 `app/css/mc-theme.css` 与本节；未改 `app/js/**`、`app/index.html`、`app/css/mc-app.css`、`test/**`、`desktop/**`、`android/**`。
> 全部旧类名 / id / 布局骨架 / 旧 `--mc-*` 变量名保留；`mc-theme.css` 末尾新增 `§20` 块集中承载新体系。

### 13.1 设计体系要点（对照 endfield-ui）

| 维度 | v0.1（暖纸 + 黄） | v0.2（中性图纸 + signal 黄） |
|---|---|---|
| 中性色 | 暖褐灰（`#0b0b0a` / `#111210` / `#e8e2d0`） | 纯中性 ink/paper/steel 阶（`#000`→`#FAFAFA`，11 档 `--mc-neutral-0..10`） |
| 信号黄 | `#f2c024`（纸黄） | `#FFFA00`（signal，仅操作/选中/警示/关键数据一处） |
| 角色色 | 红/绿/冷蓝三色 | 7 色 `--mc-c-notice/gain/data/region/alert/confirm/special` |
| 字体 | 全局等宽（`--mc-font-mono`） | 中文正文 `--mc-font-cn`；结构标签/英文眉题/表头/键名等宽；数字 tabular-nums |
| 纹理 | 网格 + 轮廓线 + 扫描线 + 数据光带 + 颗粒 | 每屏 ≤2：48px 网格（α .045）+ 细颗粒（净 α ≈ .04）；扫描线仅 `.mc-scan` / `.mc-top` |
| 形状 | 直角为主 + 单角切边 | 面板切角 `--mc-cut:10px` 保留 + 内件圆角 `--mc-radius-inner:6px`；按钮双角斜楔 6px；胶囊仅 `.mc-chip` / 短状态 |
| 动效 | 120/200/300ms，含一处 `cubic-bezier(.3,1.3,.5,1)` 回弹 | 200–300ms 硬边，无过冲（回弹已删除）；低动效 `.01s!important` |
| 主题 | 仅暗色 | 暗色默认 + `html[data-theme="light"]` 全量亮色 |

### 13.2 Token 对照表（旧值 → 新值；暗色为默认，亮色见 13.5）

| 变量 | 旧值（v0.1） | 新值（暗色 v0.2） | 说明 |
|---|---|---|---|
| `--mc-bg` | `#0b0b0a` | `#000000` | 画布底 |
| `--mc-bone` | `#e8e2d0` | `#FAFAFA` | 主文字（ink-1） |
| `--mc-hazard` | `#f2c024` | `#FFFA00` | 强调/选中/警示/关键数据；亮色映射 `#7A6E00` 作文字 |
| `--mc-steel` | `#2a2c26` | `#1F1F1F` | 结构面 / 编号贴底 |
| `--mc-red` | `#c8452f` | `#c8452f` | 涨/危险红（不变） |
| `--mc-dim` | `#7d7a6a` | `#8A8A8A` | 次级文字（ink-3） |
| `--mc-line` | `#33352c` | `#383838` | 1px 缝线 |
| `--mc-cut` | `10px` | `10px` | 切角基准（不变） |
| `--mc-ink` | `#070706` | `#000000` | 最深：遮罩/输入内胆/舞台底；**亮色下 `#FFFFFF`**（旧规则中作 `color` 的黄底文字已在 §20 单独覆写为 `--mc-on-signal`） |
| `--mc-panel` | `#111210` | `#141414` | 面板底 |
| `--mc-panel-2` | `#16170f` | `#1F1F1F` | 次级面板 / 表头 / 票据 |
| `--mc-panel-3` | `#1d1e16` | `#282828` | 悬浮 / 输入 / 键帽 |
| `--mc-steel-2` | `#3a3c33` | `#4A4A4A` | 缝线加强 / hover 描边 |
| `--mc-line-2` | `#474a3d` | `#525252` | 强调缝线 |
| `--mc-bone-2` | `#cfc9b6` | `#B3B3B3` | 正文次档 |
| `--mc-dim-2` | `#9b9784` | `#9E9E9E` | 小字号辅助 |
| `--mc-hazard-hi` | `#ffd94a` | `#FFFF55` | 黄亮部 |
| `--mc-hazard-lo` | `#a3820f` | `#B8B200` | 黄暗部 |
| `--mc-red-hi` | `#e4604a` | `#e4604a` | 红亮部（不变） |
| `--mc-red-lo` | `#8a2c1d` | `#8a2c1d` | 红暗部（不变） |
| `--mc-ok` | `#7d8f5e` | `#7fc25a` | 通过 / 跌色绿（对齐 guide `down`） |
| `--mc-ok-hi` | `#9db47a` | `#9bd47c` | 绿亮部 |
| `--mc-cool` | `#6f8f96` | `#4A9CC4` | 冷蓝文字变体（暗底 ≥4.5:1；填充用 `--mc-c-data`） |
| `--mc-paper` | `#ded7c2` | `#F2F2F2` | 票据纸（中性纸） |
| `--mc-up` | `var(--mc-red)` | `#c8452f` | 涨（A 股红涨）；文字统一用 `--mc-up-hi` |
| `--mc-dn` | `var(--mc-ok)` | `#7fc25a` | 跌（A 股绿跌） |
| `--mc-down` | —（新增） | `var(--mc-dn)` | guide 命名，等价 `--mc-dn` |
| `--mc-green` | —（新增） | `var(--mc-dn)` | 保留现有 `--mc-green` 等价映射 |
| `--mc-flat` | `var(--mc-dim)` | `var(--mc-dim)` | 平盘 |
| 半透明派生 | 旧暖色 RGB | 新中性 RGB（见 §20 根区）：`--mc-hazard-a04/a07/a12/a22/a40`、`--mc-bone-a06/a10/a14`、`--mc-line-a55`、`--mc-ink-a82` 等 | 组件内仍不写死 rgba |
| 旧字号 `--mc-fs-9..40` | 9..40px | **不变**（全部保留） | 新增语义阶见 13.3 |
| 旧动效 `--mc-dur-1..6` | 120ms/200/300/400/600/2.4s | `200/200/300/400/600/2.4s` | `--mc-dur-1` 由 120→200ms；`--mc-dur-6` 保留 2.4s 循环闪烁 |
| `--mc-ease` | `ease` | `ease` | 无过冲 |
| `--mc-ease-out` / `--mc-ease-in-out` | `ease-out` / `ease-in-out` | 同 | 无过冲 |

新增 token（全部在 `:root` 定义）：

- 中性：`--mc-neutral-0..10`（`#000,#0A0A0A,#141414,#1F1F1F,#282828,#383838,#4A4A4A,#626262,#8A8A8A,#B3B3B3,#FAFAFA`）、`--mc-ink-1/-2/-3`、`--mc-paper-1/-2/-3`、`--mc-steel-1/-3`、`--mc-line2`（= `--mc-line-2`）。
- 信号/角色：`--mc-signal:#FFFA00`、`--mc-on-signal:#191919`；`--mc-c-notice:#FC6C00`、`--mc-c-gain:#BCE41D`、`--mc-c-data:#2A84B4`、`--mc-c-region:#06A2A2`、`--mc-c-alert:#F62A2A`、`--mc-c-confirm:#00D872`、`--mc-c-special:#904EF0`。
- 字体：`--mc-font-cn: system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`；`--mc-font-mono` 保留原栈；`--mc-font-ui: var(--mc-font-cn)`；`--mc-ls-mono: .08em`。
- 字阶：`--mc-fs-micro:10`、`-xs:12`、`-sm:14`、`-base:16`、`-md:16`、`-lg:20`、`-xl:24`、`-2xl:32`；语义 `-body:13px`、`-title:17px`、`-hero:30px`。
- 动效：`--mc-dur-50:50ms`、`-200:200ms`、`-300:300ms`、`-400:400ms`、`-600:600ms`、`--mc-ease-linear: linear`、`--mc-t-instant/fast/base/slow/slower`。
- 形状：`--mc-radius-sm:4px`、`--mc-radius:6px`、`--mc-radius-md:6px`、`--mc-radius-lg:8px`、`--mc-radius-inner:6px`。
- 纹理：`--mc-grid-size: 48px 48px`、`--mc-grain-op: .04`；`--mc-contour: none`；`--mc-grid` 改为 48px 单频 2 层网格（α .045），`--mc-scanline` 保留供给 `.mc-scan` / `.mc-top`。

### 13.3 字体层级

| 层 | 规则 | 证据 |
|---|---|---|
| 中文正文 | `body { font-family: var(--mc-font-cn) }` | 实测 `bodyFont = system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif` |
| 等宽结构层 | `.mc-sub/.mc-sec/.mc-stat__l/.mc-kpi__l/.mc-card__hd/.mc-card__no/.mc-tbl th/.mc-tabs__btn/.mc-top__crumbs/.mc-top__title b/span/.mc-rail__name/.mc-rail__label/.mc-tag/.mc-ticket__hd/no/k/.mc-field__l/.mc-chart__legend/.mc-tip__k/.mc-hazard-band--label/.mc-toast__k/.mc-log__t` 用 `--mc-font-mono` | 实测 `.mc-tbl th`、`.mc-tag`、`.mc-sub/.mc-sec`、`.mc-kpi__l` 的 computed `fontFamily` 均为 JetBrains Mono 栈；`th` 字距 `0.88px` |
| 字距 | 眉题/表头/标签 `--mc-ls-mono`（.08em）或已有 `--mc-ls-wide`（.16em） | `.mc-eyebrow/.mc-kicker/.mc-label/.mc-th` 新工具类 |
| 数字 | 表格/行情/金额/读数 `font-variant-numeric: tabular-nums`（`.mc-tbl*`、`.mc-up/.mc-mono/.mc-num`、`.mc-kpi__v/__d`、`.mc-stat b`、`.mc-ticket__v/__big`、`.mc-meter-row__v`、`.mc-log`、`.mc-code`、`.mc-tip__v`、`.tbx-clock`、`.tbx-board__n`、input/select/textarea） | 实测 `.mc-tbl td` = `tabular-nums` |
| 新工具类 | `.mc-eyebrow`（10px mono 大写）、`.mc-kicker`（11px mono 大写，黄）、`.mc-label`（10px mono）、`.mc-th`（10px mono 表头）、`.mc-signal`/`.mc-signal-bg`、`.mc-chip(.on)`、`.mc-role-*`/`.mc-role-bg-*` | 未改任何旧类名 |

### 13.4 动效 / 纹理 / 形状

- **动效**：hover/选中/面板显隐统一 `--mc-dur-2`（200ms）/`--mc-dur-3`（300ms）+ `--mc-ease` / `--mc-ease-out`；`--mc-dur-1` 由 120ms 提到 200ms；`.tbx-seal.on` 的 `cubic-bezier(.3,1.3,.5,1)` 已换成 `var(--mc-ease-out)`（全文 `cubic-bezier` 计数 **0**）；无回弹/过冲。`@media (prefers-reduced-motion: reduce)`：§17 旧规则 + §20.8 新规则把 `*`/伪元素动画与过渡压到 `.01s!important`（实测 `.mc-rail__btn` transition `0.01s`）。
- **纹理预算**：`body::before` 只剩 48px 网格（2 层线性渐变，α .045）；`body::after` 只剩颗粒（SVG noise rect α .5 × 层 opacity .08 ≈ 净 .04），扫描线/数据光带不再绘制；`.mc-contour-bg` 关闭轮廓；`.mc-grid-bg` 用 48px 网格；`.mc-grain::after` 净 α .04；`.mc-scanline::after` 全局 `content:none`，仅 `.mc-scan .mc-scanline::after` 与 `.mc-top .mc-scanline::after` 恢复（α .35）；`.mc-scan::after` 扫描光束保留给 K 线主图。每屏纹理数 = 2（网格 + 颗粒）。
- **形状**：面板/卡片保留 `--mc-cut:10px` 切角（clip-path 不变），内嵌件 `--mc-radius-inner:6px`（KPI/kpi-strip/tag/tip/toast/empty/log/chart/tbl-wrap/input/select/textarea/tbx-board/top__seg/seg/cmdk__card）；按钮 `.mc-btn`、`.mc-seg__btn` 改双角斜楔（左上 + 右下 6px 切角）；`.mc-card__hd` 顶圆角 4px；`.mc-rail__btn`、`.mc-dialog__x` 4px。胶囊只用于 `.mc-chip`（筛选）与 `.mc-badge-n`/`.mc-tag`/`--mc-cut-pill` 短状态。
- 不改任何现有 class/id/布局骨架；新增类只作工具类。

### 13.5 亮色主题（`html[data-theme="light"]`，暗色默认）

全量 token 在 §20.1 重映射（现行为 v0.3 暖纸值，见 `app/css/mc-theme.css:3304` 起；v0.2 的 `#FFFFFF/#FAFAFA` 纯白值已被替换）：`--mc-bg #f3f0e6`、`--mc-ink #fffdf7`、`--mc-panel #fffdf7`、`--mc-panel-2 #ece8dc`、`--mc-panel-3 #e4dfd2`、`--mc-card #fffdf7`、`--mc-steel #e6e2d5`、`--mc-steel-2 #b8b3a3`、`--mc-line #c9c4b4`、`--mc-line-2 #a9a493`、`--mc-bone #17191e`、`--mc-bone-2 #3a3d42`、`--mc-dim #595d64`、`--mc-dim-2 #454950`、`--mc-ink-1 #17191e`、`--mc-ink-2 #3a3d42`、`--mc-ink-3 #595d64`、`--mc-paper #ece8dc`、`--mc-paper-1/2/3 #fffdf7/#ece8dc/#e0dbcd`、`--mc-hazard #6f6700`（深墨黄文字；填充仍 `--mc-signal #FFFA00`）、`--mc-hazard-hi #8a8000`、`--mc-hazard-lo #565000`、`--mc-on-signal #17191e`、`--mc-red #c9382a`、`--mc-red-hi #a92b1f`、`--mc-ok/--mc-dn #1f7a44`、`--mc-ok-hi/--mc-dn-hi #176338`、`--mc-up #c9382a`、`--mc-up-hi #a92b1f`、`--mc-cool #1e63b8`、`--mc-flat var(--mc-dim)`；半透明派生改深墨黄/深墨/浅灰（如 `--mc-hazard-a04..a40 rgba(111,103,0,.04...40)`、`--mc-bone-a06..a14 rgba(23,25,30,.05...12)`、`--mc-line-a55 rgba(201,196,180,.78)`、`--mc-ink-a82 rgba(23,25,30,.55)`）；`--mc-grid` 改 `rgba(23,25,30,.06)`；`--mc-scanline` 改 `rgba(0,0,0,.10)`；阴影/发光改亮色版本；`color-scheme: light`（压过 `mc-app.css` 的 `:root{color-scheme:dark}`，因选择器特异性更高）。角色色两主题同值，亮底只作填充/边线；K 线 13 个 token（`--mc-k-*`）见 `mc-theme.css:3401-3413` 与 §14.2。

亮色组件补丁（§20.2）：选中/主按钮/主标签/警示标签/舞台选项/激活 rail 项统一 signal 黄填充 + `#17191e` 文字/内描边；`::selection` 同；`--mc-hazard-band` 系列用 signal/on-signal 条纹；rail 顶标/激活徽章换色；rail/top/page__hd/stage__panel 背景改暖白渐变；ticket--paper 边框、card--ink 底色、tbx-cmdk 遮罩、badge-n 换色。

**对比度实测**（WCAG 相对亮度计算）：

| 组合 | 比值 | 结论 |
|---|---|---|
| 暗：bone/panel `#FAFAFA/#141414` | 17.65 | ✅ 正文 |
| 暗：bone/panel-2、panel-3 | 15.79 / 14.13 | ✅ |
| 暗：dim/panel、panel-2 | 5.34 / 4.77 | ✅（panel-3 4.27，仅未被正文使用） |
| 暗：bone-2/panel-2 | 7.86 | ✅ |
| 暗：hazard/panel、panel-2 | 16.60 / 14.86 | ✅ 黄字只在暗底 |
| 暗：up-hi/panel、dn/panel-2、ok-hi/panel-2 | 5.33 / 7.67 / 9.50 | ✅（`--mc-up` 自身 4.13 仅用于图例填充，文字统一 `--mc-up-hi`） |
| 暗：cool/panel、panel-2 | 6.00 / 5.37 | ✅ |
| 亮：bone/white、panel-2、panel-3 | 17.58 / 16.84 / 15.71 | ✅ |
| 亮：dim/white、panel-2、panel-3 | 6.48 / 6.21 / 5.79 | ✅ |
| 亮：bone-2/panel-2 | 12.10 | ✅ |
| 亮：hazard(deepp)/white、panel-2 | 5.18 / 4.96 | ✅ 黄字映射深墨黄 |
| 亮：up-hi/white、dn/white、cool/white | 5.80 / 5.13 / 5.57 | ✅ |
| signal 黄底配 on-signal 文字 `#FFFA00/#191919` | 15.85 | ✅ 黄底只配 `#191919` |
| 亮：ink-3 `#8A8A8A`/white | 3.45 | ⚠️ 仅三级/非正文（当前组件未用于正文）；如需正文级请改用 `--mc-dim` |

### 13.6 黄色面积自查（3 张 1410×905 截图，像素阈值 R≥230∧G≥220∧B≤90，2px 步进抽样）

| 截图 | 黄像素数 / 抽样点 | 占比 |
|---|---|---|
| `01-overview-dark.png`（暗色 overview） | 1,753 / 319,365 | **0.55%** |
| `02-market-dark.png`（暗色 market） | 1,704 / 319,365 | **0.53%** |
| `03-overview-light.png`（亮色 overview） | 1,376 / 319,365 | **0.43%** |

均远低于 §1.5 的 ~8% 上限；一屏内主黄块只出现在激活 rail 项 + 顶栏「推进一日」主按钮（两处操作入口，其余为 badge 圆点/细条）。若严格执行「一处」，后续可把顶栏主按钮降为描边黄。

### 13.7 验证与产物

| 项 | 方法 | 结果 |
|---|---|---|
| 旧变量保留 | grep 旧文档 §1 全部 `--mc-*` 变量名（bg/bone/hazard/steel/red/dim/line/cut/ink/panel*/steel-2/line-2/bone-2/dim-2/hazard-hi/lo/red-hi/lo/ok/ok-hi/cool/paper/up/dn/flat/fs-9..40/dur-1..6/ease*/sp/rail-w/top-h/z/bw/cut-sm/lg/pill/font-mono/ls*/a* 等 63 项抽检清单） | 缺失 **0** |
| 新 token 定义 | `--mc-signal`、`--mc-on-signal`、`neutral-0..10`、`ink-1..3`、`paper-1..3`、`steel-1/3`、`line2`、7 个 `--mc-c-*`、`--mc-down/--mc-green`、`--mc-font-cn`、`--mc-fs-{micro,xs,sm,base,md,lg,xl,2xl}`、`--mc-dur-{50,200,300,400,600}`、`--mc-ease-linear`、`--mc-radius*`、`--mc-grid-size` 等 | 缺失 **0** |
| 文件统计 | `--mc-*:` 定义去重 | **179** 个；括号 757/757 配平；`cubic-bezier` **0** |
| 语法/加载 | Edge headless（Edg/159.0.4402.55）实测 8852 静态服务 | 无 CSS 解析错误；`Runtime.exception=0`、`console.error=0`、HTTP≥400=0 |
| 运行时取值 | CDP `Runtime.evaluate` | 暗：`--mc-signal #FFFA00`、`--mc-cut 10px`、`--mc-dur-200 200ms`、body::before 仅网格、body::after 仅颗粒（opacity .08）、激活项黄底黑字、面板 clip 10px；亮：`--mc-hazard #7A6E00`、`--mc-line #D8D8D8`、`--mc-dim #5E5E5E`、`color-scheme: light`、body/卡片文字 `rgb(25,25,25)`、激活项黄底 `rgb(25,25,25)` 字 |
| 低动效 | CDP `Emulation.setEmulatedMedia prefers-reduced-motion: reduce` | `.mc-rail__btn` transition **0.01s** |
| 截图 | `D:\EndfieldMC\shot-ef\v02\` | `01-overview-dark.png`、`02-market-dark.png`、`03-overview-light.png`（1410×905；另留 `crop-dark-top.png` / `crop-light-top.png` 顶栏放大） |
| 探针脚本 | `D:\EndfieldMC\shot-ef\v02\_v02probe.js`（自起 8852 服务 + CDP 9371，结束后清理） | 可重跑 |

### 13.8 已知限制 / 偏差

1. **运行时切主题不自动重绘 canvas**：`ui.js` 的 spark 空态文字与 `chart.js` K 线在绘制时读取 `--mc-*`，切换 `data-theme` 后已有 canvas 像素不更新，需重渲染当前页（`MCUI.go('overview')`）或刷新；本次截图 03 即为「切主题后调用 `MCUI.go('overview')` 重绘」所得（若切主题前未重渲染，空态文字会残留暗色）。**v0.3 已实装主题切换/持久化**：`html[data-theme]` + `MCUI.setTheme/themeGet`（`app/js/ui.js:1081` 设置/移除 `data-theme`，`ui.js:1091` 写 `localStorage['mc.talos.theme']`，`ui.js:1101` `themeInit` 启动恢复，`ui.js:1321` `theme-toggle` 动作）；v0.2 时期「应用内暂无主题切换/持久化 JS」的描述已过期。
2. **旧值保留偏差**：为满足对比度，亮色 `--mc-hazard` 映射为深墨黄 `#7A6E00`（signal 黄仍用于填充），亮色 `--mc-ink-3` 为 `#8A8A8A`（3.45:1，仅三级）；暗色 `--mc-cool` 使用文字安全变体 `#4A9CC4`（角色填充用 `--mc-c-data #2A84B4`）；`--mc-up` 保持 `#c8452f`，文字类 `.mc-up/.mc-stat--up b/.mc-kpi--up .mc-kpi__v/.tbx-dir[data-dir="up"]` 在 §20 统一改用 `--mc-up-hi`（暗 `#e4604a` 5.33:1 / 亮 `#B8381F` 5.80:1），图例色块仍用 `--mc-up`。
3. **旧硬编码 rgba 未全部 token 化**：`.mc-tbl tr.on/tr[data-sel]` 的 `rgba(242,192,36,.09)`、`.mc-tag--cool` 的 `rgba(111,143,150,…)`、`.mc-btn--sell:hover` 的 `rgba(125,143,94,.26)` 仍为旧暖色/冷色常量（保留不改以降低回归面；亮色下表现为暖黄/冷蓝淡底，不影响可读性）。
4. **任务单 §12 编号**：因原文档已有 §12，本节顺延为 §13。
5. `--mc-ink` 语义双用（暗色作黄底黑字、亦作最深底）：亮色下 `--mc-ink=#fffdf7`（v0.3 暖纸近白）仍会把旧规则里的黄底文字/边框变白，§20.2 已逐个覆写已知类（rail 激活、top 分段、seg、主按钮、tag--solid、hazard-band--label、stage choice、selection）；若 JS 未来新增使用 `color: var(--mc-ink)` 位于黄底上的类，请改用 `--mc-on-signal`。

---

## 14. v0.3 提亮主题 / 顶部导航 / K 线 token（art-v03）

> 任务单称「§13（v0.3）」，本文档已有 §13（v0.2 Design System 变更），故顺延为 §14。
> 写作用域严格限定：只改 `app/css/mc-theme.css` 与本节（`docs/theme-notes.md`），并新增截图
> `shot-ef/v03/art-*.png`。未改 `app/index.html`、`app/js/**`、`app/css/mc-app.css`、`test/**`、`desktop/**`、`android/**`。
> 旧类名 / 绑定 id / 旧 `--mc-*` 变量名全部保留并映射到新值；新增内容集中在 `mc-theme.css` §1.14 与 §21。

### 14.1 改动位置与原因

| 位置（`app/css/mc-theme.css`） | 改了什么 | 原因 |
|---|---|---|
| 文件头（1-48 行）、§1 令牌区（51-328 行） | 版本 `0.3.0`、目录补 18-21；§1.1/1.1b/1.1c/1.2/1.4/1.9 全部换 v0.3 深炭提亮色板；新增 `--mc-card`、`--mc-info`、`--mc-warn`；派生半透明 RGB 随主色更新；新增 §1.14 K 线 token（312-327 行） | v0.2 的画布 `#000`/面板 `#141414` 在 1410×905 实机偏黑，正文与次档字对比虽达标但整体发闷；v0.3 契约改为 `#14161a / #1b1e24 / #22262e / #242933` 四层面板，旧变量名就地改值，避免断引用 |
| §2 `html` 背景（335-346 行） | 黄光晕 α .055 + 冷蓝补光 α .04 + 底部压底 `.42`（旧 `.85`） | 顶部保留一点 signal 氛围光，但压底减半，避免下半屏发黑 |
| §4 `.mc-rail`、§5 `.mc-top`、§6 `.mc-page__hd`、§7 `.mc-card`、§8 `tr.on`、§9 买卖 hover、§16 tbx selected（369-3300 行区间） | rail/top/page__hd 背景改 `#1d2129/#20242c` 一档；`.mc-card` 底色由 `--mc-panel-2` 改 `var(--mc-card)`；选中行/按钮 hover 改 `var(--mc-hazard-a12/a07)`、`rgba(255,107,90,…)`、`rgba(87,214,141,…)` | 旧硬编码 `#111210/#16170f` 是暖黑/近黑，换成新深炭层；卡片比面板亮一档（`#242933`）形成层次 |
| §18 自检区 | 注释数值同步为 v0.3（`--mc-on-signal` 对比度等） | 避免文档与实测脱节 |
| §20.1 亮色 token（3301-3415 行） | 整块重写：暖纸底 `#f3f0e6` + 近白面板 `#fffdf7`；全部旧变量名给出亮色值；同步 13 个 K 线 token | v0.2 亮色为纯白 `#FFFFFF/#FAFAFA`，与暖纸角色/票据不统一；v0.3 用暖纸底提亮，正文深墨 `#17191e` |
| §20.2 亮色组件补丁（3416 行起） | rail/top/page__hd/stage__panel 背景改暖白渐变；tbx-cmdk 遮罩、ticket 边框、card--ink、badge-n、内描边 `rgba(23,25,30,.22)`；`.mc-hazard` 深墨黄文字 `#6f6700` | 纯白渐变与 `#FFFFFF` 不协调；旧 `rgba(25,25,25,…)` 换成新墨色 |
| 新增 §21（3694-4134 行） | 21.1 `.mc-topnav*`、21.2 `.mc-kline-*`、21.3 亮色补丁 | 见 14.7 结构与 14.6 暗亮差异 |
| §15 `.mc-tag--cool`（1545 行） | `rgba(111,143,150,…)` → `rgba(99,179,255,.45/.1)` | v0.2 遗留旧冷色常量；随 `--mc-cool` 改为 `#63b3ff` 一并收口 |

全文件 `--mc-*:` 定义去重 **195** 个（`:root` 193、亮色覆盖约 99 个）；旧暖色/纯黑常量扫描仅剩 `.mc-role-bg-*` 的 `color:#FAFAFA`（角色色填充上的白字，保留）与 3 处 `rgba(99,179,255,…)`。

### 14.2 Token 表（暗色默认 / 亮色 `html[data-theme="light"]`）

#### 14.2.1 核心与派生

| 变量 | 暗色（v0.3） | 亮色（v0.3） | 说明 |
|---|---|---|---|
| `--mc-bg` | `#14161a` | `#f3f0e6` | 画布底 |
| `--mc-panel` | `#1b1e24` | `#fffdf7` | 面板底 |
| `--mc-panel-2` | `#22262e` | `#ece8dc` | 次级面板 / 表头 |
| `--mc-panel-3` | `#2a2f39` | `#e4dfd2` | 悬浮 / 键帽 |
| `--mc-card` | `#242933` | `#fffdf7` | 卡片（新增；比面板亮一档） |
| `--mc-steel` | `#2e3440` | `#e6e2d5` | 结构面 |
| `--mc-steel-2` | `#4f5765` | `#b8b3a3` | 结构亮部 / hover 描边 |
| `--mc-bone` | `#f3f0e6` | `#17191e` | 主文字 |
| `--mc-bone-2` | `#d8d5ca` | `#3a3d42` | 正文次档 |
| `--mc-dim` | `#a8ab9f` | `#595d64` | 次级文字 |
| `--mc-dim-2` | `#bcbfb2` | `#454950` | 小字号辅助 |
| `--mc-line` | `#3d434d` | `#c9c4b4` | 1px 缝线 |
| `--mc-line-2` | `#5a626e` | `#a9a493` | 强调缝线 / 卡片描边 |
| `--mc-ink` | `#0f1115` | `#fffdf7` | 最深表面 / 画布内胆（非纯黑） |
| `--mc-signal` | `#FFFA00` | `#FFFA00` | 信号黄（仅填充/描边/关键状态） |
| `--mc-on-signal` | `#15171c` | `#17191e` | 黄底唯一指定文字色 |
| `--mc-hazard` | `var(--mc-signal)` | `#6f6700` | 旧名保留；亮色映射深墨黄作文字 |
| `--mc-hazard-hi` | `#ffff55` | `#8a8000` | 黄亮部（亮色仅作填充/边线） |
| `--mc-hazard-lo` | `#c9c400` | `#565000` | 黄暗部 / 次级强调 |
| `--mc-red` / `--mc-up` | `#ff6b5a` | `#c9382a` | 涨 / 危险红 |
| `--mc-up-hi` | `#ff8a7a` | `#a92b1f` | 涨文字色 |
| `--mc-ok` / `--mc-dn` / `--mc-down` | `#57d68d` | `#1f7a44` | 跌 / 通过绿（`--mc-down`/`--mc-green` 为 `--mc-dn` 别名，保留） |
| `--mc-dn-hi` / `--mc-ok-hi` | `#7fe3a8` | `#176338` | 跌文字色 |
| `--mc-info` / `--mc-cool` | `#63b3ff` | `#1e63b8` | 情报蓝（新增 `--mc-info`，`--mc-cool` 保留） |
| `--mc-warn` | `#ffb347` | `#9a5a00` | 警告琥珀（新增） |
| `--mc-flat` | `var(--mc-dim)` | `var(--mc-dim)` | 平盘 |
| 中性阶 `--mc-neutral-0..10` | `#0f1115,#14161a,#1b1e24,#22262e,#2a2f39,#3d434d,#4f5765,#6b7280,#a8ab9f,#d8d5ca,#f3f0e6` | 亮色反转暖纸阶（`#fffdf7`→`#17191e`，详见 §20.1） | 旧变量名保留 |
| `--mc-paper-1/2/3` | `#f3f0e6 / #e9e5d9 / #dcd7c8` | `#fffdf7 / #ece8dc / #e0dbcd` | 票据纸 |
| `--mc-ink-1/2/3` | `#f3f0e6 / #d8d5ca / #a8ab9f` | `#17191e / #3a3d42 / #595d64` | 文字 ink 阶 |
| `--mc-grid` | `rgba(243,240,230,.055)` 2 层 48px | `rgba(23,25,30,.06)` 2 层 48px | 工程网格 |
| `--mc-scanline` | `rgba(0,0,0,.22)` | `rgba(0,0,0,.10)` | 仅 `.mc-scan`/`.mc-top` |
| 半透明派生 | `hazard-a04..a40` 改 `rgba(255,250,0,…)`；`bone-a06/a10/a14` 改 `rgba(243,240,230,…)`；`red-a*` 改 `rgba(255,107,90,…)`；`ok-a*` 改 `rgba(87,214,141,…)`；`line-a55` 改 `rgba(61,67,77,.78)`；`ink-a82` 改 `rgba(15,17,21,.82)` | 深墨黄 `rgba(111,103,0,…)`、墨 `rgba(23,25,30,…)`、`rgba(201,56,42,…)`、`rgba(31,122,68,…)`、`rgba(201,196,180,.78)`、`rgba(23,25,30,.55)` | 旧名全部保留 |

#### 14.2.2 K 线专用 token（§1.14 暗色 315-327 行 / §20.1 亮色）

| 变量 | 暗色 | 亮色 | 用途（chart.js v2 读取） |
|---|---|---|---|
| `--mc-k-up` | `#ff6b5a` | `#c9382a` | 阳线实体 |
| `--mc-k-down` | `#57d68d` | `#1b7d44` | 阴线实体 |
| `--mc-k-wick` | `#cfd2c6` | `#6b6f78` | 影线 |
| `--mc-k-grid` | `#3b4350` | `#d5d0c2` | 图表网格 |
| `--mc-k-ma5` | `#ffb347` | `#9a5a00` | MA5 |
| `--mc-k-ma10` | `#63b3ff` | `#1e63b8` | MA10 |
| `--mc-k-ma20` | `#c9a7ff` | `#7a4fd0` | MA20 |
| `--mc-k-vol-up` | `#ef6c5b` | `#c9382a` | 放量阳柱 |
| `--mc-k-vol-down` | `#4fc489` | `#1a7a41` | 放量阴柱 |
| `--mc-k-crosshair` | `#FFFA00` | `#7a7000` | 十字光标 |
| `--mc-k-marker-high` | `#ffb347` | `#9a5a00` | 高点标记 |
| `--mc-k-marker-low` | `#63b3ff` | `#1e63b8` | 低点标记 |
| `--mc-k-marker-trade` | `#FFFA00` | `#6f6700` | 成交标记 |

### 14.3 对比度实测（WCAG 相对亮度）

脚本：`D:\Baker\_art_v03_tmp\final-contrast.js`（Node 24，纯 `hex → 相对亮度 → (L1+.05)/(L2+.05)`）。

| 组合（前景 / 背景） | 暗色 | 亮色 | 结论 |
|---|---|---|---|
| `bone` / `bg` | **15.89** | **15.42** | ✅ 正文 |
| `bone` / `panel` | **14.64** | **17.29** | ✅ |
| `bone` / `panel-2` | **13.30** | **14.35** | ✅ |
| `bone` / `card` | **12.79** | **17.29** | ✅ |
| `bone-2` / `panel` | **11.36** | **10.72** | ✅ 次档正文 |
| `bone-2` / `panel-2` | **10.32** | **8.90** | ✅ |
| `bone-2` / `card` | **9.92** | **10.72** | ✅ |
| `dim` / `bg` | **7.75** | **5.80** | ✅ |
| `dim` / `panel` | **7.15** | **6.50** | ✅ |
| `dim` / `panel-2` | **6.49** | **5.40** | ✅ |
| `dim` / `card` | **6.24** | **6.50** | ✅ v0.2 暗色 5.34 → 6.24 |
| `dim-2` / `panel-2` | **8.11** | **7.38** | ✅ |
| `signal` / `panel` | **15.05** | 1.09（仅填充色，亮色不作文字） | ✅ 暗色 |
| `signal` / `card` | **13.14** | — | ✅ |
| `on-signal` / `signal` | **16.16** | **15.85** | ✅ 黄底文字 |
| `up` / `panel`（`card`） | **5.97**（5.21） | **5.06** | ✅ |
| `up-hi` / `panel` | **7.29** | **6.76** | ✅ |
| `down` / `panel`（`card`） | **9.07**（7.92） | **5.26** | ✅ |
| `down-hi` / `panel` | **10.70** | **7.17** | ✅ |
| `info` / `panel`（`card`） | **7.49**（6.54） | **5.85** | ✅ |
| `warn` / `panel`（`card`） | **9.37**（8.19） | **5.38** | ✅ |
| `hazard` / `bg` / `panel` / `panel-2` | —（= signal） | **5.09 / 5.71 / 4.74** | ✅ 亮色黄字 |
| `line` / `panel` | 1.68 | 1.71 | 仅缝线（非正文） |
| `line-2` / `panel` | 2.71 | 2.45 | 仅描边（非正文，可见但不抢） |
| K：`k-up` / `card` | **5.21** | **5.06** | ✅ |
| K：`k-down` / `card` | **7.92** | **5.08** | ✅ |
| K：`k-wick` / `panel` | **10.88** | **4.95** | ✅ |
| K：`k-grid` / `card`（`bg`） | 1.46（1.82） | 1.51（1.35） | 网格线（装饰，刻意低对比） |
| K：`k-ma5` / `card` | **8.19** | **5.38** | ✅ |
| K：`k-ma10` / `card` | **6.54** | **5.85** | ✅ |
| K：`k-ma20` / `card` | **7.26** | **5.35** | ✅ |
| K：`k-vol-up` / `card` | **4.84** | **5.06** | ✅ 暗色由 `#e0604f`(4.14) 提到 `#ef6c5b` |
| K：`k-vol-down` / `card` | **6.66** | **5.29** | ✅ |
| K：`k-crosshair` / `card` | **13.14** | **4.98** | ✅ |
| K：`k-marker-high/low/trade` / `card` | **8.19 / 6.54 / 13.14** | **5.38 / 5.85 / 5.71** | ✅ |

> 说明：亮色 `--mc-hazard-hi #8a8000` 对 `panel` 为 3.99，仅用于 `.mc-kline-tag--signal` 之外的旧规则背景/边框（1240-1241 行），不承载正文文字；若后续拿它做亮底正文色，请改用 `--mc-hazard`。

### 14.4 黄色面积自查（像素阈值 R≥230 ∧ G≥220 ∧ B≤90，2px 步进）

| 截图 | 尺寸 | 黄像素 / 抽样点 | 占比 |
|---|---|---|---|
| `shot-ef/v03/art-01-dark.png`（暗色 overview，来自 `mc-ui.js`） | 1410×905 | 1,771 / 319,365 | **0.55%** |
| `shot-ef/v03/art-02-light.png`（亮色 overview，CDP 切主题） | 1440×1000 | 1,391 / 360,000 | **0.39%** |
| `shot-ef/mc/22-kline.png`（暗色 K 线页，实机） | 1410×905 | 2,041 / 319,365 | **0.64%** |
| `shot-ef/v03/art-04-topnav-kline-dark.png`（新类预览，暗） | 1440×1000 | 417 / 360,000 | **0.12%** |
| `shot-ef/v03/art-03-topnav-kline-light.png`（新类预览，亮） | 1440×1000 | 176 / 360,000 | **0.05%** |

均远低于 8% 上限。黄色仍集中在：激活 rail 项、顶栏「推进一日」主按钮、徽标圆点/细条，以及新导航的选中态底线与 `LIVE`/`BUY` 小标签（预览页黄占比反而更低）。新类没有整块 signal 大红大黄填充。

### 14.5 纹理数

| 层 | 数量 | 来源 |
|---|---|---|
| 全局工程网格 | 1 | `body::before` 使用 `--mc-grid`（48px、2 层线性渐变） |
| 全局细颗粒 | 1 | `body::after` 使用 `--mc-grain-img`（SVG noise，opacity .08） |
| 顶部导航条 | 0（仅 1 条线性渐变底 + 1 条 inset 高光） | 21.1；选中态仅 1 条极淡黄渐变（`hazard-a07 → transparent`） |
| K 线面板 | 0（仅 2 层局部光晕渐变 + 1px mask 描边） | 21.2；面板底为 `--mc-panel` |
| K 线画布网格 | 1（canvas 内由 `--mc-k-grid` 绘制） | 图表自身网格，不叠加到 DOM 背景 |

**每屏纹理数 = 2（网格 + 颗粒）**，与 v0.2 一致；§21 未新增任何平铺纹理或扫描线层。

### 14.6 暗 / 亮差异

| 维度 | 暗色（默认） | 亮色 `html[data-theme="light"]` |
|---|---|---|
| 画布 | `#14161a` + 黄/冷蓝光晕 + 底部压底 `.42` | `#f3f0e6` + 黄/冷蓝光晕（α .05/.03，无压底） |
| 面板层次 | `panel #1b1e24 < card #242933 < panel-3 #2a2f39 < ink #0f1115` | `bg #f3f0e6 < panel/card #fffdf7`，次级 `panel-2 #ece8dc` |
| 文字 | `bone #f3f0e6` / `bone-2 #d8d5ca` / `dim #a8ab9f` | `bone #17191e` / `bone-2 #3a3d42` / `dim #595d64` |
| 黄色语义 | `--mc-hazard = var(--mc-signal)` 直接作文字与描边（15:1） | 文字/描边用 `--mc-hazard #6f6700` 深墨黄（5.71:1），`--mc-signal` 仍作填充，黄底统一 `--mc-on-signal` |
| 组件背景 | rail `#1d2129→#171a20`、top `#20242c→#181b21` | rail `#fbf9f2→#efebe0`、top `#fffdf7→#f5f2e9` |
| 新导航/K 线 | 深炭底 + 信号黄高亮；K 线用亮色系 MA/影线 | 暖纸底 + 深墨黄高亮；K 线用深色系 MA/影线、网格 `#d5d0c2` |
| 角色色/字号/切角/动效 | 与 v0.2 相同（`--mc-cut 10px`、200-400ms 硬边） | 同 |

### 14.7 新类：预期 DOM 结构与允许变化

`ui` 按以下类名搭 DOM；所有类均不覆盖 `.mc-card` / `.mc-panel` 既有定义（仅 `.mc-kline-panel` 自用同名 `--mc-cut-local`、`--mc-edge` 局部变量）。

| 类 | 预期结构 | 允许的变化 / 备注 |
|---|---|---|
| `.mc-topnav` | `<nav class="mc-topnav" id="mc-topnav" aria-label="主导航">` 内放一级按钮组，可含 `.mc-topnav__spacer`；位于顶栏下、页面滚动区上方 | 也可用 `role="tablist"`；高度固定 46px、横向滚动由本类处理（隐藏滚动条）；**外层 grid 行由 `mc-app.css` 安排**（本类只设 `position:relative; z-index:var(--mc-z-top)`），无二级时不需要 `.mc-topnav__sub` |
| `.mc-topnav__group` | `<button class="mc-topnav__group" type="button">` 内：英文小标（`<i>`/`<small>`/`.mc-topnav__en`）+ 中文主标（`<b>`/`<strong>`/`.mc-topnav__label` 或纯文本），可选 `.mc-topnav__badge` | 可换 `<div role="tab">`；英文小标可省略（纵向布局仍成立）；英文 9px mono 大写 `--mc-dim`，中文 13px `--mc-bone-2`；相邻组自动加 1px 竖线 |
| `.mc-topnav__group.on` | 同上加 `on`（或 `aria-selected="true"` 的类同名状态） | 选中=关键状态：中文主标 `--mc-hazard`、底部 3px 黄线（inset `-3px 0 0 var(--mc-hazard)`）、左上 8px 切角 + 极淡黄顶光；**不做整块黄底**。若组内有角标，右上角让位 14px（`:has`） |
| `.mc-topnav__badge` | `<span class="mc-topnav__badge">3</span>` 置于组内 | 默认绝对定位于右上角；数字等宽 9px、红底墨字、pill；空内容自动变 7px 圆点；`[hidden]` 隐藏；可加 `.mc-topnav__badge--inline` 改为中文主标后的行内角标；选中组内自动变 signal 黄底墨字 |
| `.mc-topnav__sub` | `<div class="mc-topnav__sub" id="mc-subnav" role="tablist">`，紧跟 `.mc-topnav`，内放 `.mc-topnav__sub-btn` | 高 34px、panel 底 + 底线；`[hidden]` 或 `:empty` 自动不占位；横向可滚动（隐藏滚动条） |
| `.mc-topnav__sub-btn` | `<button class="mc-topnav__sub-btn" type="button">行情总览</button>` | 可加 `<i>/<small>` 英文小标（继承按钮字色）；相邻按钮自动 1px 竖线（`line-a55`）；12px 中文；`[disabled]` 降透明度 .45 |
| `.mc-topnav__sub-btn.on` | 加 `on` | 深墨黄/信号黄文字 + 底部 2px 黄线 + 极淡黄底渐变；`font-weight:600` |
| `.mc-kline-panel` | `<section class="mc-kline-panel" aria-label="K 线图">` 内：`.mc-kline-toolbar` + `<canvas>` | 独立面板，**可与 `.mc-card` 叠加但互不依赖**；深炭底 `--mc-panel` + 1px 细描边（mask 技术同 `.mc-card`）+ 10px 双角切角；`> canvas { width:100%; display:block }`，**高度由 ui 给 canvas 或父容器**（chart.js 按容器高度取），本类不设死高度；内部只留 12px 内距与 8px 间距 |
| `.mc-kline-toolbar` | `<div class="mc-kline-toolbar">` 内左侧 `.mc-kline-legend`、右侧若干 `.mc-kline-tag`（或周期按钮） | flex + wrap；`> .mc-kline-legend { margin-right:auto }`；下边 1px 虚线 `line-a55`；最小高 28px |
| `.mc-kline-legend` | `<div class="mc-kline-legend"><span class="mc-kline-legend__ma5" data-ma="5">MA5 …</span>…` | 子项可为 `span/b/i`（或加 `[data-ma="5\|10\|20"]`、`.mc-kline-legend__ma5/10/20` 上色），自动前置 8×2 色条；数字等宽 `tabular-nums`；`.is-up/.is-down` 可用涨跌文字色 |
| `.mc-kline-tag` | `<span class="mc-kline-tag">1D</span>`，可配 `--signal/--up/--down/--dim/--solid` 修饰类或单独 `--signal`/`--solid` | 高 20px、mono 10px 大写、细线 + 4px 双角切角；`--signal` 为黄字黄边淡黄底，`--solid` 为黄底墨字；`--up/--down` 用 `red-a10/40` + `ok-a10/40`；仅作状态/周期标签，不承载长句 |

### 14.8 验收与产物（原文摘要）

| 项 | 方法 | 结果 |
|---|---|---|
| CSS 括号配平 | Node 脚本（忽略注释/字符串后栈匹配） | **balanced: true**，0 处失配；文件 142,355 B / 4,134 行 |
| BOM / U+FFFD | Node `buf[0]` 与 `text.includes('\uFFFD')` | **BOM: false，FFFD: false** |
| 旧变量仍定义 | 扫描 `mc-theme.css` + 其余 app 引用，比对旧变量清单（含 `--mc-hazard*`、`--mc-dn*`、`--mc-cool`、`--mc-neutral-0..10`、`--mc-paper-*`、`--mc-ink-*`、所有 `--mc-*-a*` 派生等 78 项） | **缺失 0**；全量 `--mc-*:` 定义 **195** 个；引用 131 个中仅有 3 个动态/跨文件变量未在主题定义：`--mc-v`（ui.js 内联 set）、`--mc-book-depth`（pages.js 内联 set）、`--mc-book-depth-c`（mc-app.css 行 284-285 定义） |
| 新 K 线 token | 暗色 `:root` / 亮色块分别检查 13 个 `--mc-k-*` | **missingKRoot: []，missingKLight: []** |
| 新类定义 | 11 个类/状态选择器 | **缺失 0**（`.mc-topnav` 59 处、`.mc-kline-*` 44 处） |
| 实机冒烟 `node test/mc-ui.js` | 23:10-23:11 首跑（48.1s）+ 23:13 终版 CSS 复跑（47.7s，Edge headless + 8851/9361） | **两次均 `ALL OK 198 checks`**，exit 0；13 页复检 0 空白 / 0 JS 错误 / 0 404 |
| 运行时 token | CDP `Runtime.evaluate`（`shot-ef/v03` 探针，1440×1000，Edge Edg/159.0.4402.55） | 暗：`bg #14161a`、`panel #1b1e24`、`card #242933`、`bone #f3f0e6`、`hazard #FFFA00`、`k-vol-up #ef6c5b`、`htmlBg rgb(20,22,26)`、`panelBg rgb(36,41,51)`、`bodyColor rgb(243,240,230)`、`body::before` 仅网格、`body::after` opacity .08；亮：`bg #f3f0e6`、`panel #fffdf7`、`bone #17191e`、`hazard #6f6700`、`k-down #1b7d44`、`colorScheme light`、`bodyColor rgb(23,25,30)` |
| 截图 | `shot-ef/v03/` + 探针输出 | `art-01-dark.png`（1410×905，复制自 `shot-ef/mc/01-overview.png`）、`art-02-light.png`（1440×1000，CDP 切 `data-theme=light` 并 `MCUI.go('overview')` 重绘）、`art-03-topnav-kline-light.png` / `art-04-topnav-kline-dark.png`（1440×1000，运行时注入的新类预览，非产品 DOM） |
| 探针脚本 | 临时目录 `D:\Baker\_art_v03_tmp\`（不在仓库工作区范围） | `check-css.js`（结构扫描）、`final-contrast.js`（WCAG）、`yellow.py`（黄面积）、`art-shot.js`（CDP 截图）；可重跑 |

### 14.9 已知限制 / 偏差

1. **ui 并行改动尚未合入时验证**：运行 `mc-ui.js` 与截图时 `index.html` / `ui.js` / `pages.js` / `mc-app.css` 仍是 v0.2 结构（未见 `.mc-topnav` / `.mc-kline-panel` 真实 DOM）。新类仅通过探针注入预览验证（art-03/04），未做真实页面集成验收；`mc-app.css` 的 `.mc-app` grid 行由 ui 负责安排，若 ui 把 `.mc-topnav` 放在 `.mc-rail` 内部或滚动容器内，需要再核对高度/粘性。
2. **chart.js v2 尚未改读新 K 线 token**：13 个 `--mc-k-*` 已在暗/亮定义并经 CDP 读取验证，但当前 `app/js/chart.js` 仍用自己的旧写法；画布实际换色需 chart 侧同步修改（本任务不改 JS）。
3. **亮色 `--mc-signal #FFFA00` 对比度 1.09**：仅作填充色（黄底 + `--mc-on-signal` 墨字 15.85:1），不用于亮底文字；亮底强调文字统一走 `--mc-hazard #6f6700`。`--mc-hazard-hi #8a8000` 在 `#fffdf7` 上 3.99，仅用于填充/边框（旧规则 `.mc-...` 1240-1241 行），请勿用作正文文字色。
4. **`--mc-k-grid` 刻意低对比**（暗 1.46 / 亮 1.51，对卡片）：作为网格装饰线，需可见但不抢蜡烛；若产品要求 3:1 非文本对比，可改亮色 `#b9b39f` / 暗色 `#4a5361`，但会提高网格存在感。
5. **K 线网格/图例黄色面积**：`k-crosshair`、`k-marker-trade` 为 signal 黄（十字线/成交标记），画布内像素不计入截图黄面积扫描（截图里画布仅覆盖部分区域，art-03/04 为手绘示意）；真实 K 线图黄面积预计仍低于 1%。
6. **旧变量名语义变化**：暗色 `--mc-hazard` 现为 `var(--mc-signal)`；`--mc-on-signal` 由 `#191919` 调为 `#15171c`（亮色 `#17191e`）；`--mc-card` 为新名，`.mc-card` 改用它；所有旧名仍在，旧页面依赖应无断色（运行时冒烟 13 页通过）。
7. **亮色下 `.mc-tag--cool` 等少量旧常量**：本次顺带把 `rgba(111,143,150,…)` 换成 `rgba(99,179,255,…)`；其余角色类保持 v0.2 原样。
8. **截图视口差异**：`art-01-dark` 来自 `mc-ui.js`（1410×905）；`art-02/03/04` 来自探针（1440×1000，Edge `--window-size=1440,1000` + `Emulation.setDeviceMetricsOverride`），因此上下排布略有差异属正常；`art-02` 亮色截图底部露出 v0.2 overview 的 CG 图（CG 资源不随主题变）。
9. **任务单 §13 编号**：本文档已有 §13（v0.2），本节顺延为 §14（同 v0.2 时 §12→§13 的先例）。
