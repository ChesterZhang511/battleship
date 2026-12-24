/*!
 * 海战大乱斗 · 1v1 局域网客户端网络层 v2（WebSocket 传输）
 * 浏览器: <script src="net.js"></script> → window.Net
 *
 * 传输：单条 WebSocket（/api/ws）——下行/上行同通道，消息有序、断连即时感知；
 *       断线自动重连（指数退避），服务端断线宽容窗口内重连即续战（消息积压补投）。
 * 对外 API 与 v1（SSE+POST）完全一致，游戏层零改动：
 *   Net.myId                      本玩家 id
 *   Net.join() → Promise<{status:'ok'|'full', paired, resumed}>   入房（含重连续战）
 *   Net.send(msg)                 发消息给对手（服务端哑转发）
 *   Net.call(msg, respType, ms) → Promise<resp>                   请求-响应配对
 *   Net.on(type, fn)              订阅消息（含服务端事件 paired/start/restart/…）
 *   Net.leave()                   主动离开（发 bye 后关连接）
 */
(function (root) {
  'use strict';

  // 玩家 id：每个标签页一个身份（重开标签 = 新玩家，刷新不变）
  const myId = (() => {
    let id = sessionStorage.getItem('bs-net-id');
    if (!id) {
      id = 'p' + Date.now().toString(36) + '-' +
        Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('bs-net-id', id);
    }
    return id;
  })();

  let ws = null;
  let joined = false;
  let retry = 0;               // 重连退避计数
  let retryTimer = null;
  const handlers = {};         // type → [fn]
  let waiter = null;           // { type, resolve, timer } 请求-响应配对槽

  function on(type, fn) {
    (handlers[type] = handlers[type] || []).push(fn);
  }
  function dispatch(msg) {
    if (waiter && msg && msg.type === waiter.type) {
      const w = waiter; waiter = null;
      clearTimeout(w.timer);
      w.resolve(msg);
      return;
    }
    const fns = handlers[msg.type];
    if (fns) for (const fn of fns) fn(msg);
  }

  function connect() {
    // 同源同端口：http→ws / https→wss（location.origin = scheme://host:port）
    const url = location.origin.replace(/^http/, 'ws') + '/api/ws';
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(url);
      let settled = false;
      const ok = () => { if (!settled) { settled = true; resolve(sock); } };
      const bad = (err) => { if (!settled) { settled = true; reject(err); } };
      sock.onopen = ok;
      sock.onerror = () => bad(new Error('ws connect failed'));
      sock.onclose = () => bad(new Error('ws closed'));
      setTimeout(() => bad(new Error('ws timeout')), 4000);
    });
  }

  function wire(sock) {
    ws = sock;
    sock.onmessage = (e) => { try { dispatch(JSON.parse(e.data)); } catch (_) {} };
    sock.onclose = () => {
      ws = null;
      if (!joined) return;
      // 对局中断线：自动重连（指数退避 0.5s/1s/2s/4s…，封顶 10s）。
      // 服务端 15s 宽容窗内重连成功 → 续战（resumed），消息积压由服务端补投
      retryTimer = setTimeout(reconnect, Math.min(10000, 500 * Math.pow(2, retry++)));
      dispatch({ type: 'net-error' });
    };
  }

  async function reconnect() {
    if (!joined) return;
    try {
      const sock = await connect();
      retry = 0;
      wire(sock);
      const r = await join(true);
      if (r && r.status === 'ok')
        dispatch({ type: 'reconnected', paired: !!r.paired, resumed: !!r.resumed });
    } catch (_) {
      retryTimer = setTimeout(reconnect, Math.min(10000, 500 * Math.pow(2, retry++)));
    }
  }

  async function join(silent) {
    try {
      if (!ws || ws.readyState > 1) wire(await connect());
    } catch (e) {
      if (!silent) throw e;
      return null;
    }
    // 入房/重连由服务端首条 join-result 回执。resumed=true 表示服务端认为是重连
    // （对局中闪断后回来）——本端若还有对局内存态即续战；页面重生（reload）则由
    // 游戏层发 session-lost 让双方回布阵（布阵不可泄露，无法跨页恢复）
    return new Promise((resolve) => {
      waiter = {
        type: 'join-result', resolve: (m) => {
          if (m && m.status === 'ok') { joined = true; retry = 0; }
          resolve(m);
        },
        timer: setTimeout(() => { if (waiter && waiter.type === 'join-result') { waiter = null; resolve(null); } }, 5000),
      };
      ws.send(JSON.stringify({ type: 'join', id: myId }));
    });
  }

  function send(msg) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
      return Promise.resolve({ ok: true });
    }
    return Promise.reject(new Error('not connected'));
  }

  function call(msg, respType, timeoutMs) {
    if (waiter) waiter.resolve(null);
    return new Promise((resolve) => {
      waiter = {
        type: respType, resolve,
        timer: setTimeout(() => {
          if (waiter && waiter.type === respType) { waiter = null; resolve(null); }
        }, timeoutMs || 8000),
      };
      send(msg).catch(() => resolve(null)); // 通道没了直接超时语义
    });
  }

  function leave() {
    joined = false;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (ws) {
      try { ws.send(JSON.stringify({ type: 'bye' })); } catch (_) {}
      try { ws.close(); } catch (_) {}
      ws = null;
    }
    if (waiter) { clearTimeout(waiter.timer); const w = waiter; waiter = null; w.resolve(null); }
  }

  root.Net = { myId, join, send, call, on, leave,
    // 调试口：测试/E2E 用——直接切断底层 WS（模拟 WiFi 闪断），观察自动重连
    __kill: () => { if (ws) { try { ws.close(); } catch (_) {} } } };
})(typeof globalThis !== 'undefined' ? globalThis : this);
