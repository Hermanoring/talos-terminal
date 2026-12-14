# MarginCall 机制与数值提取（反编译学习）

> 目的：把 MarginCall（Unity 商业模拟游戏）的底层经济/交易机制、数值常量、页面与系统结构，提取成 **MARGIN CALL · TALOS 0.1.0-exp 可执行的规格**。
> 输入：`D:\Baker\_mc_src`（ilspycmd 反编译，**1673 个 .cs / 27.8 MB，全部平铺在一个目录**）、`D:\SteamLibrary\steamapps\common\MarginCall`。
> 机器可读版本：`D:\EndfieldMC\data\mc-spec.json`（本文每节末尾给出 JSON 键路径的对应关系；`value: null` 即「未找到」，全部 6 项列在 `_meta.unfound` 与附录 A）。
> 提取日期：2026-12-14。**本文所有数值均标注出处 `文件:行号` 或 `GuideContent.cs` 公式串行号；源码中确实不存在的写「未找到」，不臆造。**

---

## 0. 方法与可信度

三类证据按可信度从高到低使用：

| 级别 | 证据类型 | 例子 | 可信度 |
|---|---|---|---|
| A | `const` / `static readonly` 常量声明 | `FuturesMarket.cs:15 InitialToMaintenance = 1.1` | 直接数值，最高 |
| B | `GuideContent.cs` 内的 `Formula(expr, where…)` 公式串 | `GuideContent.cs:2982 "margin call when: equity < grossExposure * 0.04"` | 设计者自述的可玩性规则，与 A 交叉验证 |
| C | 测试断言（`EconomyRebuildTests.cs` 3.8 MB 等） | 断言 `Cash -= debit * LeverageDailyHoldingRate` | 验证运行时行为确实如此 |

**关键发现：`GuideContent.cs`（1.1 MB）是源码内自带的完整规则手册**，以严格格式 `Formula("表达式", "where…")` 写死了几十条核心公式（保证金、期权定价、VIX、泰勒规则、撮合、税务……），行号稳定、可直接引用。它是本次提取最有价值的单一文件。

一处重要口径说明：**股票/期货在经纪层不收成交佣金**（见 §5.1），而**商品/加密/债券/外汇各有一套显式佣金**。「未找到」不等于「没有成本」——股票成本只体现在价差与滑点里。

---

## 1. 系统地图

### 1.1 架构分层（从代码结构反推）

```
SimulationLoop (tick 驱动, 1 tick = 1 游戏分钟)
   │
   ├── MarketManager (单例, 核心总控, 277 KB)
   │     ├── 5 个国家 (Country: USA/China/Japan/UK/Europe)
   │     │     └── CentralBankForecast (15 人分析师面板) / 政策利率 / 汇率 / 债务GDP
   │     ├── Company[] → CompanyMarket (每个 ticker 一本 OrderBook + 代理人)
   │     │     ├── OrderBook        撮合：价格优先、同价时间优先
   │     │     ├── FlowAggressorAgent / DirectionalTraderAgent / HedgeFund
   │     │     └── EffectiveDailyBorrowRate（个股借券费）
   │     ├── NewsFeedManager / EventManager / RumorManager
   │     ├── BondMarket / FuturesMarket / FundMarket / DarkPool (非股票品种)
   │     └── MarginCallDirector（追保导演：Called → SellOut → 平仓）
   │
   ├── PlayerPortfolio (wallet, 现金/持仓/杠杆/追保记录)
   │     └── 与 MacroPortfolio 并列：股票走 PlayerPortfolio，商品/加密/外汇/债券走 MacroPortfolio
   │
   ├── AuthorityRegistry (1.2 MB 字段级「权威登记表」，声明谁有权写哪个字段)
   └── ~300 个 *SaveData + SaveSystem / SaveVersionManager (JSON + SHA256)
```

`AuthorityRegistry.cs` 中的路径前缀给出官方模块划分（**13 个**）：

`Economy/Accounting`、`Economy/Agriculture`、`Economy/Banking`、`Economy/Economy`、`Economy/Households`、`Economy/Markets`、`Economy/Operating`、`Economy/Policy`、`Economy/Pollution`、`Economy/Population`、`Economy/Production`、`Economy/Resources`、`Economy/Technology`

> 原始仓库显然是分目录的；反编译后被摊平成单目录，因此**文件名前缀 = 模块名**（`FundMarket.cs`、`InsuranceManager.cs`…）。

### 1.2 各系统职责与数据流

| 系统 | 主要文件（体积） | 职责 | 上游输入 | 下游消费者 |
|---|---|---|---|---|
| 撮合/行情 | `MarketManager.cs`(277K)、`OrderBook.cs`、`CompanyMarket.cs` | tick 级报价、成交、估值 mark | 代理人订单、新闻情绪、宏观利率 | 全部持仓估值、UI |
| 杠杆与追保 | `MarginCallDirector.cs`、`PlayerPortfolio.cs` | 计算 gross/equity、触发追保、强平 | 持仓、现金、杠杆设置 | 追保报告、Mail |
| 银行（自有） | `BankingPageUI.cs`(161K)、`DepositRules.cs`、`BankFees.cs`、`InterbankRules.cs` | 存贷定价、资本/杠杆率、破产处置 | 政策利率、存款弹性 | 信用评级、宏观流动性 |
| 信贷评分 | `CreditRules.cs`、`CreditRating.cs`、`HouseholdLoanProducts.cs` | PD/LGD、抵押折扣、评级档位 | 宏观周期、逾期天数 | 利率、额度 |
| 保险 | `InsuranceManager.cs`、`InsuranceServiceMarket.cs` | 个人医疗险；企业险承保与准备金 | 健康冲击概率 | 个人现金流 |
| 债券 | `BondMarket.cs`、`BondMath.cs`、`MacroPortfolio.Bonds.cs` | 国债报价、票息、到期 | 政策利率路径 | 银行资产、ETF 成分 |
| 期权 | `OptionsMarket.cs`、GuideContent 公式 | American binomial 定价、IV 曲面、保证金 | S/K/T/r/q/iv | 玩家对冲、delta 冲击 |
| 期货 | `FuturesMarket.cs` | 持有成本定价、初始/维持保证金、交割 | 现货、库存、便利收益 | 指数/商品/加密/VIX |
| 利率互换 | `SwapsManager.cs`、`RateSwaps.cs` | par 定价、MTM、SA-CCR 资本 | 政策利率曲线 | 银行对冲 |
| 基金/ETF | `FundMarket.cs`、`FundAssetLayer.cs`、`HedgeFund.cs` | 一级申赎、NAV、费用、AUM 流入 | 成分行情、资金流 | 排行榜、指数 |
| 暗池 | `DarkPool.cs` | 大宗撮合、准入费 | 机构卖单 | 流动性统计 |
| 公司 | `Company.cs`、`EarningsEngine.cs`、`FinancialStatements.cs`、`DividendManager.cs` | 季度财报、股息、拆并股、上市退市 | 生产/销售 | 股价、税、ETF 成分 |
| 供应链/生产 | `OperatingProductionSim.cs`(500K)、`BusinessUnitManager.cs`、`Warehouse.cs` | 产能/利用率/成本/店铺/库存 | 建造、研发、需求 | 公司收入、股价 |
| 国家宏观 | `Country.cs`、`CentralBankForecast.cs`、`MacroManager.cs` | GDP/通胀/失业/利率/汇率/债务 | 央行会议、财政 | 折现率、债券、FX |
| 新闻事件 | `NewsFeedManager.cs`、`EventManager.cs`、`RumorManager.cs` | 新闻生成、情绪、传闻裁定 | 宏观日历、公司事件 | 情绪指数、代理人下单 |
| 评分 | `SkillRating.cs`、`ReputationTiers.cs`、`CreditRating.cs`、`ScoreboardPageUI.cs`、`WeeklyReport.cs` | 交易员评分、声誉档、财富分、排行榜 | 成交/回撤/名声 | UI、解锁门槛 |
| 存档 | `SaveSystem.cs`、`SaveVersionManager.cs`、`SaveJson.cs` | 分槽 JSON + 校验 + 备份 + 原子替换 | 全部 `*SaveData` | 读档 |

### 1.3 页面结构（`*PageUI.cs`，`UiKit_Common` 自建 UI）

`TradingPageUI.cs`(339K) · `BankingPageUI.cs`(161K) · `MyCompanyPageUI.cs` · `MarketsPageUI.cs` · `TradeTicketUI.cs` · `NonEquityTradeTicketUI.cs` · `PortfolioPageUI.cs` · `PositionsPageUI.cs` · `AnalysisPageUI.cs` · `ScreenerPageUI.cs` · `ControlPageUI.cs` · `LifePageUI.cs` · `InvestmentsPageUI.cs` · `FinancePageUI.cs`、`FundsPageUI.cs`、`InsurancePageUI.cs`、`CareerPageUI.cs`(40K)…

自建 UI 工具层：`UiKit_Common.cs`、`UiKit_Theme.cs`、`UIBuilder.cs`(34K)、`UiCanvas.cs`、`Dialogs.cs`、`Charts.cs`、`LineChart.cs`、`CandleChart.cs`、`PieChart.cs`、`HBarChart.cs`、`MiniSparkline.cs`、`OrderBookLadderUI.cs`、`BookDepthChart.cs`。

---

## 2. 时间与调度

| 参数 | 值 | 出处 |
|---|---|---|
| 1 tick | 1 游戏分钟 | `GuideContent.cs:4485` |
| 小时 / 天 / 月 / 年 | 60 / 1440 / 43200 / 525600 ticks | `GuideContent.cs:4485` |
| 速度倍率 | x1 = 10 ticks/真实秒；x2 = 60；x4 = 120 | `GuideContent.cs:4495` |
| 一天真实时长 | x1: 144 s；x2: 24 s；x4: 12 s | `GuideContent.cs:4495` |
| 起始年份 | clamp 1990–2100 | `GuideContent.cs:4446` |
| 交易日窗口 | **未找到**（`OpenHour`/`CloseHour`/`MarketOpen`/`SessionOpen` 全库零命中；交易日逻辑未以常量形式暴露） | — |

周期性任务（全部为 tick 取模，无协程）：

| 任务 | 周期 | 出处 |
|---|---|---|
| 撮合/报价 | 1 tick | `MarketManager` / `SimulationLoop` |
| 债券报价 | 60 | `BondMarket.cs:14` |
| 期货资金费率窗口 | 60（加密/价值）/1440（商品）/43200（便利收益） | `FuturesMarket.cs:45-51` |
| 技能评分重算 | 120 | `SkillRating.cs`（`tick % 120`） |
| 排行榜刷新 | 60 | `ScoreboardPageUI.cs:14` |
| 股息/拆并股 | 日级 | `DividendManager.cs` |
| 基金资金流 | 43200（月） | `FundMarket.cs:23` |
| 基金风格再平衡 | 129600（季） | `FundMarket.cs:41` |
| 基金成分执行 | 15 | `FundMarket.cs:65` |
| 对冲基金样本 | 10080（周） | `HedgeFund.cs:133` |
| 央行会议 | 42 天 | `CentralBankForecast.cs:78`、`GuideContent.cs:4270` |
| CPI / 失业 | 30 天 | `GuideContent.cs:4270` |
| GDP | 90 天 | `GuideContent.cs:4270` |
| 财报季度 | 90 天 / 129600 ticks | `FinancialStatements.cs:10`、`HedgeFund.cs:157` |

**JSON**：`clock.*`

---

## 3. 交易与撮合

| 参数 | 值 | 出处 |
|---|---|---|
| 价格 tick | 0.01 | `GuideContent.cs:5445` |
| 单 tick 价格上限 | `last × 1.10`（买）/ `× 0.90`（卖） | `GuideContent.cs:5477` |
| 撮合规则 | 价格优先、同价时间优先；成交价 = 挂单方价格 | `GuideContent.cs:5434` |
| 全量撮合闸门 | 买量 > 总卖深 或 卖量 > 总买深 → **拒单** | `GuideContent.cs:5424` |
| 盘口 | `mid=(bid+ask)/2`、`spread=ask-bid` | `GuideContent.cs:5445` |
| 盘口可见档位（玩家窗口） | **60 档** | `OrderBookLadderUI.cs:320 DepthLevels = 60` |
| AI 桌面可见深度 | `1 + round(Skill × 3)` 档 | `GuideContent.cs:3492` |
| AI 反应延迟 | `latencyTicks = max(1, baseLatency × (1.6 − Skill))` | `GuideContent.cs:3492` |
| AI 感知价值 | `perceivedValue = anchor × (1 + valuationBias + error)`，误差幅度 `(1−Skill)×0.15`，每 20 天更新一半 | `GuideContent.cs:3492` |
| 做市商宏观漂移预算 | **≈0.15%/天**（per-DAY 上限，只会缓慢走不会跳空） | `GuideContent.cs:3447` |
| 平均成交价 | `Σ(qty×price)/filled` | `GuideContent.cs:5329` |
| 滑点 | `slip% = abs(avgFill − referenceTouch) / referenceTouch` | `GuideContent.cs:5329` |
| 滑点预览容差 | **未找到** | — |
| 新闻→盘口偏移延迟 | **未找到**（`bias` 检索未命中该数值） | — |
| 净敞口 / 毛敞口 | `net = legacy + hedgeLong − hedgeShort`；`gross = (abs(legacy) + hedgeLong + hedgeShort) × price` | `GuideContent.cs:5509` |
| 成本基准 | 加权平均 | `GuideContent.cs:5515` |
| 可买 / 可空 | `buyRoom = float − net`；`shortRoom = float + net` | `GuideContent.cs:5559` |
| 可借券 | 借券池 − 已做空 | `GuideContent.cs:5565` |
| 已借入 | `gross − equity` | `GuideContent.cs:5571` |

买单保证金规模（提交时预览）：

```
Buy MAX = floor(projectedEquity × L / ask − currentNet)   // 再受 float 限制
margin required = notional / effectiveLeverage
```

出处：`GuideContent.cs:5270`、`GuideContent.cs:5282`。

**订单冻结规则（关键实现细节）**：买入限价单只冻结**现金**（不放大杠杆）；卖出限价单只冻结**已持有股数**。出处 `GuideContent.cs:5344`。

**JSON**：`market.*`

---

## 4. 杠杆 · 保证金 · 强平

### 4.1 追保阈值与窗口

| 参数 | 值 | 出处 |
|---|---|---|
| 追保触发 | `equity < grossExposure × 0.04`（即 **4% 维持保证金**） | `GuideContent.cs:2982` |
| grossExposure 定义 | 多头与空头**都取正**后相加 | `GuideContent.cs:2983` |
| 衍生品扫单 | **独立**于股票保证金，单独判定 | `GuideContent.cs:2989` |
| 追保窗口 | 6 游戏小时（期间不卖） | `GuideContent.cs:2997` |
| 强平卖出窗口 | 3 游戏小时 | `MarginCallDirector.cs:11` |
| 追保事件间隔 | 1440 ticks（1 天）内不重复开新 episode | `PlayerPortfolio.cs:117` |
| episode 记录上限 | 8 | `PlayerPortfolio.cs:121` |
| 杠杆保证金下限 | 4%（`Mathf.Clamp(..., 0.04, 1f)`） | `GuideContent.cs:189` |
| 可设杠杆上限 | 20x（设置时 clamp 1–20） | `PlayerPortfolio.cs:79 / :81 / :184` |
| `MaxLeverage` 常量 | 5.0 | `PlayerPortfolio.cs:77` |
| 宏观现货杠杆上限 | 2x | `MacroPortfolio.cs:46` |
| 空头保证金比例 | 50% | `MacroPortfolio.cs:66` |
| 加密维持保证金 | 30% | `MacroPortfolio.cs:48` |

**账户口径**：`margin = grossExposure / effectiveLeverage`；`available = marginableEquity − margin`；`equityUsed% = margin / marginableEquity × 100`（`GuideContent.cs:4574`）。

**衍生品扫单**（`GuideContent.cs:2089-2122`）：`reserved = OPT + FUT + SWP + MACRO`，`freeCash = cash − reservations`；判定用**原始 Cash**（不是 FreeCash）：`maintenance = reservedDerivativeMargin × 0.5`，一旦 `Cash < maintenance` → **一次性强平全部衍生品**。

### 4.2 融资利率（杠杆持仓费）

```csharp
// PlayerPortfolio.cs:167-174
LeverageDailyHoldingRate = clamp( (homeCountry.InterestRate ?? 4.5) + 2.8, 0.5, 30.0 ) / 100.0 / 365.0
```

- 即 **融资年化 = 政策利率 + 2.8 pp**，夹在 **0.5% ~ 30%**，再除以 365 得日率。
- 计提基数：**现金为负的部分**（`-Cash`，即融资余额），见 `PlayerPortfolio.cs:3765-3776 ChargeLeverageHoldingFee`：
  ```csharp
  double debit = 0.0 - Cash;
  if (debit > 0) Cash -= debit * LeverageDailyHoldingRate;
  ```
- 常量 `LeverageMarginSpreadPct = 2.8` 声明于 `PlayerPortfolio.cs:83`，但公式里以**字面量 2.8** 出现（未引用常量）——复刻时建议统一到一处配置。
- **宏观品种另一套**：`MacroPortfolio.cs:1906 SpotMarginRatePct` → `clamp(policyRate + 1.5, 0, 35)`（年化 %）。

### 4.3 借券费（做空成本）

| 参数 | 值 | 出处 |
|---|---|---|
| 个股日费率（默认） | **0.01%/天** ≈ 3.65%/年 | `CompanyMarket.cs:31 DefaultDailyShortBorrowRate = 0.0001` |
| 宏观品种日费率 | **0.02%/天** ≈ 7.3%/年 | `MacroPortfolio.cs:64 DailyShortBorrowRate = 0.0002` |
| 存档回填兜底 | ≤0 或缺失 → 0.0001 | `CompanyMarket.cs:1069` |
| 计提公式 | `sharesShorted × mark × dailyBorrowRate`（逐日扣现金） | `PlayerPortfolio.cs:3750-3759` |

### 4.4 强平「罚金」

**未找到。** `GuideContent.cs`、`MarginCallDirector.cs`、`PlayerPortfolio.cs` 的强制平仓路径里没有罚金、违约金或额外佣金常量；`MarginCallReport` 只记录 `ForcedRoute`（走哪条强平路径）与成交明细（`PlayerPortfolio.cs:630 NoteForcedRoute`、`:736 AddMarginCallLiquidation`）。

**未找到** 独立的强平冲击成本模型：强平走同一本 OrderBook 的普通撮合，成本自然体现在吃深度里。

> 唯一与之相近的「清算成本」是**公司清算**：`CompanyLiquidationManager.cs:108 CostRate = 0.02`（成本 2%，下限 10,000，`:110 CostFloor`）——那是企业破产处置，不是个人追保。

**JSON**：`margin.*`、`shorting.*`

---

## 5. 费用与税务

### 5.1 佣金（分资产类别，且股票确实没有）

| 类别 | 费率 | 出处 |
|---|---|---|
| **股票 / 期货成交** | **未找到**（经纪层不收佣金；成本 = 价差 + 滑点） | 全库 `ommission` 检索仅命中 `Commissioned`（工程竣工）、基金/加密/债券/外汇佣金 |
| 商品 | 0.08% | `MacroPortfolio.cs:56 CommodityCommission` |
| 加密 | 0.25% | `MacroPortfolio.cs:58 CryptoCommission` |
| 债券 | 0.10% | `MacroPortfolio.cs:60 BondCommission` |
| 外汇 | 0.05% | `MacroPortfolio.cs:62 ForexCommission` |
| ETF 申赎/成分成交 | 0.10%（双侧） | `GuideContent.cs:5181` |
| 指数组合包装费 | 0.10% | `IndexPortfolio.cs:38 WrapperCommission` |
| 暗池准入费 | 0.10% | `DarkPool.cs:40 AccessFeePct` |
| 交易成本倍数「调试缝」 | `Func<double>`，默认 1.0 | `MacroPortfolio.cs:68`、`:2680` |

### 5.2 银行/企业费率

| 参数 | 值 | 出处 |
|---|---|---|
| 存款费率分成 | 0.25% | `BankFees.cs:10 DepositFeeShare` |
| 信用卡年费分成 | 0.8% | `BankFees.cs:8 CardAnnualFeeShare` |
| 每单位余额的刷卡消费额 | 4.0x | `BankFees.cs:6 CardPurchasesPerBalance` |
| 按揭发放费分成 | 0.7% | `BankFees.cs:12 MortgageOriginationShare` |
| 投资级利差 | 0.65% | `BankFees.cs:14` |
| 高收益利差 | 2.0% | `BankFees.cs:16` |
| 投资级分数门槛 | 50 | `BankFees.cs:18` |
| 企业银行贷款利差 | 3.0 pp | `FinancialStatements.cs:20` |

### 5.3 税务

| 参数 | 值 | 出处 |
|---|---|---|
| 股票短期资本利得 | **45%** | `GuideContent.cs:5542` |
| 股票长期资本利得 | **25%** | `GuideContent.cs:5542` |
| 长期判定 | 持有 ≥ 1 模拟年（FIFO/LIFO 可选） | `GuideContent.cs:5536` |
| 计税式 | `tax = max(0,ST净额)×ST率 + max(0,LT净额)×LT率`（跨桶抵扣） | `GuideContent.cs:5542` |
| 亏损结转（往前） | 5 年 | `FinancialStatements.cs:44 CapitalLossCarryYears` |
| 亏损结转（往回） | 3 年 | `FinancialStatements.cs:46 CapitalLossCarrybackYears` |
| 公司所得税 | 21% | `FinancialStatements.cs:6 / :48` |
| 股息税 | 20% | `PlayerCompany.cs:6`、`GuideContent.cs:2861` |
| 遗产税 | 40% | `PlayerCompany.cs:8`、`GuideContent.cs:2721` |
| 个人现金取出税 | 20% | `GuideContent.cs:2636` |
| 工资到手 | 80%（毛额×0.8） | `GuideContent.cs:2651` |
| 继承上限 | 1e9 | `GuideContent.cs:2613` |

**JSON**：`fees.*`、`taxes.*`

---

## 6. 银行（自有商业银行）

| 参数 | 值 | 出处 |
|---|---|---|
| 最低资本充足率 | 8% | `DepositRules.cs:3` |
| 最低杠杆率 | 3% | `DepositRules.cs:5` |
| Well-capitalised 杠杆率 | 5% | `DepositRules.cs:7` |
| Adequately 杠杆率 | 4% | `DepositRules.cs:9` |
| 临界杠杆率 | 2% | `DepositRules.cs:49` |
| 临界处置期 | 90 天 | `DepositRules.cs:51` |
| 新设银行杠杆率 | 8% | `DepositRules.cs:41` |
| 重新持牌 | 120 天 | `DepositRules.cs:43` |
| 资本留存缓冲 | 2.5% | `DepositRules.cs:39`、`InterbankRules.cs:9` |
| 零售受保存款流出 | 5% | `DepositRules.cs:11` |
| 零售未保存款流出 | 10% | `DepositRules.cs:13` |
| 企业受保存款流出 | 20% | `DepositRules.cs:15` |
| 企业未保存款流出 | 40% | `DepositRules.cs:17` |
| 家庭存款年流失 | 20% | `DepositRules.cs:19` |
| 存款保险征费（稳健） | 0.05%/年 | `DepositRules.cs:21` |
| 存款保险征费（短缺） | 0.32%/年 | `DepositRules.cs:23` |
| 阶梯存款利率步长 | 0.25 pp | `DepositRules.cs:25` |
| 阶梯利率上限 | 2.0 pp | `DepositRules.cs:27` |
| 阶梯利率衰减 | 0.05 pp | `DepositRules.cs:29` |
| 营运现金天数 | 30 天 | `DepositRules.cs:31` |
| 自有行存贷利差区间 | −5.0 ~ +3.0 pp | `DepositRules.cs:33 / :35` |
| 存款利差半弹性 | 0.053 | `DepositRules.cs:37` |
| AI 行存款出价 | +0.8 pp | `DepositRules.cs:45` |
| AI 行存款流失 | −0.3 pp | `DepositRules.cs:47` |
| 同业风险权重 A/B/C | 20% / 50% / 150% | `InterbankRules.cs:3 / :5 / :7` |

**存款利率（玩家侧）**：源码中没有「基准存款利率 %」这种固定数，而是**跟随政策利率 + 玩家可调的利差（−5 ~ +3 pp）**，并受上述半弹性约束。若 TALOS 需要固定初始值，建议默认利差 0、即存款利率 ≈ 政策利率。

**家庭贷款产品**：`HouseholdLoanProducts.cs:78-92`（信用卡运营成本 5%、ABS 摊还速度 0.015、平静期 PD 0.6%/月、周期指数 0.66、中性利率 6%、最低本金占比 1%、贷款因子 0.25–2.0）。

**JSON**：`banking.*`

---

## 7. 信贷与评级

| 参数 | 值 | 出处 |
|---|---|---|
| 还款周期 | 30 天 | `CreditRules.cs:5` |
| Stage 2 逾期 | 30 天 | `CreditRules.cs:7` |
| Stage 3 逾期 | 90 天 | `CreditRules.cs:9` |
| Stage 2 PD 倍数 | 2.0x | `CreditRules.cs:11` |
| PD 下限 | 0.03% | `CreditRules.cs:13` |
| 无担保 LGD | 45% | `CreditRules.cs:15` |
| 房产折扣 | 30% | `CreditRules.cs:17` |
| 设施折扣 | 50% | `CreditRules.cs:19` |
| 证券折扣 | 25% | `CreditRules.cs:21` |
| 住房资产相关性 | 0.15 | `CreditRules.cs:23` |
| 评级映射 | `ScoreToRating(double s)`，首档 `s ≥ 95` | `CreditRating.cs:135-137`（完整分档表在 `:137` 以下，未逐行读取） |
| 分段打分辅助 | `Band(v, params (Threshold, Points)[])` | `CreditRating.cs:212` |
| 个人信用分 | 300–850；按时 +2，漏供 −25 | `GuideContent.cs:2751` |

**JSON**：`credit.*`

---

## 8. 保险

### 8.1 个人医疗险（0.1.0 只复刻这套）

| 参数 | 值 | 出处 |
|---|---|---|
| 月保费 | **80** | `InsuranceManager.cs:5` |
| 未投保冲击成本 | **2000** | `InsuranceManager.cs:7` |
| 已投保自付额 | **200** | `InsuranceManager.cs:9` |
| 未投保健康损失 | **15** 点 | `InsuranceManager.cs:11` |
| 月度 tick 间隔 | 43200 | `InsuranceManager.cs:13` |
| 每月健康冲击概率 | **8%** | `InsuranceManager.cs:15` |

### 8.2 企业险市场（延后）

| 参数 | 值 | 出处 |
|---|---|---|
| 承保期 | 30 天 | `InsuranceServiceMarket.cs:8` |
| 报案延迟 | 45 天 | `InsuranceServiceMarket.cs:10` |
| 风险调整份额 | 0.06745 | `InsuranceServiceMarket.cs:12` |
| 偿付能力下限 | 240,000,000 分 | `InsuranceServiceMarket.cs:14` |
| 保费风险份额 | 24% | `InsuranceServiceMarket.cs:16` |
| 准备金风险份额 | 30% | `InsuranceServiceMarket.cs:18` |
| 流动性天数 | 30 | `InsuranceServiceMarket.cs:20` |
| 参与市场份额 | 0.2% | `InsuranceServiceMarket.cs:6` |

**JSON**：`insurance.*`

---

## 9. 债券

| 参数 | 值 | 出处 |
|---|---|---|
| 报价刷新 | 60 ticks | `BondMarket.cs:14` |
| 报价基准 | `CurrentQuoteBasis = 1`（enum） | `BondMarket.cs:16` |
| 政策利率回归速度 | 17.79%/年 | `BondMarket.cs:18 PolicyRateReversionPerYear` |
| 十年收益率公式 | `yield = 十年平均政策利率期望 + 期限溢价 + 利差` | `GuideContent.cs:1766` |
| 政策利率定价权重 | 0.46 | `GuideContent.cs:1766` |
| 零息债类型 | `BondType.ZeroCoupon` | `Bond.cs` |
| 主权债可交易比例 | 0.01% | `MacroPortfolio.cs:54` |
| 国家违约 | `debt/GDP > 1.0` 且距上次 ≥3 年 → 债务 ×0.5 | `GuideContent.cs:1795` |

**JSON**：`bonds.*`

---

## 10. 期权（0.1.0 延后，但参数记录在此）

| 参数 | 值 | 出处 |
|---|---|---|
| 合约乘数 | 100 股 | `GuideContent.cs:1871` |
| 名义现金 | 权利金 × 100 × 合约数 | `GuideContent.cs:1871` |
| 到期月份 | +1/2/3/6/9/12 个月 | `GuideContent.cs:1898` |
| 到期日 | 该月**第三个周五** | `GuideContent.cs:1898` |
| ATM 行权价 | `round(spot/strikeInterval) × strikeInterval` | `GuideContent.cs:1882` |
| 行权价格点 | ATM ± 6 个 interval | `GuideContent.cs:1882` |
| 定价模型 | **binomial American**（S, K, T, r, q, iv） | `GuideContent.cs:1911` |
| 到期近似 | `T≤0` 或 `iv≤0` → 仅内在价值 | `GuideContent.cs:1911` |
| 无风险利率 | `r = homePolicyRate/100`，**缺省 0.03** | `GuideContent.cs:1919` |
| 股息率 | `q = clamp(dps×4/price, 0, 0.15)` | `GuideContent.cs:1919` |
| ATM IV | `1.06×sqrt((365·avgVar·T + releases·releaseVar)/T)` | `GuideContent.cs:1926` |
| IV 夹取 | `[0.05, 3.0]` | `GuideContent.cs:1926` |
| 微笑 | `1 − 0.04z + 0.015z²`，`z = ln(K/F)/(ATM IV·√T)` clamp ±3 | `GuideContent.cs:1936` |
| 远期 | `F = S·e^((r−q)T)` | `GuideContent.cs:1936` |
| 事件方差 EWMA | 0.6 / 0.4，截断 16×，起点 4–7% | `GuideContent.cs:1943` |
| 历史波动 EWMA | `nextDay = 0.02·longRun + 0.02·min(r²,9·nextDay) + 0.96·nextDay` | `GuideContent.cs:1953` |
| 半价差 | `max(0.01, premium × (0.01 + iv×0.02 + abs(ln(K/S))×0.05))` | `GuideContent.cs:1961` |
| 卖权保证金/张 | `(robustSpot×0.20 + premium)×100` | `GuideContent.cs:1974 / :1985` |
| 行权赔付 | `max(0, call?spot−K:K−spot)×100×contracts` | `GuideContent.cs:1992` |
| 股指期权空头保证金/张 | `(15%×indexLevel + premium)×100` | `GuideContent.cs:2190` |
| 指数期权赔付 | `max(0, avgLevel − K)×100` | `GuideContent.cs:2188` |
| Delta 对冲冲击/股 | `spot×(0.5(2m+u) + 6(3m²+3mu+u²))`，`u = delta×100×contracts/float` | `GuideContent.cs:2028` |

希腊值（展示口径，`GuideContent.cs:2046-2074`）：Gamma `e^(−qT)·pdf(d1)/(S·σ·√T)`；Rho `K·T·e^(−rT)·N(d2)/100`；Vega `S·e^(−qT)·pdf(d1)·√T/100`；Delta call `e^(−qT)N(d1)`、put `e^(−qT)(N(d1)−1)`；Theta 显示 = 年化/365；未实现 `(mark−avgPremium)×|qty|×100`。

**JSON**：`options.*`（含 `options.greeks.*`）

---

## 11. 期货 / VIX

| 参数 | 值 | 出处 |
|---|---|---|
| 初始 = 维持 × **1.10**（CME 个人账户规则） | 1.1 | `FuturesMarket.cs:15`、`GuideContent.cs:2122` |
| 公允价 | `F = spot·e^(carry·T)` | `GuideContent.cs:2117` |
| 商品 carry | `r + 0.03 仓储 − convenience` | `GuideContent.cs:2117` |
| 便利收益 | `clamp((4.3 − 库存覆盖周数)×0.02, −0.02, 0.15)` | `GuideContent.cs:2117` |
| 加密 carry | `r + 0.02` | `GuideContent.cs:2117` |
| 初始保证金 | `1.10 × maintenanceRate × contracts × contractSize × price` | `GuideContent.cs:2123` |
| 保证金示例 | 黄金维持 5.5%（≈18x）；比特币 38.5%（<3x） | `GuideContent.cs:2123` |
| 每日变动保证金 | `(F_today − lastSettle) × contracts × size` 计入 Cash | `GuideContent.cs:2136` |
| 到期结算 | `(spot − lastSettle) × contracts × size` | `GuideContent.cs:2150` |
| 交易日/年 | 252 | `FuturesMarket.cs:21` |
| 可交割比例 | 25% | `FuturesMarket.cs:33` |
| 交割窗口 | 43200 ticks（月） | `FuturesMarket.cs:35` |
| VIX 挂牌月数 | 6 | `FuturesMarket.cs:37` |
| 现货跳空半衰期 | 1 天 | `FuturesMarket.cs:43` |
| 指数限价占上限比 | 0.05% | `FuturesMarket.cs:17` |
| 指数成交量占比 | 0.7% | `FuturesMarket.cs:19` |
| 现货限制通知 | 3 天 | `FuturesMarket.cs:57` |
| VIX 方差 | `(2/T)Σ(dK/K²·e^(rT)·Q(K)) − (1/T)(F/K0−1)²` | `GuideContent.cs:2206` |
| VIX 指数 | 30 天插值到 365 天（N30=43200，N365=525600） | `GuideContent.cs:2206` |
| VIX 期货公允 | `100·sqrt(远期隐含方差)` | `GuideContent.cs:2212` |

**JSON**：`futures.*`、`vix.*`、`derivativeSweep.*`

---

## 12. 利率互换（延后）

| 参数 | 值 | 出处 |
|---|---|---|
| 期限 | 5 年 | `SwapsManager.cs:7` |
| 久期近似 | 4.2（×剩余年/5） | `SwapsManager.cs:9`、`GuideContent.cs:2177` |
| 保证金 | notional × **2%** | `SwapsManager.cs:15` |
| 固定利率 | 国家现行政策利率（par） | `GuideContent.cs:2165` |
| 最小名义 | 1,000,000 | `RateSwaps.cs:12` |
| 期限桶 | 2 / 5 / 10 年 | `RateSwaps.cs:6 / :8 / :10` |
| SA-CCR α | 1.4 | `RateSwaps.cs:14` |
| 利率监管因子 | 0.005 | `RateSwaps.cs:16` |
| QCCP 风险权重 | 2% | `RateSwaps.cs:18` |
| 每日 carry | `sign×(floating−fixed)/100×notional/365` | `GuideContent.cs:2173` |
| 5 年后 | 自动平仓 | `GuideContent.cs:2165` |

**JSON**：`swaps.*`

---

## 13. 基金 / ETF / 对冲基金 / 暗池

### 13.1 ETF

| 参数 | 值 | 出处 |
|---|---|---|
| 费率上限 | 100 bps | `FundMarket.cs:79` |
| 发行价 | 100 | `FundMarket.cs:81` |
| 可选发行价 | 10 / 25 / 50 / 100 / 250 / 500 | `FundMarket.cs:83` |
| 最小种子资金 | 1,000,000 | `FundMarket.cs:77` |
| 开仓池占比 | 2% | `FundMarket.cs:73` |
| 单发行人行业上限 | 22.5% | `FundMarket.cs:75` |
| ETF 买卖价差 | 0.10% | `FundMarket.cs:21` |
| 资金流周期 | 43200 ticks | `FundMarket.cs:23` |
| 单笔资金流占簿上限 | 25% | `FundMarket.cs:25` |
| 成分执行间隔 | 15 ticks | `FundMarket.cs:65` |
| 单笔成分切分上限 | 500,000 | `FundMarket.cs:67` |
| AP 报价边际 | 0.01% | `FundMarket.cs:95` |
| 稀释阈值 | 10x | `FundMarket.cs:107` |
| 并股后最小单位 | 1000 | `FundMarket.cs:109` |
| 并股等待 | 30 天 | `FundMarket.cs:111` |
| NAV | `100 × (篮子总市值/除数) × feeFactor` | `GuideContent.cs:5188` |
| 费率衰减 | `feeFactor *= 1 − expenseRatio/365`（每日） | `GuideContent.cs:5196` |
| 资金流 | `clamp(近端收益×0.30, −6%, +6%)` | `GuideContent.cs:5205` |

### 13.2 对冲基金

| 参数 | 值 | 出处 |
|---|---|---|
| 月度业绩费上限 | 5% | `HedgeFund.cs:99` |
| 最近成交行数 | 50 | `HedgeFund.cs:105` |
| 业绩样本数 | 400 | `HedgeFund.cs:109` |
| 对账单行数 | 36 | `HedgeFund.cs:113` |
| 单笔占簿深 | 25% | `HedgeFund.cs:129` |
| 流评估周期 | 43200 ticks | `HedgeFund.cs:131` |
| 业绩采样周期 | 10080 ticks | `HedgeFund.cs:133` |
| 资金流敏感度 | 0.4 | `HedgeFund.cs:135` |
| 月度最大流入 | 4% | `HedgeFund.cs:137` |
| 外部 AUM 上限 | 25x | `HedgeFund.cs:139` |
| 破产阈值 | 初始 AUM 的 10% **且** 绝对值 5,000,000 | `HedgeFund.cs:141 / :143` |
| 自身估值误差 SD | 0.22 | `HedgeFund.cs:155` |
| AUM 容量/评级单位 | 1,000,000 | `TradingDeskServiceMarket.cs:6` |

### 13.3 暗池

| 参数 | 值 | 出处 |
|---|---|---|
| 最小大宗数量 | 5000 股 | `DarkPool.cs:32` |
| 准入费 | 0.10% | `DarkPool.cs:40` |
| 打印记录上限 | 80 | `DarkPool.cs:28` |
| 失败冷却 | 30 ticks | `DarkPool.cs:36` |
| 成交冷却 | 120 ticks | `DarkPool.cs:38` |

**JSON**：`funds.*`、`hedgeFund.*`、`darkPool.*`

---

## 14. 公司：财务、股息、拆并股、清算、控制权

| 参数 | 值 | 出处 |
|---|---|---|
| 最低上市股数 | 1,000,000 | `Company.cs:55` |
| 种子员工到位率 | 85% | `Company.cs:383` |
| 种子市场份额 | 3%–28%（`0.03 + (n%26)/100`） | `Company.cs:549` |
| IPO 门槛 | 估值 > 50M 且 收入 > 5M 且 利润率 > 2% | `GuideContent.cs:1820` |
| IPO 检查概率 | 每次 10% | `GuideContent.cs:1820` |
| 退市条件 | 估值 < 100K 或 收入 < 0 或 利润率 < −5% | `GuideContent.cs:1820` |
| 环保质量 | `1 − 污染×0.8` | `GuideContent.cs:1825` |
| 上市薪水/年 | 1,300,000 | `PlayerCompany.cs:16` |
| AI 董事会派息率 | 30% | `DividendManager.cs:28` |
| 除息延迟 | 14 天 | `DividendManager.cs:20` |
| 派息延迟 | 21 天 | `DividendManager.cs:22` |
| 特别股息 除息/派息 | 3 天 / 4 天 | `DividendManager.cs:24 / :26` |
| 开市宣告窗口 | 14 天 | `DividendManager.cs:38` |
| 季度投资费用率 | 0.3% | `CompanyInvestmentManager.cs:8` |
| 季度天数 | 90 | `FinancialStatements.cs:10` |
| 营业利润/收入上限 | 95% | `FinancialStatements.cs:8` |
| 流动经营负债占比 | 30% | `FinancialStatements.cs:12` |
| DSO / DIO / DPO | 45 / 30 / 40 天 | `FinancialStatements.cs:14 / :16 / :18` |
| 银行杠杆上限 | 60% | `FinancialStatements.cs:22` |
| 提款缓冲 | 3% 收入 | `FinancialStatements.cs:24` |
| 还款缓冲 | 10% 收入 | `FinancialStatements.cs:26` |
| 还款比例 | 50% | `FinancialStatements.cs:28` |
| 会计版本 | 2 | `CompanyInvestmentManager.cs:10` |

**清算**：特别决议 75%（`CompanyLiquidationManager.cs:98`）、设施处置 35 天（`:100`）、降价步长 7 天/12.5%（`:102 / :104`）、卖价下限 50%（`:106`）、成本 2%/下限 10,000（`:108 / :110`）、偿付覆盖 90%（`:112`）、国库宽限 30 天（`:114`）、自救窗口 42 天（`:122`）、提醒日 `{28,21,14,7,3,2,1}`（`:124`）。

**控制权**：回购冷却 30 天（`CorporateControlManager.cs:103`）、要约情绪上限 0.6（`:107`）、要约失败份额 0.6（`:109`）、白衣骑士情绪 0.12（`:111`）、报价下限 0.015（`:113`）、绿邮税 50%（`:115`）、绿邮持仓 1,051,200 ticks（`:117`）。

**子公司**：技能 0.6、债务年息 6%（日 0.00016438356164383562）、最大杠杆 1.5x、产量价格冲击 K 0.9、价格下限 0.5（`SubsidiaryManager.cs:15-33`）。

**技术**：年推进率 0.6%（`TechnologyManager.cs:27`）。

**JSON**：`company.*`

---

## 15. 供应链 / 生产 / 仓储

| 参数 | 值 | 出处 |
|---|---|---|
| 日产量 | `产能 × 单位换算 × (1+科技×0.03) × 本地集群` | `GuideContent.cs:3941` |
| 利用率步长 | 每 tick +0.0074，clamp [0.05, 1.0] | `GuideContent.cs:3948` |
| 扩产利用率上限 | 0.85 | `GuideContent.cs:3948` |
| 人工成本 | 产出价值 10% | `GuideContent.cs:3969` |
| 维护成本 | 产出价值 5% | `GuideContent.cs:3969` |
| 市场价格影响 | `clamp(1 − 0.6×供应份额, 0.5, 1.0)` | `GuideContent.cs:3987` |
| 价格下限 | 半价 | `GuideContent.cs:3987` |
| 店铺售价 | `批发价 × (1 + markup)` | `GuideContent.cs:4006` |
| 拆除回收 | 建造成本 50% | `GuideContent.cs:4019 / :4073` |
| 自动补货 | `日需 × (2+配送天数) − 在库 − 在途` | `GuideContent.cs:4033` |
| 配送天数 | 同城 1 / 同国 2 / 海外 3–7 | `GuideContent.cs:4033` |
| 仓储费 | 持有市值 × 0.00008/天 | `GuideContent.cs:4116`、`Warehouse.cs:31` |
| 仓储买限/卖底 | 1.1x / 0.95x | `Warehouse.cs:33 / :35` |
| 供需缺口 | `(供给 − 需求)/需求` | `GuideContent.cs:4119` |
| 对手研发 | 每季 ≤ 收入 0.3%，40% 研发 / 35% 营销 | `GuideContent.cs:4153` |

**JSON**：`supplychain.*`、`warehouse.*`

---

## 16. 国家宏观 / 央行 / 汇率 / 房地产 / 家庭

| 参数 | 值 | 出处 |
|---|---|---|
| 起始 GDP | `人口 × 人均GDP / 1e6`，人均 USA 80k / CN 13k / JP 34k / UK 50k / EU 42k | `GuideContent.cs:1577` |
| 人口种子 | USA 250M / CN 1,140M / JP 123M / UK 57M / EU 730M | `GuideContent.cs:1704` |
| 潜在增长 | `2.0 + 人口红利 + 商业周期` | `GuideContent.cs:1597` |
| 商业周期 | `0.8×sin(2π·tick/(525600×7))` | `GuideContent.cs:1597` |
| 增长收敛 | 5%/天 | `GuideContent.cs:1597` |
| 泰勒规则 | `neutral + (infl−target)×1.2 − (U−NAIRU)×0.5 + ((growth−potential)/2)×0.5` | `GuideContent.cs:1649` |
| 政策利率区间 | [0, 20]% | `GuideContent.cs:1649` |
| 会议调整 | `(target − rate) × 0.3`，单次 ≤ 0.5 pp | `GuideContent.cs:1642`、`Country.cs:101 / :103` |
| 会议间隔 | 42 天 | `CentralBankForecast.cs:78` |
| 奥肯定律 | `target = NAIRU − 0.5×(growth − 趋势)`，`U += (target−U)×0.03` | `GuideContent.cs:1631` |
| 失业区间 | [2, 20]% | `GuideContent.cs:1631` |
| 外国通胀收敛 | 5%/月，下限 −2.0 | `GuideContent.cs:1623` |
| 债务/GDP 锚 | USA 0.63 / JP 0.65 / EU 0.57 / UK 0.31 / CN 0.10（缺省 0.60） | `GuideContent.cs:1677` |
| 债务/GDP 区间 | [0.1, 3.0] | `Country.cs:91 / :93` |
| 家庭收入占 GDP | 0.72 | `Country.cs:95` |
| 工资带宽 | 0.4–4.0 | `Country.cs:97 / :99` |
| 财政余额 | `−0.025 + (growth−potential)×0.004 + (debt−anchor)×0.10 − debt×(rate/100)×0.25`，clamp[−0.10, 0.05] | `GuideContent.cs:1691` |
| 汇率压力权重 | carry 0.20 / growth 0.15 / infl −0.15 / debt −0.10 / trade 0.10 / fdi 0.15 / sentiment 0.10 / credibility 0.05 / yield 0.05 | `GuideContent.cs:1749` |
| 风险偏好 | `clamp(0.5+(avgGrowth−2)×0.06−(avgUnemp−5)×0.04+(avgConf−60)×0.006, 0, 1)` | `GuideContent.cs:1760` |
| FX 波动 | `0.0008 + 0.0060×riskOff²` | `GuideContent.cs:1760` |
| 支持率 | `clamp(50+(5−U)×3+(growth−2)×5−(infl−2)×2+noise, 10, 90)` | `GuideContent.cs:1789` |
| 劳动参与率 | 0.63（固定） | `GuideContent.cs:1728` |
| 历史容量 / 回填 | 240 样本 / 20 天 | `Country.cs:55 / :57` |
| 央行面板 | 15 人；利率不变判定 ±0.03 pp | `CentralBankForecast.cs:58 / :56` |

**央行面板噪声**（`CentralBankForecast.cs:60-76`）：neutral 0.35、通胀系数 0.2、实际系数 0.1、渐进主义 0.05、动能均值 0.1/σ0.1、倾斜权重 σ0.25、读数 σ0.1、共享观点 σ0.1。

**房地产/生活**（`GuideContent.cs:1801`、`:2822`、`:2836`）：`priceAdj = 1+clamp((0.05−空置率)×0.20, ±0.004)`；`rent = homePrice×0.006×(0.8+(1−空置率)×0.4)`；`需求住房 = 人口×0.4`；房产月增值 0.3%、租金 0.5%/月、维护 0.2%/月；车按月 −1.5%。

**家庭幸福度/绩效**（`GuideContent.cs:2530-2576`）：`Wellbeing = clamp(Health×0.5 + Hunger×0.20 + (100−Stress)×0.30, 0, 100)`；`PerformanceFactor = clamp(0.85 + Wellbeing/100×0.25, 0.85, 1.10)`。寿命 `clamp(82+spread, 65, 99)`；退休需 ≥60 岁、硬上限 100。

**JSON**：`macro.*`（含 `macro.centralBankForecast.*`、`macro.realEstate.*`、`macro.household.*`）

---

## 17. 新闻与事件

| 参数 | 值 | 出处 |
|---|---|---|
| 情绪阈值 | > +0.10 看涨 / < −0.10 看跌 | `GuideContent.cs:4207` |
| 高影响阈值 | 筛选 0.45；HIGH IMPACT 标签 0.50 | `GuideContent.cs:4207` |
| 可见流 / AI 记忆 | 50 条 / 400 条 | `GuideContent.cs:4185` |
| 感知情绪 | 近 5 天已到非零新闻加权平均 → 误读翻转 → `(1−skill)×0.3` 加噪 → clamp ±1 | `GuideContent.cs:4219` |
| 宏观事件阈值 | 利率 0.1 / 通胀 0.1 / 失业 0.2 / GDP 0.3 pp | `GuideContent.cs:4280` |
| 宏观情绪权重 | 利率 −0.30 / 通胀 −0.12 / 失业 −0.25 / GDP +0.20 | `GuideContent.cs:4280` |
| 宏观情绪夹取 | ±0.35 | `GuideContent.cs:4280` |
| 影响衰减 | 20%/天 | `GuideContent.cs:4280` |
| 月度事件概率 | 5%；`multiplier = 1 + coeff×severity×variation` | `GuideContent.cs:2428` |
| 传闻生成 | 每 `3+rand(0,3)` 天，最多 3 条待定 | `GuideContent.cs:4349` |
| 传闻裁定 | `2+rand(0,2)` 天后，**55% 为真** | `GuideContent.cs:4349` |
| 传闻开盘情绪 | 方向 × 0.08 | `GuideContent.cs:4349` |
| 日历 | CPI 30 / 失业 30 / GDP 90 / 央行 42 / 国家错峰 3 天 | `GuideContent.cs:4270` |
| 情绪指数 | `breadth×0.6 + fund×0.4`；`breadth=(涨家数/总数−0.5)×200` | `GuideContent.cs:4603 / :5001` |
| 分析师评级 | Buy > +0.05 / Sell < −0.05 | `GuideContent.cs:4918` |
| **公司新闻对股价的 tilt** | **已显式关闭**（只影响情绪/事件，不改价） | `NewsFeedManager.cs CompanyImpactTilt` |

**JSON**：`news.*`

---

## 18. 评分系统

### 18.1 交易员评分 `SkillRating.cs`（0–100 展示）

常量：NoviceBaseline 0.4（`:7`）、Smoothing 0.1（`:9`）、RecentCloses 20（`:11`）、ExecutionMax 0.06（`:13`）、ExecutionBadBps 25（`:15`）、ExecutionMinFills 5（`:17`）。每 120 ticks 重算一次，指数平滑 0.1（`:70`）。

```
// 样本 ≥3 笔（SkillRating.cs:120）
rating = clamp01( 0.35×winRate + 0.25×payoff + 0.25×drawdownScore + 0.15×breadth + executionAdjust )
// 样本 <3 笔（冷启动）
rating = clamp01( 0.28 + drawdownScore×0.15 + breadth×0.15 )
```

- `drawdownScore = 1 − clamp01(drawdown/0.3)`（相对峰值净资产）；**近 7200 ticks 内爆过仓则 ×0.5**
- `payoff = clamp01((profitFactor − 0.5)/1.5)`；无亏损且有盈利时 profitFactor 记 3.0
- `breadth = clamp01(MechanismSignals.BreadthCount/6)`
- `executionAdjust = 0.06×(1 − 2×clamp01(avgSlippageBps/25))`；成交 <5 笔记 0
- 档位：<0.30 Novice · <0.50 Developing · <0.68 Competent · <0.85 Skilled · ≥0.85 Master

### 18.2 声誉档 `ReputationTiers.cs`（7 档）

| 档 | 区间 | 描述 |
|---|---|---|
| Pariah | 0–12 | 监管与媒体把你的判断当毒药 |
| Discredited | 12–26 | 研究被广泛无视 |
| Doubted | 26–40 | 市场对你的观点存疑 |
| Unknown | 40–56 | 无名之辈，先建立战绩 |
| Credible | 56–70 | 开始能推动盘面 |
| Respected | 70–86 | 机构重仓参考你的研究 |
| Renowned | 86–100 | 能让市场移动的名字 |

### 18.3 财富分（个人生涯）

`Score = clamp(资产分 + 财富分 + 慈善分 + 技能分, 0, 1000)`（`GuideContent.cs:2661`）；资产分区间 100,000–200,000,000 → 最多 520 分；净资产分区间 10,000,000–50,000,000,000。
- `LoanAprDiscount = Score/1000 × 0.05`；`LendingFactorBonus = Score/1000 × 0.60`（`:2673`）
- 独家交易需声誉档 ≥3（score ≥450）（`:2675`）
- 培训 `100,000×1.8^level`，满级 10，冷却 20 天（`:2695`）
- 个人目标最多 3 个、每 30 tick 检查、难度 bias clamp 0.4–2.5（`:2741`）

### 18.4 情景评分 `ScenarioManager.cs`

6 个情景定义（`:6`）；胜利 `1000 + objectivePoints×1000 + bonus`（`:270`）；失败 `score6×500`（`:280`）。

### 18.5 排行榜与报表

排行榜 = 全体（你 + 大亨 + 基金）按净资产降序（`GuideContent.cs:5033`），60 ticks 刷新（`ScoreboardPageUI.cs:14`），列：Rank/Name/Type/Style/NetWorth/Gap（`:22-32`）。周报归档上限 52 行（`WeeklyReport.cs:58`），行常量 `RowNetWorthStart=0 … RowWorstClose=7`（`:70-84`）。组合告警：现金/净资产 >60%、最大持仓/净资产 >60%、净资产 ≥ 起始×1.10（`GuideContent.cs:5045`）。

**JSON**：`scoring.*`（含 `scoring.skillRating.*`、`scoring.reputationTiers.value[]`、`scoring.wealthScore.*`、`scoring.scenarioScore.*`、`scoring.portfolioAlerts`）

---

## 19. 存档

| 参数 | 值 | 出处 |
|---|---|---|
| 默认槽位 | `autosave` | `SaveSystem.cs:51` |
| 后缀 | `.json` / `.meta.json` / `.backup` / `.backupmeta` | `SaveSystem.cs:53 / :55 / :57 / :59` |
| 版本号 | 1 | `SaveVersionManager.cs:8` |
| 校验 | SHA256 → Base64 | `SaveVersionManager.cs` |
| 序列化 | Newtonsoft.Json（`SaveJson`） | `SaveJson.cs` |
| 原子替换 | 临时文件 → `File.Replace` | `SaveSystem.cs` |
| DTO 数量 | ~300 个 `*SaveData.cs` | `D:\Baker\_mc_src` |

**JSON**：`save.*`

---

## 20. Markdown ↔ JSON 键对应表

| 本文节 | JSON 路径 |
|---|---|
| §2 时间 | `clock.*` |
| §3 交易撮合 | `market.*` |
| §4 杠杆/追保/融资/借券 | `margin.*`、`shorting.*` |
| §5 费用与税 | `fees.*`、`taxes.*` |
| §6 银行 | `banking.*` |
| §7 信贷评级 | `credit.*` |
| §8 保险 | `insurance.*` |
| §9 债券 | `bonds.*` |
| §10 期权 | `options.*`、`options.greeks.*` |
| §11 期货/VIX/衍生品扫单 | `futures.*`、`vix.*`、`derivativeSweep.*` |
| §12 利率互换 | `swaps.*` |
| §13 基金/对冲基金/暗池 | `funds.*`、`hedgeFund.*`、`darkPool.*` |
| §14 公司 | `company.*`（含 `company.liquidation.*` 等子对象） |
| §15 供应链 | `supplychain.*`、`warehouse.*` |
| §16 宏观 | `macro.*` |
| §17 新闻 | `news.*` |
| §18 评分 | `scoring.*` |
| §19 存档 | `save.*` |
| §21 范围结论 | `scope.mustImplement010` / `scope.deferred` / `scope.notInGameAtAll` |

---

## 21. 可借鉴 vs 不复刻

### 21.1 0.1.0-exp 必须实现（交易 / 保证金 / 强平 / 银行存贷 / 保险 / 新闻事件 / 评分 / 存读档）

| # | 系统 | 必做的最小闭环 | 直接可用的源码数值 |
|---|---|---|---|
| 1 | **撮合与行情** | 价格优先 + 同价时间优先；单 tick ±10% 限幅；吃深度得滑点 | tick 0.01、±10%、拒单闸门、60 档盘口（`OrderBookLadderUI.cs:320`） |
| 2 | **杠杆与保证金** | 4% 维持线；`margin = gross/L`；融资 `clamp(政策利率+2.8, 0.5, 30)` 日计 | §4.1、§4.2 全表 |
| 3 | **追保与强平** | 触发 → 6 游戏小时补仓窗 → 3 小时强平；事件 1 天冷却、最多 8 条记录 | `GuideContent.cs:2982/2997`、`MarginCallDirector.cs:11`、`PlayerPortfolio.cs:117/121` |
| 4 | **做空成本** | 日费率 0.01%/天按市值逐日扣 | `CompanyMarket.cs:31`、`PlayerPortfolio.cs:3750` |
| 5 | **银行存贷** | 政策利率 ± 玩家利差（−5~+3pp）；资本/杠杆率四档阈值与 90 天处置 | §6 全表 |
| 6 | **个人医疗险** | 80/月；8%/月冲击；未投保 2000 + 掉 15 健康；投保自付 200 | `InsuranceManager.cs:5-15` |
| 7 | **新闻事件** | 情绪 ±0.10 分档、宏观日历（30/30/90/42 天）、情绪 20%/天衰减 | §17 全表 |
| 8 | **评分** | 交易员五因子分（0.35/0.25/0.25/0.15 + 执行）；七档声誉；排行榜 | §18.1、§18.2、§18.5 |
| 9 | **存读档** | 单槽 JSON + meta + backup + SHA256 + 原子替换 + 版本号 | §19 全表 |

> 这 9 项合起来就是「一个能开户、能加杠杆、会被追保、能存读档的金融沙盒」，规模可控且每一项都有源码背书。

### 21.2 明确延后（0.1.0 不做，架构预留）

| 系统 | 延后理由 | 复刻时需要补的入口 |
|---|---|---|
| 期权 + 希腊值 | binomial 定价 + IV 曲面 + delta 对冲冲击，工程量 > 其余全部交易 | `OptionContract` 价格/保证金/行权三个接口 |
| ETF 申赎与成分执行 | 15 tick 成分执行器 + AP 报价 + 稀释/并股修复链 | `FundMarket` 的 NAV / flow / feeFactor 三个纯函数 |
| 公司并购/要约/绿邮 | 与董事会、情绪、监管三方耦合，先做财报即可 | `CorporateControlManager` 阈值表已备 |
| 利率互换 / SA-CCR | 独立资本计量体系，玩家感知弱 | `SwapsManager` 2% 保证金 + 4.2 久期足够近似 |
| 暗池 | 单一撮合场景，可后补 | 5000 股门槛 + 0.10% 准入费 |
| 对冲基金 AUM/资金流 | 需要「外部投资者」账本 | `HedgeFund` 4%/月流入、25x AUM 上限 |
| 子公司 / 清算级联 | 依赖完整的公司财务链 | `CompanyLiquidationManager` 成本 2%/下限 1 万 |
| VIX 曲面 | 需要期权链先存在 | 方差公式已可直接算 |
| 企业险市场 / 同业银行 | 参与者众多、0.1.0 玩家感知不到 | `InsuranceServiceMarket` / `InterbankRules` 表已备 |

### 21.3 不建议复刻（源码里的「负债」）

1. **`AuthorityRegistry.cs`（1.26 MB）字段级权威登记表** —— 它是为了给 1673 个文件做字段所有权审计而生成的元数据，对玩法零贡献。TALOS 只需要「单写者 + 事件总线」。
2. **`GuideContent.cs`（1.1 MB）3.6 万行内嵌文案** —— 值得抄的是其中的**公式字符串**（本文已全部提取），文案本身不需要。
3. **`EconomyRebuildTests.cs`（3.8 MB）** —— 大量逐分钱对账断言。TALOS 只需要保留「现金守恒 + 持仓守恒」两类不变量测试。
4. **股票 / 宏观两套并行的保证金与佣金体系** —— `PlayerPortfolio`（政策利率+2.8pp、无佣金）与 `MacroPortfolio`（+1.5pp、0.05–0.25% 佣金）是历史叠加产物。复刻时统一成一套「资产类别 → 费率表」。
5. **`LeverageMarginSpreadPct = 2.8` 这类「声明了但公式里写字面量」的常量** —— 直接以配置项单一来源实现。
6. **~300 个 `*SaveData` 的镜像结构** —— 用一个带版本迁移的通用 DTO 容器 + 分块序列化替代。

---

## 附录 A：本次未能定位 / 需二次确认的项

| 项 | 状态 | 备注 |
|---|---|---|
| 股票成交佣金 | **未找到** | 全库检索确认；成本仅在价差/滑点 |
| 追保罚金 / 强平冲击成本常量 | **未找到** | 强平走普通撮合 |
| 强平具体下单算法（市价 vs 限价阶梯） | 未定位 | `MarginCallDirector` 有 3 小时/6 小时窗口，未读完整下单实现 |
| `CreditRating.ScoreToRating` 完整分档表 | 部分 | 仅确认首档 `s ≥ 95`（`CreditRating.cs:137` 以下未逐行读取） |
| 期货全品种维持率表 | 部分 | 公式串只给了黄金 5.5%、比特币 38.5% |
| 存款利率的「基准值」常量 | **未找到** | 由政策利率 + 玩家利差动态决定，无固定数 |
| 期权隐含股息的 `dps` 来源 | 部分 | 公式为 `clamp(dps*4/price,0,0.15)`，dps 取公司股息字段 |
| 交易日开/闭市时刻 | **未找到** | `OpenHour` / `CloseHour` / `MarketOpen` / `MarketClose` / `SessionOpen` / `SessionClose` 全库零命中；交易日逻辑未以常量暴露 |
| 下单滑点预览容差（原写 5.0%） | **已证伪 → 未找到** | `GuideContent.cs` 的 `preview` 检索中无此容差；JSON 已置 `null` |
| 新闻→盘口偏移延迟（原写 8–20 秒） | **已证伪 → 未找到** | `bias` 检索未命中；真实存在的是做市商宏观漂移 **≈0.15%/天**（`GuideContent.cs:3447`） |
| 盘口档位（原写 7 档） | **已更正为 60 档** | `OrderBookLadderUI.cs:320 DepthLevels = 60`；AI 桌面视角为 `1+round(Skill×3)`（`GuideContent.cs:3492`） |

## 附录 B：源码规模参考

| 文件 | 体积 | 内容 |
|---|---|---|
| `OperatingProductionSim.cs` | 500 KB | 生产/农业/资源/污染的仿真主循环 |
| `TradingPageUI.cs` | 339 KB | 交易页（盘口 + 下单 + 持仓 + 图表） |
| `MarketManager.cs` | 277 KB | 总控：国家/公司/行情/追保 |
| `BankingPageUI.cs` | 161 KB | 银行页（存贷/资本/同业） |
| `AuthorityRegistry.cs` | 1.26 MB | 字段权威登记（元数据） |
| `GuideContent.cs` | 1.1 MB | 规则手册 + 公式串 |
| `EconomyRebuildTests.cs` | 3.8 MB | 逐分钱对账测试 |
| 合计 | 1673 `.cs` / 27.8 MB | ilspycmd 平铺反编译 |
