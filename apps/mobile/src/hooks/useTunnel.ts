import { useCallback, useRef } from "react";
import { decode, encode, type InboundMessage, type OutboundMessage } from "../domain/protocol";

type TunnelOptions = {
  onMessage: (hostId: string, msg: InboundMessage) => void;
  onError: (hostId: string) => void;
  onClose: (hostId: string) => void;
};

export function useTunnel({ onMessage, onError, onClose }: TunnelOptions) {
  const sockets = useRef(new Map<string, WebSocket>());

  const connect = useCallback((hostId: string, token: string, relayUrl: string, wsBase: string) => {
    sockets.current.get(hostId)?.close();

    const ws = new WebSocket(`${wsBase}/v1/tunnels`);
    sockets.current.set(hostId, ws);
    ws.onopen = () => ws.send(encode({ type: "tunnel.open", version: 1, machineId: hostId, token }));
    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      const msg = decode(event.data);
      if (msg) onMessage(hostId, msg);
    };
    ws.onerror = () => onError(hostId);
    ws.onclose = () => {
      if (sockets.current.get(hostId) === ws) sockets.current.delete(hostId);
      onClose(hostId);
    };
  }, [onMessage, onError, onClose]);

  const disconnect = useCallback((hostId: string) => {
    sockets.current.get(hostId)?.close();
    sockets.current.delete(hostId);
  }, []);

  const send = useCallback((hostId: string, msg: OutboundMessage) => {
    sockets.current.get(hostId)?.send(encode(msg));
  }, []);

  const closeAll = useCallback(() => {
    sockets.current.forEach((ws) => ws.close());
    sockets.current.clear();
  }, []);

  const isConnected = useCallback((hostId: string) => {
    const ws = sockets.current.get(hostId);
    return ws !== undefined && ws.readyState === WebSocket.OPEN;
  }, []);

  return { connect, disconnect, send, closeAll, isConnected };
}
