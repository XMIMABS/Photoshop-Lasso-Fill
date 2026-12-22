// 直接调用 Photoshop 内置的 CEP 接口。
var cep = window.__adobe_cep__;
function runHost(script, done) {
  cep.evalScript(script, done || function () {});
}

var enabled = false;
var timer = null;
var busy = false;
var POLL_MS = 60;

var btn = document.getElementById('toggle');
var keepEl = document.getElementById('keep');
var statusEl = document.getElementById('status');

// 本地持久化 key（面板最小化/重载后用于恢复状态）
var KEY_ENABLED = 'lassoFill.enabled';
var KEY_KEEP = 'lassoFill.keep';

// 根据 PS 界面明暗主题调整背景与文字颜色
function syncTheme() {
  var info = JSON.parse(cep.getHostEnvironment()).appSkinInfo;
  var bg = info.panelBackgroundColor.color;
  var lum = 0.299 * bg.red + 0.587 * bg.green + 0.114 * bg.blue;
  document.body.style.backgroundColor = 'rgb(' + bg.red + ',' + bg.green + ',' + bg.blue + ')';
  document.body.classList.toggle('dark', lum < 128);
  statusEl.style.color = lum < 128 ? '#bbb' : '#666';
}

function saveState() {
  try {
    localStorage.setItem(KEY_ENABLED, enabled ? '1' : '0');
    localStorage.setItem(KEY_KEEP, keepEl.checked ? '1' : '0');   // 存的语义是"是否保留"
  } catch (e) {}
}

function setEnabled(on) {
  enabled = on;
  btn.textContent = on ? '套索填充：开' : '套索填充：关';
  btn.classList.toggle('on', on);
  saveState();
}

function startFill() {
  runHost('lassoFillSetArmed(true)', function () {
    if (timer) clearInterval(timer);
    timer = setInterval(tick, POLL_MS);
  });
  setEnabled(true);
}

function stopFill() {
  if (timer) { clearInterval(timer); timer = null; }
  runHost('lassoFillSetArmed(false)');
  setEnabled(false);
  statusEl.textContent = '';
}

function toggleFill() {
  if (enabled) stopFill();
  else startFill();
}

function tick() {
  if (busy) return;
  busy = true;
  runHost('lassoFillTick()', function (res) {
    busy = false;
    if (!res) return;
    try {
      var r = JSON.parse(res);
      var parts = [];
      parts.push('工具: ' + (r.tool || '(未知)'));
      parts.push(r.isLasso ? '套索' : '非套索');
      parts.push(r.hasSel ? '有选区' : '无选区');
      if (r.keep) parts.push('保留选区');
      if (r.filled) parts.push('已填充');
      statusEl.textContent = parts.join('  |  ');
    } catch (e) {}
  });
}

btn.addEventListener('click', toggleFill);

// ---------- 一键多图层液化 ----------
var liqBtn = document.getElementById('liquify');

function fmtLiq(res) {
  if (!res) return '没有响应（Photoshop 里打开文档了吗？）';
  var p = res.split('|');
  if (p[0] === 'OK') {
    var s = '完成：变形已同步到 ' + p[1] + '/' + p[2] + ' 个图层，图层仍是分开的';
    if (p.length > 3 && p[3] !== '0') s += '（跳过 ' + p[3] + ' 个调整层/填充层）';
    if (p.length > 4 && p[4] !== '0') {
      s += '（' + p[4] + ' 个失败';
      // p[5] 是失败明细：层名(原因)，用 ~ 分隔
      if (p.length > 5 && p[5]) { s += '：' + p[5].split('~').join('、'); }
      s += '）';
    }
    return s;
  }
  if (p[0] === 'CANCEL') return '已取消，图层已还原';
  if (p[0] === 'ERR') {
    if (p[1] === 'NO_SELECTION') return '请先在 Photoshop 里选中要液化的图层';
    if (p[1] === 'NO_USABLE_LAYER') return '选中的图层不支持液化（调整层/填充层请先转智能对象）';
    return '失败：' + p[1];
  }
  return res;
}

liqBtn.addEventListener('click', function () {
  // 液化是模态的，期间别让套索轮询在后台排队
  var wasRunning = (timer !== null);
  if (timer) { clearInterval(timer); timer = null; }

  liqBtn.disabled = true;
  statusEl.textContent = '液化：正在准备…';

  runHost('MI_Liquify()', function (res) {
    liqBtn.disabled = false;
    statusEl.textContent = '液化：' + fmtLiq(res);
    if (wasRunning && enabled) { timer = setInterval(tick, POLL_MS); }
  });
});

// 勾上 = 填充后保留选区（默认勾上 = 保留）
keepEl.addEventListener('change', function () {
  var keepSel = keepEl.checked;
  runHost('lassoFillSetKeep(' + (keepSel ? 'true' : 'false') + ')');
  saveState();
});

cep.addEventListener('com.adobe.csxs.events.ThemeColorChanged', syncTheme, null);

window.addEventListener('load', function () {
  syncTheme();
  // 恢复面板状态（最小化/重载后不丢失）
  try {
    // 默认保留选区（勾选框 = 保留，所以默认勾上）
    var keepSel = localStorage.getItem(KEY_KEEP) !== '0';
    keepEl.checked = keepSel;
    runHost('lassoFillSetKeep(' + (keepSel ? 'true' : 'false') + ')');

    var en = localStorage.getItem(KEY_ENABLED) === '1';
    if (en) {
      // 稍等 host 脚本就绪后重新开启
      setTimeout(function () { startFill(); }, 300);
    } else {
      runHost('lassoFillSetArmed(false)');
    }
  } catch (e) {}
});
