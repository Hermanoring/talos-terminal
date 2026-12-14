# MARGIN CALL · TALOS

> **塔罗斯轨道交易所 · 保证金交易实验终端**（MARGIN CALL · TALOS / TALOS-II 轨道终端）
> 独立实验性应用｜纯静态前端 + Electron 桌面 + Android WebView 包｜版本 **0.2.0**（2026-12-14）
>
> 以 **MarginCall** 的底层架构与玩法机制为蓝本重新实现，美术风格沿用《明日方舟：终末地》的工业编辑风；
> 与 MarginCall、鹰角网络、Hypergryph 均无关联，仅作学习与实验用途，非商业、非官方。

![总览](docs/screenshots/01-overview.png)

## 它是什么

一个**角色扮演式保证金交易模拟器**。你带着 100,000 CR 进入塔罗斯交易所（TALOS Exchange），在 24 个可交易标的上做多/做空/融券；行情由**真实的限价订单簿**（价格-时间优先、部分成交、做市商/动量/逆向/噪音/机构五类主体）驱动，按**分钟时钟**运行；内置维持保证金 4%、追保窗口 6 小时、强平窗口 3 小时、日终结算、保险、供应链、新闻事件、评分与存档。包含 13 个页面（总览 / 行情 / 交易台 / 持仓 / 风控 / 银行 / 保险 / 供应链 / 公司 / 消息 / 日志 / 评级 / 设置）与顶栏实时开关。

## 核心机制（v0.2.0）

**引擎**（`app/js/engine.js` + `market/trade/finance/insurance/supply/events/score/rng/hash/lob.js`）

| 子系统 | 说明 |
|---|---|
| 时钟 | `S.clock.tick` = 全局分钟；`MC.tickMinute(n)` 逐分钟推进；`MC.step()` = 推进一日（1440 分钟 + 日终结算 P3–P8） |
| 订单簿 LOB | 价格-时间优先、限价挂单排队、市价穿档按量加权成交、撤单、60 档聚合、自挂单标记；`MC.market.book/bookSnapshot/placeLimit/placeMarket/cancelOrder` |
| 交易主体 | 做市（mmSpreadBps 60）、信息（skill .3–.9）、动量、逆向、噪音、机构流；订单进同一 LOB，last 只由成交更新；±10% 限幅 |
| K 线 / 成交 | `S.kline[sym][1m/5m/15m/1h/1D]`（OHLCV，cap 240）与 `S.tape`（200 条）由引擎逐 tick 累积 |
| 保证金 | 维持 4%、目标 125%、追保 6h（360 分钟）→ 强平 3h（180 分钟）；股票 50%、杠杆按品种；`MC.finance.marginSnapshot/checkMargin/liquidate` |
| 银行 / 保险 / 供应链 | 存贷款、保险事件、3 条链 13 产品（从 MarginCall 机制提取）；事件 61 模板、国家 5、公司 12、品种 24（股票 12 + 商品 4 + 加密 2 + 债券 2 + 外汇 2 + 指数 2） |
| 评估与存档 | 评分/评级、`MC.save/load/slots`（`mc.talos.<version>.slotN`，自动存档 slot1），旧档迁移 |

**界面**（`app/index.html` + `ui.js` + `pages.js` + `app.js` + `mc-app.css` + `mc-theme.css` + `chart.js` + `terminal-fx.js`）

- 左侧轨道栏 13 页；顶栏 HUD（净值/日变动/保证金占用/时钟/消息/设置/存档/推进一日/实时开关）
- 行情页：标的清单 + 头部行情 + **MCChart 实时 K 线**（1m/5m/15m/1h/1D、OHLC + MA5/10/20 + 成交量 + 十字线 + 空态）+ **60 档盘口梯子**（深度条、累计、盘口失衡）+ **深度图** + **逐笔成交 tape**
- 交易台：市价/限价、买/卖、杠杆（上限钳制 + 提示）、凭证实时预览、确认框、真实成交与持仓
- 持仓/风控/银行/保险/供应链/公司/消息/日志/评级/设置（自绘模态）；消息中心与设置复用 Baker Terminal 的资产与交互
- 真实动画细节：K 线脉冲、报价行滚动、Toast 栈、骨架微动、CRT/雨幕可关、`prefers-reduced-motion` 全冻结、触屏 hover 降级

## 截图

| K 线 + 盘口 + tape | 交易台 |
|---|---|
| ![行情](docs/screenshots/22-kline.png) | ![交易台](docs/screenshots/03-trade.png) |

| 总览（曲线空态） | 保险 |
|---|---|
| ![总览](docs/screenshots/01-overview.png) | ![保险](docs/screenshots/07-insurance.png) |

## 快速开始

```bash
cd app
python -m http.server 8851
# 打开 http://127.0.0.1:8851/index.html
```

需要 Node ≥ 18（测试与打包）；测试用 Edge headless + Python 静态服务。

### 测试

```bash
node test/mc-engine.test.js     # 引擎 294 项（LOB / 保证金 / 时钟 / K线 / 确定性 / 性能 1440 tick ≈ 187ms）
node test/mc-ui.js              # 浏览器全流程 198 项（自起 8851 + Edge headless，截图 shot-ef/mc/）
node test/ui.html               # 静态页面自测 30 项
node test/chart-helper.js       # K 线纯函数 10+ 项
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
  v0.2-audit.md     现状核查与 MarginCall 对照
  v0.2-plan.md      路线规划（v0.2.0 → v0.3.x）
  v0.2-guide.md     v0.2.0 制作指导书（契约）
  theme-notes.md    终末地 Design System 落地记录
  endfield-arch.md  架构与数据契约（冻结）
  mc-extract.md     MarginCall 机制提取（反编译学习笔记；不包含其源码）
  content-notes.md  数据表与 v0.2 契约
  qa-report.md      验收报告
  pack-notes.md     打包与自检记录
test/       引擎/浏览器/静态页面测试
build/      打包脚本（build.ps1 / verify.ps1 / asar-check.js）
desktop/    Electron 壳源码
android/    Android 工程
```

## 与 MarginCall 的关系

- **学习方式**：对已安装的 MarginCall（Unity / Mono）做机制提取与反编译阅读，记录其公式、常量与页面结构（见 `docs/mc-extract.md` 与 `docs/v0.2-audit.md`），再在 TALOS 里以独立代码重写；**不包含** MarginCall 的任何代码、资源或美术。
- **美术**：采用《明日方舟：终末地》的工业编辑风（信号黄 #FFFA00、大量留白、等宽数据字、切角、细颗粒）与社区设计规范来重做 TALOS 自己的界面；所有图像/图标为项目自制。
- **简化取舍**：MarginCall 中昂贵的仿真（每秒 10 tick 全 agent + 完整银行/保险/期权/并购/拆并股）在 TALOS 中做了 O(1) 微结构与日终结算的折中，保留可玩性与确定性。

## 版本路线

- v0.1.0-exp：13 页 + 日推进 + 基础保证金/银行/保险/供应链（基线）
- **v0.2.0（当前）**：真实 LOB + 6 类主体 + 分钟时钟 + OHLCV K 线 + tape + MCChart/60 档盘口/深度图 + 实时开关 + 终末地 Design System v2（亮/暗）
- v0.3.0：K 线视效 v2（自适应缩放/平滑曲率/关键标记/动画）+ 顶栏嵌套页签 + 公司账本/股权与董事会/运营设施/新闻中心 + 整体提亮
- v0.3.1+（规划中）：合约/期权/ETF、公司并购与代理权、宏观、算法交易

## 声明

本项目为学习与实验性质的**虚构交易模拟器**，所有标的、公司、国家、行情、新闻均为虚构，不构成任何投资建议；不提供真实交易、不连接真实账户、不采集任何数据。桌面包尚未代码签名，首次运行会有 SmartScreen 提示。代码以 MIT 许可发布（见 `LICENSE`）。
