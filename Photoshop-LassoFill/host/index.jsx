// 套索填充 —— host 逻辑（ExtendScript，由 manifest 的 ScriptPath 自动加载）

var LF = { armed: false, keepSelection: true, lastSig: '', tool: '', lastTool: '', tick: 0 };

// 取当前工具。
// 走 currentToolOptions —— 它返回的描述符顶层自带 tool 字段，PS 内部几乎 0ms；
// 而直接读 capp 的 tool 枚举要 ~192ms（实测），
// 正是面板"每隔几次轮询就卡一下"的原因。
function getCurrentTool() {
    try {
        var r = new ActionReference();
        r.putProperty(charIDToTypeID('Prpr'), stringIDToTypeID('currentToolOptions'));
        r.putEnumerated(charIDToTypeID('capp'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
        var d = executeActionGet(r);
        var t = d.getEnumerationType(stringIDToTypeID('tool'));
        if (t) return typeIDToStringID(t);
    } catch (e1) {}

    // 备用：老办法（贵，只在上面失败时才走）
    try {
        var ref = new ActionReference();
        ref.putEnumerated(charIDToTypeID('capp'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
        var desc = executeActionGet(ref);
        return typeIDToStringID(desc.getEnumerationType(stringIDToTypeID('tool')));
    } catch (e2) {
        return '';
    }
}

function isLassoTool(tool) {
    switch (tool) {
        case 'lassoTool':
        case 'polySelTool':
        case 'magneticLassoTool':
        case 'polygonLassoTool':
            return true;
        default:
            return false;
    }
}

// 选区信息：一次 bounds 同时拿到"签名"和数值边界。
// bounds 是轮询里最贵的一步，能少问一次就少问一次。
function selectionInfo() {
    var out = { sig: '', rect: null };
    try {
        var doc = app.activeDocument;
        if (!doc) { return out; }
        var b = doc.selection.bounds;
        if (!b) { return out; }
        var x0 = b[0].value, y0 = b[1].value, x1 = b[2].value, y1 = b[3].value;
        if ((x1 - x0) <= 0 && (y1 - y0) <= 0) { return out; }
        out.rect = [x0, y0, x1, y1];
        out.sig = b[0] + ',' + b[1] + ',' + b[2] + ',' + b[3];
    } catch (e) {}
    return out;
}

// 判断选区是否铺满整个画布（拦截 Ctrl+A 全选等非套索选区）
function isFullCanvasSelection(rect) {
    if (!rect) { return false; }
    try {
        var doc = app.activeDocument;
        var w = doc.width.value;
        var h = doc.height.value;
        var eps = 0.5;
        return Math.abs(rect[0]) < eps && Math.abs(rect[1]) < eps &&
               Math.abs(rect[2] - w) < eps && Math.abs(rect[3] - h) < eps;
    } catch (e) {
        return false;
    }
}

// 活动图层是不是开了"锁定透明像素"：返回 true / false / null（探测不到）
function layerLockInfo() {
    var LK = stringIDToTypeID('layerLocking');
    var PT = stringIDToTypeID('protectTransparency');
    // 1) 按图层 id 做属性查询（EX-Transform 插件也是这么取的，PS2020 / PS2025 都稳）
    try {
        var id = app.activeDocument.activeLayer.id;
        var r1 = new ActionReference();
        r1.putProperty(charIDToTypeID('Prpr'), LK);
        r1.putIdentifier(charIDToTypeID('Lyr '), id);
        var d1 = executeActionGet(r1);
        if (d1.hasKey(LK)) {
            var o1 = d1.getObjectValue(LK);
            if (o1.hasKey(PT)) { return o1.getBoolean(PT); }
        }
    } catch (e1) {}
    // 2) 兜底：目标图层的全量描述符
    try {
        var r2 = new ActionReference();
        r2.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
        var d2 = executeActionGet(r2);
        if (d2.hasKey(LK)) {
            var o2 = d2.getObjectValue(LK);
            if (o2.hasKey(PT)) { return o2.getBoolean(PT); }
        }
    } catch (e2) {}
    return null;
}

// ===== 清掉图层锁定（一键多图层液化用）=====
// 背景：锁定会让 LqFy 套不进去、或套得位置不对，表现出来就是
// "有图层锁定了不透明度，液化不成功"。而类型筛选只看 layerKind，不查锁定。
//
// 规则（按需求）：
//   · 清掉：锁定透明像素(protectTransparency)、锁定位置(protectPosition)
//   · 保留：全部锁定(protectAll) —— 用户明确要求不动它
// 全锁的层液化时会明确报「命令"液化"当前不可用」，属于预期行为。
//
// 【两个必须遵守的实现细节，别改】
// 1) 不能用 ActionManager 的 setd 写 layerLocking：PS 2025 实测不管传空描述符
//    还是显式 false，一律报「不能完成命令，因为程序错误」，锁定纹丝不动 ——
//    之前就是这么写的，用户反馈"没用、锁定没取消"。必须走 ES 属性。
// 2) 不能批量解锁：实测对多重选取写 ES 属性时，**全锁的层会被一起清成无锁定**
//    （protectAll 也丢）。所以必须逐层判断、只对非全锁的层解锁，
//    这样 protectAll 才能原样保留。
function MI_clearAllLocks(ids) {
    if (!ids || !ids.length) { return; }
    for (var i = 0; i < ids.length; i++) {
        var id = ids[i];
        // 全锁的层跳过，别碰
        if (MI_isAllLocked(id) === true) { continue; }
        try {
            MI_setActive([id]);
            var L = app.activeDocument.activeLayer;
            L.transparentPixelsLocked = false;
            L.positionLocked = false;
        } catch (e) {}
    }
}

// 这一层是不是"全部锁定"（protectAll）。取不到时返回 null。
function MI_isAllLocked(id) {
    try {
        var LK = stringIDToTypeID('layerLocking');
        var PA = stringIDToTypeID('protectAll');
        var r = new ActionReference();
        r.putProperty(charIDToTypeID('Prpr'), LK);
        r.putIdentifier(charIDToTypeID('Lyr '), id);
        var d = executeActionGet(r);
        if (!d.hasKey(LK)) { return null; }
        var o = d.getObjectValue(LK);
        return o.hasKey(PA) ? o.getBoolean(PA) : false;
    } catch (e) { return null; }
}

// 前景色填充；keepSelection 为 true 时填充后保留选区。
// 返回 'OK' / 'FAIL'
//
// 【两处别改回去】
// 1) 用普通的 Selection.fill()。换成 ActionManager 的 'fill' 事件试过，
//    PS 2020 会被顶进"忙"状态：之后所有脚本调用都返回
//    RPC_E_SERVERCALL_RETRYLATER，插件和小工具一起不填充。
// 2) 第 4 个参数必须跟"图层有没有锁透明像素"走。老代码固定传 false，
//    等于让 PS 忽略透明区域去填 —— 锁了透明像素的图层就会弹框拒绝，
//    也就是那个要点确定的框。传 true 才是那把锁的等价语义：
//    只填到图层已有的像素上。
function fillForeground(keepSelection) {
    var doc = null;
    try { doc = app.activeDocument; } catch (e0) { return 'FAIL'; }
    if (!doc) { return 'FAIL'; }

    var locked = (layerLockInfo() === true);

    // 兜底：填充期间不弹任何框
    var oldDD = null;
    try { oldDD = app.displayDialogs; app.displayDialogs = DialogModes.NO; } catch (e1) {}

    var ret = 'OK';
    try {
        doc.selection.fill(app.foregroundColor, ColorBlendMode.NORMAL, 100, locked);
        if (!keepSelection) { doc.selection.deselect(); }
    } catch (e2) {
        ret = 'FAIL';
    }

    if (oldDD !== null) { try { app.displayDialogs = oldDD; } catch (e3) {} }
    return ret;
}

function lassoFillSetArmed(on) {
    LF.armed = !!on;
    LF.tick = 0;
    LF.tool = getCurrentTool();
    LF.lastTool = LF.tool;
    LF.lastSig = selectionInfo().sig; // 记录当前选区，避免开启时误填已有选区
    return 'true';
}

function lassoFillSetKeep(on) {
    LF.keepSelection = !!on;
    return 'true';
}

function lassoFillTick() {
    if (!LF.armed) { return ''; }

    // 当前工具很便宜（走 currentToolOptions），所以就每次查；
    // 只有确认是套索工具时才去读选区 —— 选区 bounds 才是这里最贵的一步。
    // 查询失败（返回空串）时沿用上一次的工具，免得一次抖动就被当成"刚切了工具"，
    // 把刚圈出来的那一笔当基线吃掉。
    var tNow = getCurrentTool();
    if (tNow !== '') { LF.tool = tNow; }
    var isLasso = isLassoTool(LF.tool);
    var hasSel = false;
    var filled = false;

    if (isLasso) {
        var si = selectionInfo();
        hasSel = (si.sig !== '');

        if (LF.lastTool !== LF.tool) {
            // 刚切到套索工具：把"切进来时就存在的选区"当基线，
            // 别把它当成刚圈出来的那一笔
            LF.lastSig = si.sig;
        } else if (hasSel && si.sig !== LF.lastSig && !isFullCanvasSelection(si.rect)) {
            var r = fillForeground(LF.keepSelection);
            if (r === 'OK') { filled = true; }
            // 填过 / 判定为空，都记住这一笔的签名
            LF.lastSig = si.sig;
        }
    }
    LF.lastTool = LF.tool;

    // 注意：选区消失（我们自己取消，或用户 Ctrl+D）时**不要**清空 lastSig。
    // 一旦清空，按 Ctrl+Z 把选区还原回来就会被当成"新选区"再填一遍，
    // 表现正好就是"PS 卡一下、而且撤销不干净"。
    // 部分 ExtendScript 环境没有 JSON 对象。工具 ID 只保留标识符字符。
    return '{"tool":"' + LF.tool.replace(/[^a-zA-Z0-9_]/g, '') +
        '","isLasso":' + isLasso + ',"hasSel":' + hasSel +
        ',"keep":' + LF.keepSelection + ',"filled":' + filled + '}';
}

// ===== 一键多图层液化（从妙妙ps小工具移植，同一套代码）=====
// 由面板按钮调用 MI_Liquify()；返回 STATUS|ok|total|skipped|failed
// MI_Liquify — 一键多图层液化 (by bilibili 小默IMABS)
// 流程：选中多层 -> 复制合并成代理智能对象 -> 隐藏原层 -> 打开液化
//       -> 读回液化网格 -> 回放到每个原层 -> 删掉代理
// 返回：STATUS|ok|total|skipped|failed   或  ERR|原因
// 用法：eval 本文件定义函数后调用 MI_Liquify()

function MI_selIds() {
  var t = stringIDToTypeID('targetLayersIDs');
  var r = new ActionReference();
  r.putProperty(charIDToTypeID('Prpr'), t);
  r.putEnumerated(charIDToTypeID('Dcmn'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
  var d = executeActionGet(r);
  var out = [];
  if (d.hasKey(t)) {
    var l = d.getList(t);
    for (var i = 0; i < l.count; i++) { out.push(l.getReference(i).getIdentifier()); }
  }
  return out;
}

function MI_setActive(ids) {
  if (!ids || !ids.length) { return; }
  var d = new ActionDescriptor();
  var r = new ActionReference();
  for (var i = 0; i < ids.length; i++) { r.putIdentifier(charIDToTypeID('Lyr '), ids[i]); }
  d.putReference(charIDToTypeID('null'), r);
  d.putBoolean(charIDToTypeID('MkVs'), false);
  executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
}

function MI_setVisible(ids, vis) {
  if (!ids || !ids.length) { return; }
  var d = new ActionDescriptor();
  var r = new ActionReference();
  for (var i = 0; i < ids.length; i++) { r.putIdentifier(charIDToTypeID('Lyr '), ids[i]); }
  var l = new ActionList();
  l.putReference(r);
  d.putList(charIDToTypeID('null'), l);
  executeAction(charIDToTypeID(vis ? 'Shw ' : 'Hd  '), d, DialogModes.NO);
}

function MI_kindOf(id) {
  try {
    var r = new ActionReference();
    r.putIdentifier(charIDToTypeID('Lyr '), id);
    var d = executeActionGet(r);
    var k = stringIDToTypeID('layerKind');
    if (!d.hasKey(k)) { return -1; }
    return d.getInteger(k);
  } catch (e) { return -1; }
}

// 取图层名（报错信息里要指出是哪一层失败，光有计数没用）
function MI_layerName(id) {
  try {
    var r = new ActionReference();
    r.putIdentifier(charIDToTypeID('Lyr '), id);
    var d = executeActionGet(r);
    var n = stringIDToTypeID('name');
    return d.hasKey(n) ? d.getString(n) : ('#' + id);
  } catch (e) { return '#' + id; }
}

function MI_duplicateLayers(ids) {
  MI_setActive(ids);
  var d = new ActionDescriptor();
  var r = new ActionReference();
  r.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
  d.putReference(charIDToTypeID('null'), r);
  d.putInteger(charIDToTypeID('Vrsn'), 5);
  var l = new ActionList();
  for (var i = 0; i < ids.length; i++) { l.putInteger(ids[i]); }
  d.putList(charIDToTypeID('Idnt'), l);
  executeAction(charIDToTypeID('Dplc'), d, DialogModes.NO);
}

function MI_deleteLayers(ids) {
  MI_setActive(ids);
  var d = new ActionDescriptor();
  var r = new ActionReference();
  r.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
  d.putReference(charIDToTypeID('null'), r);
  var l = new ActionList();
  for (var i = 0; i < ids.length; i++) { l.putInteger(ids[i]); }
  d.putList(charIDToTypeID('LyrI'), l);
  executeAction(charIDToTypeID('Dlt '), d, DialogModes.NO);
}

// 从智能对象上读出液化网格（原始二进制数据）；没有液化滤镜则返回 null
function MI_readMesh(id) {
  var r = new ActionReference();
  r.putIdentifier(charIDToTypeID('Lyr '), id);
  var d = executeActionGet(r);
  var SO = stringIDToTypeID('smartObject');
  if (!d.hasKey(SO)) { return null; }
  var so = d.getObjectValue(SO);
  var FX = stringIDToTypeID('filterFX');
  if (!so.hasKey(FX)) { return null; }
  var list = so.getList(FX);
  for (var i = 0; i < list.count; i++) {
    var fx = list.getObjectValue(i);
    var fid = 0;
    try { fid = Math.round(fx.getDouble(stringIDToTypeID('filterID'))); } catch (e1) {}
    if (fid !== 1282492025) { continue; }          // 1282492025 = 'LqFy' 液化
    var f = fx.getObjectValue(stringIDToTypeID('filter'));
    if (f.count < 1) { continue; }
    return f.getData(f.getKey(0));                 // 键 'LqMe' = 液化网格
  }
  return null;
}

function MI_replayMesh(mesh) {
  var d = new ActionDescriptor();
  d.putData(charIDToTypeID('LqMe'), mesh);
  executeAction(charIDToTypeID('LqFy'), d, DialogModes.NO);
}

// ===== 打开液化前必须先"清零网格"（别删）=====
// Photoshop 打开液化对话框时，会自动带上"这个 PS 会话里上一次用过的网格"：
// 换文档、换图层照样带。实测：新建一个 1600x1000 文档 + 全新智能对象，窗口一打开
// 里面就已经是上一个文档拖出来的 S 形，正是用户反馈的"我还没动，图就已经被扭了"，
// 必须手动点一次「恢复全部」才正常。
// 下面这个"单位网格"不含任何位移，打开时显式传给 LqFy，等价于自动点了一次「恢复全部」。
//   · 空字符串不行 —— PS 会报「没有其它信息可用」并且窗口根本打不开；
//   · 这 664 字节是从 PS 里真取出来的：打开液化 → 点「恢复全部」→ 点「确定」
//     → 读智能滤镜 filterFX 里的 LqMe。结构 = 64 字节头 + 150 × 0xE1 哨兵值，
//     头部数值和画布尺寸无关（1600x1000 实测同样有效、竖线全程笔直）。
var MI_EMPTY_MESH_HEX = '000000047966714c6873654d02000000e100000096000000000000000100000000000000' +
    '5e000000580200002603000000000000000000005802000084030000' +
    (function () { var s = '', i; for (i = 0; i < 150; i++) { s += 'e1000000'; } return s; })();

function MI_emptyMesh() {
    var h = MI_EMPTY_MESH_HEX, s = '', i;
    for (i = 0; i < h.length; i += 2) { s += String.fromCharCode(parseInt(h.substr(i, 2), 16)); }
    return s;
}

// 单独抽出来，方便自动化测试时替换成"直接应用一个已知网格"
// 注意：这里绝对不能用 app.runMenuItem —— 'LqFy' 是命令 ID，不是菜单项 ID，
// 用 runMenuItem 会弹「对象"<未知的>菜单项目"当前不可用」而且打不开液化。
function MI_LiquifyOpen() {
    var d = new ActionDescriptor();
    d.putData(charIDToTypeID('LqMe'), MI_emptyMesh());
    executeAction(charIDToTypeID('LqFy'), d, DialogModes.ALL);
}

function MI_Liquify() {
  var usable = [];
  var proxyId = -1;
  var miStep = 'init';
  try {
    var doc = app.activeDocument;
    miStep = 'selIds';
    var ids = MI_selIds();
    if (!ids.length) { return 'ERR|NO_SELECTION'; }

    // 只处理普通层(1)与智能对象(5)；调整层/填充层等无法液化，跳过
    miStep = 'filter';
    var skipped = 0;
    for (var i = 0; i < ids.length; i++) {
      var k = MI_kindOf(ids[i]);
      if (k === 1 || k === 5) { usable.push(ids[i]); } else { skipped++; }
    }
    if (!usable.length) { return 'ERR|NO_USABLE_LAYER'; }

    // 1) 复制 -> (合并) -> 转智能对象 = 液化代理
    miStep = 'duplicate';
    MI_duplicateLayers(usable);
    // 只选了一层时没有可合并的对象，直接转智能对象
    // （否则 PS 会报「合并图层当前不可用」并弹「对象当前不可用」框）
    if (usable.length > 1) {
      miStep = 'merge';
      executeAction(charIDToTypeID('Mrg2'), new ActionDescriptor(), DialogModes.NO);
    }
    miStep = 'smartObject';
    executeAction(stringIDToTypeID('newPlacedLayer'), new ActionDescriptor(), DialogModes.NO);
    proxyId = doc.activeLayer.id;

    // 2) 隐藏原层：画面里只剩代理，预览干净、没有重影
    MI_setVisible(usable, false);

    // 3) 打开液化（模态，等用户点确定）
    //    用户点取消时 Photoshop 会抛异常，所以这里必须吞掉，
    //    统一靠"有没有生成智能滤镜"来判断到底是确定还是取消。
    miStep = 'liquify';
    MI_setActive([proxyId]);
    var openErr = '';
    try { MI_LiquifyOpen(); } catch (eOpen) { openErr = eOpen.message; }

    // 4) 点了确定才会有智能滤镜；没有 = 用户取消
    miStep = 'readMesh';
    var mesh = MI_readMesh(proxyId);
    if (!mesh) {
      MI_deleteLayers([proxyId]);
      MI_setVisible(usable, true);
      MI_setActive(usable);
      return 'CANCEL|' + openErr;
    }

    // 5) 逐层解除透明像素锁和位置锁，跳过全锁层。
    MI_clearAllLocks(usable);

    // 6) 把同一个网格回放到每一个原层
    //    性能：早期版本每层要跑 3 次 executeAction（显示 + 选中 + 回放），
    //    图层一多就肉眼可见地转圈。这里做了两处精简：
    //      a) 可见性批量恢复一次（原来在循环里逐层 Shw），去掉 N 次往返
    //      b) 省掉逐层 MI_setVisible —— 批量 Shw 已经把原层全部恢复可见了
    //    只留下"选中 + 回放"这两步是每层必需的。
    miStep = 'replay';
    MI_setVisible(usable, true);

    var ok = 0;
    var failed = 0;
    var failedNames = [];
    for (var j = 0; j < usable.length; j++) {
      var lid = usable[j];
      try {
        MI_setActive([lid]);
        MI_replayMesh(mesh);
        ok++;
      } catch (e2) {
        failed++;
        // 别再静默吞掉：把层名和原因带回去，面板才说得清"为什么没成功"
        // 注意：层名只在失败时才查，成功的层不查 —— 省 N 次 executeActionGet
        var lname = '';
        try { lname = MI_layerName(lid); } catch (eN) { lname = '#' + lid; }
        failedNames.push(lname + '(' + (e2.message || '未知错误') + ')');
      }
    }

    // 6) 删掉代理，恢复选中
    miStep = 'cleanup';
    try { MI_deleteLayers([proxyId]); } catch (e3) {}
    MI_setActive(usable);

    // 失败明细用 '~' 分隔，避免和 '|' 分隔符冲突
    return 'OK|' + ok + '|' + usable.length + '|' + skipped + '|' + failed
        + '|' + failedNames.join('~');
  } catch (e) {
    // 兜底：不管哪一步出错，都尽量把图层状态还原，别把用户晾在半路
    try { if (proxyId > 0) { MI_deleteLayers([proxyId]); } } catch (e1) {}
    try { MI_setVisible(usable, true); } catch (e2) {}
    try { MI_setActive(usable); } catch (e3) {}
    return 'ERR|[' + miStep + '] ' + e.message;
  }
}
