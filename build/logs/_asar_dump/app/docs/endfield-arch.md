# MARGIN CALL · TALOS 0.1.0-exp — 架构与数据契约（冻结稿）

> 状态：**契约冻结**。`content` / `engine` / `ui` 三方按本文并行开发；任何偏离必须先改本文并广播，见 §11。
> 机器可读版本：`D:\EndfieldMC\data\arch.json`（纯数据、无注释、`require()` 可直接加载；本文与它冲突时**以本文为准**，json 随后同步）。
> 上游依据：`docs/mc-extract.md`（机制与数值，行号可直引）· `data/mc-spec.json`（机器可读数值）· `app/css/mc-theme.css`（视觉契约，已验收，**不得改动**）· `docs/theme-notes.md` §10（类名对齐表）。
> 风格来源：`D:\Baker\web\engine.js`（IIFE + prototype + `fromJSON` 兜底回填）与 `D:\Baker\web\save.js`（分槽命名 + 配额降级）。
> 版本：0.1.0-exp　路径：`D:\EndfieldMC`　日期：2026-12-14

---

## 0. 怎么读这份文档

| 你是 | 必读 | 可跳过 |
|---|---|---|
| `content`（世界观数据表） | §6 数据契约 MCData、§2 页面清单（页面要什么字段就造什么数据）、§11 | §5 内部实现、§8 存档细节 |
| `engine`（模拟引擎） | §3 状态形状、§4 日循环、§5 全部模块签名、§8 存档、§9 引擎断言 | §7 主题细节、§2 页面 DOM |
| `ui`（外壳与 13 页） | §2 页面清单与 DOM 骨架、§7 主题契约、§5 外部 API 表（只许调这些）、§9 UI 断言 | §5 内部模块、§6 枚举全表 |
| `qa` / `pack` | §9 测试契约、§10 打包、§12 交付检查表 | — |

三条硬规则（违反即返工）：

1. **数据只走 MCData，状态只走 S。** 引擎不许改 `MCData`（启动时深拷贝进 S，`Object.freeze` MCData）；UI 不许写 S（只调 MC.* 暴露的操作函数）。
2. **单一写者。** 每个字段只有一个模块被授权写（§3.5 写权表）；`journal[]` 的唯一写入口是 `MC.events.push()`。
3. **确定性。** 引擎内禁止 `Math.random()` / `Date.now()` / `new Date()`（仅 `meta.savedAt` 例外）。所有随机走 `MC.rng`，同 seed + 同操作序列 ⇒ 逐字节相同的 S。

---

## 1. 命名与文件纪律

### 1.1 全局对象

```
window.MC          // 门面（engine.js 建立），UI 唯一入口
window.MC.market   // market.js
window.MC.trade    // trade.js
window.MC.finance  // finance.js
window.MC.insurance// insurance.js
window.MC.supply   // supply.js
window.MC.events   // events.js
window.MC.score    // score.js
window.MC.rng      // rng.js
window.MC.hash     // hash.js（其实名 MCHash，见 1.3）
window.MCData      // data.js（content 交付，纯数据）
window.BakerFX     // terminal-fx.js（art 已交付，UI 直接调用，不改）
```

### 1.2 每个 JS 文件的骨架（照抄，别发明）

```js
/* MARGIN CALL · TALOS — <模块中文名>（无 DOM 依赖，可被 node 直接 require 测试） */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};                    /* 本模块导出面 */

  /* … 实现 … */

  root.MC.<模块名> = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- **禁止** ES module（`import`/`export`）、`fetch`、`import()`、CDN、构建期转译。原因：`app/` 必须能被 `file://` 直接打开（桌面壳与安卓 WebView 同源），见 §10。
- 编码 UTF-8 无 BOM；缩进 2 空格；单引号；行尾无分号依赖 ASI 的写法禁止（每句写分号）。
- 中文文案只在 `data.js` 与 `journal`/`news` 文本里；**代码注释用中文**，标识符用英文。
- 数字格式化只有 UI 层做（`fmt.money/fmt.pct/fmt.qty`），引擎返回裸 number。

### 1.3 同构装载（浏览器 script 顺序 / node require）

浏览器按 `index.html` 的固定顺序加载（§10.2）；node 下 `engine.js` 开头自己做依赖注入：

```js
var MC = root.MC = root.MC || {};
if (typeof require === 'function' && typeof module !== 'undefined' && module.exports) {
  try {
    MC.rng = require('./rng.js'); MC.hash = require('./hash.js');
    MC.events = require('./events.js'); MC.market = require('./market.js');
    MC.trade = require('./trade.js'); MC.finance = require('./finance.js');
    MC.insurance = require('./insurance.js'); MC.supply = require('./supply.js');
    MC.score = require('./score.js');
  } catch (e) { /* 浏览器下忽略 */ }
}
```

因此单测只写一行：`const MC = require('../app/js/engine.js');`

### 1.4 金额与精度

- 所有金额 `number`（double），**不做分单位整数化**（Baker 用分数、MarginCall 用 cents，两者都不抄；0.1.0 直接用 double + 显示层四舍五入）。
- 引擎出口处统一 `round2(x) = Math.round(x*100)/100`：`cash` / `mark` / `fee` / `tax` 必须 round2；`qty` 对股票取整，对商品/外汇允许 2 位小数。
- 比较一律用 `EPS = 1e-9`，禁止 `=== 0` 判断余额。

---

## 2. 页面清单（13 页）与数据依赖

### 2.1 外壳 DOM 骨架（ui 照抄，类名全部来自 mc-theme.css）

```html
<body class="mc">
  <div class="mc-app">
    <aside class="mc-rail">
      <div class="mc-rail__brand"><span class="mc-rail__mark">MC</span></div>
      <div class="mc-rail__name">TALOS</div>
      <nav class="mc-rail__nav" id="mc-rail-nav">
        <button class="mc-rail__btn on" data-page="overview" title="总览">
          <span class="mc-rail__ico">◧</span><span class="mc-rail__label">总览</span>
        </button>
        <!-- 其余 12 个同构；alert 用 <i class="mc-rail__badge">3</i> -->
      </nav>
      <div class="mc-rail__spacer"></div>
      <div class="mc-rail__ft"><span class="mc-rail__ver">0.1.0-exp</span></div>
    </aside>

    <header class="mc-top" id="top">
      <div class="mc-top__crumbs"><b>MARGIN CALL</b><span class="mc-dim">/</span><span id="mc-crumb">TALOS-II</span></div>
      <div class="mc-top__spacer"></div>
      <div class="mc-stat"><span class="mc-stat__l">日</span><span class="tbx-hud" id="tbx-hud"><b id="stats">D001</b> · <span id="mc-tod">09:00</span></span></div>
      <div class="mc-stat"><span class="mc-stat__l">净资产</span><span class="mc-stat__v" id="mc-equity">100,000.00</span></div>
      <div class="mc-stat" id="mc-pnl-stat"><span class="mc-stat__l">日变动</span><span class="mc-stat__v" id="mc-pnl">+0.00%</span></div>
      <div class="mc-stat mc-stat--hot" id="mc-margin-stat"><span class="mc-stat__l">保证金</span><span id="mc-margin">0.0%</span></div>
      <div class="mc-top__seg" id="top-speed">
        <button class="on" data-speed="1">×1</button><button data-speed="4">×4</button>
      </div>
      <div class="mc-top__acts">
        <button class="mc-btn mc-btn--sm" id="btn-fx">特效</button>
        <button class="mc-btn mc-btn--sm" id="btn-msg">消息<i class="mc-tag" id="mc-unread">0</i></button>
        <button class="mc-btn mc-btn--sm" id="btn-settings">设置</button>
        <button class="mc-btn mc-btn--sm" id="btn-save">存档</button>
        <button class="mc-btn mc-btn--primary mc-btn--sm" id="btn-next">▶ 下一回合</button>
      </div>
    </header>

    <main class="mc-main">
      <section class="mc-page on" id="page-overview"><!-- … --></section>
      <!-- 其余 12 个 .mc-page -->
    </main>
  </div>
  <div class="mc-scrim" id="mc-scrim"></div>          <!-- body 级：clip-path 会裁 fixed -->
  <div id="mc-toast-host"></div>
  <script src="js/rng.js"></script><!-- … 见 §10.2 -->
</body>
```

- `#top` 与 `#stats`、`#btn-next`、`#pane-market`、`#tbx-hud` 五个 id **必须存在**：`terminal-fx.js` 靠它们工作（`#stats` 里出现 `D\d+` 即被当成回合号；`#pane-market` 挂行情页根节点；`#tbx-hud` 挂 `.mc-top` 内的统计条）。缺失不报错，但特效不生效。

#### 表 2.1-A 外壳 id 绑定表（**冻结契约**，与 `app/index.html` 实测逐字一致）

| id | 宿主 | 写入方 | 内容格式 | 状态 |
|---|---|---|---|---|
| `#top` | `header.mc-top` | 只读锚点 | — | ✅ 冻结（terminal-fx 依赖） |
| `#stats` | `.tbx-hud` 内 `<b>` | `MC.ui.topbar` | `D001`（必须匹配 `D\d+`） | ✅ 冻结（fx 依赖） |
| `#mc-tod` | `.tbx-hud` 内 `<span>` | `MC.ui.topbar` | `HH:MM`，来自 `S.clock.hour/minute` | ✅ 冻结 |
| `#tbx-hud` | `.mc-top` 内统计条 | terminal-fx | fx 统计条根 | ✅ 冻结 |
| `#mc-equity` | `.mc-stat__v` | `MC.ui.topbar` | 净资产，2 位小数 + 千分位 | ✅ 冻结 |
| `#mc-pnl` | `#mc-pnl-stat .mc-stat__v` | `MC.ui.topbar` | 当日变动 `+x.xx%`；容器挂 `.mc-stat--up/--dn/--flat` | ✅ 冻结 |
| `#mc-margin` | `#mc-margin-stat`（默认 `.mc-stat--hot`） | `MC.ui.topbar` | 保证金占用率 `xx.x%` | ✅ 冻结 |
| `#mc-crumb` | `.mc-top__crumbs > span` | `MC.ui.page` | 当前页中文名 | ✅ 冻结 |
| `#mc-session` | 顶栏（ui 自定位置） | `MC.ui.topbar` | 存档态：`未存档` / `D012 已存` | ✅ 冻结 |
| `#mc-rail-day` | `.mc-rail` | `MC.ui.topbar` | rail 日读数 `D001` | ✅ 冻结 |
| `#mc-ver` | `.mc-rail__ver` | 启动时一次性写死 | `0.1.0-exp` | ✅ 冻结 |
| `#mc-rail-nav` | `nav.mc-rail__nav` | app.js | 13 个 `.mc-rail__btn[data-page]` 容器 | ✅ 冻结 |
| `#mc-risk-badge` / `#mc-news-badge` | `.mc-rail__btn` 内 `.mc-rail__badge` | `MC.ui.badges` | 角标数字，`0` 时隐藏 | ✅ 冻结 |
| `#mc-unread` | `#btn-msg` 内 | `MC.ui.badges` | 消息未读数 | ✅ 冻结 |
| `#btn-next` | `.mc-top__acts` | app.js（本章 §2.4 绑定表） | 下一回合 | ✅ 冻结（fx 依赖） |
| `#btn-save` / `#btn-settings` / `#btn-msg` / `#btn-fx` | `.mc-top__acts` | app.js | 存档 / 设置 / 消息 / 特效开关 | ✅ 冻结 |
| `#top-speed` | `.mc-top__seg` | app.js | 子按钮 `data-speed="1\|4"` | ✅ 冻结 |
| `#mc-main` | `main.mc-main` | 只读锚点 | 页面容器 | ✅ 冻结 |
| `#page-<id>` ×13 | `section.mc-page` | ui | 默认只有 `#page-overview` 带 `.on` | ✅ 冻结 |
| `#hd-<id>` ×13 | `.mc-page` 内 `h2` | `pages.js` | 页标题 | ✅ 冻结 |
| `#pane-<id>` ×13 | `.mc-page` 内 `div.mc-stack[data-body="<id>"]` | `pages.js` | 渲染宿主；`#pane-market` 是 fx 依赖的那个 | ✅ 冻结（`#pane-market` fx 依赖） |
| `#mc-scrim` | body 级 | `MC.ui.modal` | 模态遮罩（必须 body 级，`.mc-app` 的 `clip-path` 会裁 fixed） | ✅ 冻结 |
| `#mc-toast-host` | `#mc-toast-host.mc-toast-stack` | `MC.ui.toast` | toast 栈，`aria-live="polite"` | ✅ 冻结 |
| `#mc-boot` / `#mc-boot-pct` | body 级 | `app.js` | 启动遮罩 + 进度百分比 | ✅ 冻结 |

- 旧的 `top-*` 前缀 id 命名已**废弃**（不是别名，出现即为错误）：顶栏三个读数统一用 `mc-` 前缀（`#mc-equity` / `#mc-pnl` / `#mc-margin`），外层仍是 `#top`。`test/mc-ui.js` B 组与 §12.3 检查表按本表核对。
- 页面切换只改类：给新页加 `.on`、旧页去 `.on`（`.mc-page` 默认 `display:none`）。**不要**用 `display` 内联样式或重建 DOM。
- 13 个 rail 按钮在 84px 宽下**只显示图标**（`.mc-rail__label` 靠 CSS 处理）；`title` + `aria-label` 必须有。

### 2.2 13 页总表

| # | id | 页面 | 一句话职责 | 数据依赖（读 S 的哪些字段） | 主要动作（调 MC 的哪些函数） |
|---|---|---|---|---|---|
| 1 | `overview` | 总览 | 账户体检 + 今日要事 + 快捷下单 | `clock, cash, equity, peakEquity, positions, risk, news[0..5], journal[0..5], score, countries, companies` | `MC.step`, `MC.trade.preview`（仅预览）, 跳页 |
| 2 | `market` | 行情 | 全部可交易标的一览 + 分时 | `instruments[], countries[], news[]`（情绪）, `watch[]` | `MC.quote/quotes/depth/sentiment`，加入自选 |
| 3 | `trade` | 交易 | 盘口 60 档 + 下单票据 + 挂单 | `instruments[], positions[], orders[], cash, risk, settings` | `MC.trade.preview/order/trade/cancel` |
| 4 | `positions` | 持仓 | 逐仓明细 + 盈亏 + 平仓 | `positions[], cash, closed[], stats` | `MC.trade.closePosition`, `MC.repay` |
| 5 | `risk` | 风控 | 保证金/健康度/追保倒计时/压力测试 | `risk, positions, cash, settings.leverageByKind, news` | `MC.resolveCall`, `MC.finance.marginSnapshot` |
| 6 | `bank` | 银行 | 存贷/利率/资本充足/贷款台账 | `cash, loans, countries[].policyRate/banks, score.tier` | `MC.finance.deposit/withdraw/loanOpen/loanRepay`, `MC.finance.bankState` |
| 7 | `insurance` | 保险 | 医疗险投保/自付/健康 | `insurances[], cash, score` | `MC.insurance.insure/claim/health` |
| 8 | `supply` | 供应链 | 产能/利用率/库存/成本 | `companies[].supply, chains（MCData）, countries` | `MC.supply.tick`(只读快照)/`addUnit`/`upgrade` |
| 9 | `company` | 公司 | 财报表/股权/股息/上市状态 | `companies[]`（含 `financials, dividend, sharesHeld`）+ `instruments[]` | `MC.market.instrument`，分红日历只读 |
| 10 | `news` | 新闻 | 信息流 + 宏观日历 + 情绪 | `news[], countries[], score` | `MC.events.calendar`, 标记已读 |
| 11 | `journal` | 日志 | 全部流水（成交/费用/利息/税/追保） | `journal[], ledger, closed[]` | 导出文本、筛选（纯 UI） |
| 12 | `rank` | 排行 | 净资产榜 + 评分 + 声誉 + 周报 | `score, equity, startEquity, stats` | `MC.score.leaderboard/alerts` |
| 13 | `settings` | 设置 | 偏好 + 存读档 + 重启 | `settings, meta` | `MC.set`, `MC.save/load/slots/newGame` |

> 页面 id 与 URL hash 一致：`#overview`、`#market`…… `app.js` 启动时按 `location.hash` 恢复；安卓返回键映射为「回 overview」。

### 2.3 每页 DOM 骨架与组件映射

统一模板（所有页都用它，不要自己发明第二套）：

```html
<section class="mc-page" id="page-<id>">
  <div class="mc-page__hd">
    <h1>页面中文名</h1><span class="mc-sub">一行英文副标题</span>
    <div class="mc-spacer"></div>
    <div class="mc-page__acts"><button class="mc-btn mc-btn--sm">动作</button></div>
  </div>

  <div class="mc-kpi-strip"><!-- 3–5 个 .mc-kpi --></div>

  <div class="mc-split mc-split--narrow">
    <div class="mc-pane"><div class="mc-card">…主内容…</div></div>
    <div class="mc-pane mc-pane--scroll"><div class="mc-card">…侧栏…</div></div>
  </div>
</section>
```

各页专用组件（全部为既有类，**不得自造**）：

- **卡片类名（实测冻结）**：卡片唯一类名 `.mc-card`，子块 `.mc-card__hd / __bd / __ft`，变体 `.mc-card--hot / --flat`。`.mc-panel` **不是类**——`mc-theme.css` 里只有 `--mc-panel / --mc-panel-2 / --mc-panel-3` 三个**背景色令牌**；任何 DOM 上都不许挂 `.mc-panel`（旧稿「别名、两者都挂」的写法作废：实测 `ui.js` 全量只用 `.mc-card`，加别名反而会和令牌名混淆、并让 §9.2 B 组「不得自造类名」自相矛盾）。

| 页面 | 特有结构 | 用到的既定类 |
|---|---|---|
| overview | 账户 KPI 条、持仓迷你表、今日事件列表、追保横幅 | `.mc-kpi-strip/.mc-kpi`、`.mc-tbl`、`.mc-log`、`.mc-hazard-band` |
| market | 标的表（可排序）、走势 canvas、情绪条 | `.mc-tbl`（`th` 内 `.mc-caret`）、`.mc-chart>canvas`、`.mc-meter` |
| trade | 左：60 档盘口；中：票据；右：挂单表 | `.mc-tbl--dense`、`.mc-ticket(--buy/--sell)`、`.mc-field/.mc-input/.mc-seg`、`.mc-meter--thin`（档位深度条） |
| positions | 逐仓表 + 汇总 + 已平仓折叠 | `.mc-tbl(--zebra)`、`.mc-card__ft`、`.mc-tag` |
| risk | 健康度仪表 + 追保卡 + 压力测试表 | `.mc-meter--seg`、`.mc-card--hot`、`.mc-hazard-band--red`、`.mc-dialog`（补仓弹窗） |
| bank | 利率牌价、存贷票据、贷款台账、资本表 | `.mc-ticket--paper`、`.mc-tbl`、`.mc-meter-row` |
| insurance | 保单卡、健康条、理赔记录 | `.mc-card`、`.mc-meter`、`.mc-tag--ok`、`.mc-log` |
| supply | 产线表（利用率条）、库存表、成本拆解 | `.mc-tbl`、`.mc-meter--thin`、`.mc-kpi` |
| company | 公司选择器、财报表、股息日历 | `.mc-tabs`（选公司）、`.mc-tbl--full`、`.mc-sec` |
| news | 信息流（按日分组）、日历表、情绪读数 | `.mc-log__ln--ok/--warn/--bad`、`.mc-tbl`、`.mc-tag--blink`（高影响） |
| journal | 筛选条 + 流水表 + 金额着色 | `.mc-seg`（筛选）、`.mc-tbl--dense`、`.mc-up/.mc-dn` |
| rank | 排行榜表 + 评分拆解 + 周报 | `.mc-tbl`、`.mc-meter-row`、`.mc-card--flat` |
| settings | 表单组 + 存档槽列表 + 危险区 | `.mc-field/.mc-input/.mc-select/.mc-switch/.mc-btn--danger` |

### 2.4 页面刷新契约

- `ui.js` 只实现 `render(pageId, S)` 与 `patch(pageId, S)` 两个入口；`app.js` 在 `step` 完成 / 任一 MC 操作返回 `ok` 后调用 `render(当前页, MC.state())`。
- **每页 300ms 内渲染完**（12 档盘口 + 500 行日志需分页或惰性渲染；`.mc-pane--scroll` 自带滚动）。
- 数字着色：`S.settings.colorMode === 'red-up'` 时 `.mc-up` 表示涨（红）——CSS 默认即是；`'green-up'` 时给 `<body>` 加 `class="mc-flip-color"`，由 `mc-app.css`（UI 自己的文件）负责翻转，**不改 mc-theme.css**。
- 空态一律 `.mc-empty`（内含 `<b>` 一行 + 说明一行），加载态 `.mc-loading`，禁止 `alert()`。
- 错误提示：`MC.*` 返回 `ok:false` 时用 `.mc-toast--bad`（单条覆盖式，同时最多 1 条）。
- 破坏性操作（强平确认、删除存档、重开）必须 `.mc-dialog` + `.mc-scrim.on`，且焦点陷阱落在「取消」上。

---

## 3. 全局状态 S

### 3.1 完整 JSON 草图（新开局，`MC.newGame()` 的返回）

> 这是**唯一**的运行时状态根。`type` 列为 TS 风格注释，不是代码。所有字段都必须存在于 S（`fromJSON` 会补齐缺失字段，见 §8.4）。

```jsonc
{
  "v": 1,                                  // int    存档结构版本（=CONST.SAVE_VERSION）
  "seed": 20261214,                        // int    开局种子（重放用）
  "rng": 2567483615,                       // uint32 LCG 状态；所有随机都从这里推进
  "clock": {
    "tick": 1440,                          // int    day*1440 + hour*60 + minute —— 唯一真时间轴，所有到期/计时用它
    "day": 1,                              // int    当前日，= tick/1440；开局 D001，每 step +1
    "hour": 9,                             // int    0–23，日内时点（展示用；日终结算时取 24）
    "minute": 0                            // int    0–59（实测 app/js/engine.js:129 `clock:{tick,day,hour,minute}`）
  },                                       // ⚠️ clock 只有这 4 个字段；日只在 clock 里，**没有**顶层 day 字段；year/dayOfYear 为派生（day 推月日）、speed 在 S.settings
  "cash": 100000,                          // number 现金（可为负=融资余额）
  "equity": 100000,                        // number 派生：cash + Σ(qty*mark)，每阶段末重算
  "startEquity": 100000,                   // number 开局净资产（收益基准）
  "peakEquity": 100000,                    // number 历史峰值（回撤/评分用）
  "instruments": [ /* Instrument —— 行情运行期状态，见 3.2b */ ],
  "sentiment": { /* 情绪与待消费冲击，见 3.2b */ },
  "positions": [ /* Position，见 3.2 */ ],
  "orders": [ /* Order，见 3.2 */ ],
  "closed": [ /* ClosedTrade，见 3.2；cap 200 */ ],
  "loans": [ /* Loan，见 3.3 */ ],
  "insurances": [ /* Insurance，见 3.3 */ ],
  "companies": [ /* Company，见 3.4 */ ],
  "countries": [ /* Country，见 3.4 */ ],
  "news": [ /* News，见 3.4；cap 400 */ ],
  "journal": [ /* JournalEntry，见 3.4；内存 cap 500，存档 cap 300 */ ],
  "watch": ["TLX.NEU", "TLX.GLD"],         // string[] 自选，≤24 个
  "settings": { /* Settings，见 3.5 */ },
  "score": { /* Score，见 3.5 */ },
  "risk": { /* Risk，见 3.3 */ },
  "stats": {                               // 交易统计（评分输入）
    "trades": 0, "wins": 0, "losses": 0,
    "grossProfit": 0, "grossLoss": 0,
    "fills": 0, "slipBpsSum": 0, "maxDrawdown": 0
  },
  "ledger": {                              // 累计账（只增；UI 展示 + 评分用）
    "feesPaid": 0, "financingPaid": 0, "borrowPaid": 0,
    "taxPaid": 0, "dividends": 0, "insurancePaid": 0,
    "loanInterest": 0, "supplyCost": 0, "depositInterest": 0
  },
  "seq": { "order": 0, "fill": 0, "news": 0, "call": 0, "loan": 0, "claim": 0, "journal": 0, "event": 0 },
  "meta": {
    "version": "0.1.0-exp",
    "createdAt": "2026-12-14T13:00:00.000Z", // string 仅此一处允许真实时间
    "savedAt": null,                          // string|null
    "playedDays": 0,
    "codex": {}                               // string[] 已解锁图鉴 id（0.1.0 预留，空对象即可）
  }
}
```

### 3.2 数组元素：Position / Order / ClosedTrade

```jsonc
// Position —— 已成交的净头寸，每个 sym 至多一条（多空合并为有符号 qty）
{
  "id": "pos_7",          // string  pos_<seq>
  "sym": "TLX.NEU",       // string  品种代码（= Instrument.sym）
  "kind": "stock",        // enum    stock|commodity|crypto|bond|fx|index|future
  "qty": 120,             // number  正=多、负=空、0=已平（0 的要删掉，不留墓碑）
  "avgCost": 41.2,        // number  加权平均成本（不含费用；费用进 ledger）
  "mark": 43.05,          // number  最近一次日终标记价
  "openDay": 12,          // int     建仓日（加权更新时保留最早一日，用于长期/短期税判定）
  "borrowed": 0,          // number  已借入股数（空头>0；多空净额模型下 = max(0,-qty)）
  "realized": 0,          // number  本仓累计已实现盈亏
  "lev": 2                // number  建仓时账面杠杆（仅展示；保证金按 §3.6 统一口径）
}
```

```jsonc
// Order —— 挂单（市价单不落 orders，直接成交后只留 Fill/Journal）
{
  "id": "ord_3",          // string  ord_<seq>
  "day": 12,              // int     提交日
  "hour": 14,             // int     提交时点
  "sym": "TLX.NEU",       // string
  "side": "buy",          // enum    buy|sell
  "qty": 100,             // number  委托量
  "filled": 0,            // number  已成量
  "avgFill": 0,           // number  已成均价
  "type": "limit",        // enum    market|limit
  "limit": 42.5,          // number|null  限价（type=market 时 null）
  "tif": "day",           // enum    day|gtc   day=当日有效（step 末未成交即撤）
  "status": "open",       // enum    open|partial|filled|cancelled|rejected
  "frozenCash": 4250,     // number  买单冻结现金（=qty*limit，见 §5.2 冻结规则）
  "frozenShares": 0,      // number  卖单冻结股数
  "reason": ""            // string  拒单/撤单原因码（枚举见 §5.2 错误码）
}
```

```jsonc
// ClosedTrade —— 一次平仓（税与胜率统计的原子记录）
{
  "id": "cl_9",           // string
  "sym": "TLX.NEU", "kind": "stock",
  "qty": 40,              // number  平掉的数量（正数）
  "openDay": 12,          // int
  "closeDay": 30,         // int
  "holdDays": 18,         // int     closeDay-openDay
  "basis": 41.2,          // number  平仓部分成本
  "px": 45.0,             // number  成交价
  "gross": 152,           // number  (px-basis)*qty
  "fee": 0,               // number  佣金
  "tax": 68.4,            // number  资本利得税（§5.4）
  "net": 83.6,            // number  gross-fee-tax
  "term": "st"            // enum    st|lt
}
```

### 3.2b 数组元素：Instrument（运行期行情）/ Sentiment

```jsonc
// Instrument —— MCData 的种子 + 运行期行情（MC.market 唯一写"行情部分"）
{
  "sym": "TLX.NEU", "name": "北陆联合", "kind": "stock", "countryId": "CON",
  "currency": "CRD", "sector": "industrial", "companyId": "cmp_neu",
  "anchor": 41.2,          // number 初始合理价（MCData 种子）
  "fair": 41.2,            // number 当前合理价（随国家名义增长缓慢上移，日步进 ≤0.05%）
  "vol": 0.34, "beta": 1.1, "depth": 8000, "lot": 1, "spreadBps": 8,
  "commissionPct": 0, "borrowRate": 0.0001, "unit": "股", "tradeable": true,
  "open": 41.0, "high": 41.9, "low": 40.8, "last": 41.75, "prevClose": 40.9,
  "bid": 41.74, "ask": 41.76, "spread": 0.02,
  "bidSize": 820, "askSize": 640,     // number 一档挂量（由 depth 派生）
  "hours": [41.0, 41.2, …],           // number[24] 当日 24 个子步收盘价（强平取价用，必存）
  "hist": [ {d:1, o:41.0, h:41.9, l:40.8, c:41.75} ],  // cap 240，日线
  "halted": false, "suspendReason": ""
}
```

```jsonc
// Sentiment —— 情绪与"待消费冲击"（跨 step 存活，必须入存档）
{
  "pending": { "TLX.NEU": -0.021, "*": 0.006 },  // sym -> 待消费收益率（P2 累加、P1 消费后清零）
  "index": -16.2,                                 // number 情绪指数 = breadth*.6 + fund*.4
  "breadth": 0.34,                                // number (涨家数/总数-.5)*2
  "fund": 0.12,                                   // number 资金面代理（-1..1）
  "riskAppetite": 0.48,                           // number 0..1（影响 FX 波动与做市深度）
  "bySym": { "TLX.NEU": -0.21 },                  // number 每标的当日累计情绪（展示用）
  "updatedTick": 18720
}
```



### 3.3 数组元素：Loan / Insurance / Risk / MarginCall

```jsonc
// Loan —— 银行贷款（30 天还款周期，逾期 30/90 天升 Stage 2/3）
{
  "id": "loan_2",         // string  loan_<seq>
  "kind": "bank",         // enum    bank|card|mortgage
  "countryId": "CN",
  "principal": 50000,     // number  原始本金
  "balance": 48210.55,    // number  当前余额（含应计利息）
  "apr": 7.8,             // number  年化 %（政策利率+利差，下界 0.5、上界 30）
  "openedDay": 3,
  "termDays": 30,         // int     还款周期
  "nextDueDay": 33,
  "dpd": 0,               // int     逾期天数
  "stage": 1,             // 1|2|3   按 30/90 天
  "pd": 0.004,            // number  违约概率（用于 bankState 展示与不良预警）
  "lgd": 0.45,            // number  违约损失率
  "collateral": null,     // {kind:'securities'|'property'|'facility', value:number, haircut:number}|null
  "status": "active"      // enum    active|repaid|default
}
```

```jsonc
// Insurance —— 保险单（0.1.0 只做个人医疗险）
{
  "id": "ins_1",          // string  ins_<seq>
  "productId": "med.basic", // string MCData.insurance[].id
  "active": true,         // boolean
  "premiumMonthly": 80,   // number  月保费
  "copay": 200,           // number  每次冲击自付
  "startedDay": 5,
  "lastChargeDay": 5,     // int     上次扣费日（每 30 天扣一次）
  "health": 100,          // number  0–100
  "claims": [             // Claim[]，cap 24
    { "id": "clm_1", "day": 35, "cost": 2000, "copay": 200, "healthLoss": 0,
      "approved": true, "paid": 0, "note": "已理赔，自付 200" }
  ]
}
```

```jsonc
// Risk —— 账户风险口径缓存（每个 step 第 4/5 阶段重算，UI 只读）
{
  "grossExposure": 0,     // number  Σ|qty|*mark（多空同号相加，mc-extract §4.1）
  "netExposure": 0,       // number  Σ qty*mark（有符号）
  "maintenance": 0,       // number  grossExposure*0.04（追保线）
  "marginUsed": 0,        // number  grossExposure / 有效杠杆（§3.6）
  "marginAvail": 0,       // number  max(0, equity/杠杆下限 - marginUsed)，再夹现金约束
  "equityUsedPct": 0,     // number  marginUsed/max(1,equity)*100
  "health": 1,            // number  equity/max(1,maintenance)；<1 即触发
  "leverage": 2,          // number  生效的多头杠杆（settings.leverageByKind 按仓加权）
  "call": null,           // MarginCall|null  当前未结追保
  "calls": [],            // MarginCall[]    历史 cap 8
  "lastCheckTick": 0,     // int
  "breaches": 0,          // int     累计触发次数
  "liquidations": 0       // int     累计强平次数
}
```

```jsonc
// MarginCall —— 追保 episode（6 小时补仓窗 → 3 小时强平窗）
{
  "id": "mc_1",           // string  mc_<seq>
  "day": 12, "hour": 24,  // int     触发时点
  "tick": 18720,          // int
  "deficit": 1234.5,      // number  maintenance - equity（>0 即缺口）
  "required": 13234.5,    // number  补足到 maintenance*1.25 所需现金
  "deadlineTick": 19080,  // int     tick + 6*60（6 游戏小时）
  "deadlineDay": 13, "deadlineHour": 6,
  "status": "open",       // enum    open|cured|liquidating|liquidated|expired
  "curedAmount": 0,       // number  玩家补入的现金
  "actions": [],          // {tick, kind:'topup'|'reduce', amount}[]  cap 8
  "sold": []              // {sym, qty, px, notional, day, hour}[]            cap 24
}
```

### 3.4 数组元素：Company / Country / News / JournalEntry

```jsonc
// Company —— 静态种子（MCData）+ 运行期状态（S.companies），两者字段同名同义
{
  "id": "cmp_neu", "ticker": "NEU", "sym": "TLX.NEU",
  "name": "北陆联合", "countryId": "CN", "sector": "industrial",
  "shares": 20000000, "float": 8000000,        // number 总股本 / 流通股
  "price": 41.2, "prevClose": 40.9, "sharesHeld": 0,
  "mcap": 824000000,                            // number 派生 shares*price
  "financials": {
    "quarter": 3, "lastReportDay": 90,
    "revenue": 42000000, "netIncome": 3800000, "eps": 0.19,
    "ebitda": 6200000, "margin": 0.09,
    "assets": 88000000, "liabilities": 41000000, "equityBook": 47000000
  },
  "dividend": { "dps": 0.8, "yieldPct": 1.94, "payoutRatio": 0.3,
                "exDay": 0, "payDay": 0, "special": false },
  "supply": {                                   // supply.js 唯一写权
    "units": [ { "id": "u_1", "productId": "prd.turbine", "chainId": "chain.energy",
                 "capacity": 900, "utilization": 0.72, "staff": 340, "tech": 1.0 } ],
    "inventory": { "prd.turbine": 1200 },       // productId -> 数量
    "lastRunDay": 0
  },
  "listed": true, "ipoDay": 0, "employees": 12000, "wageBillYear": 960000000,
  "sentiment": 0                                // number -1..1（公司专属情绪，MC 已关闭其对股价的 tilt）
}
```

```jsonc
// Country —— 宏观状态（5 个，种子来自 MCData）
{
  "id": "CN", "name": "协约国", "currency": "CRD", "flag": "cn",
  "population": 1140000000, "gdpPerCapita": 13000, "gdp": 14820000,
  "growth": 2.0, "potentialGrowth": 2.0, "inflation": 2.0, "targetInflation": 2.0,
  "unemployment": 4.5, "nairu": 4.5,
  "policyRate": 4.5, "prevPolicyRate": 4.5, "nextMeetingDay": 42,
  "debtToGdp": 0.63, "debtAnchor": 0.63, "fiscalBalance": -0.025,
  "fxRate": 1.0, "fxVol": 0.0008, "approval": 55, "confidence": 60,
  "updatedDay": 1,
  "history": [ { "day": 1, "inflation": 2.0, "unemployment": 4.5, "growth": 2.0, "policyRate": 4.5 } ], // cap 240
  "banks": {                                    // 玩家自有行（每国一家，0.1.0 简化）
    "car": 0.12, "leverageRatio": 0.08, "deposits": 0, "loans": 0,
    "status": "well",                           // well|adequate|under|critical
    "levyPerYear": 0.0005, "ownerSpreadPp": 0, "resolutionDay": 0
  }
}
```

```jsonc
// News —— 一条信息（宏观/公司/传闻/市场/监管/供应）
{
  "id": "n_12", "day": 12, "hour": 9,
  "kind": "macro",              // enum  macro|company|rumor|market|regulation|supply
  "scope": { "countryId": "CN", "companyId": null, "sym": null },
  "source": "wire",             // enum  wire(通讯社)|internal(内参)|dark(黑市暗语)|filing(披露)
  "title": "协约国 CPI 意外上行 0.3pp",
  "body": "统计局公布……",
  "sentiment": -0.35,           // number -1..1（负=利空）
  "magnitude": 0.35,            // number 0..1 强度（≥0.5 → 高影响标签）
  "decayPerDay": 0.20,          // number 每日衰减比例
  "impact": { "inflation": -0.12 },  // 宏观冲击键：rate|inflation|employment|gdp
  "highImpact": false,
  "rumor": null,                // null | {pending,trueChance,settleDay,resolvedDay,wasTrue}
  "read": false
}
```

```jsonc
// JournalEntry —— 唯一流水（journal 的唯一写入口是 MC.events.push）
{
  "id": "j_88", "day": 12, "hour": 14, "tick": 18480,
  "kind": "trade",     // enum  trade|order|fill|fee|tax|interest|dividend|margin|liquidation|
                       //       news|score|bank|insurance|supply|save|system
  "level": "info",     // enum  info|ok|warn|bad
  "text": "买入 TLX.NEU 120 股 @ 41.20",
  "amount": -4944,     // number 对现金的影响（正=入账、负=出账）；非现金事件填 0
  "sym": "TLX.NEU",    // string|null
  "refId": "fill_4"    // string|null  关联对象 id
}
```

### 3.5 Settings / Score

```jsonc
// Settings —— 玩家偏好（MC.set 白名单写入；存档必带）
{
  "theme": "talos-dark",        // 固定
  "locale": "zh-CN",
  "moneyDigits": 2, "pctDigits": 2,
  "colorMode": "red-up",        // enum  red-up|green-up
  "fxLevel": "low",             // enum  off|low|mid|high   → BakerFX.setFx
  "motion": true,               // boolean → body.mc-motion-off 的反面
  "autoSave": true,             // 每个 step 后写 auto 槽
  "defaultLeverage": 2,         // 1–20
  "leverageByKind": { "stock": 2, "commodity": 1, "crypto": 1, "bond": 1, "fx": 1, "index": 2, "future": 5 },
  "defaultOrderType": "limit",  // market|limit
  "depthLevels": 60,            // 展示档位（10–60）
  "confirmStep": true,          // 有未平仓挂单/追保时二次确认
  "showTips": true,             // 首次进入页显示 .mc-kbd 提示
  "hotkeys": true
}
```

```jsonc
// Score —— 评分（§18 mc-extract：五因子 + 七档声誉 + 排行榜 + 告警）
{
  "value": 0,                   // number 0–100 财富/声誉综合分
  "tier": 0,                    // int    0–6
  "tierName": "Pariah",         // 七档名，见 §5.7
  "skill": 0.4,                 // number 0–1 交易员技能（指数平滑 0.1）
  "skillLabel": "Novice",       // Novice|Developing|Competent|Skilled|Master
  "components": { "winRate": 0, "payoff": 0, "drawdownScore": 1, "breadth": 0, "executionAdjust": 0 },
  "exec": { "fills": 0, "slipBpsSum": 0, "avgSlippageBps": 0 },
  "history": [ { "day": 1, "value": 0, "tier": 0 } ],   // cap 60
  "lastUpdateTick": 0,
  "leaderboard": [ { "rank": 1, "id": "npc_1", "name": "黑石", "type": "fund",
                     "style": "宏观", "netWorth": 4200000000, "gap": 4199900000 } ],  // cap 12
  "leaderboardTick": 0,
  "alerts": [ { "code": "cash_ratio", "level": "warn", "text": "现金占净资产 >60%", "day": 12 } ]
}
```

### 3.6 派生量与统一口径（engine 必须按此实现，测试按此断言）

| 量 | 公式 | 出处 / 口径 |
|---|---|---|
| `equity` | `cash + Σ(qty*mark)` | 简单加总，含空头负市值 |
| `grossExposure` | `Σ abs(qty)*mark` | mc-extract §4.1（多空同号相加） |
| `netExposure` | `Σ qty*mark` | 有符号 |
| `maintenance` | `grossExposure * 0.04` | `GuideContent.cs:2982`，常量 `CONST.MAINT_PCT` |
| `marginUsed` | `Σ abs(qty)*mark / lev(kind)` | 统一成一套费率表（§21.3-4 建议），`lev` 取 `settings.leverageByKind[kind]` |
| `health` | `equity / max(1, maintenance)` | <1 → 追保；UI 用 `.mc-meter--seg` 显示，`>2` 显示 100% |
| `buyingPower` | `min(cash, marginAvail) ` 中可用部分 | `maxQty = floor(min(buyingPower, cash_ok) / ask)`；空头 `shortRoom = float_held` |
| 融资年化 | `clamp(policyRate + 2.8, 0.5, 30)` % | `PlayerPortfolio.cs:167-174`；日率 `apr/100/365` |
| 融资计提基数 | `max(0, -cash)` | `PlayerPortfolio.cs:3765-3776` |
| 借券日费 | `abs(min(0,qty)) * mark * borrowRate` | 股票 `0.0001`、宏观类 `0.0002` |
| 佣金 | `notional * commissionPct[kind]` | 股票/期货 **0**；商品 .0008 / 加密 .0025 / 债券 .0010 / 外汇 .0005 |
| 资本利得税 | `max(0,st净额)*0.45 + max(0,lt净额)*0.25`，`holdDays>=365 ⇒ lt` | `GuideContent.cs:5542/5536`；亏损结转 5 年（`lossCarry`） |
| 存款年化 | `policyRate + ownerSpreadPp`（夹 −5~+3pp） | `DepositRules.cs:33/35`，默认 spread 0 |

**口径调整表**（与 mc-extract 的差异，必须遵守，因为 tick≠分钟）：

| mc-extract 原值 | TALOS 采用 | 理由 |
|---|---|---|
| 1 tick = 1 游戏分钟，单 tick 价格限幅 ±10% | **1 小时限幅 ±10%**，日限幅由 24 个子步自然形成（理论 ±10% 复利亦不封顶，实际靠均值回归抑制） | 0.1.0 的 `step` = 1 天，日内按 24 个子步滚价；保留「单步不能跳空」的原意 |
| 追保窗口 6 游戏小时 | 保留 `deadlineTick = tick + 360`，但**判定发生在下一次 step 的价格阶段**（第 6 小时处） | 玩家只有「一个回合」的反应时间，与回合制相容（见 §4.4 时序） |
| 强平卖出窗口 3 游戏小时 | 保留：强平在日内 h≈6–9 三小时内分批吃深度 | 同上 |
| 期货/期权/互换/ETF/暗池/对冲基金 | **0.1.0 不做**（`scope.deferred`），但 `kind` 枚举与 `future` 定价入口保留 | 见 mc-extract §21.2 |
| 股票/宏观两套保证金与佣金 | **统一成一套**：`kind → commissionPct/borrowRate` 表 | mc-extract §21.3-4 |
| 政策利率缺省 4.5 / 融资 spread 2.8 字面量 | 统一进 `CONST`（`FIN_SPREAD_PP=2.8`、`FIN_APR_MIN=0.5`、`FIN_APR_MAX=30`） | mc-extract §21.3-5 |

### 3.7 字段写权表（单一写者；越权写 → 返工）

| 字段 | 唯一写者 | 读的人 |
|---|---|---|
| `cash` | `MC.trade`（成交）、`MC.finance`（计息/税/存贷/分红/强平）、`MC.insurance`（保费/理赔）、`MC.supply`（成本） | 全部 |
| `positions[]` | `MC.trade` | 全部 |
| `orders[]` | `MC.trade` | trade/positions |
| `closed[]`、`stats` | `MC.trade`（自动写税与胜率） | positions/rank |
| `loans[]` | `MC.finance` | bank/rank |
| `insurances[]` | `MC.insurance` | insurance/overview |
| `companies[]` | `MC.supply`（`supply.*`）、`MC.events`（`financials/dividend` 的日历字段）、`MC.market`（`price/prevClose`） | company/supply |
| `countries[]` | `MC.events`（宏观与央行） | market/bank/news |
| `news[]` | `MC.events` | news/market/overview |
| `journal[]` | **`MC.events.push`（唯一入口）** | journal/overview |
| `risk.*` | `MC.finance.marginSnapshot` | risk/overview/trade |
| `score.*` | `MC.score` | rank/overview |
| `settings` | `MC.set`（UI 只能走它） | 全部 |
| `clock/seq/rng/meta` | `MC.engine` | 全部 |
| `instruments[]`（行情部分） | `MC.market` | 全部 |

---

## 4. 日循环（`MC.step`）

### 4.1 step 契约

```
MC.step(opts) → StepResult
opts = { autoSave?: boolean=true, dryRun?: boolean=false, label?: string }
```

- 一次 `step` **恰好推进 1 个交易日**（24 小时 = 1440 tick）。玩家的所有操作（下单/平仓/存取/投保…）都发生在两个 step 之间，**不消耗 tick**（回合制）。
- `dryRun:true` 时在 `S.cloned()` 上跑完整八阶段并把结果返回，**不改真实 S**（用于 UI「预估下一日」和测试；clone 必须深拷贝，用 `JSON.parse(JSON.stringify())`）。
- 原子性：`step` 内部抛异常时，engine 捕获 → 用 `S.__snap`（step 开头做的深拷贝）回滚 → 返回 `{ok:false, code:'E_STEP_FAULT', msg, at:phaseName}`。**不允许留下跑了一半的 S。**
- 破产：若 `equity <= 0` 连续出现在 P4 两次，或 `cash < -1e9`，置 `flags.bankruptcy=true`，`score.tier` 保留但 UI 弹 `.mc-dialog` 强提示；0.1.0 **不做** Game Over 强制终止（实验性应用，允许继续观察）。

### 4.2 八阶段总表（顺序不可调换）

| 阶段 | 名称 | 执行者 | 写入 | 产生 journal kind | 备注 |
|---|---|---|---|---|---|
| P0 | 就绪/日切 | `engine` | `clock.*, meta.playedDays` | `system` | 破产与状态校验在这里 |
| P1 | 价格 | `MC.market.tick` | `instruments[]`、`companies[].price` | `market`（仅异常/停牌） | 内含 24 子步与挂单撮合 |
| P2 | 事件 | `MC.events.tick` | `news[], countries[], companies[].financials/dividend` | `news` | 宏观冲击在**次日** P1 生效 |
| P3 | 结算/计息 | `MC.finance.accrue` | `cash, loans[], ledger, insurances[].lastChargeDay, companies[].supply` | `interest, fee, supply, bank` | 撤销过期 day 单也在这里 |
| P4 | 保证金检查 | `MC.finance.checkMargin` | `risk.*` | `margin` | 只在日终做一次 |
| P5 | 强平 | `MC.finance.liquidate` | `positions[], cash, risk.*, closed[]` | `liquidation, trade, fee, tax` | 只处理 deadline 已过的 call |
| P6 | 分红 | `MC.finance.dividends` | `cash, ledger.dividends` | `dividend` | 除息→价格下调发生在次日 P1 |
| P7 | 评分 | `MC.score.update` | `score.*` | `score`（仅档位变化时） | 排行榜每 60 tick 刷新 |
| P8 | 存档 | `engine` | `localStorage['mc.talos.0.1.0-exp.auto']` | `save`（失败时 `bad`） | `settings.autoSave=false` 时跳过 |

### 4.3 P1 价格阶段（`MC.market.tick(S)`）

对 `h = 0..23` 循环（`S.clock.hour = h`），**先算全部标的再撮合挂单**：

1. **除息下调**：若 `company.dividend.exDay === S.clock.day` 且 `h === 0`，该股 `open` 乘 `(1 - dps/last)`，记一条 `journal{kind:'dividend', level:'info'}`（金额留到 P6 到账）。
2. **每标的每小时收益**：
   ```
   fair      = anchor * (1 + nominalGrowthDecay)          // anchor 缓慢跟随国家名义增长，日步进 ≤0.05%
   base      = KAPPA * (fair/last - 1) / 24               // KAPPA=0.08 均值回归
   macro     = beta * (country.growth - COUNTRY_POT) / 100 / 24 * BETA_SCALE   // BETA_SCALE=1.0
   news      = S.sentiment.pending[sym] / 24               // 昨日未消化的情绪（已在 P2 累加）
   idio      = rng.norm() * vol / Math.sqrt(365) / Math.sqrt(24)
   r         = clamp(base + macro + news + idio, -0.10, +0.10)   // 口径：小时限幅 ±10%
   last'     = round2(max(0.01, last * (1 + r)))
   ```
   `vol` 为年化波动（`MCData.instruments[].vol`）；`beta` 默认 1.0（宏观品种 0.3–1.6）。
3. **更新盘口**：`spread = max(priceTick, round2(last * spreadBps/10000))`；`bid = last - spread/2`、`ask = last + spread/2`（再按 `priceTick=0.01` 取整）；`high/max`、`low/min`；`hours[h] = last`。
4. **挂单撮合**（`MC.trade.settleOpenOrders(S, h)`）：见 §5.2。撮合顺序：买单按 `limit` 降序、卖单按 `limit` 升序；同一小时内**先处理价格穿过的单**，成交价=挂单价（做价方），吃对手盘口深度并计滑点。
5. 24 小时后 `prevClose = 昨日 last`、`open = hours[0]`，写 `hist.push({d, o, h, l, c})`（cap 240）。
6. 停牌保护：`halted===true` 的标的跳过定价（0.1.0 仅公司退市时置位，正常不触发）。

> **确定性要求**：所有 `rng.norm()` 调用顺序固定为「按 `instruments[]` 的数组序，再按小时升序」——顺序变了就不是同一个游戏了。测试用固定 seed 断言具体数值。

### 4.4 P2 事件阶段（`MC.events.tick(S)`）

执行顺序（同一天命中多个时按此优先级，**每条都要能独立触发**）：

1. **日历固定事件**（按 `day % cadence` 或 `nextMeetingDay === day` 判定）：
   `CPI/通胀` 30 天 → `失业率` 30 天 → `GDP/增长` 90 天 → `央行会议` 42 天（错峰 ±3 天，`seed` 决定偏移）→ `公司财报` 90 天（每股错峰）→ `股息宣告`（季度，`exDay/payDay` 排期）。
2. **随机事件**（`MCData.events[]` 加权抽签，每天 `EVENTS_PER_DAY = 1 + (rng < 0.35 ? 1 : 0)` 条；高影响事件 `highImpact` 概率 `HIGH_IMPACT_P = 0.12`）。
3. **传闻**：每 `3 + rng.int(3)` 天最多 3 条；`settleDay = day + 2 + rng.int(3)`；到 `settleDay` 时按 `trueChance=0.55` 决定真伪，为真则按事件本体结算并追加一条确认新闻。
4. **宏观冲击落地**：`impact` 键按 `权重 × magnitude` 改动 `countries[]`：
   `rate: -0.30`、`inflation: -0.12`、`employment: -0.25`、`gdp: +0.20`（mc-extract §15，夹取 ±0.35）；
   政策利率只在**央行会议**改（`(target-rate)*0.3`，单次 ≤0.5pp，区间 [0,20]）。
5. **情绪累加**：`news.sentiment * news.magnitude` 累进 `S.sentiment.pending[sym]`（`sym='*'` 表示全市场），P1 消费后清零。
6. **衰减**：所有 `news[].magnitude *= (1 - 0.20)`，`< 0.02` 的从 `news[]` 移除（`journal` 不动）。
7. 每条新闻 `MC.events.push()` 写 `journal{kind:'news'}`（`level`：利空 `warn`、利好 `ok`）。

### 4.5 P3 结算/计息（`MC.finance.accrue(S)`）——内部顺序固定

```
0. 撤销过期挂单：orders[] 中 tif='day' 且未成交 → status='cancelled'，解冻 frozenCash/frozenShares，
   journal{kind:'order', level:'info'}；不改持仓。
1. 日终标记：positions[].mark = instruments[sym].last；companies[].price = sym 价格；
   重算 companies[].mcap。equity = cash + Σ(qty*mark)。
2. 融资利息：debit = max(0, -cash)；apr = financingApr(S)；cash -= round2(debit*apr/100/365)；
   ledger.financingPaid += 利息；journal{kind:'interest', level:'warn', amount:-利息}（利息 ≥0.01 才记）。
3. 借券费：每仓 Σ abs(min(0,qty))*mark*borrowRate → cash -= ；ledger.borrowPaid += ；
   journal{kind:'fee'}。
4. 存款利息：若 cash>0，cash += round2(cash * (policyRate+spreadPp)/100/365)；
   ledger.depositInterest += ；journal{kind:'bank', level:'ok'}。spreadPp 取本国 banks.ownerSpreadPp（clamp −5~+3）。
5. 贷款：每笔 active loan → balance *= (1+apr/100/365)；到达 nextDueDay → 从 cash 扣应还额
   （不足：dpd += max(0, 应付-现金)、stage 按 30/90 天升级、journal{kind:'bank', level:'bad'}）；
   扣成功则 dpd=0、stage=1、nextDueDay += 30。
6. 保险月费：每张 active 保单，若 day - lastChargeDay >= 30 → cash -= premiumMonthly；
   lastChargeDay = day；ledger.insurancePaid += ；journal{kind:'insurance'}。
7. 供应链：MC.supply.tick(S)：产线扣人工(收入的10%)与维护(5%)、仓储费(持有市值*0.00008/天)、
   产出进库存、收入按份额与价格影响 `clamp(1-0.6*share,0.5,1)` 计入 cash；
   ledger.supplyCost += ；journal{kind:'supply'}（亏损时 level='warn'）。
8. 重算 equity/peakEquity（peak 只增）。
```

### 4.6 P4 保证金检查（`MC.finance.checkMargin(S)`）

```
risk = MC.finance.marginSnapshot(S)            // 全部字段按 §3.6 公式重算
breach = risk.health < 1
if (!breach) { 若 risk.call 存在且 status='open' → status='cured'（自动痊愈，记 journal）；
                risk.call = null；返回 }
if (breach && (!risk.call || risk.call.status !== 'open')) {
   if (risk.calls 中最近一条的 tick > S.clock.tick - 360) → 不重复开（同 episode 1 天内不重开，mc-extract §4）
   else 开 call：deficit = maintenance - equity；required = maintenance*1.25 - equity；
        deadlineTick = tick + 360；calls.push(call)（cap 8，超出丢最旧）；
        risk.call = call；risk.breaches++；journal{kind:'margin', level:'bad'}
}
if (breach && 已有 open call) → 只更新 deficit/required（不重置 deadline）
```

### 4.7 P5 强平（`MC.finance.liquidate(S)`）

- 只处理 `risk.call.status === 'open'` 且 `deadlineTick <= S.clock.tick`（即 6 小时窗已过；玩家按「下一回合」= 放弃补仓）。
- 因 P1 已生成全天 24 小时价格，强平按 `deadlineHour` 起的 **3 个小时**取价：`px_h = instruments[sym].hours[min(h, 23)]`。
- 卖出顺序：`health` 修复效率优先 = 按 `abs(qty)*mark` 降序（先卖最大的风险敞口），同规模时先卖浮亏最大的。
- 每次卖 `qty_i = ceil(总需卖出 * 1/3)`，检查 `equity` 是否恢复到 `maintenance*1.25`，到位即停（避免过度卖出）。
- 成交走 `MC.trade.fill`（吃 `depth` 的 60 档、计滑点与佣金与税），写 `call.sold[]`、`risk.liquidations++`；`status='liquidated'`。
- 若卖光仍不够 → `status='expired'`，`cash` 允许转负（欠款按融资计息），`flags.bankruptcy=true`。
- 玩家主动补仓：`MC.resolveCall(callId,'topup',{amount})` → `cash += amount`（从外部资金注入，记 `ledger` 不动、`call.curedAmount += amount`）；`'reduce'` → 立即按同一算法卖，但 `status='cured'`。两者都需在**下一回合前**调用。

### 4.8 P6 分红（`MC.finance.dividends(S)`）

- 对每个持仓 `pos.kind==='stock'` 且 `company.dividend.payDay === S.clock.day` 且 `qty>0`：
  `gross = qty * dps`；`tax = gross * 0.20`（股息税 20%）；`net = gross - tax`；`cash += net`；`ledger.dividends += net`；`journal{kind:'dividend', level:'ok', amount:+net}`。
- 空头分红：`qty<0` 时 `cash -= gross`（补付股息），记 `level='warn'`。
- `special=true` 的特别股息不重复计税（并入同一条）。

### 4.9 P7 评分（`MC.score.update(S)`）

严格按 mc-extract §18 的常量与公式实现（见 §5.8 的签名与公式表）：技能指数平滑 `α=0.1`、评分五因子加权 `0.35/0.25/0.25/0.15` + `executionAdjust`、档位七档、排行榜每 60 tick、告警三条。

### 4.10 P8 存档（`engine`）

`settings.autoSave && !opts.dryRun` → `MC.save('auto')`；失败（配额/序列化）时 `flags.saveFailed=true` + `journal{kind:'save', level:'bad'}`，并**退回裁剪重试**（§8.5）。

### 4.11 不变量（测试逐条断言）

| # | 不变量 |
|---|---|
| I1 | `equity === round2(cash + Σ(qty*mark))`（每阶段末；容差 0.01） |
| I2 | `positions[]` 中不存在 `qty===0` 的元素；`orders[]` 中不存在 `status∈{filled,cancelled,rejected}` 的元素（结案即移出） |
| I3 | `orders[].frozenCash` 之和 ≤ `cash + Σ 融资额度`；冻结释放后现金守恒 |
| I4 | 现金守恒：`cash_end - cash_start === Σ journal.amount`（同一 step 内所有 `amount` 之和，容差 0.02） |
| I5 | `news.length ≤ 400`、`journal.length ≤ 500`、`closed.length ≤ 200`、`risk.calls.length ≤ 8` |
| I6 | 任何价格 `> 0`；任何单小时 `|r| ≤ 0.10`；`bid <= ask` |
| I7 | 同 seed + 同操作序列 ⇒ `JSON.stringify(S)` 完全一致（重放测试） |
| I8 | `dryRun` 前后真实 `S` 的 `JSON.stringify` 不变 |
| I9 | `risk.health === equity / max(1, maintenance)`（容差 1e-6） |
| I10 | 非 `stock` 持仓不参与 P6 分红；`payDay` 唯一 |

### 4.12 事件总线（engine → UI）

`MC.on(type, fn) → off()`；`step` 过程中按序 `emit`：

| type | payload | 时机 |
|---|---|---|
| `step:start` | `{day}` | P0 后 |
| `step:phase` | `{phase:'price'\|'news'\|'settle'\|'margin'\|'liquidate'\|'dividend'\|'score'\|'save'}` | 每阶段开始 |
| `step:done` | `StepResult` | P8 后 |
| `trade` | `{fill, position, cash}` | 成交 |
| `order` | `{order}` | 提交/撤单/拒单 |
| `margin` | `{call}` | 开/结/强平 |
| `news` | `{item}` | 新新闻 |
| `score` | `{value, tier, delta}` | 档位或分值变化 |
| `save` | `{slot, ok, bytes}` | 存档完成 |
| `error` | `{code, msg}` | 任何 `ok:false` |

UI 只订阅 `step:done` 做整页 render，其它事件用于局部动画（`BakerFX.advanceTurn`、`.mc-toast`）。

---

## 5. 模块文件布局与 API

### 5.0 文件清单与归属

| 文件 | 归属 | 行数预算 | 职责 | 允许依赖 |
|---|---|---|---|---|
| `app/js/rng.js` | engine | ~60 | 确定性随机（LCG + Box-Muller 正态） | 无 |
| `app/js/hash.js` | engine | ~90 | 纯 JS SHA-256（存档校验）+ FNV-1a（去重） | 无 |
| `app/js/data.js` | **content** | ~600 | `window.MCData`（纯数据、深度冻结） | 无 |
| `app/js/events.js` | engine | ~320 | 日历/新闻/传闻/宏观/`push()` 唯一流入口 | rng, hash |
| `app/js/market.js` | engine | ~380 | 定价/盘口/标记/情绪 | rng |
| `app/js/trade.js` | engine | ~420 | 预览/下单/撮合/成交/平仓/费用/税基 | market, events |
| `app/js/finance.js` | engine | ~400 | 计息/保证金/强平/分红/银行/税 | market, trade |
| `app/js/insurance.js` | engine | ~200 | 投保/月费/冲击/理赔/健康 | events |
| `app/js/supply.js` | engine | ~260 | 产线/成本/价格影响/库存 | market |
| `app/js/score.js` | engine | ~280 | 技能/评分/档位/排行/告警 | 无（只读 S） |
| `app/js/engine.js` | engine | ~500 | 门面 + 八阶段编排 + 存读档 + 事件总线 | 以上全部 |
| `app/js/terminal-fx.js` | art（已交付） | — | 特效层，**不改** | 无 |
| `app/js/ui.js` | ui | ~700 | 路由/渲染/格式化/表格/图表 | MC, BakerFX |
| `app/js/pages.js` | ui | ≤1200（整文件，13 个 renderer） | 13 个页面渲染器（`window.MCPages[id] = {render, patch, mount}`） | MC, MCUtil |
| `app/js/app.js` | ui | ~200 | 启动、事件绑定、快捷键、错误兜底 | 全部 |

**禁循环依赖**：`rng/hash → events → market → trade → finance`，`insurance/supply` 只依赖 `events/market`，`score` 不依赖任何模块，`engine` 依赖全部。`market` 不许调 `trade`（挂单撮合由 engine 在 P1 内调用 `trade.settleOpenOrders` 编排，而非 market 内联）。

### 5.1 门面 `window.MC`（UI 唯一入口）

> `MC.trade` 是「函数 + 命名空间」混合体：`MC.trade(req)` 是便捷式（用内部状态），`MC.trade.preview(S,req)` 等命名空间方法**必须显式传 S**（引擎/测试用）。UI 只允许用便捷式与只读查询。

```js
/* ── 生命周期 ───────────────────────────────────────────── */
MC.version                                  // '0.1.0-exp'
MC.CONST                                    // 冻结常量表（§12 附录 A），只读
MC.errors                                   // { E_XXX: '中文说明' }（§5.10）
MC.newGame(opts?)            → S            // opts={seed?:int, cash?:number, countries?:string[], name?:string}
MC.reset()                   → S            // 等价 newGame(已保存的 seed)
MC.state()                   → S            // 活引用；UI 只读，禁止赋值/改数组
MC.data()                    → MCData       // 冻结的原始数据（切换公司列表等用）
MC.step(opts?)               → StepResult   // §4.1；opts={autoSave?, dryRun?}
MC.on(type, fn)              → off()        // 事件总线，§4.12
MC.emit(type, payload)       → void         // 仅供 engine 内部

/* ── 交易（写） ──────────────────────────────────────────── */
MC.trade(req)                → TradeResult  // 便捷式：req 见 5.2.1；市价立即成交、限价入 orders
MC.order(req)                → OrderResult  // 显式「挂单」语义：总是入 orders（type=market 也按盘口分批）
MC.cancel(orderId)           → OrderResult  // 撤单，解冻
MC.borrow(req)               → BorrowResult // req={sym, qty} 借券（做空前置）
MC.repay(req)                → RepayResult  // req={sym, qty} 还券

/* ── 保险/银行（写） ─────────────────────────────────────── */
MC.insure(req)               → InsuranceResult // req={productId:string, on?:boolean=true}
MC.claim(req)                → ClaimResult     // req={claimId:string}
MC.bank(req)                 → BankResult      // req={op:'deposit'|'withdraw', amount:number}
MC.loan(req)                 → LoanResult      // req={op:'open'|'repay', amount?, loanId?, termDays?}
MC.resolveCall(callId, action, opts?) → CallResult  // action:'topup'|'reduce'；opts={amount?}

/* ── 只读查询（UI 高频调用，必须 O(1)~O(n) 无副作用） ─────── */
MC.quote(sym)                → Quote|null
MC.quotes(syms?)             → Quote[]       // 省略=全部可交易标的
MC.instrument(sym)           → Instrument|null
MC.depth(sym, levels?)       → DepthBoard    // levels 默认 settings.depthLevels
MC.sentiment()               → Sentiment
MC.buyingPower()             → BuyingPower
MC.margin()                  → Risk
MC.preview(req)              → TradePreview  // = MC.trade.preview(MC.state(), req)
MC.set(patch)                → {ok, code, settings}   // 白名单键见 §5.1.1
MC.slots()                   → SlotInfo[]
MC.save(slot?)               → SaveResult
MC.load(slot?)               → LoadResult
MC.hash(str)                 → hex           // SHA-256 hex（调试/校验用）
MC.fmt                       → { money, pct, qty, day, signed }  // UI 共用格式化（实现放 ui.js，engine 仅占位）

/* ── 结果信封（所有写操作统一） ──────────────────────────── */
{ ok:true,  code:'OK',      msg:'',  ...载荷 }
{ ok:false, code:'E_MARGIN', msg:'保证金不足', need:1234.5 }
```

#### 5.1.1 `MC.set` 白名单

`colorMode`、`moneyDigits`、`pctDigits`、`fxLevel`、`motion`、`autoSave`、`defaultLeverage`（1–20 夹取）、`leverageByKind`（逐 key 夹 1–20）、`defaultOrderType`、`depthLevels`（10–60）、`confirmStep`、`showTips`、`hotkeys`。**任何其它键 → `E_SET_KEY`**。写入后 `emit('settings', settings)` 并立即 `MC.save('prefs')`（独立轻量槽，只存 settings+meta.version）。

### 5.2 `MC.trade`（`app/js/trade.js`）

#### 5.2.1 请求与结果结构

```js
/* 交易请求（MC.trade / MC.order / MC.preview 共用） */
req = {
  sym:  'TLX.NEU',          // string 必填
  side: 'buy',              // enum   buy|sell
  qty:  100,                // number >0（股票取整；商品/外汇允许 2 位小数）
  type: 'limit',            // enum   market|limit，默认 settings.defaultOrderType
  limit: 42.5,              // number 必填当 type='limit'
  tif:  'day',              // enum   day|gtc，默认 day
  lev:  2,                  // number 可选，默认 settings.leverageByKind[kind]；夹 1–20
  note: ''                  // string 可选，写进 journal
}

/* 交易结果 */
TradeResult = {
  ok: true, code: 'OK',
  order: Order|null,        // 限价单返回挂单对象；市价全成时 null
  fills: [Fill],            // 成交明细（可能多条=分批吃深度）
  position: Position|null,  // 成交后的净持仓（已平仓返回 null）
  cash: 100000,             // 成交后现金
  fees: { commission: 0, tax: 0, total: 0 },
  slipBps: 3.2,             // 成交均价相对 mid 的滑点（基点，正=不利）
  journal: [JournalEntry]
}

/* 成交明细（写进 closed[] 之外的原子记录，不落 S；由 journal 归纳） */
Fill = { id:'fill_4', orderId:'ord_3'|null, sym, side, qty, px, notional,
         commission, tax, slipBps, day, hour, tick, cashDelta }
```

#### 5.2.2 导出表

```js
MC.trade.preview(S, req)  → TradePreview
MC.trade.place(S, req)    → TradeResult          // 同名便捷式 MC.trade(req) 包装它
MC.trade.order(S, req)    → OrderResult
MC.trade.cancel(S, id)    → OrderResult
MC.trade.settleOpenOrders(S, hour) → { filled:[Fill], cancelled:[Order] }   // P1 内逐小时调用
MC.trade.fill(S, order, qty, px, hour) → Fill    // 唯一的成交落地实现（强平也走它）
MC.trade.closePosition(S, sym, qty, opts) → TradeResult
MC.trade.position(S, sym) → Position|null
MC.trade.feesFor(S, {kind, notional, side}) → { commission, tax, total }
MC.trade.taxOnClose(S, position, qty, px) → { proceeds, basis, gain, term, tax }
MC.trade.canShort(S, sym) → { ok, code, borrowable, rate, reason }
MC.trade.buyingPower(S) → BuyingPower
MC.trade.depthWalk(S, sym, side, qty) → { avgPx, filled, levels, slipBps }  // 吃深度不落账，纯计算
```

```js
TradePreview = {
  ok:true, code:'OK',
  sym, side, qty, type, limit,
  mid: 41.5, estPx: 41.62, estNotional: 4162,
  commission: 0, tax: 0, feesTotal: 0,
  estCashDelta: -4162,        // 成交后 cash 变化（买负卖正，含费用）
  marginRequired: 2081,       // = estNotional / lev
  buyingPower: 96000,         // 当前可用
  maxQty: 2307,               // 本次最大可下单量（floor(buyingPower/estPx)，卖=持仓+可借）
  shortable: false,           // side=sell 且无持仓时
  borrowFeeDaily: 0,          // 借券日费预估
  warnings: ['E_MARGIN_SOON'] // 字符串码数组（不阻断）
}
```

#### 5.2.3 规则（engine 必须照做）

1. **数量与限价校验**：`qty>0`、股票必须整数、`limit>0` 且 `limit` 与现价偏离 ≤ 50%（`E_LIMIT_RANGE`）。
2. **冻结**（mc-extract `GuideContent.cs:5344`）：买限价单 `frozenCash = qty*limit`（从可用现金里扣，**不是**从 `cash` 扣，`cash` 只在成交时动）；卖限价单 `frozenShares = qty`（从可卖持仓里扣）。撤单/过期全额解冻。
3. **卖出现有持仓**：`qty <= 可卖(持仓-冻结)` → 直接减仓；超出部分若 `canShort.ok` 则开空（先 `borrowed += 超出量`）。
4. **成交价**：市价单吃 60 档盘口（`depthWalk`），`avgPx` 按档位量加权；限价单成交价 = 挂单价；佣金按 `commissionPct[kind]`；税费只对 `stock` 的**平仓盈利部分**在成交时预扣（`taxOnClose`），多退少补在 P3 结账时不动。
5. **持仓更新**：加仓加权平均 `avgCost = (qty*avgCost + fillQty*px)/(qty+fillQty)`；减仓不动 `avgCost`，写 `closed[]`、`stats`、`realized`。
6. **滑点**：`slipBps = (avgPx - mid)/mid * 10000 * (side==='buy'?1:-1)`，累进 `stats.slipBpsSum`、`stats.fills`。
7. **拒单不抛异常**：一律返回 `{ok:false, code}`，`journal{kind:'order', level:'warn'}`。
8. `settleOpenOrders` 撮合规则：买单在 `limit >= bid` 时以 `min(limit, ask)` 成交（价格优先），卖单反之；成交量受盘口该小时深度限制，未成部分保留（`tif='day'` 日终撤）。

### 5.3 `MC.market`（`app/js/market.js`）

```js
MC.market.tick(S)                    → { hours:24, moved:[{sym, open, high, low, last, chgPct}], pending:{} }
MC.market.quote(S, sym)              → Quote
MC.market.quotes(S, syms?)           → Quote[]
MC.market.instrument(S, sym)         → Instrument
MC.market.depth(S, sym, levels)      → DepthBoard
MC.market.markAll(S)                 → { equity, gross, net, marks:{sym:px} }
MC.market.sentiment(S)               → Sentiment
MC.market.spreadOf(S, inst)          → number          // max(0.01, last*spreadBps/1e4)
MC.market.volOf(S, inst)             → number          // 年化，来自 MCData.vol
MC.market.macroDriftOf(S, inst)      → number          // 每小时宏观漂移（≤0.0015%/天，mc-extract §7）
MC.market.newsImpact(S, news)        → { sym, pct }    // 单条新闻的理论冲击
MC.market.applyPending(S, sym, r)    → number          // 消费 S.sentiment.pending[sym] 并清零
MC.market.consumePending(S)          → void            // P1 末清零
MC.market.indexLevel(S, indexId)     → number          // 综合指数（等权，基准 1000）
```

```js
Quote   = { sym, name, kind, countryId, unit, sector,
            last, bid, ask, spread, mid, prevClose, open, high, low,
            chg, chgPct, vol, hist, halted, suspendReason }
DepthBoard = { sym, mid, spread, bids:[{px, qty, cum}], asks:[…], levels, tickSize:0.01 }
Sentiment  = { index:-16.2, breadth:0.34, fund:0.12, macro:{CN:{growth,infl,rate},…},
               bySym:{ 'TLX.NEU': -0.21 }, riskAppetite:0.48 }
```

### 5.4 `MC.finance`（`app/js/finance.js`）

```js
MC.finance.accrue(S)                  → { financing, borrowFee, depositInterest, loanInterest,
                                          insurancePremium, supplyCost, storage, tax, total }
MC.finance.marginSnapshot(S)          → Risk            // 重算并写 S.risk（§3.6 公式）
MC.finance.checkMargin(S)             → { breach, health, call, closed:[MarginCall] }
MC.finance.liquidate(S)               → { calls:[{callId, sold:[…], raised, status}] }
MC.finance.dividends(S)               → { paid:[{companyId, perShare, gross, tax, net}], total }
MC.finance.deposit(S, amount)         → BankResult
MC.finance.withdraw(S, amount)        → BankResult
MC.finance.loanOpen(S, req)           → LoanResult      // req={amount, termDays?, countryId?}
MC.finance.loanRepay(S, loanId, amt)  → LoanResult
MC.finance.bankState(S, countryId)    → BankState
MC.finance.financingApr(S)            → number          // clamp(policyRate+2.8, .5, 30)
MC.finance.taxOnClose(S, pos, qty, px) → { proceeds, basis, gain, term, tax, carryUsed }
MC.finance.lossCarry(S)               → { st:[{year, amount}], lt:[…] }   // cap 5 年
MC.finance.depositRate(S, countryId)  → number          // policyRate + ownerSpreadPp
MC.finance.recalcEquity(S)            → { equity, peakEquity }
```

```js
BankState = { countryId, car:0.12, leverageRatio:0.08, status:'well',
              deposits, loans, levyPerYear, policyRate, depositRate, loanApr,
              resolutionDay:0, canLend:true }
BankResult = { ok, code, cash, journal:[JournalEntry] }
LoanResult = { ok, code, loan:Loan|null, cash, journal:[…] }
```

### 5.5 `MC.insurance`（`app/js/insurance.js`）

```js
MC.insurance.list(S)             → InsuranceProduct[]   // 来自 MCData.insurance
MC.insurance.insure(S, req)      → { ok, code, policy:Insurance|null, cash, journal }
MC.insurance.monthlyTick(S)      → { charged:0|80, shocks:[{policyId, cost, copay, healthLoss, covered}] }
MC.insurance.claim(S, claimId)   → { ok, code, claim, cash, journal }
MC.insurance.health(S)           → { health, stress, wellbeing }
MC.insurance.monthlyPremium(S)   → number
MC.insurance.pendingClaims(S)    → Claim[]
```

规则：月费 80/月（`CONST.INS_PREMIUM`）；每月冲击概率 8%（`INS_SHOCK_P=0.08`）；未投保冲击 −2000 现金、健康 −15；投保者自付 200、健康不降；健康 `0–100`，`<=0` 时强制休息（下一回合所有成交滑点 +50bps，`journal level='bad'`）。

### 5.6 `MC.supply`（`app/js/supply.js`）

```js
MC.supply.tick(S)                    → { units:[UnitResult], events:[JournalEntry] }   // P3 内调用
MC.supply.unitCost(S, unit, company) → { labour, upkeep, storage, total, perUnit }
MC.supply.produce(S, unit, hours)    → number      // 产能*换算*(1+tech*.03)*集群系数
MC.supply.utilizationStep(S, unit)   → number      // +0.0074/tick → 按 1440 tick/天折算，夹 [0.05,1]
MC.supply.priceImpact(S, companyId, productId) → number   // clamp(1-0.6*share, .5, 1)
MC.supply.restock(S, companyId, productId) → number       // 日需*(2+dist)-在库-在途
MC.supply.chains(S)                  → ChainState[]
MC.supply.addUnit(S, {companyId, productId}) → { ok, code, unit, cost }
MC.supply.upgrade(S, unitId)         → { ok, code, unit, cost }    // 扩产上限 0.85
```

### 5.7 `MC.events`（`app/js/events.js`）

```js
MC.events.tick(S)                    → { fired:[News], rumors:{spawned, settled}, macro:[{countryId, key, delta}] }
MC.events.calendar(S, horizonDays)   → CalendarEntry[]   // [{day, kind, label, countryId?}] 排序
MC.events.spawn(S, tpl, opts)        → News
MC.events.applyMacro(S, news)        → void
MC.events.centralBankMeeting(S, countryId) → { rate, delta, hold }
MC.events.rumors(S)                  → Rumor[]
MC.events.decay(S)                   → void
MC.events.sentimentOf(S, sym)        → number
MC.events.push(S, entry)             → JournalEntry      // ★ journal 唯一写入口
MC.events.log(S, kind, level, text, amount, opts) → JournalEntry   // push 的语义糖
```

`CalendarEntry = { day, kind:'cpi'|'unemployment'|'gdp'|'cb'|'earnings'|'dividend'|'insurance'|'score', label, countryId?, companyId?, daysAway }`

### 5.8 `MC.score`（`app/js/score.js`）

```js
MC.score.update(S)              → Score
MC.score.skill(S)               → { skill, label }
MC.score.tierOf(value)          → { index, name, min, max }
MC.score.skillLabel(v)          → 'Novice'|'Developing'|'Competent'|'Skilled'|'Master'
MC.score.leaderboard(S)         → LeaderRow[]
MC.score.alerts(S)              → Alert[]
MC.score.weekly(S)              → { day, netWorth, delta, tier, trades }
MC.score.components(S)          → { winRate, payoff, drawdownScore, breadth, executionAdjust, value }
```

常量（照 mc-extract §18，进 `CONST`）：`SCORE_W_WIN=0.35 / W_PAYOFF=0.25 / W_DD=0.25 / W_BREADTH=0.15`；`SCORE_COLD_MIN_TRADES=3`；`SCORE_SMOOTH=0.1`；`SCORE_INTERVAL_TICKS=120`；`EXEC_WEIGHT=0.06`、`EXEC_SLIP_BPS=25`、`EXEC_MIN_FILLS=5`；`DD_BLOWUP_WINDOW=7200`、`DD_BLOWUP_HALF=0.5`、`DD_SCALE=0.30`；`RANK_INTERVAL_TICKS=60`；`RANK_ROWS=12`。

七档（`tierName` 固定英文，UI 显示中文）：`0 Pariah 弃子 / 12 Discredited 失信 / 26 Doubted 存疑 / 40 Unknown 无名 / 56 Credible 可信 / 70 Respected 受敬 / 86 Renowned 名门`。

技能五档：`<0.30 Novice / <0.50 Developing / <0.68 Competent / <0.85 Skilled / ≥0.85 Master`。

### 5.9 `MC.rng` / `MC.hash`

```js
MC.rng.make(seed)          → uint32          // 初始化（mulberry32 变体，禁止 Math.random）
MC.rng.next(S)             → number [0,1)     // 推进 S.rng
MC.rng.int(S, n)           → int [0,n)
MC.rng.norm(S)             → number           // 标准正态（Box-Muller，缓存对半分两次取）
MC.rng.pick(S, arr)        → any
MC.rng.weighted(S, arr, keyFn) → any
MC.hash.sha256Hex(str)     → string(64)       // 纯 JS，UTF-8，无依赖
MC.hash.fnv1a(str)         → string(8)        // 轻量去重（新闻标题查重）
```

> `rng.norm` 必须**无状态缓存**（Box-Muller 的第二个值不能跨 step 遗留，否则重放不一致）：每次调用消耗两个 `next()`，取第一个，丢弃第二个。牺牲一点效率换确定性。

### 5.10 错误码总表

| code | 中文 | 触发 |
|---|---|---|
| `OK` | — | 成功 |
| `E_STATE` / `E_NOSTATE` | 状态未初始化 | `S==null` |
| `E_SYM` | 未知标的 | `sym` 不在 instruments |
| `E_SIDE` / `E_QTY` / `E_PRICE` / `E_TYPE` / `E_LIMIT` | 参数非法 | 见 5.2.3 |
| `E_LIMIT_RANGE` | 限价偏离过大 | `|limit/mid-1|>0.5` |
| `E_CASH` | 现金不足 | 买市价时 `cash` 不够 |
| `E_MARGIN` | 保证金不足 | `marginRequired > buyingPower` |
| `E_NOBORROW` / `E_NOSHORT` | 无可借券/不可做空 | 卖空前置失败 |
| `E_HALT` | 停牌 | `halted===true` |
| `E_LEV` | 杠杆越界 | `lev<1||lev>20` |
| `E_ORDER` | 订单不存在/已结案 | 撤单 |
| `E_LOAN` | 贷款不存在/已还清 | `loanRepay` |
| `E_POLICY` / `E_CLAIM` | 保单/理赔不存在 | insurance |
| `E_SET_KEY` | 设置键不在白名单 | `MC.set` |
| `E_SLOT` | 存档槽不存在 | `MC.load('nope')` |
| `E_QUOTA` | localStorage 写满 | `save` 降级后仍失败 |
| `E_PARSE` / `E_VER` / `E_CHECKSUM` | 存档损坏/版本不符/校验失败 | `load` |
| `E_STEP_FAULT` | 单个 step 内部异常（已回滚） | §4.1 |
| `E_DUP` | 重复操作（同 id） | 幂等保护 |
| `E_CHECKSUM` | 存档校验失败（`chk` 不符） | §8.2，拒绝读档 |
| `E_VER` | 存档版本不兼容 | `v > SAVE_VERSION` 且无 MIGRATIONS 路径 |
| `E_PRICE` | 价格非法（≤0 / 非 tick 整数倍 / 超 ±10% 限幅） | 委托校验 |
| `E_QTY` | 数量非法（≤0 / 非 lot 整数） | 委托校验 |
| `E_TYPE` | 订单类型不支持 | 0.1.0 仅 `market` / `limit`，生命周期仅 `day` |
| `E_LIMIT` | 金额或数量超上限（通用兜底） | 任一 `*_LIMIT` 检查 |
| `E_NOSHORT` | 标的不可做空（指数 / 债券 / 未开放融券） | `MC.trade.canShort` |
| `E_CLAIM` | 理赔不可用（无保单 / 未触发 / 同月重复） | `MC.claim` |

合计 **27 个**（`OK` 不在内）：以上 26 行 + 合并行里的 `E_NOSTATE`。

---

## 6. 数据契约 `MCData`（content 交付 `app/js/data.js`）

### 6.1 顶层形状与配额下限

```js
var MCData = {
  version: '0.1.0-exp',
  meta: { title, tagline, startCash: 100000, seed: 20261214, startYear: 2033,
          exchange: { id:'TLX', name:'泰洛斯交易所', tz:'UTC+8', open:'09:00', close:'15:00' } },
  countries:   [ /* 5 个，见 6.3 */ ],
  instruments: [ /* ≥24 条，见 6.4；其中可交易 ≥22 */ ],
  companies:   [ /* 12 家，与 stock 类 instrument 1:1 */ ],
  events:      [ /* ≥44 条模板，见 6.5 */ ],
  products:    [ /* ≥9 个供应链产品，见 6.6 */ ],
  chains:      [ /* 3 条链（上游/中游/下游），见 6.6 */ ],
  insurance:   [ /* 2 条保单产品，见 6.7 */ ],
  help: { tips: [/* ≥20 条一句话提示 */], glossary: [/* ≥30 条术语，{term, def} */] }
};
```

**硬性配额**（`content` 不许少给，`qa` 会数）：`countries===5`、`instruments.length>=24`、`companies.length===12`、`events.length>=44`、`products.length>=9`、`chains.length===3`、`insurance.length>=2`、`help.tips.length>=20`、`help.glossary.length>=30`。

**冻结**：`data.js` 末尾 `deepFreeze(MCData)`（自递归冻结）。引擎启动时**深拷贝**出 `S.instruments/S.companies/S.countries`，此后运行期永不回写 MCData。

### 6.2 全局枚举（唯一真源；engine/ui/js 都从这里取，禁止各写一套）

```js
KIND        = ['stock','commodity','crypto','bond','fx','index','future']  // 0.1.0 实际只有前 6 种
SECTOR      = ['energy','industrial','materials','tech','finance','consumer',
               'health','logistics','agri','defense','utility']
EVENT_KIND  = ['macro','company','rumor','market','regulation','supply']
SOURCE      = ['wire','internal','dark','filing']       // UI: 通讯社/内参/黑市暗语/披露
IMPACT_KEY  = ['rate','inflation','employment','gdp']
UNIT_TYPE   = ['plant','mine','farm','fab','store']      // 产线类型
INS_KIND    = ['health','property']
CHAIN_TIER  = [1,2,3]                                    // 上游/中游/下游
```

`index` 类标的 `tradeable:false`（只展示，不能下单；`MC.trade` 返回 `E_SYM`）。

### 6.3 Country（5 条，字段与 §3.4 的运行时同名同义；此处给种子值）

| id | name | currency | population | gdpPerCapita | growth | inflation | target | unemployment | policyRate | debtAnchor | fxRate |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `NRV` | 诺维尔联邦 | NVD | 250,000,000 | 80,000 | 2.4 | 2.4 | 2.0 | 4.1 | 4.50 | 0.63 | 1.00 |
| `CON` | 协约国 | CRD | 1,140,000,000 | 13,000 | 4.2 | 1.8 | 2.0 | 5.2 | 3.00 | 0.10 | 6.80 |
| `TKR` | 泰克罗 | TKR | 123,000,000 | 34,000 | 0.8 | 1.2 | 2.0 | 2.6 | 0.50 | 0.65 | 132.0 |
| `VLT` | 瓦尔特 | VLT | 57,000,000 | 50,000 | 1.6 | 3.1 | 2.0 | 4.8 | 5.00 | 0.31 | 0.79 |
| `ERP` | 欧罗巴 | EUR | 730,000,000 | 42,000 | 1.4 | 2.2 | 2.0 | 6.1 | 3.75 | 0.57 | 0.92 |

> `fxRate` = 1 单位本币兑 CRD（协约国币为记账本位）。`banks` 初始给 `car:0.12, leverageRatio:0.08, deposits:0, loans:0, status:'well', ownerSpreadPp:0, levyPerYear:0.0005`。

### 6.4 Instrument（≥24）

```jsonc
{
  "sym": "TLX.NEU",              // 必填，正则 ^TLX\.[A-Z0-9]{2,6}$，全局唯一
  "name": "北陆联合",             // 中文简称（≤8 字）
  "kind": "stock",               // enum KIND
  "countryId": "CON",
  "currency": "CRD",
  "sector": "industrial",        // enum SECTOR（index/bond/fx 可填 "finance"）
  "companyId": "cmp_neu",        // stock 必填；其它为 null
  "anchor": 41.20,               // number 初始"合理价"（>0）
  "vol": 0.34,                   // number 年化波动（0.02–1.5；stock 0.22–0.48）
  "beta": 1.10,                  // number 对本国宏观的敏感度（0.3–1.6）
  "depth": 8000,                 // number 盘口深度（单位=lot；stock 3000–20000）
  "lot": 1,                      // number 最小交易单位（stock 1、bond 100、commodity 1）
  "spreadBps": 8,                // number 买卖价差（基点，4–40）
  "commissionPct": 0,            // number 佣金比例（stock 0 / commodity .0008 / crypto .0025 / bond .0010 / fx .0005）
  "borrowRate": 0.0001,          // number 借券日费率（stock .0001 / 其余 .0002）
  "unit": "股",                   // string 计量单位（股/吨/盎司/张/手）
  "tradeable": true,             // boolean index 类填 false
  "driftBias": 0.0               // number 长期年化漂移修正（-0.05–0.05，默认 0）
}
```

**配额分布**（24 条的构成，内容可改名不可改数量结构）：

| kind | 条数 | 说明 |
|---|---|---|
| `stock` | 12 | 与 12 家公司 1:1，覆盖 10+ 个 sector（consumer/industrial 各 2 家） |
| `commodity` | 4 | `TLX.GLD` 贵金属(盎司)、`TLX.ENR` 动力煤(吨)、`TLX.GRN` 粮谷(吨)、`TLX.ALY` 合金(吨) |
| `crypto` | 2 | `TLX.QNT`、`TLX.SNG`（24h 连续交易，`vol` 0.7–0.9） |
| `bond` | 2 | `TLX.TB10`、`TLX.TB02`（`lot:100`，`spreadBps:2`，`vol:0.06`） |
| `fx` | 2 | `TLX.FXNRV`、`TLX.FXEUR`（`vol` 0.08–0.12，`spreadBps:3`） |
| `index` | 2 | `TLX.IDX` 综合指数（基准 1000）、`TLX.VOL` 波动率（`tradeable:false`） |

### 6.5 EventTemplate（≥44）

```jsonc
{
  "id": "ev.macro.cpi.up",       // 必填，ev.<kind>.<slug>，唯一
  "kind": "macro",               // enum EVENT_KIND
  "scope": "country",            // country|company|market|chain|global
  "impactKey": "inflation",      // enum IMPACT_KEY（macro 必填，其它 null）
  "direction": "up",             // up|down|either
  "lo": 0.10, "hi": 0.40,        // number 幅度区间（pp 或比例，按 impactKey 解释）
  "weight": -0.12,               // number 情绪权重（-0.30~+0.20，取自 mc-extract §15）
  "magnitude": 0.35,             // number 0..1 新闻强度（≥0.5 会被标 highImpact）
  "coeff": 1.0,                  // number 对价格的额外放大（0.5–1.5）
  "title": "{country} CPI 意外上行 {x}pp",   // {country} {company} {sym} {x} 占位
  "body": "统计局公布……",
  "cadence": null,               // int|null 固定周期（30/42/90），null=随机抽签
  "source": "wire",              // enum SOURCE
  "requiresListed": false        // company 类事件是否要求公司已上市
}
```

配额：`macro 16`（4 个 impactKey × up/down × 2 档）、`company 12`、`rumor 4`、`market 4`、`regulation 4`、`supply 4`。

### 6.6 Product / Chain（供应链）

```jsonc
// Product
{ "id": "prd.turbine", "name": "涡轮机", "chainId": "chain.energy", "unit": "台",
  "baseCost": 4200, "basePrice": 6100, "elasticity": 1.4,
  "storageRatePerDay": 0.00008,       // 仓储费 = 持有市值 * 该值
  "unitType": "plant" }               // enum UNIT_TYPE

// Chain
{ "id": "chain.energy", "name": "能源链", "tier": 1, "countries": ["NRV","CON"],
  "products": ["prd.coal","prd.turbine","prd.power"], "inputs": { "prd.turbine": ["prd.alloy"] } }
```

三条链：`chain.energy` 能源 → `chain.metal` 金属材料 → `chain.goods` 消费制造；`inputs` 允许跨链依赖（上游链产品作为下游投入），但**禁止环**。

### 6.7 InsuranceProduct

```jsonc
{ "id": "med.basic", "name": "基础医疗险", "kind": "health",
  "premiumMonthly": 80, "copay": 200, "coverage": 2000,
  "healthLossWhenUninsured": 15, "minTier": 0,
  "desc": "月度扣费 80；事故自付 200，覆盖 2000。" }
```

两条：`med.basic`（80/200/2000，`minTier:0`）、`med.plus`（140/100/6000，`minTier:2` 需声誉档 ≥2）。

### 6.8 数据校验（content 自检 + qa 会跑）

1. `sym/id/ticker` 全局唯一；`sym` 匹配 `^TLX\.[A-Z0-9]{2,6}$`。
2. 每个 `company.sym` 在 `instruments` 中存在且 `kind==='stock'`；每个 `stock` 的 `companyId` 在 `companies` 中存在。
3. 每个 `instrument.countryId`、`company.countryId`、`chain.countries[]` 在 `countries` 中存在。
4. 每个 `unit.productId`/`chain.products[]` 在 `products` 存在；`chain.inputs` 的键与值都在 `products` 存在且无环。
5. 数值范围：`anchor>0`、`depth>0`、`vol∈[0.02,1.5]`、`spreadBps∈[4,40]`、`lo<hi`、`weight∈[-0.30,0.20]`。
6. `MCData.meta.startCash` 与 `MC.CONST.START_CASH` 相等（都是 100000）。
7. 文案：标题 ≤40 个汉字、正文 ≤120 个汉字；不出现真实公司名/真实货币代码（避免法务与违和）。

---

## 7. 主题契约（`app/css/mc-theme.css`，art 已交付，**只读**）

### 7.1 令牌表（`--mc-*`，共 ~150 个；下表为 ui 必须使用的子集）

**基础 8 色（队长点名的契约）**

| 令牌 | 值 | 语义 |
|---|---|---|
| `--mc-bg` | `#0b0b0a` | 画布底（暖炭黑） |
| `--mc-bone` | `#e8e2d0` | 主文字/纸感（骨白） |
| `--mc-hazard` | `#f2c024` | 信号黄：强调/选中/警示 |
| `--mc-steel` | `#2a2c26` | 结构面（钢灰） |
| `--mc-red` | `#c8452f` | 危险/亏损/拒绝（锈红） |
| `--mc-dim` | `#7d7a6a` | 标签/次级信息（减速字） |
| `--mc-line` | `#33352c` | 1px 缝线 |
| `--mc-cut` | `10px` | 切角基准 |

**派生语义色**：`--mc-ink`(最深) · `--mc-panel/--mc-panel-2/--mc-panel-3`（三级面板） · `--mc-steel-2` · `--mc-line-2` · `--mc-bone-2` · `--mc-dim-2` · `--mc-hazard-hi/--mc-hazard-lo` · `--mc-red-hi/--mc-red-lo` · `--mc-ok/--mc-ok-hi` · `--mc-cool` · `--mc-paper`（仅 `.mc-ticket--paper`） · `--mc-up/--mc-up-hi`（=红） · `--mc-dn/--mc-dn-hi`（=绿） · `--mc-flat`。

**透明度色阶**：`--mc-hazard-a04/a07/a12/a22/a40` · `--mc-bone-a06/a10/a14` · `--mc-red-a10/a40` · `--mc-ok-a10/a40` · `--mc-line-a55` · `--mc-ink-a82`。

**纹理/渐变**：`--mc-hazard-grad`（警示斜条）及其 `-thin/-soft/-v` 变体 · `--mc-contour`、`--mc-grid`、`--mc-scanline`、`--mc-grain-img`。

**字体/字号/字距**：`--mc-font-ui`、`--mc-font-mono`；字号 `--mc-fs-9 / --mc-fs-10 / --mc-fs-11 / --mc-fs-12 / --mc-fs-13 / --mc-fs-15 / --mc-fs-17 / --mc-fs-20 / --mc-fs-24 / --mc-fs-30 / --mc-fs-40`（窄屏 `--mc-fs-13` 降到 12.5px，可用）；行高三档 `--mc-lh-tight`(1.18) / `--mc-lh-snug`(1.4) / `--mc-lh`(1.6)；字距 `--mc-ls-none` / `--mc-ls-tight` / `--mc-ls`(.08em) / `--mc-ls-wide`(.16em) / `--mc-ls-xwide`(.28em)。

**间距/切角/边框/阴影**：`--mc-sp-1..10`（2/4/8/12/16/20/24/32/40/56）· `--mc-cut-sm/lg/pill` · `--mc-bw` · `--mc-shadow-1/2` · `--mc-glow-hazard/--mc-glow-red` · `--mc-inset-line`。

**布局**：`--mc-rail-w`(84→76→60) · `--mc-top-h`(48→44) · `--mc-rail-h-mobile`(56→52) · `--mc-page-pad` · `--mc-gap` · `--mc-side-w`(320→288) · `--mc-content-max`(1680px)。

**动效/层级**：`--mc-dur-1..6`(120/180/260/420/700/2400ms) · `--mc-ease/--mc-ease-out/--mc-ease-in-out` · `--mc-z-bg/rail/top/sticky/scrim/dialog/toast/fx`(0/20/30/40/90/100/110/9000)。

> **UI 纪律**：颜色只用 `var(--mc-*)`，禁止写 `#hex`/`rgb()`；`!important` 只允许出现在 `mc-app.css` 且总数 ≤5 处；禁止覆盖 `--mc-*` 令牌；响应式断点由 CSS 内部管理（已有三档：rail 84/76/60、side 320/288、page-pad 5 档），**UI 不得新写 `@media`**，除非在 `mc-app.css` 里专为某页表格列宽。

### 7.2 布局类（骨架，见 §2.1 的完整 DOM）

| 类 | 用途 | 数量约束 |
|---|---|---|
| `.mc-app` | 根 grid：`rail + main` | 单例 |
| `.mc-shell` | 可选的「整屏居中容器」（启动页/登录用） | 可选 |
| `.mc-rail` / `__brand/__mark/__name/__nav/__btn/__ico/__label/__badge/__spacer/__ft/__ver` | 左侧图标栏 | 13 个 `__btn` |
| `.mc-top` / `__crumbs/__title/__spacer/__seg/__acts` | 顶栏（`#top`）；三个读数挂 `#mc-equity / #mc-pnl / #mc-margin`，id 见 §2.1 表 2.1-A | 单例 |
| `.mc-stat` / `__l` + `--hot/--up/--dn/--dim` | 顶栏/页内读数 | — |
| `.mc-main` | 页面容器 | 单例 |
| `.mc-page` (+`.on`) / `__hd` / `__acts` | 页容器与页头（sticky） | 13 个，切换靠 `.on` |
| `.mc-grid`(+`--gap-sm`) `.mc-span-2..9,12` `.mc-split(--narrow/--wide/--even)` `.mc-pane(--scroll)` `.mc-stack(--tight/--loose)` `.mc-row(--between/--tight/--top/--wrap)` `.mc-grow` `.mc-spacer` | 布局原语 | 12 列栅格；`span-10/11` **不存在** |
| `.mc-card` / `__hd(--big/--plain)` `__ft` `__no` + `--tight/--flat/--hot/--ok/--warn/--steel/--ink/--big/--ck/--focus/--nocut/--cut-lg/--bar-left` | 卡片；**唯一卡片类**（`.mc-panel` 不是类，只是 `--mc-panel*` 令牌，见 §2.3） | — |
| `.mc-sec`(+`--flat/--hazard`) | 区块小标题（带黄方块锚点） | — |
| `.mc-tbl-wrap(--scroll)` `.mc-tbl(--dense/--full/--zebra)` `thead` sticky | 表格 | — |
| `.mc-ticket` / `__hd/__no/__row/__k/__v/__big/__cut/__stamp(--ok)/__ft` + `--buy/--sell/--paper/--void` | 票据（下单/对账） | 每页 ≤2 |
| `.mc-kpi-strip` `.mc-kpi` `__l/__v/__d` + `--hot/--up/--dn/--dim/--alert` | KPI 条 | 3–5 个/条 |
| `.mc-meter`(+`--tall/--thin/--seg`) `.mc-meter-row` `__l/__v` + `is-ok/is-warn/is-bad/is-cool` | 进度/深度/健康条 | — |
| `.mc-log` `.mc-log__ln(--ok/--warn/--bad/--dim)` `__t/__p/__tx` | 信息流/日志 | — |
| `.mc-seg` `__btn`(+`--block`) · `.mc-tabs` `__btn` | 分段器/页签 | — |
| `.mc-field` `__l/__hint` · `.mc-input`(+`--bare/--num`) · `.mc-select` · `.mc-textarea` · `.mc-check` · `.mc-switch` · `.mc-btn(--primary/buy/sell/sm/lg/ghost/icon/danger/block)` `__k` | 表单 | — |
| `.mc-tag--ok` / `--red` / `--cool` / `--hazard` / `--steel` / `--solid` / `--solid-red` / `--lg` / `--blink`，内含 `__dot` | 标签（注意：**无 `--warn`**，warning 用 `--hazard`） | — |
| `.mc-dot(--run/pass/warn/hot/off/square)` · `.mc-lamps` `__i` | 状态灯 | — |
| `.mc-chart` `>canvas` `__legend i.up/.dn` | 图表（canvas 自绘） | 每个 ≤1 canvas |
| `.mc-hazard-band(--red/--soft/--thin/--wide/--v/--label)` `--mc-hazard-grad` | 警示横幅 | 追保专用 |
| `.mc-dialog/__hd/__bd/__ft/__x(--wide/--narrow)` + `.mc-scrim.on` | 模态（放 body 级） | — |
| `.mc-toast(--ok/--bad/--dim)` | 提示（fixed，单条） | — |
| `.mc-boot` `.mc-boot__art/__bar/__pct`(+`.is-done`) · `.mc-splash` · `.mc-cg(--frame/--plain)` `__cap/__no` · `.mc-stage` `__bg/__ch/__choice(s)/__cont/__panel/__title/__txt` | 启动/过场/CG/舞台 | 0.1.0 只启动页用 |
| 工具类 | `.mc-up/.mc-dn/.mc-flat` `.mc-dim/.mc-dim-2/.mc-bone` `.mc-mono/.mc-num/.mc-unit` `.mc-caps` `.mc-fs-10..30`（仅 10/11/12/15/17/20/30） `.mc-ls-tight/-wide` `.mc-fw-6` `.mc-center` `.mc-truncate` `.mc-nowrap` `.mc-tight` `.mc-kbd` `.mc-caret` `.mc-fill` `.mc-hazard-txt/.mc-ok-txt/.mc-red-txt/.mc-cool-txt` `.mc-rule(--dash/--hazard/--hazard-soft)` `.mc-vr` `.mc-pre/.mc-code` `.mc-loading` `.mc-empty` `.mc-badge-n` `.mc-n` `.mc-arrow-off` `.mc-auto` `.mc-scroll` `.mc-motion-off` `.mc-cut-1/2/4` `.mc-contour-bg/.mc-grid-bg/.mc-scanline/.mc-scan/.mc-grain` | — | — |

**语义约定**：涨=`--mc-up`=红=`--mc-tag--red`；跌=`--mc-dn`=绿=`--mc-tag--ok`；警告=`--mc-hazard`（黄）；信息=`--mc-cool`（冷钢蓝，仅情报/链路）；中性=`--mc-dim`。UI 的「红涨绿跌」在 `colorMode='green-up'` 时由 `body.mc-flip-color` + `mc-app.css` 翻转 `.mc-up/.mc-dn`，**不改主题**。

### 7.3 `terminal-fx.js` 对接（art 已交付，UI 直接调，不修改）

```js
BakerFX.install(opts?)        // 读取 #top/#stats/#btn-next 等，缺失则静默跳过
BakerFX.setQuote(q)           // {sym, last, chgPct} → 顶栏滚动报价
BakerFX.decorate(root)        // 扫描 root 下 .mc-card/.mc-tbl 加角标与切角装饰
BakerFX.setFx('off'|'low'|'mid'|'high')
BakerFX.setMotion(true|false)
BakerFX.advanceTurn(day)      // 回合推进动画（消费 #stats 里的 D<day>）
BakerFX.toast(text, level?)   // level: 'ok'|'bad'|'dim'
BakerFX.seal(el)              // 盖章动画（票据）
BakerFX.stagger(els)          // 逐条入场
BakerFX.dotInit(cv) / dotPush(v) / dotDraw()   // 迷你走势点阵
```

调用时机（UI 必须遵守）：`app.js` 启动 → `install` → 每次 `step:done` → `advanceTurn(S.clock.day)` + `setQuote`；切页 → `decorate(页面根)` + `stagger(卡片)`；错误 → `toast(msg,'bad')`。

### 7.4 需 art 追加（**只列三项；2026-12-14 实测三项已全部落地**）

> **状态更新（2026-12-14）**：`.mc-tip` / `@media print` / `.mc-toast-stack` 已由 `art` 写入 `mc-theme.css`（实测 43 / 2 / 6 处，`ui.js` 已在使用 `.mc-tip`）。下表「降级方案」自此降为**备选**（仅当 art 回退时启用），ui 一律按已落地实现。

| # | 需要什么 | 用途 | 降级方案（备选，默认不启用） | 状态 |
|---|---|---|---|---|
| A1 | `.mc-tip`（`position:fixed` 的读数浮层：`__k/__v` 两列、指向锚点） | 行情/盘口 hover 时显示精确值、时间、来源 | hover 不显示，值常驻在相邻 `.mc-stat` 里 | ✅ 已落地 |
| A2 | `@media print` 规则（隐藏 `.mc-rail/.mc-top`，票据转白底黑字） | 交易票据/对账单打印或导出 PDF（`pack` 会用到） | 不提供打印，改为导出 `.txt`（`journal` 页的「导出」按钮） | ✅ 已落地 |
| A3 | `.mc-toast-stack`（`position:fixed` 右下角、纵向堆叠、最多 3 条） | 同时出现多条提示 | 单条覆盖式 toast（后一条替换前一条） | ✅ 已落地 |

> 若在实现中发现还需第 4 项，**不要自行加类**：写进本文 §7.4 并给 `art` 发消息，由 art 改 `mc-theme.css`。

### 7.5 `mc-app.css` 的允许范围

UI 自己新建 `app/css/mc-app.css`（在 `mc-theme.css` **之后**加载），只允许写：① 页面专属栅格微调（如盘口两栏列宽）；② `body.mc-flip-color` 的颜色翻转；③ `#mc-toast-host` 的定位；④ 移动端某页表格的横向滚动容器。**禁止**：重定义令牌、改 `.mc-*` 组件外观、新增 `.mc-` 前缀类（那是主题的命名空间）。

---

## 8. 存档契约

### 8.1 键名与槽位

```
mc.talos.0.1.0-exp.auto         // 每次 step 后自动写
mc.talos.0.1.0-exp.slot1..3     // 手动槽
mc.talos.0.1.0-exp.prefs        // 仅 settings + version（跟着设备走，不进存档）
mc.talos.0.1.0-exp.<slot>.meta  // 槽位摘要（读档界面用，避免解析大 JSON）
mc.talos.0.1.0-exp.<slot>.bak   // 覆盖写前的唯一一份备份
```

版本号来自 `MC.CONST.SAVE_NS = 'mc.talos.0.1.0-exp'`（发版只改这一处）。

### 8.2 封装

```jsonc
{
  "v": 1,                       // int SAVE_VERSION，结构版本（与 app 版本解耦）
  "app": "0.1.0-exp",
  "savedAt": "2026-12-14T13:00:00.000Z",
  "meta": { "day": 42, "cash": 120345.5, "equity": 180220.1, "tier": 3, "tierName": "Unknown",
            "sum": "D42 · 净资产 180,220.10 · 档 3" },
  "S": { /* 完整状态，见 §3 */ },
  "chk": "9f2c…（64 hex）"       // sha256Hex(JSON.stringify({v, app, S}))
}
```

- `chk` 只覆盖 `{v, app, S}`，**不含 savedAt/meta**（否则每次保存都不一样，无法做重放比对）。
- `meta.sum` 是给读档界面的一行摘要（含 `D<day>`，与 `#stats` 的 `D\d+` 正则兼容）。
- 读档校验顺序：`localStorage` 可读 → `JSON.parse` 成功（否则 `E_PARSE`）→ `v` 已知（否则 `E_VER`）→ `chk` 匹配（否则 `E_CHECKSUM`，**不覆盖当前内存状态**）→ 回填（§8.4）。

### 8.3 保存流程（`MC.save(slot)`）

```
1. slot 白名单校验（auto|slot1|slot2|slot3|prefs）→ 否则 E_SLOT
2. clone = groom(S, 'normal')              // 见 8.5：裁剪长数组
3. payload = {v, app, savedAt, meta: sumOf(S), S: clone, chk: sha256Hex(JSON.stringify({v,app,S:clone}))}
4. str = JSON.stringify(payload)
5. 若 str.length > QUOTA_WARN (3.5MB) → groom(S,'aggressive') 再来一次
6. 写前备份：当前 <slot> 内容复制到 <slot>.bak（无论成败，至多一份）
7. localStorage.setItem(key, str)
   catch QuotaExceededError → groom 'aggressive' 重试一次 → 仍失败：E_QUOTA + journal{bad} + flags.saveFailed
8. 写 <slot>.meta（不含 S）
9. S.meta.savedAt = savedAt；emit('save',{slot,ok,bytes})
10. 返回 { ok, code, slot, bytes, checksum, groomed:'normal'|'aggressive' }
```

### 8.4 读档与回填（`fromJSON`，照 Baker 的兜底思路）

`MC.load(slot)` → `{ ok, code, S }`；回填规则（**逐层，缺则补默认，多则丢弃**）：

- 顶层缺字段 → 用 `newGame()` 的默认值补齐；`S.v` 不匹配 → 走迁移函数表 `MIGRATIONS[v]`（0.1.0 只有 v1，表为空但结构要在）。
- 数组元素缺字段 → 用元素模板补齐（`Position/Order/...` 的模板就是 §3 的 JSON 草图）；`kind`/`side` 等枚举值非法 → 该元素丢弃并记 `journal{kind:'system', level:'bad'}`。
- `positions[].sym` 不在 `instruments` → 丢弃（数据改版后旧品种下线）。
- 回填完**必须重算**：`equity/peakEquity`（`MC.finance.recalcEquity`）、`risk`（`marginSnapshot`）、`companies[].mcap`；**不要**相信存档里的派生值。
- 读档成功后 `emit('load')` 并重渲染当前页；失败则保留内存状态并返回错误（**绝不半覆盖**）。

### 8.5 裁剪（`groom`）

| 数组 | normal | aggressive |
|---|---|---|
| `journal` | 300 | 80 |
| `news` | 400 | 100 |
| `closed` | 200 | 60 |
| `instruments[].hist` | 240 | 40 |
| `countries[].history` | 240 | 40 |
| `score.history` | 60 | 12 |
| `score.leaderboard` | 12 | 12（不裁） |
| `risk.calls` | 8 | 8（不裁） |
| `insurances[].claims` | 24 | 8 |

裁掉的 `journal` 条目在内存里保留（`S.journal` 内存 cap 500 只被 groom 的 clone 影响，真实 S 不变）。

### 8.6 `MC.slots()` 返回

```js
SlotInfo = { slot:'auto', exists:true, day:42, equity:180220.1, tier:3, savedAt:'…',
             bytes:412355, version:'0.1.0-exp', corrupt:false }
```

---

## 9. 测试契约

运行方式（`pack`/`qa` 用同一套）：`node --test test/`（Node ≥ 20 内置 `node:test`，零依赖）。注意：`test/` 根只应有 `mc-engine.test.js`（+ 冒烟 `mc-ui.js`、`ui.html`），临时探针脚本见 §9.2 末的目录纪律；本机 DSH 沙箱里没有独立 node 可执行文件，`node --test` 须在目标环境或 CI 上跑。
被测入口：`require('../app/js/engine.js')`（§1.3 的同构装载会注入全部子模块）。

### 9.1 `test/mc-engine.test.js`（断言清单）

**A. 常量与数据（8 条）**
1. `MC.CONST` 存在且 `Object.isFrozen(MC.CONST)`；`MAINT_PCT===0.04`、`CALL_WINDOW_HOURS===6`、`SELLOUT_HOURS===3`、`FIN_SPREAD_PP===2.8`、`TAX_ST===0.45`、`TAX_LT===0.25`、`DIV_TAX===0.20`、`TICK_PER_DAY===1440`、`START_CASH===100000`。
2. `MCData` 已深度冻结：`Object.isFrozen(MCData.instruments[0])` 为真。
3. 数据配额：`countries.length===5`、`instruments.length>=24`、`companies.length===12`、`events.length>=44`、`chains.length===3`、`products.length>=9`、`insurance.length>=2`。
4. 引用完整性：每个 `company.sym` 命中 `kind==='stock'` 的 instrument；每个 `stock` 的 `companyId` 命中公司；所有 `countryId` 命中国家；`chain.products/inputs` 无悬挂、无环。
5. `sym` 唯一且匹配 `^TLX\.[A-Z0-9]{2,6}$`。
6. 每个 `index` 类 `tradeable===false`。
7. `MCData.meta.startCash === MC.CONST.START_CASH`。
8. `MC.errors` 至少含 §5.10 全部 code。

**B. 开局与确定性（5 条）**
9. `MC.newGame({seed:1})` 返回 S，`cash===100000`、`equity===100000`、`clock.day===1`、`positions.length===0`、`orders.length===0`。
10. 同 seed 两次 `newGame` → `JSON.stringify` 相同。
11. 两个引擎实例（同 seed、同 5 次 `MC.step()` 序列）→ 最终 `JSON.stringify(S)` 完全相同（**重放确定性**）。
12. `newGame` 后改 `S.cash` 再 `newGame` → 世界不变（MCData 未被污染：`MCData.instruments[0].anchor` 与首次读到的值相同）。
13. `MC.state()` 返回的 S 每次 step 后 `meta.playedDays` 递增 1。

**C. RNG（3 条）**
14. `MC.rng.next()` 在 [0,1) 且 10000 次均值 ∈ [0.47,0.53]。
15. `MC.rng.norm()` 10000 次标准差 ∈ [0.9,1.1]（Box-Muller 无缓存泄漏：连续两次调用不相关）。
16. 同 seed 的 `next/norm` 序列前 10 个值固定（golden 值断言，防实现漂移）。

**D. 行情（6 条）**
17. `markets.tick` 后每个 `last>0`；`|hours[h]/hours[h-1]-1| <= 0.1001`（限幅，口径见 §3.6）。
18. `bid<=ask`、`spread>=0.01`、`bid>0`。
19. `depth(sym,60)`：`bids.length<=60`、`asks.length<=60`、`cum` 单调递增、`bids[0].px<asks[0].px`。
20. `markAll().equity === round2(cash + Σ qty*mark)`（容差 0.01）。
21. 停牌标的 `halted:true` 时 `last` 不变。
22. `hist.length` 每 step +1 且 ≤240。

**E. 交易（10 条）**
23. 市价买：`cash` 减少 = `notional + commission`（容差 0.02），`positions.length===1`，`qty` 正确。
24. 市价卖超出持仓且不能做空 → `{ok:false, code:'E_NOSHORT'}`，S 不变。
25. 限价单不入 positions，`orders.length===1`、`frozenCash===qty*limit`、`cash` 不变。
26. 限价单可被下一 step 的 P1 撮合（`limit>ask` 的买单必然成交）或按 `tif='day'` 被撤（`status==='cancelled'`，冻结归零）。
27. 撤单后 `orders` 清空、`cash` 与冻结前一致。
28. `preview` 与 `trade` 的 `estNotional` 偏差 ≤ 1%（同一天同一盘口）。
29. 滑点：市价买 `qty > 盘口一档量` 时 `avgPx > ask` 且 `slipBps>0`。
30. `E_LIMIT_RANGE`：`limit = mid*2` 被拒。
31. `E_QTY`：`qty=0`、负数、股票 `1.5` 全被拒。
32. `lev` 越界（0 或 21）→ `E_LEV`。

**F. 费用与税（5 条）**
33. 股票佣金 0；商品 `notional*0.0008`；加密 `*0.0025`（各 ±0.01）。
34. 持有 10 天平仓盈利 → `term==='st'`、`tax===gross*0.45`（±0.02）。
35. 持有 400 天平仓（把 `openDay` 改成 `day-400`）→ `term==='lt'`、`tax===gross*0.25`。
36. 亏损平仓 → `tax===0`，且 `lossCarry` 记入对应年。
37. `closed[]` 与 `stats.trades` 同步递增；`stats.wins+stats.losses<=stats.trades`。

**G. 保证金与强平（8 条）**
38. `marginSnapshot`：`maintenance===grossExposure*0.04`、`health===equity/max(1,maintenance)`（1e-6）。
39. 构造 `health<1` → P4 开 call：`status==='open'`、`deficit>0`、`required>deficit`、`deadlineTick===tick+360`。
40. 同一 call 在未过期时再 step → 不重复开（`calls.length` 不增）。
41. 连续 9 次触发 → `calls.length===8`（cap）。
42. `deadline` 已过 + 无补仓 → P5 卖出，`status==='liquidated'`，`sold.length>=1`，`cash` 增加，`positions` 规模下降。
43. 强平「到位即停」：构造小幅缺口，卖出后 `health>=1.25*?`（以 `maintenance*1.25` 为准）且未清空全部持仓。
44. `resolveCall(id,'topup',{amount})` → `curedAmount+=amount`、`cash+=amount`、`status==='cured'`，下一 step 不再强平。
45. 卖光仍不够 → `status==='expired'`、`flags.bankruptcy===true`。

**H. 计息/贷款/保险/供应链（8 条）**
46. 负现金一日：`cash` 减少 `max(0,-cash)*apr/100/365`（±0.01），`ledger.financingPaid` 同步。
47. 空头一日：`cash` 减少 `abs(qty)*mark*borrowRate`（±0.01）。
48. 正现金一日：存款利息入账（`policyRate+spread`，±0.01）。
49. 贷款到期未还：`dpd>0`；30 天后 `stage===2`、90 天后 `stage===3`。
50. 保险：`day-lastChargeDay>=30` 才扣 80；`cash` 相应减少。
51. 保险冲击（强制造 `rng` 值）：投保→自付 200；未投保→现金 −2000、`health-15`。
52. 供应链：`utilization` 单调趋向上限、夹在 [0.05,1]；`unitCost.labour===revenue*0.10`（±0.01）。
53. `priceImpact` 在 share=0/0.5/1 时分别 ≈ 1.0 / 0.7 / 0.5（夹取生效）。

**I. 事件与宏观（5 条）**
54. `events.calendar(S,30)` 按 day 升序、含 `cpi/unemployment/gdp/cb` 四类。
55. 央行会议日：`policyRate` 变化幅度 ≤0.5pp 且 ∈[0,20]。
56. `impact` 落地后 `countries[].inflation` 变化方向与 `weight` 一致（±0.35 夹取）。
57. 新闻衰减：连续 5 天不新增 → `magnitude` 降到约 `0.35^?`（按 20%/天：`m*(0.8^5)`，±0.01）。
58. 传闻到 `settleDay` 必被结算（`rumor.resolvedDay===settleDay`，`wasTrue` 为布尔）。

**J. 评分/追踪（5 条）**
59. `<3` 笔交易 → `skill` 走冷启动公式（`0.28+dd*0.15+breadth*0.15`）±0.001。
60. 七档边界：`tierOf(0)=Pariah`、`tierOf(12)=Discredited`、`tierOf(86)=Renowned`、`tierOf(100)=Renowned`。
61. `components` 五项均在 [0,1]；`value∈[0,1]`。
62. 排行榜每 60 tick 才变（同日两次 `update` 的 `leaderboardTick` 相同）。
63. 三条告警（现金比/集中度/收益）在构造条件下都能出现。

**K. 存档（7 条）**
64. `save('slot1')` → `slots()` 里 `slot1.exists===true`；`load('slot1')` 后 `JSON.stringify(S)` 与保存时相同（**roundtrip**；`savedAt` 除外）。
65. 篡改 `chk` → `load` 返回 `E_CHECKSUM` 且内存 S 不变。
66. 篡改 `S.cash` 但保留 `chk` → `E_CHECKSUM`。
67. 坏 JSON → `E_PARSE`。
68. `v:99` → `E_VER`。
69. 裁剪：写入 1000 条 journal 后 `save`，读回 `journal.length===300`。
70. 配额降级：mock `localStorage.setItem` 首次抛 `QuotaExceededError` → 第二次成功，返回 `groomed:'aggressive'`。

**L. 不变量（10 条，对应 §4.11 I1–I10）**
71–80. 每条不变量在「一个随机但固定 seed 的 30 回合跑批」后逐条断言（I1/I2/I4/I5/I6/I9 最易破，必须显式跑）。

> 合计 **80 条**。允许拆成多个 `test()`，但编号与 §9.1 一一对应（测试名里带编号，便于 qa 定位）。

### 9.2 `test/mc-ui.js`（**CDP 浏览器冒烟**，实测脚本）+ 可选的静态契约检查

**实测事实（`test/mc-ui.js`，42,883 B，2026-12-14）**：这是一份**浏览器冒烟脚本**，不是静态检查——

- 用法 `node test/mc-ui.js [--keep]`（`--keep` 保留 Edge / 服务 / 临时 profile 供排障）；
- 自起静态服务 **8851**（已在跑则复用），Edge headless + CDP **9361** + 临时 profile；HTTP 一律走 `http.get`（Node 24 的 undici 与 `python http.server` keep-alive 有 `ERR_ASSERTION` 崩点）；
- 退出码：`0` = `ALL OK n checks`，`1` = 有失败项（明细打印在末尾），`3` = 等 `app/index.html` 出现（脚本就绪，t6 落地后直接重跑）。
- 已覆盖五组：**A** 页面加载（`readyState=complete`、`window.MC.state()` 可调用、`S` 含 `cash/clock/instruments`）；**B** 外壳（rail ≥13 且 `data-page` 唯一、`#top` + 净值/日读数、13 个 `#page-*`、terminal-fx 五挂载点 `#top/#stats/#btn-next/#pane-market/#tbx-hud`）；**C** 主视图（`#mc-main` 存在、默认页 overview ≥1 面板、切市场页内容变化且无报错）；**D** 全量巡览（13 页逐页点击 → 可见/非空白/无 JS 错误，逐页截图）；**E** 设置/消息/存档（`#btn-settings`/`#btn-msg`/`#btn-save` 打开 DOM 自绘模态、`#mc-scrim` 为 body 级、Esc 可关、全程无原生 `alert/confirm/prompt`）。

对应的验收口径（与脚本 A–E 一一对齐）：

18. 打开 `app/index.html`：`window.MC` 存在、`MC.state()` 非空、无 `console.error`（→ A）。
19. 依次点击 13 个 rail 按钮：每页 `.mc-page.on` 存在且容器 `offsetHeight > 0`（→ B/D）。
20. 点 `#btn-next` 3 次：`#stats` 匹配 `D\d+` 且 day 递增；`#mc-equity` 数值变化（→ B/E；**注意是 `#mc-equity`，`#top-*` 已废弃**）。
21. 交易页：选标的 → 填数量 → 点「买入」→ 持仓页出现该标的（→ D 的交互扩展）。
22. 存档 → 刷新 → 载入 → 净资产一致（±0.01）（→ E 的扩展）。

**静态契约检查（`test/mc-contract.js`）—— 当前不存在，属「可选 / 后续」，0.1.0 不作为交付项**。若后续要做，按其补：`fs.readFileSync` + 正则即可，**不需要 jsdom**，可在 `pack` 的构建前检查里复用。它要覆盖的理想清单（现状：A–E 已由 `mc-ui.js` 覆盖，下列为静态补充）：

- **A. 结构完整性**：`<!doctype html>`/`charset`/`viewport` 三件套；13 个 `#page-<id>` 各 1 次；13 个 `.mc-rail__btn[data-page]` 与页面 id 后缀一一对应；必备 id（按 §2.1 表 2.1-A：`#top`、`#stats`、`#btn-next`、`#pane-market`、`#tbx-hud`，加 `#mc-equity/#mc-pnl/#mc-margin`）；`#mc-scrim`、`.mc-app`、`.mc-rail`、`.mc-top`、`.mc-main` 各 1 个；`mc-theme.css` 先于 `mc-app.css`；脚本顺序严格等于 §10.2 的 15 条且无 `defer/async`。
- **B. 命名纪律**：`ui.js`/`pages.js` 里每个 `mc-` 类名都能在 `mc-theme.css` 命中（正则 `\.mc-[A-Za-z0-9_-]+` 取集合逐一比对，命中不到即失败）；`ui.js` 无 `style=` 内联颜色、无 `!important`；`mc-app.css` 不含 `--mc-` 令牌重定义与 `.mc-` 新类；`pages.js` 无 `document.write`、无未转义的 `innerHTML` 拼接（必须 `textContent`/`esc()`）。
- **C. 禁项扫描**：`app/js/*.js` 无 `Math.random(`/`new Date(`/`Date.now(`（白名单：`engine.js` 的 `meta.createdAt/savedAt` 两处）；无 `import `/`export `/`fetch(`/`import(`/`localStorage`（存档只走 `MC.save/load`）；无 `console.log` 残留（`console.warn/error` 允许）。
- **D. 交叉契约**：`MCData.instruments` 每个 `kind` 都在 UI 的 `kindLabel` 映射里；`MC.CONST.APP_VERSION === '0.1.0-exp'` 且 `#mc-ver` 文本一致；`terminal-fx.js` 未被修改（sha256 与 `docs/theme-notes.md` 基线一致）。

> **`test/` 目录纪律**：`node --test test/` 会把目录下匹配测试命名的文件全部收走。临时探针脚本（`_probe*.js`、`_fix_*.js`、`_lint_classes.js`、`_stripbom.js` 等）**必须放 `test/tmp/` 或跑完即删**，不得留在 `test/` 根（当前根目录有 15 个 `_*` 临时文件，属 qa 现场，清理不在本契约范围但要记一笔）。

---

## 10. 打包布局（`pack` 依据）

### 10.1 目录

```
D:\EndfieldMC\
  app\                      ← 唯一产品源（web/桌面/安卓共用，零构建）
    index.html              ← 外壳 id 冻结清单见 §2.1 表 2.1-A（顶栏读数 #mc-equity/#mc-pnl/#mc-margin）
    css\mc-theme.css  css\mc-app.css
    js\{rng,hash,data,events,market,trade,finance,insurance,supply,score,engine,terminal-fx,ui,pages,app}.js
    assets\{cg\*.webp, splash.svg, ...}
  test\{mc-engine.test.js, mc-ui.js, ui.html}
  docs\{mc-extract.md, theme-notes.md, endfield-arch.md}
  data\{mc-spec.json, arch.json}
  package.json             ← name/version 0.1.0-exp，scripts: test/build
  dist\web | dist\desktop | dist\android
```

### 10.2 `app/index.html` 的固定装载顺序（顺序敏感，不许 `defer/async`）

```html
<link rel="stylesheet" href="css/mc-theme.css">
<link rel="stylesheet" href="css/mc-app.css">
…
<script src="js/rng.js"></script>        <script src="js/hash.js"></script>
<script src="js/data.js"></script>       <script src="js/events.js"></script>
<script src="js/market.js"></script>     <script src="js/trade.js"></script>
<script src="js/finance.js"></script>    <script src="js/insurance.js"></script>
<script src="js/supply.js"></script>     <script src="js/score.js"></script>
<script src="js/engine.js"></script>     <script src="js/terminal-fx.js"></script>
<script src="js/ui.js"></script>         <script src="js/pages.js"></script>
<script src="js/app.js"></script>
```

15 个脚本。**加文件必须同步改本文与 `test/mc-ui.js` 的期望列表**（§9.2 A7）。

### 10.3 三端约束（硬性）

| 端 | 约束 |
|---|---|
| **web** | `file://` 直开可用：全部相对路径、无 `fetch`、无 ES module、无 CORS 依赖。可直接静态托管（`dist/web` 即 `app/` 的副本）。 |
| **桌面**（Electron/Tauri 由 pack 定） | 复用 `dist/web`；窗口 ≥1280×800；`webPreferences` 只开必要项，渲染进程零 Node 权限；`app/` 内不得出现 `require('fs')` 之类。 |
| **安卓**（Capacitor/Cordova 由 pack 定） | WebView 里 `localStorage` 可能只有 5MB → **必须**走 §8.5 裁剪；`viewport` 含 `viewport-fit=cover` + `env(safe-area-inset-*)`；`touch-action:manipulation`（防双击缩放）；返回键映射「回 overview → 再按退出」；横竖屏都要能看（CSS 已处理）。 |

### 10.4 版本与元信息（单源）

- `MC.CONST.APP_VERSION = '0.1.0-exp'`（唯一代码内真源）；`package.json.version` 同值；`index.html` 的 `.mc-rail__ver` 由 `app.js` 从 CONST 写入（不手写）。
- `MC.CONST.SAVE_NS` 含版本号 → 跨版本互不污染（同 Baker 的命名空间思路）。
- `data/arch.json` 的 `version` 与之一致。

### 10.5 构建产物里**不许**出现的东西

`node_modules`、`*.bak`、`test/`、`docs/`、`*.map`、任何 `.env`、`.DS_Store`、`thumbs.db`。`pack` 需在 `dist` 打包前跑一遍 `test/mc-ui.js`（静态检查），失败即中止。

---

## 11. 契约冻结与变更流程

### 11.1 已冻结（改一项=全员返工，必须先改本文件）

| # | 冻结项 | 位置 |
|---|---|---|
| F1 | 13 个页面 id 与其顺序 | §2.2 |
| F2 | 26 个 `mc-*` 结构类名 / 8 个 CSS 令牌名 | §2.1、§7.1 |
| F3 | S 的字段名、类型、语义（含 12 类数组元素） | §3.1–§3.5 |
| F4 | 八阶段顺序与各阶段副作用 | §4.2 |
| F5 | 每个模块的文件名与导出函数签名 | §5 |
| F6 | `MCData` 顶层键、枚举值、配额 | §6 |
| F7 | 存档键名、封装字段、`chk` 覆盖范围 | §8.1–§8.2 |
| F8 | 错误码字符串 | §5.10 |
| F9 | `CONST` 的键名（值可在 §11.3 里按证据调） | 附录 A |
| F10 | 装载顺序 | §10.2 |

### 11.2 变更流程

1. 提出方（content/engine/ui/qa）→ 消息给 `architect`，写明：**要改什么 / 为什么现有契约不够 / 影响谁**。
2. `architect` 改本文（在 §11.3 追加一行）、同步 `data/arch.json`、广播受影响方。
3. **允许的异步窗口**：只有「新增函数」可在 1 轮内先实现后补文档；**改字段名、改枚举、改顺序、改类名一律不行**。
4. 发现别人越界（改了不该改的文件、写了不该写的字段）→ 直接消息该成员 + 抄送 `captain`，不要自己动手改他的文件。

### 11.3 变更记录

| 版本 | 日期 | 变更 | 影响方 |
|---|---|---|---|
| 1.0 | 2026-12-14 | 初版冻结：13 页 / S 全形状 / 八阶段 / 8 模块签名 / MCData / 主题对接 / 存档 / 测试 80+17 条 | 全部 |
| 1.1 | 2026-12-14 | 按队长补充约束对齐视觉层：令牌与类名一律取 `mc-theme.css` 实测清单；新增「需 art 追加」三项（`.mc-tip` / `@media print` / `.mc-toast-stack`）与降级方案；`data/arch.json` 改为纯数据 | art/ui |
| 1.2 | 2026-12-14 | 口径调整落表：小时限幅 ±10%、追保 6h 窗与强平 3h 窗在回合制下的映射（§3.6/§4.7）；两套保证金统一为一套 | engine |
| 1.3 | 2026-12-14 | 按 qa/ui 实测修订 5 项（顶栏 id、卡片类名、`test/` 命名、S 先行签名、clock 字段）+ 恢复 §3.3 标题 + §7.4 三项标注已落地；逐条见附录 D | ui/qa/art |

---

## 12. 交付检查表（各自 Definition of Done）

### 12.1 `content`（t4）
- [ ] `app/js/data.js` 存在，`window.MCData` 可 `require` 后用（node 下 `module.exports` 也要给）。
- [ ] §6.1 的 9 项配额全达标；§6.8 的 7 条校验全过。
- [ ] 深度冻结；`meta.startCash===100000`；`help.tips>=20`、`glossary>=30`。
- [ ] 12 家公司 × 12 支股票 1:1；sector 覆盖 ≥8 个不同值。
- [ ] 事件模板覆盖 6 类 kind，`macro` 覆盖 4 个 impactKey × 双向。
- [ ] 文案无真实公司名/真实货币代码；标题 ≤40 字。

### 12.2 `engine`（t5）
- [ ] 8 个必需文件 + `rng.js`/`hash.js` 全部按 §5 的签名导出；`node -e "require('./app/js/engine.js')"` 不报错。
- [ ] `test/mc-engine.test.js` 80 条全绿。
- [ ] §4.11 的 10 条不变量在 30 回合跑批后成立。
- [ ] `file://` 打开 `app/index.html` 时 `window.MC` 就绪（无 `require` 报错）。
- [ ] 无 `Math.random/Date.now`（两处豁免除外）；`rng.norm` 无跨 step 缓存。

### 12.3 `ui`（t6）
- [ ] 13 页全部可渲染，每页有 `.mc-page__hd`、KPI 条或卡片，空态用 `.mc-empty`。
- [ ] `test/mc-ui.js` 的 17 条静态检查全绿（尤其 A8 类名白名单、C12 禁项）。
- [ ] 只用 §5.1 的门面函数；没有任何 `S.xxx =` 赋值。
- [ ] `#top/#stats/#btn-next/#pane-market/#tbx-hud` 五 id 齐备，`BakerFX.install` 成功；顶栏三读数 id 为 `#mc-equity/#mc-pnl/#mc-margin`（完整清单见 §2.1 表 2.1-A）。
- [ ] 桌面 1280×800 与手机 390×844 两档下无横向溢出（`.mc-tbl-wrap--scroll` 内滚动）。
- [ ] 未修改 `mc-theme.css`、`terminal-fx.js`、`data.js`、`engine.js`。

### 12.4 `qa`（t7）/ `pack`（t8）
- [ ] `node --test test/` 全绿；`node test/mc-ui.js` 退出码 0（A–E 五组，见 §9.2）。
- [ ] 打包三件产物可启动；安卓 localStorage 长局（≥300 天）不爆（走 aggressive groom）。
- [ ] 版本号三处一致（CONST / package.json / arch.json）。

---

## 附录 A：`MC.CONST` 全表（共 123 个键，engine 照抄，值有出处；`Object.freeze`）

```js
MC.CONST = {
  /* 元信息 */
  APP_VERSION:'0.1.0-exp', SAVE_NS:'mc.talos.0.1.0-exp', SAVE_VERSION:1, EPS:1e-9,
  /* 时间（mc-extract §2） */
  TICK_PER_MINUTE:1, MINUTES_PER_HOUR:60, HOURS_PER_DAY:24, TICK_PER_DAY:1440,
  TICK_PER_YEAR:525600, DAYS_PER_YEAR:365, DAYS_PER_MONTH:30, START_DAY:1, START_HOUR:9,
  /* 开局 */
  START_CASH:100000,
  /* 行情（§4.3） */
  PRICE_TICK:0.01, MOVE_CAP_HOURLY:0.10, DEPTH_LEVELS:60, KAPPA:0.08, BETA_SCALE:1.0,
  MACRO_DRIFT_CAP_DAILY:0.0015,
  /* 保证金/追保（mc-extract §4） */
  MAINT_PCT:0.04, MARGIN_TARGET:1.25, CALL_WINDOW_HOURS:6, CALL_WINDOW_TICKS:360,
  SELLOUT_HOURS:3, CALL_GAP_TICKS:1440, EPISODE_CAP:8, LEV_MIN:1, LEV_MAX:20,
  /* 融资/借券（§5/§6） */
  FIN_SPREAD_PP:2.8, FIN_APR_MIN:0.5, FIN_APR_MAX:30,
  BORROW_EQ:0.0001, BORROW_MACRO:0.0002,
  /* 佣金 */
  COMM_STOCK:0, COMM_FUTURE:0, COMM_COMMODITY:0.0008, COMM_CRYPTO:0.0025,
  COMM_BOND:0.0010, COMM_FX:0.0005,
  /* 税（§10/§18） */
  TAX_ST:0.45, TAX_LT:0.25, LT_HOLD_DAYS:365, DIV_TAX:0.20, LOSS_CARRY_YEARS:5,
  /* 银行/信贷（§8/§9） */
  CAR_MIN:0.08, LEV_RATIO_MIN:0.03, BANK_WELL:0.05, BANK_ADQ:0.04, BANK_CRIT:0.02,
  BANK_CCB:0.025, LOAN_TERM_DAYS:30, STAGE2_DAYS:30, STAGE3_DAYS:90,
  STAGE2_PD_MULT:2.0, PD_FLOOR:0.0003, LGD_UNSECURED:0.45,
  /* 保险（§11） */
  INS_PREMIUM:80, INS_SHOCK_P:0.08, INS_UNINSURED_COST:2000, INS_COPAY:200,
  INS_HEALTH_LOSS:15, INS_MONTH_DAYS:30,
  /* 宏观（§14） */
  CB_MEETING_DAYS:42, CPI_DAYS:30, UNEMP_DAYS:30, GDP_DAYS:90, EARNINGS_DAYS:90,
  TAYLOR_INFL:1.2, TAYLOR_UNEMP:0.5, TAYLOR_GDP:0.5, CB_MAX_STEP_PP:0.5,
  RATE_MIN:0, RATE_MAX:20, POTENTIAL_GROWTH:2.0, CYCLE_AMPL:0.8, CYCLE_YEARS:7,
  UNEMP_MIN:2, UNEMP_MAX:20, STANDARD_NAIRU:4.5,
  /* 新闻（§15/§16） */
  NEWS_THRESH:0.10, NEWS_HIGH_IMPACT:0.45, NEWS_TAG_HIGH:0.50,
  W_RATE:-0.30, W_INFL:-0.12, W_UNEMP:-0.25, W_GDP:0.20, IMPACT_CLAMP:0.35,
  NEWS_DECAY:0.20, RUMOR_TRUE:0.55, RUMOR_MAG:0.08, EVENTS_PER_DAY:1, HIGH_IMPACT_P:0.12,
  NEWS_CAP:400,
  /* 评分（§18） */
  SCORE_W_WIN:0.35, SCORE_W_PAYOFF:0.25, SCORE_W_DD:0.25, SCORE_W_BREADTH:0.15,
  SCORE_COLD_TRADES:3, SCORE_SMOOTH:0.10, SCORE_INTERVAL_TICKS:120,
  EXEC_WEIGHT:0.06, EXEC_SLIP_BPS:25, EXEC_MIN_FILLS:5,
  DD_SCALE:0.30, DD_BLOWUP_WINDOW:7200, DD_BLOWUP_HALF:0.5, PAYOFF_CAP:3.0,
  RANK_INTERVAL_TICKS:60, RANK_ROWS:12,
  TIERS:[0,12,26,40,56,70,86], SKILL_CUTS:[0.30,0.50,0.68,0.85],
  TIER_NAMES:['Pariah','Discredited','Doubted','Unknown','Credible','Respected','Renowned'],
  /* 供应链（§13） */
  SUPPLY_UTIL_STEP:0.0074, SUPPLY_LABOUR:0.10, SUPPLY_UPKEEP:0.05,
  SUPPLY_PRICE_IMPACT_COEF:0.6, SUPPLY_PRICE_IMPACT_FLOOR:0.5, STORAGE_RATE:0.00008,
  /* 存档（§8） */
  QUOTA_WARN:3500000,
  GROOM:{ journal:[300,80], news:[400,100], closed:[200,60], hist:[240,40],
          countryHistory:[240,40], scoreHistory:[60,12], claims:[24,8] },
  JOURNAL_CAP:500, CLOSED_CAP:200
};
```

## 附录 B：文件归属速查

| 文件 | 唯一写者 | 只读方 |
|---|---|---|
| `app/js/data.js` | content | 全部 |
| `app/js/{rng,hash,events,market,trade,finance,insurance,supply,score,engine}.js` | engine | ui（只读调用） |
| `app/css/mc-theme.css`、`app/js/terminal-fx.js`、`app/assets/**` | art | 全部只读 |
| `app/index.html`、`app/js/{ui,pages,app}.js`、`app/css/mc-app.css` | ui | pack（打包时读） |
| `app/js/*.css` 之外的 `test/**` | qa | pack |
| `docs/endfield-arch.md`、`data/arch.json` | architect | 全部 |
| `dist/**`、`package.json` | pack | — |

## 附录 C：反例清单（出现即返工）

1. 在 `ui.js` 里写 `S.cash = S.cash - x`（应调 `MC.trade`）。
2. 在 `market.js` 里 `Math.random()`（应 `MC.rng.next(S)`）。
3. 给 `journal` 直接 `S.journal.push({...})`（应 `MC.events.push(S, entry)`）。
4. 页面切换用 `el.style.display='block'`（应切 `.on`）。
5. 新建 `.mc-row2`、`.mc-cardx` 之类自造类名（§9.2 B 组命名纪律会失败）。
6. 在 `mc-theme.css` 里加 `.mc-tip`（那是 art 的地盘，走 §11.2 流程）。
7. `MCData` 被 `S.companies = MCData.companies`（浅引用 → 运行期污染数据；必须深拷贝）。
8. 存档里存 `Date` 对象或 `undefined`（`JSON.stringify` 丢键 → 校验失败）。
9. 用 `fetch('data/mc.json')` 读数据（`file://` 下必挂）。
10. 在 `step()` 中途 `return` 而不回滚（P0 的快照 `__snap` 就是为了这个）。

---

*本文冻结于 2026-12-14。任何与代码不一致之处，先信本文；本文错了就改本文（§11.2），不要各自为政。*

---

## 附录 D：修订记录（2026-12-14，对 `qa`/`ui` 实测的逐条裁决）

原则：**以实测为准**。每条给出「文档原文 → 实测 → 处置」；认为不该改文档的，写明理由并保留原样。

1. **§2.1 顶栏 id** — 原文用旧 `top-*` 前缀（净值/保证金两个 span）→ 实测 `app/index.html`：外层仍是 `#top`，净值 `#mc-equity`、日变动 `#mc-pnl`（容器 `#mc-pnl-stat`）、保证金 `#mc-margin`（容器 `#mc-margin-stat`），另含 `#mc-crumb/#mc-session/#mc-tod/#tbx-hud/#stats` → 处置：骨架块改实测 id，并新增 **表 2.1-A「外壳 id 绑定表」** 全量标冻结；旧 `top-*` 前缀一律废弃、全文不再出现。§7.2、§9.2 第 20 条、§10.1、§12.3 同步。
2. **§2 卡片类名** — 任务建议写「卡片 `.mc-panel`，别名 `.mc-card`，ui 两者都挂」→ 实测：`mc-theme.css` 里 **`.mc-panel` 根本不存在为类**（`mc-panel` 的 24 处命中全是 `--mc-panel/--mc-panel-2/--mc-panel-3` 背景令牌），`ui.js` 全量只用 `.mc-card` → 处置：**不采纳「别名」写法**（理由：没有可挂的 `.mc-panel` 类；加别名会与令牌名混淆，并让 §9.2 B 组「不得自造类名」的闸门自相矛盾），改为在 §2.3 与 §7.2 明写「卡片唯一类名 `.mc-card`；`.mc-panel` 不是类」。
3. **§9.2 test 命名** — 原文：`test/mc-ui.js` = 静态契约检查（node 跑）→ 实测：`test/mc-ui.js` 是 **CDP 浏览器冒烟**（自起静态服务 8851、Edge headless CDP 9361、退出码 0/1/3、覆盖 A–E 五组）；`test/mc-contract.js` **不存在** → 处置：标题与正文改为「CDP 冒烟（实测）+ 可选的静态契约检查」，17 条静态项收窄为「`test/mc-contract.js`（当前不存在，可选/后续）」，不假装已有；§9.1 的 CI 说明与 §12.3 验收改为 `node --test test/` + `node test/mc-ui.js`，并补 `test/` 目录纪律。
4. **§5 接口签名首参** — 原文个别处出现省 `S` 的形态 → 实测：`engine.js:562` 门面是 `MC.quote(sym)`，模块级是 `MC.market.quote(S, sym)`（首参 `S`）→ 处置：模块级签名统一 `S` 先行（§5 原本如此，复查无残留），门面 `MC.quotes(syms?)` 单列；§10 无省 `S` 的旧写法。
5. **§3 状态时间字段** — 原文 `clock:{day,hour,tick,year,dayOfYear,speed}` → 实测 `engine.js:129`：`clock:{tick, day, hour, minute}`，`engine.js:241` 亦只碰 `clock.minute`，无顶层 `day` → 处置：§3.1 收敛为 4 字段，`year/dayOfYear` 标注为派生（由 `day` 推）、`speed` 移入 `S.settings`；全文不再出现顶层日字段写法。

附带修正（同批顺手，非实测驱动）：

6. 恢复被误删的 `### 3.3 数组元素：Loan / Insurance / Risk / MarginCall` 标题（该块此前挂在 §3.2b 之后、无标题）。
7. §7.4「需 art 追加」三项标注**已全部落地**（实测 `.mc-tip` 43 处、`@media print` 2 处、`.mc-toast-stack` 6 处），降级方案降为备选。
8. 附录 C 第 5 条的自造类名例子改为 `.mc-cardx`（避免与 `--mc-panel` 令牌混淆）。







