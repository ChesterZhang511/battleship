/*!
 * 海战大乱斗 · 规则引擎（纯逻辑，无 DOM、无网络）
 * 浏览器: <script src="engine.js"></script> → window.Engine
 * Node:   const Engine = require('./engine.js')（预留，装了 Node 可命令行单测）
 *
 * 规则定案：9×9 · 53322 五艘船（15 格）· 横竖放置 · 允许贴船 · 严格轮流
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BOARD_SIZE = 9;

  // 53322 舰队（id 与 preview.html 贴图一致）
  const FLEET_SPEC = [
    { id: 'carrier',   name: '航母',   size: 5 },
    { id: 'cruiser',   name: '巡洋舰', size: 3 },
    { id: 'destroyer', name: '驱逐舰', size: 3 },
    { id: 'escort',    name: '护卫艇', size: 2 },
    { id: 'torpedo',   name: '鱼雷艇', size: 2 },
  ];
  const TOTAL_SHIP_CELLS = FLEET_SPEC.reduce((s, x) => s + x.size, 0); // 15

  // 目标板格子标记
  const UNKNOWN = 0, MISS = 1, HIT = 2, SUNK = 3;

  /* ───────────── 坐标 ───────────── */
  // 'C5' → { row: 4, col: 2 }（行 1-9，列 A-I）
  function parseCoord(text) {
    const m = /^([A-Ia-i])([1-9])$/.exec(String(text == null ? '' : text).trim());
    if (!m) return null;
    return { row: m[2] * 1 - 1, col: m[1].toUpperCase().charCodeAt(0) - 65 };
  }
  function formatCoord(row, col) {
    return inBoard(row, col) ? String.fromCharCode(65 + col) + (row + 1) : null;
  }
  function inBoard(row, col) {
    return Number.isInteger(row) && Number.isInteger(col) &&
           row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
  }

  function shipSpec(id) {
    return FLEET_SPEC.find(s => s.id === id) || null;
  }

  // 摆放（{row, col, dir, size}）占用的格子，dir='h' 向右 / 'v' 向下
  function shipCells(p) {
    const cells = [];
    for (let i = 0; i < p.size; i++)
      cells.push(p.dir === 'h' ? [p.row, p.col + i] : [p.row + i, p.col]);
    return cells;
  }

  /* ───────────── 我方棋盘（持有舰队、承受炮击） ───────────── */
  function createBoard() {
    const cells = [], shots = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      cells.push(new Array(BOARD_SIZE).fill(null));
      shots.push(new Array(BOARD_SIZE).fill(0)); // 0 未打 1 未中 2 命中
    }
    return {
      size: BOARD_SIZE,
      ships: {},   // shipId → { id, size, row, col, dir, hits, sunk }
      cells,       // 每格: shipId | null
      shots,
      remainingHits: TOTAL_SHIP_CELLS, // 还没被打中的船格数，归零即败
    };
  }

  function shipAt(board, row, col) {
    const id = inBoard(row, col) ? board.cells[row][col] : null;
    return id ? board.ships[id] : null;
  }
  function placements(board) {
    return FLEET_SPEC.filter(s => board.ships[s.id]).map(s => board.ships[s.id]);
  }

  function removeShip(board, shipId) {
    const p = board.ships[shipId];
    if (!p) return false;
    for (const [r, c] of shipCells(p)) board.cells[r][c] = null;
    delete board.ships[shipId];
    return true;
  }

  // 摆放一艘船（同 id 重摆 = 移动）。校验：船型 / 方向 / 出界 / 重叠
  function placeShip(board, shipId, row, col, dir) {
    const spec = shipSpec(shipId);
    if (!spec) return { ok: false, reason: 'unknown_ship' };
    if (dir !== 'h' && dir !== 'v') return { ok: false, reason: 'bad_dir' };
    if (!inBoard(row, col)) return { ok: false, reason: 'out_of_bounds' };

    const cells = shipCells({ row, col, dir, size: spec.size });
    for (const [r, c] of cells)
      if (!inBoard(r, c)) return { ok: false, reason: 'out_of_bounds' };
    for (const [r, c] of cells)
      if (board.cells[r][c] !== null && board.cells[r][c] !== shipId)
        return { ok: false, reason: 'overlap' };

    removeShip(board, shipId); // 移动：先清旧位置
    const placement = { id: shipId, size: spec.size, row, col, dir, hits: 0, sunk: false };
    for (const [r, c] of cells) board.cells[r][c] = shipId;
    board.ships[shipId] = placement;
    return { ok: true, placement };
  }

  function isFleetComplete(board) {
    return FLEET_SPEC.every(s => board.ships[s.id]);
  }

  // 舰队状态栏数据（摆船界面 / 对局中的沉船高亮都用它）
  function fleetStatus(board) {
    return FLEET_SPEC.map(s => {
      const p = board.ships[s.id];
      return { id: s.id, name: s.name, size: s.size,
               placed: !!p, sunk: p ? p.sunk : false };
    });
  }

  // 承受一发炮击：miss / hit / sunk（sunk 附 shipSize，只报尺寸不报哪艘）
  // 最后一艘船沉没的那一发返回 gameOver: true
  function receiveShot(board, row, col) {
    if (!inBoard(row, col)) return { ok: false, reason: 'out_of_bounds' };
    if (board.shots[row][col] !== 0) return { ok: false, reason: 'already_shot' };

    const shipId = board.cells[row][col];
    if (shipId === null) {
      board.shots[row][col] = MISS;
      return { ok: true, outcome: 'miss' };
    }
    const ship = board.ships[shipId];
    board.shots[row][col] = HIT;
    ship.hits++;
    board.remainingHits--;
    if (ship.hits === ship.size) {
      ship.sunk = true;
      return { ok: true, outcome: 'sunk', shipSize: ship.size,
               gameOver: board.remainingHits === 0 };
    }
    return { ok: true, outcome: 'hit' };
  }

  /* ───────────── 敌方目标板（我方视角，只存开炮结果） ───────────── */
  function createTarget() {
    const marks = [];
    for (let r = 0; r < BOARD_SIZE; r++) marks.push(new Array(BOARD_SIZE).fill(UNKNOWN));
    return { size: BOARD_SIZE, marks };
  }
  function canShoot(target, row, col) {
    return inBoard(row, col) && target.marks[row][col] === UNKNOWN;
  }
  // 诚实记录：击沉只标落点那一格（对手只报尺寸，我们不知道整船范围）
  function recordResult(target, row, col, outcome) {
    if (!canShoot(target, row, col)) return false;
    target.marks[row][col] = outcome === 'miss' ? MISS : outcome === 'hit' ? HIT : SUNK;
    return true;
  }
  function unknownCells(target) {
    const list = [];
    for (let r = 0; r < BOARD_SIZE; r++)
      for (let c = 0; c < BOARD_SIZE; c++)
        if (target.marks[r][c] === UNKNOWN) list.push([r, c]);
    return list;
  }

  /* ───────────── 道具系统 ─────────────
     开局在随机 1×1 格生成道具（'scout' 侦察标记 / 'strike' 高爆导弹 各 3 个）。
     一格最多一物：道具互不重叠、且只刷水面（避开船体）。
     击中该格即拾取（该炮按未中处理，不消耗回合逻辑由外层决定）；
     侦察：随机选一艘敌方存活船的一个格子坐标（情报，不透露整船）；
     导弹：以使用点为左上的 2×2 范围（越界裁剪）。 */
  const ITEMS_SPEC = [
    { id: 'scout',  name: '侦察标记', count: 3 },
    { id: 'strike', name: '高爆导弹', count: 3 },
  ];

  // 在棋盘上生成道具点位：每类 count 个、全部互不重叠、只刷水面（避开船体）
  function rollItems(board, rng) {
    rng = rng || Math.random;
    const water = [];
    for (let r = 0; r < BOARD_SIZE; r++) for (let c = 0; c < BOARD_SIZE; c++)
      if (!board.cells[r][c]) water.push([r, c]);
    for (let i = water.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [water[i], water[j]] = [water[j], water[i]];
    }
    const drops = [];
    let i = 0;
    for (const spec of ITEMS_SPEC)
      for (let k = 0; k < spec.count && i < water.length; k++)
        drops.push({ id: spec.id, pos: water[i++] });
    return drops;
  }

  // 侦察：随机选一艘存活船，返回其随机一格（敌方棋盘用）。
  // center=[r,c] 时限定扫描范围：只认该格 3×3 内的存活船格——扫描不该扫到区域外的东西
  // （此前全盘任选，PvP 扫 A 区却标出别处的船=实测 bug）；区域内没有 → null（如实报「未发现」）
  function pickScoutCell(board, center, rng) {
    rng = rng || Math.random;
    const alive = Object.values(board.ships).filter(s => !s.sunk);
    if (!alive.length) return null;
    if (!center) {
      const ship = alive[Math.floor(rng() * alive.length)];
      const cells = shipCells(ship);
      return cells[Math.floor(rng() * cells.length)];
    }
    const r0 = Math.max(0, center[0] - 1), r1 = Math.min(8, center[0] + 1);
    const c0 = Math.max(0, center[1] - 1), c1 = Math.min(8, center[1] + 1);
    const inArea = [];
    for (const s of alive) for (const [r, c] of shipCells(s)) {
      if (r >= r0 && r <= r1 && c >= c0 && c <= c1) inArea.push([r, c]);
    }
    return inArea.length ? inArea[Math.floor(rng() * inArea.length)] : null;
  }

  // 导弹范围：以 (row,col) 为中心的 2×2（右下延伸，越界裁剪）
  function strikeArea(row, col) {
    const area = [];
    for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) {
      const r = row + dr, c = col + dc;
      if (inBoard(r, c)) area.push([r, c]);
    }
    return area;
  }
  function randomFleet(rng) {
    rng = rng || Math.random;
    for (let attempt = 0; attempt < 200; attempt++) {
      const board = createBoard();
      let allPlaced = true;
      for (const spec of FLEET_SPEC) {
        let placed = false;
        for (let t = 0; t < 300 && !placed; t++) {
          const dir = rng() < 0.5 ? 'h' : 'v';
          const row = Math.floor(rng() * BOARD_SIZE);
          const col = Math.floor(rng() * BOARD_SIZE);
          if (placeShip(board, spec.id, row, col, dir).ok) placed = true;
        }
        if (!placed) { allPlaced = false; break; }
      }
      if (allPlaced) return board;
    }
    throw new Error('randomFleet: 生成布阵失败');
  }

  return {
    BOARD_SIZE, FLEET_SPEC, TOTAL_SHIP_CELLS,
    UNKNOWN, MISS, HIT, SUNK,
    parseCoord, formatCoord, inBoard, shipCells, shipSpec,
    createBoard, shipAt, placements,
    placeShip, removeShip, isFleetComplete, fleetStatus, receiveShot,
    createTarget, canShoot, recordResult, unknownCells,
    randomFleet,
    ITEMS_SPEC, rollItems, pickScoutCell, strikeArea,
  };
});
