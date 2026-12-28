// oxlint-disable effecttsgo/node-builtin-import -- Node boundary code with no Effect platform service for it
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

/** Only ever there on a Mac. */
const SCUBA_APP = "/Applications/Scuba.app";
const SCUBA_SOCKET = NodePath.join(
  NodeOS.homedir(),
  "Library/Application Support/Scuba/scuba.sock",
);
const LAUNCH_ATTEMPTS = 50;
const LAUNCH_POLL_MS = 100;

/** Which apps a job may touch. Scuba enforces them on every action and every picture. */
export interface ScubaRules {
  readonly blockedApps: ReadonlyArray<string>;
  readonly blockedPatterns: ReadonlyArray<string>;
  readonly allowedApps: ReadonlyArray<string>;
}

export interface ScubaJobResult {
  readonly ok: boolean;
  readonly text: string;
  /** The user took their Mac back. */
  readonly stopped: boolean;
}

export type ScubaJobRunner = (input: {
  readonly task: string;
  readonly rules: ScubaRules;
  readonly signal: AbortSignal;
}) => Promise<ScubaJobResult>;

export const isScubaInstalled = (): boolean => NodeFS.existsSync(SCUBA_APP);

const connect = (socketPath: string) =>
  new Promise<NodeNet.Socket | undefined>((resolve) => {
    const socket = NodeNet.connect(socketPath);
    socket.once("connect", () => resolve(socket));
    socket.once("error", () => resolve(undefined));
  });

async function connectToScuba(signal: AbortSignal): Promise<NodeNet.Socket> {
  const running = await connect(SCUBA_SOCKET);
  if (running) return running;
  NodeChildProcess.spawn("/usr/bin/open", ["-g", SCUBA_APP], { stdio: "ignore" });
  for (let attempt = 0; attempt < LAUNCH_ATTEMPTS; attempt += 1) {
    await NodeTimersPromises.setTimeout(LAUNCH_POLL_MS, undefined, { signal });
    const socket = await connect(SCUBA_SOCKET);
    if (socket) return socket;
  }
  throw new Error("Scuba did not start. Ask the user to open it.");
}

/** Sends one job down an open connection. Closing the connection is what stops the job. */
export function runScubaJobOn(
  socket: NodeNet.Socket,
  { task, rules, signal }: Parameters<ScubaJobRunner>[0],
): Promise<ScubaJobResult> {
  return new Promise((resolve, reject) => {
    const stop = () => socket.destroy(new Error("Cancelled."));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    let received = "";
    socket.setEncoding("utf8").on("data", (chunk: string) => {
      received += chunk;
    });
    socket.on("error", reject);
    socket.on("close", () => {
      signal.removeEventListener("abort", stop);
      // Progress lines come first; the last line is the outcome.
      const last = received.trimEnd().split("\n").at(-1) ?? "";
      let reply: Record<string, unknown> = {};
      try {
        reply = JSON.parse(last) as Record<string, unknown>;
      } catch {
        // Handled below with any other reply that is not an outcome.
      }
      if (typeof reply.result === "string") {
        resolve({ ok: reply.ok === true, text: reply.result, stopped: reply.stopped === true });
      } else if (reply.error === "Unknown command.") {
        reject(new Error("This Scuba is too old for Cue. Ask the user to update it."));
      } else {
        reject(new Error(typeof reply.error === "string" ? reply.error : "Scuba quit mid-job."));
      }
    });
    socket.write(`${JSON.stringify({ cmd: "job", task, rules })}\n`);
  });
}

export const runScubaJob: ScubaJobRunner = async (job) => {
  if (!isScubaInstalled()) throw new Error("Scuba is not installed on this Mac.");
  return runScubaJobOn(await connectToScuba(job.signal), job);
};
