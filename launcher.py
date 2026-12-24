#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""海战大乱斗 · 桌面启动器（打包为 exe 的源码，路线 A：PyWebview 原生窗口壳）

双击一次完成三件事：
  [1/3] 启动对战服务（复用同一份 server.py：Room/WS/静态托管，零第三方包）
  [2/3] 健康检查——轮询 /api/room-state 直到 200 才继续（服务没起绝不弹空窗口）
  [3/3] 开原生桌面窗口（PyWebview/WebView2 内核，无浏览器地址栏）加载游戏首页
端口已被占用（重复双击/已有实例）时直接跳到第 3 步，不重复起服务。
窗口保持开着 = 服务持续运行；关闭窗口即停止服务。
命令行：launcher.py --browser  可跳过原生窗口退回「默认浏览器」模式（WebView2 缺失时的兜底）。
"""
import asyncio
import os
import sys
import threading
import time
import urllib.request

PORT = 8080
BASE = f"http://127.0.0.1:{PORT}"
URL = f"{BASE}/"  # 打开首页（人机/1v1 由玩家自选；需要自动建房时手工带 ?host=1）
BROWSER_MODE = "--browser" in sys.argv


def safe_print(s):
    """Windows GBK 控制台编不了 ⚓✅ 等字符会 UnicodeEncodeError——降级成 ? 保命；
    flush=True：重定向/管道场景下也实时可见"""
    try:
        print(s, flush=True)
    except UnicodeEncodeError:
        print(s.encode("ascii", "replace").decode(), flush=True)


def service_alive():
    """/api/room-state 能 200 = 有服务在跑（且是本服务的健康信号）"""
    try:
        with urllib.request.urlopen(f"{BASE}/api/room-state", timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False


def open_browser():
    # 浏览器兜底模式：os.startfile 用系统默认浏览器（Windows）；其他平台退回 webbrowser
    if hasattr(os, "startfile"):
        try:
            os.startfile(URL)
            return
        except Exception:
            pass
    import webbrowser
    webbrowser.open(URL)


def open_window():
    """原生桌面窗口：WebView2 内核加载首页；关窗即返回（= 停服）。
    WebView2 运行时缺失等异常时返回 False（调用方退回浏览器模式）"""
    try:
        import webview
    except Exception as e:
        safe_print(f"[!] 原生窗口组件加载失败（{e}），退回浏览器模式")
        return False
    try:
        window = webview.create_window("海战大乱斗", URL, width=1280, height=832, min_size=(780, 560))
        # 调试用悬浮刷新按钮：WebView2 无浏览器自带刷新——每次页面加载完注入一枚
        # 可拖动的 ↻ 圆钮（点按=刷新，拖动=挪位置避开遮挡；仅存在于 exe 窗口，
        # 浏览器访问看不到它），F5/Ctrl+R 快捷键兜底
        window.events.loaded += lambda: window.evaluate_js(REFRESH_JS)
        webview.start()  # 阻塞至窗口关闭
        return True
    except Exception as e:
        safe_print(f"[!] 原生窗口打开失败（{e}），退回浏览器模式")
        return False


REFRESH_JS = """
(function () {
  if (window.__dbgRefresh) return;
  window.__dbgRefresh = true;
  var b = document.createElement('div');
  b.textContent = '\\u21bb';
  b.title = '\\u5237\\u65b0\\u9875\\u9762\\uff08\\u8c03\\u8bd5\\uff09\\uff1a\\u62d6\\u52a8\\u53ef\\u632a\\u4f4d\\u7f6e';
  b.style.cssText = 'position:fixed;z-index:99999;top:8px;right:8px;width:32px;height:32px;'
    + 'border-radius:50%;background:rgba(23,48,79,.5);color:#fff;font-size:19px;line-height:30px;'
    + 'text-align:center;cursor:pointer;user-select:none;border:2px solid rgba(255,255,255,.45);'
    + 'touch-action:none';
  var drag = { on: false, x: 0, y: 0, moved: false };
  b.addEventListener('pointerdown', function (e) {
    drag.on = true; drag.moved = false; drag.x = e.clientX; drag.y = e.clientY;
    try { b.setPointerCapture(e.pointerId); } catch (err) {}
  });
  b.addEventListener('pointermove', function (e) {
    if (!drag.on) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    var r = b.getBoundingClientRect();
    b.style.left = (r.left + dx) + 'px';
    b.style.top = (r.top + dy) + 'px';
    b.style.right = 'auto';
    drag.x = e.clientX; drag.y = e.clientY;
  });
  b.addEventListener('pointerup', function () {
    if (drag.on && !drag.moved) location.reload();
    drag.on = false;
  });
  document.body.appendChild(b);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) {
      e.preventDefault(); location.reload();
    }
  });
})();
"""


def _wait_ready(timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if service_alive():
            return True
        time.sleep(0.25)
    return False


def main():
    if service_alive():
        safe_print(f"[i] 检测到服务已在运行（端口 {PORT}），跳过启动，直接打开游戏。")
    else:
        safe_print("[1/3] 正在启动对战服务……")
        import server  # 打包时与 launcher 同捆，运行目录即 exe 所在目录

        threading.Thread(target=lambda: asyncio.run(server.server()), daemon=True).start()
        if not _wait_ready(10):
            safe_print("[X] 服务健康检查超时，启动失败。请截图本窗口内容求助。")
            try:
                input("按回车键退出……")
            except Exception:
                pass
            return
        safe_print("[2/3] 服务健康检查通过 ✓（/api/room-state 200）")
    safe_print("[3/3] 正在打开游戏界面……")

    if BROWSER_MODE:
        open_browser()
        safe_print("")
        safe_print("======================================================")
        safe_print(f"  游戏已就绪（浏览器模式）： {BASE}/")
        safe_print("  联机：把「邀请链接」发给同一 WiFi 的朋友即可")
        safe_print("  本窗口保持开着 = 服务持续运行；关闭窗口 = 停止服务")
        safe_print("======================================================")
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            safe_print("服务已停止。")
        return

    # 原生窗口模式（路线 A）：webview.start() 阻塞至窗口关闭——
    # 主线程随窗口退出，守护线程里的服务自然停止（关窗即停服）
    windowed = open_window()
    if windowed:
        safe_print("窗口已关闭，服务停止。")
    else:
        # WebView2 不可用：退回浏览器 + 保活循环
        open_browser()
        safe_print(f"游戏已在浏览器打开： {BASE}/ （WebView2 不可用，已切换浏览器模式）")
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            safe_print("服务已停止。")


if __name__ == "__main__":
    main()
