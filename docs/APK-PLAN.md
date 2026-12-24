# APK 化方案 A · 落地记录（2026-12-10 完成构建）

> 目标：pad 当房主的局域网对战 APK。**已产出首个可安装 APK**，待真机验收。
> APK：`android/app/build/outputs/apk/debug/app-debug.apk`（46.9MB，debug 签名，可直接侧载）

## 0. 最终事实（修正此前探测误判）

- **dl.google.com 在 Gradle JVM 内可达**（Git Bash curl 的 000 是探测端 DNS/IPv6 假象）
  → SDK 部件完全由 AGP 许可通过后**自动补装**：platform-35、build-tools 34.0.0 均为官方真货，
    无需任何手工拼装（Sable android.jar 备份在 `D:\Android\downloads\android-35-sable-backup.jar`，已用不上）
- buildPython = 本机 Python 3.11.9；Chaquopy 17.2.0 要求 minSdk≥24、AGP≥7.3（javap 反汇编实锤）

## 1. 版本组合（已验证可构建）

| 件 | 版本 | 备注 |
|---|---|---|
| Capacitor | 7.6.11（npmmirror 安装） | 模板要求 Java 21（VERSION_21） |
| AGP / Gradle | 8.7.2 / 8.11.1 | wrapper 走腾讯镜像，Maven 走阿里云 + repo1 |
| Chaquopy | 17.2.0（MIT 免费） | target python 3.11，双 ABI：arm64-v8a + armeabi-v7a |
| JDK | Temurin 21.0.13（清华镜像） | `D:\Android\jdk21\temurin-21` |

## 2. 架构（未变）

- WebView 加载 `http://127.0.0.1:8080/?host=1`（capacitor.config `server.url` + cleartext）
- MainActivity（Java）：解包 assets（web/ + server.py）→ filesDir → Chaquopy 起 Python
  跑 `boot.main()` → 轮询端口 ≤20s → `super.load()` 建 WebView；返回键=退后台（服务不断）；
  KEEP_SCREEN_ON；崩溃日志落 `files/crash.txt`
- **server.py 零改动**（ROOT 按 `__file__` 推导 / 端口走 argv / asyncio.run 任意线程）
- 资产同步：Gradle Copy 任务 `web/`→`assets/web`、`server.py`→`assets/server`（单一源在项目根）

## 3. 构建环境备忘

- `android/local.properties`：`sdk.dir=D:/Android/Sdk`（**必须正斜杠**——printf 反斜杠转义翻车一次）
- `variables.gradle`：minSdk 23→24（Chaquopy 要求）
- 首次构建已完成的依赖缓存：Gradle 发行包（腾讯）、AGP/androidx（阿里云）、Chaquopy runtime/targets（repo1 直连）
- 构建命令（Git Bash）：
  `cd android && JAVA_HOME="D:\\Android\\jdk21\\temurin-21" ./gradlew assembleDebug`

## 4. 本机冒烟（已通过）

模拟 pad 解包布局（`%TEMP%\bs-files` = server.py + web/）→ 同版本 Python 3.11 跑 boot 链路：
`GET /`=200 · `api/info`=正确 JSON 含局域网 IP · BGM wav=audio/wav 10.9MB · banner 显示邀请 URL。
未验证项（只有真机能验）：Chaquopy 运行时在安卓上的启动、WebView 时序、pad 硬件行为。

## 5. 真机验收清单（下一步）

1. APK 拷进 pad 安装（未知来源侧载）→ 启动 → 应短暂闪屏后进入开局页
2. PvE：人机对战完整一局（炮击动效/音效/BGM/结算）
3. PvP：pad 上「🏠 创建对局」→ 复制邀请链接 → 同一 Wi-Fi 下手机浏览器打开链接加入
   → 双方布阵 → 完整一局（掷硬币先后手 / 命中反馈 / 击沉结算 / 再来一局）
4. 断线重连：对局中 pad 开飞行模式 10s 再恢复 → 应续战不判负
5. 返回键：对局中按返回 → 退后台；再打开 → 画面恢复
6. 若启动失败：`/data/data/com.haizhan.lan/files/crash.txt`（需 pad 文件管理器能进，或开 USB 调试用 adb 拉）

## 6. 后续增强（v1 之后）

- release 签名版 APK（自签 keystore，正式分发）
- 前台 Service + 通知（防后台被杀）
- 启动图标（现为 Capacitor 默认图）、二维码邀请、热点模式实测
- 后续改游戏：只改 `web/`（或 `server.py`）→ `cd android && ./gradlew assembleDebug` 重打包即可
