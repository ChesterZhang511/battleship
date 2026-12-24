/*!
 * 海战大乱斗 · WebAudio 音效引擎 v2「炸裂版」（零音频文件，全部现场合成）
 * 浏览器: <script src="sound.js"></script> → window.Sound
 *
 * API:
 *   Sound.play('cannon'|'hit'|'miss'|'sunk', 'A'|'B'|'C')   // sunk 仅 A
 *   Sound.startBGM(url?)   // 优先播放外部音频（默认探测 'bgm.mp3'），否则合成 BGM
 *   Sound.stopBGM() / Sound.bgmPlaying() / Sound.setBGMVolume(0~1)
 *   Sound.playLocalBGM(file)  // 试听页用：直接播放用户选择的本地文件
 *
 * 注意：AudioContext 需用户手势解锁——首次 play/startBGM 在点击事件里调用即可。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sound = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  let ctx = null, master = null, noiseBuf = null;
  /* 挡位音量：SFX 与 BGM 独立，每档 4 级循环：低 → 中 → 高 → 静音（默认中） */
  const LEVELS = { low: 0.35, mid: 0.7, high: 1, mute: 0 };
  const LEVEL_SEQ = ['low', 'mid', 'high', 'mute'];
  const LEVEL_ICON = { low: '🔉', mid: '🔊', high: '📢', mute: '🔇' };
  let sfxLevel = 'mid', bgmLevel = 'mute'; // 默认：音效中、音乐关（静音即暂停）
  const bgmVolOf = () => LEVELS[bgmLevel] * 0.12; // BGM 档位内仍保持低调（最高 12%）
  let bgmVol = bgmVolOf();
  const bgm = { playing: false, timer: null, gain: null };
  let extAudio = null, extURL = null; // 外部 BGM（<audio> 元件）

  function setSfxLevel(lv) {
    if (!(lv in LEVELS)) return; // 注意：mute=0 是合法档位，不能 truthy 判断
    sfxLevel = lv;
    if (master) master.gain.value = LEVELS[lv];
  }
  function setBgmLevel(lv) {
    if (!(lv in LEVELS)) return; // 注意：mute=0 是合法档位，不能 truthy 判断
    const wasMute = bgmLevel === 'mute';
    bgmLevel = lv;
    setBGMVolume(bgmVolOf());
    // 静音即暂停 BGM（省资源），解除静音在对局中则续播
    const nowMute = lv === 'mute';
    if (nowMute && !wasMute) { if (bgm.playing) { stopBGM(); bgmLevel = lv; bgm.__resume = true; } }
    if (!nowMute && wasMute && bgm.__resume) { bgm.__resume = false; startBGM(); }
  }
  function cycleSfxLevel() { const i = LEVEL_SEQ.indexOf(sfxLevel); setSfxLevel(LEVEL_SEQ[(i + 1) % 4]); return sfxLevel; }
  function cycleBgmLevel() { const i = LEVEL_SEQ.indexOf(bgmLevel); setBgmLevel(LEVEL_SEQ[(i + 1) % 4]); return bgmLevel; }

  function ensure() {
    if (!ctx) {
      const AC = (typeof globalThis !== 'undefined' ? globalThis : window).AudioContext;
      if (!AC) return null;
      ctx = new AC();
      // 主链：master → 压限器 → 输出（压限提冲击，多层叠加不爆音）
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20; comp.knee.value = 8;
      comp.ratio.value = 7; comp.attack.value = 0.003; comp.release.value = 0.25;
      comp.connect(ctx.destination);
      master = ctx.createGain();
      master.gain.value = LEVELS[sfxLevel];
      master.connect(comp);
      const len = Math.floor(ctx.sampleRate * 1.2);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /* ───────────── 合成原语 ───────────── */
  function tone(o) {
    const t0 = o.t0, dur = o.dur, vol = o.vol;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(o.f1, 1), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + (o.atk || 0.006));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(o.out || master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  function noise(o) {
    const t0 = o.t0, dur = o.dur, vol = o.vol;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = o.type || 'lowpass';
    flt.Q.value = o.q || 1;
    flt.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) flt.frequency.exponentialRampToValueAtTime(Math.max(o.f1, 10), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt).connect(g).connect(o.out || master);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }
  // 失真总线（炸裂感的来源）：tanh 软削波
  function distBus(t0, wet) {
    const n = 1024, curve = new Float32Array(n), k = 3.2;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve;
    const g = ctx.createGain();
    g.gain.value = wet;
    shaper.connect(g).connect(master);
    return shaper;
  }
  // 回声总线
  function echoBus(time, fb, wet) {
    const delay = ctx.createDelay(1);
    delay.delayTime.value = time;
    const f = ctx.createGain(); f.gain.value = fb;
    const w = ctx.createGain(); w.gain.value = wet;
    delay.connect(f).connect(delay);
    delay.connect(w).connect(master);
    return delay;
  }
  // 瞬态炸点：极短高通噪声（打击感的第一毫秒）
  function crack(t0, vol) {
    noise({ t0, dur: 0.02, vol, type: 'highpass', f0: 3800 });
  }

  /* ───────────── 战斗音效（炸裂版）───────────── */
  // 发炮 ×3
  function cannonA(t) { // 闷雷重炮：瞬态炸点 + 下潜低频 + 失真轰体 + 滚雷长尾
    const bus = distBus(t, 0.75);
    crack(t, 0.5);
    tone({ type: 'sine', f0: 150, f1: 27, t0: t, dur: 1.0, vol: 0.8 });
    tone({ type: 'triangle', f0: 100, f1: 33, t0: t, dur: 0.7, vol: 0.62, out: bus });
    noise({ t0: t, dur: 0.55, vol: 0.55, f0: 550, f1: 70 });
    tone({ type: 'sine', f0: 46, f1: 22, t0: t + 0.05, dur: 0.9, vol: 0.5 });
    // 滚雷回响长尾
    noise({ t0: t + 0.4, dur: 0.5, vol: 0.22, f0: 240, f1: 60 });
    tone({ type: 'sine', f0: 60, f1: 26, t0: t + 0.42, dur: 0.6, vol: 0.3 });
    noise({ t0: t + 0.85, dur: 0.45, vol: 0.14, f0: 180, f1: 50 });
  }
  function cannonB(t) { // 裂空炮：高频撕裂 + 双层炸响
    const bus = distBus(t, 0.85);
    crack(t, 0.65);
    noise({ t0: t, dur: 0.05, vol: 0.6, type: 'bandpass', f0: 3200, q: 0.7 });
    tone({ type: 'square', f0: 185, f1: 48, t0: t + 0.005, dur: 0.32, vol: 0.5, out: bus });
    noise({ t0: t + 0.015, dur: 0.35, vol: 0.5, f0: 900, f1: 110, out: bus });
    tone({ type: 'sine', f0: 120, f1: 28, t0: t + 0.01, dur: 0.5, vol: 0.75 });
  }
  function cannonC(t) { // 舰炮齐射回响：双发齐轰 + 长回声
    const bus = distBus(t, 0.8);
    const echo = echoBus(0.21, 0.42, 0.4);
    crack(t, 0.6);
    for (const dt of [0, 0.11]) {
      tone({ type: 'sine', f0: 140 - dt * 200, f1: 26, t0: t + dt, dur: 0.6, vol: 0.72 });
      tone({ type: 'triangle', f0: 105, f1: 34, t0: t + dt, dur: 0.45, vol: 0.55, out: bus });
      noise({ t0: t + dt, dur: 0.32, vol: 0.5, f0: 520, f1: 75, out: echo });
    }
  }

  // 命中 ×3
  function hitA(t) { // 弹药引爆：大爆 + 殉爆链 + 碎片雨 + 火焰低鸣长尾
    const bus = distBus(t, 0.85);
    crack(t, 0.6);
    noise({ t0: t, dur: 0.85, vol: 0.62, f0: 1300, f1: 80, out: bus });
    tone({ type: 'sine', f0: 135, f1: 24, t0: t, dur: 0.8, vol: 0.8 });
    // 殉爆链
    noise({ t0: t + 0.22, dur: 0.55, vol: 0.48, f0: 1000, f1: 75, out: bus });
    tone({ type: 'triangle', f0: 100, f1: 28, t0: t + 0.22, dur: 0.45, vol: 0.5 });
    noise({ t0: t + 0.5, dur: 0.4, vol: 0.3, f0: 700, f1: 65, out: bus });
    tone({ type: 'sine', f0: 70, f1: 24, t0: t + 0.5, dur: 0.55, vol: 0.35 });
    // 碎片雨（拉长到 ~0.9s）
    for (let i = 0; i < 10; i++)
      noise({ t0: t + 0.08 + i * 0.08 + Math.random() * 0.04, dur: 0.05, vol: 0.2,
              type: 'bandpass', f0: 1500 + Math.random() * 1100, q: 2.5 });
    // 火焰低鸣长尾
    noise({ t0: t + 0.7, dur: 0.6, vol: 0.16, f0: 320, f1: 55 });
  }
  function hitB(t) { // 装甲崩碎：金属尖啸 + 失真撞击 + 撕裂
    const bus = distBus(t, 0.9);
    crack(t, 0.65);
    tone({ type: 'square', f0: 640, f1: 610, t0: t, dur: 0.14, vol: 0.3, out: bus });
    tone({ type: 'square', f0: 962, f1: 900, t0: t + 0.005, dur: 0.18, vol: 0.22, out: bus });
    tone({ type: 'sawtooth', f0: 330, f1: 70, t0: t, dur: 0.3, vol: 0.4, out: bus });
    tone({ type: 'sine', f0: 125, f1: 28, t0: t, dur: 0.48, vol: 0.75 });
    noise({ t0: t, dur: 0.42, vol: 0.5, f0: 1000, f1: 110, out: bus });
  }
  function hitC(t) { // 龙骨断裂：连环木裂 + 巨轰 + 低频余震
    const bus = distBus(t, 0.8);
    crack(t, 0.55);
    for (let i = 0; i < 7; i++)
      noise({ t0: t + i * 0.026, dur: 0.05, vol: 0.36,
              type: 'bandpass', f0: 1050 + i * 300 + Math.random() * 250, q: 3 });
    tone({ type: 'triangle', f0: 118, f1: 30, t0: t + 0.02, dur: 0.55, vol: 0.72, out: bus });
    tone({ type: 'sine', f0: 70, f1: 24, t0: t + 0.05, dur: 0.6, vol: 0.6 });
    noise({ t0: t + 0.08, dur: 0.45, vol: 0.42, f0: 650, f1: 85 });
  }

  // 未命中 ×3（炸裂版：水声也厚重）
  function missA(t) { // 劈浪重溅
    noise({ t0: t, dur: 0.16, vol: 0.42, type: 'bandpass', f0: 1800, q: 0.8 });
    noise({ t0: t + 0.03, dur: 0.26, vol: 0.28, f0: 950, f1: 280 });
    tone({ type: 'sine', f0: 850, f1: 300, t0: t + 0.02, dur: 0.18, vol: 0.16 });
    tone({ type: 'sine', f0: 120, f1: 60, t0: t, dur: 0.2, vol: 0.3 });
  }
  function missB(t) { // 炮弹深潜：重入水 + 深水闷响
    tone({ type: 'sine', f0: 310, f1: 55, t0: t, dur: 0.26, vol: 0.55 });
    tone({ type: 'sine', f0: 95, f1: 40, t0: t + 0.02, dur: 0.3, vol: 0.4 });
    noise({ t0: t, dur: 0.28, vol: 0.4, f0: 620, f1: 130 });
    noise({ t0: t + 0.05, dur: 0.15, vol: 0.2, type: 'bandpass', f0: 1600, q: 1 });
  }
  function missC(t) { // 深海水花：大溅 + 气泡长串上浮 + 深水余波
    noise({ t0: t, dur: 0.28, vol: 0.4, type: 'bandpass', f0: 1700, q: 0.9 });
    noise({ t0: t + 0.02, dur: 0.35, vol: 0.26, f0: 700, f1: 180 });
    tone({ type: 'sine', f0: 220, f1: 70, t0: t, dur: 0.35, vol: 0.42 });
    tone({ type: 'sine', f0: 90, f1: 45, t0: t + 0.06, dur: 0.45, vol: 0.28 });
    // 气泡长串（~1.1s）
    for (let i = 0; i < 12; i++)
      tone({ type: 'sine', f0: 280 + i * 62 + Math.random() * 40, f1: 620 + i * 100,
             t0: t + 0.08 + i * 0.085, dur: 0.06, vol: 0.13 });
    // 深水余波 + 迟到小泡
    noise({ t0: t + 0.75, dur: 0.5, vol: 0.14, f0: 420, f1: 90 });
    for (let i = 0; i < 4; i++)
      tone({ type: 'sine', f0: 240 + i * 70, f1: 500 + i * 90,
             t0: t + 1.05 + i * 0.1, dur: 0.05, vol: 0.09 });
  }

  // 击沉（固定）：失真号角送葬 + 连环闷雷
  function sunkA(t) {
    const bus = distBus(t, 0.7);
    tone({ type: 'sawtooth', f0: 142, f1: 80, t0: t, dur: 0.95, vol: 0.34, out: bus });
    tone({ type: 'sawtooth', f0: 95, f1: 54, t0: t + 0.12, dur: 0.9, vol: 0.3, out: bus });
    tone({ type: 'sine', f0: 60, f1: 26, t0: t, dur: 0.9, vol: 0.5 });
    noise({ t0: t, dur: 0.75, vol: 0.38, f0: 400, f1: 65, out: bus });
    noise({ t0: t + 0.55, dur: 0.55, vol: 0.28, f0: 280, f1: 55 });
    // 下沉咕噜
    for (let i = 0; i < 5; i++)
      tone({ type: 'sine', f0: 160 - i * 18, f1: 60, t0: t + 0.6 + i * 0.12, dur: 0.1, vol: 0.14 });
  }

  const SFX = {
    cannon: { A: cannonA, B: cannonB, C: cannonC },
    hit:    { A: hitA,    B: hitB,    C: hitC },
    miss:   { A: missA,   B: missB,   C: missC },
    sunk:   { A: sunkA },
  };

  /* ───── 素材文件播放（CC0 真实录音，主通道；合成音为兜底）─────
     选定：发炮 cannon_02 / 命中 bang_01 / 未中 splash_04（OpenGameArt CC0）
     高爆导弹 2×2 齐爆：bang_03（同批 CC0 变奏，比命中更沉）+ 增益放大（见 FILE_BOOST） */
  const AUDIO_DIR = 'audio/';
  const FILE_SFX = {
    cannon: 'cannon_02.ogg',
    hit:    'bang_01.ogg',
    miss:   'splash_04.ogg',
    sunk:   'bang_01.ogg', // 击沉：真实爆炸 + 号角叠加
    strike: 'bang_03.ogg', // 高爆导弹齐爆
    radar:  'radar/sonar_ping_spiceman.mp3', // 雷达扫描：声呐 ping（OGA Spiceman CC0）
    blip:   'radar/beep-07.wav',              // 发现信号：清脆蜂鸣（OGA remaxim CC0）
  };
  // 放大播放（HTMLAudio 音量上限 1，超过 1 必须走 WebAudio 增益链）
  const FILE_BOOST = { strike: 1.9 };
  const bufCache = {}; // 文件名 → 解码后的 AudioBuffer（boost 播放用）
  const fileCache = {};   // type → HTMLAudioElement（可复播）
  let fileAvailable = null; // null=未探测 / true / false

  function probeFiles() {
    if (fileAvailable !== null) return Promise.resolve(fileAvailable);
    // 不用 fetch HEAD：file:// 协议下浏览器禁用 fetch，会误判素材缺失而回退合成音。
    // 改用 Audio 元件加载探测——http:// 与 file:// 直开页面都适用。
    return new Promise(resolve => {
      const a = new Audio(AUDIO_DIR + FILE_SFX.cannon);
      let settled = false;
      const done = (ok) => { if (settled) return; settled = true; fileAvailable = ok; resolve(ok); };
      a.addEventListener('canplaythrough', () => done(true), { once: true });
      a.addEventListener('error', () => done(false), { once: true });
      setTimeout(() => done(a.readyState >= 2), 1200); // 兜底：拿到数据即视为可用
      a.preload = 'auto';
      a.load();
    });
  }  function playFile(type) {
    let a = fileCache[type];
    if (!a) {
      a = new Audio(AUDIO_DIR + FILE_SFX[type]);
      fileCache[type] = a;
    }
    a.volume = Math.min(1, (type === 'miss' ? 0.8 : 1) * LEVELS[sfxLevel]);
    a.currentTime = 0;
    a.play().catch(err => {
      // 自动播放策略拒绝（NotAllowedError）不应永久禁用文件通道——
      // 游戏内所有 play 都源自用户手势，此处失败多为首帧竞态，重试一次
      if (err && err.name === 'NotAllowedError') {
        setTimeout(() => a.play().catch(() => {}), 120);
      }
    });
  }

  // 放大播放：BufferSource → 增益 → tanh 软削波 → master（master 已含音效挡位，出口有压限器）。
  // 软削波让放大后的峰值饱和而非硬削，爆炸的"冲"感正好；fetch/解码失败退回普通音量播放
  function playFileBoosted(type) {
    const file = FILE_SFX[type], boost = FILE_BOOST[type] || 1;
    const run = () => {
      const src = ctx.createBufferSource();
      src.buffer = bufCache[file];
      const g = ctx.createGain();
      g.gain.value = boost;
      const n = 512, curve = new Float32Array(n), k = 2.6;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = Math.tanh(k * x) / Math.tanh(k);
      }
      const shaper = ctx.createWaveShaper();
      shaper.curve = curve;
      src.connect(g).connect(shaper).connect(master);
      src.start();
    };
    if (bufCache[file]) { run(); return; }
    fetch(AUDIO_DIR + file)
      .then(r => r.arrayBuffer())
      .then(ab => ctx.decodeAudioData(ab))
      .then(buf => { bufCache[file] = buf; run(); })
      .catch(() => playFile(type)); // file:// 直开页面 fetch 被禁 → 退回普通音量
  }

  function play(type, variant) {
    if (!ensure()) return;
    if (FILE_SFX[type]) {
      if (fileAvailable === true) {
        if (FILE_BOOST[type]) playFileBoosted(type); // 大型音：WebAudio 放大链
        else playFile(type);
        if (type === 'sunk') sunkA(ctx.currentTime + 0.08); // 击沉：爆炸实录 + 号角送葬叠加
        return;
      }
      if (fileAvailable === null) {
        // 首次：同步播合成音打底（零延迟），后台探测；探测成功后下一发起切文件音
        const fn0 = SFX[type] && SFX[type][variant || 'A'];
        if (fn0) fn0(ctx.currentTime + 0.01);
        probeFiles().then(ok => { if (!ok) fileAvailable = false; });
        return;
      }
    }
    const fn = SFX[type] && SFX[type][variant || 'A'];
    if (fn) fn(ctx.currentTime + 0.01);
  }

  /* ───────────── 背景音乐 ─────────────
     ① 外部音频插槽：调用方传入 url（默认探测同目录 bgm.mp3），存在则 <audio> 循环播放；
       适合接入自行取得授权的音乐文件（版权由使用者负责）。
     ② 合成 BGM：原创海盗风 6/8 号角舞曲·热血版（鼓组 + 铜管质感主奏 + 提速）。
       原创旋律，与任何既有影视配乐无关。 */
  const NOTE = { E3: 164.8, G3: 196, A3: 220, B3: 246.9, C4: 261.6, D4: 293.7,
    E4: 329.6, F4: 349.2, G4: 392, Gs4: 415.3, A4: 440, B4: 493.9,
    C5: 523.3, D5: 587.3, E5: 659.3, F5: 698.5, G5: 784, A5: 880 };
  const PROG = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'E'];
  const MEL = [
    ['A4', null, 'C5', 'E5', null, 'C5'],
    ['A4', null, 'C5', 'F5', null, 'C5'],
    ['G4', null, 'C5', 'E5', null, 'C5'],
    ['B4', null, 'D5', 'G4', null, 'B4'],
    ['A4', null, 'C5', 'E5', 'A5', null],
    ['C5', null, 'A4', 'F4', null, 'A4'],
    ['E5', null, 'D5', 'C5', null, 'D5'],
    ['B4', 'Gs4', 'E4', null, 'E4', null],
  ];
  const CHORD = {
    Am: ['A3', 'C4', 'E4'], F: ['F4', 'A4', 'C5'], C: ['G3', 'C4', 'E4'],
    G: ['G3', 'B3', 'D4'], E: ['E3', 'Gs4', 'B4'],
  };
  const BASS = { Am: 'A3', F: 'F4', C: 'C4', G: 'G3', E: 'E3' };
  const EIGHTH = 0.15, BAR = EIGHTH * 6, BARS = MEL.length;

  function accordion(freq, t0, dur, vol) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.018);
    g.gain.setValueAtTime(vol, t0 + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    lp.connect(g).connect(bgm.gain);
    for (const det of [-5, 5]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(lp);
      o.start(t0); o.stop(t0 + dur + 0.05);
    }
  }
  // 铜管质感主奏：锯齿 + 八度叠置 + 轻失真
  function brass(freq, t0, dur, vol) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
    g.gain.setValueAtTime(vol, t0 + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    lp.connect(g).connect(bgm.gain);
    for (const [mult, v, det] of [[1, 1, -6], [1, 0.8, 6], [2, 0.3, 0]]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq * mult;
      o.detune.value = det;
      const og = ctx.createGain(); og.gain.value = v;
      o.connect(og).connect(lp);
      o.start(t0); o.stop(t0 + dur + 0.05);
    }
  }
  function drumKick(t0) {
    tone({ type: 'sine', f0: 135, f1: 36, t0, dur: 0.2, vol: 0.5, out: bgm.gain });
  }
  function drumSnare(t0) {
    noise({ t0, dur: 0.13, vol: 0.2, type: 'bandpass', f0: 1900, q: 0.8, out: bgm.gain });
  }
  function bassNote(freq, t0, dur) {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq / 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(bgm.gain);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  function scheduleLoop(t0) {
    for (let bar = 0; bar < BARS; bar++) {
      const tb = t0 + bar * BAR;
      const ch = PROG[bar];
      bassNote(NOTE[BASS[ch]], tb, EIGHTH * 2.2);
      bassNote(NOTE[BASS[ch]] * 1.5, tb + EIGHTH * 3, EIGHTH * 2.2);
      for (const n of CHORD[ch]) accordion(NOTE[n], tb, EIGHTH * 1.7, 0.055);
      for (const n of CHORD[ch]) accordion(NOTE[n], tb + EIGHTH * 3, EIGHTH * 1.7, 0.05);
      // 鼓组：1/4 拍踢鼓，3/6 拍轻军鼓（6/8 海员律动）
      drumKick(tb); drumKick(tb + EIGHTH * 3);
      drumSnare(tb + EIGHTH * 2); drumSnare(tb + EIGHTH * 5);
      for (let e = 0; e < 6; e++) {
        const n = MEL[bar][e];
        if (!n) continue;
        brass(NOTE[n], tb + e * EIGHTH, EIGHTH * 0.92, e % 3 === 0 ? 0.135 : 0.105);
      }
    }
    return t0 + BARS * BAR;
  }

  /* 定稿 BGM：Pirate Adventure（OGA CC0）0–20s 区间 + 首尾 1.2s 淡化无缝循环。
     优先级：外部 bgm.mp3 插槽 → 本区间循环 → 合成曲兜底 */
  const BGM_FILE = 'audio/bgm/pirate_adventure.wav';
  const BGM_RANGE = { from: 0, to: 20, fade: 1.2 };
  let bgmBuffer = undefined; // undefined=未加载 / false=不可用 / AudioBuffer
  let bgmStartAt = 0;        // 区间循环的起始时刻（换挡重排包络用）
  let bgmSource = null, bgmGain = null; // 区间循环的节点（stop/换挡用）

  async function loadBgmBuffer() {
    if (bgmBuffer !== undefined) return bgmBuffer;
    try {
      // fetch（http）失败时回退 XHR——file:// 协议下 fetch 被浏览器禁用，
      // 而 XHR 以 file:// 起源请求同目录文件在主流浏览器中仍可拿到 arrayBuffer
      let ab;
      try {
        const r = await fetch(BGM_FILE);
        if (!r.ok) throw new Error('http ' + r.status);
        ab = await r.arrayBuffer();
      } catch (e) {
        ab = await new Promise((res, rej) => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', BGM_FILE);
          xhr.responseType = 'arraybuffer';
          xhr.onload = () => xhr.status === 0 || xhr.status === 200 ? res(xhr.response) : rej(new Error('xhr ' + xhr.status));
          xhr.onerror = () => rej(new Error('xhr err'));
          xhr.send();
        });
      }
      bgmBuffer = await ctx.decodeAudioData(ab);
    } catch (e) { bgmBuffer = false; }
    return bgmBuffer;
  }

  function playRangeBgm() {
    const g = ctx.createGain();
    g.gain.value = bgmVol;
    g.connect(master);
    const s = ctx.createBufferSource();
    s.buffer = bgmBuffer;
    s.loop = true;
    s.loopStart = BGM_RANGE.from;
    s.loopEnd = BGM_RANGE.to;
    const loopLen = BGM_RANGE.to - BGM_RANGE.from;
    const fi = Math.min(BGM_RANGE.fade, loopLen / 3), fo = Math.min(BGM_RANGE.fade, loopLen / 3);
    // 增益包络：循环内首尾淡化（预排 60 个循环 ≈ 20 分钟，足够整局）
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    for (let i = 0; i < 60; i++) {
      const t = now + i * loopLen;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(bgmVol, t + fi);
      g.gain.setValueAtTime(bgmVol, t + loopLen - fo);
      g.gain.linearRampToValueAtTime(0.0001, t + loopLen);
    }
    s.connect(g);
    s.start(0, BGM_RANGE.from);
    bgmStartAt = ctx.currentTime;
    bgmSource = s; bgmGain = g;
    bgm.playing = true;
  }

  async function startBGM(url) {
    if (!ensure() || bgm.playing) return;
    // ① 外部文件插槽：直接尝试播放（fetch 探测在 file:// 协议下不可用）
    const u = url !== undefined ? url : 'bgm.mp3';
    if (u) {
      try {
        const a = new Audio(u);
        a.loop = true;
        a.volume = bgmVol;
        await a.play(); // 文件不存在/不可播 → reject → 走区间循环/合成
        extAudio = a;
        bgm.playing = true;
        return;
      } catch (e) { /* 无外部文件或无法播放 */ }
    }
    // ② 定稿区间循环（Pirate Adventure 0–20s 淡化无缝）
    if (await loadBgmBuffer()) { playRangeBgm(); return; }
    // ②' XHR 也不可用（个别浏览器 file:// 全禁 XHR）：<audio> 播整曲兜底
    try {
      const a = new Audio(BGM_FILE);
      a.loop = true;
      a.volume = bgmVol;
      await a.play();
      extAudio = a; // 复用外部通道（stop/音量联动已覆盖）
      bgm.playing = true;
      return;
    } catch (e) { /* 落到合成曲 */ }
    // ③ 合成 BGM 兜底
    bgm.playing = true;
    bgm.gain = ctx.createGain();
    bgm.gain.gain.value = bgmVol;
    bgm.gain.connect(master);
    let next = ctx.currentTime + 0.08;
    const tick = () => {
      if (!bgm.playing) return;
      next = scheduleLoop(next);
      bgm.timer = setTimeout(tick, (next - ctx.currentTime - 0.3) * 1000);
    };
    tick();
  }
  function stopBGM() {
    bgm.playing = false;
    clearTimeout(bgm.timer);
    if (extAudio) {
      extAudio.pause();
      if (extURL && extAudio.src.startsWith('blob:')) URL.revokeObjectURL(extAudio.src);
      extAudio = null;
      return;
    }
    if (bgmSource) { // 区间循环 BGM：淡出后断开
      try { bgmSource.stop(ctx.currentTime + 0.4); } catch (e) {}
      if (bgmGain) {
        const g = bgmGain, t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        setTimeout(() => { try { g.disconnect(); } catch (e) {} }, 500);
      }
      bgmSource = null; bgmGain = null;
      return;
    }
    if (bgm.gain) {
      const g = bgm.gain, t = ctx.currentTime;
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      setTimeout(() => g.disconnect(), 500);
      bgm.gain = null;
    }
  }
  function setBGMVolume(v) {
    bgmVol = Math.max(0, Math.min(1, v));
    if (bgm.gain) bgm.gain.gain.value = bgmVol;
    if (extAudio) extAudio.volume = bgmVol;
    if (bgmGain) { // 区间循环 BGM：重排包络（峰值=新音量）
      const g = bgmGain, t = ctx.currentTime;
      const loopLen = BGM_RANGE.to - BGM_RANGE.from;
      const fi = Math.min(BGM_RANGE.fade, loopLen / 3), fo = Math.min(BGM_RANGE.fade, loopLen / 3);
      g.gain.cancelScheduledValues(t);
      const phase = ((t - bgmStartAt) % loopLen + loopLen) % loopLen; // 当前在循环内的位置
      const cur = phase < fi ? bgmVol * (phase / fi)
                : phase > loopLen - fo ? bgmVol * ((loopLen - phase) / fo)
                : bgmVol;
      g.gain.setValueAtTime(cur, t);
      for (let i = 0; i < 60; i++) {
        const tt = t + i * loopLen;
        g.gain.setValueAtTime(0.0001, tt);
        g.gain.linearRampToValueAtTime(bgmVol, tt + fi);
        g.gain.setValueAtTime(bgmVol, tt + loopLen - fo);
        g.gain.linearRampToValueAtTime(0.0001, tt + loopLen);
      }
    }
  }  // 试听页：直接播放用户选择的本地文件（版权由使用者自行负责）
  function playLocalBGM(file) {
    if (!ensure()) return;
    stopBGM();
    extAudio = new Audio(URL.createObjectURL(file));
    extAudio.loop = true;
    extAudio.volume = bgmVol;
    extURL = null;
    extAudio.play().then(() => { bgm.playing = true; }).catch(() => {});
  }

  return {
    play, startBGM, stopBGM, setBGMVolume, playLocalBGM,
    bgmPlaying: () => bgm.playing,
    /* 三挡音量（低→中→高→静音循环），默认中 */
    setSfxLevel, setBgmLevel, cycleSfxLevel, cycleBgmLevel,
    getSfxLevel: () => sfxLevel, getBgmLevel: () => bgmLevel,
    LEVEL_ICON, LEVEL_SEQ,
    get ctx() { return ctx; },
  };
});
