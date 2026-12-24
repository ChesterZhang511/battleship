# ⚓ 海战大乱斗

卡通风格海战网页游戏：9×9 海域、5 艘战舰、一回合一发、全歼对方舰队获胜。

纯前端零依赖（无需打包工具），对战服务用 Python **标准库**实现（裸 asyncio WebSocket + 静态托管，零第三方包）。

## 🎮 三种玩法

| 模式 | 入口 | 说明 |
|---|---|---|
| 单机人机 | 双击 `web/index.html` | 最强 AI：全盘概率密度推算 + 沉船锁定 + 会用道具 |
| 局域网 1v1 | `海战大乱斗.exe` 或 `start-pvp.bat` | 房主起服务，把链接发给朋友，浏览器/手机直接加入 |
| Android APK | `docs/APK-PLAN.md` | Capacitor 壳，打包流程见文档 |

> exe 不入 git（13MB 二进制）：它是 `launcher.py` 经 PyInstaller 打包的产物，重打包命令见 `docs/STRUCTURE.md`。
> `runtime/` 也不入库：第三方便携 Python（Windows embeddable），供 `start-pvp.bat` 在无 Python 的机器上兜底。

## 🚀 运行

```bash
# 单机 PvE：任何现代浏览器直接打开
web/index.html

# 局域网 1v1（房主机）：任选其一
海战大乱斗.exe        # 原生桌面窗口（自带运行时，零安装）
start-pvp.bat         # 兜底：优先 runtime\python.exe，其次系统 Python
python server.py      # 有 Python 的机器直接跑，服务在 8080 端口
```

克隆后如果要构建 APK：`npm install && npx cap sync`（重建 `android/app/src/main/assets/web`），再进 `android/` 跑 Gradle。

## 🧪 测试

浏览器打开 `tests/tests.html`：48 项规则引擎 / AI / 道具单测，含各档 AI 各 100 局对战统计，零依赖。

## 📁 结构

详见 [docs/STRUCTURE.md](docs/STRUCTURE.md)（文件联动要点 + 版本号规则）与 [docs/DESIGN.md](docs/DESIGN.md)（规则 / 贴图映射 / 动效定稿）。

```
web/        游戏本体（engine / ai / sprites / sound / net / game + CC0 音画素材）
tests/      浏览器单测
docs/       设计文档 / APK 方案 / 待办
android/    Capacitor Android 工程
server.py   1v1 对战服务（纯标准库）
launcher.py 桌面启动器（exe 的源码）
```

## 🎨 素材版权

音效 / BGM / 部分贴图来自 [OpenGameArt](https://opengameart.org) 与 Kenney 的 **CC0** 公共领域资源，来源记录在 `web/audio/radar/LICENSE.txt` 与 `docs/DESIGN.md`。
