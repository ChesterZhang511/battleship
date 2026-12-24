/*!
 * 海战大乱斗 · M1 单元测试套件（零依赖，浏览器内运行）
 * 入口: tests.html（加载 engine.js / ai.js 后加载本文件自动跑）
 *
 * 覆盖：坐标 · 布阵校验 · 开炮判定 · 目标板 · 随机布阵 · 完整对局脚本
 *       AI 简单/中等/困难 行为 · 三档统计（各 100 局随机布阵）
 */
(function () {
  'use strict';
  const E = window.Engine, AI = window.AI;

  /* ── 零依赖测试 harness ── */
  const out = document.getElementById('out');
  let passed = 0, failed = 0, sectionFailed = 0, sectionTotal = 0, curName = '';
  const log = (s) => { out.textContent += s + '\n'; };

  function section(name) {
    if (curName) log('  ' + (sectionFailed ? '❌' : '✅') + ' ' + sectionTotal + ' 项, ' + sectionFailed + ' 失败');
    curName = name; sectionFailed = 0; sectionTotal = 0;
    log('\n── ' + name + ' ──');
  }
  function test(name, fn) {
    sectionTotal++;
    try { fn(); passed++; }
    catch (e) { failed++; sectionFailed++; log('  ✗ ' + name + '\n      ' + e.message); }
  }
  function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }
  function eq(a, b, msg) {
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    if (sa !== sb) throw new Error((msg || '不相等') + ': 实际 ' + sa + ', 期望 ' + sb);
  }
  function ok(r, msg) { assert(r && r.ok, (msg || '期望 ok') + ': ' + JSON.stringify(r)); }
  function fail(r, reason, msg) {
    assert(r && r.ok === false && r.reason === reason,
      (msg || '期望失败') + ': 期望 reason=' + reason + ', 实际 ' + JSON.stringify(r));
  }
  const dist1 = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const kc = (p) => p[0] + ',' + p[1];

  /* ── AI 对局模拟器：让 AI 从头到尾打一张布好的棋盘 ── */
  function simulate(ai, board) {
    let shots = 0;
    while (shots < 200) {
      const cell = ai.chooseShot();
      if (!cell) return { win: false, shots };
      shots++;
      const r = E.receiveShot(board, cell[0], cell[1]);
      if (!r.ok) throw new Error('AI 非法开炮 [' + kc(cell) + ']: ' + r.reason);
      ai.notify(cell[0], cell[1], r.outcome, r.shipSize);
      if (r.gameOver) return { win: true, shots };
    }
    throw new Error('200 发仍未结束');
  }
  function avgShots(difficulty, games) {
    let sum = 0;
    for (let i = 0; i < games; i++) {
      const r = simulate(AI.create(difficulty), E.randomFleet());
      assert(r.win, difficulty + ' AI 竟然没打完全图');
      sum += r.shots;
    }
    return sum / games;
  }

  /* ── 固定布阵（对局脚本用） ── */
  function fullFleet() {
    const b = E.createBoard();
    E.placeShip(b, 'carrier',   0, 0, 'h'); // 行0: (0,0)-(0,4)
    E.placeShip(b, 'cruiser',   2, 0, 'h'); // 行2: (2,0)-(2,2)
    E.placeShip(b, 'destroyer', 4, 0, 'h'); // 行4: (4,0)-(4,2)
    E.placeShip(b, 'escort',    6, 0, 'v'); // 列0: (6,0),(7,0)
    E.placeShip(b, 'torpedo',   8, 5, 'h'); // 行8: (8,5),(8,6)
    return b;
  }

  function runAll() {
    log('⚽ 开始运行……');

    /* ════════ 坐标 ════════ */
    section('坐标');
    test("'C5' → (row 4, col 2)", () => eq(E.parseCoord('C5'), { row: 4, col: 2 }));
    test("'A1' / 'I9' 边角", () => {
      eq(E.parseCoord('A1'), { row: 0, col: 0 });
      eq(E.parseCoord('I9'), { row: 8, col: 8 });
    });
    test('小写 c5 也可', () => eq(E.parseCoord('c5'), { row: 4, col: 2 }));
    test('非法输入返回 null', () => {
      for (const s of ['C10', 'J1', 'C0', '', null, undefined, '5C', 'C 5', 'CC5'])
        assert(E.parseCoord(s) === null, JSON.stringify(s) + ' 应为 null');
    });
    test('formatCoord 81 格往返一致', () => {
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++)
        eq(E.parseCoord(E.formatCoord(r, c)), { row: r, col: c });
    });
    test('formatCoord 越界返回 null', () => {
      assert(E.formatCoord(9, 0) === null && E.formatCoord(0, -1) === null);
    });

    /* ════════ 布阵校验 ════════ */
    section('布阵校验');
    test('横放航母占 5 格', () => {
      const b = E.createBoard();
      ok(E.placeShip(b, 'carrier', 0, 0, 'h'));
      for (let c = 0; c < 5; c++) assert(b.cells[0][c] === 'carrier', '(0,' + c + ') 应为航母');
      assert(b.cells[0][5] === null);
    });
    test('竖放贴边 / 横放贴角', () => {
      const b = E.createBoard();
      ok(E.placeShip(b, 'carrier', 4, 8, 'v')); // 行4-8, 列8
      ok(E.placeShip(b, 'torpedo', 8, 6, 'h')); // 行8, 列6-7
    });
    test('出界: 横放右溢', () => fail(E.placeShip(E.createBoard(), 'carrier', 0, 5, 'h'), 'out_of_bounds'));
    test('出界: 竖放下溢', () => fail(E.placeShip(E.createBoard(), 'carrier', 5, 0, 'v'), 'out_of_bounds'));
    test('出界: 2 格船贴右下角横竖都溢', () => {
      fail(E.placeShip(E.createBoard(), 'escort', 8, 8, 'h'), 'out_of_bounds');
      fail(E.placeShip(E.createBoard(), 'escort', 8, 8, 'v'), 'out_of_bounds');
    });
    test('出界: 起点在棋盘外', () => {
      fail(E.placeShip(E.createBoard(), 'escort', -1, 0, 'h'), 'out_of_bounds');
      fail(E.placeShip(E.createBoard(), 'escort', 0, 9, 'v'), 'out_of_bounds');
    });
    test('重叠拒绝（船身相撞 / 船头压船尾）', () => {
      const b = E.createBoard();
      ok(E.placeShip(b, 'carrier', 0, 0, 'h')); // (0,0)-(0,4)
      fail(E.placeShip(b, 'cruiser', 0, 2, 'h'), 'overlap');
      fail(E.placeShip(b, 'cruiser', 0, 0, 'v'), 'overlap');
    });
    test('允许贴船（经典规则）', () => {
      const b = E.createBoard();
      ok(E.placeShip(b, 'carrier', 0, 0, 'h')); // (0,0)-(0,4)
      ok(E.placeShip(b, 'cruiser', 1, 0, 'h')); // 紧贴下方
      ok(E.placeShip(b, 'escort', 0, 5, 'h'));  // 紧贴右侧
    });
    test('斜放 / 未知船型拒绝', () => {
      const b = E.createBoard();
      fail(E.placeShip(b, 'carrier', 0, 0, 'd'), 'bad_dir');
      fail(E.placeShip(b, 'submarine', 0, 0, 'h'), 'unknown_ship');
    });
    test('同 id 重摆 = 移动（旧位清空）', () => {
      const b = E.createBoard();
      ok(E.placeShip(b, 'cruiser', 0, 0, 'h'));
      ok(E.placeShip(b, 'cruiser', 5, 5, 'v'));
      assert(b.cells[0][0] === null && b.cells[0][1] === null && b.cells[0][2] === null, '旧位未清');
      assert(b.cells[5][5] === 'cruiser' && b.cells[7][5] === 'cruiser');
      eq(Object.keys(b.ships).length, 1);
    });
    test('removeShip 清空占格', () => {
      const b = E.createBoard();
      E.placeShip(b, 'escort', 3, 3, 'h');
      assert(E.removeShip(b, 'escort'));
      assert(b.cells[3][3] === null && b.cells[3][4] === null);
      assert(!b.ships.escort);
      assert(!E.removeShip(b, 'escort'), '再删应返回 false');
    });
    test('舰队完整判定（5 艘 15 格）', () => {
      const b = E.createBoard();
      assert(!E.isFleetComplete(b));
      E.placeShip(b, 'carrier', 0, 0, 'h');
      E.placeShip(b, 'cruiser', 2, 0, 'h');
      E.placeShip(b, 'destroyer', 4, 0, 'h');
      E.placeShip(b, 'escort', 6, 0, 'v');
      assert(!E.isFleetComplete(b), '差一艘不算完整');
      E.placeShip(b, 'torpedo', 8, 5, 'h');
      assert(E.isFleetComplete(b));
      let occupied = 0;
      for (const row of b.cells) for (const v of row) if (v) occupied++;
      eq(occupied, 15);
    });

    /* ════════ 开炮判定 ════════ */
    section('开炮判定');
    test('未中', () => {
      const b = fullFleet();
      const r = E.receiveShot(b, 5, 5);
      ok(r); eq(r.outcome, 'miss'); assert(r.gameOver === undefined);
      eq(b.shots[5][5], E.MISS);
    });
    test('命中（未沉，不报尺寸）', () => {
      const b = fullFleet();
      const r = E.receiveShot(b, 0, 2);
      ok(r); eq(r.outcome, 'hit'); assert(r.shipSize === undefined);
      eq(b.shots[0][2], E.HIT); eq(b.ships.carrier.hits, 1);
    });
    test('击沉报尺寸，且只有最后一格沉', () => {
      const b = fullFleet();
      eq(E.receiveShot(b, 6, 0).outcome, 'hit');
      const r = E.receiveShot(b, 7, 0);
      ok(r); eq(r.outcome, 'sunk'); eq(r.shipSize, 2);
      assert(!r.gameOver); assert(b.ships.escort.sunk);
    });
    test('重复打击拒绝（未中格 / 命中格）', () => {
      const b = fullFleet();
      E.receiveShot(b, 5, 5);
      fail(E.receiveShot(b, 5, 5), 'already_shot');
      E.receiveShot(b, 0, 0);
      fail(E.receiveShot(b, 0, 0), 'already_shot');
    });
    test('越界拒绝', () => {
      const b = fullFleet();
      fail(E.receiveShot(b, 9, 0), 'out_of_bounds');
      fail(E.receiveShot(b, 0, -1), 'out_of_bounds');
    });
    test('15 格全中 → gameOver', () => {
      const b = fullFleet();
      const cells = E.FLEET_SPEC.flatMap(s => E.shipCells(b.ships[s.id]));
      eq(cells.length, 15);
      let last;
      for (const [r, c] of cells) last = E.receiveShot(b, r, c);
      eq(last.outcome, 'sunk');
      assert(last.gameOver === true);
      eq(b.remainingHits, 0);
    });
    test('沉 4 艘时 fleetStatus 一致', () => {
      const b = fullFleet();
      let sunkCount = 0;
      for (const id of ['escort', 'torpedo', 'cruiser', 'destroyer']) {
        for (const [r, c] of E.shipCells(b.ships[id])) {
          const res = E.receiveShot(b, r, c);
          if (res.outcome === 'sunk') { sunkCount++; assert(!res.gameOver); }
        }
      }
      eq(sunkCount, 4);
      eq(E.fleetStatus(b).filter(s => s.sunk).map(s => s.id).sort(),
         ['cruiser', 'destroyer', 'escort', 'torpedo']);
    });
    test('shipAt / placements', () => {
      const b = fullFleet();
      eq(E.shipAt(b, 0, 3).id, 'carrier');
      assert(E.shipAt(b, 5, 5) === null);
      eq(E.placements(b).length, 5);
    });

    /* ════════ 目标板（敌方视图） ════════ */
    section('目标板（敌方视图）');
    test('canShoot / recordResult', () => {
      const g = E.createTarget();
      assert(E.canShoot(g, 0, 0));
      assert(E.recordResult(g, 0, 0, 'miss'));
      assert(!E.canShoot(g, 0, 0), '记录后不可再打');
      assert(E.recordResult(g, 1, 1, 'hit'));
      assert(E.recordResult(g, 2, 2, 'sunk'));
      eq(g.marks[1][1], E.HIT); eq(g.marks[2][2], E.SUNK);
      assert(!E.recordResult(g, 0, 0, 'hit'), '重复记录应拒绝');
      eq(E.unknownCells(g).length, 81 - 3);
    });
    test('canShoot 越界 false', () => {
      const g = E.createTarget();
      assert(!E.canShoot(g, -1, 0) && !E.canShoot(g, 0, 9));
    });

    /* ════════ 随机布阵 ════════ */
    section('随机布阵');
    test('200 局全部合法且完整', () => {
      for (let i = 0; i < 200; i++) {
        const b = E.randomFleet();
        assert(E.isFleetComplete(b), '第 ' + i + ' 局舰队不完整');
        let occupied = 0;
        for (const row of b.cells) for (const v of row) if (v) occupied++;
        eq(occupied, 15, '第 ' + i + ' 局占用格数');
        eq(b.remainingHits, 15);
      }
    });
    test('注入确定性 rng → 同种子同布阵', () => {
      const mk = () => { let s = 42; return () => (s = (s * 48271) % 2147483647) / 2147483647; };
      const a = E.randomFleet(mk()), b = E.randomFleet(mk());
      eq(JSON.parse(JSON.stringify(a.cells)), JSON.parse(JSON.stringify(b.cells)));
    });

    /* ════════ 道具系统 ════════ */
    section('道具系统');
    test('rollItems：每类 3 个 + 只刷水面（避船）+ 全部互不重叠（一格一物）+ 300 局', () => {
      for (let i = 0; i < 300; i++) {
        const b = E.randomFleet();
        const drops = E.rollItems(b);
        eq(drops.length, 6, '应生成 3+3 共 6 个道具');
        eq(drops.filter(d => d.id === 'scout').length, 3, '侦察标记应 3 个');
        eq(drops.filter(d => d.id === 'strike').length, 3, '高爆导弹应 3 个');
        const seen = new Set();
        for (const d of drops) {
          assert(E.inBoard(d.pos[0], d.pos[1]), '越界: ' + d.pos);
          assert(b.cells[d.pos[0]][d.pos[1]] === null, '第 ' + i + ' 局道具压船 ' + d.pos);
          const key = d.pos[0] + ',' + d.pos[1];
          assert(!seen.has(key), '第 ' + i + ' 局道具同格 ' + key);
          seen.add(key);
        }
      }
    });
    test('rollItems：注入确定性 rng 可复现', () => {
      const mk = () => { let s = 7; return () => (s = (s * 48271) % 2147483647) / 2147483647; };
      const b = E.createBoard();
      const a = E.rollItems(b, mk()), c = E.rollItems(b, mk());
      eq(JSON.stringify(a), JSON.stringify(c));
    });
    test('strikeArea：2×2 四格，右下越界裁剪', () => {
      eq(E.strikeArea(0, 0).length, 4);
      eq(E.strikeArea(8, 8).length, 1); // 角落仅 1 格
      eq(E.strikeArea(0, 8).length, 2);
      eq(E.strikeArea(8, 0).length, 2);
    });

    /* ════════ 完整对局脚本（引擎层，无 AI） ════════ */
    section('完整对局脚本');
    test('A 全歼 B 舰队 → B 判负', () => {
      const A = fullFleet(), B = fullFleet();
      const tA = E.createTarget();
      // A 先打一发未中
      let r = E.receiveShot(B, 8, 0);
      eq(r.outcome, 'miss');
      assert(E.recordResult(tA, 8, 0, 'miss'));
      // A 按船逐格打完 15 格
      const bCells = E.FLEET_SPEC.flatMap(s => E.shipCells(B.ships[s.id]));
      let gameOverSeen = false;
      for (const [rr, cc] of bCells) {
        r = E.receiveShot(B, rr, cc);
        assert(E.recordResult(tA, rr, cc, r.outcome));
        if (r.gameOver) gameOverSeen = true;
      }
      assert(gameOverSeen, '最后一发应触发 gameOver');
      eq(B.remainingHits, 0);
      eq(E.unknownCells(tA).length, 81 - 16);
      // B 回敬两发未中，A 无伤
      eq(E.receiveShot(A, 3, 3).outcome, 'miss');
      eq(E.receiveShot(A, 5, 8).outcome, 'miss');
      assert(A.remainingHits === 15);
    });

    /* ════════ AI · 简单 ════════ */
    section('AI · 简单');
    test('81 发全在盘内且绝不重复，打完返回 null', () => {
      const ai = AI.createEasy();
      const seen = new Set();
      for (let i = 0; i < 81; i++) {
        const s = ai.chooseShot();
        assert(s, '第 ' + i + ' 发应有格子');
        assert(E.inBoard(s[0], s[1]), '越界: ' + s);
        assert(!seen.has(kc(s)), '重复打击 ' + kc(s));
        seen.add(kc(s));
        ai.notify(s[0], s[1], 'miss');
      }
      assert(ai.chooseShot() === null, '打完应返回 null');
    });
    test('完整打赢一张随机布阵图', () => {
      const r = simulate(AI.createEasy(), E.randomFleet());
      assert(r.win); assert(r.shots <= 81);
    });

    /* ════════ AI · 中等 ════════ */
    section('AI · 中等');
    test('命中后追击相邻 4 格', () => {
      const ai = AI.createMedium();
      ai.notify(4, 4, 'hit');
      const s = ai.chooseShot();
      eq(dist1(s, [4, 4]), 1, '应打相邻格');
      ai.notify(s[0], s[1], 'miss');
      const s2 = ai.chooseShot();
      eq(dist1(s2, [4, 4]), 1);
      assert(kc(s2) !== kc(s), '不应复打');
    });
    test('两连中后锁定方向，沿线收割', () => {
      const ai = AI.createMedium();
      ai.notify(4, 4, 'hit');
      ai.chooseShot();            // 消耗首发布署（不回填结果）
      ai.notify(4, 5, 'hit');     // 与 (4,4) 横向相邻 → 锁 h
      const s = ai.chooseShot();
      assert(['4,3', '4,6'].includes(kc(s)), '应沿线延伸: ' + kc(s));
      ai.notify(s[0], s[1], 'miss');
      const s2 = ai.chooseShot();
      assert(['4,3', '4,6'].includes(kc(s2)), '应打另一端: ' + kc(s2));
      assert(kc(s2) !== kc(s));
    });
    test('击沉后清空追击状态', () => {
      const ai = AI.createMedium();
      ai.notify(4, 4, 'hit');
      ai.notify(4, 5, 'sunk', 2);
      const s = ai.chooseShot();
      assert(E.inBoard(s[0], s[1]));
      assert(!['4,4', '4,5'].includes(kc(s)), '不应复打');
    });
    test('角上命中不越界', () => {
      const ai = AI.createMedium();
      ai.notify(0, 0, 'hit');
      for (let i = 0; i < 4; i++) {
        const s = ai.chooseShot();
        assert(E.inBoard(s[0], s[1]), '越界: ' + s);
        ai.notify(s[0], s[1], 'miss');
      }
    });

    /* ════════ AI · 困难 ════════ */
    section('AI · 困难');
    test('单发命中后贴身追击', () => {
      const ai = AI.createHard();
      ai.notify(4, 2, 'hit');
      eq(dist1(ai.chooseShot(), [4, 2]), 1, '密度应集中在命中点旁');
    });
    test('两连中后沿线两端收割', () => {
      const ai = AI.createHard();
      ai.notify(4, 2, 'hit');
      ai.notify(4, 3, 'hit');
      const s = ai.chooseShot();
      assert(['4,1', '4,4'].includes(kc(s)), '应打线两端: ' + kc(s));
    });
    test('击沉归属清理 + 剩余舰队更新', () => {
      const ai = AI.createHard();
      ai.notify(4, 1, 'hit');
      ai.notify(4, 2, 'hit');
      ai.notify(4, 3, 'hit');
      ai.notify(4, 3, 'sunk', 3);          // 巡洋舰沉在 (4,3)
      eq(ai.remaining, [5, 3, 2, 2], '剩余应为 5,3,2,2');
      const s = ai.chooseShot();
      assert(!['4,1', '4,2', '4,3'].includes(kc(s)), '沉船格不应复打');
      assert(E.inBoard(s[0], s[1]));
    });
    test('未中格永久排除', () => {
      const ai = AI.createHard();
      const shots = new Set();
      ai.notify(3, 3, 'miss');
      shots.add('3,3');
      for (let i = 0; i < 20; i++) {
        const s = ai.chooseShot();
        assert(!shots.has(kc(s)), '复打 ' + kc(s));
        shots.add(kc(s));
        ai.notify(s[0], s[1], 'miss');
      }
    });

    /* ════════ AI · 统计（随机布阵各 100 局） ════════ */
    section('AI · 统计（各 100 局随机布阵）');
    const avgs = {};
    test('简单: 全胜且平均发数在 [70, 81)', () => {
      avgs.easy = avgShots('easy', 100);
      log('      简单 AI 平均 ' + avgs.easy.toFixed(1) + ' 发/局');
      assert(avgs.easy >= 70 && avgs.easy < 81, '平均值异常: ' + avgs.easy);
    });
    test('中等: 全胜且平均 < 75 发', () => {
      avgs.medium = avgShots('medium', 100);
      log('      中等 AI 平均 ' + avgs.medium.toFixed(1) + ' 发/局');
      assert(avgs.medium < 75, '中等 AI 偏弱: ' + avgs.medium);
    });
    test('困难: 全胜且平均 < 60 发', () => {
      avgs.hard = avgShots('hard', 100);
      log('      困难 AI 平均 ' + avgs.hard.toFixed(1) + ' 发/局');
      assert(avgs.hard < 60, '困难 AI 偏弱: ' + avgs.hard);
    });
    test('难度梯度: 困难 < 中等 < 简单', () => {
      assert(avgs.hard < avgs.medium && avgs.medium < avgs.easy,
        '梯度异常: ' + JSON.stringify(avgs));
    });

    /* ── 收尾 ── */
    if (curName) log('  ' + (sectionFailed ? '❌' : '✅') + ' ' + sectionTotal + ' 项, ' + sectionFailed + ' 失败');
    log('\n════════════════════════');
    log((failed ? '❌ ' : '✅ ') + '总计: ' + passed + ' 通过' + (failed ? ', ' + failed + ' 失败' : ' · 全绿'));
    document.body.dataset.testsResult = JSON.stringify({ passed, failed, avgs });
    document.title = (failed ? '❌ ' : '✅ ') + passed + ' 项通过 · M1 测试';
  }

  setTimeout(runAll, 30); // 先让「运行中」渲染出来
})();
