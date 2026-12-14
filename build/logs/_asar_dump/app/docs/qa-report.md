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

