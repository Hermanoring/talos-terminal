# MARGIN CALL · TALOS 0.1.0-exp 验收报告（t7）

验收对象：t6 最终产物（`app/`，15 个脚本 + 13 页外壳）
验收角色：qa（不修改产品代码）
时间：2026-12-14（Edge headless/1410×905）
结论（t7 首验快照）：**PASS 136 / 137**，唯一失败项 **J6b（P1，存档槽位刷新后不可见）**；0 页 JS 错误、0 页空白、交易台数字与 `MC.trade.preview` 完全一致。引擎单测 `PASS 176 / FAIL 0`。

结论（t13 终验，2026-12-14 15:14，J6b 与 P2 修复后）：**ALL GREEN — 137/137**，引擎 `PASS 183 / FAIL 0`，无 P0/P1 阻塞，**可进入打包**。详见 §8；§4 为 t7 时点快照，状态以 §8 为准。

---

## 1. 环境

| 项 | 值 |
|---|---|
| 仓库 | `D:\EndfieldMC`（纯静态，无构建） |
| Node | `D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`（HTTP 一律 `http.get`，不用全局 fetch，规避 Node 24 `ERR_ASSERTION`） |
| Python（静态服务） | `C:\Users\88628\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe -m http.server 8851 --bind 127.0.0.1 --directory D:\EndfieldMC\app` |
| Edge | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`，`--headless=new --remote-debugging-port=9361` + 临时 `user-data-dir` |
| 视口 | 1410×905（截图同尺寸） |
| 测试脚本 | `test/mc-engine.test.js`（引擎单测）、`test/mc-ui.js`（浏览器验收骨架，自起 8851 与 9361，结束自动清理进程） |

## 2. 命令与退出码

| # | 命令（工作目录 `D:\EndfieldMC`） | 结果 |
|---|---|---|
| 1 | `node test/mc-engine.test.js` | `PASS 176 / FAIL 0 / ALL OK`，exit 0 |
| 2 | `node --check app/js/*.js`（15 个文件） | 0 失败，exit 0 |
| 3 | `node test/mc-ui.js` | **136/137 通过，1 失败（J6b），exit 1**；耗时 29.2s；产物 `shot-ef/mc/last-run.json` |

`test/mc-ui.js` 自带服务与浏览器生命周期：`py -m http.server 8851` 起服 → Edge 无头 CDP 9361 连接 → A–J 分组断言 → 截图 → 关闭浏览器/停服务 → 写 `last-run.json` → 按失败数设置 exit code。可直接单命令复现，无需手工起服务。

## 3. 断言分组结果

| 组 | 内容 | 条数 | 结果 |
|---|---|---|---|
| A | 页面加载 / 模块暴露（`readyState`、15 脚本、`MC.state()` 形状、`MCData`、`MCPages`、`MCUI`） | 6 | 6 pass |
| B | 外壳契约（rail ≥13 项唯一 `data-page`、`#mc-top`、`#mc-equity/#mc-pnl/#mc-margin`、`#stats`、`#mc-main`、默认页 `.mc-panel` 数、section 契约） | 20 | 20 pass |
| C | 主视图渲染与切页（market 内容变化 `sig/len`、无报错） | 8 | 8 pass |
| D | 全量点击巡览（13 页 × 4：已切页/有 `.mc-panel`/容器非空/新增 JS 错误=0） | 52 | 52 pass |
| E | 设置/消息中心/存档三个模态（打开、自绘、Esc 关闭） | 8 | 8 pass |
| F | 交互健康度（0 新增 JS 错误、0 未捕获异常、0 控制台 error、0 原生 alert/confirm） | 5 | 5 pass |
| G | 交易台复测（默认标的 tradeable、三数字=preview、上限文案、确认框、真下单、持仓、乘数抽查） | 11 | 11 pass |
| H | 风控链路（推进 30 日、注入恶化、追保→横幅、强平） | 7 | 7 pass |
| I | 银行/保险/供应链（借款/还款、存款、投保、产业链扩张） | 4 | 4 pass |
| J | 设置/存档/持久化（设置写入、存档、刷新、导入导出、导出路径） | 8 | **7 pass / J6b fail** |

明细（每条断言的实测值）在 `D:\EndfieldMC\shot-ef\mc\last-run.json` 的 `checks`/`extra` 字段中；下面只摘关键证据。

### 3.1 交易台复测（captain 指定重点）
- 默认标的 `TLX.NEU`（tradeable，cap 杠杆 5×），最新价 41.20，买一/卖一 41.19/41.22。
- 抽样 qty=100、lev=2：UI = `名义 4,122.00 / 初始保证金 2,061.00 / 总支出 4,122.00`，`MC.trade.preview` = `4122 / 2061 / 4122` —— **完全一致**（G3/G4/G5）。
- 杠杆 7×（上限 5×）：无「2×（上限 1×）」类矛盾文案，凭证与提示均为「杠杆 5×（上限 5× · **已按上限**）」+「杠杆 7× 超过该标的上限，已按上限 5× 预估」（G6）。
- 确认框 `#dlg-cfm` 按 `S.settings.confirmOrder` 生效（G7）；真下单后 `positions=[{TLX.NEU, qty 10}]`、cash 99587.8（G8/G9）。
- 合约乘数抽查（G10）：`TLX.GLD` notion 36849.2 = 1842.46×2×**10**；`TLX.TB10` 9862 = 98.62×1×**100**；`TLX.FXNRV` 1010 = 1.01×1×**1000**；保证金 = notional/lev（G11，杠杆修好后一致）。
- 截图：`17-trade-ticket.png`、`18-trade-confirm.png`、`19-positions-after-order.png`。

### 3.2 主线链路
- 推进日：`step()` × 30 → day 31，`trend` 30，无异常（H1）。
- 追保：注入 `cash:-629.9 → equity:-180 / health:-10` 后开仓 → `risk.calls=[open, deadlineTick 45000, deficit 204.62]`，横幅出现「追加保证金 · 缺口 205 CR · 截止 D000 00:00」（H4–H6，见 4.2 观察 1）。
- 强平：再推一步 → `liquidations=1`、持仓 0（H7）。
- 银行：借款后 loans 0→1、cash 99587.8→104587.8；存款余额 103587.8（I1/I2）。保险：保单 0→1、cash 扣 80（I3）。供应链：`chain.energy` 产能 37429→38397（I4）。

### 3.3 外壳与 13 页
- rail 13 项唯一 `data-page`；顶栏 `#mc-equity = "100,000.00"`、`#stats = "D001"`；默认 overview 4 个 `.mc-panel`（卡片同时带 `mc-card mc-panel` 双类名，t6 已加别名）。
- 切到 `market`：`#mc-main` 签名 `1535809391→407105648`、长度 `9666→26237`，无报错（C6）。
- 13 页逐页点击：0 页空白（每页 ≥1 `.mc-panel` 且容器文本 >30 字符）、0 新增 JS 错误（D 组 52 项）。
- 三个模态（设置/消息中心/存档）均为自绘 `.mc-dlg`，无原生 alert/confirm，Esc 均可关（E 组 8 项）。

## 4. 问题清单（按 owner）

### P0（阻断打包）
无。

### P1（必须修）
> t7 时点快照。**t11 已修复；t13 复核转绿（见 §8.2），无 P0/P1 阻塞。**
**1. J6b — 刷新后存档槽位「消失」、读档按钮被禁用**（owner: **engine**，关联 ui）
- 现象：写入 slot1 后刷新页面，`MC.slots()` 返回 `{}`，存档面板 slot1 显示「空槽」且「读」按钮 `disabled`。数据其实还在 localStorage。
- 证据：J6b 实测 `{"mem":[],"ls":["mc.talos.0.1.0-exp.slot1"],"btn":true,"disabled":true}`；刷新前 `21-save-slots.png` 显示 slot1「D001 · 48,163 CR · 38.4KB」可读可删。
- 根因（已定位）：`app/js/engine.js:419-426` 的 `NS.slots()` 只遍历内存 `SLOTS`（`engine.js:330`），不扫描 `localStorage`；`readSlot()`（`engine.js:339-348`）虽有「懒读 localStorage」逻辑但 `slots()` 从不调用它。`app/js/ui.js:819` 用 `MC.slots()` 结果决定面板渲染，`ui.js:836-839` 据此置 `disabled`。
- 复现：`node test/mc-ui.js`（J6b）；人工：交易台下单 → 顶栏「存档」→ slot1「存」→ 刷新页面 → 再开存档。
- 期望：刷新后 `MC.slots()` 含 slot1（day/equity/bytes/sha256 齐全），「读」可点、点击可恢复到 D001/48,163。
- 建议：`slots()` 先扫 `localStorage` 中以 `slotKey('')` 为前缀的键（`mc.talos.<VERSION>.`），逐个 `readSlot`/`JSON.parse` 填充后再输出；保留版本/`sha256` 校验，损坏项标记而非抛错。

### P2（建议修 / 待确认，未确认缺陷前不改）
> t7 时点快照。**t12 已修 ①②③；t13 复核见 §8.2–8.3，仅为 P3 残余。**
1. **追保横幅截止时间显示「D000 00:00」**（owner: engine/ui，图 `20-risk-margin-call.png`，H6）：`deadlineTick=45000` 为绝对 tick（31 天+），格式化按「当日 tick」换算得出 D000。建议按 `clock.tick` 求 `day=floor(tick/1440)+1`、`hour` 取余。
2. **持有 1 个仓位时顶栏「保证金占用」仍显示 0.0%**（owner: engine/ui，图 `20-risk-margin-call.png`）：`H4` 注入后 `maint=18`、`used` 应非 0，疑似 `risk` 快照未在注入/下单路径刷新。
3. **交易台「预估凭证」卡左下多余竖线与「!」装饰**（owner: ui/art，图 `03-trade.png`）：视觉噪点，建议确认是刻意的「已校验」印章还是布局残留。
4. **消息中心未读口径待复核**（owner: ui/engine）：J2 实测打开前未读已为 0（`openmsg` 只开面板不调 `markRead`，`readall` 才调；见 `ui.js:948-951,970`），J2 的「未读增加」断言证明力弱，建议 engine 复核事件中心未读递增时机。
5. **`shot-ef/mc/00-load-no-boot.png` 为旧构建证据**（qr 自留说明）：t6 重写前的「引擎未装载」状态，当前构建已不复现；保留作 t6 修复留证，勿当作当前页面截图。

### 对 captain 三个专项问题的直接回答
- **`node test/mc-engine.test.js`**：PASS 176 / FAIL 0 ✅；`node --check app/js/*.js` 15 文件 0 失败 ✅。
- **`node test/mc-ui.js`**：136/137（≥105 且 13 页 0 空白 0 JS 错 ✅），唯一失败 J6b 见 P1。
- **`01-overview.png` 右侧红色小方块「1」**：**当前构建不存在**。新版截图卡片右上角只有灰色编号 tag（01/02/03/04…），对 `(1320..1380,200..250)`、`(1320..1380,605..655)` 两处做像素统计 `redPixels=0`（判定 R≥140 且 G≤110 且 B≤110）。该红色「1」来自 t6 重写前的旧构建（旧截图/旧 DOM），无需报 ui。

## 5. 截图索引（`D:\EndfieldMC\shot-ef\mc\`）

| 文件 | 内容 |
|---|---|
| `00-load-no-boot.png` | 旧构建「引擎未装载」证据（历史，非当前） |
| `01-overview.png` … `13-settings.png` | 13 页逐页（顺序同 arch §2：overview/market/trade/positions/risk/bank/insurance/supply/company/news/journal/rank/settings） |
| `14-modal-dlg-settings.png` | 设置模态 |
| `15-modal-dlg-msg.png` | 消息中心模态 |
| `16-modal-dlg-save.png` | 存档抽屉 |
| `17-trade-ticket.png` | 交易台 qty=10 时刻凭证 |
| `18-trade-confirm.png` | 下单确认框 |
| `19-positions-after-order.png` | 下单后持仓页 |
| `20-risk-margin-call.png` | 追保横幅 + 强平前权益曲线 |
| `21-save-slots.png` | 刷新前存档槽（slot1 可读） |

## 6. 复现

```
cd D:\EndfieldMC
node test/mc-engine.test.js      # PASS 176 / FAIL 0
node test/mc-ui.js               # 136/137；失败明细写 shot-ef/mc/last-run.json
```

`last-run.json` 结构：`{ startedAt, url, edge, node, checks:{pass,fail,skip}, pages, failures:[...], skips, errors, extra:{trade,risk,bank,insurance,supply,persist}, screenshots:[...] }`；退出码由 `node test/mc-ui.js` 进程本身返回（有失败即 1）。

## 7. 未覆盖 / 限制

- 仅桌面视口 1410×905；移动断点（≤900 rail 沉底、≤640）未纳入本轮浏览器断言（t3 已自测，建议 t8 打包后补一轮 860×1200）。
- 消息中心「未读点击单条已读 / 标签页切换」、设置「重开新局」的二次确认链路未做端到端点击（依赖 `mc-ui.js` J 组以外的交互，下一轮 t9 骨架可扩展）。
- 追保/强平由「注入 state 快照」触发（`MC.load`），未经历完整的宏观事件自然演化；数值口径以 engine 单测（183）为准。

---

## 8. v0.1.0-exp 终验（t13，2026-12-14 15:14）

### 8.1 命令与退出码

| # | 命令（`D:\EndfieldMC`） | 结果 |
|---|---|---|
| 1 | `node test/mc-engine.test.js` | **PASS 183 / FAIL 0 / ALL OK**，exit 0（含 N 组 7 条存档分槽新增，无回退） |
| 2 | `node --check app/js/*.js`（15 文件） | 0 失败，exit 0 |
| 3 | `node test/mc-ui.js` | **ALL OK 137 checks**，exit 0，31.1s |

### 8.2 关键复核（对照 t7 失败项与 P2）

- **J6b 转绿**：`{"mem":["slot1"],"ls":["mc.talos.0.1.0-exp.slot1"],"btn":true,"disabled":false}` —— 刷新后存档面板显示 slot1 且「读」可点；J5 走 UI 读档后 `day=1、equity=48,163` 保持。
- **追保时间格式**：H6 横幅「追加保证金 · 缺口 205 CR · **截止 D032 15:00**」（不再是 `D000 00:00`），见 `20-risk-margin-call.png`。
- **保证金占用**：持仓 1（TLX.NEU 10 股 lev2，`p.margin=206`）时顶栏 **0.2%**（`19-positions-after-order.png`）；权益被击穿（≤0）时显示「—」（20 图顶栏与 KPI），不再假 0.0%。
- **凭证装饰**：`03-trade.png` 左侧黄色语义条连续，无「竖线＋!」缺口，「已校验」红章保留。
- **13 页**：D14/D15 = 0 页空白 / 0 页 JS 错误；F3 无 404/5xx；F1/F2/F4/F5 全 0；三模态 Esc 可关（E 组 3/3）。
- **消息中心未读清零可持久化**：J2/J7 均 `unread=0`。补充 engine 级探针（node + 假 localStorage，与浏览器同一条代码路径）：推进 3 步后 `unread=4` → `markRead` 4 条 → `unread=0` → `save('slotU')` → `__clearSlotCache()` → `slots()=["slotU"]` → `load` 回到 `day=4` 且 `unread=0`（键 `mc.talos.0.1.0-exp.slotU`）。说明：day1 `newGame` 的 `news=[]`（只有 2 条 journal），未读在推进回合后出现，故 J2（day1 执行）属平凡通过，本条以探针为准。

### 8.3 已知问题（均为 P3 视觉/文案，不阻断打包；owner ui）

1. **未读角标 0 时仍显示红圆「0」**：`app/js/ui.js:571,576` 设置了 `hidden`，但作者样式 `.mc-badge-n{display:inline-flex}`（`app/css/mc-theme.css:1471-1485`）覆盖 UA `[hidden]{display:none}`，导致角标不隐藏；`01-overview.png` 顶栏可见「消息 0」。建议补 `.mc-badge-n[hidden]{display:none}`，`.mc-rail__badge` 同法自查。
2. **日变动负零**：`19-positions-after-order.png` 顶栏显示「-0 -0.0%」，建议格式化时 `Math.abs(x)<0.005?0:x`。
3. `00-load-no-boot.png` 仍为旧构建证据（非当前页面）。

### 8.4 截图与产物

`shot-ef/mc/` 共 22 张 + `last-run.json`：`01..13` 逐页、`14..16` 三模态、`17..21` 流程（17 凭证 / 18 确认框 / 19 下单后持仓 / 20 追保前 / 21 存档槽）。
`last-run.json`：`checks {pass:137,fail:0,skip:0}`、`errors` 全空、`startedAt 2026-12-14T07:14:08Z`、`screenshots 22`。

### 8.5 判定

**ALL GREEN / 无 P0/P1 阻塞 → 可进入打包。** t8 打包前可顺手修 8.3-1（CSS 一行）与 8.3-2（格式化一处），不修不影响发布。

---

## v0.2.0 终验（2026-12-14）

**验收员**：qa-v02（独立验收，与实现代理隔离）；**对象**：TALOS v0.2.0（应用/发布版本 `APP_VERSION=0.2.0`；存档命名空间 `VERSION=0.1.0-exp` 按设计保留以免旧档 `E_VERSION`）；**口径**：`docs/v0.2-guide.md` §1/§2 契约、`docs/v0.2-audit.md` 基线（v0.1.0-exp 183/137/30）；**轮次**：首轮验收发现 1×P1 + P2/P3 → 修复落地 → 本轮复验；**写入范围**：仅本报告、`test/` 日志与探针、`shot-ef/v02/qa-*`（本轮未改 `app/`、`desktop/`、`android/` 任何文件；本目录非 git，无 diff 可列）。

### 9.0 最终结论

**ALL GREEN（可打包）。** 首轮发现的 1×P1（engine：小时边界双边空簿补单锚点 0 → 卖档越界/盘口交叉、市价买单 `E_PRICE`）已由 engine 修复并经本轮复验关闭（首轮原始记录保留在 9.4，修复与证据见 9.5）；P2×1（ui：盘口首屏不显示买一/卖一与买盘）已修复；P3×3（应用版本显示/存档命名空间分离、`test/ui.html` 文案、engine 空簿回归缺口）已全部解决。终轮：engine **PASS 294 / FAIL 0**，UI **ALL OK 198 checks**，ui.html **30/30**；独立探针 `_qa_v02.js` **PASS 33 / FAIL 0**（exit 0）；P1 复现脚本 `_qa_v02_bookbug.js` 全部 `anomalies=0`（exit 0）；额外独立扫描 10 seed × 1440 分钟 `totalAnomalies=0`；22/23/24 首屏截图复核买一/卖一与买盘可见。**终态 P0/P1/P2 未决项 = 0。**

### 9.1 命令与退出码（终轮原文）

环境：Node `v24.22.3`（`D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`）；Edge `Edg/159.0.4402.55`（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`，headless）；已清 `ELECTRON_RUN_AS_NODE`；工作目录 `D:\EndfieldMC`。

| # | 命令 | 退出码 | 末尾原文 / 结果 |
|---|---|---|---|
| 1 | `node --check app/js/*.js`（16 文件） | **0** | `ok  ui.js` / `files=16 failures=0` / `CHECK_EXIT=0` |
| 2 | `node test/mc-engine.test.js` | **0** | `[perf] 1440 tick: run1=187ms run2=194ms best=187ms` / `PASS 294 / FAIL 0` / `ALL OK`（新增 T 组 6 条） |
| 3 | `node test/mc-ui.js` | **0** | `用时 46.8s · 截图 D:\EndfieldMC\shot-ef\mc` / `ALL OK 198 checks` |
| 4 | `msedge --headless=new --disable-gpu --allow-file-access-from-files --dump-dom --virtual-time-budget=30000 file:///D:/EndfieldMC/test/ui.html` | **0** | DOM 含 `<title>UI TEST 30/30 ALL PASS</title>`、`<h1>UI TEST · MARGIN CALL · TALOS 0.2.0</h1>`、`<span id="sum" class="good">UI TEST 30/30 · ALL PASS</span>`、`"pass": 30,`、`"fail": 0,`（domSize 34632B） |
| 5 | `node test/_qa_v02.js`（独立验收探针） | **0** | `PASS 33 / FAIL 0` / `ALL OK` |
| 6 | `node test/_qa_v02_bookbug.js`（P1 复现/回归） | **0** | `t=200 market snapshot anomalies: []` / `seed=7 tick 1..200 首次异常标的: {}` / `seed=1/2/3/7 t=1440 anomalies=0` |

说明：
- 命令 1 的 shell 注记：PowerShell 不展开 `app/js/*.js`，字面量传给 node 会 `Cannot find module ...\*.js`（exit 1，非产品问题）；本轮用 `Get-ChildItem app\js\*.js` 循环逐个 `node --check`，16 文件全部 `ok`：`app.js chart.js data.js engine.js events.js finance.js hash.js insurance.js market.js pages.js rng.js score.js supply.js terminal-fx.js trade.js ui.js`。
- 命令 3 `shot-ef/mc/last-run.json`：`checks {pass:198, fail:0, skip:0}`、`failures: []`、`errors: []`、`screenshots: 25`、`startedAt: 2026-12-14T14:20:37.543Z`、`url: http://127.0.0.1:8851/index.html`。
- 命令 4 的 DOM 抓取文件：`test/_qa_ui_dom.html`（34632B）。
- 命令 6 的脚本末行 `RESULT: …` 是首轮固定说明文案（脚本未随修复改动）；判定以实际输出 `anomalies=[]`、`首次异常标的: {}`、`anomalies=0` 与退出码 0 为准。
- 首轮（修复前）存档结果：engine 287/0、UI 195、ui.html 30/30、`_qa_v02.js` 31/2、`_qa_v02_bookbug.js` exit 1；见 9.4/9.5 记录。

### 9.2 294 / 198 / 30 详表摘要

**Engine `test/mc-engine.test.js`：PASS 294 / FAIL 0**（20 组 A–T；分组计数由执行期计数副本注入运行得到，SUM=294；首轮为 A–S 287）：

| 组 | 条数 | 覆盖 |
|---|---:|---|
| A 常量与数据 | 26 | CONST/数据冻结、合约口径 |
| B 开局与确定性 | 10 | 新局、种子确定性 |
| C RNG | 5 | 可复现随机源 |
| D 行情 | 9 | 行情报价 |
| E 交易 | 25 | 下单/成交/费用 |
| F 费用与税 | 12 | 手续费、印花税/利得税 |
| G 保证金与强平 | 16 | 保证金、强平 |
| H 计息/贷款/保险/供应链 | 18 | 银行/保险/供应链 |
| I 事件与宏观 | 12 | 事件、宏观 |
| J 评分 | 11 | 评级/排名 |
| K 存档 | 10 | 存档/读档/版本 |
| L 综合与日循环 | 8 | step/日循环 |
| M 契约补丁 | 15 | 契约回归（含 APP_VERSION=0.2.0 / VERSION=0.1.0-exp 分离，较首轮 +1） |
| N 存档分槽 | 7 | slots |
| O LOB 限价订单簿 | 37 | 盘口/限价/撮合 |
| P 交易驱动主体与 flow | 19 | 六类主体、flow |
| Q 分钟时钟 / K 线 / tape / step / 迁移 | 31 | tickMinute、K 线 5 周期、tape、旧档迁移 |
| R 追保 / 强平窗口（分钟口径） | 15 | 追保/强平分钟窗口 |
| S 确定性与性能基准 | 2 | 1440 tick 确定性 + 性能 `best=187ms ≤ 200ms` |
| T 盘口空簿补单回归（P1） | 6 | **新增**：空簿/单边空簿按 last/对侧锚定、不交叉、不越界（`priceBand`）、`placeMarket` 正常 |
| **合计** | **294** | **PASS 294 / FAIL 0 / ALL OK** |

**UI `test/mc-ui.js`：ALL OK 198 checks**（分组计数来自 `test/_qa_ui.log`，SUM=198；其中 A0 为静态服务预检；较首轮 +3）：

| 组 | 条数 | 覆盖 |
|---|---:|---|
| 预检 A0 | 1 | 静态服务 8851 可访问 index.html |
| A 页面加载 | 6 | readyState、MC、展示版本 0.2.0（A5 校验 `v/rail/dlg/eng/setSub/constApp=0.2.0`、存档命名空间 `mv=0.1.0-exp`） |
| B 外壳 | 20 | rail/顶栏/页面容器/terminal-fx 挂载点 |
| C 主视图 | 8 | 默认页/切市场页/hash |
| D 全量点击巡览 | 55 | 13 页可点/非空白/0 错误/逐页截图 |
| E 设置/消息中心 | 10 | 自绘模态 + Esc（设置模态标题显示 0.2.0） |
| F 全程错误 | 5 | 0 JS 错误/0 坏请求 |
| G 交易台 | 11 | 下单/凭证/确认 |
| H 推进 30 日 + 追保/强平 | 9 | 推进 30 日与强平注入 |
| I 银行/保险/供应链 | 5 | 三页契约 |
| J 设置/消息/存档往返 | 9 | 持久化往返 |
| K v0.2 行情/K线/盘口/逐笔/实时模式 | 59 | 含 K17b 行情盘口首屏可见性（`scrollTop 468, midVis true, asks 5, bids 6`）、K28b 交易台盘口首屏（`scrollTop 145, midVis true, asks 4, bids 5`）、K33b 实时刷新后保持滚动（`before 468 → after 444, midVis true, asks 7, bids 5`）；K54 13 页 `blank 0/errPages 0`；K55 无坏请求 |
| **合计** | **198** | **ALL OK 198 checks** |

**`test/ui.html` 静态契约**：Edge headless DOM = `UI TEST 30/30 · ALL PASS`（30/30），页头 `TALOS 0.2.0`。

### 9.3 独立不变量核对（终轮 `test/_qa_v02.js`，PASS 33 / FAIL 0，退出 0）

输出全文存档 `test/_qa_v02.log`（49 行）：

- **QA1 同种子确定性（200 分钟）**：3/3 通过。同 `seed=99` 两局市场快照完全一致（276760 chars）；整状态 JSON 逐字节一致（1019195 chars）；`seed=100` 快照不同（276760 vs 276683，确定性非常量）。
- **QA2 盘口不变量**：7/7 通过。`QA2.1 bad=0`；`QA2.2` 双边有盘口 24/24（首轮 23/24）；`QA2.3` 市价买 500 冲击后不交叉：TLX.NEU `filled=500 avg=41.29 bid/ask=41.13/41.3`、TLX.IDX `avg=1001.25 bid/ask=999.49/1001.4`、TLX.ARS `avg=215.31 bid/ask=214.3/215.36`；`QA2.4 bad=0`；`QA2.5` 限价买单入簿 `id=LTLX.NEU:67 bid/ask=41.19/41.22`。
- **QA3 `MC.step()` 日 +1 且 kline 1D 新增**：6/6 通过。`day 1→2, tick=1440`、1D 0→1（`t=0`）；二次 `day 2→3, tick=2880`、1D 1→2（`t=1440`）；1D 时间严格升序、OHLCV 自洽；`kline(1D,n=1)` 末根 `{"t":1440,"o":41.83,"c":42.44,"v":36492}`。
- **QA4 `tickMinute(1)` 返回 `{ok,ticks,tick}`**：4/4 通过。`{"ok":true,"ticks":1,"tick":1,"day":1}`，与 `S.clock` 同步；`tickMinute(3)` → `{ok:true,ticks:3,tick:4}`；自有键含 `ok,code,ticks,tick,day,margin,dayEnd`。
- **QA5 旧存档（v0.1 形状：无 lob/kline/tape/flow/agents/agentBook）可 load**：8/8 通过。`load` 成功 `code=OK day=1 tick=30`；自动补齐新字段；kline 各周期为空数组（旧档无历史 bar）；旧未成交限价单 40.69 迁入 LOB 并回填 `bookId=qa-legacy-open` 且不重不漏；迁移后 `tickMinute(5)` 正常推进 tick 30→35；重复迁移幂等（旧挂单仍 1 笔）；未知版本头（`0.0.0-unknown`）返回 `E_VERSION`（`VERSION=0.1.0-exp` 按设计保持存档命名空间不变）。
- **QA6 `MC.slots()` 仍能读 localStorage**：5/5 通过。`save` 写入键 `mc.talos.0.1.0-exp.qaSlot`；清内存缓存后 `slots()` 从 localStorage 读回（day=1 tick=15 equity=100000 bytes=238325 `version:"0.1.0-exp"`）；`load("qaSlot")` 恢复 day=1/tick=15/cash=12345.67；`deleteSlot` 后 slots 与 localStorage 均不可见；测试键已清理。

额外独立扫描（本轮，纯 node 内存探针，不写产品代码）：
- seed=1..10 各推进 1440 分钟，24 标的盘口（60 档）检查交叉/越界（`bestAsk < last*0.5`、`bestBid > last*1.5`）：`seeds=10 ticks=1440/seed totalAnomalies=0 badSeeds=0`。
- 版本元组：`VERSION=0.1.0-exp APP_VERSION=0.2.0 CONST.VERSION=0.1.0-exp CONST.APP_VERSION=0.2.0`。

### 9.4 首轮 P1 记录（已修复；保留原始证据）

**首轮（修复前）判定：1×P1，归属 engine，阻塞打包。** 以下为历史记录，不是当前状态；修复证据见 9.5。

- **首轮位置**：`app/js/market.js:1500-1503`（小时边界调用 `purgeOutOfBand` + `replenishLiquidity`）→ `replenishLiquidity`（首轮 `market.js:1417-1452`）中：
  `var b = arr.length ? arr[arr.length - 1].px : 0;`
  `var px = side === 'buy' ? roundTick(b - step, tick) : roundTick(b + step, tick);`
  卖侧仅在 `lob.bids.length > 0` 时防 `px <= lob.bids[0].px`（1445-1446）；**双边空簿**时卖侧 `b=0 → px=0+step` 起档，生成 `step, 2*step, …` 30 档；买侧因 `0-step<0` 直接 `break`。QNT `step = round2(last*0.0002) = 8.57`。
- **首轮触发条件**：`market.js:1469` `var hourBoundary = ((tick - 1) % 60 === 0);`；seed=7 在 t=180 时 QNT 双边均空（raw bids=0、asks=0），t=181 命中边界 → 卖侧从 0 起档（正常推进可达，非畸形输入）。
- **首轮复现输出原文（`test/_qa_v02_bookbug.js`，seed=7）**：

```
t=180 QNT raw bids=0 asks=0 | quote bid/ask/last=42854.73/42854.75/42854.74
t=181 QNT raw bids=0 asks=31 bestAsk=8.57 worstAsk=43122.11 | quote bid/ask/last=42864.02/42864.03/42864.03
        raw asks[0..3]=[{"px":8.57,"qty":13,"owners":["book"]},{"px":17.14,"qty":13,"owners":["book"]},{"px":25.71,"qty":13,"owners":["book"]},{"px":34.28,"qty":13,"owners":["book"]}]
t=200 QNT raw bids=1 bestBid=42676.69 asks=31 bestAsk=8.57 worstAsk=42918.59 | quote bid/ask/last=42676.69/42676.7/42692.25
t=200 MC.market.book QNT: bestBid=42676.69 bestAsk=8.57 spread=-42668.12 mid=21342.63 ask levels=31 bid levels=1
t=200 MC.order QNT market BUY 1: ok=false code=E_PRICE reason=盘口无深度 filled=0
t=200 MC.order QNT market SELL 1: ok=true code=OK avg=42676.69 filled=1
t=200 market snapshot anomalies: ["TLX.QNT bid=42676.69 ask=8.57 last=42676.69 [cross] [lowAsk]"]
seed=7 tick 1..200 首次异常标的: {"TLX.QNT":{"tick":181,...}}
== B. 其他种子整日 1440 分钟扫描（t=1440） ==
seed=1 t=1440 anomalies=1 :: TLX.QNT bid=0 ask=8.16 last=40201.01 [lowAsk]
seed=2 t=1440 anomalies=0
seed=3 t=1440 anomalies=1 :: TLX.VOL bid=0 ask=0.02 last=102.74 [lowAsk]
seed=7 t=1440 anomalies=1 :: TLX.TB02 bid=0 ask=0.02 last=101.29 [lowAsk]
```

  首轮退出码 **1**。
- **首轮机理链**：`matchBook`（`market.js:798-827`）从 `opp[0]`（8.57）开始撮合，811 行 `if (px > band.hi + 1e-9 || px < band.lo - 1e-9) break;` 因 8.57 低于 `priceBand` 下沿立即 break → 整本卖盘不可买；`trade.js:439-465`（441 调 `M().placeMarket`）无成交则订单置 `cancelled`、`reason='盘口无深度'` 并返回 `E_PRICE`；`syncQuote` 兜底（首轮 `market.js:1513-1527`）与 `MC.market.book` 不一致（报价头 42864.03 vs 盘口 8.57）。
- **首轮独立探针**：`_qa_v02.js` PASS 31 / FAIL 2，失败为 QA2.1/QA2.4（`TLX.QNT:t200:crossed 42676.69/8.57`）。首轮 P2/P3：盘口首屏只显示最高卖档（ui）；版本标签 `0.1.0-exp` 与 0.2.0 未对齐；`test/ui.html` 文案 `0.1.0-exp`；engine 缺空簿回归测试。

### 9.5 修复内容与复验证据（P1/P2/P3 关闭）

**P1（engine）修复**
- `app/js/market.js:546-554` 新增 `function refPrice(inst)`：有效参考价 `last` 优先，回退 `anchor / prevClose / hourRef`，最后 `priceTick`。
- `app/js/market.js:1439-1501` `replenishLiquidity`：按 `priceBand(inst)` 取 `lo/hi` 并以 `refPrice(inst)` 夹取；空侧锚定 `anchor = (anchored && oppBest > 0) ? oppBest : ref`，空簿/单边空簿从 `anchor ± step` 起档（越界回退 `anchor ± tick`），逐档校验 `px` 在价格带内且不与 `oppTop` 交叉，`guard < 200`；仅补带内档位。`app/js/market.js:1549-1553` 小时边界仍在 `replenishLiquidity`；`app/js/market.js:1563` 新增每 tick 空侧即补：`if (!lob.bids.length || !lob.asks.length) replenishLiquidity(S, inst);`。
- `app/js/market.js:556-582` `syncQuote` 与内联热路径（`1564-1586`）统一以 `refPrice(inst)` 为同源兜底：超出 `[lo, hi]` 的盘口档视为无报价，空侧用 `last ± tick` 合成并保证 `bb < ba`；不再出现报价与盘口不同源。
- `app/js/engine.js:81-86`：新增 `CONST.APP_VERSION = '0.2.0'` 与 `MC.APP_VERSION = '0.2.0'`，`VERSION` 继续 `'0.1.0-exp'` 作为存档命名空间（注释明确禁止分叉）；`test/mc-engine.test.js` 新增 T 组 6 条空簿回归（`[T. 盘口空簿补单回归（P1）]`），总 294/0。
- **终轮复验输出原文（`test/_qa_v02_bookbug.js`，exit 0）**：

```
t=180 QNT raw bids=22 bestBid=43274.46 asks=26 bestAsk=43393.3 worstAsk=43605.91 | quote bid/ask/last=43274.46/43393.3/43274.46
t=181 QNT raw bids=27 bestBid=43249.02 asks=23 bestAsk=43453.24 worstAsk=43640.51 | quote bid/ask/last=43249.02/43453.24/43257.5
t=200 QNT raw bids=12 bestBid=42279.6 asks=19 bestAsk=42370.52 worstAsk=43767.11 | quote bid/ask/last=42279.6/42370.52/42279.6
t=200 MC.market.book QNT: bestBid=42279.6 bestAsk=42370.52 spread=90.92 mid=42325.06 ask levels=19 bid levels=12
t=200 MC.order QNT market BUY 1: ok=true code=OK reason= filled=1
t=200 MC.order QNT market SELL 1: ok=true code=OK avg=42279.6 filled=1
t=200 market snapshot anomalies: []
seed=7 tick 1..200 首次异常标的: {}
== B. 其他种子整日 1440 分钟扫描（t=1440） ==
seed=1 t=1440 anomalies=0
seed=2 t=1440 anomalies=0
seed=3 t=1440 anomalies=0
seed=7 t=1440 anomalies=0
```

  对照首轮：t=181 从 `bestAsk=8.57`/`bestBid=0` 变为 `bestBid=43249.02 < bestAsk=43453.24`；t=200 `MC.order` 市价买由 `ok=false code=E_PRICE` 变为 `ok=true code=OK filled=1`；`_qa_v02.js` QA2.1/QA2.4 `bad=0`、QA2.2 24/24；额外 10 seed × 1440 扫描 `totalAnomalies=0`。**P1 关闭。**

**P2（ui）修复：盘口首屏可见买一/卖一 + 买盘**
- `app/js/pages.js:348-415` 新增 `BOOK_VIEW` / `bookView(id)` / `bookBodyOf(id)` / `armBookScroll` / `centerBook`：首次渲染及用户未手动滚动时，把 `.mc-book__mid` 滚到盘口容器在视口可见部分的中央，并吸附到最近档位行上边界（偏差 ≤17px）；`scroll` 事件中若 `scrollTop` 仍等于自动目标则不算用户滚动，用户一旦手动滚动则记住 `st.pos` 并在重渲染时保留；调用点 `pages.js:639`（行情盘口）与 `pages.js:822`（交易台盘口）。
- 截图复核（终轮 `shot-ef/mc`，1410×905）：
  - `22-kline.png`：盘口首屏含卖档 `41.87/41.77/41.65/41.14/40.90`、中行「买一 40.66 / 卖一 40.90」、买档 `40.66/40.64/39.13/39.12/39.11/39.10`（≥3 档买盘）；报价行与中行一致（买一 40.66/卖一 40.90/价差 0.24）。2× 放大证据见 `shot-ef/v02/qa-crop-22-book.png`。
  - `23-book.png`：紧凑 10 档/边首屏含卖档 `41.77/41.65/41.14/40.90`、中行「买一 40.66 / 卖一 40.90」、买档 `40.66/40.64/39.13/39.12/39.11`；表头买一/卖一 40.66/40.90 点差 0.24；凭证「等待校验」。
  - `24-live.png`：实时开启（LIVE + toast），首屏卖档 `42.39/42.14/41.87/41.77/41.65/41.57`、中行「买一 39.10 / 卖一 41.57」、买档 `39.10/39.09/39.08/39.07`；tape 出现 09:03 行；K 线更新。
  - 附：`02-market.png` 首屏为卖档 `41.26→41.22` + 中行「买一 41.19 / 卖一 41.22」+ 买档 `41.19→41.14`；`03-trade.png` 首屏为卖档 `41.25→41.22` + 中行「买一 41.19 / 卖一 41.22」+ 买档 `41.19→41.15`。两图与 22/23/24 左下角应用版本均已显示 `0.2.0`。
  - `mc-ui` 自动断言：K17b `scrollTop 468 · midVis true · asks 5 · bids 6`；K28b `scrollTop 145 · midVis true · asks 4 · bids 5`；K33b 实时刷新后 `before 468 → after 444 · midVis true · asks 7 · bids 5`。**P2 关闭。**

**P3 关闭**
1. **版本/命名空间分离**：`app/js/ui.js:205-220` 展示版本改取 `MC.CONST.APP_VERSION`/`MC.APP_VERSION`（回退 `0.2.0`），左下/设置/关于统一 0.2.0（A5：`v/rail/dlg/eng/setSub/constApp=0.2.0`、存档 `mv=0.1.0-exp`；DOM `<h1>…TALOS 0.2.0</h1>`）；`VERSION` 保持 `0.1.0-exp` 作存档键前缀，旧 v0.1 形状存档 QA5 8/8 可 load，无需破坏性迁移。打包侧记录：发布版本 0.2.0，存档命名空间仍 0.1.0-exp（设计如此，勿分叉）。
2. **`test/ui.html` 文案**：页头/标题改 `TALOS 0.2.0`（DOM 已核），静态契约仍 `UI TEST 30/30 · ALL PASS`。
3. **engine 回归缺口**：`test/mc-engine.test.js` 新增 T 组 6 条（盘口空簿补单回归），引擎总数 287 → 294 全绿；独立 `_qa_v02_bookbug.js` 同时纳入复验。**P3 关闭。**

**终轮未发现新增产品缺陷。**

### 9.6 视觉抽查（终轮复核，均 1410×905）

| 截图（终轮重拍 `shot-ef/mc/`） | 内容核对 |
|---|---|
| `02-market.png` | D001 09:00 行情页：K 线空态有文案「暂无行情·推进一分钟生成」；盘口首屏卖档 41.26→41.22 + 中行「买一 41.19 / 卖一 41.22」+ 买档 41.19→41.14（含深度条/数量/累计）；tape 空态有文案；左下版本 `0.2.0`；无错位/空框。 |
| `22-kline.png` | D032 09:00：1M K 线蜡烛（红涨绿跌）+ MA5/10/20（40.82/40.83/40.83）+ 成交量柱 + O/H/L/C/V 图例（O 40.96 H 40.96 L 40.96 C 40.96 V 0）；盘口首屏卖档 41.87→40.90 + 中行「买一 40.66 / 卖一 40.90」+ 买档 40.66→39.10（≥3 档）；tape 30 行（红买绿卖）；版本 `0.2.0`。 |
| `23-book.png` | 交易页：K 线副图 + 紧凑盘口 10 档/边首屏卖档 41.77→40.90 + 中行 买一 40.66/卖一 40.90 + 买档 40.66→39.11；表头买一/卖一 40.66/40.90、点差 0.24；限价 42.62 由盘口点选；凭证「等待校验」；版本 `0.2.0`。 |
| `24-live.png` | LIVE + toast「实时模式 开 · 每 300ms 推进 1 分钟」；D032 09:03；买一 39.10/卖一 41.57 价差 2.47；盘口首屏卖档 42.39→41.57 + 中行 + 买档 39.10→39.07；K 线更新；tape 有 09:03 行；版本 `0.2.0`。 |
| `03-trade.png` | D001 初态交易页：K 线空态有文案；盘口首屏卖档 41.25→41.22 + 中行「买一 41.19 / 卖一 41.22」+ 买档 41.19→41.15；凭证「已校验」；版本 `0.2.0`。 |
| `shot-ef/v02/01-overview-dark.png` | 暗色总览（首轮 art 基线，未重拍）：KPI/曲线/持仓/要闻空态均有文案，无空框错位，可读。 |
| `shot-ef/v02/03-overview-light.png` | 亮色主题（首轮 art 基线，未重拍）：`html[data-theme=light]` 对比可读、与暗色同构；亮色可用。注：两张 art 基线图左下版本仍为旧 `0.1.0-EXP`，终轮产品界面版本以 `shot-ef/mc/22/23/24/02/03` 的 `0.2.0` 为准。 |

视觉结论：K 线蜡烛+MA+成交量在；盘口档位/深度条在；tape 有行；亮色主题可用；涨红跌绿一致（`app/js/chart.js:189-191,317,327-328`、`app/css/mc-app.css:284-287` 规则未变，截图与代码一致）；无错位/重叠/空框；22/23/24 首屏买一/卖一与 ≥3 档买盘可见（P2 已修复）。说明：22/23/24 图顶栏净值 `-172.54 / 日变动 -47,940 -100.4%` 来自 `mc-ui.js` H 组追保/强平注入快照（测试用例状态），非产品正常路径异常，不作为缺陷。截图清单：`shot-ef/mc/` 25 张（`01..24` + 00 历史证据；`last-run.json` 记录 screenshots=25）；本轮新增/更新：22/23/24（及 02/03）重拍，`shot-ef/v02/qa-crop-22-book.png`（首屏盘口 2× 放大证据）。

### 9.7 问题清单（终态）

**P0（不可用/崩）**：无。13 页巡览 0 空白页 / 0 JS 错误（K54 `{"pages":13,"blank":0,"errPages":0}`），K55 `httpBad:[], netFails:[]`。

**P1（核心功能）**：**无未决**。首轮 1 项（engine `replenishLiquidity` 空簿补单锚点 0）已修复并复验关闭（9.4 记录、9.5 证据；T 组回归 + `_qa_v02_bookbug.js` exit 0 + `_qa_v02.js` QA2 全绿 + 10 seed 扫描 0 异常）。

**P2（视觉/体验）**：**无未决**。首轮 1 项（ui 盘口首屏只显示最高卖档）已由 `pages.js` `centerBook` 修复，22/23/24/02/03 截图与 K17b/K28b/K33b 断言关闭（9.5）。

**P3（毛刺/维护）**：**无未决**。1) 版本展示/存档命名空间已分离（APP_VERSION 0.2.0 vs VERSION 0.1.0-exp，A5 与旧档 QA5 通过）；2) `test/ui.html` 文案已 0.2.0；3) engine 空簿回归 T 组 6 条已补。
- 备注（非缺陷）：`test/_qa_v02_bookbug.js` 末尾 `RESULT:` 为固定说明文字，修复后输出未更新该行，判定看 `anomalies` 与退出码；`shot-ef/v02/01-overview-dark.png`、`03-overview-light.png` 为未重拍的 art 基线（版本标签以 `shot-ef/mc` 终轮截图为准）；`MIGRATIONS=[]` 仍为空（因 `VERSION` 未升，当前无迁移需求；未来若更改存档命名空间须补迁移，勿分叉 `VERSION`）。

### 9.8 最终判定

**ALL GREEN（可打包）。** 终轮证据链：`node --check` 16/16；engine **PASS 294 / FAIL 0**；UI **ALL OK 198 checks**（46.8s，198/0/0，25 张截图，0 失败/0 错误）；ui.html **30/30**；独立探针 `_qa_v02.js` **PASS 33 / FAIL 0**；`_qa_v02_bookbug.js` exit 0（all anomalies=0）；额外 10 seed × 1440 分钟扫描 0 异常；22/23/24 首屏截图买一/卖一与 ≥3 档买盘可见。首轮 P1 记录保留在 9.4，修复证据在 9.5。无未决 P0/P1/P2/P3 项。
