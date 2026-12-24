#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""海战大乱斗 · 1v1 局域网对战服务（方案 C·标准库版：asyncio 裸 socket 实现 HTTP + WebSocket）

依赖：无（纯 Python 标准库，3.8+）    用法：python server.py [端口]（默认 8080）
或：  双击 start-pvp.bat（优先用 runtime/ 内置便携 Python——目标机连 Python 都不用装）

架构（v3 传输层：去 aiohttp，真零依赖）：
  - 静态托管 ./web 与 WebSocket 同端口同源
  - WebSocket 为最小 RFC6455 实现：握手（SHA1 ACCEPT）+ 帧编解码（客户端掩码剥离 /
    续帧累积 / ping-pong / close），服务端每 20s ping 保活
    —— 本项目只用短文本 JSON、客户端固定为浏览器，用法面极窄，实现保持最小
  - 房间 Room 逻辑与 v2 完全一致：配对（前两个 join）/ 掷硬币 / ready 合并 / rematch
    合并 / 离开通知 / 断线 15s 宽容（同 pid 重连续战，积压补投）/ session-lost
  - 连接注册表按多人形状搭：pid → Player（含 conn），房间为 players 列表；
    将来多人混战 = 多房间/N 连接的增量演进
"""
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import socket
import sys
from urllib.parse import urlparse, unquote

# web/ 目录定位：PyInstaller 打包成 exe 后 __file__ 在临时解包目录，须以 exe 所在目录为根
if getattr(sys, "frozen", False):
    ROOT = os.path.join(os.path.dirname(os.path.abspath(sys.executable)), "web")
else:
    ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
RECONNECT_GRACE = 15  # 对局中断线的宽容等待秒数（重连续战窗口）
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"  # RFC6455 握手魔串
WS_HEARTBEAT = 20   # 服务端 ping 间隔（秒）
WS_DEAD_AFTER = 60  # 超过该秒数无任何入站数据（含 pong）即判死连接


class Player:
    def __init__(self, pid):
        self.id = pid
        self.ws = None            # 当前活跃 Conn（重连即换新）
        self.queue = []            # 离线期间积压的消息（重连后补投）


class Conn:
    """一条 WS 连接的裸流封装：给 Room 提供 send_str/closed（与 v2 aiohttp WS 同形状）"""

    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.closed = False
        self.last_recv = asyncio.get_running_loop().time()

    async def send_str(self, s):
        if self.closed:
            return
        self.writer.write(ws_text(s))
        await self.writer.drain()

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.writer.close()
        except Exception:
            pass


class Room:
    """单房（1v1）；多人化 = 把这层抽成 rooms 列表。锁用 asyncio 单线程事件循环天然免除。"""

    def __init__(self):
        self.players = []          # [Player, Player] 房内在座玩家
        self.all = {}               # pid → Player 长期注册表（重连复用，防"耳聋"）
        self.ready = set()         # 已点「开战」的 pid
        self.rematch = set()       # 已点「再来一局」的 pid
        self.in_game = False       # 掷硬币开局后置位；断线重连窗口只在此时有效
        self.disconnect_timer = None

    # ---------- 工具 ----------
    def other(self, pid):
        for p in self.players:
            if p.id != pid:
                return p
        return None

    def push(self, p, obj):
        """投递：在线直发 WS；离线积压队列（重连后 drain）"""
        if p.ws is not None and not p.ws.closed:
            asyncio.get_running_loop().create_task(p.ws.send_str(json.dumps(obj, ensure_ascii=False)))
        else:
            p.queue.append(obj)

    def broadcast(self, obj):
        for p in self.players:
            self.push(p, obj)

    # ---------- 房间生命周期 ----------
    def join(self, pid, ws):
        p = self.all.get(pid)
        if p is None:
            p = Player(pid)
            self.all[pid] = p
        # 重连：在座玩家的 WS 换新（取消判负计时，补投积压）。
        # 注意判定条件是「p 在 players 里」——新建的 Player 不在，走首次进房分支
        if p in self.players:
            p.ws = ws
            if self.disconnect_timer:
                self.disconnect_timer.cancel()
                self.disconnect_timer = None
            self.push(p, {"type": "reconnected"})
            for m in p.queue:
                asyncio.get_running_loop().create_task(ws.send_str(json.dumps(m, ensure_ascii=False)))
            p.queue = []
            return {"status": "ok", "paired": len(self.players) == 2, "resumed": True}
        # 首次进房
        if len(self.players) >= 2:
            return {"status": "full"}
        p.ws = ws
        self.players.append(p)
        # 取消上一局的断线宽容计时——人回来了（或新局配对），旧窗口不该再触发清房
        if self.disconnect_timer:
            self.disconnect_timer.cancel()
            self.disconnect_timer = None
        paired = len(self.players) == 2
        if paired:
            self.broadcast({"type": "paired"})
            # 不 clear ready——P1 可能在 P2 加入前就点了「开战」，就绪状态保留
        # in_game：服务端记录的房间对局中标志。客户端用它判定「房间在对局而我没有
        # 对局态」（页面 reload 重生）→ 发 session-lost 让双方回布阵（布阵不可跨页恢复）
        return {"status": "ok", "paired": paired, "resumed": False, "in_game": self.in_game}

    def leave(self, pid, explicit):
        """离座（WS 断开或显式 bye）。对局中：给对方发离开通知 + 开 15s 重连窗口；
        布阵期：直接清房（v1 语义：配对前的离开即散伙）"""
        p = self.all.get(pid)
        if p not in self.players:
            return
        self.players.remove(p)
        if p.ws:
            p.ws = None
        self.ready.discard(pid)
        self.rematch.discard(pid)
        if explicit or not self.in_game:
            # 显式离开 / 布阵期离开：先通知对方再散伙（不通知会让对方永远停在等待开局）。
            # 对局中的显式 bye（当前 UI 几乎不可达，防御）给 opponent-gone 定论；否则布阵语义
            op = self.other(pid)
            if op:
                self.push(op, {"type": "opponent-gone" if (explicit and self.in_game) else "opponent-left"})
            self.clear_room()
            return
        # 对局中断线：宽容等待重连
        op = self.players[0] if self.players else None
        if op:
            self.push(op, {"type": "opponent-left"})
            if self.disconnect_timer:
                self.disconnect_timer.cancel()
            async def _timeout():
                await asyncio.sleep(RECONNECT_GRACE)
                # 到期复查：双方都已在座（断线方窗口内重连、或已开新局）→ 不动；
                # 只有真等不到人时才判负清房——通知在座方获胜（游戏层弹结算）
                if len(self.players) == 2:
                    return
                op_ws = op.ws
                self.clear_room()
                if op_ws is not None and not op_ws.closed:
                    try:
                        await op_ws.send_str(json.dumps({"type": "opponent-gone"}))
                    except Exception:
                        pass
            self.disconnect_timer = asyncio.get_running_loop().create_task(_timeout())

    def clear_room(self):
        # 清房前通知所有在座者（有活连接的）——绝不静默踢人：
        # 客户端收到后退出等待态并提示，不会永远挂在"等待玩家进入"封面上
        for p in self.players:
            if p.ws is not None and not p.ws.closed:
                try:
                    asyncio.get_running_loop().create_task(
                        p.ws.send_str(json.dumps({"type": "room-cleared"})))
                except Exception:
                    pass
        for p in self.players:
            p.ws = None
        self.players = []
        self.ready = set()
        self.rematch = set()
        self.in_game = False
        if self.disconnect_timer:
            self.disconnect_timer.cancel()
            self.disconnect_timer = None

    # ---------- 消息处理 ----------
    async def handle(self, pid, msg):
        t = msg.get("type")
        if t == "join":
            return self.join(pid, msg.get("ws"))  # ws 由 handler 层注入
        if t == "bye":  # 显式离开（返回主页/布阵页返回）
            self.leave(pid, explicit=True)
            return None
        if t == "session-lost":  # 重连方页面重生（对局内存态丢失）：双方回布阵重开
            self.broadcast({"type": "session-lost"})
            self.ready = set()
            self.rematch = set()
            self.in_game = False
            return None
        if t == "ready":
            self.ready.add(pid)
            if len(self.players) == 2 and len(self.ready) == 2:
                self.in_game = True
                first = random.choice(self.players).id  # 先手掷硬币
                self.broadcast({"type": "start", "first": first})
                self.ready = set()
            return None
        if t == "rematch":
            self.rematch.add(pid)
            op = self.other(pid)
            if op:
                self.push(op, {"type": "rematch-offer"})
            if len(self.players) == 2 and len(self.rematch) == 2:
                self.broadcast({"type": "restart"})
                self.rematch = set()
                self.ready = set()
                self.in_game = False  # 回布阵重走就绪/掷硬币
            return None
        # 其余（shot/shot-result/scout/scout-result/reveal/reveal-result/resign）：原样转发对手
        op = self.other(pid)
        if op:
            self.push(op, msg)
        return None


ROOM = Room()


# ═══════════ WebSocket 最小 RFC6455 实现 ═══════════

def ws_frame(opcode, payload=b""):
    """服务端→客户端帧：服务器帧不加掩码（RFC6455 §5.1）"""
    b1 = 0x80 | opcode  # FIN + opcode
    n = len(payload)
    if n < 126:
        head = bytes([b1, n])
    elif n <= 0xFFFF:
        head = bytes([b1, 126]) + n.to_bytes(2, "big")
    else:
        head = bytes([b1, 127]) + n.to_bytes(8, "big")
    return head + payload


def ws_text(s):
    return ws_frame(0x1, s.encode("utf-8"))


async def ws_read_exact(reader, n):
    data = await reader.readexactly(n)
    return data


async def ws_pump(conn, on_text):
    """读帧循环：文本帧（含续帧累积）→ on_text；ping→pong；pong→刷新心跳；close→收尾。
    连接断开（EOF/出错/close 帧）时自然返回。"""
    buf = b""
    while True:
        try:
            b1b2 = await ws_read_exact(conn.reader, 2)
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            return
        b1, b2 = b1b2[0], b1b2[1]
        fin = b1 & 0x80
        opcode = b1 & 0x0F
        masked = b2 & 0x80
        n = b2 & 0x7F
        try:
            if n == 126:
                n = int.from_bytes(await ws_read_exact(conn.reader, 2), "big")
            elif n == 127:
                n = int.from_bytes(await ws_read_exact(conn.reader, 8), "big")
            mask = await ws_read_exact(conn.reader, 4) if masked else None
            payload = await ws_read_exact(conn.reader, n) if n else b""
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            return
        if masked and payload:
            payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
        conn.last_recv = asyncio.get_running_loop().time()
        if opcode == 0x9:                      # ping → pong（浏览器自动 pong 我们的 ping）
            conn.writer.write(ws_frame(0xA, payload))
            continue
        if opcode == 0xA:                      # pong：仅心跳
            continue
        if opcode == 0x8:                      # close：回握手 close 后收尾
            try:
                conn.writer.write(ws_frame(0x8, payload[:2]))
                await conn.writer.drain()
            except Exception:
                pass
            conn.close()
            return
        if opcode == 0x1:                      # 文本帧（新消息起点）
            buf = payload
        elif opcode == 0x0:                    # 续帧
            buf += payload
        else:                                  # 二进制帧等：本项目用不到，忽略
            continue
        if not fin:                            # 未到分片末尾，继续累积
            continue
        try:
            text = buf.decode("utf-8")
        except UnicodeDecodeError:
            buf = b""
            continue
        buf = b""
        await on_text(text)


async def ws_session(reader, writer, headers):
    """/api/ws：握手已完成，进入 WS 会话（消息分发 + 心跳 + 断开离座）"""
    conn = Conn(reader, writer)
    remote = None

    async def on_text(text):
        nonlocal remote
        try:
            msg = json.loads(text)
        except ValueError:
            return
        if not isinstance(msg, dict):
            return
        t = msg.get("type")
        if t == "join":
            # 注入当前 conn 再入房（重连=复用 Player 换 conn）
            remote_pid = msg.get("id") or remote or ""
            result = ROOM.join(remote_pid, conn)
            remote = remote_pid
            await conn.send_str(json.dumps({"type": "join-result", **result}, ensure_ascii=False))
            return
        if remote is None:
            return  # 未入房的消息丢弃
        result = await ROOM.handle(remote, msg)
        if result is not None:
            await conn.send_str(json.dumps(result, ensure_ascii=False))

    async def heartbeat():
        # 每 20s ping；60s 无任何入站（含 pong）判死——半开连接的兜底检测
        while not conn.closed:
            await asyncio.sleep(WS_HEARTBEAT)
            loop = asyncio.get_running_loop()
            if loop.time() - conn.last_recv > WS_DEAD_AFTER:
                conn.close()
                return
            if not conn.closed:
                try:
                    conn.writer.write(ws_frame(0x9))
                    await conn.writer.drain()
                except Exception:
                    conn.close()
                    return

    hb = asyncio.get_running_loop().create_task(heartbeat())
    try:
        await ws_pump(conn, on_text)
    finally:
        hb.cancel()
        conn.closed = True
        # WS 关闭（任意原因）：按断线宽容规则处理
        if remote is not None:
            ROOM.leave(remote, explicit=False)


# ═══════════ HTTP（普通请求，一律 Connection: close，省去 keep-alive 解析）═══════════

def http_response(status, ctype, body, extra=b""):
    head = (f"HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
            f"Cache-Control: no-cache\r\nConnection: close\r\n{extra.decode() if extra else ''}\r\n")
    return head.encode("latin1") + body


def http_json(obj, status="200 OK"):
    return http_response(status, "application/json; charset=utf-8",
                         json.dumps(obj, ensure_ascii=False).encode("utf-8"))


def static_file(path):
    """静态托管（与 v2 同语义：ROOT 越界/不存在 → 404 JSON）"""
    f = os.path.normpath(os.path.join(ROOT, path))
    if not f.startswith(ROOT) or not os.path.isfile(f):
        return http_json({"error": "not_found"}, "404 Not Found")
    ctype = mimetypes.guess_type(f)[0] or "application/octet-stream"
    with open(f, "rb") as fp:
        body = fp.read()
    return http_response("200 OK", ctype, body)


async def handle_http(reader, writer, method, target, headers, peer_ip):
    path = unquote(urlparse(target).path)
    if path == "/api/info":
        resp = http_json({"port": PORT, "urls": [f"http://{ip}:{PORT}/" for ip in lan_ips()]})
    elif path == "/api/room-state":
        # 首页按钮互斥判定用：房间占用数（0=空可创建，1=半开可加入，2=满员/对局中）。
        # pids：诊断用（区分"两个不同玩家"还是"同一玩家两条连接"——复制标签页会共享身份）
        resp = http_json({
            "seats": len(ROOM.players), "in_game": ROOM.in_game,
            "pids": [p.id for p in ROOM.players],
        })
    elif path == "/api/room-reset" and method == "POST":
        # E2E/调试用：清房。仅限本机调用——测试僵尸标签页（断线自动重连占房）的解法：
        # reset 只清座位不断连接，僵尸"连着但不占座"，不会再反复重连抢房
        if peer_ip not in ("127.0.0.1", "::1"):
            resp = http_json({"error": "forbidden"}, "403 Forbidden")
        else:
            ROOM.clear_room()
            resp = http_json({"cleared": True, "seats": len(ROOM.players)})
    elif path == "/api/ws":
        # WebSocket 握手（浏览器标准 WS API 必带 Upgrade + Sec-WebSocket-Key）
        key = headers.get("sec-websocket-key")
        if method != "GET" or not key or "websocket" not in headers.get("upgrade", "").lower():
            resp = http_json({"error": "expected_websocket"}, "400 Bad Request")
        else:
            accept = base64.b64encode(
                hashlib.sha1((key + WS_GUID).encode("latin1")).digest()).decode("latin1")
            writer.write(b"HTTP/1.1 101 Switching Protocols\r\n"
                         b"Upgrade: websocket\r\nConnection: Upgrade\r\n"
                         b"Sec-WebSocket-Accept: " + accept.encode("latin1") + b"\r\n\r\n")
            await writer.drain()
            await ws_session(reader, writer, headers)
            return
    else:
        resp = static_file(path.lstrip("/") or "index.html")
    writer.write(resp)
    await writer.drain()


async def handle_conn(reader, writer):
    """每条 TCP 连接一个任务：解析请求头 → 路由（WS 升级 / JSON API / 静态）"""
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10)
    except Exception:
        writer.close()
        return
    try:
        lines = head.decode("latin1").split("\r\n")
        method, target, _ = lines[0].split(" ", 2)
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
    except Exception:
        writer.close()
        return
    peer = writer.get_extra_info("peername")
    peer_ip = peer[0] if peer else ""
    try:
        await handle_http(reader, writer, method, target, headers, peer_ip)
    except (ConnectionError, BrokenPipeError):
        pass
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 1))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for item in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = item[4][0]
            if not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    return ips


def banner(port):
    # Windows GBK 控制台编不了 ⚓/➜ 会 UnicodeEncodeError 直接炸掉服务——
    # 横幅只是提示，编不了的字符降级成 ? ，绝不让 print 杀死进程
    lines = ["⚓ 海战大乱斗 · 1v1 对战服务已启动（标准库版，零依赖，端口 %d）" % port]
    for ip in lan_ips():
        lines.append("   ➜ 朋友浏览器打开： http://%s:%d/" % (ip, port))
    lines.append("   ➜ 本机：          http://127.0.0.1:%d/   （Ctrl+C 退出）" % port)
    for line in lines:
        try:
            print(line)
        except UnicodeEncodeError:
            print(line.encode("ascii", "replace").decode())


async def server():
    srv = await asyncio.start_server(handle_conn, host="0.0.0.0", port=PORT, reuse_address=True)
    async with srv:
        await srv.serve_forever()


def main():
    mimetypes.add_type("audio/ogg", ".ogg")
    mimetypes.add_type("audio/wav", ".wav")
    mimetypes.add_type("audio/mpeg", ".mp3")
    mimetypes.add_type("application/manifest+json", ".webmanifest")  # PWA 清单
    banner(PORT)
    try:
        asyncio.run(server())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
