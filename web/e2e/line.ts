// A relay between the browser and the test server, so that the connection really fails in
// any browser, without a service worker's help.
import { createServer, connect, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";

export interface Line {
  url: string;
  cut(): Promise<void>; // refuses connections, as a stopped server does
  hang(): void; // accepts and never answers, as Wi-Fi without the server does
  mend(): Promise<void>;
  close(): Promise<void>;
}

export async function line(target: string): Promise<Line> {
  const to = new URL(target);
  const open = new Set<Socket>();
  let silent = false;
  let port = 0;
  let server: Server | undefined;
  const drop = () => open.forEach((socket) => socket.destroy());
  const keep = (socket: Socket) => {
    open.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => open.delete(socket));
  };
  async function listen(): Promise<void> {
    server = createServer((near) => {
      keep(near);
      if (silent) return void near.resume();
      const far = connect(Number(to.port), to.hostname);
      keep(far);
      near.pipe(far).pipe(near);
      near.on("close", () => far.destroy());
      far.on("close", () => near.destroy());
    });
    await new Promise<void>((done) => server!.listen(port, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  }
  async function cut(): Promise<void> {
    const old = server;
    server = undefined;
    if (!old) return;
    const closed = new Promise((done) => old.close(done));
    drop();
    await closed;
  }
  await listen();
  return {
    url: `http://127.0.0.1:${port}`,
    cut,
    hang() {
      silent = true;
      drop();
    },
    async mend() {
      silent = false;
      drop();
      if (!server) await listen();
    },
    close: cut,
  };
}
