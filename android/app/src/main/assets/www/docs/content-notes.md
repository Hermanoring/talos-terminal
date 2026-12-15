# 内容与数据交付说明（t4 / content）

> 交付物：`app/js/data.js`（唯一数据源，`window.MCData` / `module.exports`，末尾 `deepFreeze`）。
> 契约依据：`docs/endfield-arch.md` §6（数据契约）、§10.2（装载顺序，data.js 第 3 个）、§12.1（content DoD）。
> 本文件只记录口径与取舍，**不含**任何需要引擎遵守的新规则；引擎规则以 arch §3/§4/§5 为准。

## 1. 交付清单与硬配额

| 顶层键 | 数量 | arch §6.1 下限 | 备注 |
|---|---|---|---|
| `countries` | 5 | ===5 | NRV/CON/TKR/VLT/ERP，字段同 §6.3 种子表 |
| `instruments` | 24 | ≥24 | stock 12 / commodity 4 / crypto 2 / bond 2 / fx 2 / index 2；可交易 22 |
| `companies` | 12 | ===12 | 与 stock 类 instrument 1:1（`cmp_*` ↔ `TLX.*`） |
| `events` | 61 | ≥44 | macro 16 / company 21 / rumor 6 / market 6 / regulation 6 / supply 6 |
| `products` | 13 | ≥9 | 供应链中间品，`baseCost < basePrice` |
| `chains` | 3 | ===3 | energy(tier1) / metal(tier2) / goods(tier3)，inputs 为 DAG 无环 |
| `insurance` | 8 | ≥2 | `kind` 只有 health/property；六类责任用 `coverageType` 细分 |
| `help.tips` | 24 | ≥20 | 一句话提示 |
| `help.glossary` | 36 | ≥30 | `{term, def}` |
| `enums` | 8 组 | §6.2 八组 | KIND/SECTOR/EVENT_KIND/SOURCE/IMPACT_KEY/UNIT_TYPE/INS_KIND/CHAIN_TIER，同时挂在 `meta.enums` |

文件属性：UTF-8 **无 BOM**、LF 换行、无制表符、2 空格缩进、单引号、纯数据零逻辑（仅 IIFE + `deepFreeze` + 导出三行）；v0.2.0 增补后 1315 行 / 77,890 字节（见文末 §v0.2 数据契约）。

## 2. 世界观口径

- **舞台**：塔卫二（Terra 之外的实验场），天灾退去后的第三年，纪年从 2033 年开始（`meta.startYear`）。
- **交易所**：泰洛斯交易所（`TLX`），时区 UTC+8，09:00–15:00，索引用 `TLX.` 前缀。记账本位是协约国币 **CRD**，全部标的统一以 CRD 报价（含外汇：报价 = 1 单位外币的 CRD 价格）。
- **五城邦/区域**：诺维尔联邦（NVD，金融与电网）、协约国（CRD，人口与制造）、泰克罗（TKR，矿脉与火电）、瓦尔特（VLT，边防与军工）、欧罗巴（ERP，医药与配给）。`risk` 为 0–100 的地缘/信用风险读数（NRV 24 < ERP 31 < CON 38 < TKR 46 < VLT 58），只作展示与事件叙事，不参与定价公式。
- **母题**：源石（能源与材料之母）、赤金（硬通货）、战术装置、天灾封锁、罗德岛驻留使团、终末地工业、龙门商行与龙门灯。所有公司、人物、货币均为虚构，未使用真实公司名；`EUR` 仅作为 §6.3 种子表给定的欧罗巴货币代码保留（属数据枚举，不是文案）。
- **命名**：代码标识符全英文（`cmp_*` / `ins.*` / `ev.*` / `prd.*` / `chain.*` / `med.*`）；面向玩家的 `name` / `title` / `body` / `desc` 全中文。

## 3. 与 arch §6 的字段对齐

**完全照抄的必填字段**（engine/ui 按 §3 读）：
`instrument{sym,name,kind,countryId,currency,sector,companyId,anchor,vol,beta,depth,lot,spreadBps,commissionPct,borrowRate,unit,tradeable,driftBias}`；
`company{id,name,sym,countryId,sector,price,shares,revenue,netIncome,equity,eps,pe,margin,marketCap,dividend{amount,yieldPct,payoutRatio,exDay}}`；
`event{id,kind,scopeKind,scope,impactKey,impact,direction,lo,hi,range,weight,pickWeight,magnitude,coeff,title,body,cadence,source,requiresListed,targets,tags}`（`scope` 为对象、`scopeKind` 为 arch 原字符串，二者并存，见 §3.1）；
`product{id,name,chainId,unit,baseCost,basePrice,elasticity,storageRatePerDay,unitType}`；
`chain{id,name,tier,countries,products,inputs}`；
`insurance{id,name,kind,premiumMonthly,copay,coverage,healthLossWhenUninsured,minTier,desc}`；
`country{id,name,currency,population,gdpPerCapita,growth,inflation,target,unemployment,policyRate,debtAnchor,fxRate,banks}`。

**新增的附加字段**（arch 未定义、不与之冲突，供 UI 展示；engine 可忽略）：
- `instrument.id` / `dividend`（年化每股股息，非股票为 0）/ `contract{multiplier,marginRate,maturity}` / `desc`（世界观一句话）；
- `company.ceo` / `rating` / `supplyChain[]` / `desc`（§6.1 以外，回应任务书对 ceo/rating/supplyChain 的要求）；
- `country.risk` / `country.code`；
- `event.targets[{sym,pct}]`（品种级冲击，`pct` 为涨跌幅比例）/ `event.tags[]`；arch 的 `impact` 是**宏观**冲击 map，不能复用为品种级，故另立 `targets`；
- `chain.desc`、`meta.prologue`、`meta.enums`（=`enums` 同一引用）。

### 3.1 引擎兼容层（与 `app/js/events.js` 已交付实现对齐）

`events.js` 的读取方式与 arch §6.5 的字面字段存在差异；为免改引擎、又让引擎真的生效，事件在保留 arch 字段的同时**多带四个镜像/别名**（数据仍是纯数据，无逻辑）：

| 额外字段 | 形状 | 引擎读取处 | 为什么要它 |
|---|---|---|---|
| `scope` | `{type,target,countryId,companyId,sym}` | `events.js:62/74/123` | 引擎先取 `tpl.scope` 当对象读 `.countryId/.companyId/.sym`。若 `scope` 是字符串，`news.scope.*` 全是 `undefined`：公司事件对价格零影响、`{country}` 补空。 |
| `scopeKind` | 字符串（`country`/`company`/`market`/`chain`/`global`） | 暂无 | 保留 arch §6.5 的原语义，供 ui/qa 按契约校验；engine 可忽略。 |
| `impact` | `{key,direction}` 或 `null` | `events.js:434–438`（`findTpl`） | `findTpl` 读 `t.impact.key`，原数据只有 `impactKey`，导致利率/GDP 日历事件永远找不到模板。镜像后 `centralBankMeeting` 等可直接取到。 |
| `range` | `{lo,hi}` | `events.js:118`（`valueOf`） | 引擎用 `tpl.range` 给 `{x}` 赋值；只有 `lo/hi` 时 `{x}` 会渲染成 `0`（「加息 0pp」）。 |
| `pickWeight` | 正数 0.6–1.4（`round(0.6+magnitude×0.8,2)`） | **需 engine 改一行** | 引擎 `events.js:383` 用 `MC.rng.weighted(S, templates, t => t.weight || 1)` 抽签，而 `weight` 是**情绪权重**（含负数）；`rng.js:79–96` 把 `w<=0` 一律归零，于是所有负情绪事件（利率上行/通胀上行/失业上行/GDP 下行）抽中概率为 0。建议改成 `function (t) { return t.pickWeight || 1; }`，一行即可让正负情绪都进池。 |

另有两条**排序约定**（不改引擎也能正确工作）：
- 通用公司模板 `ev.company.generic.beat`（标题 `{company} 季度订单超预期`，无 `targets`）**排在 company 组第一条**：`events.js:374` 的 `pickKind(templates,'company')` 只取首个 company 模板，所有公司财报都会复用它；标题留 `{company}` 占位即可被 `:120` 正确填名。更好的修法是引擎按 `co.sym` 匹配或随机取。
- 16 条 macro 事件各自带一个 `scope.countryId`（NRV 4 / CON 3 / TKR 3 / VLT 3 / ERP 3）：引擎随机抽 macro 时不传国家，`pickCountry` 只能从 `scope.countryId` 取，否则 `{country}` 补空成「 央行加息」。

`cadence` 一律 `null`：日历型事件（利率会议 42 天等）由 engine §4.4 步骤 1 自有实现，模板只参与加权随机抽签，避免同一事件被双重触发。

## 4. 与 arch 文本的三处冲突及取舍

1. **`spreadBps` 上下限冲突**：§6.4 注明 bond 用 2、fx 用 3，但 §6.8#5 要求 `spreadBps ∈ [4,40]`。二者不可兼得，取**可校验者**：bond/fx 均填 `4`，其余 5–20。qa 的数值校验因此可通过。
2. **`NEU` 示例财务数字自相矛盾**（mcap/PE 反推的 eps 0.19 与 `eps` 字段不符；`dps 0.8 / payoutRatio 0.3` 也不成立）。本节全部 12 家按下列公式重算并写入，示例数字只作量级参考：
   `marketCap = shares × price`；`eps = netIncome / shares`；`pe = price / eps`；`margin = netIncome / revenue`；`yieldPct = dps / price × 100`；`payoutRatio = dps / eps`。校验脚本对每家做 1e-2 级复核（全部通过）。
3. **保险数量**：契约 §6.1/§6.7 下限是 2 条，而原任务书写 6 个产品。折中为 **8 条**：保留契约点名的 `med.basic`、`med.plus`，其余 6 条覆盖财产/货运/信用/仓位/经营中断/政治风险，`kind` 仍只取 `health|property`（§6.2 枚举不扩容），细分责任放在 `coverageType`。

另：原任务书里的「72 标的 / 24 公司 / 12 国 / 6 产品 / 8 链」与 arch §6 硬配额冲突，按 captain 的纠正**以 arch 为准**（24/12/5/13/3）；0.1.0 不做 future/ETF/option，`KIND` 里的 `future` 仅保留键位（现有 instruments 中 `future` 条数为 0）。

## 5. 供应链结构（DAG，无环）

```
energy: coal ──────────────► power
        originium ──┐
        alloy ──────┴──────► turbine        (alloy 来自 metal 链)
metal:  gold ─────────────► alloy ────────► device
        originium ─────────► torsion
goods:  torsion ──────────► ester ──┬────► chip ──┐
                                   └────► med       ├──► lamp  (另需 alloy)
        coal ──────────────────────────────────────────► grain
```
13 个产品全部被至少一条链的 `products` 覆盖；`inputs` 的键与值都在 `products` 中；DFS 检测无环（校验脚本覆盖）。三条链共承载原任务书要求的 8 条材料线：源石（energy）、赤金/装置/扭结醇（metal）、聚酸/龙门灯/芯片/药品（goods）。

## 6. 事件模板构成（61 条）

| kind | 条数 | 说明 |
|---|---|---|
| `macro` | 16 | 4 个 `impactKey` × up/down × 2 档（sm/big）；`weight` 取自 mc-extract §15（rate −0.30 / inflation −0.12 / employment −0.25 / gdp +0.20）；`scopeKind:'country'` + `scope.countryId` 具名，`{country}` `{x}` 占位 |
| `company` | 21 | 首条为通用 `{company}` 模板，其余 20 条对应 12 家公司的订单/财报/事故，`requiresListed:true`，`targets` 指向具体 `sym` |
| `rumor` | 6 | `source:'internal'|'dark'`，`magnitude` 0.38–0.50（传闻 55% 为真） |
| `market` | 6 | 地缘摩擦、天灾封锁、流动性枯竭、避险、增持赤金、波动率跳升 |
| `regulation` | 6 | 保证金比例、股息税、上市新规、源石配额、暗池披露、强制医疗险 |
| `supply` | 6 | 矿脉塌陷、港口罢工、晶圆厂失火、轴承断供、聚酸检修、丰收 |

文案约束：标题均 ≤40 汉字、正文均 ≤120 汉字（校验脚本按码点复核）。`lo<hi`、`weight ∈ [−0.30, 0.20]`、`pickWeight > 0`、`range` 与 `lo/hi` 一致、非 macro 事件 `impactKey: null` 且 `impact: null`、`targets` 的 `sym` 必须存在于 `instruments`、`scope.sym/companyId/countryId` 必须能反查。

每条事件固定 12 行、字段顺序固定（`id/kind/scopeKind/impactKey/direction` → `impact` → `scope` → 数值 → `range` → `title` → `body` → `cadence/source/requiresListed` → `targets/tags`），便于 diff 与 qa 逐条核对；组间有 `/* ===== kind N ... ===== */` 分节注释。

## 7. 自检结果（§6.8 七条 + 扩展）

命令（本机 `node` 不可用，用 Electron 的 node 运行时）：

```
ELECTRON_RUN_AS_NODE=1 "D:\DSH\DeepSeek Harness.exe" --check D:\EndfieldMC\app\js\data.js   # exit 0
ELECTRON_RUN_AS_NODE=1 "D:\DSH\DeepSeek Harness.exe" <校验脚本>                              # exit 0 → PASS 1467 FAIL 0
```

覆盖：七条数据校验、9 项配额、8 组枚举、id/sym 唯一性与正则、引用完整性（国家/公司/产品/链/事件 targets/事件 scope）、数值区间、事件配额与 `macro × impactKey × 方向` 全覆盖、`impact`/`range` 镜像一致性、`pickWeight>0`、公司财务恒等式、`deepFreeze`（含嵌套对象）、`module.exports`、链 DAG 无环、产品唯一归属、保单覆盖类型 ≥6 种、文案长度。`--check` 另用一份故意写坏的文件做过正对照（exit 1），确认校验器真的会失败而不是恒真。

## 8. 给下游的读法

- engine：`var MCData = require('./data.js')` 或页面里直接用 `window.MCData`；启动时深拷贝出 `S.instruments/S.companies/S.countries`，**不要**回写 MCData（已冻结，写入会抛错）。价格基准取 `anchor`，费率取 `commissionPct` / `borrowRate` / `spreadBps`，`tradeable:false` 的两条指数按 §6.2 直接拒单。
- ui：`MCData.help.tips/glossary` 可直接渲染帮助页；`event.title/body` 里的 `{country}` `{company}` `{sym}` `{x}` 由渲染层替换（`x` 取 `event.range.lo..hi` 的抽样值，engine 已按此实现；无 `range` 时回退 `lo/hi`）；`insurance.coverageType` 是中文责任标签，`insurance.kind` 才是枚举。
- pack/qa：`data.js` 必须在 `index.html` 中作为第 3 个脚本、且不得 `defer`/`async`（§10.2）。

## 9. 未做与保留

`future` / `option` / `etf` / `swap` / 暗池 / 对冲基金按 arch §6.2「0.1.0 实际只有前 6 种」保留枚举键位不做数据；`MC.CONST` 中对应键位由 engine 侧保留。如后续版本启用，只需在 `data.js` 追加条目并同步配额表，不改本文件已有结构。

---

## §v0.2 数据契约（v0.2.0 增补 + v0.2.1 预研）

> 依据：`docs/v0.2-guide.md` §4、`docs/v0.2-plan.md` §2.4/§3。本节只记录口径，不改动上文 v0.1 契约；引擎规则以 guide 为准。

### 1. v0.2.0 增补字段（只增不改，随 `MCData` 深冻结）

#### 1.1 `MCData.micro`（顶层对象）
引擎微结构默认参数，对应 guide §1.3 的默认值；`deepFreeze` 一并冻结（含两个数组）。

| 字段 | 默认值 | 含义 | guide §1.3 对应 |
|---|---|---|---|
| `mmSpreadBps` | `60` | 做市商围绕 fair 的报价价差（bps） | `mmSpreadBps 60` |
| `mmSkew` | `0.6` | 库存偏斜系数 `skew = k*inv/invCap` | `mmSkew 0.6` |
| `mmInvCap` | `2000` | 库存偏斜的股数上限（股） | `mmInvCap 2000` |
| `informedSkill` | `[0.3, 0.9]` | 信息交易者技能区间（`err=(1−Skill)×0.15`） | `Skill∈[0.3,0.9]` |
| `momRate` | `0.15` | 动量交易者每 tick 触发概率 | `momRate 0.15` |
| `conRate` | `0.10` | 逆向交易者每 tick 触发概率（JS 数值字面量即 `0.1`） | `conRate 0.10` |
| `noiseRate` | `0.5` | 噪音散户每 tick 触发概率 | `noiseRate 0.5` |
| `instQty` | `[500, 3000]` | 机构流单笔数量区间（股） | `instQty 500–3000` |

读法：`MCData.micro` 是**默认值**；引擎若允许 `S.settings.micro` 覆盖，按「settings 优先、缺省回落 MCData.micro」合并，且**不得回写**（对象已冻结，写入会抛错）。`informedSkill`/`instQty` 为 `[min,max]` 二元数组。

#### 1.2 `instrument.tickSize` / `instrument.bookLevels`
24 个标的全部新增两字段（追加在 `depth/lot/spreadBps` 同一行，不改任何既有字段名/值）：

| 字段 | 值 | 含义 |
|---|---|---|
| `tickSize` | `0.01`（全部 24 条） | 最小报价变动单位；LOB 价格按它取整（guide §1.2） |
| `bookLevels` | `30`（全部 24 条） | 单边默认档数；引擎可 `settings.bookLevels` 在 30–60 间覆盖（guide §1.2/§2.2） |

说明：bond/fx/large-price 标的也统一 `0.01`（按 v0.2.0 任务口径），若后续需要分品种粒度由引擎参数或新版本调整；本次不改 `spreadBps`、`lot`、`depth`、`contract` 等既有值。

#### 1.3 `event.flow`（可选，1|2|3）
- 含义：事件驱动的**方向强度档位**（1=弱/默认、2=中、3=强），供引擎「事件/情绪触发机构流」时读取；**不影响** `weight`/`pickWeight` 抽签与 `magnitude/coeff` 冲击公式。
- 缺省：未标注的事件引擎按 `flow || 1` 处理（向后兼容）。
- 放置：追加在事件数值行 `coeff` 之后，保持「每条事件 12 行」的既有版式。
- 覆盖：22 条（16 条 macro + 6 条 market；company/rumor/regulation/supply 方向多为混合或多标的，未加）。

| flow | 条数 | 事件 |
|---|---|---|
| `3` | 3 | `ev.macro.rate.up.big`、`ev.macro.rate.down.big`、`ev.macro.gdp.down.big` |
| `2` | 8 | `ev.macro.inflation.up.big`、`ev.macro.inflation.down.big`、`ev.macro.employment.up.big`、`ev.macro.employment.down.big`、`ev.macro.gdp.up.big`、`ev.market.border`、`ev.market.catastrophe`、`ev.market.riskoff` |
| `1` | 11 | 8 条 macro `*.sm`（rate/inflation/employment/gdp × up/down）、`ev.market.liquidity`、`ev.market.goldrush`、`ev.market.volspike` |

口径：macro `sm=1`、`big=2`，其中冲击最大（`magnitude`≥0.85 或 `coeff`≥1.4 同档）的 3 条给 3；market 按系统性影响给 1–2。

#### 1.4 计数不变声明（v0.2.0 写回核对）

| 顶层键 | 数量 | 明细 |
|---|---|---|
| `countries` | **5** | NRV/CON/TKR/VLT/ERP |
| `instruments` | **24** | stock 12 / commodity 4 / crypto 2 / bond 2 / fx 2 / index 2；tradeable 22 |
| `companies` | **12** | 与 stock 1:1 |
| `events` | **61** | macro 16 / company 21 / rumor 6 / market 6 / regulation 6 / supply 6 |
| `products` | **13** | 供应链中间品 |
| `chains` | **3** | energy/metal/goods |
| `insurance` | **8** | health 2 / property 6（`coverageType` 细分） |
| `enums` | **8 组** | 未增删枚举 |
| `micro` | 1 个顶层对象 | 8 个字段（新增） |

`MCData.version` 仍为 `'0.1.0-exp'`（版本号发布由 lead/pack 统一处理，本轮不自行改版本）。

### 2. v0.2.1 衍生品与基金数据预研（只文档，不实现）

> 以下字段名/表名是 **v0.2.1 的预研提案**，本轮**不写入 `data.js`**；正式实施前需在 v0.2.1 guide 冻结计数、命名与配额。

#### 2.1 设计总则
1. **不动 `instruments` 的 24 计数**：期权/期货/互换/ETF 不塞进 `instruments`，各自新增顶层表（`contracts`/`etfs`/`darkPools`/`hedgeFunds`/`volIndexes`）；引擎从 `MCData` 读取后在 `S` 中建自己的状态（`S.contracts`/`S.etfs` 等）。
2. **独立 id/sym 命名空间**，不复用 `ins.*`/`TLX.<code>` 的既有 24 条；底层引用一律用现有 `sym`（如 `TLX.NEU`）。
3. **数据只读、纯数据**：greeks/NAV/浮盈亏/AUM 等运行时值由引擎计算，不进 `MCData`。
4. **可选性**：v0.2.1 引擎读不到新表时应可用内置默认值启动（向后兼容）；新增顶层键不破坏旧测试的计数断言。
5. 所有价格/金额按 `round2` 口径，合约价格按各自 `tickSize` 取整；`tickSize`/`bookLevels` 字段沿用 v0.2.0 约定，但衍生品组合是否走 LOB 由 v0.2.1 guide 决定（预研倾向：期权/期货有独立盘口，暗池不入 LOB）。

#### 2.2 通用合约表 `contracts[]`（期权 / 期货 / 互换共用）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `cnt.*` 唯一标识 |
| `sym` | string | 交易所代码，命名见 2.8 |
| `kind` | string | `'option' \| 'future' \| 'swap'` |
| `name` | string | 中文全称 |
| `underlying` | string | 标的 `sym`（引用现有 `instruments[].sym`；互换可为 `null` 或 `TLX.TB10` 等参考利率载体） |
| `currency` | string | 统一 `'CRD'` |
| `multiplier` | number | 合约乘数 |
| `tickSize` | number | 最小报价单位 |
| `lot` | number | 最小交易单位 |
| `marginRate` | number | 初始保证金率（期权见 2.3、期货 8–15%、互换 2%） |
| `tradeable` | boolean | 是否可交易 |
| `settlement` | string | `'cash' \| 'physical'`（期权行权/期货交割口径） |
| `expiryDays` | number | 距到期天数（生成时为 30/60/90 等） |
| `maturity` | string \| null | 到期日 `'YYYY-MM-DD'` |
| `desc` | string | 世界观一句话 |
| `tags` | string[] | 检索标签 |

#### 2.3 期权（`contracts[]`，`kind:'option'`）专有字段

| 字段 | 类型 | 说明 / 设计要点 |
|---|---|---|
| `optionType` | string | `'call' \| 'put'` |
| `style` | string | `'european' \| 'american'`；美式用二叉树（步数上限写入引擎参数，如 `steps≤50`） |
| `strike` | number | 行权价；每个标的 3–5 档，围绕 `anchor` 取 ±5%/±10%/±15%（或固定档距，实施前冻结） |
| `iv` | number | 初始年化隐含波动率（建议由 `underlying.vol` × 1.0–1.2 生成） |
| `pricingModel` | string | `'bs' \| 'binomial'`（欧式 BS、美式二叉树，对齐 plan §3/mc-extract §7） |
| `premium` | number | 初始权利金（引擎随后按模型逐 tick 重算，数据里只作初值） |
| `expiry` | string | 到期日 `'YYYY-MM-DD'`；每个标的 2 个到期（如近月/次月） |
| `marginRule` | object | `{ mode:'premium' \| 'scenario', minPct:0.20, addPremium:true, scenarioSigma:3 }`；卖方保证金简化 `max(20%×标的名义, 权利金+缓冲)` |
| `exercise` | object | `{ auto:true, cutoffTicks:0, exerciseRatio:1 }`；到期自动行权/失效，由引擎日终处理 |
| `openInterest` | number | 初始未平仓量（可选，引擎维护） |

**预研要点**：希腊值（`delta/gamma/theta/vega`）是引擎输出而非数据字段，UI 通过 `MC.derivatives.greeks(S, sym)` 读取（接口在 v0.2.1 guide 冻结）；行权后标的是否变动/是否影响 `instruments` 持仓需在契约中明确；期权不参与现有 24 标的的 `instruments` 循环。

#### 2.4 期货（`contracts[]`，`kind:'future'`）专有字段

| 字段 | 类型 | 说明 / 设计要点 |
|---|---|---|
| `carryRate` | number | 年化持有成本率（成本持有：`F = S × (1 + carryRate × days/365)`，对齐 plan §3/mc-extract §9） |
| `basisBps` | number | 初始基差（bps），可与 `carryRate` 二选一或在引擎里校验一致 |
| `marginRate` | number | 初始保证金率 8%–15%（如商品 12%、指数 8%、加密 15%） |
| `settlement` | string | `'cash'`（到期现金交割；如需移仓用 `rollTo`） |
| `markToMarket` | object | `{ daily:true, variationMargin:true, priceLimitPct:0.10 }`；日终无负债结算 |
| `rollTo` | string \| null | 下一到期合约 `sym`（可选，移仓目标） |
| `lastTradingDay` | string | 最后交易日 `'YYYY-MM-DD'`（与 `maturity` 可同值） |
| `openInterest` | number | 初始未平仓量（可选） |

**预研要点**：每个适合的标的 2–3 个到期（30/60/90 天）；到期现金交割价取现货最后成交/结算价；每日变动的维持保证金与强平沿用 v0.2.0 `MC.finance` 口径；期货合约本身不进入 LOB 时，其盘口可用做市商报价生成（v0.2.1 决定）。

#### 2.5 波动率指数 `volIndexes[]`（VIX）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `vix.*` |
| `sym` | string | 展示代码（预研 `TLX.VIX`；现有 `TLX.VOL` 保留为静态情绪读数，不删除） |
| `name` | string | 中文名 |
| `method` | string | `'optionImplied' \| 'realized'`（简化公式：由期权 `iv` 加权或近 N 日已实现波动构造） |
| `sourceUnderlyings` | string[] | 采样标的或期权合约 `sym` 列表 |
| `windowDays` | number | 窗口（默认 30） |
| `cap` / `floor` | number | 数值上下限（如 5–200） |
| `tradeable` | boolean | 预研默认 `false`（只读/观察；v0.2.1 再决定是否可交易） |
| `desc` | string | 说明 |

#### 2.6 ETF 与篮子 `etfs[]`

| 字段 | 类型 | 说明 / 设计要点 |
|---|---|---|
| `id` | string | `etf.*` |
| `sym` | string | 代码（`TLX.ETF.<code>`） |
| `name` | string | 中文全称 |
| `category` | string | `'index' \| 'sector' \| 'commodity' \| 'bond'` |
| `constituents` | array | `[{ sym, weight }]`（权重和=1，或 `qty` 份数表示篮子）；引用现有 `instruments[].sym` |
| `navBase` | number | 初始单位净值（引擎随后按成分实时计算 NAV，round2） |
| `sharesOutstanding` | number | 初始份额（用于申赎与规模展示） |
| `creationUnit` | number | 申赎最小单位（如 10000 份） |
| `creationFeePct` / `redemptionFeePct` | number | 申赎费率（如 0.0005/0.0005） |
| `managementFeePct` | number | 年化管理费（按日计提） |
| `trackingError` | number | 跟踪误差（年化，用于二级价格偏离） |
| `marketMakerSpreadBps` | number | 做市价差基准（bps） |
| `premiumDiscountBandPct` | number | 折溢价带宽（如 0.02，用于套利约束） |
| `inceptionDay` | number | 起始日（tick 计） |
| `tradeable` | boolean | 是否可二级交易 |
| `desc` | string | 说明 |

**预研要点**：NAV 与二级价的关系由引擎维护（围绕 NAV + 折溢价）；申赎可用现金或一篮子成分（首版建议现金申赎简化）；ETF 的二级交易是否复用 LOB 由 v0.2.1 guide 决定；`etfBaskets[]` 如多只 ETF 共用一篮子可单列（`{ id, name, constituents }`），否则内嵌 `constituents` 即可。

#### 2.7 暗池 `darkPools[]` 与对冲基金 `hedgeFunds[]` / 互换（`kind:'swap'`）字段

**`darkPools[]`**（对齐 plan §3 / mc-extract §21.2）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `dp.*` |
| `name` | string | 中文名 |
| `operator` | string | 运营方（如 `TLX` 或 `cmp_fnb`） |
| `minQty` | number | 准入门槛：单笔 ≥5000 股（plan §3） |
| `minNotionalPct` | number | 准入门槛：0.10% 口径（`0.001`，按标的总股本/市值或账户净值，实施前冻结） |
| `accessTier` | number | 账户声誉/资金档位要求 |
| `feeBps` | number | 暗池费率（bps） |
| `priceRule` | string | `'mid' \| 'reference' \| 'negotiated'`（默认 midpoint） |
| `slippageBps` | number | 参考价滑点/让价（bps） |
| `tapeTag` | string | 成交入 tape 的标记（如 `'dark'`，`maker:'cross'` 或独立 `dark` 字段） |
| `discloseDelayTicks` | number | 披露延迟（tick；默认次日或事件触发披露） |
| `settlementDelayTicks` | number | 交收延迟（tick，可 0） |
| `desc` | string | 说明 |

**`hedgeFunds[]`**（对齐 plan §3）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | `fund.*` |
| `name` | string | 中文名 |
| `manager` | string | 基金经理/机构 |
| `strategy` | string | `'globalMacro' \| 'momentum' \| 'arbitrage' \| 'credit' \| 'vol'` |
| `aumBase` | number | 初始 AUM（CRD） |
| `inceptionDay` | number | 起始 tick/日 |
| `monthlyInflowPct` | number | 月度净流入率（4% = `0.04`） |
| `capacityMultiple` | number | 策略容量倍数（`25`，容量 = 25×AUM，用于收益衰减） |
| `riskTargetVol` | number | 目标波动率（年化） |
| `leverageMax` | number | 最大杠杆 |
| `fee` | object | `{ managementPct:0.02, performancePct:0.20, hurdlePct:0, highWaterMark:true }` |
| `navPerUnit` | number | 初始单位净值 |
| `subscriptionFrequency` / `redemptionNoticeDays` | string / number | 申购频率与赎回通知期（可选） |
| `desc` | string | 说明 |

**利率互换（`contracts[]`，`kind:'swap'`）专有字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `fixedRate` | number | 固定端利率（年化，如 0.045） |
| `floatIndex` | string | 浮动端参考：`'policyRate' \| 'interbankRate'`（取自国家 `policyRate` 或引擎利率） |
| `floatSpreadPp` | number | 浮动端加点（百分点，默认 0） |
| `tenorYears` | number | 期限（年，如 5/10） |
| `notional` | number | 名义本金（CRD） |
| `payFixed` | boolean | 方向：支付固定（true）/收取固定（false） |
| `duration` | number | 简化久期（`4.2`，plan §3） |
| `marginRate` | number | 初始保证金率 `0.02`（2%） |
| `saCcr` | object | 简化 SA-CCR：`{ alpha:1.4, supervisoryDuration, maturityFactor, addOnFactor, pfeMultiplier }` — 具体公式在 v0.2.1 guide 冻结 |
| `resetFrequency` | string | `'quarterly' \| 'monthly'`（重定价频率） |
| `settlement` | string | `'net' \| 'cash'`（净额/现金结算） |

**预研要点**：暗池成交只进 tape 不进 LOB 深度（guide/plan §21.2）；对冲基金 AUM 与申赎为引擎状态，数据只给初值与参数；互换估值 `≈ -(Δrate)×duration×notional`（符号按 `payFixed`），保证金取 `max(2%×名义, SA-CCR 风险量)`；三者都不改变现有指标/事件计数。

#### 2.8 v0.2.1 命名与实施前待冻结项
- 命名建议：期权 `TLX.<underlying>.<YYMMDD>.<strike><C|P>`；期货 `TLX.<underlying>.<YYMMDD>F`；互换 `TLX.IRS.<tenor>`；ETF `TLX.ETF.<code>`；基金 `fund.<code>`；暗池 `dp.<code>`；波动率指数 `vix.<code>`。
- 待冻结（写入 v0.2.1 guide 后再改码）：各表条数与配额、期权档距/到期规则、ETF 是否进 LOB、互换 SA-CCR 具体公式、VIX 是否可交易、新增页面与 rail 项（保持 ≤16）、新增测试 ≥60 条。
- 本轮不改 `data.js` 中任何与衍生品相关的表；`MCData` 仅新增 `micro` 与上述 v0.2.0 字段。

---

## v0.3 数据契约（v0.3.0）

> 契约来源：`docs/v0.3-guide.md` §1.1 / §2.2 / §2.3 / §2.4 / §2.5；源码依据见 `docs/mc-company-research.md`。

### 1. 新增字段

**`MCData.facilities[]`（6 条，顺序固定）**

| kind | name | baseCost | baseUpkeep | baseYield | maxLevel |
|---|---|---:|---:|---:|---:|
| mine | 矿场 | 60000 | 900 | 2200 | 5 |
| refinery | 精炼厂 | 90000 | 1400 | 3200 | 5 |
| logistics | 物流枢纽 | 45000 | 700 | 1500 | 5 |
| datacenter | 数据清算中心 | 120000 | 2200 | 4600 | 5 |
| desk | 交易席位 | 70000 | 1100 | 2600 | 5 |
| warehouse | 仓储中心 | 35000 | 500 | 1100 | 5 |

- 每条字段：`kind, name, desc, baseCost, baseUpkeep, baseYield, maxLevel`；`desc` 为中文风味文案。
- 数值为 guide §1.1 冻结值，`maxLevel` 全部为 5。与 guide §2.4 的对应：`income = baseYield × level × (0.85 + 0.30 × countryStability)`、`upkeep = baseUpkeep × level`、`upgradeCost = baseCost × level`、`sellRefund = baseCost × level × 0.6`（每类上限 5 座、总数 12 座）。

**`MCData.companyFin`（默认参数对象）**

| 字段 | 值 |
|---|---|
| shares | 1000000 |
| revenueBase | 90000 |
| costRatio | 0.62 |
| taxRate | 0.21 |
| payoutRatio | 0.30 |
| boardSeats | 5 |
| quarterDays | 90 |
| seatThresholds | [0.05, 0.15, 0.30] |
| controlThreshold | 0.50 |

**`companies[i]` 新增字段（12 家全部补齐）**

| 字段 | 说明 |
|---|---|
| `ticker` | 与既有 `sym` 相同，如 `TLX.NEU`；与 `instruments[]` 中 `kind:'stock'` 的 `sym` 精确对应 |
| `instrumentId` | 对应股票 instrument id（`ins.neu` 等），guide §2.2 允许 engine 用 `ticker/instrumentId` 映射；属额外交付字段 |
| `revenueBase` | 40000–220000，按公司 `revenue` 体量分档（详见 `mc-company-research.md` §6.1） |
| `costRatio` | 0.55–0.72，按公司 `margin` 反比映射 |

- `shares` 与 `ceo` 为**既有字段**，本轮沿用不改（12 家公司原本已有 `shares` 与 `ceo`）；公司级 `shares` 为 300,000,000–1,600,000,000，**不使用** `companyFin.shares = 1,000,000` 覆盖。`companyFin.shares` 仅是缺省兜底值。
- 每家 `ticker` / `instrumentId` / `sym` / `companyId` 已 1:1 核对（`instruments` 中 12 只 `TLX.*` 股票全部匹配），无留空。

**`events[i].newsCat`**

- 取值范围 `macro | company | rumor | market | regulatory | world`。61 条事件全部有值。
- 落地方式：`data.js` 定义 `NEWS_CAT_BY_KIND`（macro→macro、company→company、rumor→rumor、market→market、regulation→regulatory、supply→world），在组装 `MCData` 之前执行 `events.forEach(...)` 写入 `ev.newsCat`，再统一 `deepFreeze`。
- 因此**源文件中仍保持每条事件 12 行的固定版式，不逐条插入 `newsCat` 字面量**；运行时经由 `MCData.events[i].newsCat` 读取（已冻结、不可改）。kind×newsCat 分布：macro 16、company 21、rumor 6、market 6、regulation 6、supply 6，合计 61。

### 2. 计数（未变）

| 表 | 计数 |
|---|---:|
| `instruments` | 24 |
| `events` | 61 |
| `companies` | 12 |
| `countries` | 5 |
| `facilities`（新增） | 6 |
| `companyFin`（新增对象） | 1 |
| 事件带 `newsCat` | 61 / 61 |

### 3. 注意事项

- 兼容性：`MCData` 保留 `deepFreeze(MCData)`、`window.MCData` 与 `module.exports = MCData`；未删除任何既有字段；未改产品文件之外的文件。
- `data.js` 编辑后为 1366 行 / 81,261 字节，UTF-8 无 BOM、LF（探针已校验）。`events` 定义处注释仍写“60 条”，属历史注释，实际计数 61 条，未改动注释。
- `newsCat` 的注入发生在 `deepFreeze` 之前；不要在下游再给 `MCData.events[i]` 赋值（已冻结会抛错）。如需新增类别，应扩展 `NEWS_CAT_BY_KIND` 后重新加载。
- facility 文案仅作展示，数值以本表为准；engine/UI 应读取 `MCData.facilities`，不要硬编码常量。

### 4. 验证记录（原文摘要）

- `node --check app/js/data.js` → 退出码 0。
- `node test/_content_v03.js` → 20 条 `PASS`，末行 `PROBE OK: 0 FAIL`，退出码 0。
- `node test/mc-engine.test.js` → 输出 `[perf] 1440 tick: run1=178ms run2=162ms best=162ms`，结尾 `PASS 294 / FAIL 0`、`ALL OK`，退出码 0（engine 由并行成员修改，此结果为本轮当时实际运行值）。

### 5. 与 guide 的偏差 / 未决项

- 无功能性偏差；`companies[i].instrumentId` 是 guide §2.2 提及但 §1.1 未列为必填的补充字段（便于 engine 直接查表）。
- `newsCat` 采用运行时按 `kind` 映射落地而非源文件字面量；如果下游（如静态文本检查）要求源文件中每条 event 必须字面出现 `newsCat`，需要另行改造，目前按 guide“可补 / 缺省按 kind 推断”的契约口径实现。
- 未决：无。
