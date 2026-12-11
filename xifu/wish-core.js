/* ==========================================================================
   福印连连 — 吉言库 / 福气结算 / 分享编码
   与渲染无关的纯逻辑，浏览器与 Node 共用（UMD）
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WishCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 吉言分级：金字（稀有）、红字（常见）。每句 4-6 字，押韵、好念。 */
  var WISHES = [
    { text: '家和万事兴', tier: 'gold', seal: '和' },
    { text: '岁岁皆平安', tier: 'gold', seal: '安' },
    { text: '福寿且康宁', tier: 'gold', seal: '寿' },
    { text: '五福临门', tier: 'gold', seal: '福' },
    { text: '金玉满堂', tier: 'gold', seal: '玉' },
    { text: '阖家团圆', tier: 'gold', seal: '圆' },
    { text: '万事如意', tier: 'red', seal: '意' },
    { text: '财源滚滚', tier: 'red', seal: '财' },
    { text: '心想事成', tier: 'red', seal: '成' },
    { text: '喜乐常伴', tier: 'red', seal: '喜' },
    { text: '前程似锦', tier: 'red', seal: '锦' },
    { text: '花开富贵', tier: 'red', seal: '贵' },
    { text: '一帆风顺', tier: 'red', seal: '顺' },
    { text: '吉星高照', tier: 'red', seal: '吉' },
    { text: '龙马精神', tier: 'red', seal: '龙' },
    { text: '诸事顺遂', tier: 'red', seal: '遂' }
  ];

  var GOLD_EVERY = 5;   // 每 5 次盖中出一枚「金章」，印出金字吉言
  var GOLD_BASE = 3;    // 第 4 个起出现金章

  /* 按盖中次数取吉言；金章从 gold 池取，普通从 red 池取，避免重复直到池子耗尽。 */
  function makeWishDeck(seed) {
    var s = seed || 20260101;
    var rand = function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    var gold = WISHES.filter(function (w) { return w.tier === 'gold'; }).slice();
    var red = WISHES.filter(function (w) { return w.tier === 'red'; }).slice();
    var draw = function (pool) {
      if (!pool.length) return null;
      return pool.splice(Math.floor(rand() * pool.length), 1)[0];
    };
    return {
      next: function (index) {
        var isGold = index >= GOLD_BASE && index % GOLD_EVERY === 0;
        var w = draw(isGold ? gold : red);
        if (!w) w = draw(isGold ? red : gold);
        if (!w) w = WISHES[Math.floor(rand() * WISHES.length)];
        return { text: w.text, tier: isGold ? 'gold' : 'red', seal: w.seal };
      }
    };
  }

  /* 福气值：命中率 60% + 中心精度 40%，再乘连击加成。 */
  function computeFortune(summary) {
    var hitPct = summary.hitPct || 0;
    var centerPct = summary.centerPct || 0;
    var comboBonus = Math.min(1.35, 1 + (summary.maxCombo || 0) * 0.012);
    var base = hitPct * 0.6 + centerPct * 0.4;
    return Math.round(base * 10 * comboBonus);
  }

  /* 福气等级：按福气值分档，给玩家一个可炫耀的头衔。 */
  function getFortuneRank(fortune) {
    if (fortune >= 1250) return { rank: '天官赐福', star: 5, color: '#c41622' };
    if (fortune >= 1000) return { rank: '五福临门', star: 4, color: '#d4520f' };
    if (fortune >= 750) return { rank: '金玉满堂', star: 3, color: '#b8860b' };
    if (fortune >= 500) return { rank: '吉星高照', star: 2, color: '#8a6d1f' };
    if (fortune >= 250) return { rank: '福气初绽', star: 1, color: '#6b7280' };
    return { rank: '初来乍到', star: 0, color: '#9ca3af' };
  }

  /* 用福气值估算「超越了多少人」，给传播一个具体钩子（纯娱乐曲线）。 */
  function getPercentile(fortune) {
    var pct = 100 / (1 + Math.exp(-(fortune - 780) / 210));
    return Math.max(3, Math.min(99, Math.round(pct)));
  }

  /* ---------------- 分享编码 ----------------
     链接形如 ?from=<昵称>&w=<吉言>&f=<福气>&r=<评级>
     用 encodeURIComponent 保证中文安全；解析时做长度与字符清洗，防注入。 */
  var MAX_NAME = 12;

  function sanitizeName(name) {
    var s = String(name == null ? '' : name).replace(/[\u0000-\u001f<>"'&]/g, '').trim();
    if (s.length > MAX_NAME) s = s.slice(0, MAX_NAME);
    return s;
  }

  function buildShareParams(payload) {
    var p = {};
    if (payload.name) p.from = sanitizeName(payload.name);
    if (payload.wish) p.w = String(payload.wish).slice(0, 20);
    if (payload.fortune != null) p.f = String(Math.round(payload.fortune));
    if (payload.rank) p.r = String(payload.rank).slice(0, 10);
    if (payload.count != null) p.n = String(Math.round(payload.count));
    return p;
  }

  function encodeShare(payload, baseUrl) {
    var params = buildShareParams(payload);
    var qs = Object.keys(params).map(function (k) {
      return k + '=' + encodeURIComponent(params[k]);
    }).join('&');
    var base = baseUrl || '';
    return qs ? base + '?' + qs : base;
  }

  /* 从 search 字符串解析邀请信息；无有效昵称或吉言则返回 null。 */
  function parseInvite(search) {
    var q = {};
    var s = String(search || '').replace(/^\?/, '');
    s.split('&').forEach(function (pair) {
      if (!pair) return;
      var i = pair.indexOf('=');
      if (i < 0) return;
      var k = decodeURIComponent(pair.slice(0, i));
      var v = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
      q[k] = v;
    });
    if (!q.from || !q.w) return null;
    return {
      name: sanitizeName(q.from),
      wish: String(q.w).slice(0, 20),
      fortune: q.f ? Math.max(0, parseInt(q.f, 10) || 0) : 0,
      rank: q.r ? String(q.r).slice(0, 10) : '',
      count: q.n ? Math.max(0, parseInt(q.n, 10) || 0) : 0
    };
  }

  /* 分享文案：不同平台给不同长度，微信偏情感、微博偏短。 */
  function shareText(payload, platform) {
    var name = payload.name || '我';
    var wish = payload.wish || '家和万事兴';
    var fortune = payload.fortune || 0;
    var pct = payload.percentile || getPercentile(fortune);
    if (platform === 'weibo') {
      return name + '在「福印连连」盖出了「' + wish + '」，福气值 ' + fortune + '，超过 ' + pct + '% 的人！来接福 →';
    }
    var who = (name && name !== '我') ? name + ' 在' : '我在';
    return who + '「福印连连」盖下「' + wish + '」，攒了 ' + fortune + ' 点福气，超过 ' + pct + '% 的人。\n你也来盖一方，把福气接下去 —— 据说集满吉言的人，今年会特别顺。';
  }

  return {
    WISHES: WISHES,
    GOLD_EVERY: GOLD_EVERY,
    GOLD_BASE: GOLD_BASE,
    makeWishDeck: makeWishDeck,
    computeFortune: computeFortune,
    getFortuneRank: getFortuneRank,
    getPercentile: getPercentile,
    sanitizeName: sanitizeName,
    encodeShare: encodeShare,
    parseInvite: parseInvite,
    shareText: shareText
  };
});
