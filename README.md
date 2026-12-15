# MARGIN CALL · TALOS

> **塔罗斯轨道交易所 · 保证金交易实验终端**（MARGIN CALL · TALOS / TALOS-II 轨道终端）
> 独立实验性应用｜纯静态前端 + Electron 桌面 + Android WebView 包｜版本 **0.4.0**（2026-12-15）
>
> 以 **MarginCall** 的底层架构与玩法机制为蓝本重新实现，美术风格沿用《明日方舟：终末地》的工业编辑风；
> 与 MarginCall、鹰角网络、Hypergryph 均无关联，仅作学习与实验用途，非商业、非官方。

![行情与 K 线 v3](docs/screenshots/30-kline-v2.png)

## 它是什么

一个**角色扮演式保证金交易模拟器**。你带着 100,000 CR 进入塔罗斯交易所（TALOS Exchange），在 24 个可交易标的上做多/做空/融券；行情由**真实的限价订单簿**（价格-时间优先、部分成交、做市商/动量/逆向/噪音/机构五类主体）驱动，按**分钟时钟**运行；内置维持保证金 4%、追保窗口 6 小时、强平窗口 3 小时、日终结算、保险、供应链、新闻事件、公司账本、股权与董事会、运营设施、评分与存档。**顶栏多层嵌套页签**分 10 组、共 **16 个页面**（总览 / 行情 / 新闻中心 / 交易台 / 持仓 / 风控 / 账户 → 银行·保险 / 公司 → 账本·股权董事会 / 运营 → 设施·供应链 / 评级 / 日志 / 设置）。

## 核心机制（v0.4.0）

**引擎**（`app/js/engine.js` + `market/trade/finance/insurance/supply/events/score/rng/hash/lob.js`）

| 子系统 | 说明 |
|---|---|
| 时钟 | `S.clock.tick` = 全局分钟；`MC.tickMinute(n)` 逐分钟推进；`MC.step()` = 推进一日（1440 分钟 + 日终结算 P3–P8） |
| 订单簿 LOB | 价格-时间优先、限价挂单排队、市价穿档按量加权成交、撤单、60 档聚合、自挂单标记；`MC.market.book/bookSnapshot/placeLimit/placeMarket/cancelOrder` |
| 交易主体 | 做市（mmSpreadBps 60）、信息（skill .3–.9）、动量、逆向、噪音、机构流；订单进同一 LOB，last 只由成交更新；±10% 限幅 |
| K 线 / 成交 | `S.kline[sym][1m/5m/15m/1h/1D]`（OHLCV，cap 240）与 `S.tape`（200 条）由引擎逐 tick 累积；展示层由 **K 线系统 v3**（`kline-engine.js` 模板引擎 + `chart.js` 适配层）渲染 |
| 保证金 | 维持 4%、目标 125%、追保 6h（360 分钟）→ 强平 3h（180 分钟）；股票 50%、杠杆按品种；`MC.finance.marginSnapshot/checkMargin/liquidate` |
| 银行 / 保险 / 供应链 | 存贷款、保险事件、3 条链 13 产品；事件 61 模板、国家 5、公司 12、品种 24（股票 12 + 商品 4 + 加密 2 + 债券 2 + 外汇 2 + 指数 2） |
| 公司账本（v0.3） | `MC.company.list/detail/ledger/dividend/buyback/issue`；12 家公司季度营收/EPS/分红/回购账本，利润税 20%，日营收到账、季末记录、T+1 派息，AI 回购用独立 PRNG |
| 股权与董事会（v0.3） | `MC.board.overview/tenderOffer/propose/proxyFight`；席位门槛 4/5/15/30/50%、控制线 50%、5 席制；要约收购 ≤40% 流通 + 5% 溢价 + 冲击成本；代理权争夺（费用/成功率/90 天临时席位）；三项提案按席位解锁 |
| 运营设施（v0.3） | `MC.ops.kinds/build/upgrade/sell/summary/tick`；6 类设施 × 最多 5 座/× 12 座总计，建设/升级/出售、国家选择、修 2 日、收入受行业情绪与稳定度调节 |
| 新闻中心（v0.3） | `MC.news.*`：7 类别筛选（宏观/公司/传闻/市场/监管/世界/全部）、公司筛选、关键词搜索、未读追踪、单条/全部已读、来源字段；事件生成器写入同一列表且旧档归一 |
| 评估与存档 | 评分/评级、`MC.save/load/slots`（`mc.talos.<version>.slotN`，自动存档 slot1），旧档迁移（缺字段补默认） |

**界面**（`app/index.html` + `ui.js` + `pages.js` + `app.js` + `mc-app.css` + `mc-theme.css` + `kline-engine.js` + `chart.js` + `terminal-fx.js`）

- **顶栏多层页签**：`#mc-topnav` 10 组 + `#mc-subnav` 二级页签（行情→市场/新闻中心；账户→持仓/银行/保险；公司→总览/账本/股权董事会；运营→运营/供应链）
- **K 线系统 v3（kline-engine.js + chart.js 适配层）**：模板 KlineEngine 1.0.0 移植（Series / IndicatorSet / Chart / Feed）；蜡烛+影线+最新柱高亮、最新价虚线+价签+脉冲、MA5/10/20（Catmull-Rom 平滑）、EMA12/26、成交量副图、十字光标 OHLCV 浮层、**滚轮缩放 / 拖拽平移 / 双击复位 / 键盘操作**、自适应（最近 60 根）与全幅（全部 bars）切换、开/平仓标记（三角 + 字）、DPR 自适应、`ResizeObserver`、空态文案；`MCChart.version = v3`，旧 v2 对外 API 与 `_` 纯函数全部保留
- **行情页**：标的清单 + 头部行情 + 周期按钮 1m/5m/15m/1h/1D + K 线 v2 + **60 档盘口梯子**（深度条、累计、盘口失衡）+ **逐笔成交 tape** + 自选
- **交易台**：市价/限价、买/卖、杠杆（上限钳制 + 提示）、凭证实时预览、确认框、真实成交与持仓、开平仓动画（`#mc-trade-flash` 金条 220ms、新行 `.mc-row-enter`、平仓 `.mc-row-exit`、价格滚动、toast、`prefers-reduced-motion` 终态）
- **公司三页**：账本（季度表 + 近 8 季柱状 + 分红/回购记录）、股权与董事会（股权条、5 席卡、要约表单、代理权争夺、提案）、公司总览；**运营页**（设施卡、建造/升级/出售、汇总）；**新闻中心**（搜索/类别/公司/未读）
- **整体提亮**：v3 深炭系（不再纯黑）+ `html[data-theme="light"]` 亮色主题（`MCUI.setTheme/themeGet`，持久化 `mc.talos.theme`）
- 复用 Baker Terminal 的首屏、消息中心、设置中心、存档面板（自绘模态）与终末地设计 token（信号黄 `#FFFA00`、中文无衬线正文 + 等宽结构层、切角、纹理预算 ≤2 种/屏、`prefers-reduced-motion` 全冻结）

## 截图

| K 线 v2（自适应 / 全幅 / 十字线） | 行情 + 60 档盘口 + tape |
|---|---|
| ![K 线 v2](docs/screenshots/30-kline-v2.png) | ![行情](docs/screenshots/22-kline.png) |

| 公司账本 | 股权与董事会 |
|---|---|
| ![账本](docs/screenshots/25-company-ledger.png) | ![股权](docs/screenshots/26-company-equity.png) |

| 运营设施 | 新闻中心 |
|---|---|
| ![运营](docs/screenshots/27-operations.png) | ![新闻](docs/screenshots/28-news-center.png) |

| 总览 | 亮色主题 |
|---|---|
| ![总览](docs/screenshots/01-overview.png) | ![亮色](docs/screenshots/light-theme.png) |

## 快速开始

```bash
cd app
python -m http.server 8851
# 打开 http://127.0.0.1:8851/index.html
```

需要 Node ≥ 18（测试与打包）；测试用 Edge headless + Python 静态服务。

### 测试

```bash
node test/mc-engine.test.js     # 引擎 426 项（LOB / 保证金 / 时钟 / K线 / tape / 公司 / 董事会 / 设施 / 新闻 / 确定性 / 性能 1440 tick ≈ 175ms）
node test/chart-helper.js       # K 线纯函数 114 项（含 240 bar 0.055ms 基准）
node test/mc-ui.js              # 浏览器全流程 285 项（含 K 线 v3 的 P01–P11：版本/周期/自适应全幅/标记/悬停/脉冲/空态；自起 8851 + Edge headless）
node test/ui.html               # 静态页面自测 31 项
```

### 桌面版 / Android 版

```bash
# 桌面：desktop/app 由 app/ 同步；main.js 读取 userData 的 talos-settings.json（无边框/置顶/尺寸）
cd desktop && npm install && npm run dist      # electron-builder: NSIS + portable

# Android：Gradle 工程（applicationId com.meridian.talos），assets/www = app/
cd android && gradlew assembleRelease          # 需要本机 JDK 17 + Android SDK
```

发布产物见本仓库 **Releases**（APK / Setup / Portable / SHA256）。
应用与 Baker Terminal 完全隔离：独立 userData（`TalosMarginCall`）、独立存档前缀、独立端口/构建产物。

## 仓库结构

```
app/        纯静态前端（index.html、js/、css/、assets/、docs/）
docs/       设计与说明
  v0.4-kline-v3.md  v0.4.0 K 线系统 v3 重制说明
  v0.3-guide.md     v0.3.0 制作指导书（契约）
  v0.2-audit.md     现状核查与 MarginCall 对照
  v0.2-plan.md      路线规划（v0.2.0 → v0.3.x）
  v0.2-guide.md     v0.2.0 制作指导书（契约）
  theme-notes.md    终末地 Design System 落地记录
  endfield-arch.md  架构与数据契约（冻结）
  mc-extract.md     MarginCall 机制提取（反编译学习笔记；不包含其源码）
  content-notes.md  数据表与 v0.3 契约
  qa-report.md      验收报告
  pack-notes.md     打包与自检记录
test/       引擎/浏览器/静态页面测试 + 独立验收探针
build/      打包脚本（build.ps1 / verify.ps1 / asar-check.js）
desktop/    Electron 壳源码
android/    Android 工程
```

## 与 MarginCall 的关系

- **学习方式**：对已安装的 MarginCall（Unity / Mono）做机制提取与反编译阅读，记录其公式、常量与页面结构（见 `docs/mc-extract.md` 与 `docs/v0.2-audit.md`），再在 TALOS 里以独立代码重写；**不包含** MarginCall 的任何代码、资源或美术。
- **美术**：采用《明日方舟：终末地》的工业编辑风（信号黄 #FFFA00、中文无衬线正文 + 等宽数据字、切角、细颗粒、纹理预算）与社区设计规范来重做 TALOS 自己的界面；所有图像/图标为项目自制。
- **简化取舍**：MarginCall 中昂贵的仿真（每秒 10 tick 全 agent + 完整银行/保险/期权/并购/拆并股）在 TALOS 中做了 O(1) 微结构与日终结算的折中，保留可玩性与确定性。

## 版本路线

- v0.1.0-exp：13 页 + 日推进 + 基础保证金/银行/保险/供应链（基线）
- v0.2.0：真实 LOB + 6 类主体 + 分钟时钟 + OHLCV K 线 + tape + 60 档盘口 + 实时开关 + 终末地 Design System v2（亮/暗）
- v0.3.0：K 线视效 v2（自适应缩放/平滑曲率/关键标记/开平动画）+ 顶栏多层嵌套页签 + 公司账本 / 股权与董事会 / 运营设施 / 新闻中心 + 整体提亮与亮色主题
- **v0.4.0（当前）**：K 线系统 v3 —— 以 KlineEngine 1.0.0 模板重制（真实引擎渲染、缩放/平移/键盘交互、十字光标、EMA、开平标记、自适应/全幅、亮色 token 对齐）；`chart.js` 变为 v3 适配层，旧 API 兼容
- v0.3.1+（规划中）：合约/期权/ETF、公司并购与代理权、宏观、算法交易

## 声明

本项目为学习与实验性质的**虚构交易模拟器**，所有标的、公司、国家、行情、新闻均为虚构，不构成任何投资建议；不提供真实交易、不连接真实账户、不采集任何数据。桌面包尚未代码签名，首次运行会有 SmartScreen 提示。代码以 MIT 许可发布（见 `LICENSE`）。
