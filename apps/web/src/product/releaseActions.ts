import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

export type ComposerReleaseKind = "merge" | "deploy";

export type ReleaseTrigger = (
  environmentId: EnvironmentId,
  threadId: ThreadId,
  kind: ComposerReleaseKind,
) => Promise<void>;

export interface ThreadDeployStatus {
  readonly projectId: string | null;
  readonly projectTitle: string;
  readonly undeployedCommits: number;
  readonly hasDeployScript: boolean;
  readonly isSelfApp: boolean;
  readonly autoDeploy: boolean;
  readonly autoRestartApp: boolean;
  readonly deploying: boolean;
}

let activeReleaseTrigger: ReleaseTrigger | null = null;
const listeners = new Set<() => void>();

const threadDeployStatuses = new Map<string, ThreadDeployStatus>();
const deployStatusListeners = new Set<() => void>();

function deployStatusKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}:${threadId}`;
}

function isSameThreadDeployStatus(a: ThreadDeployStatus, b: ThreadDeployStatus): boolean {
  return (
    a.projectId === b.projectId &&
    a.projectTitle === b.projectTitle &&
    a.undeployedCommits === b.undeployedCommits &&
    a.hasDeployScript === b.hasDeployScript &&
    a.isSelfApp === b.isSelfApp &&
    a.autoDeploy === b.autoDeploy &&
    a.autoRestartApp === b.autoRestartApp &&
    a.deploying === b.deploying
  );
}

function notifyDeployStatusListeners(): void {
  for (const listener of deployStatusListeners) listener();
}

export function registerReleaseTrigger(trigger: ReleaseTrigger): () => void {
  activeReleaseTrigger = trigger;
  for (const listener of listeners) listener();
  return () => {
    if (activeReleaseTrigger === trigger) {
      activeReleaseTrigger = null;
      for (const listener of listeners) listener();
    }
  };
}

export function subscribeReleaseTrigger(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readReleaseTrigger(): ReleaseTrigger | null {
  return activeReleaseTrigger;
}

export function setThreadDeployStatus(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  status: ThreadDeployStatus | null,
): void {
  const key = deployStatusKey(environmentId, threadId);
  const current = threadDeployStatuses.get(key);
  if (status === null) {
    if (current === undefined) return;
    threadDeployStatuses.delete(key);
    notifyDeployStatusListeners();
    return;
  }
  if (current !== undefined && isSameThreadDeployStatus(current, status)) return;
  threadDeployStatuses.set(key, status);
  notifyDeployStatusListeners();
}

export function readThreadDeployStatus(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ThreadDeployStatus | null {
  return threadDeployStatuses.get(deployStatusKey(environmentId, threadId)) ?? null;
}

export function subscribeThreadDeployStatus(listener: () => void): () => void {
  deployStatusListeners.add(listener);
  return () => {
    deployStatusListeners.delete(listener);
  };
}

export function updateProjectDeployStatus(
  environmentId: EnvironmentId,
  projectId: string,
  updater: (current: ThreadDeployStatus) => ThreadDeployStatus,
): void {
  const keyPrefix = `${environmentId}:`;
  let changed = false;
  for (const [key, current] of threadDeployStatuses) {
    if (!key.startsWith(keyPrefix) || current.projectId !== projectId) continue;
    const next = updater(current);
    if (isSameThreadDeployStatus(current, next)) continue;
    threadDeployStatuses.set(key, next);
    changed = true;
  }
  if (changed) notifyDeployStatusListeners();
}
