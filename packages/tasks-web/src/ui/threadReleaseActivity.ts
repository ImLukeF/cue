import { useSyncExternalStore } from "react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ReleaseJob } from "@t3tools/tasks-contracts/v1";

import {
  readTasksWebAccess,
  readTasksWebClient,
  subscribeTasksWebAccess,
} from "../environmentApi.ts";

interface ReleaseFeed {
  jobs: ReadonlyArray<ReleaseJob>;
  readonly listeners: Set<() => void>;
  stopStream: (() => void) | null;
  stopAccess: () => void;
}

const feeds = new Map<EnvironmentId, ReleaseFeed>();

function startStream(environmentId: EnvironmentId, feed: ReleaseFeed): void {
  if (feed.stopStream !== null || !readTasksWebAccess(environmentId).canReadAgents) return;
  const client = readTasksWebClient(environmentId);
  let active = true;
  let streamed = false;
  const publish = (jobs: ReadonlyArray<ReleaseJob>) => {
    if (!active) return;
    feed.jobs = jobs;
    for (const listener of feed.listeners) listener();
  };
  void client.bots.listReleases({}).then(
    (jobs) => {
      if (!streamed) publish(jobs);
    },
    () => {},
  );
  const unsubscribe = client.bots.subscribeReleases(
    (jobs) => {
      streamed = true;
      publish(jobs);
    },
    () => {},
  );
  feed.stopStream = () => {
    active = false;
    unsubscribe();
  };
}

// One release stream per environment, shared by every sidebar row that reads it.
function subscribeReleaseFeed(environmentId: EnvironmentId, listener: () => void): () => void {
  let feed = feeds.get(environmentId);
  if (feed === undefined) {
    const created: ReleaseFeed = {
      jobs: [],
      listeners: new Set(),
      stopStream: null,
      stopAccess: () => {},
    };
    created.stopAccess = subscribeTasksWebAccess(() => startStream(environmentId, created));
    feeds.set(environmentId, created);
    startStream(environmentId, created);
    feed = created;
  }
  const current = feed;
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
    // Deferred so a row that resubscribes in the same render keeps the stream open.
    setTimeout(() => {
      if (current.listeners.size > 0 || feeds.get(environmentId) !== current) return;
      current.stopStream?.();
      current.stopAccess();
      feeds.delete(environmentId);
    }, 0);
  };
}

function readRunningRelease(environmentId: EnvironmentId, threadId: ThreadId): ReleaseJob | null {
  const jobs = feeds.get(environmentId)?.jobs ?? [];
  return jobs.find((job) => job.threadId === threadId && job.status === "running") ?? null;
}

/** The thread's Merge or Deploy job while it runs; null otherwise. */
export function useThreadRunningRelease(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ReleaseJob | null {
  return useSyncExternalStore(
    (listener) => subscribeReleaseFeed(environmentId, listener),
    () => readRunningRelease(environmentId, threadId),
    () => null,
  );
}
