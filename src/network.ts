import type { Motion } from "./world/camera";
import type { Position } from "./world/walking";

export type Player = Position & { id: string; name: string; yaw: number; revision: number; ack: number };
type State = { type: "state"; tick: number; players: Player[] };
type Message = State | { type: "chat" | "error"; text: string; name?: string }
  | { type: "answer"; sdp: string } | { type: "fallback" };

export function connect(campus: string, events: {
  state: (players: Player[]) => void;
  chat: (text: string, name?: string) => void;
  status: (label: string, online: boolean) => void;
}) {
  let socket: WebSocket;
  let online = false;
  let delay = 1000;
  function send(value: object) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
  }
  function start() {
    const url = new URL("/api/game/" + campus, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = socket = new WebSocket(url);
    let lastTick = 0;
    let pc: RTCPeerConnection | undefined;
    let watchdog = 0;
    let transport = "";
    function fallback() {
      if (!pc) return;
      const old = pc;
      pc = undefined;
      clearTimeout(watchdog);
      old.close();
      if (ws.readyState === WebSocket.OPEN) send({ type: "fallback" });
    }
    function receive(message: Message, via: string) {
      if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
      switch (message.type) {
        case "state":
          if (message.tick <= lastTick) return;
          lastTick = message.tick;
          online = true;
          delay = 1000;
          if (via === "WebRTC") {
            clearTimeout(watchdog);
            watchdog = window.setTimeout(fallback, 3000);
          }
          if (transport !== via) {
            transport = via;
            events.status(via, true);
          }
          events.state(message.players);
          break;
        case "chat":
        case "error":
          events.chat(message.text, message.name);
          break;
        case "answer":
          pc?.setRemoteDescription({ type: "answer", sdp: message.sdp }).catch(fallback);
          break;
        case "fallback": fallback();
      }
    }
    ws.onmessage = e => receive(JSON.parse(e.data), "WebSocket");
    ws.onopen = async () => {
      if (!window.RTCPeerConnection) return;
      try {
        const peer = pc = new RTCPeerConnection();
        const channel = peer.createDataChannel("state", { ordered: false, maxRetransmits: 0 });
        channel.onmessage = e => receive(JSON.parse(e.data), "WebRTC");
        channel.onclose = fallback;
        peer.onconnectionstatechange = () => { if (peer.connectionState === "failed") fallback(); };
        watchdog = window.setTimeout(fallback, 8000);
        await peer.setLocalDescription(await peer.createOffer());
        // ICE Lite listens for browser connectivity checks; no client candidates needed.
        if (pc === peer) send({ type: "offer", sdp: peer.localDescription!.sdp });
      } catch {
        fallback();
      }
    };
    ws.onclose = () => {
      fallback();
      online = false;
      events.status("正在重连", false);
      setTimeout(start, delay);
      delay = Math.min(10000, delay * 2);
    };
  }
  start();
  return {
    get online() { return online; },
    move(input: Motion, seq: number, revision: number) { send({ type: "move", ...input, seq, revision }); },
    jump(p: Position, seq: number) { send({ type: "teleport", ...p, seq }); },
    chat(text: string) { send({ type: "chat", text }); },
  };
}
