/*!
 * 海战大乱斗 · AI 对手（纯逻辑，无 DOM、无网络）
 * 浏览器: <script src="ai.js"></script> → window.AI（需先加载 engine.js）
 * Node:   const AI = require('./ai.js')
 *
 * 接口（三档一致，游戏核心不感知对手类型）：
 *   ai.chooseShot() → [row, col] | null（null = 无处可打）
 *   ai.notify(row, col, outcome, shipSize?) — 每次开炮的结果回填
 * AI 只依赖 notify 收到的公开信息（未中/命中/击沉+尺寸），绝不偷看玩家棋盘。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./engine.js'));
  else root.AI = factory(root.Engine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  const N = Engine.BOARD_SIZE;
  const key = (r, c) => r + ',' + c;
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function freeCells(isFree) {
    const list = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (isFree(r, c)) list.push([r, c]);
    return list;
  }

  /* ═════════ 简单：纯随机乱打（但绝不重复、绝不越界） ═════════ */
  function createEasy() {
    const shot = new Set();
    const isFree = (r, c) => Engine.inBoard(r, c) && !shot.has(key(r, c));
    return {
      difficulty: 'easy',
      chooseShot() { const l = freeCells(isFree); return l.length ? pick(l) : null; },
      notify(r, c) { shot.add(key(r, c)); },
    };
  }

  /* ═════════ 中等：随机寻找 + 命中后贴身追击 + 两连中锁定方向 ═════════ */
  function createMedium() {
    const shot = new Set();
    let hits = [];     // 尚未归属沉船的命中格
    let axis = null;   // 'h' | 'v' — 两连中后锁定的方向
    let lastHit = null;

    const isFree = (r, c) => Engine.inBoard(r, c) && !shot.has(key(r, c));

    // 沿锁定方向，从最新命中向两端串起连通命中串，取串两端的延长格
    function lineExtensions() {
      const set = new Set(hits.map(h => key(h[0], h[1])));
      const dr = axis === 'h' ? 0 : 1, dc = axis === 'h' ? 1 : 0;
      let a = lastHit, b = lastHit;
      for (let d = 1; d < N; d++) {
        const p = [lastHit[0] + dr * d, lastHit[1] + dc * d];
        if (!set.has(key(p[0], p[1]))) break;
        b = p;
      }
      for (let d = 1; d < N; d++) {
        const p = [lastHit[0] - dr * d, lastHit[1] - dc * d];
        if (!set.has(key(p[0], p[1]))) break;
        a = p;
      }
      return [[a[0] - dr, a[1] - dc], [b[0] + dr, b[1] + dc]];
    }

    return {
      difficulty: 'medium',
      chooseShot() {
        if (lastHit) {
          if (axis) {
            // 锁定方向：沿线两端延长（打空一端会自动转向另一端）
            const cand = lineExtensions().filter(p => isFree(p[0], p[1]));
            if (cand.length) return cand[0];
          } else {
            // 首发命中：追击相邻 4 格
            const [r, c] = lastHit;
            const cand = [[r-1,c],[r+1,c],[r,c-1],[r,c+1]].filter(p => isFree(p[0], p[1]));
            if (cand.length) return pick(cand);
          }
        }
        const l = freeCells(isFree);
        return l.length ? pick(l) : null;
      },
      notify(r, c, outcome) {
        shot.add(key(r, c));
        if (outcome === 'hit' || outcome === 'sunk') hits.push([r, c]);
        if (outcome === 'hit') {
          lastHit = [r, c];
          for (const h of hits) { // 与任意已有命中相邻 → 锁方向
            if (h[0] === r && Math.abs(h[1] - c) === 1) axis = 'h';
            else if (h[1] === c && Math.abs(h[0] - r) === 1) axis = 'v';
          }
        } else if (outcome === 'sunk') {
          // 中等 AI 的取舍：击沉即清空追击状态（若同时打着两艘船会忘掉另一艘）
          hits = []; axis = null; lastHit = null;
        }
      },
    };
  }

  /* ═════════ 困难：全盘合法放置概率密度 + 沉船归属启发 ═════════ */
  function createHard() {
    const dead = new Set();        // 不可能再有活船的格：未中 + 已归属沉船的命中
    const unresolved = new Set();  // 尚未归属沉船的命中格
    let remaining = Engine.FLEET_SPEC.map(s => s.size); // [5,3,3,2,2]

    // 击沉后：找一条穿过落点、不压已知死格的 s 格直线，
    // 把线上未归属的命中格归入 dead（直线上的未知格保持未知，不冤杀）
    function attributeSunk(r, c, s) {
      let best = null, bestCover = 0;
      for (let i = 0; i < s; i++) {
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const row = r - dr * i, col = c - dc * i;
          const cells = [];
          let ok = true;
          for (let j = 0; j < s; j++) {
            const rr = row + dr * j, cc = col + dc * j;
            if (!Engine.inBoard(rr, cc) ||
                (dead.has(key(rr, cc)) && !(rr === r && cc === c))) { ok = false; break; }
            cells.push([rr, cc]);
          }
          if (!ok) continue;
          const cover = cells.filter(p => unresolved.has(key(p[0], p[1]))).length;
          if (cover > bestCover) { bestCover = cover; best = cells; }
        }
      }
      for (const p of best || [[r, c]]) {
        const k = key(p[0], p[1]);
        if (unresolved.has(k)) { unresolved.delete(k); dead.add(k); }
      }
    }

    return {
      difficulty: 'hard',
      remaining, // 暴露给单测验证
      // 概率密度矩阵：chooseShot（单格）与 chooseStrike（2×2 导弹区）共用。
      // 覆盖未归属命中的放置重权（追击），对放置经过的可打格子累加权重
      density() {
        const score = [];
        for (let r = 0; r < N; r++) score.push(new Array(N).fill(0));
        for (const s of remaining) {
          for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
            for (const [dr, dc] of [[0, 1], [1, 0]]) {
              if (r + dr * s > N || c + dc * s > N) continue;
              let legal = true, covered = 0;
              for (let j = 0; j < s; j++) {
                const k = key(r + dr * j, c + dc * j);
                if (dead.has(k)) { legal = false; break; }
                if (unresolved.has(k)) covered++;
              }
              if (!legal) continue;
              const w = 1 + 20 * covered;
              for (let j = 0; j < s; j++) {
                const rr = r + dr * j, cc = c + dc * j;
                if (dead.has(key(rr, cc)) || unresolved.has(key(rr, cc))) continue;
                score[rr][cc] += w;
              }
            }
          }
        }
        return score;
      },
      chooseShot() {
        const score = this.density();
        let best = 0;
        for (let r = 0; r < N; r++) for (let c = 0; c < N; c++)
          if (score[r][c] > best) best = score[r][c];
        if (best > 0) { // 最高分并列中随机挑一个（不可被玩家完全预判）
          const top = [];
          for (let r = 0; r < N; r++) for (let c = 0; c < N; c++)
            if (score[r][c] === best) top.push([r, c]);
          return pick(top);
        }
        // 兜底（正常对局到不了这里）
        const isFree = (r, c) => Engine.inBoard(r, c) && !dead.has(key(r, c)) && !unresolved.has(key(r, c));
        const l = freeCells(isFree);
        return l.length ? pick(l) : null;
      },
      // 高爆导弹选区：枚举全部 2×2，区域分 = 未打格密度和 + 追击加成（覆盖已知命中格旁加速击沉）。
      // 返回 [r, c]（区域左上角）；无合适区域返回 null（退回普通开炮）
      chooseStrike() {
        const score = this.density();
        let best = null, bestVal = -1;
        for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++) {
          let val = 0, shootable = 0, near = 0;
          for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) {
            const rr = r + dr, cc = c + dc, k = key(rr, cc);
            if (dead.has(k) || unresolved.has(k)) continue; // 已打格无价值（导弹重复打浪费）
            shootable++; val += score[rr][cc];
            // 区域邻接已知命中格（八邻域）：追击加成——导弹齐爆贴着伤船打
            for (let ar = -1; ar <= 1; ar++) for (let ac = -1; ac <= 1; ac++) {
              if (!ar && !ac) continue;
              if (unresolved.has(key(rr + ar, cc + ac))) { near = 1; break; }
            }
          }
          if (!shootable) continue; // 全打过的区域不打
          val += 60 * near;
          if (val > bestVal) { bestVal = val; best = [r, c]; }
        }
        return best;
      },
      // 侦察情报：已知 (r,c) 有存活敌舰（与玩家用侦察对称的合法信息，不偷看棋盘）。
      // 进 unresolved 追击集：密度推算会围绕它重排，后续击沉归属逻辑照常消化
      inform(r, c) { unresolved.add(key(r, c)); },
      notify(r, c, outcome, shipSize) {
        const k = key(r, c);
        if (outcome === 'miss') { dead.add(k); return; }
        unresolved.add(k);
        if (outcome === 'sunk') {
          attributeSunk(r, c, shipSize);
          const i = remaining.indexOf(shipSize);
          if (i >= 0) remaining.splice(i, 1);
        }
      },
    };
  }

  function create(difficulty) {
    if (difficulty === 'easy') return createEasy();
    if (difficulty === 'medium') return createMedium();
    if (difficulty === 'hard') return createHard();
    return null;
  }

  return { create, createEasy, createMedium, createHard };
});
