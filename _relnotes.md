## MARGIN CALL · TALOS v0.2.0 — 微结构引擎 + 实时 K 线 + 完整订单簿

### 本版要点
- **真实 LOB**：价格-时间优先限价订单簿、市价穿档按量加权、60 档聚合、自挂单标记
- **交易驱动主体**：做市 / 信息 / 动量 / 逆向 / 噪音 / 机构 6 类，订单进同一订单簿
- **分钟时钟**：全局 tick=分钟，MC.tickMinute(n)；MC.step() 保留推进一日（1440 分钟 + 日终结算）
- **OHLCV K 线 + tape**：1m/5m/15m/1h/1D，cap 240；逐笔 200 条
- **MCChart 实时 K 线**：蜡烛 + MA5/10/20 + 成交量 + 十字线；60 档盘口梯子 + 深度图 + tape；实时开关（300ms 推 1 分钟，默认关）
- **终末地 Design System v2**：信号黄 #FFFA00、亮/暗主题、字体字阶、动效 token、纹理预算
- 引擎单测 294 项全绿（1440 tick ≈ 187ms）；浏览器全流程 198 项；静态页 30 项

### 下载
- BAKER-TALOS-0.2.0.apk（Android，WebView 离线）
- TalosTerminal-Setup-0.2.0.exe（Windows 安装版，未签名）
- TalosTerminal-Portable-0.2.0.exe（Windows 便携）
- SHA256-0.2.0.txt

机制学习自 MarginCall（反编译笔记见 docs/mc-extract.md），代码与美术均为 TALOS 自制；美术风格参考《明日方舟：终末地》社区设计规范，非官方、非商业。
