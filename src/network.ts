import type { Motion } from "./world/camera";
import type { Position } from "./world/walking";

export type Player = Position & { id: string; name: string; yaw: number; revision: number; ack: number; jumpMs?: number };
type State = { type: "state"; tick: number; players: Player[] };
type Message = State | { type: "chat" | "error"; text: string; name?: string };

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
    ws.onmessage = e => {
      const message: Message = JSON.parse(e.data);
      switch (message.type) {
        case "state":
          if (message.tick <= lastTick) return;
          lastTick = message.tick;
          if (!online) {
            online = true;
            delay = 1000;
            events.status("WebSocket", true);
          }
          events.state(message.players);
          break;
        case "chat":
        case "error":
          events.chat(message.text, message.name);
          break;
      }
    };
    ws.onclose = () => {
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
    teleport(p: Position, seq: number) { send({ type: "teleport", ...p, seq }); },
    chat(text: string) { send({ type: "chat", text }); },
  };
}
