# MarginCall 反编译源码研究：公司账本 / 股息 / 股权 / 设施 / 新闻

> 用途：`docs/v0.3-guide.md`（TALOS v0.3.0 唯一契约）的数据与机制依据。源文件位于 `D:\Baker\_mc_src`（平铺目录，共 1673 个 `.cs` 文件），下文行号均指该目录下同名文件的当前读取版本。
> 每节先列「源码机制与关键常量」，再列「TALOS 简化取舍」（每条 1–3 行），取舍以 guide §1–§2 的冻结值为准，不再另行发明。

---

## 1. 公司账本（FinancialStatements.cs / CompanyLedger.cs）

### 1.1 FinancialStatements.cs（1182 行）
- L4 `public static class FinancialStatements`；`Build(Company c, double dividendTotal, double bondCouponQtr = 0.0)` 从 L86 开始，是公司季度报表的统一入口。
- L6 `private const double TaxRate = 0.21;`
- L8 `private const double MaxOperatingIncomeFractionOfRevenue = 0.95;`
- L10 `private const double DaysInQuarter = 90.0;`
- L12 `OperatingDebtCurrentShare = 0.3;` L14 `DsoDays = 45.0;` L16 `DioDays = 30.0;` L18 `DpoDays = 40.0;`（应收/存货/应付周转天数）
- L20 `BankLoanSpreadPct = 3.0;` L22 `BankLeverageCap = 0.6;` L24 `BankDrawBufferRev = 0.03;` L26 `BankRepayCushionRev = 0.1;` L28 `BankRepayFraction = 0.5;`
- L44 `CapitalLossCarryYears = 5;` L46 `CapitalLossCarrybackYears = 3;` L48 `CorporateTaxRate = 0.21;`
- `Build` 读取 `c.QuarterlyRevenue`（L111）、`c.QuarterlyNetIncome`（L112）以及现金、应收、存货、应付、PPE、总债务等（L113–123）；L169 `ReconcileIncomeAnchor` 把收入锚定到税前/税后/经营利润；L191 亏损时 `tax = 0`，`netIncome = pretax - tax`（`netIncome = c.QuarterlyNetIncome`）。
- 行业毛利率 `GrossMarginFor`（L1130–1146）：Technology 0.60、Healthcare 0.55、Communication 0.50、Financials 0.58、RealEstate 0.55、Utilities 0.45、ConsumerDiscretionary 0.40、ConsumerStaples 0.35、Energy 0.35、Industrials 0.30、Materials 0.28、其他 0.38。
- 研发占比 `RdShareFor`（L1149–1163）：Tech 0.45、Healthcare 0.40、Communication 0.20、Industrials 0.15、ConsDisc 0.10、Materials 0.10、Energy 0.08、Financials 0.05、其他 0.12。
- 维持性资本开支 `MaintenanceCapexFor`（L1165–1172）：`min(depreciation * 1.1, quarterlyRevenue * 0.25)`。
- 紧急授信 `CanUseEmergencyCredit`（L1174–1181）：股东权益为正时，连续亏损季度 `< 4` 才可用。

### 1.2 CompanyLedger.cs（246 行）
- L4 静态账本类，L6 `Enabled = true`，审计遥测字段从 L14 起（`EntriesPosted`、`PostFailures`、`ShadowComparisons`、`PhantomDebtCents`、`SeededCashCents` 等）。
- L10 `UnpostableNote` 记录了遗留模型的缺口：新股上市时 `annualRevenueSeed = max(1, shares) * 20`、`TotalAssets = annualRevenueSeed * 1.2`、`TotalDebt = TotalAssets * 0.35`（`Company.cs` 约 L621–624 的"幽灵债务/幽灵现金"），`ShareholderEquity` 只是 `TotalAssets - TotalLiabilities` 的恒等式。
- 关键入口：L103 `Tick()`；L113 `EntityIdFor`；L124 `OpeningSheetSeeded`（仅度量、不迁移）；L155 `SecondaryIssueObserved`；L186 `SharesRetiredFromFloat`；L195 `FloatUnlocked`；L212 `MeasureSeededSheetCents`；L224 `TruthfulOpeningLegs`；L233 `ShadowOnly`。
- 含义：原版公司账本是"报表展示 + 复式记账影子账本"的混合体，发行/回购/拆分都只改股数或库存股。

### 1.3 TALOS 简化取舍
1. 只保留一条季度账本公式：`rev = revenueBase × (0.85 + 0.30×sentiment_i) × cityFactor(0.9–1.1)`，`opex = rev × costRatio`，`netIncome = (rev − opex) × (1 − taxRate)`（亏损季度税为 0），口径合并了原版的行业毛利、SG&A、利息、折旧、税收与研发。
2. `quarterDays = 90` 直接对应 `DaysInQuarter = 90.0`（L10）；`taxRate = 0.21` 直接对应 `TaxRate = 0.21`（L6）。
3. 不实现应收/存货/应付周转、银行授信、资本亏损结转、复式记账影子账本；`CompanyLedger` 只作为研究参考，不进入 TALOS 数据层。
4. 每家公司用 `revenueBase`（40,000–220,000，按 `revenue` 体量分档）和 `costRatio`（0.55–0.72，按净利率反比）覆盖行业毛利率表，避免在 `data.js` 重复维护 12 张行业系数表。

---

## 2. 股息（DividendManager.cs，1504 行）

### 2.1 机制与常量
- L20 `ExDividendDelayDays = 14L`；L22 `PayDelayDays = 21L`；L24 `SpecialExDelayDays = 3L`；L26 `SpecialPayDelayDays = 4L`。
- L28 `public const double AiBoardPayoutRatio = 0.3;`；L38 `OpeningDeclarationWindowDays = 14L`；L48 `CompanyTreasuryPrefix = "COMPANY:"`。
- L50 `ExDividendDelayTicks => 20160L`（14×1440 分钟）；L52 `PayDelayTicks => 30240L`（21×1440 分钟）。
- `DeclaredDividendPerShare`（L77–133）：
  - 玩家控股公司按 `ControlledCompanyPolicy.PlayerDividendPerShare`（L104–112）；
  - AI 被控股公司若设置 `FullAutonomy/StrategicControl` 沿用 `company.DividendPerShare`（L113–127）；
  - 默认 `quarterlyNetIncome <= 0` 返回 0，否则 `quarterlyNetIncome * 0.3 / SharesOutstanding`（L128–132）。
- `Declare`（L135–173）：总额 `dps × SharesOutstanding`（L140）；`exTick = now + 20160`、`payTick = exTick + 30240`（L146–147）；发布模板新闻 `"{0} declares quarterly dividend of {1}/share (yield {2}%). Ex-date {3} - own {0} before it to qualify. Payable {4}."`，分类 `"Dividends"`、情绪 `+0.05`（L164–171）。
- 特殊股息 `DeclareSpecial`（L175+）：除息 `+4320` ticks（3 天）、支付 `+5760` ticks（4 天）（L188–189）；资格按登记册 `DividendHolderEntitlement` 记录（L910 起）。
- 支付阶段会按股东类别（个人/钱包/公司/基金）释放现金，公司持有股息进入 `COMPANY:` 国库（L1162 `PayCompanyTreasury`）；可选股息再投资（L1366 `TryReinvestDividend`）。

### 2.2 TALOS 简化取舍
1. 保留 `payoutRatio = 0.30`（对齐 `AiBoardPayoutRatio = 0.3` 与 L132 的 0.3），AI 公司季末净利润 > 0 时按 `净利 × payoutRatio / shares` 派息；净利 ≤ 0 不派。
2. 不实现 14 天除息/21 天支付窗口、登记册、特殊股息、再投资与多类别持有人；TALOS 在季末（`day % quarterDays == 0`）直接入账给登记持有人，口径由 `app/js/finance.js` 决定。
3. `companyFin.payoutRatio = 0.30` 是默认值，公司对象若显式给 `payoutRatio` 则覆盖；`shares` 方面公司已有实测股本，`companyFin.shares = 1000000` 只作缺省兜底。

---

## 3. 股权、董事会与控制权（CorporateControlManager.cs / ControlState.cs / AcquisitionManager.cs）

### 3.1 关键常量（CorporateControlManager.cs，2600 行）
- L103 `BuybackCooldownDays = 30`；L107 `TenderSentimentCap = 0.6`；L109 `TenderFailureShare = 0.6`；L111 `WhiteKnightSentiment = 0.12`；L113 `PriceFloorQuote = 0.015`；L115 `GreenmailExciseRate = 0.5`；L117 `GreenmailHoldingTicks = 1051200L`；L119 `SlowPassMs = 250`。
- L968–980 `CanRunActivistCampaign`：要求 `Influencer ≤ stage < Controlling`。
- L982–1038 `TryActivistCampaign`：需要 10%+ 持股（L997 文案 `"You need a 10%+ stake to run an activist campaign."`），冷却 28800 ticks（20 天，L1012），效果为要求提高股息（`recurringNetIncome*0.1/shares` 与 `+15%` 取小，L1022–1029）。
- L1040–1043 `TenderSentiment = clamp(premium, 0, 0.6)`。
- L1073–1134 `TryLaunchTender`：不能收购自己、同一公司仅允许一单；`premiumPct` clamp 到 [0.05, 1.0]（L1092）；计算 `SharesToControl`；`offerPrice = ref × (1 + premium)`（L1105）；顾问费 `num4 × 0.005`（0.5%，L1107）；`ResolutionTick = now + 14400`（10 天，L1122）；新闻 `"HOSTILE BID ... board has 10 days to respond"`（L1126）。
- L1348–1371 `OnTick` 每日一次（`_nextDailyTick = tick + 1440`）。
- L1373–1430 `TickTenders`：每日 12% 概率触发毒丸（L1386）；8% 绿邮（L1396，价格 `ref × (1.15..1.40)`，需公司现金足额且 `RetirableGreenmailShares` 足够）；8% 白衣骑士（L1412，买入 `min(20000, publicFloat/200)` 股，情绪 +0.12）。
- L1432–1459 `TriggerPoisonPill`：增发 `SharesOutstanding × 0.15` 股（L1438），折价 `0.85 × mid`（L1439），并调整 `offer.SharesSought`（L1450）。
- L1461–1540 `ResolveTender`：用 `TenderAcceptanceProbability` 掷骰（L1464）；成功→`GrantStake` 全数成交、扣现金，新闻 `"TENDER SUCCEEDS/COMPLETES"`；失败→最多 25% 随机部分成交（L1501），新闻 `"TENDER FAILS ... board prevails"`，情绪 `-TenderSentiment × 0.6`（L1532/1536）。
- L1542–1571 `TenderAcceptanceProbability(offerPrice, marketPrice, intrinsicValue, premiumPct, poisonPill, whiteKnight, counselQuality, ownershipPct)`：
  - `offerPrice ≥ max(mid, intrinsic) × 1.5` → 1.0（L1551–1553）；
  - `base = 0.25 + clamp(premium, 0, 1) × 1.2`（L1555）；
  - 毒丸 `-0.15`（L1558）；白衣骑士 `-0.2`（L1562）；`+ counselQuality × 0.15`（L1564）；`+ ownershipPct / 100 × 0.3`（L1565）；
  - `mid > offerPrice` 再 `-0.35`（L1568）；最终 clamp 到 [0.05, 0.98]（L1570）。

### 3.2 阶段与阈值（ControlState.cs / AcquisitionManager.cs）
- `AcquisitionManager.cs` L8–16 `enum Stage { None, Observer, Influencer, Controlling, Consolidated }`。
- `ControlState.cs` L207–214 `HasMajority = votes > sharesOutstanding / 2`；L216–241 `StageFor`：≥75% Consolidated（`votes*4 ≥ shares*3`）、>50% Controlling（`HasMajority`）、≥10% Influencer（`votes*10 ≥ shares`）、≥5% Observer（`votes*20 ≥ shares`）、否则 None；L499–516 `SharesToControl = max(0, sharesOutstanding/2 + 1 - max(0, votes))`。
- 注意：原版按**投票权**（含子公司/基金/创始人股，`VotingBase`）计算阶段，不是简单的流通股比例。

### 3.3 TALOS 简化取舍
1. 用 `companyFin.seatThresholds = [0.05, 0.15, 0.30]` 与 `controlThreshold = 0.50` 直接按**持股比例**映射董事会席位（≥5%→1 席、≥15%→2 席、≥30%→3 席；`boardSeats = 5`）与控股线，不再区分投票权/创始人股/子公司持股。
2. 保留原版"收购要约 + 10 天决议 + 溢价"的精神，但按 guide §2.3 简化为：`tenderOffer` 报价 ≥ 现价 × 1.05、单次 ≤ 流通盘 40%；`proxyFight` 成本 = 市值 × 2%（下限 2000），成功率 `clamp(0.25 + stakePct×2 + (0.1 if 情绪>0), 0, 0.85)`，委托期 `proxyUntil = day + 90`。
3. 不实现毒丸、白衣骑士、绿邮、活动家 campaign、每日 12%/8% 随机事件与顾问质量项；这些仅作为原版设计参考记录在本文档。
4. 交易决议、席位分配与投票权重算由 `app/js/finance.js` 承担；数据层只提供 `companies[i].shares/ticker/instrumentId` 与 `companyFin` 阈值。

---

## 4. 设施经济（FacilityEconomics.cs / BuildFacility*.cs）

### 4.1 FacilityEconomics.cs（946 行）
- L25 `CurrentVersion = 1`；L27 `MaxImpliedAiLevels = 8`。
- L33–44 分类年收入收益率 `CategoryAnnualRevenueYield`：Retail 1.2、Production 0.7、Extraction 0.55、Finance 0.35、RealEstate 0.16、默认 0.25。
- L46–57 分类净利率 `CategoryNetMargin`：Retail 0.12、Production 0.20、Extraction 0.28、Finance 0.35、RealEstate 0.55、默认 0.10。
- L59–79 `TypeAnnualRevenueYield`：Store 2.4、Dealership 0.85、Restaurant 1.35、Hotel 0.65、Pharmacy 2.1、GasStation 3.0、ResidentialBlock 0.11、CommercialBlock 0.14、RetailMall 0.16、IndustrialProperty 0.13、BankBranch 0.42、InsuranceOffice 0.34、Warehouse 0、TradingDesk 0（未列类型走分类值）。
- L81–101 `TypeBaseNetMargin`：Store 0.035、Dealership 0.065、Restaurant 0.115、Hotel 0.20、Pharmacy 0.055、GasStation 0.03、ResidentialBlock 0.48、CommercialBlock 0.42、RetailMall 0.38、IndustrialProperty 0.44、BankBranch 0.24、InsuranceOffice 0.18、Warehouse 0、TradingDesk 0。
- L103–116 `ExtractionCostFraction`：Quarry 0.58、Mine 0.43、OilWell 0.50、Farm 0.55、Plantation 0.50、Ranch 0.62、LoggingCamp 0.48、默认 0.45。
- L118–126 `ExtractionScarcityCostIndex = clamp(ResourceScarcityFactor, 1, 3)`；L137–140 `ExtractionUnitCostFraction = ExtractionCostFraction × (可再生 ? 1 : scarcityIndex)`。
- L356–364 `SizeCost`：Large 1.65 / Small 0.65 / Medium 1.0；L366–374 `SizeCapacity`：Large 1.75 / Small 0.6 / Medium 1.0；L376–384 `SizeOverhead`：Large 1.55 / Small 0.7 / Medium 1.0。
- L402–410 `WageIndex = clamp(LocalWagePerDay / 1600, 0.55, 1.8)`。
- L874–882 `ShellCost = BaseBuildCost × SizeCost × ConstructionIndex`；L884–887 `BuildCost = ShellCost × (1 + RecipeSetupFraction)`。
- L889–906 `ImpliedBuildingLevels = clamp(floor(bookValue / BuildCost + 0.5), 1, 8)`。
- L908–917 `DailyFixedOverhead = max(AnnualFixedOverhead × EffectiveLevel, BuildCost × 0.015) / 360`。
- L937–945 `AnnualFixedOverhead = BaseBuildCost × SizeCost × SizeOverhead × 0.015`。
- 结论：原版设施是「类型 × 规模 × 地点（国家/城市/地块）× 配方 × 隐含等级」模型，收益 = 建造成本 × 年收益率、净利 = 收入 × 净利率，并受资源稀缺、工资指数、规模成本/容量/开销多重调节。

### 4.2 建造命令与错误（BuildFacilityHandler.cs / BuildFacilityCommand.cs / BuildFacilityText.cs）
- `BuildFacilityCommand.cs`（35 行）：字段 `BuildingType`、`Size = Medium`、`Levels = 1`、`CountryCode`、`CityId`、`OutputProductId`、`DataCenterMining`、`RequestedCapacity`、`InitialUtilisation = 0.85`、`OwnerKind`、`OwnerId`；`SchemaVersion = 1`；`TermsDigest` 由全部字段拼接。
- `BuildFacilityHandler.cs`（213 行）：L6 `CashBeyondCents = -1`、L8 `CashBeyondAnyPrice = long.MaxValue`；校验顺序见 L130 附近：OwnerMissing → NotPermitted（Delisted / InLiquidation）→ RetiredType → UnknownType → InvalidSize → NoSite → ResolveOutput → DirectivesForbid → `PriceCents <= 0` → 现金不足 `CannotPay`；价格 `w.PriceCents(type, size, country, city, output, levels)`；L175–187 对 DataCenter 有 `DataCenterMining` 特殊校验；L141–170 玩家只能为自营/自有公司建造、AI 只能为非玩家治理公司建造。
- `BuildFacilityText.cs`（32 行）：错误文案映射（`NotPermitted "You cannot build for this owner."`、`CannotPay "Insufficient capital."`、`OwnerMissing`、`Delisted`、`InLiquidation`、`UnknownType`、`RetiredType`、`NoSite`、`InvalidSize`、`OutputNotAllowed`、`NoCoin`、`DirectivesForbid`、`BookRefused`、`DebitFailed`、`RegistryRefused`，默认 `"Operating registry unavailable."`）；L28–31 资金不足文案 `"Insufficient capital: needs {0}, has {1}."`。

### 4.3 TALOS 简化取舍
1. 取消「类型×规模×地点×配方×等级」，按 guide §1.1 统一成 6 类：`mine / refinery / logistics / datacenter / desk / warehouse`，每类固定 `baseCost / baseUpkeep / baseYield / maxLevel = 5`。
2. 原版 `BuildCost × 1.5%/360` 的日维护与 `年收入收益率 × 净利率` 合并为：`income = baseYield × level × (0.85 + 0.30 × countryStability)`、`upkeep = baseUpkeep × level`，每日现金 `+= income − upkeep`。
3. 建造/升级/出售按 guide §2.4：`build` 扣 `baseCost`（第 1 级），每类上限 5 座、总数 12；`upgrade` 扣 `baseCost × level`；`sell` 返还 `baseCost × level × 0.6`。
4. 不实现地点/地块/配方/资源稀缺/工资指数/DataCenter 挖矿差异；原版 `BuildFacility` 的错误码在 TALOS 由 `finance.js` 的 `MC.company.*` 错误语义替代，数据层只提供设施定义。

---

## 5. 新闻系统（NewsFeedManager.cs / NewsCategory.cs / NewsHubPageUI.cs）

### 5.1 NewsFeedManager.cs（732 行）
- L7 `MaxHeadlines = 50`；L9 `MaxSentimentHistory = 400`；L15 `MaxCompanyHistory = 400`；L17 `HistoryRetentionTicks = 525600L`（≈365 天，分钟 tick）；L19 `MaxHistory = 8000`。
- L29 `CompanyImpactWindowTicks = 7200L`（5 天）；L31 `CompanyImpactPerSentiment = 0.12`；L33 `CompanyImpactCap = 0.12`；L35 `PermanentImpactFraction = 1.0`；L37 `CompanyNewsAnchorCap = 0.15`。
- L117–145 `AttachToCompanies`：任何标题若 `IsAbout(ticker/公司名)` 挂到公司历史，超 400 截断，按 525600 ticks 修剪。
- L165–176 `AddToHistory`：头插、超 8000 截断；L178–190 `CanonicalText` 把参数走 `DisplayCurrency.ResolveTokens(canonical:true)` 后 `string.Format`。
- L233–246 `Publish(text, category, sentiment=0, sector=null, ticker=null)` 生成 `NewsHeadline { Tick, Text, Category, Sentiment, Sector, Ticker }`。
- L248–272 `PublishTemplated(templateKey, args, category, sentiment=0, sector=null, ticker=null)` 保存 `TemplateKey + Args` 并渲染 `Text`。
- L318–345 `PublishHeadline`：若 ticker 非空且 sentiment ≠ 0，执行 L327 `company.NewsAnchorTilt = Math.Clamp(company.NewsAnchorTilt + sentiment * 0.12 * 1.0, -0.15, 0.15);`；分配 Id；`AttachToCompanies`、`AddToHistory`；`_headlines` 头插截 50；`_sentimentHistory` 头插截 400；触发 `OnHeadlinePublished`。
- L347–368 `HeadlinesFor(ticker, name)`；L370–394 `IsAbout`：ticker 精确、公司名包含（忽略大小写）、ticker 整词匹配。
- L396–424 `CompanyImpactTilt`：按 7200 tick 内同 ticker 情绪线性衰减求和，但 L398 `if (!(0.0 > 0.0)) return 0.0;` 恒为真直接返回 0，L423 再乘 0.0；即该函数在当前源码中实际被禁用，新闻只通过 `NewsAnchorTilt` 影响公司。
- L248–272 与 164 行的股息新闻一样使用 `"Dividends"` 等原始分类；情绪范围在调用方 clamp。

### 5.2 NewsCategory.cs（来源页签）
- L28 `Tabs = { "All", "Earnings", "Dividends", "Corporate", "M&A", "Research", "Regulatory", "Bonds", "Market", "Rumor" }`（共 10 个来源页签）。
- L30 `Bucket(raw)` 将原始 category 归桶；L94 `Matches(tab, raw)`；L103/108 `Caption/CaptionOf`；L113 `ColorOf`。
- 常量含 `All`、`Earnings`、`Dividends`、`Corporate`、`MergersAcquisitions = "M&A"`、`Research`、`Regulatory`、`Bonds`、`Market`、`Rumor`、`Other`。

### 5.3 NewsHubPageUI.cs（新闻中心 UI）
- L11–16 `enum View { News, Calendar, Timeline, Research }`（4 个视图）。
- L112–118 UiChoice 键：`newshub/view`、`newshub/source-filter`、`newshub/impact-filter`、`newshub/time-filter`。
- L134 `RefreshInterval = 45`；L224 `NewsPageRows = 80`；L226 `NewsMaxRows = 2000`。
- L204–208 默认 source/impact/time 过滤均为 `"All"`；L1088 sources = `NewsCategory.Tabs`（10 项）；L1090 impacts = `{"All","Bullish","Bearish","Neutral","High Impact"}`（5 项）；L1091 times = `{"All","Today","This Week","This Month"}`（4 项）。
- L1064 面板标题 `"HEADLINES"`，表头 `TIME / CATEGORY`；搜索/时间过滤/分页每次加载 80 条，上限 2000。
- 另有 L134 的 45 tick 刷新与 L224 的分页策略，原版新闻中心是独立页面（非弹窗）。

### 5.4 TALOS 简化取舍
1. 新闻类别从原版 10 个页签压缩为 guide §2.5 的 6 类：`macro / company / rumor / market / regulatory / world`；`events[i].newsCat` 在 `data.js` 模块加载时按 `kind` 映射落地（macro→macro、company→company、rumor→rumor、market→market、regulation→regulatory、supply→world），避免逐条改写 61 个事件模板的固定版式。
2. 保留 `NewsFeedManager` 的"新闻 → 公司情绪"精神：TALOS 用 `tone` 影响公司情绪 `sentiment_i`（进而影响 §1 收入公式与 §2.3 代理权成功率），不实现 `NewsAnchorTilt` 的 ±0.15 上下限（该机制属于原版股价磁力，TALOS 由事件模板的 `impact/flow/coeff` 替代）。
3. 不实现 50 条滚动头条、400 条情绪历史、8000 条历史、5 天衰减窗、45 tick 自动刷新、分页与 2000 条上限；TALOS 新闻由 `MC.news` API 按 guide 提供 `{cat, tone, companyId, read}`，视图由 UI 成员负责。
4. 原版「HeadlinesFor / IsAbout / 公司名匹配」不迁移；TALOS 新闻与公司用 `companyId` 显式关联，避免 ticker/名称字符串匹配。

---

## 6. TALOS v0.3 数据映射核对表

### 6.1 12 家公司 ↔ 股票标的（`companies[i]` 新增字段）

| 公司 id | name | sym / ticker | instrumentId | countryId | sector | shares（沿用） | revenueBase | costRatio |
|---|---|---|---|---|---|---|---:|---:|
| cmp_neu | 北陆联合 | TLX.NEU | ins.neu | CON | industrial | 900000000 | 205000 | 0.66 |
| cmp_hbc | 瀚海重工 | TLX.HBC | ins.hbc | CON | industrial | 520000000 | 95000 | 0.68 |
| cmp_tbk | 泰伯克能源 | TLX.TBK | ins.tbk | TKR | energy | 640000000 | 180000 | 0.62 |
| cmp_ars | 弧光半导体 | TLX.ARS | ins.ars | NRV | tech | 300000000 | 160000 | 0.55 |
| cmp_mrc | 墨丘利商贸 | TLX.MRC | ins.mrc | VLT | consumer | 410000000 | 220000 | 0.72 |
| cmp_rtl | 星环零售 | TLX.RTL | ins.rtl | ERP | consumer | 780000000 | 150000 | 0.72 |
| cmp_vlk | 瓦尔基里军工 | TLX.VLK | ins.vlk | VLT | defense | 220000000 | 70000 | 0.61 |
| cmp_hlx | 海兰信药 | TLX.HLX | ins.hlx | ERP | health | 350000000 | 85000 | 0.58 |
| cmp_aur | 赤金矿业 | TLX.AUR | ins.aur | TKR | materials | 1600000000 | 145000 | 0.63 |
| cmp_ocn | 远洋航运 | TLX.OCN | ins.ocn | CON | logistics | 460000000 | 110000 | 0.70 |
| cmp_pwr | 曦光电力 | TLX.PWR | ins.pwr | NRV | utility | 1200000000 | 155000 | 0.65 |
| cmp_fnb | 联邦清算 | TLX.FNB | ins.fnb | NRV | finance | 300000000 | 90000 | 0.60 |

- 说明：每家公司原有 `ceo` 字段已存在（如 `纪尧姆·巴斯托`、`林知微` 等），直接沿用，未新增重复字段。
- `ticker` 与原有 `sym` 相同；额外补了 `instrumentId`（如 `ins.neu`），与 `instruments[]` 中 `kind: 'stock'`、`companyId` 一一对应；guide §2.2 允许 engine 用 `ticker/instrumentId` 映射。
- `revenueBase` 分档依据：以公司 `revenue` 体量为主（22B–30.5B → 205000–220000；16B–18.4B → 145000–160000；8.9B–9.6B → 85000–95000；6.4B → 70000）。`costRatio` 按现有 `margin` 反比（margin 0.030–0.024 → 0.72；margin 0.254 → 0.55），映射为启发式，非原版公式直译。
- 未确定的项：无。12 家全部能通过 `sym` 精确找到 `instruments` 中的股票记录，无留空。

### 6.2 事件 newsCat 落地

| event.kind | 条数 | newsCat |
|---|---:|---|
| macro | 16 | macro |
| company | 21 | company |
| rumor | 6 | rumor |
| market | 6 | market |
| regulation | 6 | regulatory |
| supply | 6 | world |
| 合计 | 61 | — |

- `newsCat` 不在每条事件字面量中重复书写，而是在 `data.js` 定义 `NEWS_CAT_BY_KIND` 后对 `events` 做一次 `forEach` 填充，再由 `deepFreeze` 冻结；引擎按 `ev.newsCat` 可直接读取。
- 因此 `events` 仍保持 61 条、每条 12 行的源文件版式；运行时 `events.every(e => e.newsCat)` 为真。

### 6.3 设施 6 类（guide §1.1 冻结值）

| kind | name | baseCost | baseUpkeep | baseYield | maxLevel |
|---|---|---:|---:|---:|---:|
| mine | 矿场 | 60000 | 900 | 2200 | 5 |
| refinery | 精炼厂 | 90000 | 1400 | 3200 | 5 |
| logistics | 物流枢纽 | 45000 | 700 | 1500 | 5 |
| datacenter | 数据清算中心 | 120000 | 2200 | 4600 | 5 |
| desk | 交易席位 | 70000 | 1100 | 2600 | 5 |
| warehouse | 仓储中心 | 35000 | 500 | 1100 | 5 |

- 与 guide §2.4 对应关系：`income = baseYield × level × (0.85 + 0.30 × countryStability)`、`upkeep = baseUpkeep × level`、`upgradeCost = baseCost × level`、`sellRefund = baseCost × level × 0.6`、`maxLevel = 5`、每类上限 5 座、总数 12 座。
- 原版 `FacilityEconomics.cs` 的 `Warehouse/TradingDesk` 在 `TypeAnnualRevenueYield` 中为 0（不直接产生收入），TALOS 的 `warehouse`/`desk` 给予正 `baseYield`（1100/2600）以简化经营收益，这是有意的取舍。

### 6.4 公司财务参数（`MCData.companyFin`）

| 字段 | 值 | 来源/备注 |
|---|---|---|
| shares | 1000000 | 兜底默认；公司已有 shares 时以公司字段为准 |
| revenueBase | 90000 | 兜底默认；公司级覆盖 |
| costRatio | 0.62 | 兜底默认；公司级覆盖 |
| taxRate | 0.21 | 对应 FinancialStatements.cs:6 `TaxRate = 0.21` |
| payoutRatio | 0.30 | 对应 DividendManager.cs:28/132 `0.3` |
| boardSeats | 5 | guide §2.3 |
| quarterDays | 90 | 对应 FinancialStatements.cs:10 `DaysInQuarter = 90.0` |
| seatThresholds | [0.05, 0.15, 0.30] | guide §2.3；原版 5%/10%/50%/75% 投票权阶段的简化 |
| controlThreshold | 0.50 | guide §2.3；对应 ControlState.cs:207 过半多数 |

---

## 7. 参考索引（按源文件）

- `FinancialStatements.cs`：L6/8/10 税率、经营利润上限、季度天数；L14–28 周转与银行参数；L44–48 资本亏损与公司税率；L86 `Build`；L1130 `GrossMarginFor`；L1149 `RdShareFor`；L1165 `MaintenanceCapexFor`；L1174 `CanUseEmergencyCredit`。
- `CompanyLedger.cs`：L10 `UnpostableNote`（幽灵债务、幽灵现金、库存股、流通盘重分区、二次发行）；L103/113/124/155/186/195/212/224/233 关键入口。
- `DividendManager.cs`：L20–28 除息/支付窗口与 AI 派息率；L50–52 对应 tick；L77 `DeclaredDividendPerShare`；L135 `Declare`；L175 `DeclareSpecial`；L164–171 股息新闻模板。
- `CorporateControlManager.cs`：L103–119 常量；L968/982/1040/1073 `CanRunActivistCampaign`/`TryActivistCampaign`/`TryLaunchTender`；L1373 `TickTenders`；L1432 `TriggerPoisonPill`；L1461 `ResolveTender`；L1542 `TenderAcceptanceProbability`。
- `ControlState.cs`：L207–241 `HasMajority`/`StageFor`（5%/10%/50%/75%）；L499–516 `SharesToControl`。`AcquisitionManager.cs`：L8–16 `Stage`。
- `FacilityEconomics.cs`：L25–27 版本与等级上限；L33–116 分类/类型/开采系数；L356–410 规模与工资指数；L874–906 建造成本与隐含等级；L908–945 日固定开销与年开销；L937–945 年开销公式。
- `BuildFacilityHandler.cs`：L6–8 现金哨兵；L130 校验顺序；L141–170 权限；L175–187 DataCenter 特殊分支。`BuildFacilityCommand.cs`：L1–35 字段与 `TermsDigest`。`BuildFacilityText.cs`：L28–31 资金不足文案。
- `NewsFeedManager.cs`：L7–37 常量；L117–145 公司挂载；L165–190 历史与规范文本；L233–272 发布；L318–345 `PublishHeadline`（L327 锚定偏移）；L370–394 `IsAbout`；L396–424 被禁用的 `CompanyImpactTilt`。
- `NewsCategory.cs`：L28 页签；L30/94/103/108/113 归桶/匹配/说明/颜色。`NewsHubPageUI.cs`：L11–16 视图；L112–118 UiChoice 键；L134 刷新；L224/226 分页；L1064 标题；L1088–1091 过滤器。

## 8. 未迁移清单（明确不做）
- 复式记账与影子账本（CompanyLedger / FinancialStatementsLedger）。
- 应收账款、存货、应付账款、银行循环授信、债券票息、资本亏损结转与递延税。
- 股息除息/支付窗口、持有人登记册、特殊股息、股息再投资、多类别钱包与基金持有人。
- 毒丸、白衣骑士、绿邮、活动家 campaign、收购顾问质量、原版投票权阶段细分。
- 设施地点/规模/配方/隐含等级/资源稀缺/工资指数/施工指数。
- 新闻 50 条滚动头条、历史截断、情绪衰减磁力、UI 页签与分页状态机。

## 9. 一句话总结
原版 MarginCall 的公司财务、股息、控制权、设施与新闻是彼此耦合的"报表 + 市场 + 事件"系统，常量集中在 `FinancialStatements.cs`（税 21%、季 90 天）、`DividendManager.cs`（派息率 30%、14 天除息/21 天支付）、`CorporateControlManager.cs`（10 天要约决议、概率公式）、`FacilityEconomics.cs`（类型×规模×地点×配方）与 `NewsFeedManager.cs`（新闻锚定偏移 ±0.15）；TALOS v0.3.0 将其压缩成 `data.js` 中可枚举的 `companies` 扩展字段、`facilities`、`companyFin` 与 `events[].newsCat`，由 `finance.js` 以 90 天季度、21% 税率、30% 派息与简化阈值驱动，保证数据计数（24/61/12/5）和既有字段不变。
