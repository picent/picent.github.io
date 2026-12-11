/* ==========================================================================
   印福 — UI 绑定：开始、分享、接力邀请
   ========================================================================== */
(function () {
'use strict';

var X = window.__xifu;

function $(id) { return document.getElementById(id); }
function toast(msg) {
  var el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(function () { el.classList.remove('show'); }, 1800);
}

/* ---------- 昵称 ---------- */
function loadName() {
  var v = '';
  try { v = localStorage.getItem('xifu-name') || ''; } catch (e) {}
  if (v) $('nameInput').value = v;
}
function saveName(v) {
  try { localStorage.setItem('xifu-name', v); } catch (e) {}
}

/* ---------- 开始 / 重玩 ---------- */
$('startBtn').addEventListener('click', function () {
  var v = $('nameInput').value.trim();
  if (v) saveName(v);
  X.start();
});

$('againBtn').addEventListener('click', function () {
  $('result').classList.remove('show');
  $('seals').innerHTML = '<span class="empty-tip">还没有盖下第一方…</span>';
  $('sealCount').textContent = '0';
  $('cue').classList.add('hide');
  X.start();
});

$('closeResult').addEventListener('click', function () {
  $('result').classList.remove('show');
  $('cue').classList.remove('hide');
  $('cue').querySelector('h2').textContent = '今日福气已集';
  $('cue').querySelector('p').innerHTML = '你的祈福长卷已经收好啦<br>想再攒一局，就再盖一次';
  $('startBtn').textContent = '再盖一局';
});

/* ---------- 分享 ---------- */
$('sharePoster').addEventListener('click', function () {
  try {
    var dataUrl = X.poster();
    var a = document.createElement('a');
    a.href = dataUrl;
    a.download = '印福-祈福海报.png';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    toast('海报已保存，发出去接福吧');
  } catch (e) {
    toast('生成失败，请重试');
  }
});

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  return new Promise(function (res, rej) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); res(); } catch (e) { rej(e); }
    document.body.removeChild(ta);
  });
}

$('copyLink').addEventListener('click', function () {
  copyText(X.shareUrl()).then(function () {
    toast('接力链接已复制，发给朋友接福');
  }).catch(function () { toast('复制失败，请手动复制地址栏'); });
});

$('copyText').addEventListener('click', function () {
  var p = X.params();
  var txt = (p.name || '我') + '盖下了一方「' + p.wish + '」，福气值 ' + p.fortune +
    '，超过 ' + pct(p.fortune) + '% 的人。\n火漆上真的压出了字，你也来盖一方，把福气接下去。\n' + X.shareUrl();
  copyText(txt).then(function () { toast('分享文案已复制'); })
    .catch(function () { toast('复制失败，请手动复制'); });
});

function pct(f) {
  var p = 100 / (1 + Math.exp(-(f - 760) / 200));
  return Math.max(3, Math.min(99, Math.round(p)));
}

/* ---------- 接力邀请（好友链接打开时） ---------- */
function applyInvite() {
  var q = {};
  var s = String(location.search || '').replace(/^\?/, '');
  if (!s) return;
  s.split('&').forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i < 0) return;
    try {
      q[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    } catch (e) {}
  });
  // 与 shareUrl/shareParams 的键一致：name / wish（兼容旧链接的 from / w）
  var rawName = q.name || q.from || '';
  var rawWish = q.wish || q.w || '';
  if (!rawName || !rawWish) return;

  var name = String(rawName).replace(/[<>"'&]/g, '').slice(0, 12);
  var wish = String(rawWish).replace(/[<>"'&]/g, '').slice(0, 20);

  var cue = $('cue');
  cue.querySelector('h2').textContent = name + ' 给你留了一句';
  cue.querySelector('p').innerHTML =
    '「<b style="color:#b3171d;font-family:serif;font-size:15px">' + wish + '</b>」<br>' +
    '接住这份福气，再盖一方传下去';
  $('startBtn').textContent = '接福，开始';
}

/* ---------- 启动 ---------- */
loadName();
applyInvite();
window.addEventListener('resize', function () {});

})();
