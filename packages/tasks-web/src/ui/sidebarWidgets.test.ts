import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts";
import type { ReleaseJob } from "@t3tools/tasks-contracts/v1";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ThreadDeployStatus } from "../../../../apps/web/src/product/releaseActions.ts";
import { summarizeDeployQueue } from "./SidebarDeployQueueSection.tsx";
import {
  DEFAULT_SIDEBAR_WIDGETS,
  isDefaultSidebarWidgets,
  parseSidebarWidgets,
  readSidebarWidgets,
  resetSidebarWidgets,
  SIDEBAR_WIDGETS_STORAGE_KEY,
  subscribeSidebarWidgets,
  toggleSidebarWidget,
  writeSidebarWidgets,
} from "./sidebarWidgets.ts";

function withMockBrowserWindow(
  run: (ctx: { readonly storage: Map<string, string>; readonly target: EventTarget }) => void,
): void {
  const storage = new Map<string, string>();
  const target = new EventTarget();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };

  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  try {
    resetSidebarWidgets();
    run({ storage, target });
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "window", previous);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}

describe("sidebarWidgets", () => {
  it("defaults Recent and Schedules off and live monitor widgets on with v2 storage key", () => {
    withMockBrowserWindow(() => {
      expect(SIDEBAR_WIDGETS_STORAGE_KEY).toBe("cue:right-sidebar-widgets:v2");
      expect(DEFAULT_SIDEBAR_WIDGETS).toEqual({
        needsYou: true,
        working: true,
        deployQueue: true,
        recent: false,
        schedules: false,
      });
      expect(readSidebarWidgets()).toEqual(DEFAULT_SIDEBAR_WIDGETS);
      expect(isDefaultSidebarWidgets(readSidebarWidgets())).toBe(true);
    });
  });

  it("parses partial and invalid JSON safely", () => {
    expect(parseSidebarWidgets(null)).toEqual(DEFAULT_SIDEBAR_WIDGETS);
    expect(parseSidebarWidgets("not-json")).toEqual(DEFAULT_SIDEBAR_WIDGETS);
    expect(parseSidebarWidgets('{"schedules":true,"deployQueue":false,"recent":"bad"}')).toEqual({
      needsYou: true,
      working: true,
      deployQueue: false,
      recent: false,
      schedules: true,
    });
  });

  it("toggles, persists, notifies subscribers, and resets cleanly", () => {
    withMockBrowserWindow(({ storage }) => {
      const listener = vi.fn();
      const unsubscribe = subscribeSidebarWidgets(listener);

      const enabledSchedules = toggleSidebarWidget("schedules");
      expect(enabledSchedules.schedules).toBe(true);
      expect(readSidebarWidgets().schedules).toBe(true);
      expect(storage.get(SIDEBAR_WIDGETS_STORAGE_KEY)).toBeDefined();
      expect(listener).toHaveBeenCalledTimes(1);

      const enabledRecent = toggleSidebarWidget("recent");
      expect(enabledRecent.recent).toBe(true);
      expect(isDefaultSidebarWidgets(enabledRecent)).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);

      const hiddenDeployQueue = toggleSidebarWidget("deployQueue");
      expect(hiddenDeployQueue.deployQueue).toBe(false);
      expect(isDefaultSidebarWidgets(hiddenDeployQueue)).toBe(false);
      expect(listener).toHaveBeenCalledTimes(3);

      writeSidebarWidgets(DEFAULT_SIDEBAR_WIDGETS);
      expect(storage.has(SIDEBAR_WIDGETS_STORAGE_KEY)).toBe(false);
      expect(readSidebarWidgets()).toEqual(DEFAULT_SIDEBAR_WIDGETS);
      expect(listener).toHaveBeenCalledTimes(4);

      unsubscribe();
      toggleSidebarWidget("working");
      expect(listener).toHaveBeenCalledTimes(4);
    });
  });
});

function makeReleaseJob(
  overrides: Omit<Partial<ReleaseJob>, "status"> & { readonly status?: string },
): ReleaseJob {
  return {
    id: TrimmedNonEmptyString.make("rel-1"),
    kind: "deploy",
    status: "running",
    threadId: ThreadId.make("thread-1"),
    threadTitle: "Ship sidebar",
    projectId: ProjectId.make("proj-1"),
    projectTitle: TrimmedNonEmptyString.make("Cue"),
    branch: "feat/sidebar",
    headSha: null,
    step: TrimmedNonEmptyString.make("Building app…"),
    summary: null,
    error: null,
    prUrl: null,
    canRestart: false,
    startedAt: IsoDateTime.make("2026-12-03T00:00:00.000Z"),
    finishedAt: null,
    ...overrides,
  } as ReleaseJob;
}

const READY_DEPLOY_STATUS: ThreadDeployStatus = {
  projectId: "proj-1",
  projectTitle: "Cue",
  undeployedCommits: 3,
  hasDeployScript: true,
  isSelfApp: true,
  autoDeploy: false,
  autoRestartApp: false,
  deploying: false,
};

describe("summarizeDeployQueue", () => {
  it("returns totalCount 0 when there are no jobs or undeployed commits", () => {
    const summary = summarizeDeployQueue({
      releases: [],
      deployStatus: null,
      deployNudgeKey: null,
      dismissedDeployKey: null,
      threadId: ThreadId.make("thread-1"),
    });
    expect(summary.totalCount).toBe(0);
    expect(summary.activeCount).toBe(0);
    expect(summary.showReadyToDeploy).toBe(false);
  });

  it("buckets running, queued, restart-ready, and failed jobs and suppresses ready-to-deploy while active", () => {
    const running = makeReleaseJob({
      id: TrimmedNonEmptyString.make("rel-run"),
      status: "running",
    });
    const queued = makeReleaseJob({
      id: TrimmedNonEmptyString.make("rel-q"),
      status: "queued",
      projectId: ProjectId.make("proj-2"),
      projectTitle: TrimmedNonEmptyString.make("Docs"),
    });
    const restart = makeReleaseJob({
      id: TrimmedNonEmptyString.make("rel-restart"),
      status: "succeeded",
      canRestart: true,
      summary: "Installed Cue.app",
    });
    const plainDone = makeReleaseJob({
      id: TrimmedNonEmptyString.make("rel-done"),
      status: "succeeded",
      canRestart: false,
      summary: "Merged to main",
    });
    const failed = makeReleaseJob({
      id: TrimmedNonEmptyString.make("rel-fail"),
      status: "failed",
      error: "codesign failed",
    });

    const summary = summarizeDeployQueue({
      releases: [running, queued, restart, plainDone, failed],
      deployStatus: READY_DEPLOY_STATUS,
      deployNudgeKey: "proj-1:3",
      dismissedDeployKey: null,
      threadId: ThreadId.make("thread-1"),
    });

    expect(summary.runningJobs.map((j) => j.id)).toEqual(["rel-run"]);
    expect(summary.queuedJobs.map((j) => j.id)).toEqual(["rel-q"]);
    expect(summary.restartJobs.map((j) => j.id)).toEqual(["rel-restart"]);
    expect(summary.failedJobs.map((j) => j.id)).toEqual(["rel-fail"]);
    expect(summary.showReadyToDeploy).toBe(false);
    expect(summary.activeCount).toBe(2);
    expect(summary.totalCount).toBe(4);
  });

  it("shows ready-to-deploy when project has undeployed commits, no active release, and is not dismissed", () => {
    const shown = summarizeDeployQueue({
      releases: [],
      deployStatus: READY_DEPLOY_STATUS,
      deployNudgeKey: "proj-1:3",
      dismissedDeployKey: null,
      threadId: ThreadId.make("thread-1"),
    });
    expect(shown.showReadyToDeploy).toBe(true);
    expect(shown.totalCount).toBe(1);

    const dismissed = summarizeDeployQueue({
      releases: [],
      deployStatus: READY_DEPLOY_STATUS,
      deployNudgeKey: "proj-1:3",
      dismissedDeployKey: "proj-1:3",
      threadId: ThreadId.make("thread-1"),
    });
    expect(dismissed.showReadyToDeploy).toBe(false);
    expect(dismissed.totalCount).toBe(0);
  });
});
