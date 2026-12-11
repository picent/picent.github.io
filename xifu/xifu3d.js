/* ==========================================================================
   豕印工坊 — 火漆浮雕压印仪式
   移植 HNK-09 的三层渲染工艺：程序化纹理 + 双 PMREM 环境 + 实时形变蜡几何
   three.js UMD 版，零外部资源，离线可用
   ========================================================================== */
(function () {
'use strict';

if (!window.THREE) {
  document.getElementById('loading').textContent = 'three.js 未加载，请确认 vendor/three.min.js 存在';
  return;
}
var THREE = window.THREE;
var Wish = window.WishCore;

/* ---------- 工具 ---------- */
var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
var lerp = function (a, b, t) { return a + (b - a) * t; };
var smoothstep = function (a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
var SRGB = (THREE.sRGBEncoding !== undefined) ? THREE.sRGBEncoding : THREE.SRGBColorSpace;
function setSRGB(tex) {
  if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
  else if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------- 程序化 ASMR 音效（无外部文件） ---------- */
var Sound = {
  ctx: null, noiseBuf: null, squeezeSrc: null, squeezeGain: null, squeezeFilter: null,
  ensure: function () {
    if (!this.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      var len = Math.floor(this.ctx.sampleRate * 2);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      var d = this.noiseBuf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone: function (freq, dur, type, vol, slide) {
    this.ensure(); if (!this.ctx) return;
    var t = this.ctx.currentTime;
    var o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.08, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise: function (dur, filterType, freq, vol, q) {
    this.ensure(); if (!this.ctx || !this.noiseBuf) return;
    var t = this.ctx.currentTime;
    var s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuf; s.loop = true;
    f.type = filterType || 'bandpass'; f.frequency.value = freq; f.Q.value = q || 1;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.05, t + Math.min(0.03, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.ctx.destination); s.start(t); s.stop(t + dur + 0.02);
  },
  /* 盖印判定音：按品质给不同音高，像敲磬 */
  judge: function (quality) {
    this.ensure(); if (!this.ctx) return;
    var conf = {
      PERFECT: { f: 1046, f2: 1568, v: .11, d: .22 },
      GREAT: { f: 880, f2: 1320, v: .085, d: .17 },
      GOOD: { f: 660, f2: 990, v: .07, d: .14 },
      MISS: { f: 220, f2: 150, v: .05, d: .18 }
    }[quality] || { f: 700, f2: 900, v: .06, d: .15 };
    var t = this.ctx.currentTime;
    [conf.f, conf.f2].forEach(function (freq, i) {
      var o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = i ? 'sine' : 'triangle';
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(.0001, t);
      g.gain.exponentialRampToValueAtTime(conf.v / (i + 1), t + .006);
      g.gain.exponentialRampToValueAtTime(.0001, t + conf.d);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + conf.d + .02);
    }, this);
  },
  brassPick: function () {
    this.tone(1180, 0.16, 'triangle', 0.055, 680);
    this.tone(2360, 0.09, 'sine', 0.022);
    this.noise(0.07, 'highpass', 3200, 0.02, 0.7);
  },
  waxPress: function (p) {
    this.waxSqueeze(p || .8);
    this.noise(.16, 'bandpass', 760, .045, 1.5);
    this.tone(150, .18, 'sine', .05, 70);
  },
  waxDrop: function () {
    this.tone(180, 0.22, 'sine', 0.11, 62);
    this.noise(0.12, 'lowpass', 520, 0.035, 0.8);
  },
  waxSqueeze: function (p) {
    this.ensure(); if (!this.ctx) return;
    var t = this.ctx.currentTime;
    if (!this.squeezeSrc) {
      var s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      s.buffer = this.noiseBuf; s.loop = true;
      f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 1.6;
      g.gain.value = 0.0001;
      s.connect(f); f.connect(g); g.connect(this.ctx.destination); s.start(t);
      this.squeezeSrc = s; this.squeezeFilter = f; this.squeezeGain = g;
    }
    this.squeezeFilter.frequency.setTargetAtTime(360 + p * 520, t, 0.05);
    this.squeezeGain.gain.setTargetAtTime(0.004 + p * 0.030, t, 0.05);
  },
  squeezeOff: function () {
    if (!this.ctx || !this.squeezeGain) return;
    this.squeezeGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
  },
  waxSeat: function () {
    this.tone(96, 0.28, 'sine', 0.16, 44);
    this.tone(210, 0.11, 'triangle', 0.05, 120);
    this.noise(0.14, 'lowpass', 340, 0.045, 1);
  },
  waxPeel: function () {
    this.noise(0.4, 'bandpass', 900, 0.06, 2.2);
    this.tone(520, 0.3, 'sine', 0.025, 1400);
  },
  washiGlide: function (v) {
    this.noise(0.5, 'bandpass', 1600, 0.035 * (v || 1), 0.9);
    this.noise(0.34, 'highpass', 4200, 0.014, 0.6);
  }
};

/* 音频在无输出设备的浏览器里可能抛异常；绝不能让声音问题中断游戏逻辑 */
['ensure', 'judge', 'tone', 'noise', 'brassPick', 'waxDrop', 'waxPress', 'waxSqueeze',
 'squeezeOff', 'waxSeat', 'waxPeel', 'washiGlide', 'finish'].forEach(function (k) {
  var fn = Sound[k];
  if (typeof fn !== 'function') return;
  Sound[k] = function () {
    try { return fn.apply(Sound, arguments); } catch (e) { return undefined; }
  };
});

/* ---------- 渲染器 / 场景 / 相机 ---------- */
var stageWrap = document.getElementById('stageWrap');
var canvas = document.getElementById('gl');
var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;
else if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

var scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);
var camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 80);
camera.position.set(0, 0.25, 8.6);
camera.lookAt(0, 0, 0);

/* 双摄影棚环境 —— 黄铜用亮画廊、蜡用暗棚聚光 */
function buildStudioEnv(bg, panels, blur) {
  var pmrem = new THREE.PMREMGenerator(renderer);
  var envScene = new THREE.Scene();
  envScene.background = new THREE.Color(bg);
  panels.forEach(function (p) {
    var m = new THREE.Mesh(new THREE.PlaneGeometry(p[0], p[1]), new THREE.MeshBasicMaterial({ color: p[2], side: THREE.DoubleSide }));
    m.position.set(p[3][0], p[3][1], p[3][2]);
    m.lookAt(p[4] || [0, 0, 0]);
    envScene.add(m);
  });
  var rt = pmrem.fromScene(envScene, blur);
  pmrem.dispose();
  return rt.texture;
}
var galleryEnv = buildStudioEnv(0xe6e4df, [
  [26, 16, 0xffffff, [0, 11.5, 2]], [14, 15, 0xfffdf9, [-12, 5.2, 5.5]],
  [14, 15, 0xf4f6fb, [12, 4.0, 5.5]], [18, 10, 0xf7f6f2, [0, -1, 13]],
  [26, 4.2, 0x12100e, [0, 3.2, -11]], [26, 3.2, 0x1c1915, [0, -4.4, -10]],
  [4.6, 16, 0x14110e, [-10.2, 0, -2.2]], [4.6, 16, 0x161310, [10.2, 0, -2.2]],
  [24, 12, 0xd8d3c9, [0, -11, 0]]
], 0.022);
var waxEnv = buildStudioEnv(0x180305, [
  [6.2, 4.0, 0xffffff, [4.6, 9.6, 6.2]], [4.8, 5.8, 0xfff7f0, [-9.6, 6.4, 4.4]],
  [3.6, 7.2, 0xf4f7ff, [10.4, 2.8, 3.2]], [6.8, 2.0, 0xffc6cc, [0, -8.8, 5.4]],
  [14, 14, 0x4c0409, [0, 0, -11]]
], 0.016);
scene.environment = galleryEnv;

scene.add(new THREE.HemisphereLight(0xfffdf8, 0xe2dcd2, 0.65));
var keyLight = new THREE.DirectionalLight(0xfffcf5, 1.72); keyLight.position.set(4.4, 6.8, 7.4); scene.add(keyLight);
var rimLight = new THREE.DirectionalLight(0xeef4ff, 0.72); rimLight.position.set(-5.8, 4.0, 4.2); scene.add(rimLight);
var warmFill = new THREE.DirectionalLight(0xffe6cc, 0.44); warmFill.position.set(4.5, -2.8, 5.4); scene.add(warmFill);

/* ---------- 纹理 1：拉丝黄铜 ---------- */
function makeBrassMaps(radial) {
  var sz = 512, c = document.createElement('canvas'); c.width = c.height = sz;
  var x = c.getContext('2d'); x.fillStyle = '#d8c796'; x.fillRect(0, 0, sz, sz);
  var bc = document.createElement('canvas'); bc.width = bc.height = sz;
  var bx = bc.getContext('2d'); bx.fillStyle = '#808080'; bx.fillRect(0, 0, sz, sz);
  if (radial) {
    var cx = sz / 2, cy = sz / 2;
    for (var r = 1.5; r < sz * 0.54; r += 1) {
      var v = Math.sin(r * 2.6) * 4.5 + (Math.random() - 0.5) * 8;
      x.strokeStyle = 'rgba(' + clamp(Math.round(218 + v), 190, 242) + ',' + clamp(Math.round(202 + v * .9), 174, 224) + ',' + clamp(Math.round(154 + v * .72), 128, 178) + ',.62)';
      x.lineWidth = 1; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke();
      var bv = clamp(Math.round(128 + v * 6), 65, 192);
      bx.strokeStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')'; bx.lineWidth = 1;
      bx.beginPath(); bx.arc(cx, cy, r, 0, Math.PI * 2); bx.stroke();
    }
    var sh = x.createLinearGradient(0, 0, sz, sz);
    sh.addColorStop(0, 'rgba(255,252,240,.18)'); sh.addColorStop(.5, 'rgba(105,88,48,.12)'); sh.addColorStop(1, 'rgba(255,250,232,.18)');
    x.fillStyle = sh; x.fillRect(0, 0, sz, sz);
  } else {
    for (var y = 0; y < sz; y++) {
      var v2 = Math.sin(y * 3.4) * 2.8 + Math.sin(y * .9) * 1.4 + (Math.random() - .5) * 9;
      x.fillStyle = 'rgb(' + clamp(Math.round(216 + v2), 186, 240) + ',' + clamp(Math.round(199 + v2 * .9), 170, 222) + ',' + clamp(Math.round(150 + v2 * .72), 124, 176) + ')';
      x.fillRect(0, y, sz, 1);
      var bv2 = clamp(Math.round(128 + v2 * 6.5), 60, 196);
      bx.fillStyle = 'rgb(' + bv2 + ',' + bv2 + ',' + bv2 + ')'; bx.fillRect(0, y, sz, 1);
    }
  }
  var map = setSRGB(new THREE.CanvasTexture(c)); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  var bump = new THREE.CanvasTexture(bc); bump.wrapS = bump.wrapT = THREE.RepeatWrapping; bump.anisotropy = 8;
  return { map: map, bump: bump };
}

/* ---------- 纹理 2：越前和纸（棉纸凹凸 + 楮纤维） ---------- */
function makeWashiMaps() {
  var sz = 1024, cc = document.createElement('canvas'); cc.width = cc.height = sz;
  var x = cc.getContext('2d');
  var g = x.createLinearGradient(0, 0, sz, sz);
  g.addColorStop(0, '#f2ede3'); g.addColorStop(.5, '#eae3d5'); g.addColorStop(1, '#dfd6c5');
  x.fillStyle = g; x.fillRect(0, 0, sz, sz);
  var hc = document.createElement('canvas'); hc.width = hc.height = sz;
  var hx = hc.getContext('2d'); hx.fillStyle = '#808080'; hx.fillRect(0, 0, sz, sz);
  var seed = 4242, rand = function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  var i, px, py, rr, bright;
  for (i = 0; i < 950; i++) {
    px = rand() * sz; py = rand() * sz; rr = 10 + rand() * 34; bright = rand() > .5;
    x.fillStyle = bright ? 'rgba(255,253,248,.065)' : 'rgba(165,152,130,.055)';
    x.beginPath(); x.arc(px, py, rr, 0, Math.PI * 2); x.fill();
    hx.fillStyle = bright ? 'rgba(235,235,235,.12)' : 'rgba(30,30,30,.12)';
    hx.beginPath(); hx.arc(px, py, rr, 0, Math.PI * 2); hx.fill();
  }
  for (i = 0; i < 3800; i++) {
    px = rand() * sz; py = rand() * sz; rr = 2.2 + rand() * 6; bright = rand() > .5;
    hx.fillStyle = bright ? 'rgba(240,240,240,.16)' : 'rgba(25,25,25,.16)';
    hx.beginPath(); hx.arc(px, py, rr, 0, Math.PI * 2); hx.fill();
  }
  for (i = 0; i < 4200; i++) {
    px = rand() * sz; py = rand() * sz;
    var ang = rand() * Math.PI * 2, len = 7 + rand() * 24, kind = rand();
    if (kind > .985) { x.strokeStyle = 'rgba(132,114,88,.38)'; x.lineWidth = 1.2 + rand() * .9; }
    else if (kind > .48) { x.strokeStyle = 'rgba(255,253,247,.22)'; x.lineWidth = .7 + rand() * .9; }
    else { x.strokeStyle = 'rgba(155,142,120,.16)'; x.lineWidth = .7 + rand() * .9; }
    x.beginPath(); x.moveTo(px, py);
    x.quadraticCurveTo(px + Math.cos(ang + .35) * len * .5, py + Math.sin(ang + .35) * len * .5, px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    x.stroke();
    hx.strokeStyle = kind > .5 ? 'rgba(245,245,245,.24)' : 'rgba(28,28,28,.20)'; hx.lineWidth = 1.1;
    hx.beginPath(); hx.moveTo(px, py); hx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); hx.stroke();
  }
  for (i = 0; i < 18000; i++) {
    px = rand() * sz; py = rand() * sz; var a = .03 + rand() * .04;
    x.fillStyle = rand() > .5 ? 'rgba(255,254,250,' + a + ')' : 'rgba(138,126,108,' + a + ')'; x.fillRect(px, py, 1.8, 1.8);
    hx.fillStyle = rand() > .5 ? 'rgba(220,220,220,.18)' : 'rgba(42,42,42,.18)'; hx.fillRect(px, py, 2, 2);
  }
  var hd = hx.getImageData(0, 0, sz, sz).data;
  var nc = document.createElement('canvas'); nc.width = nc.height = sz;
  var nx = nc.getContext('2d'), ni = nx.createImageData(sz, sz), strength = 3.6;
  for (var y = 0; y < sz; y++) {
    var ym = (y - 1 + sz) % sz, yp = (y + 1) % sz;
    for (var xx = 0; xx < sz; xx++) {
      var xm = (xx - 1 + sz) % sz, xp2 = (xx + 1) % sz;
      var dx = (hd[(y * sz + xp2) * 4] - hd[(y * sz + xm) * 4]) / 255 * strength;
      var dy = (hd[(yp * sz + xx) * 4] - hd[(ym * sz + xx) * 4]) / 255 * strength;
      var nX = -dx, nY = dy, nZ = 1, inv = 1 / Math.sqrt(nX * nX + nY * nY + 1), idx = (y * sz + xx) * 4;
      ni.data[idx] = Math.round((nX * inv * .5 + .5) * 255);
      ni.data[idx + 1] = Math.round((nY * inv * .5 + .5) * 255);
      ni.data[idx + 2] = Math.round((nZ * inv * .5 + .5) * 255); ni.data[idx + 3] = 255;
    }
  }
  nx.putImageData(ni, 0, 0);
  return { map: setSRGB(new THREE.CanvasTexture(cc)), normal: new THREE.CanvasTexture(nc) };
}

/* ---------- 蜡色调色板 ---------- */
var WAX_COLORS = [
  { floor: [102, 5, 8], ridge: [70, 10, 8], glow: [30, 2, 2], molten: ['#88070f', '#a40c16', '#c41622'], sss: [.34, .015, .022] },
  { floor: [92, 8, 42], ridge: [76, 16, 34], glow: [30, 4, 12], molten: ['#6d0e33', '#911547', '#b82160'], sss: [.30, .02, .13] },
  { floor: [104, 44, 8], ridge: [88, 58, 12], glow: [36, 16, 2], molten: ['#8a420c', '#b5651d', '#d68a2c'], sss: [.34, .13, .015] },
  { floor: [20, 21, 25], ridge: [34, 35, 40], glow: [26, 27, 32], molten: ['#16181c', '#24262c', '#34363d'], sss: [.10, .10, .13] }
];
var brassSideMaps = makeBrassMaps(false), brassTopMaps = makeBrassMaps(true), washiMaps = makeWashiMaps();

/* 竖排祝福语浮雕：字距按圆章内径均分，描边加粗笔画让模糊后不断笔 */
function drawWishText(ctx, S) {
  var text = String(wishText || '');
  if (!text) return;
  var n = text.length;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 横排：≤4 字单行；5-6 字分两行。字比竖排大得多，浮雕更清楚
  var lines;
  if (n <= 4) {
    lines = [text];
  } else if (n === 5) {
    lines = [text.slice(0, 2), text.slice(2)];      // 2 + 3
  } else {
    var half = Math.ceil(n / 2);
    lines = [text.slice(0, half), text.slice(half)]; // 3 + 3
  }
  var maxPerLine = Math.max.apply(null, lines.map(function (l) { return l.length; }));

  // 字号由最长行决定，保证整行塞进圆内（可用宽约 1.94S）
  var fs = Math.min(S * 0.60, (S * 1.66) / Math.max(1, maxPerLine));
  var lineGap = fs * 1.22;
  var top = -((lines.length - 1) * lineGap) / 2;

  ctx.font = '700 ' + Math.round(fs) + 'px "PingFang SC", "Microsoft YaHei", "Heiti SC", sans-serif';
  ctx.lineWidth = 0;   // 细描边：保留字内空隙，浮雕才不糊成一坨
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var yy = top + i * lineGap;
    var chars = line.split('');
    var charGap = fs * 1.13;
    var startX = -((chars.length - 1) * charGap) / 2;
    for (var j = 0; j < chars.length; j++) {
      var xx = startX + j * charGap;
      ctx.strokeText(chars[j], xx, yy);
      ctx.fillText(chars[j], xx, yy);
    }
  }
}

/* ---------- 纹理 3：印章浮雕（四种印面 × 四种蜡色） ---------- */
function drawSealMask(ctx, S) {
  var cx = SEAL_SZ / 2, cy = SEAL_SZ / 2;   // 跟随画布尺寸，不能写死
  ctx.save(); ctx.translate(cx, cy); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  // 文字印面：双圈外移减细，给字留出呼吸空间
  if (wishText) {
    ctx.lineWidth = 20; ctx.beginPath(); ctx.arc(0, 0, S * 1.24, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, S * 1.13, 0, Math.PI * 2); ctx.stroke();
    drawWishText(ctx, S);
    ctx.restore();
    return;
  }

  // 图案印面的双圈
  ctx.lineWidth = 22; ctx.beginPath(); ctx.arc(0, 0, S * 1.19, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(0, 0, S * 1.06, 0, Math.PI * 2); ctx.stroke();

  if (sealIndex === 0) {
    /* 豕：猪头浮雕 —— 耳、眯眼、猪鼻 */
    ctx.fillStyle = '#fff';
    // 耳朵
    ctx.beginPath(); ctx.moveTo(-S * .70, -S * .26); ctx.quadraticCurveTo(-S * .92, -S * .90, -S * .30, -S * .58); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(S * .70, -S * .26); ctx.quadraticCurveTo(S * .92, -S * .90, S * .30, -S * .58); ctx.closePath(); ctx.fill();
    // 脸
    ctx.beginPath(); ctx.ellipse(0, -S * .02, S * .64, S * .58, 0, 0, Math.PI * 2); ctx.fill();
    // 挖出眯眼（凹）
    ctx.strokeStyle = '#000'; ctx.lineWidth = S * .085;
    ctx.beginPath(); ctx.moveTo(-S * .40, -S * .10); ctx.quadraticCurveTo(-S * .26, S * .03, -S * .11, -S * .10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(S * .40, -S * .10); ctx.quadraticCurveTo(S * .26, S * .03, S * .11, -S * .10); ctx.stroke();
    // 猪鼻（凸）
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(0, S * .26, S * .27, S * .19, 0, 0, Math.PI * 2); ctx.fill();
    // 鼻孔（凹）
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.ellipse(-S * .10, S * .26, S * .043, S * .060, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(S * .10, S * .26, S * .043, S * .060, 0, 0, Math.PI * 2); ctx.fill();
    // 嘴（凹）
    ctx.strokeStyle = '#000'; ctx.lineWidth = S * .035;
    ctx.beginPath(); ctx.arc(0, S * .38, S * .15, .12 * Math.PI, .88 * Math.PI); ctx.stroke();
  } else if (sealIndex === 3) {
    /* 爪：猪蹄印 */
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(0, S * .22, S * .42, S * .34, 0, 0, Math.PI * 2); ctx.fill();
    [[-.44, -.34, -.32], [-.15, -.54, -.12], [.16, -.54, .12], [.45, -.34, .32]].forEach(function (p) {
      ctx.beginPath(); ctx.ellipse(S * p[0], S * p[1], S * .135, S * .175, p[2], 0, Math.PI * 2); ctx.fill();
    });
  } else {
    /* 福 / 囍：汉字浮雕 */
    var ch = sealIndex === 1 ? '福' : '囍';
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 ' + Math.round(S * 1.55) + 'px "Songti SC", "SimSun", "Noto Serif CJK SC", serif';
    ctx.fillText(ch, 0, S * .06);
    // 四角小装饰
    ctx.lineWidth = S * .035;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (p) {
      ctx.beginPath();
      ctx.moveTo(p[0] * S * .86, p[1] * S * .72); ctx.lineTo(p[0] * S * .86, p[1] * S * .58);
      ctx.moveTo(p[0] * S * .72, p[1] * S * .86); ctx.lineTo(p[0] * S * .58, p[1] * S * .86);
      ctx.stroke();
    });
  }

  ctx.restore();
}

var sealMaps = null, sealIndex = 0, waxIndex = 0, wishText = '';
// 512px 足够蜡面分辨率，生成约 45ms，可在每轮间隙即时重建
var SEAL_SZ = 1024;
function makeSealMaps() {
  var sz = SEAL_SZ, S = SEAL_SZ * 0.352, cx = SEAL_SZ / 2, cy = SEAL_SZ / 2;
  var maskC = document.createElement('canvas'); maskC.width = maskC.height = sz;
  var mctx = maskC.getContext('2d'); mctx.fillStyle = '#000'; mctx.fillRect(0, 0, sz, sz);
  drawSealMask(mctx, S);

  var hc = document.createElement('canvas'); hc.width = hc.height = sz;
  var hx = hc.getContext('2d'); hx.fillStyle = '#242424'; hx.fillRect(0, 0, sz, sz);
  hx.globalCompositeOperation = 'lighter';
  var blurScale = SEAL_SZ / 1024;
  if (wishText) {
    // 文字笔画细：模糊半径再收一档，保住笔画之间的空隙
    hx.globalAlpha = .26; hx.filter = 'blur(' + (3.6 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
    hx.globalAlpha = .34; hx.filter = 'blur(' + (1.3 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
    hx.globalAlpha = .44; hx.filter = 'blur(' + (0.4 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
  } else {
    hx.globalAlpha = .28; hx.filter = 'blur(' + (12 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
    hx.globalAlpha = .34; hx.filter = 'blur(' + (5 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
    hx.globalAlpha = .36; hx.filter = 'blur(' + (1.8 * blurScale) + 'px)'; hx.drawImage(maskC, 0, 0);
  }
  hx.filter = 'none'; hx.globalAlpha = 1; hx.globalCompositeOperation = 'source-over';

  var hd = hx.getImageData(0, 0, sz, sz).data;
  var nc = document.createElement('canvas'); nc.width = nc.height = sz;
  var nx = nc.getContext('2d'), ni = nx.createImageData(sz, sz);
  var ac = document.createElement('canvas'); ac.width = ac.height = sz;
  var ax = ac.getContext('2d'), ai = ax.createImageData(sz, sz);
  var rc = document.createElement('canvas'); rc.width = rc.height = sz;
  var rx = rc.getContext('2d'), ri = rx.createImageData(sz, sz);
  var mc = document.createElement('canvas'); mc.width = mc.height = sz;
  var mx = mc.getContext('2d'); mx.fillStyle = '#080808'; mx.fillRect(0, 0, sz, sz);
  var col = WAX_COLORS[waxIndex], nStrength = wishText ? 5.0 : 5.4;
  for (var y = 0; y < sz; y++) {
    var ym = Math.max(0, y - 1), yp = Math.min(sz - 1, y + 1);
    for (var xx = 0; xx < sz; xx++) {
      var xm = Math.max(0, xx - 1), xp = Math.min(sz - 1, xx + 1);
      var hval = hd[(y * sz + xx) * 4] / 255;
      var dx = (hd[(y * sz + xp) * 4] - hd[(y * sz + xm) * 4]) / 255 * nStrength;
      var dy = (hd[(yp * sz + xx) * 4] - hd[(ym * sz + xx) * 4]) / 255 * nStrength;
      var flow = (Math.sin(xx * .045 + y * .03) + Math.cos(xx * .025 - y * .05)) * .018;
      var nX = -dx + flow, nY = dy - flow, nZ = 1, inv = 1 / Math.sqrt(nX * nX + nY * nY + 1), idx = (y * sz + xx) * 4;
      ni.data[idx] = Math.round((nX * inv * .5 + .5) * 255);
      ni.data[idx + 1] = Math.round((nY * inv * .5 + .5) * 255);
      ni.data[idx + 2] = Math.round((nZ * inv * .5 + .5) * 255); ni.data[idx + 3] = 255;

      var rad = Math.sqrt(Math.pow((xx - cx) / (sz * .5), 2) + Math.pow((y - cy) / (sz * .5), 2));
      var ridge = smoothstep(.18, .85, hval);
      var groove = Math.exp(-Math.pow((rad - .92) / .06, 2)) * .28;
      var glow = smoothstep(.95, 1.08, rad);
      ai.data[idx] = clamp(Math.round((col.floor[0] + ridge * col.ridge[0] + glow * col.glow[0]) * (1 - groove)), 4, 235);
      ai.data[idx + 1] = clamp(Math.round((col.floor[1] + ridge * col.ridge[1] + glow * col.glow[1]) * (1 - groove)), 2, 235);
      ai.data[idx + 2] = clamp(Math.round((col.floor[2] + ridge * col.ridge[2] + glow * col.glow[2]) * (1 - groove)), 2, 235);
      ai.data[idx + 3] = 255;
      var rv = Math.round((.20 - ridge * .055) * 255);
      ri.data[idx] = ri.data[idx + 1] = ri.data[idx + 2] = rv; ri.data[idx + 3] = 255;
    }
  }
  nx.putImageData(ni, 0, 0); ax.putImageData(ai, 0, 0); rx.putImageData(ri, 0, 0);

  // 熔化态（未压印）径向渐变蜡面
  var moltenC = document.createElement('canvas'); moltenC.width = moltenC.height = sz;
  var mg = moltenC.getContext('2d');
  var grd = mg.createRadialGradient(cx, cy, 40, cx, cy, sz * .5);
  grd.addColorStop(0, col.molten[0]); grd.addColorStop(.68, col.molten[1]); grd.addColorStop(1, col.molten[2]);
  mg.fillStyle = grd; mg.fillRect(0, 0, sz, sz);

  // 真金属 24k 金箔微粒
  var seed = 2026, rand = function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (var k = 0; k < 44; k++) {
    var ang = rand() * Math.PI * 2, dist = (.14 + Math.pow(rand(), .72) * .80) * (sz * .46);
    var fx = cx + Math.cos(ang) * dist, fy = cy + Math.sin(ang) * dist;
    var fs = 2.6 + rand() * 6, rot = rand() * Math.PI, gold = rand() > .35 ? '#ffeba8' : '#f2ca68';
    function flake(c, fill) {
      c.save(); c.translate(fx, fy); c.rotate(rot); c.fillStyle = fill; c.beginPath();
      c.moveTo(-fs, -fs * .35); c.lineTo(fs * .65, -fs * .85); c.lineTo(fs * .95, fs * .45); c.lineTo(-fs * .55, fs * .72);
      c.closePath(); c.fill(); c.restore();
    }
    flake(ax, gold); flake(mg, gold); flake(mx, '#b0b0b0'); flake(rx, '#242424');
  }

  var HS = 128, hg = new Float32Array(HS * HS);
  for (var gy = 0; gy < HS; gy++) {
    var sy = Math.min(sz - 1, Math.floor(gy / (HS - 1) * (sz - 1)));
    for (var gx = 0; gx < HS; gx++) {
      var sx = Math.min(sz - 1, Math.floor(gx / (HS - 1) * (sz - 1)));
      hg[gy * HS + gx] = hd[(sy * sz + sx) * 4] / 255;
    }
  }
  var normalMap = new THREE.CanvasTexture(nc), embossAlb = setSRGB(new THREE.CanvasTexture(ac));
  var moltenAlb = setSRGB(new THREE.CanvasTexture(moltenC));
  [normalMap, embossAlb, moltenAlb].forEach(function (t) { t.anisotropy = 8; });
  return {
    normalMap: normalMap, embossAlbedo: embossAlb, moltenAlbedo: moltenAlb,
    roughnessMap: new THREE.CanvasTexture(rc), metalnessMap: new THREE.CanvasTexture(mc),
    hGrid: hg, hGridSz: HS
  };
}
wishText = '家和万事兴';
sealMaps = makeSealMaps();

/* ---------- 3D 物件 ---------- */
var root = new THREE.Group(); scene.add(root);
var cardAssembly = new THREE.Group(); cardAssembly.rotation.order = 'YXZ'; root.add(cardAssembly);
var CARD_W = 2.42, CARD_H = 3.04;

function deckleCardShape(w, h) {
  var hw = w / 2, hh = h / 2, pts = [], seg = 56;
  function deckle(t, s) {
    return Math.sin(t * 21 + s) * .013 + Math.sin(t * 53 + s * 2.3) * .0075 + Math.cos(t * 119 + s * 4.1) * .0042 + Math.sin(t * 211 + s * 1.7) * .0022;
  }
  var i, t;
  for (i = 0; i < seg; i++) { t = i / seg; pts.push(new THREE.Vector2(lerp(-hw, hw, t), -hh + deckle(t, 1.1))); }
  for (i = 0; i < seg; i++) { t = i / seg; pts.push(new THREE.Vector2(hw + deckle(t, 3.7), lerp(-hh, hh, t))); }
  for (i = 0; i < seg; i++) { t = i / seg; pts.push(new THREE.Vector2(lerp(hw, -hw, t), hh + deckle(t, 6.2))); }
  for (i = 0; i < seg; i++) { t = i / seg; pts.push(new THREE.Vector2(-hw + deckle(t, 8.9), lerp(hh, -hh, t))); }
  var shape = new THREE.Shape(); shape.moveTo(pts[0].x, pts[0].y);
  for (i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
  shape.closePath(); return shape;
}
var washiGeo = new THREE.ExtrudeGeometry(deckleCardShape(CARD_W, CARD_H), {
  depth: .044, bevelEnabled: true, bevelThickness: .012, bevelSize: .010, bevelSegments: 2
});
washiGeo.rotateX(-Math.PI / 2); washiGeo.translate(0, -.044, 0);
var wp = washiGeo.attributes.position, wuv = washiGeo.attributes.uv;
for (var wi = 0; wi < wp.count; wi++) wuv.setXY(wi, wp.getX(wi) / CARD_W + .5, wp.getZ(wi) / CARD_H + .5);
var washiMat = new THREE.MeshStandardMaterial({
  map: washiMaps.map, normalMap: washiMaps.normal, normalScale: new THREE.Vector2(1.65, 1.65), roughness: .92, metalness: 0
});
var washiMesh = new THREE.Mesh(washiGeo, washiMat); washiMesh.userData.part = 'card'; cardAssembly.add(washiMesh);

/* 卡片表面实时接触阴影（MultiplyBlending，仅在纸面内） */
var shadowU = { uSquish: { value: 0 }, uDrop: { value: 1 }, uH: { value: .76 }, uX: { value: .22 }, uVis: { value: 1 } };
var shadowMat = new THREE.ShaderMaterial({
  uniforms: shadowU, transparent: true, depthWrite: false, blending: THREE.MultiplyBlending,
  vertexShader: 'varying vec2 vP; void main(){ vP=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: [
    'precision highp float; varying vec2 vP;',
    'uniform float uSquish,uDrop,uH,uX,uVis;',
    'float lobe(float th,float s){ float b=sin(th*2.0+.6)*.030+sin(th*3.0-.9)*.024+cos(th*5.0+1.4)*.014;',
    ' float q=sin(th*3.0+.45)*.048+sin(th*2.0+1.9)*.038+sin(th*4.0-1.15)*.032+cos(th*5.0+2.05)*.022; return 1.0+mix(b,q,s); }',
    'void main(){',
    ' float em=smoothstep(1.16,1.04,abs(vP.x))*smoothstep(1.46,1.34,abs(vP.y));',
    ' vec2 wp=vP-vec2(0.0,.02); vec2 sh=wp-vec2(-.045,.045);',
    ' float r=length(sh), th=atan(sh.y,sh.x);',
    ' float mr=mix(.62,.82,smoothstep(0.0,1.0,uSquish))*uDrop*lobe(th,uSquish);',
    ' float wc=smoothstep(mr+.14,mr-.02,r), wd=smoothstep(mr+.045,mr-.04,r);',
    ' vec3 wt=mix(vec3(1.0),vec3(.68,.56,.54),wc*.42); wt=mix(wt,vec3(.36,.24,.24),wd*.46);',
    ' vec2 bc=vec2(uX-.34*uH,.02+.28*uH); float br=length(vP-bc);',
    ' float bl=.20+uH*.46; float bs=smoothstep(.58+bl,.12,br)*smoothstep(2.4,0.0,uH)*uVis;',
    ' float bi=mix(.34,.16,clamp(uH/1.2,0.0,1.0)); vec3 bt=mix(vec3(1.0),vec3(.56,.54,.50),bs*bi);',
    ' gl_FragColor=vec4(mix(vec3(1.0),wt*bt,em),1.0); }'
  ].join('\n')
});
var shadowGeo = new THREE.PlaneGeometry(CARD_W * .96, CARD_H * .96); shadowGeo.rotateX(-Math.PI / 2);
var shadowMesh = new THREE.Mesh(shadowGeo, shadowMat); shadowMesh.position.y = .0145; cardAssembly.add(shadowMesh);

/* 实时形变蜡几何 */
var WR = 68, WS = 128;
function makeWaxGeo() {
  var nv = 1 + WR * WS, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), meta = new Float32Array(nv * 2), idx = [], v = 1, s;
  uv[0] = .5; uv[1] = .5;
  for (var r = 1; r <= WR; r++) {
    var nr = r / WR;
    for (s = 0; s < WS; s++) {
      var th = s / WS * Math.PI * 2;
      meta[v * 2] = nr; meta[v * 2 + 1] = th;
      uv[v * 2] = .5 + Math.cos(th) * nr * .49; uv[v * 2 + 1] = .5 - Math.sin(th) * nr * .49; v++;
    }
  }
  for (s = 0; s < WS; s++) { var n = (s + 1) % WS; idx.push(0, 1 + n, 1 + s); }
  for (var r2 = 1; r2 < WR; r2++) {
    var b0 = 1 + (r2 - 1) * WS, b1 = 1 + r2 * WS;
    for (s = 0; s < WS; s++) { var nn = (s + 1) % WS; idx.push(b0 + s, b0 + nn, b1 + nn); idx.push(b0 + s, b1 + nn, b1 + s); }
  }
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.userData.meta = meta; return g;
}
var waxGeo = makeWaxGeo();
var waxMat = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, map: sealMaps.moltenAlbedo, normalMap: sealMaps.normalMap,
  normalScale: new THREE.Vector2(0, 0), roughnessMap: sealMaps.roughnessMap, roughness: .94,
  metalnessMap: sealMaps.metalnessMap, metalness: 1, clearcoat: 1, clearcoatRoughness: .055,
  envMap: waxEnv, envMapIntensity: 1.22, reflectivity: 1
});
waxMat.onBeforeCompile = function (sh) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', [
    'float sssRim=pow(1.0-clamp(dot(normalize(normal),normalize(vViewPosition)),0.0,1.0),2.5);',
    'gl_FragColor.rgb+=vec3(' + WAX_COLORS[waxIndex].sss.join(',') + ')*sssRim*(1.0-metalnessFactor);',
    '#include <dithering_fragment>'
  ].join('\n'));
};
var waxMesh = new THREE.Mesh(waxGeo, waxMat); waxMesh.position.set(0, .0135, .02); waxMesh.userData.part = 'wax'; cardAssembly.add(waxMesh);

function sampleHeight(u, v) {
  var N = sealMaps.hGridSz, fx = clamp(u, 0, 1) * (N - 1), fy = clamp(1 - v, 0, 1) * (N - 1);
  var x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(N - 1, x0 + 1), y1 = Math.min(N - 1, y0 + 1);
  var tx = fx - x0, ty = fy - y0, g = sealMaps.hGrid;
  return lerp(lerp(g[y0 * N + x0], g[y0 * N + x1], tx), lerp(g[y1 * N + x0], g[y1 * N + x1], tx), ty);
}
function waxLobe(th, sq) {
  return 1 + lerp(
    Math.sin(th * 2 + .6) * .030 + Math.sin(th * 3 - .9) * .024 + Math.cos(th * 5 + 1.4) * .014,
    Math.sin(th * 3 + .45) * .048 + Math.sin(th * 2 + 1.9) * .038 + Math.sin(th * 4 - 1.15) * .032 + Math.cos(th * 5 + 2.05) * .022, sq);
}
function updateWax(sqAmt, embAmt, drop) {
  var sq = clamp(sqAmt, 0, 1), emb = clamp(embAmt, 0, 1);
  var pos = waxGeo.attributes.position, uv = waxGeo.attributes.uv, meta = waxGeo.userData.meta;
  var footR = .56, outerBase = lerp(.62, .82, smoothstep(0, 1, sq)) * drop, i;
  for (i = 0; i < pos.count; i++) {
    var nr = meta[i * 2], th = meta[i * 2 + 1], lobe = waxLobe(th, sq), maxR = outerBase * lobe, r = nr * maxR;
    var x = Math.cos(th) * r, z = Math.sin(th) * r;
    var dome = smoothstep(1, .72, nr), rim = Math.exp(-Math.pow((nr - .72) / .16, 2)) * .028;
    var liquidH = (.118 * Math.pow(dome, .42) + rim) * drop;
    var inner = smoothstep(footR + .035, footR - .045, r);
    var cc = lerp(footR + .10, (footR + maxR) * .52, .78), cw = Math.max(.095, (maxR - footR) * .46);
    var bump = Math.exp(-Math.pow((r - cc) / cw, 2)), roll = smoothstep(1, .84, nr);
    var hm = 1 + Math.sin(th * 3 + .5) * .12 + Math.cos(th * 5 - .8) * .08;
    var stamped = (.048 + bump * .172 * hm) * Math.pow(roll, .46);
    var y = lerp(liquidH, lerp(stamped, .070, inner), smoothstep(0, 1, sq));
    var span = footR * 2.18, su = .5 + x / span, sv = .5 - z / span;
    uv.setXY(i, clamp(su, .01, .99), clamp(sv, .01, .99));
    if (emb > .01 && r < footR * 1.02) {
      var sh = sampleHeight(su, sv), mask = smoothstep(footR * 1.02, footR * .88, r);
      // 文字印面加深浮雕，让笔画立起来更清晰
      y += (sh - .18) * (wishText ? .050 : .058) * emb * mask;
    }
    if (nr > .96) y *= smoothstep(1, .96, nr);
    pos.setXYZ(i, x, Math.max(0, y), z);
  }
  pos.needsUpdate = true; uv.needsUpdate = true; waxGeo.computeVertexNormals();
  var target = emb > .35 ? sealMaps.embossAlbedo : sealMaps.moltenAlbedo;
  if (waxMat.map !== target) { waxMat.map = target; waxMat.needsUpdate = true; }
  var ns = smoothstep(.20, .95, emb) * (wishText ? 1.25 : 2.45); waxMat.normalScale.set(ns, ns);
}

/* 黄铜印章（CNC 车削轮廓） */
/* 真黄铜：基色偏饱和，靠环境贴图里的暗板刻出明暗条纹；
   不再叠加高倍 envMapIntensity，避免整块金属被白环境冲成奶油色 */
var brassSide = new THREE.MeshStandardMaterial({ color: 0xc9a961, map: brassSideMaps.map, bumpMap: brassSideMaps.bump, bumpScale: .008, metalness: .95, roughness: .26, envMap: galleryEnv, envMapIntensity: 1.0 });
var brassTop = new THREE.MeshStandardMaterial({ color: 0xd4b672, map: brassTopMaps.map, bumpMap: brassTopMaps.bump, bumpScale: .006, metalness: .95, roughness: .24, envMap: galleryEnv, envMapIntensity: 1.0 });
var brassDie = new THREE.MeshStandardMaterial({ color: 0xbfa058, normalMap: sealMaps.normalMap, normalScale: new THREE.Vector2(-1.6, -1.6), metalness: .95, roughness: .28, envMap: galleryEnv, envMapIntensity: .95 });
/* 矮胖的火漆印章形态：底盘宽、握柄短，视觉上不会挡住蜡面 */
var lathePts = [
  [.001, 0], [.560, 0], [.588, .024], [.588, .238], [.562, .272], [.448, .284],
  [.424, .296], [.434, .322], [.434, .965], [.406, .995], [.001, .995]
].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
var hankoGroup = new THREE.Group(); root.add(hankoGroup);
var hankoMesh = new THREE.Mesh(new THREE.LatheGeometry(lathePts, 80), brassSide); hankoMesh.userData.part = 'hanko'; hankoGroup.add(hankoMesh);
var topCap = new THREE.Mesh(new THREE.CircleGeometry(.386, 80), brassTop); topCap.rotation.x = -Math.PI / 2; topCap.position.y = .996; topCap.userData.part = 'hanko'; hankoGroup.add(topCap);
var dieFace = new THREE.Mesh(new THREE.CircleGeometry(.552, 64), brassDie); dieFace.rotation.x = Math.PI / 2; dieFace.position.y = -.002; dieFace.userData.part = 'hanko'; hankoGroup.add(dieFace);
var hitProxy = new THREE.Mesh(new THREE.CylinderGeometry(.70, .70, 1.1, 20), new THREE.MeshBasicMaterial({ visible: false }));
hitProxy.position.y = .52; hitProxy.userData.part = 'hanko'; hankoGroup.add(hitProxy);

/* ---------- 状态机 ---------- */
var sim = {
  mode: 'ready', time: 0, press: 0, pressTarget: 0, squish: 0, emboss: 0, drop: 1,
  lift: 0, focus: 0, holdTime: 0, holding: false, autoRelease: false, freezeLift: false,
  playedPress: false, playedSeat: false, playedPeel: false, playedGlide: false,
  tiltX: 0, tiltY: 0, dragTiltX: 0, dragTiltY: 0, smTiltX: 0, smTiltY: 0,
  drag: null, dragStart: { x: 0, y: 0 }, dragPress: 0, pointer: new THREE.Vector2(0, 0), tiltLock: false,
  sealed: 0
};
var lastWaxKey = '';
function syncWax(force) {
  var key = sim.squish.toFixed(4) + '|' + sim.emboss.toFixed(4) + '|' + sim.drop.toFixed(4);
  if (!force && key === lastWaxKey) return;
  lastWaxKey = key; updateWax(sim.squish, sim.emboss, sim.drop);
}
function setPhase(num, name) {
  var n = document.getElementById('phaseNum');
  if (n) n.textContent = num;
  var m = document.getElementById('phaseName');
  if (m) m.textContent = name;
}
function resetSeal(playDrop) {
  sim.mode = 'ready'; setPhase('01 · READY', '待印');
  sim.freezeLift = false; sim.press = sim.pressTarget = sim.squish = sim.emboss = sim.lift = sim.focus = sim.holdTime = 0;
  sim.drop = playDrop ? .08 : 1; sim.holding = false; sim.autoRelease = false; sim.drag = null;
  sim.playedPress = sim.playedSeat = sim.playedPeel = sim.playedGlide = false;
  Sound.squeezeOff(); canvas.classList.remove('grabbing', 'hover');
  syncWax(true); if (playDrop) Sound.waxDrop();
}
function liftOff() {
  if (sim.mode === 'lifting' || sim.mode === 'inspect') return;
  sim.mode = 'lifting'; setPhase('03 · RELEASE', '揭起');
  sim.holding = false; sim.drag = null; Sound.squeezeOff(); canvas.classList.remove('grabbing', 'hover');
  if (!sim.playedPeel) { sim.playedPeel = true; Sound.waxPeel(); }
}
var onSealDone = null;   // 游戏层注入：一轮压印完成
function finish() {
  sim.sealed++;
  if (onSealDone) onSealDone();
  else showToast('封存完成 · 第 ' + sim.sealed + ' 枚');
}

/* ---------- 交互 ---------- */
var raycaster = new THREE.Raycaster();
var hitMeshes = [hitProxy, hankoMesh, waxMesh, washiMesh];
function ndc(e) {
  var r = canvas.getBoundingClientRect();
  return new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1));
}
function hitTest(p) {
  root.updateMatrixWorld(true); raycaster.setFromCamera(p, camera);
  var hits = raycaster.intersectObjects(hitMeshes, false), i;
  for (i = 0; i < hits.length; i++) if (hits[i].object.userData.part === 'hanko') return 'hanko';
  for (i = 0; i < hits.length; i++) if (hits[i].object.userData.part === 'wax') return 'wax';
  return hits.length ? hits[0].object.userData.part : null;
}
/* 点按画面 = 盖印（由游戏层接管判定与流程） */
function tap() {
  Sound.ensure();
  if (window.__xifuTap) window.__xifuTap();
}
canvas.addEventListener('pointerdown', function (e) { e.preventDefault(); tap(); });
window.addEventListener('keydown', function (e) {
  if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); tap(); }
});
canvas.addEventListener('pointermove', function (e) {
  var p = ndc(e); sim.pointer.copy(p);
  canvas.classList.remove('hover');
  if (sim.mode === 'ready' || sim.mode === 'pressing' || sim.mode === 'seated') canvas.classList.add('hover');
});

/* 供游戏层调用：立刻以指定速度压印 */
function pressNow(speed) {
  sim.speed = speed || 2.4;
  sim.mode = 'pressing'; setPhase('02 · PRESSING', '压印');
  sim.holding = true; sim.autoRelease = true;
  sim.playedPress = sim.playedSeat = sim.playedPeel = sim.playedGlide = false;
  Sound.brassPick();
}
/* 设定印面文字并重建纹理（512px，约 45ms） */
function setWishText(text) {
  wishText = String(text || '');
  rebuildSealMaps();
}
function rebuildSealMaps() {
  var old = sealMaps;
  sealMaps = makeSealMaps();
  // 释放上一组纹理，否则反复切换会耗尽显存导致上下文丢失
  if (old) {
    [old.normalMap, old.embossAlbedo, old.moltenAlbedo, old.roughnessMap, old.metalnessMap].forEach(function (t) {
      if (t && t.dispose) t.dispose();
    });
  }
  waxMat.normalMap = sealMaps.normalMap; waxMat.roughnessMap = sealMaps.roughnessMap;
  waxMat.metalnessMap = sealMaps.metalnessMap; brassDie.normalMap = sealMaps.normalMap;
  waxMat.onBeforeCompile = function (sh) {
    sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', [
      'float sssRim=pow(1.0-clamp(dot(normalize(normal),normalize(vViewPosition)),0.0,1.0),2.5);',
      'gl_FragColor.rgb+=vec3(' + WAX_COLORS[waxIndex].sss.join(',') + ')*sssRim*(1.0-metalnessFactor);',
      '#include <dithering_fragment>'
    ].join('\n'));
  };
  waxMat.needsUpdate = true; brassDie.needsUpdate = true;
  waxMat.map = sim.emboss > .35 ? sealMaps.embossAlbedo : sealMaps.moltenAlbedo;
  lastWaxKey = ''; syncWax(true);
}
var toastTimer = null;
function showToast(msg) {
  var t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1400);
}

/* ---------- 物理与动画 ---------- */
function physics(dt) {
  var d = Math.min(.04, Math.max(.002, dt)); sim.time += d;
  if (!sim.tiltLock) {
    sim.tiltX = lerp(sim.tiltX, clamp(sim.pointer.x, -1, 1), Math.min(1, d * 6));
    sim.tiltY = lerp(sim.tiltY, clamp(sim.pointer.y, -1, 1), Math.min(1, d * 6));
  }
  if (sim.drag !== 'tilt') {
    sim.dragTiltX = lerp(sim.dragTiltX, 0, Math.min(1, d * 6.5));
    sim.dragTiltY = lerp(sim.dragTiltY, 0, Math.min(1, d * 6.5));
  }
  var yaw = clamp(sim.tiltX * .28 + sim.dragTiltX * .62, -.78, .78);
  var pitch = clamp(-sim.tiltY * .20 - sim.dragTiltY * .48, -.56, .56);
  sim.smTiltX = lerp(sim.smTiltX, yaw, Math.min(1, d * 10));
  sim.smTiltY = lerp(sim.smTiltY, pitch, Math.min(1, d * 10));

  if (sim.drop < .999) { sim.drop = lerp(sim.drop, 1, Math.min(1, d * 8.5)); if (sim.drop > .995) sim.drop = 1; }

  var spd = sim.speed || 1;
  if (sim.mode === 'pressing') {
    if (sim.holding) sim.pressTarget = clamp(sim.pressTarget + d * 1.48 * spd, 0, 1);
    sim.press = lerp(sim.press, sim.pressTarget, Math.min(1, d * 11));
    var contact = smoothstep(.36, 1, sim.press);
    if (contact > .06 && !sim.playedPress) { sim.playedPress = true; Sound.waxPress(.88); }
    if (contact > .1) Sound.waxSqueeze(sim.press);
    sim.squish = Math.max(sim.squish, contact);
    sim.emboss = Math.max(sim.emboss, smoothstep(.55, .96, sim.press));
    if (sim.press >= .91 && !sim.playedSeat) { sim.playedSeat = true; Sound.waxSeat(); }
    if (sim.press >= .975) {
      sim.press = 1; sim.squish = sim.emboss = 1; sim.mode = 'seated';
      setPhase('02 · SEATED', '落定'); Sound.squeezeOff();
    }
  } else if (sim.mode === 'seated') {
    sim.holdTime += d;
    if (sim.autoRelease && sim.holdTime > .36 / spd) { sim.autoRelease = false; liftOff(); }
  } else if (sim.mode === 'lifting' && !sim.freezeLift) {
    sim.lift = clamp(sim.lift + d * 1.35 * spd, 0, 1);
    if (sim.lift > .42) {
      if (!sim.playedGlide) { sim.playedGlide = true; Sound.washiGlide(.75); }
      sim.focus = clamp(sim.focus + d * 1.25 * spd, 0, 1);
    }
    if (sim.lift >= .99 && sim.focus >= .99) {
      sim.mode = 'inspect'; setPhase('04 · EMBOSSED', '成品'); finish();
    }
  } else if (sim.mode === 'inspect') {
    sim.lift = 1; sim.focus = lerp(sim.focus, 1, Math.min(1, d * 8));
  } else {
    sim.press = lerp(sim.press, sim.pressTarget, Math.min(1, d * 10));
  }
  syncWax(false);

  var portrait = camera.aspect < .72, f = smoothstep(0, 1, sim.focus);
  var tablePitch = .62 + sim.smTiltY * .24, tableYaw = -.14 + sim.smTiltX * .36;
  var heroPitch = Math.PI * .5 - .08 + sim.smTiltY * .76, heroYaw = -.22 + sim.smTiltX * .86;
  // 整体下移，把画面上半部留给飞行纸片与开场文案
  cardAssembly.position.set(0, lerp(-1.34, -.64, f), lerp(.25, portrait ? .55 : .95, f));
  cardAssembly.rotation.set(lerp(tablePitch, heroPitch, f), lerp(tableYaw, heroYaw, f), 0);
  // 成品端详时进一步推近，让印章文字看清
  var inspectZoom = wishText ? 1.34 : 1.12;
  cardAssembly.scale.setScalar(lerp(portrait ? .84 : 1, portrait ? .96 : inspectZoom, f));
  cardAssembly.updateMatrixWorld(true);

  var p = smoothstep(0, 1, sim.press), bob = sim.mode === 'ready' ? Math.sin(sim.time * 2.4) * .018 : 0;
  var le = sim.lift * sim.lift;
  // 印章在蜡上方稍偏右悬停，压印时落到正中
  var ly = lerp(.52 + bob, .072, p) + le * 2.6, lx = lerp(.26, 0, p) + le * .40;
  var rz = lerp(-.13, 0, smoothstep(0, .55, sim.press)) - le * .20, rx = lerp(.04, 0, smoothstep(0, .55, sim.press));
  shadowU.uSquish.value = sim.squish; shadowU.uDrop.value = sim.drop;
  shadowU.uH.value = Math.max(0, ly - .07); shadowU.uX.value = lx;
  shadowU.uVis.value = 1 - smoothstep(.35, .92, sim.lift);
  var lp = new THREE.Vector3(lx, ly, .02); lp.applyMatrix4(cardAssembly.matrixWorld);
  hankoGroup.position.copy(lp);
  hankoGroup.quaternion.copy(cardAssembly.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)));
  hankoGroup.scale.copy(cardAssembly.scale);
  hankoGroup.visible = sim.lift < .94;
}

function resize() {
  var r = stageWrap.getBoundingClientRect(), w = Math.max(10, Math.round(r.width)), h = Math.max(10, Math.round(r.height));
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.position.set(0, .25, w / h < .72 ? 12.4 : 8.9); camera.lookAt(0, -.22, 0); camera.updateProjectionMatrix();
}
resize(); window.addEventListener('resize', resize);

syncWax(true);

/* ==========================================================================
   游戏层：纸片飞入 → 时机盖印 → 压出吉言文字浮雕 → 落进长卷
   ========================================================================== */
var XG = {
  phase: 'idle',        // idle | playing | sealing | done
  deck: null,
  list: [],             // 已盖下的吉言
  round: 0,
  total: 18,
  lead: 1.15,           // 纸片飞入提前量（秒）
  judgeAt: 0,           // 当前轮的判定时刻（秒）
  songTime: 0,
  startAt: 0,
  combo: 0,
  maxCombo: 0,
  best: { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 },
  current: null,        // 当前吉言
  judged: false,
  nickname: '',
  invite: null,
  lastSummary: null,
  roundActive: false
};

/* 纸片 DOM */
var noteEl = document.getElementById('note');
var noteTextEl = document.getElementById('noteText');

function showNote(wish) {
  noteTextEl.textContent = wish.text;
  noteEl.classList.toggle('gold', wish.tier === 'gold');
  noteEl.classList.add('fly');
}

function hideNote() {
  noteEl.classList.remove('fly');
  noteEl.classList.remove('hit');
}

/* 每轮：生成吉言、换印面、纸片起飞、设判定点 */
function nextRound() {
  if (XG.phase !== 'playing' || XG.round >= XG.total) { finishGame(); return; }
  var wish = XG.deck.next(XG.round);
  XG.current = wish;
  XG.judged = false;
  XG.roundActive = true;

  // 换印面（重建纹理），并重置蜡
  setWishText(wish.text);
  sim.speed = 2.4;
  resetSeal(true);

  // 纸片起飞，到达时刻即判定点
  XG.judgeAt = XG.songTime + XG.lead;
  showNote(wish);
  setPhase('00 · ' + (XG.round + 1), wish.tier === 'gold' ? '金章' : '吉言');
}

/* 玩家点击 → 按当前时间与判定点的偏差计分并压印 */
window.__xifuTap = function () {
  if (XG.phase !== 'playing' || !XG.roundActive || XG.judged) return;
  if (sim.mode !== 'ready') return;

  var offset = XG.songTime - XG.judgeAt;   // 正=迟，负=早
  var abs = Math.abs(offset);
  var quality = 'MISS';
  if (abs <= 0.085) quality = 'PERFECT';
  else if (abs <= 0.165) quality = 'GREAT';
  else if (abs <= 0.25) quality = 'GOOD';

  XG.judged = true;
  XG.roundActive = false;
  XG.best[quality]++;

  if (quality === 'MISS') {
    XG.combo = 0;
    flashJudge('偏了', '#94a3b8');
  } else {
    XG.combo++;
    if (XG.combo > XG.maxCombo) XG.maxCombo = XG.combo;
    flashJudge(
      quality === 'PERFECT' ? '完美' : quality === 'GREAT' ? '很棒' : '不错',
      quality === 'PERFECT' ? '#e8c14a' : quality === 'GREAT' ? '#7ad6a3' : '#8fc4f0'
    );
    XG.list.push({ text: XG.current.text, tier: XG.current.tier, quality: quality });
    renderScroll();
    Sound.judge(quality);
  }

  // 纸片被盖住
  noteEl.classList.add('hit');
  pressNow(quality === 'MISS' ? 1.6 : 2.5);
  updateHud();
};

/* 一轮压印完成 → 下一轮 */
onSealDone = function () {
  XG.round++;
  if (XG.round >= XG.total || XG.songTime >= DURATION_LIMIT) { finishGame(); return; }
  // 停留片刻，让玩家看清火漆上刚压出的这句字
  setTimeout(function () {
    hideNote();
    nextRound();
  }, 1150);
};

var DURATION_LIMIT = 45;   // 秒；按轮次为主，时长兜底

function startGame() {
  Sound.ensure();
  var nameEl = document.getElementById('nameInput');
  if (nameEl && nameEl.value.trim()) {
    XG.nickname = sanitize(nameEl.value);
    try { localStorage.setItem('xifu-name', XG.nickname); } catch (e) {}
  }
  XG.phase = 'playing';
  XG.deck = Wish.makeWishDeck(Date.now() % 100000);
  XG.list = [];
  XG.round = 0;
  XG.combo = 0; XG.maxCombo = 0;
  XG.best = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  XG.songTime = 0;
  XG.startAt = performance.now();
  document.getElementById('cue').classList.add('hide');
  XG.round = 0;
  nextRound();
  updateHud();
}

function finishGame() {
  if (XG.phase === 'done') return;
  XG.phase = 'done';
  hideNote();
  var totalJudge = XG.best.PERFECT + XG.best.GREAT + XG.best.GOOD + XG.best.MISS;
  var hits = XG.best.PERFECT + XG.best.GREAT + XG.best.GOOD;
  XG.lastSummary = {
    hits: hits,
    total: totalJudge,
    hitPct: totalJudge ? hits / totalJudge * 100 : 0,
    perfect: XG.best.PERFECT,
    great: XG.best.GREAT,
    good: XG.best.GOOD,
    miss: XG.best.MISS,
    maxCombo: XG.maxCombo
  };
  setTimeout(function () { showResult(XG.lastSummary); }, 420);
}

function sanitize(v) {
  return String(v || '').replace(/[\u0000-\u001f<>"'&]/g, '').trim().slice(0, 12);
}

/* ---------- HUD / 长卷 / 判定飘字 ---------- */
function updateHud() {
  document.getElementById('hudScore').textContent = XG.list.length;
  var comboEl = document.getElementById('hudCombo');
  comboEl.textContent = XG.combo;
  comboEl.classList.toggle('fire', XG.combo >= 8);
  document.getElementById('hudTime').textContent = Math.min(XG.total, XG.round + 1);
}

function renderScroll() {
  var box = document.getElementById('seals');
  if (XG.list.length === 1) box.innerHTML = '';
  var w = XG.list[XG.list.length - 1];
  var el = document.createElement('span');
  el.className = 'seal' + (w.tier === 'gold' ? ' gold' : '');
  el.textContent = w.text;
  el.title = w.text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  document.getElementById('sealCount').textContent = XG.list.length;
  var bar = document.getElementById('scrollBar');
  bar.classList.remove('flash'); void bar.offsetWidth; bar.classList.add('flash');
}

function flashJudge(text, color) {
  var el = document.getElementById('judge');
  el.textContent = text;
  el.style.color = color;
  el.style.textShadow = '0 0 26px ' + color;
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}

/* 主循环里推进游戏时间 + 超时自动判 MISS */
var _lastTick = performance.now();
function gameTick() {
  var now = performance.now();
  if (XG.phase === 'playing') {
    XG.songTime = (now - XG.startAt) / 1000;
    // 判定点过了宽限仍未点击 → 自动判偏
    if (XG.roundActive && !XG.judged && XG.songTime > XG.judgeAt + 0.34) {
      XG.judged = true; XG.roundActive = false;
      XG.best.MISS++; XG.combo = 0;
      flashJudge('漏了', '#94a3b8');
      XG.list.push({ text: XG.current.text, tier: XG.current.tier, quality: 'MISS' });
      renderScroll();
      noteEl.classList.add('hit');
      pressNow(1.6);
      updateHud();
    }
  }
}

/* ---------- 结算 ---------- */
function showResult(s) {
  Sound.finish && Sound.finish();
  var fortune = computeFortune(s);
  var rank = getRank(fortune);
  var pct = percentile(fortune);

  document.getElementById('rkStar').textContent = rank.star ? Array(rank.star + 1).join('★ ') : '·';
  document.getElementById('rkTitle').textContent = rank.rank;
  document.getElementById('rkSub').textContent = XG.invite
    ? '接住了 ' + XG.invite.name + ' 的「' + XG.invite.wish + '」· 超过 ' + pct + '% 的人'
    : '盖下 ' + XG.list.length + ' 方吉言 · 超过 ' + pct + '% 的人';
  document.getElementById('rkScore').textContent = fortune;
  document.getElementById('stHit').textContent = Math.round(s.hitPct) + '%';
  document.getElementById('stPerf').textContent = s.perfect;
  document.getElementById('stCombo').textContent = s.maxCombo;

  var uniq = uniqWishes();
  var list = document.getElementById('wbList');
  list.innerHTML = '';
  (uniq.length ? uniq : [{ text: '福气满满', tier: 'gold' }]).slice(0, 12).forEach(function (w) {
    var el = document.createElement('span');
    el.className = 'wb-item ' + (w.tier === 'gold' ? 'gold' : 'red');
    el.textContent = w.text;
    list.appendChild(el);
  });
  document.getElementById('wbCount').textContent = uniq.length + ' 句';

  document.getElementById('result').classList.add('show');
}

function uniqWishes() {
  var seen = {}, out = [];
  XG.list.forEach(function (w) { if (!seen[w.text]) { seen[w.text] = 1; out.push(w); } });
  return out;
}

function computeFortune(s) {
  var bonus = Math.min(1.3, 1 + s.maxCombo * 0.01);
  return Math.round((s.hitPct * 0.6 + (s.perfect / Math.max(1, s.total)) * 100 * 0.4) * 10 * bonus);
}
function getRank(f) {
  if (f >= 1200) return { rank: '天官赐福', star: 5 };
  if (f >= 980) return { rank: '五福临门', star: 4 };
  if (f >= 720) return { rank: '金玉满堂', star: 3 };
  if (f >= 480) return { rank: '吉星高照', star: 2 };
  if (f >= 240) return { rank: '福气初绽', star: 1 };
  return { rank: '初来乍到', star: 0 };
}
function percentile(f) {
  var p = 100 / (1 + Math.exp(-(f - 760) / 200));
  return Math.max(3, Math.min(99, Math.round(p)));
}

/* ---------- 分享 ---------- */
function shareParams() {
  var s = XG.lastSummary || { hitPct: 0, perfect: 0, total: 1, maxCombo: 0 };
  var f = computeFortune(s), r = getRank(f);
  var top = uniqWishes().filter(function (w) { return w.tier === 'gold'; })[0] || uniqWishes()[0] || { text: '家和万事兴' };
  return {
    name: XG.nickname, wish: top.text, fortune: f, rank: r.rank, count: XG.list.length
  };
}
function shareUrl() {
  var p = shareParams();
  var qs = Object.keys(p).filter(function (k) { return p[k]; }).map(function (k) {
    return k + '=' + encodeURIComponent(p[k]);
  }).join('&');
  return location.origin + location.pathname + (qs ? '?' + qs : '');
}

function roundRectOn(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function drawQr(g, text, x, y, size) {
  var pad = 10;
  g.save();
  g.fillStyle = '#fdfaf3';
  roundRectOn(g, x - pad, y - pad, size + pad * 2, size + pad * 2, 10);
  g.fill();
  g.strokeStyle = 'rgba(232,193,74,.5)'; g.lineWidth = 2; g.stroke();
  g.restore();
  try {
    if (typeof qrcode !== 'function') throw new Error('no qr lib');
    var qr = qrcode(0, 'M');
    qr.addData(String(text || ' ')); qr.make();
    var n = qr.getModuleCount(), cell = size / n;
    g.fillStyle = '#1a1210';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (qr.isDark(r, c)) g.fillRect(x + c * cell - .15, y + r * cell - .15, cell + .3, cell + .3);
    }
  } catch (e) {
    var N = 21, cs = size / N;
    g.fillStyle = '#1a1210';
    for (var i = 0; i < N; i++) for (var j = 0; j < N; j++) {
      var corner = (i < 7 && j < 7) || (i < 7 && j >= N - 7) || (i >= N - 7 && j < 7);
      var on = corner ? ((i % 6 < 4 && j % 6 < 4) || (i % 6 === 0 || j % 6 === 0)) : ((i * 7 + j * 13 + i * j) % 3 === 0);
      if (on) g.fillRect(x + j * cs, y + i * cs, cs, cs);
    }
  }
}

/* 海报：直接用 WebGL 场景实拍 + 文字排版 */
function buildPoster() {
  var PW = 750, PH = 1300;
  var c = document.createElement('canvas'); c.width = PW; c.height = PH;
  var g = c.getContext('2d');

  var bg = g.createLinearGradient(0, 0, 0, PH);
  bg.addColorStop(0, '#5e3126'); bg.addColorStop(.42, '#3d1d16'); bg.addColorStop(1, '#1e0c09');
  g.fillStyle = bg; g.fillRect(0, 0, PW, PH);
  var rg = g.createRadialGradient(PW / 2, PH * .23, 20, PW / 2, PH * .23, PW * .8);
  rg.addColorStop(0, 'rgba(255,214,140,.20)');
  rg.addColorStop(1, 'rgba(255,214,140,0)');
  g.fillStyle = rg; g.fillRect(0, 0, PW, PH);

  // 实拍：把 3D 画面绘制成椭圆裁切的印章特写
  try {
    var shot = renderer.domElement;
    var sw = shot.width, sh = shot.height;
    var cxN = sw * .5, cyN = sh * .5;
    var cropW = sw * .52, cropH = sh * .52;
    g.save();
    g.beginPath();
    g.arc(PW / 2, 385, 285, 0, Math.PI * 2);
    g.clip();
    g.drawImage(shot, cxN - cropW / 2, cyN - cropH / 2, cropW, cropH, PW / 2 - 285, 100, 570, 570);
    g.restore();
    g.beginPath();
    g.arc(PW / 2, 385, 285, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(232,193,74,.35)'; g.lineWidth = 3; g.stroke();
  } catch (e) {}

  // 吉言文字
  var uniq = uniqWishes();
  if (!uniq.length) uniq = [{ text: '福气满满', tier: 'gold' }];
  g.textAlign = 'center'; g.textBaseline = 'middle';
  var show = uniq.slice(0, 6);
  g.font = '800 39px "PingFang SC","Microsoft YaHei",sans-serif';
  show.forEach(function (w, i) {
    var col = i % 2, row = Math.floor(i / 2);
    var xx = PW / 2 + (col === 0 ? -170 : 170);
    var yy = 738 + row * 60;
    g.fillStyle = w.tier === 'gold' ? '#e8c14a' : 'rgba(246,239,226,.86)';
    g.fillText(w.text, xx, yy);
  });

  var s = XG.lastSummary || { hitPct: 0, perfect: 0, total: 1, maxCombo: 0 };
  var f = computeFortune(s), r = getRank(f), pct = percentile(f);

  g.fillStyle = '#e8c14a';
  g.font = '900 50px "Songti SC","SimSun",serif';
  g.fillText(r.rank, PW / 2, 960);
  g.fillStyle = 'rgba(246,239,226,.66)';
  g.font = '600 22px "PingFang SC",sans-serif';
  g.fillText('福气值 ' + f + ' · 超过 ' + pct + '% 的人', PW / 2, 1004);

  if (XG.nickname) {
    g.fillStyle = 'rgba(246,239,226,.5)';
    g.font = '600 18px "PingFang SC",sans-serif';
    g.fillText('—— ' + XG.nickname + ' 的祈福长卷 ——', PW / 2, 1038);
  }

  // 底部分隔线
  g.strokeStyle = 'rgba(232,193,74,.22)'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(96, 1078); g.lineTo(PW - 96, 1078); g.stroke();

  // 二维码 + 引导：整体水平居中
  var qrSize = 150, qrX = PW / 2 - 176, qrY = 1108;
  drawQr(g, shareUrl(), qrX, qrY, qrSize);

  g.textAlign = 'left';
  g.fillStyle = 'rgba(246,239,226,.94)';
  g.font = '900 30px "Songti SC","SimSun",serif';
  g.fillText('扫 码 接 福', qrX + qrSize + 32, qrY + 44);
  g.fillStyle = 'rgba(246,239,226,.62)';
  g.font = '500 18px "PingFang SC",sans-serif';
  g.fillText('打开后接住这份福气', qrX + qrSize + 32, qrY + 84);
  g.fillText('再盖一方，把福传下去', qrX + qrSize + 32, qrY + 114);
  g.fillStyle = 'rgba(232,193,74,.8)';
  g.font = '700 17px "PingFang SC",sans-serif';
  g.fillText('火漆真压字 · 一方一祝福', qrX + qrSize + 32, qrY + 144);
  g.textAlign = 'center';

  return c;
}

window.__xifu = {
  sim: sim, start: startGame, tick: physics, gameTick: gameTick,
  camera: camera, card: cardAssembly, brass: brassSide, renderer: renderer,
  state: function () {
    return {
      phase: XG.phase, round: XG.round, list: XG.list.length,
      combo: XG.combo, mode: sim.mode, judged: XG.judged,
      best: XG.best, summary: XG.lastSummary
    };
  },
  setWish: setWishText,
  poster: function () { return buildPoster().toDataURL('image/png'); },
  shareUrl: shareUrl,
  params: shareParams,
  current: function () { return XG.current; },
  judgeAt: function () { return XG.judgeAt; },
  songTime: function () { return XG.songTime; }
};

var last = performance.now();
function animate(now) {
  var dt = Math.min(.05, Math.max(.001, (now - last) / 1000)); last = now;
  physics(dt);
  gameTick();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
setTimeout(function () {
  var ld = document.getElementById('loading');
  ld.classList.add('hide');
  setTimeout(function () { ld.style.display = 'none'; }, 600);
}, 400);
})();
