# 海战大乱斗 · 项目结构

> 更新：2026-12-06（清理后：78 文件 → 32 文件，只保留在用资源）

```
battleship/
├── 海战大乱斗.exe          # ★ 主入口（双击即用）：起服务 → 健康检查 → 原生桌面窗口加载游戏（PyWebview/WebView2，PyInstaller 单文件自带 Python）
├── launcher.py            # ↑ exe 的源码（改后用 PyInstaller 重打包：python -m PyInstaller --onefile --console
│                          #   --name 海战大乱斗 --icon <ico> --distpath . --workpath build --specpath build --collect-all webview launcher.py；
│                          #   --browser 参数可退回「默认浏览器」模式）
├── server.py              # 对战服务（纯标准库：asyncio 裸 socket 实现 WebSocket + 静态托管 web/，端口 8080；无任何第三方包）
├── start-pvp.bat          # 备用启动（杀软误报 exe 时的兜底）：优先 runtime\python.exe → 系统 py/python
├── runtime/               # 备用便携 Python 3.11（Windows embeddable）——配合 start-pvp.bat 使用
├── preview.html           # 素材预览页（双击打开；船舶/爆炸/道具贴图直接加载 web/sprites.js，与游戏同源）
├── docs/                  # 文档
│   ├── DESIGN.md          #   设计文档（规则/调色板/贴图映射/动效/音效 定稿）
│   ├── TODO.md            #   待办（含 PvP bug 记录与平板当房主调研）
│   └── STRUCTURE.md       #   本文件
├── tests/
│   ├── tests.html         # 单元测试入口（浏览器打开跑，48 项）
│   └── suite.js           # 测试用例（含各档 AI 各 100 局统计）
└── web/                   # 前端（server.py 静态托管的根，index.html 为入口）
    ├── index.html         # 游戏页面（版本号 ?v= 都在这，清理缓存靠它）
    ├── engine.js          # 规则引擎 v15：棋盘/舰队/receiveShot/pickScoutCell（带 3×3 区域过滤）/rollItems
    ├── ai.js              # AI v15：密度推算 + 追击 + AI 用道具（导弹/侦察）
    ├── sprites.js         # 贴图 v15：五艘船/爆炸/道具图标/炮塔/雷达车（SVG 单一来源）
    ├── sound.js           # 声音 v16：文件音效通道 + WebAudio 放大 + BGM 循环 + 音量四挡
    ├── net.js             # 网络 v7：WebSocket 传输 + 断线重连 + 请求-响应配对
    ├── game.js            # 游戏控制 v48：状态机/布阵/对局/PvP 消息/道具/炮击动效
    ├── style.css          # 全部样式 v32（含触屏硬化/PWA 适配/特效层）
    ├── manifest.webmanifest  # PWA 清单（standalone，图标 192/512/maskable）
    ├── img/
    │   ├── icon-192.png / icon-512.png / icon-maskable-512.png / apple-touch-icon.png  # PWA 图标
    │   ├── fireball_frames.png       # 炮弹飞行雪碧图（style.css 引用）
    │   ├── missile_ammo_h.png        # 导弹弹体（game.js 引用，飞行时逐帧转向）
    │   └── turret_launcher.png / turret_launcher_empty.png  # 导弹发射器（发射后切空弹版）
    └── audio/                        # CC0 真实录音（OpenGameArt；来源见 sound.js 注释与 radar/LICENSE.txt）
        ├── cannon_02.ogg             # 发炮
        ├── bang_01.ogg               # 命中 / 击沉
        ├── bang_03.ogg               # 高爆导弹 2×2 齐爆（播放时增益放大）
        ├── splash_04.ogg             # 未中水花
        ├── radar/
        │   ├── sonar_ping_spiceman.mp3  # 侦察扫描 ping
        │   ├── beep-07.wav              # 扫描发现信号 blip
        │   └── LICENSE.txt               # 候选与在用音效来源记录
        └── bgm/pirate_adventure.wav     # BGM（0–20s 区间无缝循环，见 sound.js）
```

## 文件联动要点

- **改贴图**：只改 `web/sprites.js`（preview.html 与游戏共用它，改一处两边生效）→ bump `index.html` 里 `sprites.js?v=`
- **改规则**：`engine.js`（单测覆盖：tests/tests.html，48 项）→ bump engine 版本
- **改音效**：`sound.js` 的 `FILE_SFX` 表 → 音频文件放 `web/audio/`（CC0，来源写进注释或 LICENSE.txt）
- **版本号**：所有 `?v=` 集中在 `web/index.html`；平板/浏览器强刷（Ctrl+F5）才生效

## 运行环境

- **单机 PvE**：双击 `web/index.html` 即玩——零依赖，任何现代浏览器（含平板）
- **局域网 PvP（房主机）**：双击 **`海战大乱斗.exe`**——自动完成：起服务 → 健康检查（/api/room-state 200 才继续）→ **原生桌面窗口**加载游戏首页；关窗即停服；服务已在跑时重复双击只开窗口，不会起第二份
  （exe 自带 Python 运行时 + WebView2 内核，目标机零安装零联网；WebView2 缺失时 exe 自动退回浏览器模式，或用备用路径：双击 `start-pvp.bat`）
- **加入方**：只需要浏览器，打开房主给的 `http://IP:8080/`
- **发给别人的完整包** = 整个 `battleship/` 文件夹（约 45MB，含 exe 自带运行时 + 备用 runtime/），解压双击即用
- **跨平台**：exe 仅 Windows；Linux/macOS 房主可 `python3 server.py`（同为纯标准库）
- **重打包 exe**（改了 launcher.py 或 server.py 后）：见 STRUCTURE 顶部 launcher.py 注释里的 PyInstaller 命令

## 已清理（2026-12-06）

- `_mushroom_eval/`：蘑菇云方案评估素材（方案已回滚）
- 根目录决策用预览页 ×7（audio/bgm/sfx/mushroom/turret 系）+ `web/missile|radar-sfx-preview.html` ×2：音效与炮塔均已定稿整合
- `web/img/` 未选用候选 ×27：Kenney 炮塔/发射器备选、sprite 裁剪、火球帧探索稿
- `web/audio/` 未选用候选 ×39：bang/cannon/splash 备选、radar 备选、missile 候选包、bgm 备选曲
- `server.log`：运行日志
