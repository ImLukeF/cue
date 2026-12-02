import { useCallback, useEffect, useState } from "react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ReleaseJob, ReleaseJobKind } from "@t3tools/tasks-contracts/v1";

import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";

const EMPTY_RELEASES: ReadonlyArray<ReleaseJob> = [];

/** Starts an independent background Merge or Deploy job outside the active thread. */
export async function startThreadRelease(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  kind: ReleaseJobKind,
): Promise<ReleaseJob> {
  return readTasksWebClient(environmentId).bots.startRelease({ kind, threadId });
}

/** Live stream of background Merge and Deploy release jobs for an environment. */
export function useCueReleases(environmentId: EnvironmentId) {
  const access = useTasksWebAccess(environmentId);
  const [releases, setReleases] = useState<ReadonlyArray<ReleaseJob>>(EMPTY_RELEASES);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to server release stream for this environment
  useEffect(() => {
    if (!access.canReadAgents) return;
    let cancelled = false;
    const client = readTasksWebClient(environmentId);
    void client.bots
      .listReleases({})
      .then((initial) => {
        if (!cancelled) setReleases(initial);
      })
      .catch(() => {
        // Older servers do not expose releases; treat as empty cleanly.
      });
    const unsubscribe = client.bots.subscribeReleases(
      (snapshot) => {
        if (!cancelled) setReleases(snapshot);
      },
      () => {
        // Stream unavailable on older server or transient disconnect.
      },
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [access.canReadAgents, environmentId]);

  const dismiss = useCallback(
    async (id: string) => {
      setReleases((current) => current.filter((job) => job.id !== id));
      try {
        await readTasksWebClient(environmentId).bots.dismissRelease({ id });
      } catch {
        // Next stream snapshot reconciles.
      }
    },
    [environmentId],
  );

  return {
    releases: access.canReadAgents ? releases : EMPTY_RELEASES,
    dismiss,
  };
}
