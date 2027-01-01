// A way to the server that can offer a newer worker than the one the phone has.
import { createServer, request as forward } from "node:http";
import type { AddressInfo } from "node:net";

/** The server as it is, but for one change: from `update()` on, its worker is a newer one. */
export async function updating(target: string) {
  const to = new URL(target);
  let newer = false;
  const server = createServer((asked, answer) => {
    const changing = newer && asked.url === "/sw.js";
    const headers = { ...asked.headers };
    if (changing) {
      // The whole script, in plain text: a "not modified" would leave nothing to change.
      delete headers["accept-encoding"];
      delete headers["if-none-match"];
      delete headers["if-modified-since"];
    }
    const sent = forward(
      { host: to.hostname, port: to.port, method: asked.method, path: asked.url, headers },
      (reply) => {
        if (!changing) {
          answer.writeHead(reply.statusCode!, reply.headers);
          reply.pipe(answer);
          return;
        }
        const parts: Buffer[] = [];
        reply.on("data", (part: Buffer) => parts.push(part));
        reply.on("end", () => {
          const worker = Buffer.concat(parts)
            .toString()
            .replace('const VERSION = "', 'const VERSION = "newer-');
          delete reply.headers["content-length"];
          delete reply.headers.etag;
          answer.writeHead(reply.statusCode!, reply.headers);
          answer.end(worker);
        });
      },
    );
    sent.on("error", () => answer.destroy());
    asked.pipe(sent);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    update: () => void (newer = true),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
