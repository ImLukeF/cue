import type { ReleaseJob } from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";
import { TasksWebCapabilityUnavailableError } from "./capabilityGate.ts";

const isCapabilityUnavailable = Schema.is(TasksWebCapabilityUnavailableError);

/** The release stream ended without an error, as when the WebSocket drops; it reconnects. */
export class ReleaseStreamEnded extends Schema.TaggedError<ReleaseStreamEnded>()(
  "ReleaseStreamEnded",
  {},
) {
  override get message(): string {
    return "Release stream disconnected.";
  }
}

export type ReleaseSnapshotListener = (releases: ReadonlyArray<ReleaseJob>) => void;
export type SubscribeReleases = (
  listener: ReleaseSnapshotListener,
  onError?: (error: unknown) => void,
) => () => void;

/** One reconnecting release stream per environment, shared across sidebar and coordinator views. */
export function createReleaseSubscription(
  open: (signal: AbortSignal, listener: ReleaseSnapshotListener) => Promise<void>,
  retryDelay = 1_000,
): SubscribeReleases {
  const listeners = new Map<ReleaseSnapshotListener, ((error: unknown) => void) | undefined>();
  // Listeners that have already received a snapshot stay quiet across transient reconnects.
  const served = new Set<ReleaseSnapshotListener>();
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latestSnapshot: ReadonlyArray<ReleaseJob> | undefined;
  let connected = false;
  let attempts = 0;

  const start = () => {
    const active = new AbortController();
    controller = active;
    void open(active.signal, (snapshot) => {
      if (active.signal.aborted) return;
      connected = true;
      attempts = 0;
      latestSnapshot = snapshot;
      for (const listener of listeners.keys()) {
        served.add(listener);
        listener(snapshot);
      }
    }).then(
      () => retry(new ReleaseStreamEnded()),
      (error) => retry(error),
    );

    function retry(error: unknown) {
      if (active.signal.aborted || listeners.size === 0) return;
      connected = false;
      for (const [listener, onError] of listeners) if (!served.has(listener)) onError?.(error);
      if (isCapabilityUnavailable(error)) return;
      timer = setTimeout(start, Math.min(retryDelay * 2 ** attempts++, 30_000));
    }
  };

  return (listener, onError) => {
    listeners.set(listener, onError);
    if (listeners.size === 1) start();
    else if (connected && latestSnapshot !== undefined) {
      const cached = latestSnapshot;
      queueMicrotask(() => {
        if (!listeners.has(listener) || !connected) return;
        served.add(listener);
        listener(cached);
      });
    }
    return () => {
      listeners.delete(listener);
      served.delete(listener);
      if (listeners.size === 0) {
        controller?.abort();
        clearTimeout(timer);
        connected = false;
        latestSnapshot = undefined;
        attempts = 0;
      }
    };
  };
}
