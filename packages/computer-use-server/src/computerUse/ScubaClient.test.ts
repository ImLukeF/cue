import * as NodeAssert from "node:assert/strict";
import * as NodeNet from "node:net";
import { onTestFinished, test } from "vite-plus/test";

import { runScubaJobOn } from "./ScubaClient.ts";

const rules = { blockedApps: ["passwords"], blockedPatterns: ["wallet"], allowedApps: [] };

const next = (server: NodeNet.Server, event: string) =>
  new Promise<unknown>((resolve) => server.once(event, resolve));

/** A stand-in for Scuba: answers a job with `reply`, or leaves it running without one. */
async function connectTo(reply?: string) {
  const server = NodeNet.createServer((peer) => {
    peer.on("error", () => undefined);
    peer.once("data", (data) => {
      server.emit("job", JSON.parse(data.toString()));
      if (reply !== undefined) peer.end(reply);
    });
    peer.once("close", () => server.emit("hung-up"));
  });
  server.listen(0, "127.0.0.1");
  await next(server, "listening");
  onTestFinished(() => void server.close());
  const { port } = server.address() as NodeNet.AddressInfo;
  return { server, socket: NodeNet.connect(port, "127.0.0.1") };
}

test("a job sends its rules and returns the last line, not the progress before it", async () => {
  const { server, socket } = await connectTo(
    '{"status":"Clicking"}\n{"ok":false,"result":"Stopped: you took over.","stopped":true}\n',
  );
  const sent = next(server, "job");
  const result = await runScubaJobOn(socket, {
    task: "Draw",
    rules,
    signal: new AbortController().signal,
  });
  NodeAssert.deepEqual(await sent, { cmd: "job", task: "Draw", rules });
  NodeAssert.deepEqual(result, { ok: false, text: "Stopped: you took over.", stopped: true });
});

test("a Scuba that cannot keep to the rules is not used", async () => {
  const { socket } = await connectTo('{"ok":false,"error":"Unknown command."}\n');
  const job = { task: "Draw", rules, signal: new AbortController().signal };
  await NodeAssert.rejects(runScubaJobOn(socket, job), /too old/u);
});

test("cancelling hangs up, which is what stops Scuba", async () => {
  const { server, socket } = await connectTo();
  const cancel = new AbortController();
  const started = next(server, "job");
  const hungUp = next(server, "hung-up");
  const job = runScubaJobOn(socket, { task: "Draw", rules, signal: cancel.signal });
  await started;
  cancel.abort();
  await NodeAssert.rejects(job, /Cancelled/u);
  await hungUp;
});
