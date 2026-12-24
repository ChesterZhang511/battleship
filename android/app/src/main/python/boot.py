# -*- coding: utf-8 -*-
"""APK 内的 Python 启动器：server.py 与 web/ 由 Java 侧解包到 filesDir 后，从这里原样拉起。

server.py 保持零改动：ROOT = <server.py 所在目录>/web → filesDir/web（解包布局已保证）；
端口走 sys.argv[1]；asyncio.run 在非主线程可用。
"""
import sys


def main(files_dir):
    sys.path.insert(0, files_dir)
    sys.argv = ["server.py", "8080"]
    import server
    server.main()
