/* MARGIN CALL · TALOS — 世界观数据表（无 DOM 依赖，可被 node 直接 require 测试）
 * 版本 0.1.0-exp；唯一数据源 window.MCData / module.exports；末尾 deepFreeze。
 * 纪律：纯数据无逻辑、UTF-8、2 空格缩进、单引号、中文文案只在本文件。
 * 契约：docs/endfield-arch.md §6（5 国 / 24 标的 / 12 公司 / 61 事件 / 13 产品 / 3 链 / 8 保单）。
 * v0.2.0 增补：MCData.micro（微结构默认参数）、instrument.tickSize/bookLevels、event.flow（见 docs/content-notes.md §v0.2 数据契约）。
 * 兼容层：事件除 arch §6.5 字段外，另带 engine 已实现读法的镜像字段 ——
 *   scope（对象：type/target/countryId/companyId/sym）+ scopeKind（arch 原字符串）、
 *   impact{key,direction}（供 findTpl）、range{lo,hi}（供 {x} 取值）、pickWeight（正数抽样权重）。
 */
(function (root) {
  'use strict';

  /* ---------- §6.2 全局枚举（唯一真源，engine/ui 都从这里取） ---------- */
  var enums = {
    KIND: ['stock', 'commodity', 'crypto', 'bond', 'fx', 'index', 'future'],
    SECTOR: ['energy', 'industrial', 'materials', 'tech', 'finance', 'consumer',
      'health', 'logistics', 'agri', 'defense', 'utility'],
    EVENT_KIND: ['macro', 'company', 'rumor', 'market', 'regulation', 'supply'],
    SOURCE: ['wire', 'internal', 'dark', 'filing'],
    IMPACT_KEY: ['rate', 'inflation', 'employment', 'gdp'],
    UNIT_TYPE: ['plant', 'mine', 'farm', 'fab', 'store'],
    INS_KIND: ['health', 'property'],
    CHAIN_TIER: [1, 2, 3]
  };

  /* ---------- 顶层：meta ---------- */
  var meta = {
    title: 'MARGIN CALL · TALOS',
    tagline: '塔卫二 · 泰洛斯交易所 · 2033 年开市',
    startCash: 100000,
    seed: 20261214,
    startYear: 2033,
    exchange: { id: 'TLX', name: '泰洛斯交易所', tz: 'UTC+8', open: '09:00', close: '15:00' },
    prologue: '天灾退去后的第三年，塔卫二的城邦用源石与赤金重新丈量信用。' +
      '你在泰洛斯交易所开户，账户里只有十万协约国币，和一张迟早会被追缴的保证金单。'
  };

  /* ---------- §6.3 国家 / 城邦（5 条；fxRate = 1 单位本币兑 CRD） ---------- */
  var countries = [
    {
      id: 'NRV', name: '诺维尔联邦', code: 'NVD', currency: 'NVD',
      population: 250000000, gdpPerCapita: 80000, growth: 2.4, inflation: 2.4,
      target: 2.0, unemployment: 4.1, policyRate: 4.50, debtAnchor: 0.63, fxRate: 1.00,
      risk: 24,
      banks: { car: 0.12, leverageRatio: 0.08, deposits: 0, loans: 0, status: 'well', ownerSpreadPp: 0, levyPerYear: 0.0005 }
    },
    {
      id: 'CON', name: '协约国', code: 'CRD', currency: 'CRD',
      population: 1140000000, gdpPerCapita: 13000, growth: 4.2, inflation: 1.8,
      target: 2.0, unemployment: 5.2, policyRate: 3.00, debtAnchor: 0.10, fxRate: 6.80,
      risk: 38,
      banks: { car: 0.12, leverageRatio: 0.08, deposits: 0, loans: 0, status: 'well', ownerSpreadPp: 0, levyPerYear: 0.0005 }
    },
    {
      id: 'TKR', name: '泰克罗', code: 'TKR', currency: 'TKR',
      population: 123000000, gdpPerCapita: 34000, growth: 0.8, inflation: 1.2,
      target: 2.0, unemployment: 2.6, policyRate: 0.50, debtAnchor: 0.65, fxRate: 132.0,
      risk: 46,
      banks: { car: 0.12, leverageRatio: 0.08, deposits: 0, loans: 0, status: 'well', ownerSpreadPp: 0, levyPerYear: 0.0005 }
    },
    {
      id: 'VLT', name: '瓦尔特', code: 'VLT', currency: 'VLT',
      population: 57000000, gdpPerCapita: 50000, growth: 1.6, inflation: 3.1,
      target: 2.0, unemployment: 4.8, policyRate: 5.00, debtAnchor: 0.31, fxRate: 0.79,
      risk: 58,
      banks: { car: 0.12, leverageRatio: 0.08, deposits: 0, loans: 0, status: 'well', ownerSpreadPp: 0, levyPerYear: 0.0005 }
    },
    {
      id: 'ERP', name: '欧罗巴', code: 'ERP', currency: 'EUR',
      population: 730000000, gdpPerCapita: 42000, growth: 1.4, inflation: 2.2,
      target: 2.0, unemployment: 6.1, policyRate: 3.75, debtAnchor: 0.57, fxRate: 0.92,
      risk: 31,
      banks: { car: 0.12, leverageRatio: 0.08, deposits: 0, loans: 0, status: 'well', ownerSpreadPp: 0, levyPerYear: 0.0005 }
    }
  ];

  /* ---------- §6.4 标的（24 条：stock 12 / commodity 4 / crypto 2 / bond 2 / fx 2 / index 2） ----------
   * 统一以 CRD 报价（协约国币为交易所记账本位）。contract 供 UI 展示合约乘数/保证金率/到期。
   */
  var spot = { multiplier: 1, marginRate: 0.20, maturity: null };

  var instruments = [
    /* ===== stock 12（与 12 家公司 1:1） ===== */
    {
      id: 'ins.neu', sym: 'TLX.NEU', name: '北陆联合', kind: 'stock', countryId: 'CON', currency: 'CRD',
      sector: 'industrial', companyId: 'cmp_neu', anchor: 41.20, vol: 0.34, beta: 1.10,
      depth: 12000, lot: 1, spreadBps: 7, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 1.30,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '协约国最大的轨道与运输装置厂商，承接终末地工业的代工订单。'
    },
    {
      id: 'ins.hbc', sym: 'TLX.HBC', name: '瀚海重工', kind: 'stock', countryId: 'CON', currency: 'CRD',
      sector: 'industrial', companyId: 'cmp_hbc', anchor: 18.60, vol: 0.31, beta: 1.05,
      depth: 8000, lot: 1, spreadBps: 8, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.55,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '瀚海重工建造的港口吊臂，撑起协约国八成的远洋装卸。'
    },
    {
      id: 'ins.tbk', sym: 'TLX.TBK', name: '泰伯克能源', kind: 'stock', countryId: 'TKR', currency: 'CRD',
      sector: 'energy', companyId: 'cmp_tbk', anchor: 76.40, vol: 0.27, beta: 0.72,
      depth: 9000, lot: 1, spreadBps: 6, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 1.90,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '泰克罗的源石燃煤电厂与输电网络，天灾季仍能维持供电。'
    },
    {
      id: 'ins.ars', sym: 'TLX.ARS', name: '弧光半导体', kind: 'stock', countryId: 'NRV', currency: 'CRD',
      sector: 'tech', companyId: 'cmp_ars', anchor: 214.50, vol: 0.46, beta: 1.38,
      depth: 6000, lot: 1, spreadBps: 9, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '战术装置的核心制程供应商，罗德岛驻留使团的长期采购方。'
    },
    {
      id: 'ins.mrc', sym: 'TLX.MRC', name: '墨丘利商贸', kind: 'stock', countryId: 'VLT', currency: 'CRD',
      sector: 'consumer', companyId: 'cmp_mrc', anchor: 33.80, vol: 0.30, beta: 0.95,
      depth: 7000, lot: 1, spreadBps: 8, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.90,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '从龙门商行起家的跨城邦贸易行，握有三条内海航线。'
    },
    {
      id: 'ins.rtl', sym: 'TLX.RTL', name: '星环零售', kind: 'stock', countryId: 'ERP', currency: 'CRD',
      sector: 'consumer', companyId: 'cmp_rtl', anchor: 12.40, vol: 0.28, beta: 0.84,
      depth: 11000, lot: 1, spreadBps: 10, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.18,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '欧罗巴的配给连锁，把药品与粮谷送进每一座定居点。'
    },
    {
      id: 'ins.vlk', sym: 'TLX.VLK', name: '瓦尔基里军工', kind: 'stock', countryId: 'VLT', currency: 'CRD',
      sector: 'defense', companyId: 'cmp_vlk', anchor: 58.90, vol: 0.33, beta: 0.65,
      depth: 4500, lot: 1, spreadBps: 12, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 1.10,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '瓦尔特边防的装备承包商，订单随边境摩擦起伏。'
    },
    {
      id: 'ins.hlx', sym: 'TLX.HLX', name: '海兰信药', kind: 'stock', countryId: 'ERP', currency: 'CRD',
      sector: 'health', companyId: 'cmp_hlx', anchor: 95.30, vol: 0.26, beta: 0.78,
      depth: 5200, lot: 1, spreadBps: 7, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 1.40,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '抗源石病药剂的头部厂商，与罗德岛共用临床试验网。'
    },
    {
      id: 'ins.aur', sym: 'TLX.AUR', name: '赤金矿业', kind: 'stock', countryId: 'TKR', currency: 'CRD',
      sector: 'materials', companyId: 'cmp_aur', anchor: 27.60, vol: 0.41, beta: 1.22,
      depth: 10000, lot: 1, spreadBps: 6, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.75,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '泰克罗赤金矿脉的主要开采方，储量决定半个交易所的定价。'
    },
    {
      id: 'ins.ocn', sym: 'TLX.OCN', name: '远洋航运', kind: 'stock', countryId: 'CON', currency: 'CRD',
      sector: 'logistics', companyId: 'cmp_ocn', anchor: 21.15, vol: 0.36, beta: 1.18,
      depth: 6500, lot: 1, spreadBps: 9, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.42,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '远洋航运的冷链船队，天灾封锁航线时运价翻倍。'
    },
    {
      id: 'ins.pwr', sym: 'TLX.PWR', name: '曦光电力', kind: 'stock', countryId: 'NRV', currency: 'CRD',
      sector: 'utility', companyId: 'cmp_pwr', anchor: 46.70, vol: 0.23, beta: 0.58,
      depth: 9500, lot: 1, spreadBps: 5, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 0.95,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '诺维尔的电网与储能，承接终末地工业的离网供电改造。'
    },
    {
      id: 'ins.fnb', sym: 'TLX.FNB', name: '联邦清算', kind: 'stock', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: 'cmp_fnb', anchor: 62.30, vol: 0.24, beta: 1.02,
      depth: 7500, lot: 1, spreadBps: 6, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0001, unit: '股',
      tradeable: true, driftBias: 0.0, dividend: 1.90,
      contract: { multiplier: 1, marginRate: 0.20, maturity: null },
      desc: '诺维尔的清算与托管行，泰洛斯交易所的主要结算方。'
    },

    /* ===== commodity 4 ===== */
    {
      id: 'ins.gld', sym: 'TLX.GLD', name: '赤金', kind: 'commodity', countryId: 'TKR', currency: 'CRD',
      sector: 'materials', companyId: null, anchor: 1842.00, vol: 0.22, beta: 0.35,
      depth: 4500, lot: 1, spreadBps: 5, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0008, borrowRate: 0.0002, unit: '盎司',
      tradeable: true, driftBias: 0.01, dividend: 0,
      contract: { multiplier: 10, marginRate: 0.12, maturity: null },
      desc: '赤金以盎司计价，是各城邦共同承认的硬通货。'
    },
    {
      id: 'ins.enr', sym: 'TLX.ENR', name: '源石燃煤', kind: 'commodity', countryId: 'TKR', currency: 'CRD',
      sector: 'energy', companyId: null, anchor: 128.40, vol: 0.38, beta: 0.55,
      depth: 6000, lot: 1, spreadBps: 7, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0008, borrowRate: 0.0002, unit: '吨',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 10, marginRate: 0.12, maturity: null },
      desc: '源石燃煤，泰克罗矿区的动力基础，天灾季涨得最快。'
    },
    {
      id: 'ins.grn', sym: 'TLX.GRN', name: '粮谷', kind: 'commodity', countryId: 'CON', currency: 'CRD',
      sector: 'agri', companyId: null, anchor: 386.50, vol: 0.26, beta: 0.30,
      depth: 9000, lot: 1, spreadBps: 6, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0008, borrowRate: 0.0002, unit: '吨',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 10, marginRate: 0.12, maturity: null },
      desc: '定居点粮谷，天灾季的价格风向标。'
    },
    {
      id: 'ins.aly', sym: 'TLX.ALY', name: '合金', kind: 'commodity', countryId: 'CON', currency: 'CRD',
      sector: 'materials', companyId: null, anchor: 2760.00, vol: 0.30, beta: 0.62,
      depth: 3500, lot: 1, spreadBps: 8, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0008, borrowRate: 0.0002, unit: '吨',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 10, marginRate: 0.12, maturity: null },
      desc: '源石冶炼出的高强度合金，装置与轨道共用同一批料。'
    },

    /* ===== crypto 2 ===== */
    {
      id: 'ins.qnt', sym: 'TLX.QNT', name: '量子链', kind: 'crypto', countryId: 'NRV', currency: 'CRD',
      sector: 'tech', companyId: null, anchor: 42800.00, vol: 0.82, beta: 1.45,
      depth: 800, lot: 1, spreadBps: 18, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0025, borrowRate: 0.0002, unit: '枚',
      tradeable: true, driftBias: 0.02, dividend: 0,
      contract: { multiplier: 1, marginRate: 0.50, maturity: null },
      desc: '量子链代币，黑市暗语里被叫作「筹码」。'
    },
    {
      id: 'ins.sng', sym: 'TLX.SNG', name: '同调链', kind: 'crypto', countryId: 'NRV', currency: 'CRD',
      sector: 'tech', companyId: null, anchor: 3140.00, vol: 0.74, beta: 1.30,
      depth: 1200, lot: 1, spreadBps: 15, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0025, borrowRate: 0.0002, unit: '枚',
      tradeable: true, driftBias: 0.01, dividend: 0,
      contract: { multiplier: 1, marginRate: 0.50, maturity: null },
      desc: '同调链代币，泰克罗矿工的结算工具。'
    },

    /* ===== bond 2（lot 100、spreadBps 4 以满足 §6.8#5 的 [4,40]） ===== */
    {
      id: 'ins.tb10', sym: 'TLX.TB10', name: '十年期泰洛斯债', kind: 'bond', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 98.60, vol: 0.06, beta: 0.30,
      depth: 600, lot: 100, spreadBps: 4, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0010, borrowRate: 0.0002, unit: '张',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 100, marginRate: 0.10, maturity: '2043-03-15' },
      desc: '十年期泰洛斯债，票息随政策利率重定价。'
    },
    {
      id: 'ins.tb02', sym: 'TLX.TB02', name: '两年期泰洛斯债', kind: 'bond', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 101.40, vol: 0.06, beta: 0.30,
      depth: 500, lot: 100, spreadBps: 4, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0010, borrowRate: 0.0002, unit: '张',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 100, marginRate: 0.10, maturity: '2035-03-15' },
      desc: '两年期泰洛斯债，短端利率的晴雨表。'
    },

    /* ===== fx 2（报价 = 1 单位外币的 CRD 价格） ===== */
    {
      id: 'ins.fxnrv', sym: 'TLX.FXNRV', name: '诺维尔盾', kind: 'fx', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 1.0000, vol: 0.10, beta: 0.45,
      depth: 5000, lot: 1000, spreadBps: 4, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0005, borrowRate: 0.0002, unit: '手',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 1000, marginRate: 0.10, maturity: null },
      desc: '诺维尔盾兑协约国记账币，北境工业的结算盘。'
    },
    {
      id: 'ins.fxeur', sym: 'TLX.FXEUR', name: '欧罗巴银', kind: 'fx', countryId: 'ERP', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 0.9200, vol: 0.12, beta: 0.55,
      depth: 4200, lot: 1000, spreadBps: 4, tickSize: 0.01, bookLevels: 30, commissionPct: 0.0005, borrowRate: 0.0002, unit: '手',
      tradeable: true, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 1000, marginRate: 0.10, maturity: null },
      desc: '欧罗巴银兑协约国记账币，医药与粮谷进口的报价。'
    },

    /* ===== index 2（tradeable:false，只作读数） ===== */
    {
      id: 'ins.idx', sym: 'TLX.IDX', name: '泰洛斯综合指数', kind: 'index', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 1000.00, vol: 0.18, beta: 1.00,
      depth: 20000, lot: 1, spreadBps: 4, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0002, unit: '点',
      tradeable: false, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 1, marginRate: 0, maturity: null },
      desc: '以 1000 点为基期的综合指数，覆盖全部可交易标的。'
    },
    {
      id: 'ins.vol', sym: 'TLX.VOL', name: '波动率指数', kind: 'index', countryId: 'NRV', currency: 'CRD',
      sector: 'finance', companyId: null, anchor: 100.00, vol: 0.85, beta: 1.55,
      depth: 1000, lot: 1, spreadBps: 20, tickSize: 0.01, bookLevels: 30, commissionPct: 0, borrowRate: 0.0002, unit: '点',
      tradeable: false, driftBias: 0.0, dividend: 0,
      contract: { multiplier: 1, marginRate: 0, maturity: null },
      desc: '波动率指数，只作情绪读数，不可下单。'
    }
  ];

  /* ---------- 公司 12 家（与 stock 1:1；财务口径见 docs/content-notes.md） ---------- */
  var companies = [
    {
      id: 'cmp_neu', name: '北陆联合', sym: 'TLX.NEU', countryId: 'CON', sector: 'industrial',
      ceo: '纪尧姆·巴斯托', rating: 'AA+', price: 41.20, shares: 900000000,
      ticker: 'TLX.NEU', instrumentId: 'ins.neu', revenueBase: 205000, costRatio: 0.66,
      revenue: 26400000000, netIncome: 2780000000, equity: 22500000000,
      eps: 3.09, pe: 13.34, margin: 0.105, marketCap: 37080000000,
      dividend: { amount: 1.30, yieldPct: 3.16, payoutRatio: 0.42, exDay: 46 },
      supplyChain: ['prd.turbine', 'prd.alloy'],
      desc: '协约国工业的心脏，轨道、吊装与运输装置一手包办，订单簿排到两年后。'
    },
    {
      id: 'cmp_hbc', name: '瀚海重工', sym: 'TLX.HBC', countryId: 'CON', sector: 'industrial',
      ceo: '沈砚舟', rating: 'A', price: 18.60, shares: 520000000,
      ticker: 'TLX.HBC', instrumentId: 'ins.hbc', revenueBase: 95000, costRatio: 0.68,
      revenue: 9100000000, netIncome: 830000000, equity: 6100000000,
      eps: 1.60, pe: 11.65, margin: 0.091, marketCap: 9672000000,
      dividend: { amount: 0.55, yieldPct: 2.96, payoutRatio: 0.34, exDay: 88 },
      supplyChain: ['prd.turbine', 'prd.alloy'],
      desc: '船坞与港机起家，靠协约国的远洋订单吃饭，工会势力比董事会更硬。'
    },
    {
      id: 'cmp_tbk', name: '泰伯克能源', sym: 'TLX.TBK', countryId: 'TKR', sector: 'energy',
      ceo: '伊莲娜·科瓦', rating: 'AA', price: 76.40, shares: 640000000,
      ticker: 'TLX.TBK', instrumentId: 'ins.tbk', revenueBase: 180000, costRatio: 0.62,
      revenue: 21000000000, netIncome: 3100000000, equity: 26400000000,
      eps: 4.84, pe: 15.77, margin: 0.148, marketCap: 48896000000,
      dividend: { amount: 1.90, yieldPct: 2.49, payoutRatio: 0.39, exDay: 63 },
      supplyChain: ['prd.coal', 'prd.power'],
      desc: '泰克罗的燃煤机组与跨海输电线，天灾季的稳压器，也是最大的排污户。'
    },
    {
      id: 'cmp_ars', name: '弧光半导体', sym: 'TLX.ARS', countryId: 'NRV', sector: 'tech',
      ceo: '林知微', rating: 'AAA', price: 214.50, shares: 300000000,
      ticker: 'TLX.ARS', instrumentId: 'ins.ars', revenueBase: 160000, costRatio: 0.55,
      revenue: 14200000000, netIncome: 3600000000, equity: 38000000000,
      eps: 12.00, pe: 17.88, margin: 0.254, marketCap: 64350000000,
      dividend: { amount: 0, yieldPct: 0, payoutRatio: 0, exDay: 0 },
      supplyChain: ['prd.chip', 'prd.device'],
      desc: '战术装置的制程垄断者，一枚芯片决定一件装置能不能开机。'
    },
    {
      id: 'cmp_mrc', name: '墨丘利商贸', sym: 'TLX.MRC', countryId: 'VLT', sector: 'consumer',
      ceo: '阿尔芒·德雷', rating: 'BBB+', price: 33.80, shares: 410000000,
      ticker: 'TLX.MRC', instrumentId: 'ins.mrc', revenueBase: 220000, costRatio: 0.72,
      revenue: 30500000000, netIncome: 920000000, equity: 7200000000,
      eps: 2.24, pe: 15.06, margin: 0.030, marketCap: 13858000000,
      dividend: { amount: 0.90, yieldPct: 2.66, payoutRatio: 0.40, exDay: 120 },
      supplyChain: ['prd.lamp', 'prd.grain'],
      desc: '龙门商行的继承者，三条内海航线的实际定价人，账期比合同长。'
    },
    {
      id: 'cmp_rtl', name: '星环零售', sym: 'TLX.RTL', countryId: 'ERP', sector: 'consumer',
      ceo: '玛尔塔·辛格', rating: 'BBB', price: 12.40, shares: 780000000,
      ticker: 'TLX.RTL', instrumentId: 'ins.rtl', revenueBase: 150000, costRatio: 0.72,
      revenue: 17600000000, netIncome: 420000000, equity: 4900000000,
      eps: 0.54, pe: 23.03, margin: 0.024, marketCap: 9672000000,
      dividend: { amount: 0.18, yieldPct: 1.45, payoutRatio: 0.33, exDay: 156 },
      supplyChain: ['prd.grain', 'prd.med'],
      desc: '欧罗巴的配给连锁，四千家门店把粮谷与药品送到最偏的定居点。'
    },
    {
      id: 'cmp_vlk', name: '瓦尔基里军工', sym: 'TLX.VLK', countryId: 'VLT', sector: 'defense',
      ceo: '康拉德·冯·艾希', rating: 'A+', price: 58.90, shares: 220000000,
      ticker: 'TLX.VLK', instrumentId: 'ins.vlk', revenueBase: 70000, costRatio: 0.61,
      revenue: 6400000000, netIncome: 1020000000, equity: 8400000000,
      eps: 4.64, pe: 12.70, margin: 0.159, marketCap: 12958000000,
      dividend: { amount: 1.10, yieldPct: 1.87, payoutRatio: 0.24, exDay: 190 },
      supplyChain: ['prd.device', 'prd.alloy'],
      desc: '瓦尔特边防的装备承包商，边境一紧，它的订单簿就厚一寸。'
    },
    {
      id: 'cmp_hlx', name: '海兰信药', sym: 'TLX.HLX', countryId: 'ERP', sector: 'health',
      ceo: '苏鸢', rating: 'AA-', price: 95.30, shares: 350000000,
      ticker: 'TLX.HLX', instrumentId: 'ins.hlx', revenueBase: 85000, costRatio: 0.58,
      revenue: 8900000000, netIncome: 1850000000, equity: 19600000000,
      eps: 5.29, pe: 18.03, margin: 0.208, marketCap: 33355000000,
      dividend: { amount: 1.40, yieldPct: 1.47, payoutRatio: 0.26, exDay: 215 },
      supplyChain: ['prd.med', 'prd.ester'],
      desc: '抗源石病药剂的头部厂商，与罗德岛驻留使团共用临床网络。'
    },
    {
      id: 'cmp_aur', name: '赤金矿业', sym: 'TLX.AUR', countryId: 'TKR', sector: 'materials',
      ceo: '巴图·额尔登', rating: 'A-', price: 27.60, shares: 1600000000,
      ticker: 'TLX.AUR', instrumentId: 'ins.aur', revenueBase: 145000, costRatio: 0.63,
      revenue: 16800000000, netIncome: 2400000000, equity: 28300000000,
      eps: 1.50, pe: 18.40, margin: 0.143, marketCap: 44160000000,
      dividend: { amount: 0.75, yieldPct: 2.72, payoutRatio: 0.50, exDay: 240 },
      supplyChain: ['prd.gold', 'prd.alloy'],
      desc: '握着泰克罗最深的赤金矿脉，产量一抖，全交易所的定价跟着抖。'
    },
    {
      id: 'cmp_ocn', name: '远洋航运', sym: 'TLX.OCN', countryId: 'CON', sector: 'logistics',
      ceo: '保罗·基廷', rating: 'BBB', price: 21.15, shares: 460000000,
      ticker: 'TLX.OCN', instrumentId: 'ins.ocn', revenueBase: 110000, costRatio: 0.70,
      revenue: 12300000000, netIncome: 610000000, equity: 5400000000,
      eps: 1.33, pe: 15.95, margin: 0.050, marketCap: 9729000000,
      dividend: { amount: 0.42, yieldPct: 1.99, payoutRatio: 0.32, exDay: 268 },
      supplyChain: ['prd.grain', 'prd.coal'],
      desc: '冷链船队与散货码头，天灾封锁航线时，运价能翻三倍。'
    },
    {
      id: 'cmp_pwr', name: '曦光电力', sym: 'TLX.PWR', countryId: 'NRV', sector: 'utility',
      ceo: '安娜·维尔德', rating: 'AA', price: 46.70, shares: 1200000000,
      ticker: 'TLX.PWR', instrumentId: 'ins.pwr', revenueBase: 155000, costRatio: 0.65,
      revenue: 18400000000, netIncome: 2050000000, equity: 34100000000,
      eps: 1.71, pe: 27.34, margin: 0.111, marketCap: 56040000000,
      dividend: { amount: 0.95, yieldPct: 2.03, payoutRatio: 0.56, exDay: 300 },
      supplyChain: ['prd.power', 'prd.coal'],
      desc: '诺维尔的电网与储能，终末地工业的离网供电改造都交给它。'
    },
    {
      id: 'cmp_fnb', name: '联邦清算', sym: 'TLX.FNB', countryId: 'NRV', sector: 'finance',
      ceo: '康斯坦丁·李', rating: 'AAA', price: 62.30, shares: 300000000,
      ticker: 'TLX.FNB', instrumentId: 'ins.fnb', revenueBase: 90000, costRatio: 0.60,
      revenue: 9600000000, netIncome: 1680000000, equity: 12700000000,
      eps: 5.60, pe: 11.13, margin: 0.175, marketCap: 18690000000,
      dividend: { amount: 1.90, yieldPct: 3.05, payoutRatio: 0.34, exDay: 330 },
      supplyChain: [],
      desc: '诺维尔的清算与托管行，泰洛斯交易所每一笔成交都要过它的账。'
    }
  ];

  /* ---------- §6.5 事件模板（60 条：macro 16 / company 20 / rumor 6 / market 6 / regulation 6 / supply 6） ---------- */
  var events = [
    /* ===== macro 16（4 impactKey × up/down × 2 档；weight 取自 mc-extract §15 的情绪权重） ===== */
    {
      id: 'ev.macro.rate.up.sm', kind: 'macro', scopeKind: 'country', impactKey: 'rate', direction: 'up',
      impact: { key: 'rate', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'NRV', companyId: null, sym: null },
      lo: 0.1, hi: 0.25, weight: -0.3, pickWeight: 0.96, magnitude: 0.45, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.25 },
      title: '{country} 央行加息 {x}pp',
      body: '政策利率小幅上调，融资盘成本抬升，杠杆头寸第一波承压。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['利率', '货币政策']
    },
    {
      id: 'ev.macro.rate.up.big', kind: 'macro', scopeKind: 'country', impactKey: 'rate', direction: 'up',
      impact: { key: 'rate', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'CON', companyId: null, sym: null },
      lo: 0.25, hi: 0.75, weight: -0.3, pickWeight: 1.28, magnitude: 0.85, coeff: 1.2, flow: 3,
      range: { lo: 0.25, hi: 0.75 },
      title: '{country} 紧急加息 {x}pp',
      body: '物价失控引发紧急加息，交易所隔夜拆借利率跳升，做空机构开始清仓。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['利率', '紧急']
    },
    {
      id: 'ev.macro.rate.down.sm', kind: 'macro', scopeKind: 'country', impactKey: 'rate', direction: 'down',
      impact: { key: 'rate', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'ERP', companyId: null, sym: null },
      lo: 0.1, hi: 0.25, weight: 0.2, pickWeight: 0.96, magnitude: 0.45, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.25 },
      title: '{country} 央行降息 {x}pp',
      body: '政策利率下调，风险资产估值获得喘息，杠杆多头重新建仓。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['利率', '宽松']
    },
    {
      id: 'ev.macro.rate.down.big', kind: 'macro', scopeKind: 'country', impactKey: 'rate', direction: 'down',
      impact: { key: 'rate', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'TKR', companyId: null, sym: null },
      lo: 0.25, hi: 0.9, weight: 0.2, pickWeight: 1.24, magnitude: 0.8, coeff: 1.2, flow: 3,
      range: { lo: 0.25, hi: 0.9 },
      title: '{country} 超预期降息 {x}pp',
      body: '经济走弱迫使央行大幅降息，久期最长的债券先涨。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['利率', '衰退']
    },
    {
      id: 'ev.macro.inflation.up.sm', kind: 'macro', scopeKind: 'country', impactKey: 'inflation', direction: 'up',
      impact: { key: 'inflation', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'CON', companyId: null, sym: null },
      lo: 0.1, hi: 0.4, weight: -0.12, pickWeight: 0.92, magnitude: 0.4, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.4 },
      title: '{country} CPI 上行 {x}pp',
      body: '粮谷与燃料分项推高物价，实际利率被悄悄侵蚀。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['通胀', '数据']
    },
    {
      id: 'ev.macro.inflation.up.big', kind: 'macro', scopeKind: 'country', impactKey: 'inflation', direction: 'up',
      impact: { key: 'inflation', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'TKR', companyId: null, sym: null },
      lo: 0.5, hi: 1.2, weight: -0.12, pickWeight: 1.26, magnitude: 0.82, coeff: 1.3, flow: 2,
      range: { lo: 0.5, hi: 1.2 },
      title: '{country} CPI 超预期 {x}pp',
      body: '源石燃料与运价同时上涨，通胀读数打破三年高位，加息预期升温。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['通胀', '超预期']
    },
    {
      id: 'ev.macro.inflation.down.sm', kind: 'macro', scopeKind: 'country', impactKey: 'inflation', direction: 'down',
      impact: { key: 'inflation', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'NRV', companyId: null, sym: null },
      lo: 0.1, hi: 0.4, weight: 0.12, pickWeight: 0.92, magnitude: 0.4, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.4 },
      title: '{country} CPI 回落 {x}pp',
      body: '粮谷与燃煤价格回落，物价压力缓解，降息押注重新聚集。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['通胀', '回落']
    },
    {
      id: 'ev.macro.inflation.down.big', kind: 'macro', scopeKind: 'country', impactKey: 'inflation', direction: 'down',
      impact: { key: 'inflation', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'VLT', companyId: null, sym: null },
      lo: 0.5, hi: 1.2, weight: 0.15, pickWeight: 1.2, magnitude: 0.75, coeff: 1.2, flow: 2,
      range: { lo: 0.5, hi: 1.2 },
      title: '{country} 通胀急降 {x}pp',
      body: '需求收缩令物价快速回落，市场开始提前交易降息路径。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['通胀', '通缩']
    },
    {
      id: 'ev.macro.employment.up.sm', kind: 'macro', scopeKind: 'country', impactKey: 'employment', direction: 'up',
      impact: { key: 'employment', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'VLT', companyId: null, sym: null },
      lo: 0.1, hi: 0.3, weight: -0.25, pickWeight: 0.92, magnitude: 0.4, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.3 },
      title: '{country} 失业率上升 {x}pp',
      body: '装置停工令用工收缩，消费链先感受到寒意。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['就业', '数据']
    },
    {
      id: 'ev.macro.employment.up.big', kind: 'macro', scopeKind: 'country', impactKey: 'employment', direction: 'up',
      impact: { key: 'employment', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'CON', companyId: null, sym: null },
      lo: 0.4, hi: 0.9, weight: -0.25, pickWeight: 1.26, magnitude: 0.82, coeff: 1.3, flow: 2,
      range: { lo: 0.4, hi: 0.9 },
      title: '{country} 失业率跳升 {x}pp',
      body: '矿区事故后大规模停工，失业读数创十年新高，信贷质量预警。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['就业', '事故']
    },
    {
      id: 'ev.macro.employment.down.sm', kind: 'macro', scopeKind: 'country', impactKey: 'employment', direction: 'down',
      impact: { key: 'employment', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'ERP', companyId: null, sym: null },
      lo: 0.1, hi: 0.3, weight: 0.15, pickWeight: 0.92, magnitude: 0.4, coeff: 1, flow: 1,
      range: { lo: 0.1, hi: 0.3 },
      title: '{country} 就业改善 {x}pp',
      body: '新建产线吸纳用工，失业率小幅回落，工资压力温和。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['就业', '改善']
    },
    {
      id: 'ev.macro.employment.down.big', kind: 'macro', scopeKind: 'country', impactKey: 'employment', direction: 'down',
      impact: { key: 'employment', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'NRV', companyId: null, sym: null },
      lo: 0.4, hi: 0.9, weight: 0.18, pickWeight: 1.2, magnitude: 0.75, coeff: 1.2, flow: 2,
      range: { lo: 0.4, hi: 0.9 },
      title: '{country} 就业大增 {x}pp',
      body: '终末地工业扩产带动招工，失业率快速下降，消费股领涨。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['就业', '扩产']
    },
    {
      id: 'ev.macro.gdp.up.sm', kind: 'macro', scopeKind: 'country', impactKey: 'gdp', direction: 'up',
      impact: { key: 'gdp', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'NRV', companyId: null, sym: null },
      lo: 0.2, hi: 0.5, weight: 0.2, pickWeight: 0.96, magnitude: 0.45, coeff: 1, flow: 1,
      range: { lo: 0.2, hi: 0.5 },
      title: '{country} GDP 上修 {x}pp',
      body: '统计部门上修季度增速，工业订单与运价同步回暖。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['增长', '数据']
    },
    {
      id: 'ev.macro.gdp.up.big', kind: 'macro', scopeKind: 'country', impactKey: 'gdp', direction: 'up',
      impact: { key: 'gdp', direction: 'up' },
      scope: { type: 'country', target: null, countryId: 'ERP', companyId: null, sym: null },
      lo: 0.6, hi: 1.2, weight: 0.18, pickWeight: 1.24, magnitude: 0.8, coeff: 1.3, flow: 2,
      range: { lo: 0.6, hi: 1.2 },
      title: '{country} GDP 超预期 {x}pp',
      body: '出口与基建同时发力，增速远超市场预期，信用利差收窄。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['增长', '超预期']
    },
    {
      id: 'ev.macro.gdp.down.sm', kind: 'macro', scopeKind: 'country', impactKey: 'gdp', direction: 'down',
      impact: { key: 'gdp', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'TKR', companyId: null, sym: null },
      lo: 0.2, hi: 0.5, weight: -0.2, pickWeight: 0.96, magnitude: 0.45, coeff: 1, flow: 1,
      range: { lo: 0.2, hi: 0.5 },
      title: '{country} GDP 下修 {x}pp',
      body: '内需疲弱，季度增速被下修，库存周期转入去化。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['增长', '下修']
    },
    {
      id: 'ev.macro.gdp.down.big', kind: 'macro', scopeKind: 'country', impactKey: 'gdp', direction: 'down',
      impact: { key: 'gdp', direction: 'down' },
      scope: { type: 'country', target: null, countryId: 'VLT', companyId: null, sym: null },
      lo: 0.6, hi: 1.4, weight: -0.3, pickWeight: 1.28, magnitude: 0.85, coeff: 1.4, flow: 3,
      range: { lo: 0.6, hi: 1.4 },
      title: '{country} 增速转负 {x}pp',
      body: '天灾封锁叠加外需塌陷，经济陷入萎缩，追保单集中出现。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [], tags: ['增长', '衰退']
    },
    /* ===== company 21（首条为通用 {company} 模板，供引擎 pickKind 复用；其余绑定具体公司） ===== */
    {
      id: 'ev.company.generic.beat', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: null, sym: null },
      lo: 0.03, hi: 0.08, weight: 0.12, pickWeight: 1.08, magnitude: 0.6, coeff: 1.1,
      range: { lo: 0.03, hi: 0.08 },
      title: '{company} 季度订单超预期',
      body: '{company} 公布季度订单，同比增速超市场预期，产线利用率维持高位，管理层上调全年指引。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [], tags: ['财报', '订单']
    },
    {
      id: 'ev.company.neu.order', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_neu', sym: 'TLX.NEU' },
      lo: 0.04, hi: 0.09, weight: 0.12, pickWeight: 1.12, magnitude: 0.65, coeff: 1.2,
      range: { lo: 0.04, hi: 0.09 },
      title: '北陆联合获终末地工业长单',
      body: '公告称新签三年轨道装置供应合同，金额超去年营收两成，产能已排至后年。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.NEU', pct: 0.07 }], tags: ['财报', '订单']
    },
    {
      id: 'ev.company.neu.cost', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_neu', sym: 'TLX.NEU' },
      lo: 0.03, hi: 0.07, weight: -0.1, pickWeight: 1.04, magnitude: 0.55, coeff: 1,
      range: { lo: 0.03, hi: 0.07 },
      title: '北陆联合合金成本超支',
      body: '季报显示合金采购价同比上涨，毛利率被压缩近两个点，管理层下调全年指引。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.NEU', pct: -0.05 }], tags: ['财报', '成本']
    },
    {
      id: 'ev.company.hbc.port', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_hbc', sym: 'TLX.HBC' },
      lo: 0.03, hi: 0.06, weight: 0.08, pickWeight: 1, magnitude: 0.5, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '瀚海重工港口订单落地',
      body: '协约国交通部确认新港吊装设备招标结果，瀚海拿下其中四成份额。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.HBC', pct: 0.05 }], tags: ['订单', '基建']
    },
    {
      id: 'ev.company.tbk.outage', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_tbk', sym: 'TLX.TBK' },
      lo: 0.04, hi: 0.08, weight: -0.12, pickWeight: 1.08, magnitude: 0.6, coeff: 1.1,
      range: { lo: 0.04, hi: 0.08 },
      title: '泰伯克能源机组非计划停机',
      body: '三号机组因源石炉衬过热停机检修，预计影响两周供电量。',
      cadence: null, source: 'wire', requiresListed: true,
      targets: [{ sym: 'TLX.TBK', pct: -0.06 }], tags: ['事故', '供给']
    },
    {
      id: 'ev.company.tbk.tariff', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_tbk', sym: 'TLX.TBK' },
      lo: 0.02, hi: 0.05, weight: 0.07, pickWeight: 0.96, magnitude: 0.45, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '泰伯克能源获准上调电价',
      body: '泰克罗能源委员会批准阶梯电价上浮，火电资产现金流改善。',
      cadence: null, source: 'internal', requiresListed: true,
      targets: [{ sym: 'TLX.TBK', pct: 0.04 }], tags: ['监管', '公用事业']
    },
    {
      id: 'ev.company.tbk.contract', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_tbk', sym: 'TLX.TBK' },
      lo: 0.03, hi: 0.06, weight: 0.08, pickWeight: 1, magnitude: 0.5, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '泰伯克能源签署十年供电协议',
      body: '与诺维尔工业园签订十年期供电合同，锁定七成火电上网电量。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.TBK', pct: 0.05 }], tags: ['订单', '公用事业']
    },
    {
      id: 'ev.company.ars.tapeout', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_ars', sym: 'TLX.ARS' },
      lo: 0.05, hi: 0.11, weight: 0.14, pickWeight: 1.16, magnitude: 0.7, coeff: 1.3,
      range: { lo: 0.05, hi: 0.11 },
      title: '弧光半导体新制程流片成功',
      body: '公告向量子级制程已完成流片验证，下一代战术装置功耗下降三成。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.ARS', pct: 0.08 }], tags: ['科技', '研发']
    },
    {
      id: 'ev.company.ars.recall', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_ars', sym: 'TLX.ARS' },
      lo: 0.05, hi: 0.1, weight: -0.14, pickWeight: 1.18, magnitude: 0.72, coeff: 1.3,
      range: { lo: 0.05, hi: 0.1 },
      title: '弧光半导体芯片批次召回',
      body: '一批装置芯片被检出高湿环境失效，客户要求全面召回并重新测试。',
      cadence: null, source: 'wire', requiresListed: true,
      targets: [{ sym: 'TLX.ARS', pct: -0.07 }], tags: ['事故', '质量']
    },
    {
      id: 'ev.company.mrc.route', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_mrc', sym: 'TLX.MRC' },
      lo: 0.03, hi: 0.06, weight: 0.08, pickWeight: 0.98, magnitude: 0.48, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '墨丘利商贸新开内海航线',
      body: '第二条龙门至瓦尔特的定期航线开通，货运周转量预计提升一成。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.MRC', pct: 0.05 }], tags: ['航运', '扩张']
    },
    {
      id: 'ev.company.mrc.receivable', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_mrc', sym: 'TLX.MRC' },
      lo: 0.03, hi: 0.06, weight: -0.08, pickWeight: 1, magnitude: 0.5, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '墨丘利商贸应收逾期',
      body: '两家城邦采购商延迟付款，账期从 45 天拉长到 80 天，现金流趋紧。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.MRC', pct: -0.04 }], tags: ['信用', '现金流']
    },
    {
      id: 'ev.company.rtl.expand', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_rtl', sym: 'TLX.RTL' },
      lo: 0.02, hi: 0.05, weight: 0.06, pickWeight: 0.94, magnitude: 0.42, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '星环零售配给点扩至欧罗巴南部',
      body: '公司称新开两百个配给点，覆盖此前只靠船运补给的定居点。',
      cadence: null, source: 'wire', requiresListed: true,
      targets: [{ sym: 'TLX.RTL', pct: 0.04 }], tags: ['扩张', '消费']
    },
    {
      id: 'ev.company.rtl.margin', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_rtl', sym: 'TLX.RTL' },
      lo: 0.03, hi: 0.06, weight: -0.08, pickWeight: 0.98, magnitude: 0.48, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '星环零售毛利率下滑',
      body: '配给价格受管制而进货成本上涨，单店毛利被压到历史低位。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.RTL', pct: -0.05 }], tags: ['财报', '毛利']
    },
    {
      id: 'ev.company.vlk.contract', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_vlk', sym: 'TLX.VLK' },
      lo: 0.04, hi: 0.08, weight: 0.1, pickWeight: 1.06, magnitude: 0.58, coeff: 1.1,
      range: { lo: 0.04, hi: 0.08 },
      title: '瓦尔基里军工获边防补件合同',
      body: '瓦尔特边防司令部追加装置与备件订单，交付期压缩到六个月。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.VLK', pct: 0.06 }], tags: ['订单', '国防']
    },
    {
      id: 'ev.company.hlx.approve', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_hlx', sym: 'TLX.HLX' },
      lo: 0.05, hi: 0.1, weight: 0.14, pickWeight: 1.14, magnitude: 0.68, coeff: 1.3,
      range: { lo: 0.05, hi: 0.1 },
      title: '海兰信药抗源石病药剂获批',
      body: '欧罗巴药政署给予二期药剂上市许可，适应人群覆盖三个城邦。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.HLX', pct: 0.07 }], tags: ['医药', '审批']
    },
    {
      id: 'ev.company.hlx.trial', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_hlx', sym: 'TLX.HLX' },
      lo: 0.06, hi: 0.12, weight: -0.16, pickWeight: 1.22, magnitude: 0.78, coeff: 1.3,
      range: { lo: 0.06, hi: 0.12 },
      title: '海兰信药三期临床未达终点',
      body: '主要终点未达统计学显著，公司暂停该管线并计提减值。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.HLX', pct: -0.09 }], tags: ['医药', '失败']
    },
    {
      id: 'ev.company.aur.vein', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_aur', sym: 'TLX.AUR' },
      lo: 0.04, hi: 0.08, weight: 0.1, pickWeight: 1.04, magnitude: 0.55, coeff: 1.1,
      range: { lo: 0.04, hi: 0.08 },
      title: '赤金矿业发现新矿脉',
      body: '勘探队在泰克罗北岭探明高品位赤金矿脉，可采储量上调两成。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.AUR', pct: 0.06 }], tags: ['资源', '勘探']
    },
    {
      id: 'ev.company.aur.strike', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_aur', sym: 'TLX.AUR' },
      lo: 0.03, hi: 0.07, weight: -0.09, pickWeight: 1.02, magnitude: 0.52, coeff: 1,
      range: { lo: 0.03, hi: 0.07 },
      title: '赤金矿业矿区罢工',
      body: '井下工人因防护配额不足停工，两个采区日产量下降四成。',
      cadence: null, source: 'wire', requiresListed: true,
      targets: [{ sym: 'TLX.AUR', pct: -0.05 }], tags: ['劳工', '供给']
    },
    {
      id: 'ev.company.ocn.freight', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_ocn', sym: 'TLX.OCN' },
      lo: 0.02, hi: 0.05, weight: 0.06, pickWeight: 0.96, magnitude: 0.45, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '远洋航运运价指数上调',
      body: '内海航线运价指数本周上调 6%，冷藏舱位已排到月底。',
      cadence: null, source: 'wire', requiresListed: true,
      targets: [{ sym: 'TLX.OCN', pct: 0.04 }], tags: ['运价', '物流']
    },
    {
      id: 'ev.company.pwr.storage', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_pwr', sym: 'TLX.PWR' },
      lo: 0.03, hi: 0.06, weight: 0.08, pickWeight: 1, magnitude: 0.5, coeff: 1,
      range: { lo: 0.03, hi: 0.06 },
      title: '曦光电力储能项目并网',
      body: '诺维尔南岸的源石储能阵列并网，调峰能力提升一成二。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.PWR', pct: 0.05 }], tags: ['基建', '储能']
    },
    {
      id: 'ev.company.fnb.fine', kind: 'company', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_fnb', sym: 'TLX.FNB' },
      lo: 0.02, hi: 0.05, weight: -0.07, pickWeight: 0.98, magnitude: 0.48, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '联邦清算遭监管罚款',
      body: '因客户资金隔离不到位被处以罚款，金额相当于上季净利的一成。',
      cadence: null, source: 'filing', requiresListed: true,
      targets: [{ sym: 'TLX.FNB', pct: -0.04 }], tags: ['监管', '处罚']
    },
    /* ===== rumor 6（内参 / 传闻，55% 为真；magnitude 0.38–0.50） ===== */
    {
      id: 'ev.rumor.aur.deal', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_aur', sym: 'TLX.AUR' },
      lo: 0.03, hi: 0.08, weight: 0.06, pickWeight: 0.94, magnitude: 0.42, coeff: 1,
      range: { lo: 0.03, hi: 0.08 },
      title: '传赤金矿业接获边防长单',
      body: '内参称瓦尔特边防将直接向赤金矿业采购装甲板原料，尚未得到证实。',
      cadence: null, source: 'internal', requiresListed: true,
      targets: [{ sym: 'TLX.AUR', pct: 0.05 }], tags: ['传闻', '订单']
    },
    {
      id: 'ev.rumor.ars.buyback', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_ars', sym: 'TLX.ARS' },
      lo: 0.02, hi: 0.06, weight: 0.05, pickWeight: 0.9, magnitude: 0.38, coeff: 1,
      range: { lo: 0.02, hi: 0.06 },
      title: '传弧光半导体拟回购',
      body: '黑市暗语提到弧光将通过子公司回购股份，规模未定。',
      cadence: null, source: 'dark', requiresListed: true,
      targets: [{ sym: 'TLX.ARS', pct: 0.04 }], tags: ['传闻', '回购']
    },
    {
      id: 'ev.rumor.hbc.rescue', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_hbc', sym: 'TLX.HBC' },
      lo: 0.03, hi: 0.07, weight: 0.06, pickWeight: 0.92, magnitude: 0.4, coeff: 1,
      range: { lo: 0.03, hi: 0.07 },
      title: '传瀚海重工将被注资',
      body: '传协约国工业基金将向瀚海注入流动性，以保住港口订单交付。',
      cadence: null, source: 'internal', requiresListed: true,
      targets: [{ sym: 'TLX.HBC', pct: 0.05 }], tags: ['传闻', '注资']
    },
    {
      id: 'ev.rumor.vlk.border', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_vlk', sym: 'TLX.VLK' },
      lo: 0.03, hi: 0.08, weight: 0.07, pickWeight: 0.96, magnitude: 0.45, coeff: 1.1,
      range: { lo: 0.03, hi: 0.08 },
      title: '传瓦尔特边境冲突升级',
      body: '边防治所附近出现装置调动，军工订单预期升温。',
      cadence: null, source: 'dark', requiresListed: true,
      targets: [{ sym: 'TLX.VLK', pct: 0.06 }], tags: ['传闻', '地缘']
    },
    {
      id: 'ev.rumor.pwr.blackout', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_pwr', sym: 'TLX.PWR' },
      lo: 0.02, hi: 0.06, weight: -0.06, pickWeight: 0.92, magnitude: 0.4, coeff: 1,
      range: { lo: 0.02, hi: 0.06 },
      title: '传诺维尔电网将拉闸',
      body: '传闻诺维尔北区因源石炉检修将连续三日限电，曦光电力未予置评。',
      cadence: null, source: 'dark', requiresListed: true,
      targets: [{ sym: 'TLX.PWR', pct: -0.04 }], tags: ['传闻', '供给']
    },
    {
      id: 'ev.rumor.fnb.capital', kind: 'rumor', scopeKind: 'company', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'company', target: null, countryId: null, companyId: 'cmp_fnb', sym: 'TLX.FNB' },
      lo: 0.03, hi: 0.08, weight: -0.09, pickWeight: 1, magnitude: 0.5, coeff: 1.1,
      range: { lo: 0.03, hi: 0.08 },
      title: '传联邦清算资本充足率告急',
      body: '内参称其杠杆率触及监管红线，可能被迫增发或缩表。',
      cadence: null, source: 'internal', requiresListed: true,
      targets: [{ sym: 'TLX.FNB', pct: -0.06 }], tags: ['传闻', '银行']
    },
    /* ===== market 6（地缘 / 流动性 / 资金面） ===== */
    {
      id: 'ev.market.border', kind: 'market', scopeKind: 'global', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'global', target: null, countryId: null, companyId: 'cmp_vlk', sym: 'TLX.VLK' },
      lo: 0.02, hi: 0.06, weight: -0.08, pickWeight: 1.16, magnitude: 0.7, coeff: 1.2, flow: 2,
      range: { lo: 0.02, hi: 0.06 },
      title: '协约国与瓦尔特边境摩擦升级',
      body: '双方在界河增派装置部队，远洋保险公司上调战争险费率。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.VLK', pct: 0.05 }, { sym: 'TLX.OCN', pct: -0.04 }], tags: ['地缘', '冲突']
    },
    {
      id: 'ev.market.catastrophe', kind: 'market', scopeKind: 'global', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'global', target: null, countryId: null, companyId: 'cmp_ocn', sym: 'TLX.OCN' },
      lo: 0.03, hi: 0.08, weight: -0.1, pickWeight: 1.2, magnitude: 0.75, coeff: 1.3, flow: 2,
      range: { lo: 0.03, hi: 0.08 },
      title: '天灾预警封锁北境航线',
      body: '天灾带逼近北境，三条主航线停航，燃料与粮谷到港延误。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.OCN', pct: -0.05 }, { sym: 'TLX.ENR', pct: 0.08 }], tags: ['天灾', '航运']
    },
    {
      id: 'ev.market.liquidity', kind: 'market', scopeKind: 'market', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: 'cmp_ars', sym: 'TLX.ARS' },
      lo: 0.02, hi: 0.07, weight: -0.1, pickWeight: 1.08, magnitude: 0.6, coeff: 1.2, flow: 1,
      range: { lo: 0.02, hi: 0.07 },
      title: '交易所隔夜流动性枯竭',
      body: '做市商集体缩窄盘口，深度骤降，大单滑点显著放大。',
      cadence: null, source: 'internal', requiresListed: false,
      targets: [{ sym: 'TLX.ARS', pct: -0.03 }, { sym: 'TLX.QNT', pct: -0.06 }], tags: ['流动性', '盘口']
    },
    {
      id: 'ev.market.riskoff', kind: 'market', scopeKind: 'market', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: null, sym: 'TLX.QNT' },
      lo: 0.03, hi: 0.09, weight: -0.12, pickWeight: 1.12, magnitude: 0.65, coeff: 1.2, flow: 2,
      range: { lo: 0.03, hi: 0.09 },
      title: '风险偏好回落，资金撤离加密',
      body: '避险资金转向赤金与短债，链上结算量三日腰斩。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.QNT', pct: -0.07 }, { sym: 'TLX.SNG', pct: -0.08 }], tags: ['避险', '加密']
    },
    {
      id: 'ev.market.goldrush', kind: 'market', scopeKind: 'market', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: null, sym: 'TLX.GLD' },
      lo: 0.02, hi: 0.06, weight: 0.1, pickWeight: 1.04, magnitude: 0.55, coeff: 1.1, flow: 1,
      range: { lo: 0.02, hi: 0.06 },
      title: '各城邦增持赤金储备',
      body: '诺维尔与欧罗巴同时上调黄金储备目标，实货升水扩大。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.GLD', pct: 0.06 }, { sym: 'TLX.AUR', pct: 0.03 }], tags: ['储备', '贵金属']
    },
    {
      id: 'ev.market.volspike', kind: 'market', scopeKind: 'market', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: null, sym: 'TLX.VOL' },
      lo: 0.02, hi: 0.05, weight: -0.08, pickWeight: 1.04, magnitude: 0.55, coeff: 1, flow: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '波动率跳升，做市商缩窄盘口',
      body: '隐含波动率一夜抬升，保证金要求随之提高，追保单开始出现。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.VOL', pct: 0.12 }, { sym: 'TLX.IDX', pct: -0.03 }], tags: ['波动', '风控']
    },
    /* ===== regulation 6 ===== */
    {
      id: 'ev.regulation.exchange.margin', kind: 'regulation', scopeKind: 'market', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: null, sym: 'TLX.IDX' },
      lo: 0.01, hi: 0.04, weight: -0.06, pickWeight: 1.08, magnitude: 0.6, coeff: 1,
      range: { lo: 0.01, hi: 0.04 },
      title: '泰洛斯交易所上调保证金比例',
      body: '为抑制杠杆，交易所将维持保证金率上调一个百分点，存量头寸需补足。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.IDX', pct: -0.04 }], tags: ['监管', '保证金']
    },
    {
      id: 'ev.regulation.tax', kind: 'regulation', scopeKind: 'country', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'country', target: null, countryId: null, companyId: null, sym: 'TLX.IDX' },
      lo: 0.01, hi: 0.04, weight: -0.05, pickWeight: 1.04, magnitude: 0.55, coeff: 1,
      range: { lo: 0.01, hi: 0.04 },
      title: '城邦议会通过股息税修正案',
      body: '股息税预扣比例上调，长期持有的税后现金流被压缩。',
      cadence: null, source: 'filing', requiresListed: false,
      targets: [{ sym: 'TLX.IDX', pct: -0.03 }], tags: ['税制', '监管']
    },
    {
      id: 'ev.regulation.listing', kind: 'regulation', scopeKind: 'country', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'country', target: null, countryId: null, companyId: null, sym: 'TLX.IDX' },
      lo: 0.01, hi: 0.03, weight: -0.04, pickWeight: 0.96, magnitude: 0.45, coeff: 1,
      range: { lo: 0.01, hi: 0.03 },
      title: '上市新规要求员工到位率 85%',
      body: '监管要求新上市公司披露产线到岗率，未达标者推迟上市。',
      cadence: null, source: 'filing', requiresListed: false,
      targets: [{ sym: 'TLX.IDX', pct: -0.02 }], tags: ['制度', '上市']
    },
    {
      id: 'ev.regulation.originium', kind: 'regulation', scopeKind: 'country', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'country', target: null, countryId: null, companyId: 'cmp_aur', sym: 'TLX.AUR' },
      lo: 0.02, hi: 0.06, weight: 0.08, pickWeight: 1.08, magnitude: 0.6, coeff: 1.1,
      range: { lo: 0.02, hi: 0.06 },
      title: '源石开采配额收紧',
      body: '泰克罗环保署削减年度开采配额，赤金与燃煤供给预期收缩。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.AUR', pct: 0.04 }, { sym: 'TLX.ENR', pct: 0.03 }], tags: ['监管', '资源']
    },
    {
      id: 'ev.regulation.darkpool', kind: 'regulation', scopeKind: 'market', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'market', target: null, countryId: null, companyId: 'cmp_fnb', sym: 'TLX.FNB' },
      lo: 0.01, hi: 0.03, weight: -0.04, pickWeight: 0.94, magnitude: 0.42, coeff: 1,
      range: { lo: 0.01, hi: 0.03 },
      title: '暗池交易被纳入披露',
      body: '大额场外成交须在次日披露，做市商的隐蔽库存无处可藏。',
      cadence: null, source: 'filing', requiresListed: false,
      targets: [{ sym: 'TLX.FNB', pct: -0.02 }], tags: ['披露', '制度']
    },
    {
      id: 'ev.regulation.insurance', kind: 'regulation', scopeKind: 'country', impactKey: null, direction: 'up',
      impact: null,
      scope: { type: 'country', target: null, countryId: null, companyId: 'cmp_hlx', sym: 'TLX.HLX' },
      lo: 0.02, hi: 0.05, weight: 0.06, pickWeight: 0.98, magnitude: 0.48, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '强制医疗险草案进入二读',
      body: '草案要求持牌交易员投保基础医疗险，医疗与药品需求预期上升。',
      cadence: null, source: 'filing', requiresListed: false,
      targets: [{ sym: 'TLX.HLX', pct: 0.03 }], tags: ['保险', '制度']
    },
    /* ===== supply 6（灾害 / 停产 / 断供） ===== */
    {
      id: 'ev.supply.mine.collapse', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: null, sym: 'TLX.ENR' },
      lo: 0.04, hi: 0.1, weight: -0.12, pickWeight: 1.24, magnitude: 0.8, coeff: 1.3,
      range: { lo: 0.04, hi: 0.1 },
      title: '泰克罗矿脉塌陷，源石供给中断',
      body: '主采区塌方导致源石与燃煤同时减产，下游合金与装置排产延后。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.ENR', pct: 0.09 }, { sym: 'TLX.TBK', pct: -0.05 }], tags: ['灾害', '断供']
    },
    {
      id: 'ev.supply.port.strike', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: null, sym: 'TLX.GRN' },
      lo: 0.03, hi: 0.08, weight: -0.09, pickWeight: 1.12, magnitude: 0.65, coeff: 1.2,
      range: { lo: 0.03, hi: 0.08 },
      title: '协约国港口罢工，粮食积压',
      body: '码头工人要求提高防护配额，装卸停摆，粮谷船期全面延误。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.GRN', pct: 0.07 }, { sym: 'TLX.OCN', pct: -0.05 }], tags: ['物流', '罢工']
    },
    {
      id: 'ev.supply.fab.fire', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: 'cmp_ars', sym: 'TLX.ARS' },
      lo: 0.05, hi: 0.11, weight: -0.14, pickWeight: 1.22, magnitude: 0.78, coeff: 1.3,
      range: { lo: 0.05, hi: 0.11 },
      title: '弧光晶圆厂失火，芯片排产延后',
      body: '洁净室起火，两条产线停摆，装置与龙门灯的交付同步推迟。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.ARS', pct: -0.06 }, { sym: 'TLX.NEU', pct: -0.03 }], tags: ['灾害', '芯片']
    },
    {
      id: 'ev.supply.turbine.delay', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: 'cmp_neu', sym: 'TLX.NEU' },
      lo: 0.02, hi: 0.06, weight: -0.07, pickWeight: 1.02, magnitude: 0.52, coeff: 1,
      range: { lo: 0.02, hi: 0.06 },
      title: '涡轮机轴承断供，装置交付延期',
      body: '上游合金厂检修，涡轮机轴承缺口拖慢整条运输装置产线。',
      cadence: null, source: 'internal', requiresListed: false,
      targets: [{ sym: 'TLX.NEU', pct: -0.04 }], tags: ['供应链', '延期']
    },
    {
      id: 'ev.supply.ester.shortage', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: 'cmp_hlx', sym: 'TLX.HLX' },
      lo: 0.02, hi: 0.05, weight: -0.05, pickWeight: 0.97, magnitude: 0.46, coeff: 1,
      range: { lo: 0.02, hi: 0.05 },
      title: '聚酸装置检修，扭结醇转产',
      body: '聚酸产线进入计划检修，药品中间体供应收紧，药企被迫抢货。',
      cadence: null, source: 'internal', requiresListed: false,
      targets: [{ sym: 'TLX.HLX', pct: -0.03 }], tags: ['检修', '医药']
    },
    {
      id: 'ev.supply.harvest', kind: 'supply', scopeKind: 'chain', impactKey: null, direction: 'down',
      impact: null,
      scope: { type: 'chain', target: null, countryId: null, companyId: null, sym: 'TLX.GRN' },
      lo: 0.03, hi: 0.08, weight: 0.06, pickWeight: 1.04, magnitude: 0.55, coeff: 1.1,
      range: { lo: 0.03, hi: 0.08 },
      title: '欧罗巴丰收，粮谷价格回落',
      body: '定居点粮仓满库，粮谷现货贴水，零售端毛利改善。',
      cadence: null, source: 'wire', requiresListed: false,
      targets: [{ sym: 'TLX.GRN', pct: -0.06 }, { sym: 'TLX.RTL', pct: 0.02 }], tags: ['农业', '供给']
    },
  ];

  /* ---------- §6.6 供应链产品（13 个） ---------- */
  var products = [
    {
      id: 'prd.coal', name: '源石燃煤', chainId: 'chain.energy', unit: '吨',
      baseCost: 96, basePrice: 124, elasticity: 0.9, storageRatePerDay: 0.00008, unitType: 'mine'
    },
    {
      id: 'prd.originium', name: '源石', chainId: 'chain.energy', unit: '块',
      baseCost: 210, basePrice: 268, elasticity: 1.10, storageRatePerDay: 0.00008, unitType: 'mine'
    },
    {
      id: 'prd.power', name: '电力', chainId: 'chain.energy', unit: '兆瓦时',
      baseCost: 38, basePrice: 52, elasticity: 0.7, storageRatePerDay: 0.00008, unitType: 'plant'
    },
    {
      id: 'prd.turbine', name: '涡轮机', chainId: 'chain.energy', unit: '台',
      baseCost: 4200, basePrice: 6100, elasticity: 1.4, storageRatePerDay: 0.00008, unitType: 'plant'
    },
    {
      id: 'prd.gold', name: '赤金', chainId: 'chain.metal', unit: '盎司',
      baseCost: 1480, basePrice: 1842, elasticity: 1.2, storageRatePerDay: 0.00008, unitType: 'mine'
    },
    {
      id: 'prd.alloy', name: '合金', chainId: 'chain.metal', unit: '吨',
      baseCost: 2180, basePrice: 2760, elasticity: 1.15, storageRatePerDay: 0.00008, unitType: 'plant'
    },
    {
      id: 'prd.device', name: '战术装置', chainId: 'chain.metal', unit: '件',
      baseCost: 640, basePrice: 980, elasticity: 1.5, storageRatePerDay: 0.00008, unitType: 'fab'
    },
    {
      id: 'prd.torsion', name: '扭结醇', chainId: 'chain.metal', unit: '桶',
      baseCost: 150, basePrice: 196, elasticity: 0.95, storageRatePerDay: 0.00008, unitType: 'plant'
    },
    {
      id: 'prd.ester', name: '聚酸', chainId: 'chain.goods', unit: '吨',
      baseCost: 340, basePrice: 426, elasticity: 1.05, storageRatePerDay: 0.00008, unitType: 'plant'
    },
    {
      id: 'prd.chip', name: '芯片', chainId: 'chain.goods', unit: '片',
      baseCost: 410, basePrice: 520, elasticity: 1.6, storageRatePerDay: 0.00008, unitType: 'fab'
    },
    {
      id: 'prd.med', name: '药品', chainId: 'chain.goods', unit: '箱',
      baseCost: 260, basePrice: 352, elasticity: 0.85, storageRatePerDay: 0.00008, unitType: 'fab'
    },
    {
      id: 'prd.lamp', name: '龙门灯', chainId: 'chain.goods', unit: '盏',
      baseCost: 74, basePrice: 112, elasticity: 1.0, storageRatePerDay: 0.00008, unitType: 'store'
    },
    {
      id: 'prd.grain', name: '粮谷', chainId: 'chain.goods', unit: '吨',
      baseCost: 238, basePrice: 386.5, elasticity: 0.8, storageRatePerDay: 0.00008, unitType: 'farm'
    }
  ];

  /* ---------- §6.6 产业链（3 条；inputs 为 DAG，允许跨链上游，禁止环） ---------- */
  var chains = [
    {
      id: 'chain.energy', name: '能源链', tier: 1, countries: ['TKR', 'NRV'],
      products: ['prd.coal', 'prd.originium', 'prd.power', 'prd.turbine'],
      inputs: { 'prd.power': ['prd.coal'], 'prd.turbine': ['prd.alloy'] },
      desc: '从泰克罗的矿井到诺维尔的电网，能源链决定全交易所的折现率。'
    },
    {
      id: 'chain.metal', name: '金属材料链', tier: 2, countries: ['TKR', 'CON'],
      products: ['prd.gold', 'prd.alloy', 'prd.device', 'prd.torsion'],
      inputs: { 'prd.alloy': ['prd.gold'], 'prd.device': ['prd.alloy'], 'prd.torsion': ['prd.originium'] },
      desc: '赤金压成合金、合金压成装置，中间每一道工序都要吃电。'
    },
    {
      id: 'chain.goods', name: '消费制造链', tier: 3, countries: ['ERP', 'CON', 'VLT'],
      products: ['prd.ester', 'prd.chip', 'prd.med', 'prd.lamp', 'prd.grain'],
      inputs: {
        'prd.ester': ['prd.torsion'],
        'prd.chip': ['prd.ester'],
        'prd.med': ['prd.ester'],
        'prd.lamp': ['prd.chip', 'prd.alloy'],
        'prd.grain': ['prd.coal']
      },
      desc: '药品、芯片与龙门灯挤在同一条末端链上，谁先缺料谁先涨价。'
    }
  ];

  /* ---------- §6.7 保险产品（8 条；kind 只有 health|property，用 coverageType 细分责任） ---------- */
  var insurance = [
    {
      id: 'med.basic', name: '基础医疗险', kind: 'health', coverageType: '人身',
      premiumMonthly: 80, copay: 200, coverage: 2000, healthLossWhenUninsured: 15, minTier: 0,
      desc: '月度扣费 80；事故自付 200，覆盖 2000。持牌即建议投保。'
    },
    {
      id: 'med.plus', name: '进阶医疗险', kind: 'health', coverageType: '人身',
      premiumMonthly: 140, copay: 100, coverage: 6000, healthLossWhenUninsured: 15, minTier: 2,
      desc: '月度扣费 140；事故自付 100，覆盖 6000。需声誉档 ≥2。'
    },
    {
      id: 'ins.property', name: '财产险', kind: 'property', coverageType: '财产',
      premiumMonthly: 120, copay: 500, coverage: 12000, healthLossWhenUninsured: 0, minTier: 0,
      desc: '覆盖装置与仓储的火灾、天灾损失；每次事故自付 500。'
    },
    {
      id: 'ins.cargo', name: '货运险', kind: 'property', coverageType: '财产',
      premiumMonthly: 60, copay: 300, coverage: 8000, healthLossWhenUninsured: 0, minTier: 0,
      desc: '覆盖内海与远洋航线的货损、延误与共同海损分摊。'
    },
    {
      id: 'ins.credit', name: '信用险', kind: 'property', coverageType: '信用',
      premiumMonthly: 90, copay: 1000, coverage: 15000, healthLossWhenUninsured: 0, minTier: 1,
      desc: '对手方违约时赔付应收账款的八成，单笔自付 1000。'
    },
    {
      id: 'ins.position', name: '仓位险', kind: 'property', coverageType: '仓位',
      premiumMonthly: 260, copay: 2000, coverage: 40000, healthLossWhenUninsured: 0, minTier: 2,
      desc: '强平后赔付超出保证金的部分，覆盖 40000，需声誉档 ≥2。'
    },
    {
      id: 'ins.biz', name: '经营中断险', kind: 'property', coverageType: '经营中断',
      premiumMonthly: 180, copay: 800, coverage: 20000, healthLossWhenUninsured: 0, minTier: 1,
      desc: '产线因天灾或断供停摆时，按日赔付固定成本。'
    },
    {
      id: 'ins.political', name: '政治风险险', kind: 'property', coverageType: '政治风险',
      premiumMonthly: 220, copay: 1500, coverage: 30000, healthLossWhenUninsured: 0, minTier: 2,
      desc: '城邦征收、汇兑冻结与边境封锁导致的资产损失。'
    }
  ];

  /* ---------- 帮助文案：24 条提示 + 36 条术语 ---------- */
  var help = {
    tips: [
      '杠杆是双刃剑：维持保证金率跌破 4% 就会收到追保。',
      '追保窗口只有 6 小时，超时进入 3 小时强平倒计时。',
      '融资利息按日计，基数是 max(0, −可用现金)。',
      '做空要付借券费，空头市值越大，日费越高。',
      '持仓不足 365 天卖出，资本利得税按 45% 计。',
      '股息要缴 20% 股息税，税后才是到手现金。',
      '单小时价格波动上限 ±10%，别在情绪高点追单。',
      '盘口深度决定滑点，大单会被拆成多档成交。',
      '贷款 30 天到期，逾期会抬高你的融资利率。',
      '信贷逾期 150 天转坏账，声誉档跟着掉。',
      '不投保的话，一次事故要自掏 2000 协约国币。',
      '产能利用率越高单位成本越低，但维护费也越高。',
      '仓储费按持有市值每天 0.008% 计，囤货有成本。',
      '传闻只有 55% 为真，别把内参当公告下单。',
      '宏观数据公布后的第一个小时，情绪冲击最大。',
      '新闻情绪每天衰减 20%，行情会自我修复。',
      '声誉档决定你能用的杠杆和能买的保单。',
      '排行榜按净资产排序，不看收益率。',
      '除息日开盘价会自动扣掉股息，别当成暴跌。',
      '债券按面值百分比报价，一手 100 张。',
      '外汇以 CRD 报价，买卖价差 4 个基点。',
      '指数只作读数，不能直接下单。',
      '存档带哈希校验，损坏的档不会被载入。',
      '点「下一回合」推进一个交易日，共 24 个交易小时。'
    ],
    glossary: [
      { term: '保证金', def: '开仓时按规定比例冻结的现金，用于覆盖潜在亏损。' },
      { term: '维持保证金率', def: '净值占持仓市值的下限，跌破即触发追保。' },
      { term: '追保', def: '保证金不足时要求补足现金或减仓的通知，窗口 6 小时。' },
      { term: '强制平仓', def: '追保窗口过期后由交易所按市价平掉头寸，窗口 3 小时。' },
      { term: '逐仓', def: '每个头寸单独计算保证金，互不挪用。' },
      { term: '盘口', def: '按价格排序的买卖报价列表，本作展示 60 档。' },
      { term: '买卖价差', def: '最优买价与最优卖价之差，以基点表示。' },
      { term: '滑点', def: '大单吃掉多档报价造成的成交均价偏移。' },
      { term: '做空', def: '借入标的卖出，等价格下跌后买回，赚取差价。' },
      { term: '借券费', def: '做空期间按日支付的借入成本。' },
      { term: '融资利息', def: '现金为负时按年化利率逐日计息的成本。' },
      { term: '杠杆', def: '持仓市值相对净值的倍数，越高越脆弱。' },
      { term: '净资产', def: '现金 + 持仓市值 − 负债，是排行的唯一口径。' },
      { term: '可用现金', def: '扣除冻结保证金后的现金余额。' },
      { term: '结算', def: '交易日结束时对费用、利息、税与分红的统一记账。' },
      { term: '除息', def: '分红登记日的次日，报价自动扣除股息。' },
      { term: '股息', def: '公司按股派发的现金，需缴 20% 股息税。' },
      { term: '资本利得税', def: '卖出盈利的税，短持 45%、长持 25%。' },
      { term: '股息税', def: '股息到账前预扣的 20% 税款。' },
      { term: '政策利率', def: '城邦央行的基准利率，决定融资与债券定价。' },
      { term: '资本充足率', def: '银行资本与风险加权资产之比，监管下限 8%。' },
      { term: '存款保险', def: '按存款规模征收的征费，用于兜底破产银行。' },
      { term: '违约概率', def: '借款人一年内违约的可能性，随声誉与杠杆变化。' },
      { term: '违约损失率', def: '违约后无法收回的比例，本作取 45%。' },
      { term: '基准价', def: '标的的合理估值锚，价格围绕它做均值回归。' },
      { term: '波动率', def: '年化标准差，决定单日价格的代表性振幅。' },
      { term: '贝塔', def: '标的对本国宏观冲击的敏感度，1 为同步。' },
      { term: '漂移', def: '长期年化趋势修正，正数表示结构性走强。' },
      { term: '指数', def: '以一篮子标的计算的读数，本作不可直接交易。' },
      { term: '情绪', def: '新闻与事件累积的价格压力，每日衰减 20%。' },
      { term: '新闻强度', def: '事件的冲击量级，≥0.5 会在信息流标红。' },
      { term: '产业链', def: '上游原料到下游成品的投入产出关系，禁止成环。' },
      { term: '产能利用率', def: '产线实际产出与设计产能之比，越高成本越低。' },
      { term: '仓储费', def: '持有实物或库存按市值每日计提的费用。' },
      { term: '声誉档', def: '由评分换算的七档信誉等级，决定权限。' },
      { term: '排行榜', def: '按净资产排序的城邦交易员榜，每 60 个 tick 刷新。' }
    ]
  };

  /* ---------- v0.2.0 微结构引擎默认参数（guide §4.1；对象，随 MCData 深冻结） ---------- */
  var micro = {
    mmSpreadBps: 60,
    mmSkew: 0.6,
    mmInvCap: 2000,
    informedSkill: [0.3, 0.9],
    momRate: 0.15,
    conRate: 0.10,
    noiseRate: 0.5,
    instQty: [500, 3000]
  };

  /* ---------- v0.3.0 运营设施 6 类（guide §1.1 / §2.4；数值为契约冻结值） ---------- */
  var facilities = [
    { kind: 'mine',       name: '矿场',       desc: '在源石矿脉上开凿露天采场，产出赤金与燃料原料，扩建受矿脉储量约束。', baseCost: 60000,  baseUpkeep: 900,  baseYield: 2200, maxLevel: 5 },
    { kind: 'refinery',   name: '精炼厂',     desc: '把原矿与粗料炼成合金与燃料，炉温一停整条供应链都要跟着停。',           baseCost: 90000,  baseUpkeep: 1400, baseYield: 3200, maxLevel: 5 },
    { kind: 'logistics',  name: '物流枢纽',   desc: '货场、铁路线与调度塔合一，运力就是定价权，天灾季尤为吃紧。',           baseCost: 45000,  baseUpkeep: 700,  baseYield: 1500, maxLevel: 5 },
    { kind: 'datacenter', name: '数据清算中心', desc: '托管行情撮合与清算算力，为交易席位提供低延迟通道与数据服务。',         baseCost: 120000, baseUpkeep: 2200, baseYield: 4600, maxLevel: 5 },
    { kind: 'desk',       name: '交易席位',   desc: '买下的不只是柜台，更是做市与承销的牌照，牛市里日进斗金。',             baseCost: 70000,  baseUpkeep: 1100, baseYield: 2600, maxLevel: 5 },
    { kind: 'warehouse',  name: '仓储中心',   desc: '干仓与冷链仓位，囤货与交收的底座，收益稳健、维护低廉。',               baseCost: 35000,  baseUpkeep: 500,  baseYield: 1100, maxLevel: 5 }
  ];

  /* ---------- v0.3.0 公司财务/股权默认参数（公司可用自身字段覆盖；guide §1.1 / §2.2 / §2.3） ---------- */
  var companyFin = {
    shares: 1000000,
    revenueBase: 90000,
    costRatio: 0.62,
    taxRate: 0.21,
    payoutRatio: 0.30,
    boardSeats: 5,
    quarterDays: 90,
    seatThresholds: [0.05, 0.15, 0.30],
    controlThreshold: 0.50
  };

  /* ---------- v0.3.0 新闻类别：为每条事件模板落地 newsCat（kind → 新闻中心 6 类） ---------- */
  var NEWS_CAT_BY_KIND = {
    macro: 'macro',
    company: 'company',
    rumor: 'rumor',
    market: 'market',
    regulation: 'regulatory',
    supply: 'world'
  };
  events.forEach(function (ev) {
    if (!ev.newsCat) ev.newsCat = NEWS_CAT_BY_KIND[ev.kind] || 'macro';
  });

  /* ---------- 组装 + 深冻结 ---------- */
  var MCData = {
    version: '0.1.0-exp',
    meta: meta,
    countries: countries,
    instruments: instruments,
    companies: companies,
    events: events,
    products: products,
    chains: chains,
    insurance: insurance,
    help: help,
    micro: micro,
    facilities: facilities,
    companyFin: companyFin,
    enums: enums
  };
  meta.enums = enums;

  function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
    Object.getOwnPropertyNames(obj).forEach(function (k) { deepFreeze(obj[k]); });
    return Object.freeze(obj);
  }

  deepFreeze(MCData);
  root.MCData = MCData;
  if (typeof module !== 'undefined' && module.exports) module.exports = MCData;
})(typeof globalThis !== 'undefined' ? globalThis : this);
