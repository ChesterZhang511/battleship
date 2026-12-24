/*!
 * 海战大乱斗 · 游戏控制器（M2：人机对战完整流程）
 * 状态机：menu(主菜单) → place(布阵) → battle(对局) → over(结算)
 *
 * 对手抽象（为 M3 的 1v1 预留接缝）：
 *   battle 内所有"对手行为"都收敛在 opponentTakeShot / opponentNotify 两个函数里，
 *   M3 接入局域网时只需把它们换成 WebSocket 实现，其余流程不变。
 */
(function () {
  'use strict';
  const E = window.Engine, S = window.Sprites, AI = window.AI, SND = window.Sound;
  const $ = (s) => document.querySelector(s);

  /* ═══════════ 音效（选定组合：发炮A · 命中A · 未命中C；击沉固定款）═══════════ */
  const SFX_SET = { cannon: 'A', hit: 'A', miss: 'C' };
  const playSfx = (type) => { if (SND && SND.getSfxLevel() !== 'mute') SND.play(type, SFX_SET[type] || 'A'); };

  /* ═══════════ 通用 ═══════════ */
  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), ms || 1900);
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('on'));
    $(id).classList.add('on');
  }

  /* ═══════════ 棋盘渲染 ═══════════ */
  // 所有格子/标签显式指定行列（船另行显式占位，避免自动布局把格子挤走——preview 阶段踩过的坑）
  function buildGrid(gridEl) {
    let html = '<div class="lab" style="grid-row:1;grid-column:1"></div>';
    for (let i = 0; i < 9; i++)
      html += `<div class="lab" style="grid-row:1;grid-column:${i + 2}">${'ABCDEFGHI'[i]}</div>`;
    for (let r = 0; r < 9; r++) {
      html += `<div class="lab" style="grid-row:${r + 2};grid-column:1">${r + 1}</div>`;
      for (let c = 0; c < 9; c++)
        html += `<div class="cell" data-r="${r}" data-c="${c}" style="grid-row:${r + 2};grid-column:${c + 2}"></div>`;
    }
    gridEl.innerHTML = html;
    const cellAt = {};
    gridEl.querySelectorAll('.cell').forEach(el => { cellAt[el.dataset.r + ',' + el.dataset.c] = el; });
    return cellAt;
  }

  // p: {id, row, col, dir}；opts.wreck → 灰度残骸 + 击沉印章 + 烟
  // 尺寸由 CSS 类 h/v + --s 变量驱动，随棋盘自动缩放
  function shipDiv(p, opts) {
    const size = E.shipSpec(p.id).size;
    const d = document.createElement('div');
    d.className = 'ship ' + p.dir + (opts && opts.wreck ? ' wreck' : '');
    d.dataset.ship = p.id;
    d.style.setProperty('--s', size);
    if (p.dir === 'h') {
      d.style.gridRow = p.row + 2;
      d.style.gridColumn = `${p.col + 2} / span ${size}`;
    } else {
      d.style.gridRow = `${p.row + 2} / span ${size}`;
      d.style.gridColumn = p.col + 2;
    }
    d.innerHTML = S.svg(p.id, '');
    if (opts && opts.wreck) d.insertAdjacentHTML('beforeend', '<div class="stamp">击沉！</div>');
    return d;
  }

  function renderShips(gridEl, board) {
    gridEl.querySelectorAll('.ship').forEach(x => x.remove());
    for (const p of E.placements(board))
      gridEl.appendChild(shipDiv(p, { wreck: p.sunk }));
  }

  function markCell(cellAt, r, c, outcome, isMine, gridEl) {
    const cell = cellAt[r + ',' + c];
    if (outcome === 'miss') { cell.classList.add('miss'); return; }
    if (outcome === 'sunk') { cell.classList.add('sunk'); return; } // 击沉格：灰海+气泡，残骸印章由船渲染
    // 命中：爆炸贴图挂到棋盘上（位于船之上、画布全透明，不遮挡船体）；
    // 我方海域用"软火"变体（分层半透明，透出船体）
    cell.classList.add('hit');
    const boom = document.createElement('div');
    boom.className = 'boom';
    boom.dataset.boom = r + ',' + c;
    boom.style.gridRow = r + 2;
    boom.style.gridColumn = c + 2;
    boom.innerHTML = S.explosionSVG('', isMine ? { soft: true } : null);
    gridEl.appendChild(boom);
  }

  // 击沉：整艘船的所有格子变灰海、火光熄灭（"火灭了，船沉了"）
  function markSunkCells(cellAt, ship, gridEl) {
    for (const [r, c] of E.shipCells(ship)) {
      const cell = cellAt[r + ',' + c];
      cell.classList.remove('hit');
      cell.classList.add('sunk');
      const b = gridEl.querySelector(`.boom[data-boom="${r},${c}"]`);
      if (b) b.remove();
    }
  }

  /* ═══════════ 屏幕① 主菜单 ═══════════ */
  const AI_DIFFICULTY = 'hard'; // 人机对战固定最强 AI

  // 1v1 局域网对战（net.js + server.py）：敌方真实棋盘在对方机器上，本端只见开炮结果
  const pvp = { on: false, joined: false, first: null, role: null };
  const NET = window.Net || null;

  $('#btn-start-pve').addEventListener('click', () => {
    if (pvp.joined && NET) { NET.leave(); } // 从 PvP 回到 PvE：退出房间，别占位
    pvp.on = false; pvp.joined = false; pvp.role = null;
    enterPlacement('pve');
  });

  /* —— 双入口（首页互斥）：无房=创建房间 / 有房=加入房间 ——
     进首页时查 /api/room-state 决定显示哪个按钮（创建与加入互斥）；
     本页由对战服务托管（http）→ 直接进房间；file:// 直开 → 房主探测本机服务自动跳转、
     加入者弹窗输入房主地址。?host=1 / ?join=1 = 跳转落地后自动续跑流程。 */
  function netProbeLocalServer() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    return fetch('http://127.0.0.1:8080/api/info', { mode: 'no-cors', signal: ctrl.signal })
      .then(() => true)
      .catch(() => false)
      .finally(() => clearTimeout(timer));
  }

  // 首页 PvP 按钮互斥：0 席=创建；1 席=加入；2 席/对局中=满员提示。服务不可达也显示创建（点了再引导）
  async function syncPvpButtons() {
    const host = $('#btn-pvp-host'), join = $('#btn-pvp-join'), busy = $('#pvp-busy');
    if (!host || !join || location.protocol === 'file:') return; // file:// 直开走旧流程（按钮都留）
    let st = null;
    try { st = await (await fetch('/api/room-state')).json(); } catch (_) {}
    const seats = st ? st.seats : 0;
    host.hidden = seats > 0;      // 有房：藏创建
    join.hidden = seats === 0;    // 无房：藏加入
    busy.hidden = !(st && seats >= 2); // 满员/对战中：提示替代按钮
    if (st && seats === 2) { join.hidden = true; }
  }
  // 每次回到首页刷新一次（房间状态随时在变）
  new MutationObserver(() => {
    if ($('#screen-menu').classList.contains('on')) syncPvpButtons();
  }).observe($('#screen-menu'), { attributes: true, attributeFilter: ['class'] });

  async function pvpEnter(role) {
    if (!NET) return;
    if (location.protocol === 'file:') { // 双击 index.html 直开：没有服务，先解决"从哪连"
      if (role === 'host') {
        toast('🛰 正在检查本机对战服务…', 1400);
        const ok = await netProbeLocalServer();
        if (ok) location.href = 'http://127.0.0.1:8080/?host=1'; // 服务已在跑 → 直接进建房页
        else toast('⚠ 本机还没启动对战服务：双击项目里的 start-pvp.bat（会自动打开浏览器建房）', 4200);
      } else {
        openJoinDialog(); // 加入者需要房主的地址
      }
      return;
    }
    const r = await NET.join().catch(() => null);
    if (!r || r.status === 'full') {
      toast(r && r.status === 'full' ? '当前房间已有两位玩家对战中，稍后再试'
        : '⚠ 连接对战服务失败：请房主先启动对战服务', 3200);
      syncPvpButtons(); // 进房失败后刷新按钮（可能刚好满员）
      return;
    }
    // 页面重生判定：服务端说房间还在对局中，但本端对局内存态已丢（reload）——
    // 布阵不可跨页恢复（泄露布阵=作弊），诚实广播双方回布阵重开。
    // 覆盖两种时序：WS 闪断窗口内回来（resumed）/ 窗口外重进房（in_game）——都要判
    if ((r.resumed || r.in_game) && !game.myBoard) {
      NET.send({ type: 'session-lost' });
      toast('📡 页面已刷新，本局无法恢复——双方重新布阵吧', 3200);
    }
    pvp.role = role;
    pvp.joined = true;
    enterPlacement('pvp');
    // 单人时盖等待大字层（对方进来 paired 后揭开）；双人在房（加入者）直接布阵
    syncWaitCover(r.paired ? 2 : 1);
    if (role === 'host') showInvite(); // 房主：展示邀请链接（发给朋友用的）
  }
  $('#btn-pvp-host').addEventListener('click', () => pvpEnter('host'));
  $('#btn-pvp-join').addEventListener('click', () => pvpEnter('join'));

  // URL 参数自动流程：?host=1（start-pvp.bat 自动开浏览器）/?join=1（地址弹窗跳转落地）
  {
    const q = new URLSearchParams(location.search);
    if ((q.get('host') === '1' || q.get('join') === '1') && $('#screen-menu').classList.contains('on'))
      pvpEnter(q.get('host') === '1' ? 'host' : 'join');
    else syncPvpButtons(); // 普通打开：按房间状态显示创建/加入
  }

  /* —— PvP 单人等待大字层：两个阶段复用同一张毛玻璃 ——
     enter：等对方进入（建房后单人）——paired 广播揭开，3s 轮询自愈兜底；
     ready：等对方布阵（我方已点开战）——只有 start（双就绪掷硬币）或房间散才揭开，
            轮询不得碰它（对方人已在房，seats≥2 是常态，照 enter 的逻辑 3s 就会误揭） */
  let waitPoll = null;
  let waitPhase = null; // null（无层）| 'enter' | 'ready'
  function exitWaiting(reason) {
    const el = $('#wait-cover');
    if (el && !el.hidden) el.hidden = true;
    if (waitPoll) { clearInterval(waitPoll); waitPoll = null; }
    waitPhase = null;
    pvp.joined = false;
    netStatus(reason);
  }
  function syncWaitCover(seats) {
    const el = $('#wait-cover');
    if (!el) return;
    const alone = placing.mode === 'pvp' && seats === 1;
    el.hidden = !alone;
    if (waitPoll) { clearInterval(waitPoll); waitPoll = null; }
    if (!alone) { waitPhase = null; return; }
    waitPhase = 'enter'; // 默认按"等进入"（ready 阶段由 btn-fight 显式指定）
    if (location.protocol === 'file:') return;
    waitPoll = setInterval(async () => {
      if (waitPhase !== 'enter' || placing.mode !== 'pvp' || !$('#screen-place').classList.contains('on')) {
        clearInterval(waitPoll); waitPoll = null; return;
      }
      try {
        const st = await (await fetch('/api/room-state')).json();
        if (!st) return;
        if (waitPhase !== 'enter') return; // 期间切到 ready（点了开战）：轮询立即让位
        if (st.seats >= 2 && st.pids && st.pids.includes(NET.myId)) {
          // 席位齐了（paired 广播若丢失，这里兜底揭开）
          clearInterval(waitPoll); waitPoll = null;
          waitPhase = null;
          el.hidden = true;
          pvp.joined = true;
          netStatusQuiet(); // 配对成功：不弹药丸，等待层的消失即配对信号
        } else if (st.seats > 0 && st.pids && !st.pids.includes(NET.myId)) {
          // 本人已被清房波及（静默踢出的兜底发现）：退出等待，提示重新进房
          clearInterval(waitPoll); waitPoll = null;
          exitWaiting('房间已散，回主页重新匹配吧');
          toast('📡 房间已散伙，回主页重新匹配', 3000);
        }
      } catch (_) { /* 服务暂不可达：下一轮再查 */ }
    }, 3000);
  }
  // 等对方布阵阶段（btn-fight 调用）：层显示但轮询不参与——只等 start / room-cleared
  function coverWaitReady() {
    const el = $('#wait-cover');
    if (!el) return;
    if (waitPoll) { clearInterval(waitPoll); waitPoll = null; }
    waitPhase = 'ready';
    el.hidden = false;
  }
  // 服务器清房通知（显式离开/布阵期断线/宽容窗超时都会触发）
  NET.on('room-cleared', () => {
    if (placing.mode === 'pvp' && $('#screen-place').classList.contains('on')) {
      exitWaiting('房间已散');
      toast('📡 房间已散伙，回主页重新匹配', 3000);
    }
  });

  /* —— 房主邀请链接（布阵页展示 + 一键复制）—— */
  function hideInvite() { const el = $('#invite-row'); if (el) el.hidden = true; }
  let inviteWired = false;
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { if (document.execCommand('copy')) done(); } catch (_) {}
    ta.remove();
  }
  function showInvite() {
    const row = $('#invite-row');
    if (!row) return;
    fetch('/api/info').then(r => r.json()).then((info) => {
      const url = info && info.urls && info.urls[0];
      if (!url) return;
      $('#invite-url').textContent = url;
      row.hidden = false;
      netStatus('🏠 房间已创建！把上面的链接发给朋友，等 TA 加入');
      if (inviteWired) return;
      inviteWired = true;
      $('#btn-copy-invite').addEventListener('click', () => {
        const text = $('#invite-url').textContent;
        const done = () => toast('📋 邀请链接已复制，发给朋友吧！', 2200);
        if (navigator.clipboard && navigator.clipboard.writeText)
          navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
        else fallbackCopy(text, done);
      });
    }).catch(() => netStatus('🏠 房间已创建！等待朋友加入'));
  }

  /* —— 加入弹窗（file:// 直开的加入者：输入房主地址 → 跳转房主服务自动加入）—— */
  function openJoinDialog() {
    const dlg = $('#join-dialog');
    if (!dlg) return;
    $('#join-addr').value = localStorage.getItem('bs-host-addr') || '';
    dlg.classList.add('on');
    setTimeout(() => $('#join-addr').focus(), 60);
  }
  $('#btn-join-cancel').addEventListener('click', () => $('#join-dialog').classList.remove('on'));
  $('#join-addr').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-join-confirm').click(); });
  $('#btn-join-confirm').addEventListener('click', () => {
    // 容错：粘整段链接也认（去协议/去尾巴 → host:port）
    const addr = ($('#join-addr').value || '').trim()
      .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\/+$/, '');
    if (!/^[\w.-]+:\d{2,5}$/.test(addr)) { toast('地址格式不对：应形如 192.168.1.5:8080（或直接贴房主发的链接）', 3000); return; }
    localStorage.setItem('bs-host-addr', addr); // 记住，下次免输
    $('#join-dialog').classList.remove('on');
    toast('🔗 正在连接 ' + addr + ' …', 1600);
    location.href = 'http://' + addr + '/?join=1';
  });

  /* ═══════════ 屏幕② 布阵 ═══════════ */
  const placeGrid = $('#place-grid');
  const placeFleet = $('#place-fleet');
  const placing = { board: null, selected: null, dir: 'h' };
  let placeCellAt = null, ghost = null, lastHover = null;

  function validAt(board, id, r, c, dir) {
    const size = E.shipSpec(id).size;
    const cells = E.shipCells({ row: r, col: c, dir, size });
    return cells.every(([rr, cc]) => E.inBoard(rr, cc) &&
      (board.cells[rr][cc] === null || board.cells[rr][cc] === id));
  }

  function nextUnplaced() {
    for (const s of E.FLEET_SPEC) if (!placing.board.ships[s.id]) return s.id;
    return null;
  }

  // 布阵页网络状态条（仅 PvP 显示）
  const netPill = () => $('#net-status');
  function netStatus(text) {
    const el = netPill();
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
  }
  // PvP 配对后不再弹"对手已加入"药丸——配对即揭开等待层，界面保持干净；
  // 配对状态只通过等待层的出现/消失表达
  function netStatusQuiet() { netStatus(''); }

  function enterPlacement(mode) {
    placing.mode = mode || 'pve';
    hideInvite(); // 房主邀请行仅在创建对局后展示
    syncWaitCover(0); // 等待层默认隐藏（PvP 单人时由 pvpEnter 按席位盖上）
    if (SND) SND.stopBGM(); // 离开对局（再来一局回布阵）淡出
    placing.board = E.createBoard();
    placing.selected = nextUnplaced();
    placing.dir = 'h';
    ghost = null;
    placeCellAt = buildGrid(placeGrid);
    renderShips(placeGrid, placing.board);
    renderPlaceFleet();
    updatePlaceTip();
    // 解除就绪锁（上一局"等待对方布阵"时禁用的按钮，新局/重开全部恢复）
    $('#btn-random').disabled = false;
    $('#btn-rotate').disabled = false;
    netStatus(placing.mode === 'pvp' ? '🛰 已连接对战服务，等待对手加入…' : '');
    showScreen('#screen-place');
  }

  function updatePlaceTip() {
    const tip = $('#place-tip');
    if (E.isFleetComplete(placing.board)) tip.textContent = '✅ 布阵完成！点「开战！」';
    else tip.textContent = '🛠 布阵：点下方选船，再点海域放置 · 右键或 R 旋转';
    $('#btn-fight').disabled = !E.isFleetComplete(placing.board);
  }

  function renderPlaceFleet() {
    placeFleet.innerHTML = '';
    for (const spec of E.FLEET_SPEC) {
      const placed = !!placing.board.ships[spec.id];
      const chip = document.createElement('div');
      chip.className = 'chip pick' + (placed ? ' placed' : '') + (placing.selected === spec.id ? ' selected' : '');
      chip.dataset.shipId = spec.id; // 长按拖拽从这里识别船型
      chip.innerHTML = S.chipSVG(spec.id) + `<span>${spec.name}·${spec.size}${placed ? ' ✓' : ''}</span>`;
      chip.addEventListener('click', () => {
        const p = placing.board.ships[spec.id];
        if (p) { placing.dir = p.dir; E.removeShip(placing.board, spec.id); renderShips(placeGrid, placing.board); }
        placing.selected = spec.id;
        renderPlaceFleet();
        updatePlaceTip();
      });
      placeFleet.appendChild(chip);
    }
  }

  // 钳制船头：保证船体整体留在海域内（横放收列、竖放收行）——
  // 幽灵预览与实际摆放共用，杜绝任何"船画出海域"的情况
  function clampHead(r, c, size, dir) {
    if (dir === 'h') return { r: Math.min(Math.max(r, 0), 8), c: Math.min(Math.max(c, 0), 9 - size) };
    return { r: Math.min(Math.max(r, 0), 9 - size), c: Math.min(Math.max(c, 0), 8) };
  }

  function showGhost(r, c) {
    if (!placing.selected) { hideGhost(); return; }
    const spec = E.shipSpec(placing.selected);
    const head = clampHead(r, c, spec.size, placing.dir); // 预览钳进海域
    r = head.r; c = head.c;
    const bad = !validAt(placing.board, placing.selected, r, c, placing.dir);
    if (!ghost) { ghost = document.createElement('div'); placeGrid.appendChild(ghost); }
    ghost.className = 'ghost-box ' + placing.dir + (bad ? ' bad' : '');
    ghost.style.setProperty('--s', spec.size);
    if (placing.dir === 'h') {
      ghost.style.gridRow = r + 2;
      ghost.style.gridColumn = `${c + 2} / span ${spec.size}`;
    } else {
      ghost.style.gridRow = `${r + 2} / span ${spec.size}`;
      ghost.style.gridColumn = c + 2;
    }
    ghost.innerHTML = S.svg(placing.selected, '');
  }
  function hideGhost() {
    if (ghost) { ghost.remove(); ghost = null; }
  }
  function rotateSelected() {
    placing.dir = placing.dir === 'h' ? 'v' : 'h';
    if (lastHover) showGhost(lastHover[0], lastHover[1]);
  }

  placeGrid.addEventListener('mousemove', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    lastHover = [+cell.dataset.r, +cell.dataset.c];
    showGhost(lastHover[0], lastHover[1]);
  });
  placeGrid.addEventListener('mouseleave', () => { hideGhost(); lastHover = null; });
  placeGrid.addEventListener('contextmenu', (e) => { e.preventDefault(); rotateSelected(); });

  /* ───── 芯片长按拖拽（触屏/鼠标统一 Pointer Events）─────
     长按芯片 450ms：船体放大 1.35×（确认动画），进入拖拽态；
     拖影跟随手指，悬停棋盘时按格吸附并实时示绿/红（合法性）；
     松手：在棋盘上=放置（复用 clamp/place），否则=取消归位。
     拖拽中双击屏幕任意处=旋转（触屏无右键，拖拽中转是最高频操作）。 */
  let dragChip = null;       // 拖拽状态：{ id, dir, startX, startY, holdTimer, moved, ghostRow, ghostCol, lastTap }
  const DRAG_HOLD_MS = 450;

  function cellFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest ? el.closest('#place-grid .cell') : null;
    if (!cell) return null;
    return [+cell.dataset.r, +cell.dataset.c];
  }
  // 拖影合法性预览（复用 ghost 的吸附钳制与红/绿示色），不落子
  function dragPreview(r, c) {
    if (!dragChip) return;
    const spec = E.shipSpec(dragChip.id);
    const head = clampHead(r, c, spec.size, dragChip.dir);
    dragChip.ghostRow = head.r; dragChip.ghostCol = head.c;
    const bad = !validAt(placing.board, dragChip.id, head.r, head.c, dragChip.dir);
    if (!ghost) { ghost = document.createElement('div'); placeGrid.appendChild(ghost); }
    ghost.className = 'ghost-box ' + dragChip.dir + (bad ? ' bad' : '');
    ghost.style.setProperty('--s', spec.size);
    if (dragChip.dir === 'h') {
      ghost.style.gridRow = head.r + 2;
      ghost.style.gridColumn = `${head.c + 2} / span ${spec.size}`;
    } else {
      ghost.style.gridRow = `${head.r + 2} / span ${spec.size}`;
      ghost.style.gridColumn = head.c + 2;
    }
    ghost.innerHTML = S.svg(dragChip.id, '');
  }
  function endDragPreview() { hideGhost(); if (dragChip) { dragChip.ghostRow = null; dragChip.ghostCol = null; } }

  function startDragHold(specId, x, y) {
    // 由长按计时器调用：此刻 dragChip 是 pending 占位对象，本函数将其升级为真拖拽态。
    // 单船影方案：不造跟手拖影，只有格吸附框里的"位置船"（ghost）——拖到哪船在哪，
    // 绿/红即合法性，一目了然不重复
    if (!$('#screen-place').classList.contains('on')) { dragChip = null; return; }
    const pending = dragChip || {};
    const d = { id: specId, dir: placing.dir, startX: x, startY: y, moved: false, ghostRow: null, ghostCol: null, lastTap: 0, holdTimer: pending.holdTimer };
    dragChip = d;
    moveDrag(x, y); // 立即尝试吸附（手指按在芯片上时不在棋盘 → 无预览，拖入即现）
  }
  function moveDrag(x, y) {
    if (!dragChip) return;
    if (Math.hypot(x - dragChip.startX, y - dragChip.startY) > 6) dragChip.moved = true;
    const cell = cellFromPoint(x, y);
    if (cell) dragPreview(cell[0], cell[1]);
    else endDragPreview(); // 拖出棋盘：预览收起（拖回芯片区松手=取消）
  }
  function finishDrag() {
    if (!dragChip) return;
    const d = dragChip;
    dragChip = null;
    clearTimeout(d.holdTimer);
    const onBoard = d.ghostRow != null;
    endDragPreview();
    if (!onBoard) { if (!d.moved) toast('按住船拖到海域放置 · 拖拽中双击旋转'); return; } // 原地松手/拖出=取消
    const res = E.placeShip(placing.board, d.id, d.ghostRow, d.ghostCol, d.dir);
    if (!res.ok) { toast(res.reason === 'out_of_bounds' ? '超出海域边界了！' : '和其他船重叠了！'); return; }
    placing.selected = nextUnplaced();
    placing.dir = d.dir;
    renderShips(placeGrid, placing.board);
    renderPlaceFleet();
    updatePlaceTip();
  }
  function cancelDragHold() {
    if (!dragChip) return;
    const d = dragChip;
    dragChip = null;
    if (d.holdTimer) clearTimeout(d.holdTimer);
    endDragPreview();
  }
  // 拖拽中的双击旋转：两次 pointerdown 间隔 <300ms 且都在拖拽态 → 翻转方向（重画位置船）
  function dragTapRotate() {
    if (!dragChip) return;
    const now = performance.now();
    if (now - dragChip.lastTap < 300) {
      dragChip.dir = dragChip.dir === 'h' ? 'v' : 'h';
      if (dragChip.ghostRow != null) dragPreview(dragChip.ghostRow, dragChip.ghostCol);
      dragChip.lastTap = 0;
      return;
    }
    dragChip.lastTap = now;
  }

  // 芯片：长按进入拖拽；短按保持原"选中"行为（pointerup 时尚未成拖拽即走 click 链路）
  placeFleet.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const chip = e.target.closest('.chip.pick');
    if (!chip || $('#btn-rotate').disabled) return; // PvP 就绪锁期间不可拖
    const specId = chip.dataset.shipId;
    if (!specId) return;
    const x = e.clientX, y = e.clientY;
    const timer = setTimeout(() => {
      // 长按成立：立即选船 + 进入拖拽（无放大确认，直接跟手）
      placing.selected = specId;
      renderPlaceFleet();
      startDragHold(specId, x, y);
    }, DRAG_HOLD_MS);
    // pending 态：按住未满 450ms。此间移动 >10px 视为滑走（放弃长按，走原 click/选中链路）
    dragChip = { id: specId, dir: placing.dir, startX: x, startY: y, holdTimer: timer, moved: false, ghostRow: null, ghostCol: null, lastTap: 0, pending: true };
  });
  // 全局 pointermove：拖拽跟手（pending 态位移超阈值则放弃长按，避免误触发）
  document.addEventListener('pointermove', (e) => {
    if (!dragChip) return;
    if (dragChip.pending) {
      if (Math.hypot(e.clientX - dragChip.startX, e.clientY - dragChip.startY) > 10) {
        clearTimeout(dragChip.holdTimer);
        dragChip = null;
      }
      return;
    }
    e.preventDefault(); // 拖拽态：阻默认（触屏滚动等），拖影=格吸附位置船
    moveDrag(e.clientX, e.clientY);
  }, { passive: false });
  document.addEventListener('pointerup', () => {
    if (dragChip && dragChip.pending) { clearTimeout(dragChip.holdTimer); dragChip = null; return; } // 短按：交还 click
    finishDrag();
  });
  document.addEventListener('pointercancel', () => { if (dragChip && dragChip.pending) { clearTimeout(dragChip.holdTimer); } cancelDragHold(); });
  // 拖拽中的 pointerdown=双击检测（旋转）
  document.addEventListener('pointerdown', () => { if (dragChip && !dragChip.pending) dragTapRotate(); });

  placeGrid.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const r = +cell.dataset.r, c = +cell.dataset.c;

    // 点在已放的船上 → 拿起那艘船（幽灵锚回船头原位，避免从点击格跳位）
    const occupant = E.shipAt(placing.board, r, c);
    if (occupant && occupant.id !== placing.selected) {
      const head = { r: occupant.row, c: occupant.col };
      placing.dir = occupant.dir;
      E.removeShip(placing.board, occupant.id);
      placing.selected = occupant.id;
      renderShips(placeGrid, placing.board);
      renderPlaceFleet();
      updatePlaceTip();
      showGhost(head.r, head.c);
      return;
    }
    if (!placing.selected) { toast('先在下方选一艘船'); return; }

    // 摆放坐标同样钳制（与预览一致，贴边自动吸附）
    const spec = E.shipSpec(placing.selected);
    const head = clampHead(r, c, spec.size, placing.dir);
    const res = E.placeShip(placing.board, placing.selected, head.r, head.c, placing.dir);
    if (!res.ok) {
      toast(res.reason === 'out_of_bounds' ? '超出海域边界了！' : '和其他船重叠了！');
      return;
    }
    placing.selected = nextUnplaced(); // 自动选中下一艘未摆的
    renderShips(placeGrid, placing.board);
    renderPlaceFleet();
    updatePlaceTip();
    hideGhost();
  });

  $('#btn-rotate').addEventListener('click', rotateSelected);
  $('#btn-random').addEventListener('click', () => {
    placing.board = E.randomFleet();
    placing.selected = null;
    renderShips(placeGrid, placing.board);
    renderPlaceFleet();
    updatePlaceTip();
    hideGhost();
    toast('🎲 已随机布阵');
  });
  $('#btn-place-back').addEventListener('click', () => {
    if (pvp.joined && NET) NET.leave(); // PvP 布阵页返回 = 弃局离开（对方会收到「对方离开」）
    pvp.on = false; pvp.joined = false; pvp.role = null;
    hideInvite();
    showScreen('#screen-menu');
  });
  $('#btn-fight').addEventListener('click', () => {
    if (!E.isFleetComplete(placing.board)) return;
    // PvP：点「开战」= 就绪上报；双方就绪后服务端掷硬币发 start 才进对局。
    // 就绪后盖"等待对方布阵"毛玻璃层（棋盘虚化不可再改），对方就绪即随 start 揭开
    if (placing.mode === 'pvp') {
      if (!pvp.joined) { toast('未连接对战服务，请从主页重新进入', 2600); return; }
      $('#btn-fight').disabled = true;
      $('#btn-random').disabled = true;   // 就绪后锁随机/旋转——布阵已上报，不能再改
      $('#btn-rotate').disabled = true;
      const cover = $('#wait-cover');
      cover.querySelector('.wait-title').innerHTML = '等待其他玩家布局完成<span class="dots"><i>·</i><i>·</i><i>·</i></span>';
      cover.querySelector('.wait-sub').textContent = '你的舰队已就位 ⚓ 掷硬币马上开始';
      coverWaitReady(); // ready 阶段：层显示但轮询不参与（只等 start / room-cleared）
      NET.send({ type: 'ready' });
      return;
    }
    enterBattle(placing.board);
  });

  document.addEventListener('keydown', (e) => {
    if (!$('#screen-place').classList.contains('on')) return;
    if ($('#btn-rotate').disabled) return; // PvP 就绪上报后布阵已锁（等待对方布阵中）
    if (e.key === 'r' || e.key === 'R') rotateSelected();
    if (e.key === 'Escape') { placing.selected = null; renderPlaceFleet(); hideGhost(); }
  });

  /* ═══════════ 屏幕③ 对局 ═══════════ */
  const enemyGrid = $('#enemy-grid'), myGrid = $('#my-grid');
  const enemyFleetEl = $('#enemy-fleet'), myFleetEl = $('#my-fleet');
  const enemyPanel = $('#screen-battle .panel.enemy');
  const myPanel = $('#screen-battle .panel.mine');

  // 手机对局布局：操作的海域全尺寸，非操作海域缩成迷你展示（桌面端 .small 无样式，不生效）
  function setFocus(which) { // 'enemy' | 'mine'
    enemyPanel.classList.toggle('small', which !== 'enemy');
    myPanel.classList.toggle('small', which !== 'mine');
  }
  const game = {
    myBoard: null, enemyBoard: null, enemyTarget: null, ai: null,
    turn: 'me', locked: false, over: false,
    round: 1, myShots: 0, myHits: 0, sunkEnemy: 0,
    enemySunkSizes: null, loseBy: null,
  };
  let enemyCellAt = null, myCellAt = null;

  function enterBattle(myBoard, opts) {
    opts = opts || {};
    pvp.on = !!opts.pvp;
    game.myBoard = myBoard;
    // PvP：敌方真实棋盘在对方机器上（本地不生成，结算由对方回传）
    game.enemyBoard = pvp.on ? null : E.randomFleet();
    game.enemyTarget = E.createTarget();
    game.ai = pvp.on ? null : AI.create(AI_DIFFICULTY);
    document.body.dataset.ai = pvp.on ? 'pvp' : game.ai.difficulty; // 观测钩子：对局对手类型
    game.turn = pvp.on ? (pvp.first === NET.myId ? 'me' : 'ai') : 'me'; // 先手由服务端掷硬币
    game.locked = false; game.over = false;
    game.round = 1; game.myShots = 0; game.myHits = 0; game.sunkEnemy = 0;
    game.enemySunkSizes = { 2: 0, 3: 0, 5: 0 }; game.loseBy = null;

    // 道具：双方海域各刷 3+3（我方可见，敌方隐藏）；一格最多一物（互不重叠、避开船）
    items.mine = E.rollItems(myBoard);   // 我方海域道具：只刷水面（避开我方船）
    items.enemy = pvp.on ? [] : E.rollItems(game.enemyBoard); // PvP：敌方道具在对方那，拾取信息随结算回传
    items.inv = { scout: 0, strike: 0 };
    items.enemyInv = { scout: 0, strike: 0 };
    items.armed = null;

    enemyCellAt = buildGrid(enemyGrid);
    myCellAt = buildGrid(myGrid);
    renderShips(myGrid, game.myBoard);
    renderItemDrops();          // 我方海域道具图标配浮动动画
    renderMyFleet();
    renderEnemyFleet();
    renderInvBar();
    renderEnemyInvBar();
    mountTurrets();   // 双方炮台就位（炮口复位待机姿态）
    flying = false;
    if (SND && SND.getBgmLevel() !== 'mute') SND.startBGM(); // 进对局起 BGM（挡位非静音时）
    updateBattleLabels();
    $('#overlay').classList.remove('on');
    netStatus('');
    syncWaitCover(0); // "等待对方布阵"层随开局揭开；并把大字文案复位（下局建房再用）
    const wcTitle = $('#wait-cover .wait-title'), wcSub = $('#wait-cover .wait-sub');
    if (wcTitle) wcTitle.innerHTML = '等待其他玩家进入<span class="dots"><i>·</i><i>·</i><i>·</i></span>';
    if (wcSub) wcSub.textContent = '链接已就绪，发给朋友吧 ⚓';
    setBubble(game.turn === 'me');
    if (game.turn === 'me') enemyGrid.classList.add('hot');
    if (pvp.on)
      toast(game.turn === 'me' ? '🪙 掷硬币结果：你先手，开炮！' : '🪙 掷硬币结果：对方先手，准备迎战！', 2600);
    showScreen('#screen-battle');
  }

  /* ═══════════ 道具系统 ═══════════ */
  const items = { mine: null, enemy: null, inv: { scout: 0, strike: 0 }, armed: null };
  const itemBarEl = $('#item-bar');
  const itemBarEnemyEl = $('#item-bar-enemy');

  // 我方海域道具图（可见 + 浮动动画）；敌方道具不渲染（打中才触发）
  function renderItemDrops() {
    myGrid.querySelectorAll('.item-drop').forEach(x => x.remove());
    for (const drop of items.mine) {
      const d = document.createElement('div');
      d.className = 'item-drop';
      d.dataset.item = drop.id;
      d.style.gridRow = drop.pos[0] + 2;
      d.style.gridColumn = drop.pos[1] + 2;
      d.innerHTML = drop.id === 'scout' ? S.scoutIconSVG() : S.strikeIconSVG();
      myGrid.appendChild(d);
    }
  }

  // 库存栏（各面板顶行 · I1 右侧空白）：两个道具固定占位，无则置灰；hover 显示用途说明
  const ITEM_TIP = {
    scout: '侦察标记：暴露敌方一艘战舰的 1 格位置，持续数秒',
    strike: '高爆导弹：装填后点击敌方海域，一次齐爆 2×2 范围',
  };
  function renderInvBar() {
    itemBarEl.innerHTML = '';
    for (const id of ['scout', 'strike']) {
      // 数量常显在图标角上（白底墨字描边，非悬浮也看得清）；无道具不显示
      const n = items.inv[id] || 0;
      const chip = document.createElement('div');
      chip.className = 'item-chip' + (n === 0 ? ' empty' : '') + (items.armed === id ? ' armed' : '');
      chip.dataset.item = id;
      chip.innerHTML = (id === 'scout' ? S.scoutIconSVG() : S.strikeIconSVG())
        + `<span class="tip">${ITEM_TIP[id]}</span>`
        + (n > 0 ? `<span class="cnt">${n}</span>` : '');
      if (n > 0) chip.addEventListener('click', () => armItem(id));
      itemBarEl.appendChild(chip);
    }
  }

  // 敌方道具栏（敌方面板顶行）：敌方已拾取数量（AI 抢走你的道具时可见）
  function renderEnemyInvBar() {
    if (!itemBarEnemyEl) return;
    itemBarEnemyEl.innerHTML = '';
    for (const id of ['scout', 'strike']) {
      const n = items.enemyInv[id] || 0;
      const chip = document.createElement('div');
      chip.className = 'item-chip small' + (n === 0 ? ' empty' : '');
      chip.innerHTML = (id === 'scout' ? S.scoutIconSVG() : S.strikeIconSVG())
        + (n > 0 ? `<span class="cnt">${n}</span>` : '');
      itemBarEnemyEl.appendChild(chip);
    }
  }

  // 使用道具：均进入瞄准态（scout=雷达扫描 3×3；strike=导弹 2×2），再点芯片取消
  function armItem(id) {
    if (game.over || game.turn !== 'me' || flying) return;
    if (items.armed === id) { items.armed = null; renderInvBar(); toast('已取消瞄准', 1600); return; }
    if (id === 'scout' && items.inv.scout > 0) {
      items.armed = 'scout';
      renderInvBar();
      toast('📡 雷达已就绪：点击敌方海域一格，以它为中心扫描 3×3', 2200);
    } else if (id === 'strike' && items.inv.strike > 0) {
      items.armed = 'strike';
      renderInvBar();
      toast('🚀 导弹已装填：点击敌方海域任意格，打击其 2×2 范围', 1800);
    }
  }

  // 雷达扫描：以 (r,c) 为中心的 3×3（贴边钳制）。
  // 动效：雷达车升起大锅旋转 → 3×3 上圆形雷达扫描臂转一圈（1.6s）→
  // 扫描臂按角度掠过各格，含存活船体的格在被扫到时弹出瞄准镜标记（0.5s 后消失）。
  // 音效：启动播声呐 ping（radar），每扫到一艘船弹标记时播发现蜂鸣（blip）；扫描不探测道具（只读船体）。
  function useScout(r, c) {
    dismissStayBanner(); // 我方操作确定：YOUR TURN 常驻徽章退场
    r = Math.min(Math.max(r, 1), 7);
    c = Math.min(Math.max(c, 1), 7);
    items.inv.scout--;
    items.armed = null;
    renderInvBar();
    hideAim();
    flying = true; // 扫描期间锁操作
    playSfx('radar'); // 声呐 ping：扫描启动
    const area = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) area.push([r + dr, c + dc]);

    // 某格有存活船体才弹标记；标记 0.5s 后消失（非常驻）。
    // PvP：敌方棋盘在对方机器上 → 发 scout 请求（带扫描中心：被扫方要演这段雷达动效），
    // 对方回传一艘存活船的一格坐标（立即回传不等动画——本方在等）
    const pendingReveal = pvp.on ? NET.call({ type: 'scout', r, c }, 'scout-result', 6000) : null;
    const revealCell = (rr, cc) => {
      if (!pvp.on) { // PvE：本地读敌方棋盘
        const shipId = game.enemyBoard.cells[rr][cc];
        if (!(shipId && !game.enemyBoard.ships[shipId].sunk)) return 0;
      }
      playSfx('blip'); // 发现信号：瞄准镜弹出的"嘀"
      const m = document.createElement('div');
      m.className = 'scout-mark';
      m.style.gridRow = rr + 2;
      m.style.gridColumn = cc + 2;
      m.innerHTML = S.scoutIconSVG();
      enemyGrid.appendChild(m);
      setTimeout(() => m.classList.add('out'), 1000);  // 出现 1s
      setTimeout(() => m.remove(), 1450);               // 消失动画后移除
      return 1;
    };

    const finishScan = (found) => {
      toast(found ? `🔍 雷达扫描：${E.formatCoord(r, c)} 区域发现 ${found} 处敌舰信号！` : `雷达扫描 ${E.formatCoord(r, c)} 区域：未发现敌舰`, 2600);
      flying = false;
      // 扫描即行动：结束后换对方（PvE→AI 可能用道具/开炮；PvP→等 networkTurn）
      handOverToOpponent();
    };
    const truckDown = () => {
      turretMineMount.classList.remove('up');
      setTimeout(() => {
        turretMineMount.innerHTML = S.turretSVG('#FFD93D');
        const h = turretMineMount.querySelector('.th-head');
        h.style.transformBox = 'view-box';
        h.style.transformOrigin = S.TURRET_PIVOT[0] + 'px ' + S.TURRET_PIVOT[1] + 'px';
        h.style.transition = 'transform .28s ease-out';
        h.style.transform = 'rotate(-18deg)';
      }, 400);
    };

    // 雷达车升起 + 圆形扫描（桌面）；手机直接逐格快闪
    if (turretActive()) {
      turretMineMount.innerHTML = S.radarTruckSVG('#FFD93D');
      void turretMineMount.offsetWidth;
      turretMineMount.classList.add('up');
      // 3×3 圆形雷达扫描：扫描臂从正上方顺时针转一圈
      const sweep = document.createElement('div');
      sweep.className = 'scan-radar';
      sweep.style.gridRow = `${r - 1 + 2} / span 3`;
      sweep.style.gridColumn = `${c - 1 + 2} / span 3`;
      enemyGrid.appendChild(sweep);
      const SWEEP_MS = 3400; // 扫描臂转一圈 3.4s（与 CSS radarSweep 时长一致）
      setTimeout(() => sweep.remove(), SWEEP_MS + 100);
      if (pvp.on) {
        // 扫完收对方回传的那一格（通常早就到了，等动画而已）
        setTimeout(async () => {
          const d = await pendingReveal;
          const found = d && d.r != null ? revealCell(d.r, d.c) : 0;
          finishScan(found);
          truckDown();
        }, SWEEP_MS + 250);
      } else {
        // PvE：按扫描臂角度触发各格：以中心为原点，9 格（含中心）的角度
        const center = { x: c, y: r };
        const triggered = area.map(([rr, cc]) => {
          const dx = cc - center.x, dy = rr - center.y;
          let ang = Math.atan2(dx, -dy); // 正上=0，顺时针
          if (ang < 0) ang += Math.PI * 2;
          return { rr, cc, t: (ang / (Math.PI * 2)) * SWEEP_MS };
        });
        let found = 0;
        for (const g of triggered) {
          setTimeout(() => { found += revealCell(g.rr, g.cc); }, g.t + 60);
        }
        setTimeout(() => {
          finishScan(found);
          truckDown();
        }, SWEEP_MS + 250);
      }
    } else if (pvp.on) {
      pendingReveal.then(d => {
        const found = d && d.r != null ? revealCell(d.r, d.c) : 0;
        finishScan(found);
      });
    } else {
      let found = 0;
      area.forEach(([rr, cc], i) => setTimeout(() => { found += revealCell(rr, cc); }, i * 90));
      setTimeout(() => finishScan(found), 950);
    }
  }

  // 拾取判定：击中的格子若是我方海域道具格（AI 打中）或敌方海域道具格（我打中）。
  // 一格最多一物：命中即从掉落列表摘除该格的道具
  function tryPickup(side, r, c) {
    const bag = side === 'mine' ? items.mine : items.enemy;
    const idx = bag.findIndex(d => d.pos && d.pos[0] === r && d.pos[1] === c);
    return idx < 0 ? null : bag.splice(idx, 1)[0].id;
  }
  // 原地常驻拾取图标：弹入发光展示后降为半透明常驻（标记道具被拾取的位置）
  // 敌方海域（我捡到）/ 我方海域（被对方夺走）共用
  function showPickupReveal(gridEl, r, c, id) {
    const d = document.createElement('div');
    d.className = 'pickup-reveal';
    d.style.gridRow = r + 2;
    d.style.gridColumn = c + 2;
    d.innerHTML = id === 'scout' ? S.scoutIconSVG() : S.strikeIconSVG();
    gridEl.appendChild(d);
    setTimeout(() => d.classList.add('stayed'), 1000); // 1s 后降透明度常驻（不移除）
  }

  function setBubble(mine) {
    setFocus(mine ? 'enemy' : 'mine'); // 我方回合操作敌海；敌方回合聚焦我海看弹着
    const banner = $('#turn-banner');
    banner.classList.toggle('enemy', !mine);
    banner.querySelector('#turn-banner-text').textContent = mine ? 'YOUR TURN' : 'ENEMY TURN';
    // 常驻态复位：摘 .stay、清定时器与过渡（上一轮若驻留在屏底，入场须从正中央重新演）
    dismissStayBanner();
    banner.style.left = '50%';
    banner.style.top = '50%';
    banner.style.transition = '';
    // 回合交接动效（1.4s 一次性）：桌面=屏幕正中央，手机=当前操作大棋盘正中央
    if (window.matchMedia('(max-width: 740px)').matches) {
      const big = (mine ? enemyPanel : myPanel).getBoundingClientRect(); // 轮到谁操作谁的海域
      banner.style.left = (big.left + big.width / 2) + 'px';
      banner.style.top = (big.top + big.height / 2) + 'px';
    }
    banner.classList.remove('show');
    void banner.offsetWidth; // 重排触发重播
    banner.classList.add('show');
    // 仅 YOUR TURN 演完滑到空白处常驻；ENEMY TURN 保持一次性（1.4s 渐出）
    if (mine) scheduleStayBanner();
  }

  /* ── YOUR TURN 常驻徽章：入场演完（1.4s）滑到空白处驻留；我方操作确定时摘除 ── */
  let stayTimer = null;
  function scheduleStayBanner() {
    if (stayTimer) clearTimeout(stayTimer);
    stayTimer = setTimeout(applyStayBanner, 1400);
  }
  function dismissStayBanner() {
    if (stayTimer) { clearTimeout(stayTimer); stayTimer = null; }
    const banner = $('#turn-banner');
    if (!banner) return;
    banner.classList.remove('show', 'stay');
  }
  function applyStayBanner() {
    stayTimer = null;
    const banner = $('#turn-banner');
    // 守卫：仍是我的回合、横幅仍是 YOUR TURN、对局未结束——期间有变就不驻留
    if (game.over || game.turn !== 'me') return;
    if (banner.querySelector('#turn-banner-text').textContent !== 'YOUR TURN') return;
    // 空白处：桌面=屏顶正中（顶栏胶囊靠左/认输靠右，中间天然空）；手机=缩小的非操作面板中心
    let x, y;
    if (window.matchMedia('(max-width: 740px)').matches) {
      const r = myPanel.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    } else {
      x = window.innerWidth / 2;
      y = 76;
    }
    banner.style.transition = 'left .65s cubic-bezier(.2,.8,.3,1), top .65s cubic-bezier(.2,.8,.3,1)';
    banner.style.left = x + 'px';
    banner.style.top = y + 'px';
    banner.classList.add('stay');
  }

  function updateBattleLabels() {
    $('#round-label').textContent = `第 ${game.round} 轮`;
    $('#stats-mini').textContent = `炮 ${game.myShots} · 中 ${game.myHits} · 沉 ${game.sunkEnemy}`;
  }

  function renderMyFleet() {
    myFleetEl.innerHTML = E.fleetStatus(game.myBoard).map(s =>
      `<div class="chip${s.sunk ? ' dead' : ''}">${S.chipSVG(s.id)}<span>${s.name}·${s.size}</span></div>`
    ).join('');
  }

  // 敌方沉船只报尺寸：按尺寸把对应迷你船置灰
  function renderEnemyFleet() {
    const used = { ...game.enemySunkSizes };
    enemyFleetEl.innerHTML = E.FLEET_SPEC.map(s => {
      let dead = false;
      if (used[s.size] > 0) { dead = true; used[s.size]--; }
      return `<div class="chip${dead ? ' dead' : ''}">${S.chipSVG(s.id)}<span>${s.name}·${s.size}</span></div>`;
    }).join('');
  }

  /* —— 对手接缝：PvE 走 AI（本地），PvP 走网络（对方是真人对端，事件驱动）—— */
  function opponentTakeShot(callback) {
    setTimeout(() => callback(game.ai.chooseShot()), 1500 + Math.random() * 900); // 敌方"思考"1.5~2.4s
  }
  function opponentNotify(r, c, outcome, shipSize) {
    game.ai.notify(r, c, outcome, shipSize);
  }

  // 换对方行动：炮击驻留后 / 雷达扫描结束后共用。PvE→AI 决策（可能用道具）；PvP→等对方消息
  function handOverToOpponent() {
    if (game.over) return;
    game.turn = 'ai'; // 操作立即锁死
    enemyGrid.classList.remove('hot');
    setBubble(false);
    if (!pvp.on) opponentAct();
  }

  /* —— AI 道具决策（PvE）：敌方拾取的道具在下一次它的回合开始时择机使用 ——
     导弹拿到就用（杀伤大）；侦察约一半概率用（信息优势）。用不掉/不适用退回普通开炮 */
  function opponentAct() {
    if (game.over) return;
    if (items.enemyInv.strike > 0 && game.ai.chooseStrike) {
      const zone = game.ai.chooseStrike();
      if (zone) {
        items.enemyInv.strike--;
        renderEnemyInvBar();
        aiStrikeTurn(zone);
        return;
      }
    }
    if (items.enemyInv.scout > 0 && game.ai.inform && Math.random() < 0.5) {
      items.enemyInv.scout--;
      renderEnemyInvBar();
      aiScoutTurn();
      return;
    }
    opponentTakeShot((cell) => aiTurn(cell));
  }

  // AI 用侦察（玩家视角：敌雷达车升起、红雷达扫我方海域，扫中弹瞄准镜标记）。
  // sc：被扫中的我方船格——PvE 由本地情报口选格（不传时），PvP 由守方选格（已知）。
  // center：扫描中心 [r,c]——PvP 开扫方消息携带；缺省时以 sc 为中心（PvE 行为不变）。
  // 结束统一 backToMe：PvE 扫描消耗 AI 回合；PvP 守方接过行动权（此前缺这段=冻死 bug）
  function aiScoutTurn(sc, center) {
    if (!sc) sc = E.pickScoutCell(game.myBoard);
    const r = Math.min(Math.max(center ? center[0] : (sc ? sc[0] : 4), 1), 7);
    const c = Math.min(Math.max(center ? center[1] : (sc ? sc[1] : 4), 1), 7);
    playSfx('radar'); // 声呐 ping：敌扫描启动（我方听到被扫感）
    let sweep = null;
    if (turretActive()) {
      turretEnemyMount.innerHTML = S.radarTruckSVG('#E14B4B');
      void turretEnemyMount.offsetWidth;
      turretEnemyMount.classList.add('up');
      sweep = document.createElement('div');
      sweep.className = 'scan-radar enemy'; // 红色调敌版扫描臂
      sweep.style.gridRow = `${r - 1 + 2} / span 3`;
      sweep.style.gridColumn = `${c - 1 + 2} / span 3`;
      myGrid.appendChild(sweep);
    }
    const SWEEP_MS = turretActive() ? 3400 : 950; // 与玩家扫描同节奏（手机快闪）
    setTimeout(() => {
      if (sweep) sweep.remove();
      turretEnemyMount.classList.remove('up');
      setTimeout(() => { // 雷达车收起换回炮塔待机
        turretEnemyMount.innerHTML = S.turretSVG('#E14B4B');
        const h = turretEnemyMount.querySelector('.th-head');
        h.style.transformBox = 'view-box';
        h.style.transformOrigin = S.TURRET_PIVOT[0] + 'px ' + S.TURRET_PIVOT[1] + 'px';
        h.style.transition = 'transform .28s ease-out';
        h.style.transform = 'rotate(-18deg)';
      }, 400);
      if (game.over) { return; }
      if (sc) { // 扫到：我方棋盘弹瞄准镜标记（玩家看到"被发现了"）+ AI 获得情报
        playSfx('blip');
        const m = document.createElement('div');
        m.className = 'scout-mark';
        m.style.gridRow = sc[0] + 2;
        m.style.gridColumn = sc[1] + 2;
        m.innerHTML = S.scoutIconSVG();
        myGrid.appendChild(m);
        setTimeout(() => m.classList.add('out'), 1000);
        setTimeout(() => m.remove(), 1450);
        if (game.ai && game.ai.inform) game.ai.inform(sc[0], sc[1]); // PvE：AI 情报入追击集（PvP 无 ai）
        toast(`🔍 敌方侦察到我方战舰 ${E.formatCoord(sc[0], sc[1])}！`, 3000);
      } else {
        toast('🔍 敌方雷达扫描：未发现我方舰船', 2600);
      }
      setTimeout(backToMe, 700); // 扫描消耗 AI 一回合
    }, SWEEP_MS + 250);
  }

  // AI 用高爆导弹（玩家视角：敌发射器升起、导弹飞来、我方 2×2 齐爆）。
  // zone=[r,c] 为 2×2 左上角（ai.chooseStrike 选的高价值区）
  function aiStrikeTurn(zone) {
    const cells = E.strikeArea(zone[0], zone[1])
      .filter(([r, c]) => game.myBoard.shots[r][c] === 0); // 已打格不重复结算
    if (!cells.length) { backToMe(); return; }
    pendingStrikeCells = cells.slice(); // fireShell 发射器瞄准区域中心（myCellAt）
    fireShell(turretEnemyMount, myCellAt[cells[0][0] + ',' + cells[0][1]], false, () => {
      if (game.over) return;
      const results = cells.map(([r, c]) => {
        const res = E.receiveShot(game.myBoard, r, c);
        opponentNotify(r, c, res.outcome, res.shipSize);
        return { r, c, res, pickup: tryPickup('mine', r, c) };
      });
      const apply = () => {
        if (game.over) return;
        let sunkSeen = false, hitSeen = false;
        for (const { r, c, res, pickup } of results) {
          markCell(myCellAt, r, c, res.outcome, true, myGrid);
          if (res.outcome !== 'miss') { hitSeen = true; shakeScreen(); }
          if (res.outcome === 'sunk') {
            sunkSeen = true;
            playSfx('sunk');
            const ship = E.shipAt(game.myBoard, r, c);
            if (ship) markSunkCells(myCellAt, ship, myGrid); // 火光熄灭、整船海域变灰
            toast(`💥 我方${{ 2: '小艇', 3: '战舰', 5: '航母' }[res.shipSize]}被导弹击沉！`, 2400);
          }
          if (pickup) { // AI 导弹齐爆也能拾取我方道具（对称规则）
            items.enemyInv[pickup]++;
            renderEnemyInvBar();
            renderItemDrops();
            showPickupReveal(myGrid, r, c, pickup);
            toast(`💢 敌方导弹拾取了${pickup === 'scout' ? '侦察标记' : '高爆导弹'}！`, 2200);
          }
        }
        if (sunkSeen) { renderShips(myGrid, game.myBoard); renderMyFleet(); }
        if (results.some(x => x.res.gameOver)) { finish('lose'); return; }
        setTimeout(backToMe, sunkSeen ? 1400 : hitSeen ? 1000 : 700);
      };
      missileStrikeFX(cells, myCellAt, apply); // 大爆炸特效+音效（strike 声道）
    }, 'launcher', myCellAt);
  }

  /* ═══════════ 1v1 局域网对战（PvP）：对局内所有对手消息在此分发 ═══════════ */
  function setupPvp() {
    if (!NET) return;
    NET.on('paired', () => {
      toast('⚓ 对手已加入！布好舰队点「开战！」', 2600);
      hideInvite(); // 邀请使命完成，收起
      // 只在"等进入"阶段响应（ready 阶段的层是等对方布阵，与配对无关，不得被掀）
      if (waitPhase === 'enter' || (!waitPhase && placing.mode === 'pvp' && $('#screen-place').classList.contains('on')))
        syncWaitCover(2); // 揭开布阵页（等待大字退场）
      pvp.joined = true; // 曾因「对方离开」被置 false——对方回来了即重新在房
      if (placing.mode === 'pvp' && $('#screen-place').classList.contains('on'))
        netStatusQuiet(); // 配对成功：不弹药丸，等待层的消失即配对信号
    });
    // 双方就绪 → 服务端掷硬币 → 进对局
    NET.on('start', (m) => {
      if (placing.mode !== 'pvp' || !$('#screen-place').classList.contains('on')) return;
      pvp.first = m.first;
      enterBattle(placing.board, { pvp: true });
    });
    // 对方开炮（cells=落点列表；strike=高爆导弹 2×2）
    NET.on('shot', (m) => networkTurn(m));
    // 对方用侦察 → 我方棋盘本地选一艘存活船的一格回传（情报，不透露整船）。
    // 回传必须立即（不等本地动画——对方在等这份结果，同 shot-result 的教训）；
    // 本地随后演完整段敌方扫描动效（红雷达车+扫描臂），扫完 backToMe 换我方行动——
    // 此前只回传不交接，被扫方永远停在 'ai' 回合直接冻死（实测 bug）
    NET.on('scout', (m) => {
      if (!pvp.on || game.over || game.turn !== 'ai') return; // 只在对方行动期成立（防迟到/重放，同 networkTurn）
      // 只认扫描 3×3 内的存活船格（此前全盘任选，扫 A 区却标出别处的船=实测越界 bug）；
      // 区域内没有 → null，对方如实报「未发现」。中心随消息携带（旧版对端不带则退回被扫格，防 NaN）
      const ctr = m && Number.isFinite(m.r) && Number.isFinite(m.c) ? [m.r, m.c] : null;
      const sc = E.pickScoutCell(game.myBoard, ctr);
      items.enemyInv.scout--; renderEnemyInvBar(); // 对方用掉的侦察：敌方库存栏同步减（同 PvE opponentAct）
      NET.send({ type: 'scout-result', r: sc ? sc[0] : null, c: sc ? sc[1] : null }); // 立即回传（对方在等，同 shot-result）
      aiScoutTurn(sc, ctr); // 完整敌方扫描表演 + 回合交接
    });
    NET.on('resign', () => { // 对方举白旗
      if (pvp.on && !game.over && $('#screen-battle').classList.contains('on')) finish('win', 'resign-them');
    });
    NET.on('rematch-offer', () => {
      if (pvp.on && game.over) toast('对方已点「再来一局」，你也点一下即可开新局', 2600);
    });
    // 结算复盘：对方请求亮我的全部布阵 → 回传全部布置（PvP 版 renderShips 复盘）
    NET.on('reveal', () => {
      if (!pvp.on || !game.myBoard) return;
      NET.send({
        type: 'reveal-result',
        ships: E.placements(game.myBoard).map(p => ({
          id: p.id, row: p.row, col: p.col, dir: p.dir, size: p.size, sunk: p.sunk,
        })),
      });
    });
    NET.on('reveal-result', (m) => { // 在敌方海域半透明亮出对方全部布阵
      if (!pvp.on || !game.over) return;
      for (const p of (m.ships || [])) {
        if (enemyGrid.querySelector(`.ship[data-ship="${p.id}"]`)) continue; // 残骸已画
        const d = shipDiv(p, { wreck: p.sunk });
        d.classList.add('xray');
        const sv = d.querySelector('svg');
        if (sv && !p.sunk) sv.style.opacity = '.45';
        enemyGrid.appendChild(d);
      }
    });
    NET.on('restart', () => { // 双方都点了再来一局 → 重新布阵 → 重走就绪/掷硬币流程
      if (!pvp.on) return;
      $('#btn-rematch').disabled = false;
      $('#overlay').classList.remove('on');
      toast('⚔ 新的一局！重新布阵', 2200);
      enterPlacement('pvp');
    });
    NET.on('opponent-left', () => { // 对方断线/离开（WS 断开即秒级感知，不再是 ≤10s 心跳）
      if (pvp.on && $('#screen-battle').classList.contains('on')) {
        if (game.over) { $('#btn-rematch').disabled = true; $('#over-sub').textContent = '对方已离开'; return; }
        // 服务端开 15s 重连宽容窗：不判负，先提示等待（等不到才收 opponent-gone 判胜）
        toast('📡 对方连接中断，等待重连…（15 秒内回来可续战）', 3200);
      } else if (placing.mode === 'pvp' && $('#screen-place').classList.contains('on')) {
        pvp.joined = false; // 布阵期离开：房间已散，重新点「创建/加入」进房
        syncWaitCover(0);   // 等待层退场（房间没了，等待无意义）
        netStatus('对方离开了');
        toast('对方离开了，回主页重新匹配吧', 2600);
      }
    });
    // 15s 宽容窗内没等回重连：按 v1 规则判胜
    NET.on('opponent-gone', () => {
      if (pvp.on && $('#screen-battle').classList.contains('on') && !game.over)
        finish('win', 'net');
    });
    // 自己断线后重连成功：带上配对状态修正 UI（重连前页面可能正停在等待封面——
    // 修复"重连回来但封面/状态不再刷新"的盲区：服务端 join 结果是此刻房间的真值）
    NET.on('reconnected', (m) => {
      if (pvp.on) { toast('🔗 已重新连接，继续对局！', 2200); return; }
      if (placing.mode === 'pvp' && $('#screen-place').classList.contains('on')) {
        // ready 阶段的"等待对方布阵"层跨重连保持（布阵已上报，别让重连掀层）；
        // enter 阶段按服务器配对真值修正
        if (waitPhase !== 'ready') syncWaitCover(m && m.paired ? 2 : 1);
        netStatus(m && m.paired ? '' : '🛰 已重新连接，等待对手加入…');
      }
    });
    // 对方页面重生无法续战（reload 丢状态）：双方回布阵重开
    NET.on('session-lost', () => {
      if (!pvp.on && !pvp.joined) return;
      game.over = true; game.locked = true; // 在座一方停用当前局（若有）
      $('#overlay').classList.remove('on');
      toast('📡 对方刷新了页面，本局无法恢复——重新布阵开新局', 3000);
      pvp.on = false;
      enterPlacement('pvp');
    });
    NET.on('net-error', () => { // 自己这端断线：net.js 自动重连中，先提示不判负
      if (pvp.on && $('#screen-battle').classList.contains('on') && !game.over)
        toast('📡 网络断开，正在重连…', 2400);
    });
  }

  // 对方开炮打我方海域：我方棋盘本地权威结算 → 回传结果（含道具拾取 / 沉船完整布置）
  function networkTurn(payload) {
    if (!pvp.on || game.over || game.turn !== 'ai') return; // 迟到/重放消息直接丢弃
    const cells = (payload.cells || []).filter(([r, c]) =>
      E.inBoard(r, c) && game.myBoard.shots[r][c] === 0); // 已打格跳过（防重）
    if (!cells.length) { backToMe(); return; }
    const strike = !!payload.strike;
    if (strike) { items.enemyInv.strike--; renderEnemyInvBar(); } // 对方打出的导弹=已消耗（敌方库存栏同步减，同 PvE opponentAct）
    pendingStrikeCells = strike ? cells.slice() : null; // 供发射器瞄准区域中心
    const [r0, c0] = cells[0];
    // ① 权威结算立即回传，不等本地炮弹动画：动画纯表演，但对方在等这份结果——
    //    回传慢一拍 = 对方炮弹落地后干等才出 ×（实测"未中卡一下"）。
    //    极端场景：对方在无炮台的平板上（落地是瞬间的），干等时长=我方整段动画 1.2s+
    const results = cells.map(([r, c]) => {
      const res = E.receiveShot(game.myBoard, r, c);
      const sh = res.outcome === 'sunk' ? E.shipAt(game.myBoard, r, c) : null;
      return {
        r, c, outcome: res.outcome, shipSize: res.shipSize, gameOver: res.gameOver,
        ship: sh ? { id: sh.id, row: sh.row, col: sh.col, dir: sh.dir, size: sh.size } : null,
        pickup: tryPickup('mine', r, c), // 我方海域道具被对方夺走：随结果告知对方
      };
    });
    NET.send({ type: 'shot-result', results });
    // ② 本地战况视觉照旧等炮弹落地再亮（观感：来袭炮弹落地才见分晓）
    fireShell(turretEnemyMount, myCellAt[r0 + ',' + c0], false, () => {
      if (game.over) return;
      const apply = () => {
        if (game.over) return;
        let hitSeen = false, sunkSeen = false;
        const sunkShips = new Map();
        for (const x of results) {
          markCell(myCellAt, x.r, x.c, x.outcome, true, myGrid);
          if (x.outcome !== 'miss') hitSeen = true;
          if (x.ship) sunkShips.set(x.ship.id, x.ship);
          if (x.pickup) { // 我方道具被对方夺走
            items.enemyInv[x.pickup]++;
            renderEnemyInvBar();
            showPickupReveal(myGrid, x.r, x.c, x.pickup);
            toast(`💢 对方拾取了${x.pickup === 'scout' ? '侦察标记' : '高爆导弹'}！`, 2200);
          }
        }
        for (const sh of sunkShips.values()) {
          sunkSeen = true;
          markSunkCells(myCellAt, sh, myGrid); // 火光熄灭、整船海域变灰
          toast(`💥 我方${{ 2: '小艇', 3: '战舰', 5: '航母' }[sh.size]}被击沉！`, 2400);
        }
        if (sunkSeen) { renderShips(myGrid, game.myBoard); renderMyFleet(); playSfx('sunk'); }
        else for (const x of results) if (!strike) playSfx(x.outcome === 'miss' ? 'miss' : 'hit');
        if (hitSeen) shakeScreen();
        if (results.some(x => x.gameOver)) { finish('lose'); return; }
        const worst = results.some(x => x.outcome === 'sunk') ? 1400
          : results.some(x => x.outcome === 'hit') ? 1000 : 700;
        setTimeout(backToMe, worst); // 停留一会儿再换手，同 PvE 节奏
      };
      if (strike) missileStrikeFX(cells, myCellAt, apply); // 导弹：音效留白（strike 分支不播）
      else apply();
    }, strike ? 'launcher' : 'cannon', myCellAt);
  }

  /* —— 炮台与炮弹（桌面）：升起 → 转向 → 炮口火光 → 抛物线飞行 → 落地结算 → 沉回 —— */
  const turretEnemyMount = $('#turret-enemy'), turretMineMount = $('#turret-mine');
  let flying = false; // 炮弹在空中：拦截连点
  const rectCenter = (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const turretActive = () => window.matchMedia('(min-width: 741px)').matches; // 手机端不驻建筑

  function mountTurrets() {
    turretEnemyMount.innerHTML = S.turretSVG('#E14B4B'); // 敌台红旗（左上角，射向我方）
    turretMineMount.innerHTML = S.turretSVG('#FFD93D');  // 我台黄旗（右上角，射向敌方）
    for (const m of [turretEnemyMount, turretMineMount]) {
      const h = m.querySelector('.th-head');
      h.style.transformBox = 'view-box';
      h.style.transformOrigin = S.TURRET_PIVOT[0] + 'px ' + S.TURRET_PIVOT[1] + 'px';
      h.style.transition = 'transform .28s ease-out';
      h.style.transform = 'rotate(-18deg)'; // 待机姿态：微仰
      m.classList.remove('up'); // 隐没态
    }
  }

  // 炮弹飞行。cellAt：落点棋盘的格子查表（出击=enemyCellAt；被袭=myCellAt，PvP 导弹来袭用）
  function fireShell(mount, cellEl, flipped, onLand, kind, cellAt) {
    if (!cellEl || !turretActive()) { onLand(); return; } // 手机无炮台：立即结算
    // 建筑/目标点按动作切换：导弹=Kenney 发射器贴图、目标=2×2 区域中心；炮击=SVG 炮塔、目标=格子中心
    let targetPoint;
    if (kind === 'launcher') {
      mount.innerHTML = '<img class="bldg-launcher" src="img/turret_launcher.png" alt="">';
      void mount.offsetWidth;
      const rects = strikeAreaRects(cellAt || enemyCellAt);
      targetPoint = {
        x: rects.reduce((s, b) => s + b.x + b.width / 2, 0) / rects.length,
        y: rects.reduce((s, b) => s + b.y + b.height / 2, 0) / rects.length,
      };
    } else {
      mount.innerHTML = S.turretSVG(mount === turretMineMount ? '#FFD93D' : '#E14B4B');
      const h = mount.querySelector('.th-head');
      h.style.transformBox = 'view-box';
      h.style.transformOrigin = S.TURRET_PIVOT[0] + 'px ' + S.TURRET_PIVOT[1] + 'px';
      h.style.transition = 'transform .28s ease-out';
      h.style.transform = 'rotate(-18deg)';
      targetPoint = rectCenter(cellEl);
    }
    mount.classList.add('up'); // ① 升起亮相
    setTimeout(() => {          // ② 转向（炮塔）；发射器无旋转结构，直接就位
      const target = targetPoint;
      const head = mount.querySelector('.th-head');
      let m; // 出膛点
      if (head) {
        const pivot = rectCenter(mount.querySelector('.th-pivot'));
        let dx = target.x - pivot.x, dy = target.y - pivot.y;
        if (flipped) dx = -dx;
        const theta = Math.atan2(-dy, dx) * 180 / Math.PI;
        head.style.transform = `rotate(${-theta}deg)`;
      }
      setTimeout(() => { // ③ 出膛（火光 + 烟环）；发射器切空弹版（弹已离架）
        const launcherImg = mount.querySelector('.bldg-launcher');
        if (launcherImg) launcherImg.src = 'img/turret_launcher_empty.png';
        if (head) {
          m = rectCenter(mount.querySelector('.th-muzzle'));
        } else {
          const mb = mount.getBoundingClientRect();
          m = { x: mb.x + (flipped ? mb.width * 0.2 : mb.width * 0.8), y: mb.y + mb.height * 0.3 };
        }
        const fl = document.createElement('div');
        fl.className = 'fx-flash';
        fl.style.left = m.x + 'px'; fl.style.top = m.y + 'px';
        document.body.appendChild(fl);
        setTimeout(() => fl.remove(), 240);
        const sm = document.createElement('div');
        sm.className = 'fx-smoke';
        sm.style.left = m.x + 'px'; sm.style.top = m.y + 'px';
        document.body.appendChild(sm);
        setTimeout(() => sm.remove(), 520);
        if (kind !== 'launcher') playSfx('cannon'); // 导弹发射音留白（后续统一配）
        const dist = Math.hypot(target.x - m.x, target.y - m.y);
        // 导弹全程 ≥1s：出膛慢、加速飞向目标（easeInQuad），普通炮弹保持原速
        const T = kind === 'launcher'
          ? Math.max(1000, 500 + dist * 0.45)
          : Math.max(430, 300 + dist * 0.42);
        const H = kind === 'launcher' ? 90 + dist * 0.22 : 60 + dist * 0.18;
        const shell = document.createElement('div');
        shell.className = kind === 'launcher' ? 'fx-shell missile' : 'fx-shell';
        shell.innerHTML = kind === 'launcher'
          ? '<img src="img/missile_ammo_h.png" class="ammo" alt="">'
          : '<div class="spin"><div class="anim"></div></div>'; // spin 内层自转（外壳 transform 管位移，两层不互抢）
        document.body.appendChild(shell);
        const t0 = performance.now();
        let lastTrail = 0;
        // 导弹缓动：easeInQuad（t²）——出膛慢、越飞越快；普通炮弹线性
        const ease = kind === 'launcher' ? (tt) => tt * tt : (tt) => tt;
        // 导弹弹体朝向：素材原生朝左（弹头在 −X 方向），CSS 无旋转。
        // rotate(atan2+180°) 才能把弹头对准航向：向左飞≈0°（原生姿态），
        // 向右飞≈180°（素材上下对称，转半圈不显倒置）。初值取发射方位角
        const ammo = kind === 'launcher' ? shell.querySelector('.ammo') : null;
        let lastX = m.x, lastY = m.y;
        if (ammo) ammo.style.transform = `rotate(${Math.atan2(target.y - m.y, target.x - m.x) * 180 / Math.PI + 180}deg)`;
        // ④ 落地（时间驱动 + landed 守卫）：rAF 只负责画轨迹——后台标签页 rAF 被浏览器
        // 冻结，若落地挂在动画帧上，切后台的玩家会卡死整局（PvP 实测踩过）；setTimeout 兜底推进
        let landed = false;
        const land = () => {
          if (landed) return;
          landed = true;
          shell.remove();
          onLand();
          mount.classList.remove('up'); // 结算后建筑沉回；发射器/雷达用完恢复炮塔待机
          if (kind === 'launcher') {
            setTimeout(() => {
              mount.innerHTML = S.turretSVG(mount === turretMineMount ? '#FFD93D' : '#E14B4B');
              const h = mount.querySelector('.th-head');
              h.style.transformBox = 'view-box';
              h.style.transformOrigin = S.TURRET_PIVOT[0] + 'px ' + S.TURRET_PIVOT[1] + 'px';
              h.style.transition = 'transform .28s ease-out';
              h.style.transform = 'rotate(-18deg)';
            }, 400);
          }
        };
        setTimeout(land, T + 60); // 时间到即落地（后台标签同样推进游戏逻辑）
        (function step(now) {
          if (landed) return; // 后台冻结的轨迹绘制在落地后不再补帧
          const t = ease(Math.min(1, (now - t0) / T));
          const x = m.x + (target.x - m.x) * t;
          const y = m.y + (target.y - m.y) * t - H * 4 * t * (1 - t);
          // ⚠ 移动端合成器：每帧改 left/top 是布局属性 → 整页重排 + fixed 层位图重建
          // （平板命中时"整页缩一下"的真凶）。改 transform 位移：纯合成器动画，零重排。
          shell.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%,-50%)`;
          if (ammo && (Math.abs(x - lastX) > 0.5 || Math.abs(y - lastY) > 0.5)) {
            // 弹头对准航向：素材弹头朝 −X，+180° 修正（ easeInQuad 起步极慢，静止帧跳过防抖动）
            ammo.style.transform = `rotate(${Math.atan2(y - lastY, x - lastX) * 180 / Math.PI + 180}deg)`;
            lastX = x; lastY = y;
          }
          if (now - lastTrail > 26) {
            lastTrail = now;
            const tr = document.createElement('div');
            const sz = 16 + Math.random() * 10;
            tr.className = 'fx-trail';
            tr.style.width = sz + 'px'; tr.style.height = sz + 'px';
            tr.style.backgroundPosition = `0 ${Math.floor(Math.random() * 12) * 100 / 12}%`;
            tr.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%,-50%)`;
            document.body.appendChild(tr);
            setTimeout(() => tr.remove(), 400);
          }
          if (t < 1) requestAnimationFrame(step);
          else land();
        })(t0);
      }, head ? 300 : 120);
    }, 360);
  }

  // 当前导弹打击范围（2×2）的格子 rect 列表（fireShell 计算区域中心用）
  let pendingStrikeCells = null;
  function strikeAreaRects(cellAt) {
    return (pendingStrikeCells || [])
      .map(([r, c]) => (cellAt || enemyCellAt)[r + ',' + c])
      .filter(Boolean)
      .map(el => el.getBoundingClientRect());
  }

  enemyGrid.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    // 雷达瞄准态：点击=以该格为中心扫描 3×3（不消耗回合、不开炮；只探船体，不探测道具）
    if (items.armed === 'scout') { useScout(+cell.dataset.r, +cell.dataset.c); return; }
    playerFire(+cell.dataset.r, +cell.dataset.c);
  });

  // 瞄准态悬停预览：strike=2×2 打击范围；scout=3×3 扫描范围（中心钳制 1..7）
  let aimBox = null;
  enemyGrid.addEventListener('mousemove', (e) => {
    if (items.armed !== 'strike' && items.armed !== 'scout') { hideAim(); return; }
    const cell = e.target.closest('.cell');
    if (!cell) { hideAim(); return; }
    const r = +cell.dataset.r, c = +cell.dataset.c;
    let rMin, cMin, rows, cols;
    if (items.armed === 'scout') {
      const cr = Math.min(Math.max(r, 1), 7), cc = Math.min(Math.max(c, 1), 7);
      rMin = cr - 1; cMin = cc - 1; rows = 3; cols = 3;
    } else {
      const area = E.strikeArea(r, c);
      rMin = Math.min(...area.map(p => p[0])); cMin = Math.min(...area.map(p => p[1]));
      rows = Math.max(...area.map(p => p[0])) - rMin + 1;
      cols = Math.max(...area.map(p => p[1])) - cMin + 1;
    }
    if (!aimBox) { aimBox = document.createElement('div'); enemyGrid.appendChild(aimBox); }
    aimBox.className = items.armed === 'scout' ? 'strike-aim scan' : 'strike-aim';
    aimBox.style.gridTemplateColumns = `repeat(${cols}, var(--cell))`;
    aimBox.style.gridTemplateRows = `repeat(${rows}, var(--cell))`;
    aimBox.style.gridRow = `${rMin + 2} / span ${rows}`;
    aimBox.style.gridColumn = `${cMin + 2} / span ${cols}`;
    aimBox.innerHTML = '<div class="q"></div>'.repeat(rows * cols);
  });
  enemyGrid.addEventListener('mouseleave', hideAim);
  function hideAim() { if (aimBox) { aimBox.remove(); aimBox = null; } }

  // 导弹齐爆特效：命中的格子放大爆贴图 + 全范围冲击波；miss 格直接红叉（不闪爆炸）
  function missileBlastFX(cells, anyHit, outcomes) {
    const cellRect = (i) => enemyCellAt[cells[i][0] + ',' + cells[i][1]].getBoundingClientRect();
    const rects = cells.map((_, i) => cellRect(i));
    const cx = rects.reduce((s, b) => s + b.x + b.width / 2, 0) / rects.length;
    const cy = rects.reduce((s, b) => s + b.y + b.height / 2, 0) / rects.length;
    // ① 巨型爆炸贴图：只给命中（含击沉）的格子，miss 格保持红叉不闪
    rects.forEach((b, i) => {
      if (outcomes && outcomes[i] === 'miss') return;
      const big = document.createElement('div');
      big.className = 'missile-boom';
      big.style.left = (b.x + b.width / 2) + 'px';
      big.style.top = (b.y + b.height / 2) + 'px';
      big.style.animationDelay = (i * 40) + 'ms';
      big.innerHTML = S.explosionSVG('');
      document.body.appendChild(big);
      setTimeout(() => big.remove(), 800);
    });
    // ② 覆盖全范围的冲击波环
    const ring = document.createElement('div');
    ring.className = 'blast-ring';
    ring.style.left = cx + 'px';
    ring.style.top = cy + 'px';
    const maxSpan = Math.max(...rects.map(b => Math.max(b.width, b.height))) * 2.4;
    ring.style.width = ring.style.height = maxSpan + 'px';
    document.body.appendChild(ring);
    setTimeout(() => ring.remove(), 650);
    // ③ 击中才震：2×2 范围内至少命中一格（船体）时震屏；全落水不震
    if (anyHit) shakeScreen();
  }

  // 齐发逐格结算：结果形状统一为 {r,c,outcome,shipSize?,gameOver?,ship?{id,row,col,dir,size},pickup?}
  // PvE 由本地敌方棋盘算出，PvP 由对方回传（对方棋盘权威）。silent=导弹模式——音效留白（后续统一配）
  function settleVolley(results, silent) {
    let anySunk = false, anyHit = false;
    const sunkShips = new Map();
    for (const x of results) {
      E.recordResult(game.enemyTarget, x.r, x.c, x.outcome); // 诚实记录到我方目标板
      if (x.outcome !== 'miss') { game.myHits++; anyHit = true; }
      if (x.outcome === 'sunk') {
        anySunk = true;
        game.sunkEnemy++;
        game.enemySunkSizes[x.shipSize]++;
        if (x.ship) sunkShips.set(x.ship.id, x.ship); // PvP：沉船完整布置随结果提供
      }
    }
    for (const x of results) {
      // 道具格：亮图标 + 拾取音 + 库存+1；同时按「未中」补红叉（设计定案"该炮按未中处理"）。
      // 此前跳过标记会让该格在目标板已记录却无痕迹，看起来像"道具还在却打不了"
      if (x.pickup) {
        items.inv[x.pickup]++;
        showPickupReveal(enemyGrid, x.r, x.c, x.pickup);
        shakeScreen();
        renderInvBar();
        if (!silent) playSfx('hit');
        markCell(enemyCellAt, x.r, x.c, 'miss', false, enemyGrid);
        toast(`🎁 拾取道具：${x.pickup === 'scout' ? '侦察标记' : '高爆导弹'}！`, 2200);
        continue;
      }
      if (!silent) playSfx(x.outcome === 'miss' ? 'miss' : 'hit');
      markCell(enemyCellAt, x.r, x.c, x.outcome, false, enemyGrid);
    }
    // 击沉：整艘立即亮残骸（敌方海域常驻，含 PvE 本地查/PvP 对方回传布置）
    for (const sh of sunkShips.values()) {
      markSunkCells(enemyCellAt, sh, enemyGrid);
      if (!enemyGrid.querySelector(`.ship[data-ship="${sh.id}"]`))
        enemyGrid.appendChild(shipDiv(sh, { wreck: true }));
    }
    if (anySunk) { if (!silent) playSfx('sunk'); renderEnemyFleet(); }
    return { anySunk, anyHit };
  }

  /* ───── 导弹 2×2 击中特效（蘑菇云已回滚）─────
     一块大爆炸（Sprites.explosionSVG，零外部素材）盖满打击区 bounding box：
     弹入 → 驻留 → 渐出 → 渐出结束 onReveal() 弹真实打击结果（红叉/爆炸/残骸）。
     cellAt：格子查表（我方=enemyCellAt 出击方；被袭方传 myCellAt）。音效留白。 */
  function missileStrikeFX(zoneCells, cellAt, onReveal) {
    const rects = zoneCells.map(([r, c]) => cellAt[r + ',' + c].getBoundingClientRect());
    const L = Math.min(...rects.map(b => b.x)), R = Math.max(...rects.map(b => b.x + b.width));
    const T = Math.min(...rects.map(b => b.y)), B = Math.max(...rects.map(b => b.y + b.height));
    shakeScreen();
    playSfx('strike'); // 大型齐爆：bang_03 放大播放（sound.js 增益链，命中/未中分格音仍静默）
    // ① 整块爆炸盖满 2×2（弹入 → 驻留 → 渐出由 CSS 驱动）
    const box = document.createElement('div');
    box.className = 'strike-boom';
    box.style.left = L + 'px'; box.style.top = T + 'px';
    box.style.width = (R - L) + 'px'; box.style.height = (B - T) + 'px';
    box.innerHTML = S.explosionSVG('');
    document.body.appendChild(box);
    // ② 全范围冲击波环
    const ring = document.createElement('div');
    ring.className = 'blast-ring';
    ring.style.left = (L + R) / 2 + 'px';
    ring.style.top = (T + B) / 2 + 'px';
    const span = Math.max(R - L, B - T) * 2.2;
    ring.style.width = ring.style.height = span + 'px';
    document.body.appendChild(ring);
    setTimeout(() => ring.remove(), 650);
    // ③ 驻留 0.7s 后渐出 0.45s → 结束弹真实结果
    setTimeout(() => box.classList.add('out'), 700);
    setTimeout(() => { box.remove(); onReveal(); }, 1150);
  }

  function playerFire(r, c) {
    if (game.over || game.turn !== 'me' || flying || !E.canShoot(game.enemyTarget, r, c)) return;
    flying = true;
    game.locked = true;
    dismissStayBanner(); // 我方操作确定：YOUR TURN 常驻徽章退场
    game.myShots++;
    updateBattleLabels();
    enemyGrid.classList.remove('hot'); // 炮弹在空：棋盘暂不可点（落地后由换手/回合格重设）

    // 高爆导弹：消耗道具，打击 (r,c) 为左上的 2×2（越界裁剪）
    const strikeMode = items.armed === 'strike';
    const targets = strikeMode ? E.strikeArea(r, c) : [[r, c]];
    if (strikeMode) {
      items.inv.strike--;
      items.armed = null;
      renderInvBar();
    }
    // 全部目标必须可打（范围里含已打格时仅取可打的；全不可打则取消）
    const shootable = targets.filter(([tr, tc]) => E.canShoot(game.enemyTarget, tr, tc));
    if (!shootable.length) {
      flying = false; game.locked = false;
      enemyGrid.classList.add('hot');
      toast('该区域已全部打过了');
      return;
    }

    // 我方炮台开火（黄旗，镜像朝左）；炮弹落地才判定与标记。
    // 结算来源：PvE 本地敌方棋盘；PvP 点击即发对方结算请求（与炮弹飞行并行），落点收结果
    // PvP：敌方真实棋盘在对方机器上——shot 消息发出去，shot-result 回来才有判定
    const pendingRemote = pvp.on
      ? NET.call({ type: 'shot', cells: shootable, strike: !!strikeMode }, 'shot-result', 12000)
      : null;
    const fireOne = (idx) => {
      if (idx >= shootable.length) { afterVolley(); return; }
      const [tr, tc] = shootable[idx];
      // 导弹：发射前记录瞄准的 2×2 区域（fireShell 用它算区域中心落点，含已打格也算）
      pendingStrikeCells = strikeMode ? targets.slice() : null;
      // 发射建筑按动作切换：导弹=发射器贴图+导弹弹体；普通炮击=炮塔+火球
      fireShell(turretMineMount, enemyCellAt[tr + ',' + tc], true, () => {
        if (game.over) return;
        // 一次性结算全部 2×2（导弹）；普通炮击 shootable 仅 1 格，同链路
        const settle = (results) => {
          const { anyHit } = settleVolley(results, strikeMode);
          if (!strikeMode) // 普通炮击：命中格大爆 + 冲击波（导弹由 2×2 击中特效接管视觉）
            missileBlastFX(shootable, anyHit, results.map(x => x.outcome));
          updateBattleLabels();
          afterVolley(results);
        };
        const reveal = () => settle(results);
        let results;
        if (pvp.on) {
          // 等对方回传（炮弹飞行已掩护大半延迟）；超时=对方掉线 → 按规则判胜
          pendingRemote.then(d => {
            if (game.over) return;
            if (!d || !d.results) { finish('win', 'net'); return; }
            results = d.results;
            if (strikeMode) missileStrikeFX(targets, enemyCellAt, reveal);
            else reveal();
          });
        } else {
          results = shootable.map(([r2, c2]) => {
            const res = E.receiveShot(game.enemyBoard, r2, c2);
            const sh = res.outcome === 'sunk' ? E.shipAt(game.enemyBoard, r2, c2) : null;
            return {
              r: r2, c: c2, outcome: res.outcome, shipSize: res.shipSize, gameOver: res.gameOver,
              ship: sh ? { id: sh.id, row: sh.row, col: sh.col, dir: sh.dir, size: sh.size } : null,
              pickup: tryPickup('enemy', r2, c2),
            };
          });
          // 导弹：先播 2×2 击中特效（盖满打击区），渐出结束后 reveal 真实打击结果；音效留白
          if (strikeMode) missileStrikeFX(targets, enemyCellAt, reveal);
          else reveal();
        }
      }, strikeMode ? 'launcher' : 'cannon');
    };
    const afterVolley = (results) => {
      flying = false;
      if (game.over) return;
      const won = pvp.on
        ? (results || []).some(x => x.gameOver)       // PvP：对方报的「全灭」
        : game.enemyBoard.remainingHits === 0;         // PvE：本地敌方棋盘
      if (won) { finish('win'); return; }
      game.turn = 'ai';   // 操作立即锁死（驻留期间不可连点）；交接动效晚点再弹
      enemyGrid.classList.remove('hot');
      // 命中反馈先驻留一会儿（爆炸弹入 / 残骸亮出 / 战报读秒），ENEMY TURN 再登场——
      // 之前标记一落 banner 立刻压上来，节奏太紧。档位与敌方回合停留时长同族：
      // 击沉 1000ms / 命中 800ms / 未中 350ms（未中反馈弱，快些走）
      const hold = (results || []).some(x => x.outcome === 'sunk') ? 1000
        : (results || []).some(x => x.outcome === 'hit') ? 800
        : 350;
      setTimeout(() => {
        if (game.over || game.turn !== 'ai') return; // 驻留期间已结算（认输等）：跳过
        setBubble(false);
        if (!pvp.on) opponentAct(); // PvP：等 networkTurn 消息驱动
      }, hold);
    };
    fireOne(0);
  }

  // 击中震屏（0.3s 小震）：命中船体 / 拾取到道具 / AI 命中我方时调用
  function shakeScreen() {
    const field = document.querySelector('.wrap');
    if (field) {
      field.classList.add('shake');
      setTimeout(() => field.classList.remove('shake'), 350);
    }
  }

  function aiTurn(cell) {
    if (!cell) { backToMe(); return; } // 理论上不会发生
    if (game.over) return;
    const [r, c] = cell;
    // 敌方炮台开火（红旗，朝右射向我方海域）；炮弹落地才判定与标记
    fireShell(turretEnemyMount, myCellAt[r + ',' + c], false, () => {
      if (game.over) return;
      const res = E.receiveShot(game.myBoard, r, c);      opponentNotify(r, c, res.outcome, res.shipSize);
      playSfx(res.outcome === 'miss' ? 'miss' : 'hit'); // 落地音

      // 该格一律按引擎结果标记（道具格在水面 → 红叉）；此前拾取分支跳过标记，
      // 会让该格看起来没被打过（同敌方侧的"道具打不了"问题）
      markCell(myCellAt, r, c, res.outcome, true, myGrid);

      // AI 打中我方道具格：道具被夺走（tryPickup 已从列表摘除），原地亮图标；
      // 道具存进敌方库存，AI 在它的下一回合经 opponentAct 择机使用
      const got = tryPickup('mine', r, c);
      if (got) {
        items.enemyInv[got]++;           // 敌方库存（敌方面板顶行展示）
        renderItemDrops();
        renderEnemyInvBar();
        shakeScreen();
        showPickupReveal(myGrid, r, c, got);
        toast(`💢 敌方拾取了${got === 'scout' ? '侦察标记' : '高爆导弹'}！`, 2200);
      }

      // 敌方命中我方船体：同我方逻辑震屏；未中不震
      if (res.outcome !== 'miss') shakeScreen();

      if (res.outcome === 'sunk') {
        playSfx('sunk');
        const ship = E.shipAt(game.myBoard, r, c);
        if (ship) markSunkCells(myCellAt, ship, myGrid); // 火光熄灭、整船海域变灰
        renderShips(myGrid, game.myBoard); // 沉船 → 灰度残骸 + 印章
        renderMyFleet();
        toast(`💥 我方${{ 2: '小艇', 3: '战舰', 5: '航母' }[res.shipSize]}被击沉！`, 2400);
      }
      if (res.gameOver) { finish('lose'); return; }
      // 结果停留一会儿再换手，敌方回合有"实弹交火"的节奏感
      setTimeout(backToMe, res.outcome === 'sunk' ? 1400 : res.outcome === 'hit' ? 1000 : 700);
    });
  }

  function backToMe() {
    game.turn = 'me';
    game.round++;
    game.locked = false;
    setBubble(true);
    updateBattleLabels();
    enemyGrid.classList.add('hot');
  }

  /* ═══════════ 结算 ═══════════ */
  function finish(result, loseBy) {
    game.over = true;
    game.locked = true;
    dismissStayBanner(); // 结算：常驻徽章退场（认输等中途结束的防御）
    enemyGrid.classList.remove('hot');
    setFocus('enemy'); // 结算聚焦敌方：亮出其完整布阵供复盘
    if (loseBy) game.loseBy = loseBy;

    // 亮出敌方全部布阵复盘（沉了的画残骸）。PvP：敌方棋盘不在本地 → 请对方发来全布置
    if (pvp.on) {
      if (NET && pvp.joined) NET.send({ type: 'reveal' }); // 结算请求对方亮全部布阵
    } else {
      renderShips(enemyGrid, game.enemyBoard);
    }

    const title = $('#over-title');
    title.textContent = result === 'win' ? '🎉 胜利！' : '💀 战败…';
    title.className = 'over-title ' + (result === 'win' ? 'win' : 'lose');
    $('#over-sub').textContent =
      result === 'win'
        ? loseBy === 'net' ? '对方掉线/退出了，不战而胜！'
        : loseBy === 'resign-them' ? '对方举白旗投降！'
        : '敌方舰队已全灭！'
        : loseBy === 'resign' ? '你升起了白旗，甘拜下风'
        : loseBy === 'net-me' ? '网络断开，按规则判负……'
        : '我方舰队全军覆没……';

    const pct = game.myShots ? Math.round(game.myHits * 100 / game.myShots) : 0;
    $('#over-stats').innerHTML =
      `<span>开炮 ${game.myShots} 发</span><span>命中 ${game.myHits} 发</span>` +
      `<span>命中率 ${pct}%</span><span>击沉敌舰 ${game.sunkEnemy}/5</span><span>经历 ${game.round} 轮</span>`;
    $('#overlay').classList.add('on');
  }

  /* 认输：二次点击确认，防误触 */
  let resignArmed = false, resignTimer = null;
  $('#btn-resign').addEventListener('click', () => {
    if (game.over) return;
    if (!resignArmed) {
      resignArmed = true;
      toast('再点一次「认输」确认投降', 2500);
      resignTimer = setTimeout(() => { resignArmed = false; }, 3000);
    } else {
      clearTimeout(resignTimer);
      resignArmed = false;
      if (pvp.on && NET && pvp.joined) NET.send({ type: 'resign' }); // 通知对方获胜
      finish('lose', 'resign');
    }
  });

  $('#btn-rematch').addEventListener('click', () => {
    // PvP：双方都点 → 服务端发 restart → 双方回布阵重开（重走掷硬币流程）
    if (pvp.on && pvp.joined) {
      $('#btn-rematch').disabled = true;
      $('#over-sub').textContent = '等待对方确认再来一局…';
      NET.send({ type: 'rematch' });
      return;
    }
    $('#overlay').classList.remove('on');
    enterPlacement();
  });
  $('#btn-home').addEventListener('click', () => {
    $('#overlay').classList.remove('on');
    if (pvp.on && NET && pvp.joined) NET.leave(); // 回主页 = 离开房间（对方会收到离开通知）
    pvp.on = false; pvp.joined = false; pvp.role = null;
    if (SND) SND.stopBGM(); // 回主菜单淡出
    showScreen('#screen-menu');
  });

  // 音效 / 音乐下拉开关：悬浮按钮弹选项面板，点选直接设档（替代原四态循环）
  const syncAudioBtn = () => {
    const sfx = SND.getSfxLevel(), bgm = SND.getBgmLevel();
    $('#btn-sfx').textContent = SND.LEVEL_ICON[sfx];
    $('#btn-sfx').classList.toggle('off', sfx === 'mute');
    $('#btn-bgm').textContent = SND.LEVEL_ICON[bgm];
    $('#btn-bgm').classList.toggle('off', bgm === 'mute');
    // 面板内当前档高亮
    for (const menu of document.querySelectorAll('.drop-menu'))
      menu.querySelectorAll('button').forEach(b =>
        b.classList.toggle('cur', b.dataset.lv === (menu.dataset.kind === 'sfx' ? sfx : bgm)));
  };
  const applyAudioLevel = (kind, lv) => {
    const wasMute = SND[kind === 'sfx' ? 'getSfxLevel' : 'getBgmLevel']() === 'mute';
    SND[kind === 'sfx' ? 'setSfxLevel' : 'setBgmLevel'](lv);
    syncAudioBtn();
    // 音乐从关解除且在对局中：续播（未在播才起，防与 setBgmLevel 内部续播双起）
    if (kind === 'bgm' && wasMute && lv !== 'mute' && $('#screen-battle').classList.contains('on')
        && !SND.bgmPlaying())
      SND.startBGM();
  };
  for (const drop of document.querySelectorAll('.audio-drop')) {
    const kind = drop.querySelector('.drop-menu').dataset.kind;
    drop.querySelector('.drop-menu').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-lv]');
      if (!btn) return;
      applyAudioLevel(kind, btn.dataset.lv);
      drop.classList.remove('open');
    });
    // 移入弹面板、移出收面板（按钮和面板都在 .audio-drop 内）；触屏无 hover → 点按钮也能开合
    drop.addEventListener('mouseenter', () => drop.classList.add('open'));
    drop.addEventListener('mouseleave', () => drop.classList.remove('open'));
    drop.querySelector('.icon-btn').addEventListener('click', () =>
      drop.classList.toggle('open'));
  }
  syncAudioBtn(); // 初始同步：按钮图标/off 态/面板当前档高亮

  // 调试后门：Ctrl+Shift+X 透视敌方布阵（半透明显示全部敌船，再按关闭；不消耗回合，仅本地调试用）
  setupPvp(); // 注册 1v1 网络消息（net.js 存在时生效；无对手消息则静默）

  // B0 触屏硬化：长按不弹系统右键/呼出菜单（平板对局中长按棋盘误触的大头）。
  // 输入框与邀请链接除外——那里长按要能选中复制
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.invite-url, input, [contenteditable]')) return;
    e.preventDefault();
  });
  let xray = false;
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || !e.shiftKey || e.key !== 'X') return;
    e.preventDefault();
    if (!$('#screen-battle').classList.contains('on') || game.over) return;
    xray = !xray;
    enemyGrid.querySelectorAll('.ship.xray').forEach(x => x.remove());
    enemyGrid.querySelectorAll('.item-drop.xray').forEach(x => x.remove());
    if (xray) {
      for (const p of E.placements(game.enemyBoard)) {
        if (p.sunk) continue; // 沉船残骸本来就有，不重复
        const d = shipDiv(p, {});
        d.classList.add('xray');
        const sv = d.querySelector('svg');
        if (sv) sv.style.opacity = '.45';
        enemyGrid.appendChild(d);
      }
      // 敌方海域未拾取的道具也透视（半透明）
      for (const drop of items.enemy) {
        const d = document.createElement('div');
        d.className = 'item-drop xray';
        d.dataset.item = drop.id;
        d.style.gridRow = drop.pos[0] + 2;
        d.style.gridColumn = drop.pos[1] + 2;
        d.innerHTML = drop.id === 'scout' ? S.scoutIconSVG() : S.strikeIconSVG();
        const sv = d.querySelector('svg');
        if (sv) sv.style.opacity = '.5';
        enemyGrid.appendChild(d);
      }
      toast('🛠 透视模式开启（船+道具，再按 Ctrl+Shift+X 关闭）', 2000);
    } else {
      toast('🛠 透视模式关闭', 1600);
    }
  });

  // 调试 / E2E 测试钩子（本地单机，无敏感性）
  window.__BATTLESHIP_DEBUG__ = {
    get game() { return game; },
    get placing() { return placing; },
    get items() { return items; }, // 道具调试：{mine, enemy, inv, armed}
  };
})();
