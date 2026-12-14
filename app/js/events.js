/* MARGIN CALL · TALOS — 事件、新闻与情绪（无 DOM 依赖，可被 node 直接 require 测试）
 * 模板来源：MCData.events（60 条，字段 kind/scope/impactKey/direction/lo/hi/weight/magnitude/coeff/targets/cadence）
 * 唯一写入口：MC.events.push（journal 只能从这里写入）
 */
(function (root) {
  'use strict';
  var MC = root.MC = root.MC || {};
  var NS = {};

  function C() { return MC.CONST || {}; }
  function clamp(x, lo, hi) { x = x || 0; return x < lo ? lo : (x > hi ? hi : x); }
  function round2(x) { return Math.round((x || 0) * 100) / 100; }
  function round4(x) { return Math.round((x || 0) * 10000) / 10000; }
  function EPS() { return C().EPS || 1e-9; }
  function DATA() { return root.MCData || {}; }
  function rng() { return MC.rng; }

  var NEWS_CAP = 200;
  var JOURNAL_CAP = 500;

  /* ---------- v0.3.0 新闻中心分类 ---------- */
  var NEWS_CATS = ['macro', 'company', 'rumor', 'market', 'regulatory', 'world'];
  var CAT_BY_KIND = {
    macro: 'macro', company: 'company', rumor: 'rumor',
    market: 'market', regulation: 'regulatory', supply: 'world'
  };
  function catByKind(kind) { return CAT_BY_KIND[kind] || 'macro'; }

  function companyIdOfSym(S, sym) {
    if (!sym) return null;
    var list = (S && S.companies) || [];
    for (var i = 0; i < list.length; i++) {
      var co = list[i];
      if (co.sym === sym || co.ticker === sym || co.instrumentId === sym) return co.id;
    }
    var inst = (MC.market && MC.market.find) ? MC.market.find(S, sym) : null;
    if (inst && inst.companyId) return inst.companyId;
    return null;
  }

  /* ---------- journal：唯一写入口 ---------- */
  NS.push = function (S, entry) {
    if (!S) return null;
    var e = entry || {};
    if (!S.seq) S.seq = { news: 0, order: 0, trade: 0, journal: 0, claim: 0, loan: 0, call: 0 };
    var row = {
      id: 'j' + (++S.seq.journal),
      day: (S.clock && S.clock.day) || 0,
      hour: (S.clock && S.clock.hour) || 0,
      tick: (S.clock && S.clock.tick) || 0,
      kind: e.kind || 'system',
      level: e.level || 'info',
      text: e.text || '',
      amount: (typeof e.amount === 'number') ? round2(e.amount) : null,
      sym: e.sym || null,
      refId: e.refId || null
    };
    S.journal.push(row);
    while (S.journal.length > JOURNAL_CAP) S.journal.shift();
    return row;
  };

  NS.log = function (S, kind, level, text, amount, opts) {
    var o = opts || {};
    return NS.push(S, { kind: kind, level: level, text: text, amount: amount, sym: o.sym, refId: o.refId });
  };

  NS.all = function (S) { return (S && S.journal) ? S.journal.slice() : []; };
  NS.recent = function (S, n) {
    var a = NS.all(S);
    var k = n || 20;
    return a.length > k ? a.slice(a.length - k) : a;
  };
  NS.unread = function (S) {
    return (S.news || []).filter(function (x) { return !x.read; }).length;
  };
  NS.markRead = function (S, id) {
    var n = 0;
    for (var i = 0; i < (S.news || []).length; i++) {
      if (id == null || S.news[i].id === id) { if (!S.news[i].read) { S.news[i].read = true; n++; } }
    }
    return n;
  };

  /* ---------- 情绪向量 ---------- */
  function sent(S, sym) {
    if (!S.sentiment) S.sentiment = {};
    if (!S.sentiment[sym]) S.sentiment[sym] = { score: 0, magnitude: 0, pending: 0, day: (S.clock ? S.clock.day : 0) };
    return S.sentiment[sym];
  }

  NS.sentimentOf = function (S, sym) {
    if (!S || !S.sentiment) return 0;
    var v = S.sentiment[sym];
    if (v) return clamp(v.score || 0, -1, 1);
    v = S.sentiment['*'];
    return v ? clamp(v.score || 0, -1, 1) : 0;
  };

  NS.pendingOf = function (S, sym) {
    if (!S || !S.sentiment) return 0;
    var a = S.sentiment[sym], b = S.sentiment['*'];
    return round4(((a && a.pending) || 0) + ((b && b.pending) || 0));
  };

  NS.consumePending = function (S) {
    if (!S || !S.sentiment) return;
    for (var k in S.sentiment) {
      if (Object.prototype.hasOwnProperty.call(S.sentiment, k)) S.sentiment[k].pending = 0;
    }
  };

  function tagSentiment(S, sym, delta, mag) {
    var v = sent(S, sym);
    v.score = clamp(round4(v.score + delta), -1, 1);
    v.magnitude = clamp(round4(Math.max(v.magnitude * 0.5, Math.abs(delta))), 0, 2);
    v.pending = round4(clamp((v.pending || 0) + delta * (mag == null ? 1 : mag), -0.6, 0.6));
    v.day = S.clock ? S.clock.day : 0;
  }

  /* ---------- 新闻对象 ---------- */
  function pushNews(S, n) {
    if (!S.news) S.news = [];
    S.news.push(n);
    while (S.news.length > NEWS_CAP) S.news.shift();
    return n;
  }

  function fmt(str, vars) {
    if (!str) return '';
    return String(str).replace(/\{(\w+)\}/g, function (m, k) {
      return (vars && vars[k] != null) ? String(vars[k]) : m;
    });
  }

  /* 模板 scope 兼容两代数据：字符串（arch 原形）或对象 {type,...}（content 交付形） */
  function scopeType(t) {
    var s = t && t.scope;
    if (s && typeof s === 'object') return s.type || s.scopeKind || '';
    return s || (t && t.scopeKind) || '';
  }
  function scopeCountry(t) {
    var s = t && t.scope;
    return (s && typeof s === 'object' && s.countryId) ? s.countryId : null;
  }
  /* 抽取权重：pickWeight（正数，content 交付）优先，回退 |weight|，再回退 1 */
  function weightOf(t) {
    if (!t) return 1;
    if (t.pickWeight != null && t.pickWeight > 0) return Number(t.pickWeight);
    if (t.weight != null && t.weight !== 0) return Math.abs(Number(t.weight));
    return 1;
  }

  /* 选国家（宏观事件）：按 risk 加权，opts.countryId 可指定 */
  function pickCountry(S, opts) {
    var o = opts || {};
    var list = S.countries || [];
    if (!list.length) return null;
    if (o.countryId) {
      for (var i = 0; i < list.length; i++) if (list[i].id === o.countryId) return list[i];
    }
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += (list[i].risk || 30) + 20;
    var r = rng().next(S) * total;
    var acc = 0;
    for (i = 0; i < list.length; i++) {
      acc += (list[i].risk || 30) + 20;
      if (r <= acc) return list[i];
    }
    return list[list.length - 1];
  }

  /* 宏观落地：impactKey 以 pp 计；employment 走失业率 */
  NS.applyMacro = function (S, c, key, delta) {
    if (!c || !key) return 0;
    var d = Number(delta) || 0;
    if (key === 'rate') c.policyRate = round2(clamp((c.policyRate || 0) + d, 0, 30));
    else if (key === 'inflation') c.inflation = round2(clamp((c.inflation || 0) + d, -5, 40));
    else if (key === 'employment') c.unemployment = round2(clamp((c.unemployment || 0) - d, 1, 30));
    else if (key === 'gdp') c.growth = round2(clamp((c.growth || 0) + d, -12, 15));
    return d;
  };

  /* 生成一条新闻；tpl 可以是模板对象或模板 id */
  NS.spawn = function (S, tpl, opts) {
    var o = opts || {};
    var t = tpl;
    if (typeof tpl === 'string') {
      var list = DATA().events || [];
      for (var i = 0; i < list.length; i++) if (list[i].id === tpl) { t = list[i]; break; }
    }
    if (!t) return null;
    var dirSign = (t.direction === 'down') ? -1 : 1;
    var lo = (t.lo == null) ? 0.01 : Number(t.lo);
    var hi = (t.hi == null) ? lo : Number(t.hi);
    var x = round2(dirSign * (lo + (rng().next(S)) * (hi - lo)));

    var vars = { x: Math.abs(x), dir: dirSign > 0 ? '+' : '-' };
    var c = null, co = null, syms = [];
    var st = scopeType(t);

    if (st === 'country' || t.kind === 'macro') {
      c = pickCountry(S, { countryId: o.countryId || scopeCountry(t) });
      if (c) {
        vars.country = c.name;
        NS.applyMacro(S, c, t.impactKey || (t.impact && t.impact.key), dirSign * Math.abs(x) * (t.coeff == null ? 1 : t.coeff));
      }
    }
    /* 模板指定标的 */
    var targets = (t.targets || []).slice();
    if (o.targets && o.targets.length) targets = o.targets;
    for (var j = 0; j < targets.length; j++) {
      var tg = targets[j];
      if (!tg || !tg.sym) continue;
      syms.push(tg.sym);
      if (tg.pct) tagSentiment(S, tg.sym, tg.pct, (t.magnitude == null ? 1 : t.magnitude));
    }
    if (st === 'company' && syms.length) {
      var inst = MC.market ? MC.market.find(S, syms[0]) : null;
      vars.company = inst ? inst.name : syms[0];
    }
    /* 无 targets 的公司/市场事件：随机挑一个可交易标的 */
    if (!syms.length && (st === 'company' || st === 'market') && S.instruments) {
      var pool = [];
      for (var k = 0; k < S.instruments.length; k++) if (S.instruments[k].tradeable) pool.push(S.instruments[k]);
      if (pool.length) {
        var pick = pool[Math.floor(rng().next(S) * pool.length) % pool.length];
        syms.push(pick.sym);
        vars.company = pick.name;
        var mag = (t.magnitude == null ? 0.5 : t.magnitude);
        tagSentiment(S, pick.sym, dirSign * mag * 0.06, mag);
      }
    }
    /* 全局情绪（市场级事件） */
    var sigma = clamp(dirSign * (t.weight == null ? 0.1 : t.weight) * (t.magnitude == null ? 1 : t.magnitude), -0.6, 0.6);
    if (st !== 'company') tagSentiment(S, '*', sigma * 0.5, t.magnitude == null ? 1 : t.magnitude);

    var magnitude = round4(clamp(Math.abs(t.weight == null ? 0.1 : t.weight) * (t.magnitude == null ? 1 : t.magnitude) * 2, 0, 2));
    /* v0.3.0：新闻中心字段 cat / tone / companyId */
    var cat = t.newsCat || catByKind(t.kind);
    var tone = (t.tone != null) ? clamp(Number(t.tone) || 0, -1, 1)
      : round4(clamp(dirSign * Math.abs(t.weight == null ? 0.1 : t.weight) * (t.magnitude == null ? 1 : t.magnitude), -1, 1));
    var compId = (t.scope && t.scope.companyId) ? t.scope.companyId : null;
    if (!compId) {
      for (var ci = 0; ci < syms.length; ci++) {
        var cid0 = companyIdOfSym(S, syms[ci]);
        if (cid0) { compId = cid0; break; }
      }
    }
    var news = {
      id: 'n' + (++S.seq.news),
      day: S.clock ? S.clock.day : 0,
      hour: S.clock ? S.clock.hour : 0,
      kind: t.kind || 'macro',
      cat: cat,
      tone: tone,
      companyId: compId,
      scope: { type: st || 'market', syms: syms, countryId: c ? c.id : (o.countryId || null), companyId: compId },
      source: t.source || 'wire',
      title: fmt(t.title, vars),
      body: fmt(t.body, vars),
      sentiment: round4(dirSign * (t.weight == null ? 0.1 : t.weight) >= 0 ? Math.abs(t.weight == null ? 0.1 : t.weight) : -Math.abs(t.weight == null ? 0.1 : t.weight)),
      magnitude: magnitude,
      decayPerDay: C().SENT_DECAY || 0.2,
      impact: (t.impactKey || (t.impact && t.impact.key)) ? { key: t.impactKey || t.impact.key, direction: dirSign, delta: round2(dirSign * Math.abs(x) * (t.coeff == null ? 1 : t.coeff)), hit: c ? c.id : null } : null,
      highImpact: magnitude >= 0.5,
      rumor: o.rumor || null,
      read: false,
      tplId: t.id || null
    };
    pushNews(S, news);
    NS.log(S, 'news', news.highImpact ? 'warn' : 'info', news.title, 0, { sym: syms[0] || null, refId: news.id });
    return news;
  };

  /* ---------- 随机抽取 ---------- */
  function templates() { return DATA().events || []; }

  function eligible(S, t) {
    if (!t) return false;
    if (t.requiresListed && !(t.targets && t.targets.length) && !(S.companies && S.companies.length)) return false;
    return true;
  }

  NS.random = function (S, opts) {
    var o = opts || {};
    var list = templates().filter(function (t) { return eligible(S, t); });
    if (!list.length) return null;
    /* 权重：pickWeight（正数）优先，保证负情绪事件同样有概率被抽中 */
    var total = 0, i, w = [];
    for (i = 0; i < list.length; i++) { w[i] = weightOf(list[i]); total += w[i]; }
    var r = rng().next(S) * total;
    var acc = 0, t = list[list.length - 1];
    for (i = 0; i < list.length; i++) {
      acc += w[i];
      if (r <= acc) { t = list[i]; break; }
    }
    return NS.spawn(S, t, o);
  };

  /* ---------- 事件日历 ---------- */
  NS.calendar = function (S, days) {
    var n = days || 30;
    var d0 = (S.clock && S.clock.day) || 0;
    var out = [];
    var ex = (DATA().meta && DATA().meta.exchange) || {};
    for (var d = d0; d < d0 + n; d++) {
      if (d > 0 && d % 30 === 0) out.push({ day: d, kind: 'macro', id: 'cpi', title: 'CPI 公布' });
      if (d > 0 && d % 90 === 0) out.push({ day: d, kind: 'macro', id: 'gdp', title: 'GDP 与失业率公布' });
      for (var i = 0; i < (S.countries || []).length; i++) {
        var c = S.countries[i];
        if (c.nextMeetingDay === d) out.push({ day: d, kind: 'macro', id: 'meeting-' + c.id, title: c.name + ' 央行议息' });
      }
      for (var j = 0; j < (S.companies || []).length; j++) {
        var co = S.companies[j];
        var off = co.earningsOffset || 0;
        if (d > 0 && d % 90 === off) out.push({ day: d, kind: 'company', id: 'earnings-' + co.id, title: co.name + ' 财报' });
        var dv = co.dividend;
        if (dv && dv.exDay === d) out.push({ day: d, kind: 'dividend', id: 'exdiv-' + co.id, title: co.name + ' 除息' });
        if (dv && dv.payDay === d) out.push({ day: d, kind: 'dividend', id: 'div-' + co.id, title: co.name + ' 派息' });
      }
    }
    return { days: n, exchange: ex, items: out };
  };

  /* 央行议息：泰勒规则，单次最多 ±0.5pp */
  NS.centralBankMeeting = function (S, countryId) {
    var c = null;
    for (var i = 0; i < (S.countries || []).length; i++) if (S.countries[i].id === countryId) c = S.countries[i];
    if (!c) return null;
    var neutral = (c.target == null ? 2 : c.target) + 1.0;
    var taylor = neutral + 1.2 * ((c.inflation || 0) - (c.target == null ? 2 : c.target))
      - 0.5 * ((c.unemployment || 4.5) - 4.5) + 0.5 * (((c.growth || 0) - 2) / 2);
    var want = clamp(taylor, 0, 20);
    var delta = clamp(want - (c.policyRate || 0), -0.5, 0.5);
    delta = round2(delta);
    var before = c.policyRate;
    c.policyRate = round2(clamp((c.policyRate || 0) + delta, 0, 30));
    c.nextMeetingDay = ((S.clock && S.clock.day) || 0) + (C().MEETING_DAYS || 42);
    if (!S.countryHistory) S.countryHistory = [];
    S.countryHistory.push({ day: S.clock ? S.clock.day : 0, countryId: c.id, key: 'policyRate', from: before, to: c.policyRate });
    while (S.countryHistory.length > 240) S.countryHistory.shift();
    var tpl = {
      id: 'cb.' + c.id, kind: 'macro', scope: 'country', impactKey: null, direction: delta >= 0 ? 'up' : 'down',
      lo: Math.abs(delta), hi: Math.abs(delta), weight: delta >= 0 ? -0.3 : 0.2, magnitude: 0.5, coeff: 0,
      title: c.name + ' 央行' + (delta > 0 ? '加息' : (delta < 0 ? '降息' : '维持利率')) + ' ' + Math.abs(delta) + 'pp',
      body: '政策利率' + (before) + '% → ' + c.policyRate + '%。泰勒规则隐含利率 ' + round2(want) + '%。',
      source: 'wire', requiresListed: false, targets: [], tags: ['央行']
    };
    if (delta === 0) tpl.title = c.name + ' 央行维持利率 ' + c.policyRate + '%';
    var news = NS.spawn(S, tpl, { countryId: c.id });
    if (news) news.impact = { key: 'rate', direction: delta >= 0 ? 1 : -1, delta: Math.abs(delta), hit: c.id };
    return { countryId: c.id, delta: delta, rate: c.policyRate, news: news };
  };

  /* ---------- 传闻（55% 为真，3 天后结算） ---------- */
  NS.rumor = function (S, opts) {
    var o = opts || {};
    var list = templates().filter(function (t) { return t.kind === 'rumor' || scopeType(t) === 'company'; });
    if (!list.length) return null;
    var t = list[Math.floor(rng().next(S) * list.length) % list.length];
    var day = (S.clock && S.clock.day) || 0;
    var truth = rng().chance(S, C().RUMOR_TRUE_P || 0.55);
    var n = NS.spawn(S, t, {
      countryId: o.countryId,
      rumor: { trueChance: C().RUMOR_TRUE_P || 0.55, settleDay: day + (C().RUMOR_DAYS || 3), wasTrue: truth, pending: true }
    });
    if (n) {
      n.kind = 'rumor';
      n.cat = 'rumor';
      n.source = 'dark';
      n.title = '传' + n.title.replace(/^传/, '').replace(/^([^ ]{2,4})/, '$1') + (truth ? '' : '（存疑）');
    }
    return n;
  };

  NS.settleRumors = function (S) {
    var out = { confirmed: 0, denied: 0 };
    var day = (S.clock && S.clock.day) || 0;
    for (var i = 0; i < (S.news || []).length; i++) {
      var n = S.news[i];
      if (!n.rumor || !n.rumor.pending) continue;
      if (n.rumor.settleDay > day) continue;
      n.rumor.pending = false;
      n.rumor.settled = true;
      if (n.rumor.wasTrue) {
        out.confirmed++;
        n.title = '【证实】' + n.title.replace(/^【.*?】/, '').replace(/（存疑）$/, '');
        for (var j = 0; j < (n.scope.syms || []).length; j++) tagSentiment(S, n.scope.syms[j], n.sentiment * 0.6, n.magnitude);
      } else {
        out.denied++;
        n.title = '【澄清】' + n.title.replace(/^【.*?】/, '').replace(/（存疑）$/, '');
        for (var k = 0; k < (n.scope.syms || []).length; k++) tagSentiment(S, n.scope.syms[k], -n.sentiment * 0.4, n.magnitude);
        n.sentiment = round4(-n.sentiment * 0.5);
        n.magnitude = round4(n.magnitude * 0.5);
      }
      NS.log(S, 'rumor', 'info', n.title, 0, { sym: (n.scope.syms || [])[0] || null, refId: n.id });
    }
    return out;
  };

  /* ---------- 情绪衰减 ---------- */
  NS.decay = function (S) {
    var rate = C().SENT_DECAY || 0.2;
    var day = (S.clock && S.clock.day) || 0;
    for (var k in (S.sentiment || {})) {
      if (!Object.prototype.hasOwnProperty.call(S.sentiment, k)) continue;
      var v = S.sentiment[k];
      if (v.day === day) continue;
      v.score = clamp(round4(v.score * (1 - rate)), -1, 1);
      v.magnitude = round4(Math.max(0, v.magnitude * (1 - rate)));
      if (Math.abs(v.score) < 0.02 && v.magnitude < 0.02 && !(v.pending)) v.score = 0;
    }
    for (var i = 0; i < (S.news || []).length; i++) {
      var n = S.news[i];
      if (!n.magnitude) continue;
      n.magnitude = round4(n.magnitude * (1 - rate));
    }
  };

  /* ---------- 每日事件推进（P2） ---------- */
  NS.tick = function (S, opts) {
    var o = opts || {};
    var out = { fired: [], meetings: [], rumors: [], settled: null, day: (S.clock && S.clock.day) || 0 };
    if (!S) return out;
    if (!S.seq) S.seq = { news: 0, order: 0, trade: 0, journal: 0, claim: 0, loan: 0, call: 0 };
    var day = out.day;

    /* 1. 日历事件 */
    if (day > 0 && day % 90 === 0) {
      var ng = NS.spawn(S, {
        id: 'macro.gdp', kind: 'macro', scope: 'country', impactKey: 'gdp', direction: (S.countries[0].growth >= (C().POTENTIAL_GROWTH || 2)) ? 'up' : 'down',
        lo: 0.2, hi: 0.6, weight: 0.2, magnitude: 0.6, coeff: 1, source: 'wire',
        title: '{country} 季度 GDP 公布', body: '当季增速与失业率同步公布，市场重估降息路径。'
      });
      if (ng) out.fired.push(ng.id);
      var nu = NS.spawn(S, {
        id: 'macro.unemp', kind: 'macro', scope: 'country', impactKey: 'employment', direction: 'up',
        lo: 0.1, hi: 0.3, weight: -0.12, magnitude: 0.5, coeff: 1, source: 'wire',
        title: '{country} 失业率公布', body: '失业率小幅变动，工资黏性仍是通胀最后一公里。'
      });
      if (nu) out.fired.push(nu.id);
    }
    if (day > 0 && day % 30 === 0) {
      var nc = NS.spawn(S, {
        id: 'macro.cpi', kind: 'macro', scope: 'country', impactKey: 'inflation', direction: 'up',
        lo: 0.05, hi: 0.4, weight: -0.2, magnitude: 0.45, coeff: 1, source: 'wire',
        title: '{country} CPI 同比变动 {x}pp', body: '核心通胀黏在目标上方，折现率分母再度受压。'
      });
      if (nc) out.fired.push(nc.id);
    }
    /* 央行议息 */
    for (var i = 0; i < (S.countries || []).length; i++) {
      var c = S.countries[i];
      if (c.nextMeetingDay == null) c.nextMeetingDay = day + (C().MEETING_DAYS || 42);
      if (day > 0 && c.nextMeetingDay === day) {
        var m = NS.centralBankMeeting(S, c.id);
        if (m) out.meetings.push({ countryId: c.id, delta: m.delta, rate: m.rate });
      }
    }
    /* 公司财报：EPS 随供应链毛利与情绪小幅调整 */
    if (day > 0) {
      for (var j = 0; j < (S.companies || []).length; j++) {
        var co = S.companies[j];
        if ((co.earningsOffset || 0) !== day % 90) continue;
        var drift = 1 + ((MC.rng.next(S)) - 0.5) * 0.08;
        co.epsPrev = co.eps;
        co.eps = round2(co.eps * drift);
        if (!S.stats) S.stats = {};
        NS.log(S, 'company', 'info', co.name + ' 财报：EPS ' + co.eps + '（前值 ' + co.epsPrev + '）', 0, { refId: co.id, sym: co.sym });
      }
    }

    /* 2. 随机事件：1 条，35% 概率再来 1 条 */
    if (!o.noRandom && !o.force) {
      var n1 = NS.random(S);
      if (n1) out.fired.push(n1.id);
      if (MC.rng && MC.rng.chance(S, C().EVENT_EXTRA_P || 0.35)) {
        var n2 = NS.random(S);
        if (n2) out.fired.push(n2.id);
      }
    } else if (o.force && o.force.length) {
      for (var f = 0; f < o.force.length; f++) {
        var nf = NS.spawn(S, o.force[f]);
        if (nf) out.fired.push(nf.id);
      }
    }

    /* 3. 传闻：每 7 天 1 条 */
    if (!o.noRumor && day > 0 && day % (C().RUMOR_INTERVAL || 7) === 0) {
      var r = NS.rumor(S);
      if (r) out.rumors.push(r.id);
    }

    /* 4. 传闻结算 */
    var st = NS.settleRumors(S);
    out.settled = st;

    /* 5. 情绪衰减 */
    NS.decay(S);
    S.meta = S.meta || {};
    S.meta.lastEventDay = day;
    return out;
  };

  /* UI 用：最近事件的轻量视图 */
  NS.feed = function (S, opts) {
    var o = opts || {};
    var n = o.limit || 12;
    var kind = o.kind || null;
    var out = [];
    var a = (S.news || []).slice().reverse();
    for (var i = 0; i < a.length && out.length < n; i++) {
      if (kind && a[i].kind !== kind) continue;
      out.push({
        id: a[i].id, day: a[i].day, hour: a[i].hour, kind: a[i].kind,
        cat: a[i].cat || catByKind(a[i].kind), tone: (typeof a[i].tone === 'number') ? a[i].tone : (a[i].sentiment || 0),
        companyId: a[i].companyId != null ? a[i].companyId : ((a[i].scope && a[i].scope.companyId) || null),
        source: a[i].source,
        title: a[i].title, body: a[i].body, sentiment: a[i].sentiment, magnitude: a[i].magnitude,
        highImpact: a[i].highImpact, syms: a[i].scope.syms || [], read: a[i].read, rumor: a[i].rumor
      });
    }
    return out;
  };

  NS.scoreTrend = function (S) {
    return (S.stats && S.stats.trend) ? S.stats.trend.slice(-30) : [];
  };

  /* ============================================================
   * v0.3.0 · 新闻中心 API（MC.news）
   * ============================================================ */
  var NEWS = {};
  NEWS.categories = NEWS_CATS.slice();
  NEWS.catByKind = catByKind;

  NEWS.view = function (n) {
    if (!n) return null;
    return {
      id: n.id, day: n.day, hour: n.hour, kind: n.kind,
      cat: n.cat || catByKind(n.kind),
      source: n.source || 'wire',
      title: n.title || '', body: n.body || '',
      tone: (typeof n.tone === 'number') ? n.tone : (Number(n.sentiment) || 0),
      companyId: n.companyId != null ? n.companyId : ((n.scope && n.scope.companyId) || null),
      sentiment: n.sentiment, magnitude: n.magnitude,
      highImpact: !!n.highImpact,
      syms: (n.scope && n.scope.syms) ? n.scope.syms.slice() : [],
      read: !!n.read, rumor: n.rumor || null, tplId: n.tplId || null,
      scope: n.scope ? { type: n.scope.type, syms: (n.scope.syms || []).slice(), countryId: n.scope.countryId || null, companyId: n.scope.companyId || null } : null
    };
  };

  /* 旧档迁移：补齐缺失的 cat/tone/companyId/read（幂等） */
  NEWS.normalize = function (S) {
    if (!S) return [];
    if (!Array.isArray(S.news)) S.news = [];
    if (!Array.isArray(S.journal)) S.journal = [];
    for (var i = 0; i < S.news.length; i++) {
      var n = S.news[i];
      if (!n || typeof n !== 'object') continue;
      if (typeof n.read !== 'boolean') n.read = !!n.read;
      if (!n.cat) n.cat = catByKind(n.kind);
      if (typeof n.tone !== 'number' || !isFinite(n.tone)) n.tone = clamp(Number(n.sentiment) || 0, -1, 1);
      if (!Object.prototype.hasOwnProperty.call(n, 'companyId')) {
        var cid = (n.scope && n.scope.companyId) || null;
        if (!cid) {
          var sc = (n.scope && n.scope.syms) || [];
          for (var j = 0; j < sc.length; j++) {
            var cid1 = companyIdOfSym(S, sc[j]);
            if (cid1) { cid = cid1; break; }
          }
        }
        n.companyId = cid;
      }
      if (n.scope && typeof n.scope === 'object' && n.scope.companyId == null && n.companyId) n.scope.companyId = n.companyId;
    }
    return S.news;
  };

  NEWS.list = function (S, opts) {
    var o = opts || {};
    if (!S) return [];
    NEWS.normalize(S);
    var arr = S.news || [];
    var cat = o.cat || null;
    var cid = o.companyId || null;
    var q = (o.q != null) ? String(o.q).trim().toLowerCase() : '';
    var unreadOnly = !!o.unreadOnly;
    var limit = arr.length;
    if (o.limit != null && isFinite(Number(o.limit))) {
      limit = Math.floor(Number(o.limit));
      if (limit < 0) limit = 0;
    }
    var out = [];
    for (var i = arr.length - 1; i >= 0 && out.length < limit; i--) {
      var n = arr[i];
      if (!n) continue;
      if (cat && n.cat !== cat) continue;
      if (cid && n.companyId !== cid) {
        var sc = (n.scope && n.scope.syms) || [];
        if (sc.indexOf(cid) < 0) continue;
      }
      if (unreadOnly && n.read) continue;
      if (q) {
        var hay = (String(n.title || '') + '\n' + String(n.body || '')).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      out.push(NEWS.view(n));
    }
    return out;
  };

  NEWS.unread = function (S) { return NS.unread(S); };

  NEWS.markRead = function (S, id) {
    if (!S) return 0;
    if (id == null) return NEWS.markAllRead(S);
    var n = 0;
    for (var i = 0; i < (S.news || []).length; i++) {
      var it = S.news[i];
      if (it.id === id && !it.read) { it.read = true; n++; }
    }
    return n;
  };

  NEWS.markAllRead = function (S) {
    if (!S) return 0;
    var n = 0;
    for (var i = 0; i < (S.news || []).length; i++) {
      var it = S.news[i];
      if (!it.read) { it.read = true; n++; }
    }
    return n;
  };

  NEWS.summary = function (S) {
    var out = { total: 0, unread: 0, byCat: {} };
    for (var c = 0; c < NEWS_CATS.length; c++) out.byCat[NEWS_CATS[c]] = 0;
    if (!S || !Array.isArray(S.news)) return out;
    for (var i = 0; i < S.news.length; i++) {
      var n = S.news[i];
      if (!n) continue;
      out.total++;
      if (!n.read) out.unread++;
      var cat = n.cat || catByKind(n.kind);
      out.byCat[cat] = (out.byCat[cat] || 0) + 1;
    }
    return out;
  };

  root.MC.news = NEWS;
  root.MC.events = NS;
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
