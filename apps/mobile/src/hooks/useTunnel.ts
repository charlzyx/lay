import { useCallback, useRef } from "react";
import { decode, encode, type InboundMessage, type OutboundMessage } from "../domain/protocol";
type SocketEntry = { socket: WebSocket; ready: boolean };

type TunnelOptions = {
  onMessage: (hostId: string, msg: InboundMessage) => void;
  onError: (hostId: string) => void;
  onClose: (hostId: string, event: CloseEvent) => void;
};

export function useTunnel({ onMessage, onError, onClose }: TunnelOptions) {
  const sockets = useRef(new Map<string, SocketEntry>());
  const options = useRef({ onMessage, onError, onClose });
  options.current = { onMessage, onError, onClose };

  const connect = useCallback(
    (hostId: string, token: string, _relayUrl: string, wsBase: string) => {
      const current = sockets.current.get(hostId);
      if (
        current &&
        (current.socket.readyState === WebSocket.CONNECTING ||
          current.socket.readyState === WebSocket.OPEN)
      )
        return;

      const ws = new WebSocket(`${wsBase}/v1/tunnels`);
      const entry: SocketEntry = { socket: ws, ready: false };
      sockets.current.set(hostId, entry);
      ws.onopen = () =>
        ws.send(encode({ type: "tunnel.open", version: 1, machineId: hostId, token }));
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        const msg = decode(event.data);
        if (!msg) return;
        if (msg.type === "tunnel.ready") entry.ready = true;
        options.current.onMessage(hostId, msg);
      };
      ws.onerror = () => {
        if (sockets.current.get(hostId)?.socket === ws) options.current.onError(hostId);
      };
      ws.onclose = (event) => {
        if (sockets.current.get(hostId)?.socket !== ws) return;
        sockets.current.delete(hostId);
        options.current.onClose(hostId, event);
      };
    },
    [],
  );

  const reconnect = useCallback(
    (hostId: string, token: string, relayUrl: string, wsBase: string) => {
      const current = sockets.current.get(hostId);
      sockets.current.delete(hostId);
      current?.socket.close();
      connect(hostId, token, relayUrl, wsBase);
    },
    [connect],
  );
  const disconnect = useCallback((hostId: string) => {
    sockets.current.get(hostId)?.socket.close();
    sockets.current.delete(hostId);
  }, []);

  const send = useCallback((hostId: string, msg: OutboundMessage) => {
    const entry = sockets.current.get(hostId);
    if (!entry?.ready || entry.socket.readyState !== WebSocket.OPEN) return false;
    try {
      entry.socket.send(encode(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  // 发送原始 ACP JSON 字符串（ACP 请求/通知不走 lay 信封）。
  const sendRaw = useCallback((hostId: string, jsonString: string) => {
    const entry = sockets.current.get(hostId);
    if (!entry?.ready || entry.socket.readyState !== WebSocket.OPEN) return false;
    try {
      entry.socket.send(jsonString);
      return true;
    } catch {
      return false;
    }
  }, []);

  const closeAll = useCallback(() => {
    sockets.current.forEach(({ socket }) => socket.close());
    sockets.current.clear();
  }, []);

  const isConnected = useCallback((hostId: string) => {
    const entry = sockets.current.get(hostId);
    return entry?.ready === true && entry.socket.readyState === WebSocket.OPEN;
  }, []);

  return { connect, reconnect, disconnect, send, sendRaw, closeAll, isConnected };
}
