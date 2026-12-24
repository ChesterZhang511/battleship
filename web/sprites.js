/*!
 * 海战大乱斗 · 船舶贴图（SVG 单一来源，与 preview.html 定稿一致）
 * 摆船 / 舰队状态栏 / 终局亮船 / 布阵幽灵预览 全部从这里取图。
 * 浏览器: <script src="sprites.js"></script> → window.Sprites
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sprites = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SHIPS = {
    carrier: { name: '航母', size: 5, w: 250, body: `
      <rect x="5" y="9" width="240" height="32" rx="16" fill="#7E9BC1" stroke="#17304F" stroke-width="3"/>
      <rect x="15" y="16" width="192" height="18" rx="8" fill="#A5BFD9"/>
      <line x1="28" y1="25" x2="192" y2="25" stroke="#FFFFFF" stroke-width="3" stroke-dasharray="10 8" stroke-linecap="round"/>
      <rect x="212" y="17" width="22" height="16" rx="4" fill="#5C7A9A" stroke="#17304F" stroke-width="3"/>
      <circle cx="223" cy="25" r="3" fill="#FFE9A0" stroke="#17304F" stroke-width="2"/>
      <circle cx="40" cy="37" r="2.2" fill="#FFFFFF"/><circle cx="72" cy="37" r="2.2" fill="#FFFFFF"/>
      <circle cx="104" cy="37" r="2.2" fill="#FFFFFF"/><circle cx="136" cy="37" r="2.2" fill="#FFFFFF"/>` },
    cruiser: { name: '巡洋舰', size: 3, w: 150, body: `
      <rect x="5" y="12" width="140" height="26" rx="13" fill="#E76F51" stroke="#17304F" stroke-width="3"/>
      <rect x="16" y="17" width="118" height="16" rx="8" fill="#F0997F"/>
      <rect x="0" y="19.5" width="20" height="4" rx="2" fill="#17304F"/>
      <rect x="0" y="26.5" width="20" height="4" rx="2" fill="#17304F"/>
      <rect x="14" y="15" width="28" height="20" rx="6" fill="#C0563B" stroke="#17304F" stroke-width="3"/>
      <circle cx="28" cy="21" r="2.5" fill="#FFE9A0"/>
      <rect x="46" y="8" width="26" height="22" rx="5" fill="#F4A583" stroke="#17304F" stroke-width="3"/>
      <rect x="52" y="12" width="14" height="6" rx="2" fill="#FFF3C4"/>
      <line x1="59" y1="8" x2="59" y2="2" stroke="#17304F" stroke-width="2.5" stroke-linecap="round"/>
      <rect x="80" y="12" width="11" height="14" rx="3" fill="#C0563B" stroke="#17304F" stroke-width="2.5"/>
      <rect x="96" y="12" width="11" height="14" rx="3" fill="#C0563B" stroke="#17304F" stroke-width="2.5"/>
      <rect x="114" y="15" width="26" height="18" rx="4" fill="#F0997F" stroke="#17304F" stroke-width="2.5"/>
      <circle cx="127" cy="21" r="2.5" fill="#FFF3C4"/>
      <circle cx="52" cy="36.5" r="2" fill="#FFFFFF"/><circle cx="66" cy="36.5" r="2" fill="#FFFFFF"/>
      <circle cx="80" cy="36.5" r="2" fill="#FFFFFF"/><circle cx="94" cy="36.5" r="2" fill="#FFFFFF"/>` },
    destroyer: { name: '驱逐舰', size: 3, w: 150, body: `
      <path d="M6 25 L22 14 H130 Q144 14 144 25 Q144 36 130 36 H22 Z" fill="#2EA8A6" stroke="#17304F" stroke-width="3" stroke-linejoin="round"/>
      <rect x="24" y="19" width="104" height="12" rx="6" fill="#5CC6C4"/>
      <rect x="2" y="23" width="18" height="3.5" rx="1.75" fill="#17304F"/>
      <circle cx="30" cy="24.5" r="6" fill="#1F8785" stroke="#17304F" stroke-width="2.5"/>
      <path d="M66 24 L70 11 L80 11 L76 24 Z" fill="#1F8785" stroke="#17304F" stroke-width="2.5" stroke-linejoin="round"/>
      <line x1="73" y1="11" x2="73" y2="7" stroke="#17304F" stroke-width="2" stroke-linecap="round"/>
      <line x1="100" y1="19" x2="100" y2="8" stroke="#17304F" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="100" cy="7.5" r="2.2" fill="#17304F"/>
      <rect x="118" y="20" width="7" height="7" rx="1.5" fill="#1F8785" stroke="#17304F" stroke-width="2"/>
      <rect x="128" y="20" width="7" height="7" rx="1.5" fill="#1F8785" stroke="#17304F" stroke-width="2"/>
      <circle cx="60" cy="32" r="2" fill="#FFFFFF"/><circle cx="76" cy="32" r="2" fill="#FFFFFF"/><circle cx="92" cy="32" r="2" fill="#FFFFFF"/>` },
    escort: { name: '护卫艇', size: 2, w: 100, body: `
      <rect x="6" y="14" width="88" height="22" rx="11" fill="#F4B942" stroke="#17304F" stroke-width="3"/>
      <rect x="16" y="19" width="68" height="12" rx="6" fill="#FFD36B"/>
      <rect x="1" y="23" width="15" height="3.5" rx="1.75" fill="#17304F"/>
      <circle cx="26" cy="24.5" r="5.5" fill="#E09E2C" stroke="#17304F" stroke-width="2.5"/>
      <rect x="38" y="12" width="22" height="18" rx="4" fill="#FDF9EC" stroke="#17304F" stroke-width="2.5"/>
      <rect x="42" y="16" width="6" height="5" rx="1" fill="#17304F"/>
      <rect x="50" y="16" width="6" height="5" rx="1" fill="#17304F"/>
      <line x1="72" y1="14" x2="72" y2="4" stroke="#17304F" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M72 4 l10 3.5 l-10 3.5 Z" fill="#F4B942" stroke="#17304F" stroke-width="1.5"/>
      <circle cx="46" cy="32.5" r="2" fill="#FFFFFF"/><circle cx="60" cy="32.5" r="2" fill="#FFFFFF"/>` },
    torpedo: { name: '鱼雷艇', size: 2, w: 100, body: `
      <path d="M6 25 L26 13 H86 Q96 13 96 25 Q96 37 86 37 H26 Z" fill="#9B7EDE" stroke="#17304F" stroke-width="3" stroke-linejoin="round"/>
      <rect x="0" y="17" width="30" height="6" rx="3" fill="#6B4FB0" stroke="#17304F" stroke-width="2.5"/>
      <rect x="0" y="26" width="30" height="6" rx="3" fill="#6B4FB0" stroke="#17304F" stroke-width="2.5"/>
      <rect x="44" y="16" width="16" height="12" rx="3" fill="#B9A3EC" stroke="#17304F" stroke-width="2.5"/>
      <circle cx="52" cy="22" r="2.5" fill="#FFFFFF"/>
      <line x1="88" y1="13" x2="88" y2="4" stroke="#17304F" stroke-width="2" stroke-linecap="round"/>
      <path d="M88 4 l8 3 l-8 3 Z" fill="#9B7EDE" stroke="#17304F" stroke-width="1.2"/>` }
  };

  // 完整 svg。style 直接写入 <svg style="...">，例如 'width:100%;height:100%;'
  function svg(key, style) {
    const s = SHIPS[key];
    return `<svg viewBox="0 0 ${s.w} 50" preserveAspectRatio="xMidYMid meet" style="${style}">${s.body}</svg>`;
  }

  // 舰队状态栏用迷你图（高 24px，宽按比例）
  function chipSVG(key) {
    const s = SHIPS[key];
    return svg(key, `height:24px;width:${Math.round(26 * s.w / 50)}px;display:block;`);
  }

  // 竖版迷你图（对局侧栏用）：船头朝上，窄高条 —— viewBox 旋转 90° 而非 CSS transform，
  // 布局盒天然窄，不给 flex 留宽缝
  function chipSVGV(key) {
    const s = SHIPS[key];
    const wpx = 32; // 视觉宽（原船高 50 → 32px）
    const hpx = Math.round(wpx * s.w / 50); // 视觉高 = 原船长按比例
    return `<svg viewBox="0 0 50 ${s.w}" preserveAspectRatio="xMidYMid meet" `
      + `style="width:${wpx}px;height:${hpx}px;display:block">`
      + `<g transform="translate(50,0) rotate(90)">${s.body}</g></svg>`;
  }

  /* ───── 爆炸贴图（透明底：命中标记专用，可压在船体上方透出船） ───── */
  // 锯齿火舌多边形：n 个外尖 + n 个内凹，jitter 数组给每个顶点固定偏移（手绘感、每次渲染一致）
  function burstPolygon(cx, cy, n, rOut, rIn, jitter) {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const ang = (Math.PI * i) / n - Math.PI / 2;
      const r = (i % 2 === 0 ? rOut : rIn) + jitter[i % jitter.length];
      pts.push((cx + r * Math.cos(ang)).toFixed(1) + ',' + (cy + r * Math.sin(ang)).toFixed(1));
    }
    return pts.join(' ');
  }

  // 卡通爆炸：橙色火舌外焰（描边）+ 黄色内焰 + 白热核心 + 四溅火花，画布外全透明
  // opts.soft: 各层 fill-opacity 分层半透明（我方海域用——三层叠完后仍能透出船体，
  //   容器级 opacity 做不到这一点：叠层处有效不透明度会趋近 1）
  function explosionSVG(style, opts) {
    const op = (v) => (opts && opts.soft ? ` fill-opacity="${v}"` : '');
    const outer = burstPolygon(25, 25, 9, 22, 11.5, [0, 1.8, -1.2, 2.2, 0, -1.6, 1.2, 0.6, -0.8]);
    const inner = burstPolygon(25, 25, 9, 14, 6.5, [0.8, -1, 1.4, 0, -0.8, 1, -1.2, 0.4, 0]);
    return `<svg viewBox="0 0 50 50" preserveAspectRatio="xMidYMid meet" style="${style}">`
      + `<polygon points="${outer}" fill="#FF7A3C"${op('.38')} stroke="#17304F" stroke-width="2" stroke-linejoin="round"/>`
      + `<polygon points="${inner}" fill="#FFD93D"${op('.55')}/>`
      + `<circle cx="25" cy="25" r="6" fill="#FFF3C4"${op('.92')}/>`
      + `<circle cx="21.5" cy="21.5" r="2" fill="#fff"${op('.9')}/>`
      + `<g fill="#FFD93D"${op('.85')} stroke="#17304F" stroke-width="1">`
      + `<circle cx="41.5" cy="9" r="1.6"/><circle cx="9.5" cy="14" r="1.4"/>`
      + `<circle cx="12" cy="41" r="1.6"/><circle cx="42" cy="39" r="1.3"/></g>`
      + `</svg>`;
  }

  /* ───── 道具图标 ───── */
  // 侦察标记：瞄准镜（双环 + 十字准星 + 红点），透明底
  function scoutIconSVG() {
    return `<svg viewBox="0 0 50 50" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block">`
      + `<circle cx="25" cy="25" r="20" fill="#BDE8FF" fill-opacity=".35" stroke="#17304F" stroke-width="3"/>`
      + `<circle cx="25" cy="25" r="12.5" fill="none" stroke="#17304F" stroke-width="3"/>`
      + `<line x1="25" y1="2" x2="25" y2="12" stroke="#17304F" stroke-width="3" stroke-linecap="round"/>`
      + `<line x1="25" y1="38" x2="25" y2="48" stroke="#17304F" stroke-width="3" stroke-linecap="round"/>`
      + `<line x1="2" y1="25" x2="12" y2="25" stroke="#17304F" stroke-width="3" stroke-linecap="round"/>`
      + `<line x1="38" y1="25" x2="48" y2="25" stroke="#17304F" stroke-width="3" stroke-linecap="round"/>`
      + `<circle cx="25" cy="25" r="4" fill="#E14B4B" stroke="#17304F" stroke-width="2"/>`
      + `</svg>`;
  }

  // 高爆导弹：强力导弹弹体 + 尾焰 + 弹翼，透明底
  function strikeIconSVG() {
    return `<svg viewBox="0 0 50 50" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block">`
      + `<path d="M25 3 Q34 12 34 24 L34 34 Q34 40 30 43 L20 43 Q16 40 16 34 L16 24 Q16 12 25 3 Z" fill="#5C7A9A" stroke="#17304F" stroke-width="3" stroke-linejoin="round"/>`
      + `<path d="M25 6 Q31 13 31 23 L19 23 Q19 13 25 6 Z" fill="#A5BFD9"/>`
      + `<circle cx="25" cy="29" r="5" fill="#E14B4B" stroke="#17304F" stroke-width="2.5"/>`
      + `<path d="M16 30 L6 40 L16 40 Z" fill="#46617F" stroke="#17304F" stroke-width="2.5" stroke-linejoin="round"/>`
      + `<path d="M34 30 L44 40 L34 40 Z" fill="#46617F" stroke="#17304F" stroke-width="2.5" stroke-linejoin="round"/>`
      + `<path d="M20 43 Q25 50 30 43 Z" fill="#FF7A3C"/>`
      + `<path d="M23 46 Q25 50 27 46 Z" fill="#FFD93D"/>`
      + `</svg>`;
  }

  /* ───── 雷达站（代码绘制：大锅天线 + 支架底座，描边卡通风）─────
     结构：.rt-dish（锅面，升起时 CSS 旋转扫描）。flagColor：阵营旗 */
  function radarTruckSVG(flagColor) {
    const INKC = '#17304F';
    return `<svg viewBox="0 0 160 130" preserveAspectRatio="xMidYMid meet" style="width:100%;height:auto;display:block">`
      // 底座
      + `<ellipse cx="66" cy="112" rx="44" ry="12" fill="#93A7BC" stroke="${INKC}" stroke-width="3"/>`
      + `<rect x="44" y="86" width="44" height="22" rx="6" fill="#7E9BC1" stroke="${INKC}" stroke-width="3"/>`
      + `<line x1="52" y1="92" x2="52" y2="104" stroke="${INKC}" stroke-width="2"/>`
      + `<line x1="66" y1="92" x2="66" y2="104" stroke="${INKC}" stroke-width="2"/>`
      + `<line x1="80" y1="92" x2="80" y2="104" stroke="${INKC}" stroke-width="2"/>`
      // 支架塔
      + `<path d="M58 86 L62 56 L70 56 L74 86 Z" fill="#46617F" stroke="${INKC}" stroke-width="3" stroke-linejoin="round"/>`
      // 阵营旗（底座右）
      + `<line x1="108" y1="108" x2="108" y2="86" stroke="${INKC}" stroke-width="2.5"/>`
      + `<path d="M108 86 l14 5 l-14 5 Z" fill="${flagColor}" stroke="${INKC}" stroke-width="1.5"/>`
      // 大锅天线（旋转组）
      + `<g class="rt-dish">`
      + `<g transform="translate(66,38)">`
      + `<ellipse cx="0" cy="0" rx="34" ry="23" fill="#A5BFD9" stroke="${INKC}" stroke-width="3"/>`
      + `<ellipse cx="0" cy="0" rx="34" ry="23" fill="none" stroke="#7E9BC1" stroke-width="2"/>`
      + `<line x1="-29" y1="0" x2="29" y2="0" stroke="#7E9BC1" stroke-width="2"/>`
      + `<line x1="0" y1="-18" x2="0" y2="18" stroke="#7E9BC1" stroke-width="2"/>`
      + `<line x1="-17" y1="-15" x2="17" y2="15" stroke="#7E9BC1" stroke-width="1.5"/>`
      + `<line x1="-17" y1="15" x2="17" y2="-15" stroke="#7E9BC1" stroke-width="1.5"/>`
      + `<circle cx="0" cy="0" r="5" fill="${INKC}"/>`
      + `</g></g>`
      + `</svg>`;
  }

  /* ───── 炮台（定稿：B 舰炮双联塔）─────
     base 静止底座 + .th-head 可旋转头部（炮管指向右 = 0°，JS 将 transform-origin 设于 TURRET_PIVOT）
     .th-pivot / .th-muzzle 为隐形标记点：旋转中心与炮口的屏幕坐标由 DOM rect 读取
     flagColor：阵营旗颜色（我方黄 / 敌方红） */
  const TURRET_PIVOT = [66, 61];
  function turretSVG(flagColor) {
    const flag = `<g><line x1="64" y1="37" x2="64" y2="17" stroke="#17304F" stroke-width="3"/>`
      + `<path d="M64 17 l16 5 l-16 5 Z" fill="${flagColor}" stroke="#17304F" stroke-width="2"/></g>`;
    return `<svg viewBox="0 0 160 110" preserveAspectRatio="xMidYMid meet" style="width:100%;height:auto;display:block">`
      + `<rect x="20" y="82" width="92" height="16" rx="8" fill="#93A7BC" stroke="#17304F" stroke-width="3"/>`
      + `<circle cx="36" cy="90" r="2.2" fill="#17304F"/><circle cx="66" cy="90" r="2.2" fill="#17304F"/><circle cx="96" cy="90" r="2.2" fill="#17304F"/>`
      + `<g class="th-head">${flag}`
      + `<rect x="90" y="50" width="58" height="8" rx="4" fill="#46617F" stroke="#17304F" stroke-width="2.5"/>`
      + `<rect x="90" y="63" width="58" height="8" rx="4" fill="#46617F" stroke="#17304F" stroke-width="2.5"/>`
      + `<rect x="138" y="47" width="8" height="14" rx="2" fill="#17304F"/>`
      + `<rect x="138" y="60" width="8" height="14" rx="2" fill="#17304F"/>`
      + `<rect x="38" y="44" width="60" height="34" rx="10" fill="#5C7A9A" stroke="#17304F" stroke-width="3"/>`
      + `<rect x="52" y="37" width="26" height="11" rx="4" fill="#46617F" stroke="#17304F" stroke-width="3"/>`
      + `<circle cx="50" cy="58" r="3" fill="#A5BFD9"/><circle cx="50" cy="68" r="3" fill="#A5BFD9"/>`
      + `<path d="M44 71 q26 7 48 0" fill="none" stroke="#46617F" stroke-width="2.5"/>`
      + `<circle class="th-muzzle" cx="142" cy="61" r="1.5" fill="none"/></g>`
      + `<circle class="th-pivot" cx="${TURRET_PIVOT[0]}" cy="${TURRET_PIVOT[1]}" r="1.5" fill="none"/>`
      + `</svg>`;
  }

  return { SHIPS, svg, chipSVG, chipSVGV, explosionSVG, turretSVG, TURRET_PIVOT, scoutIconSVG, strikeIconSVG, radarTruckSVG };
});
