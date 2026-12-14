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

文件属性：UTF-8 **无 BOM**、LF 换行、无制表符、2 空格缩进、单引号、纯数据零逻辑（仅 IIFE + `deepFreeze` + 导出三行）；1300 行 / 76,122+ 字节。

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
