import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ReleaseJob, ReleaseJobKind } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { AlertCircleIcon, RocketIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { PullRequestGlyph } from "../../../../apps/web/src/components/pullRequest/pullRequestIcons.tsx";
import { stackedThreadToast, toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import type { ThreadDeployStatus } from "../../../../apps/web/src/product/releaseActions.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { startThreadRelease } from "./useCueReleases.ts";

function formatElapsedShort(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h`;
}

export function ElapsedLabel(props: { readonly startedAt: string | null | undefined }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks leaf elapsed timer while visible without re-rendering the sidebar
  useEffect(() => {
    if (!props.startedAt) return;
    let intervalId: number | null = null;
    const stop = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const start = () => {
      if (intervalId !== null || document.visibilityState !== "visible") return;
      intervalId = window.setInterval(() => setNowMs(Date.now()), 5_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
        start();
      } else {
        stop();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [props.startedAt]);

  const text = formatElapsedShort(props.startedAt, nowMs);
  if (!text) return null;
  return (
    <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
      {text}
    </span>
  );
}

type NormalizedReleaseStatus = "running" | "queued" | "succeeded" | "failed";

function readReleaseStatus(job: ReleaseJob): NormalizedReleaseStatus {
  const status: string = job.status;
  if (status === "queued") return "queued";
  if (status === "running") return "running";
  if (status === "failed") return "failed";
  return "succeeded";
}

function readReleaseQueuePosition(job: ReleaseJob, fallbackPosition: number): number {
  const candidate = Reflect.get(job, "queuePosition");
  if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
    return Math.floor(candidate);
  }
  return fallbackPosition;
}

function isRestartReadyJob(job: ReleaseJob): boolean {
  if (readReleaseStatus(job) !== "succeeded") return false;
  if (job.canRestart === true) return true;
  if (job.kind !== "deploy") return false;
  const statusText = `${job.summary ?? ""} ${job.step}`;
  return /restart/i.test(statusText);
}

export interface DeployQueueSummary {
  readonly runningJobs: ReadonlyArray<ReleaseJob>;
  readonly queuedJobs: ReadonlyArray<ReleaseJob>;
  readonly restartJobs: ReadonlyArray<ReleaseJob>;
  readonly failedJobs: ReadonlyArray<ReleaseJob>;
  readonly showReadyToDeploy: boolean;
  readonly activeCount: number;
  readonly totalCount: number;
}

export function summarizeDeployQueue(input: {
  readonly releases: ReadonlyArray<ReleaseJob>;
  readonly deployStatus: ThreadDeployStatus | null;
  readonly deployNudgeKey: string | null;
  readonly dismissedDeployKey: string | null;
  readonly threadId: ThreadId;
}): DeployQueueSummary {
  const runningJobs: ReleaseJob[] = [];
  const queuedJobs: ReleaseJob[] = [];
  const restartJobs: ReleaseJob[] = [];
  const failedJobs: ReleaseJob[] = [];

  for (const job of input.releases) {
    const status = readReleaseStatus(job);
    if (status === "running") {
      runningJobs.push(job);
    } else if (status === "queued") {
      queuedJobs.push(job);
    } else if (status === "failed") {
      failedJobs.push(job);
    } else if (isRestartReadyJob(job)) {
      restartJobs.push(job);
    }
  }

  const activeJobs = [...runningJobs, ...queuedJobs];
  const hasActiveProjectRelease =
    input.deployStatus !== null &&
    activeJobs.some(
      (job) =>
        (input.deployStatus?.projectId !== null &&
          job.projectId === input.deployStatus?.projectId) ||
        job.threadId === input.threadId,
    );

  const showReadyToDeploy = Boolean(
    input.deployStatus &&
    input.deployStatus.hasDeployScript &&
    input.deployStatus.projectId &&
    input.deployStatus.undeployedCommits > 0 &&
    !input.deployStatus.deploying &&
    input.deployNudgeKey &&
    input.dismissedDeployKey !== input.deployNudgeKey &&
    !hasActiveProjectRelease,
  );

  const activeCount = runningJobs.length + queuedJobs.length;
  const totalCount =
    activeCount + restartJobs.length + failedJobs.length + (showReadyToDeploy ? 1 : 0);

  return {
    runningJobs,
    queuedJobs,
    restartJobs,
    failedJobs,
    showReadyToDeploy,
    activeCount,
    totalCount,
  };
}

export interface SidebarDeployQueueSectionProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly summary: DeployQueueSummary;
  readonly deployStatus: ThreadDeployStatus | null;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onDismissRelease: (id: string) => Promise<void>;
  readonly onDismissReadyDeploy: () => void;
}

export function SidebarDeployQueueSection(props: SidebarDeployQueueSectionProps) {
  const gt = useGT();
  const [restartingJobId, setRestartingJobId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [startingReadyDeploy, setStartingReadyDeploy] = useState(false);

  const { summary, deployStatus } = props;
  if (summary.totalCount === 0) return null;

  const triggerRelease = async (threadId: ThreadId, kind: ReleaseJobKind): Promise<boolean> => {
    try {
      await startThreadRelease(props.environmentId, threadId, kind);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title:
            kind === "merge" ? gt("Merging to main in background") : gt("Deploying in background"),
        }),
      );
      return true;
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: kind === "merge" ? gt("Couldn't start merge") : gt("Couldn't start deploy"),
          description: error instanceof Error ? error.message : gt("Try again."),
        }),
      );
      return false;
    }
  };

  const handleRestart = async (job: ReleaseJob) => {
    if (restartingJobId === job.id) return;
    setRestartingJobId(job.id);
    try {
      const res = await readTasksWebClient(props.environmentId).bots.restartReleaseApp({
        id: job.id,
      });
      void props.onDismissRelease(job.id);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt("Restarting {project}", { project: job.projectTitle }),
          description: res.detail,
        }),
      );
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Couldn't restart {project}", { project: job.projectTitle }),
          description: error instanceof Error ? error.message : gt("Try again."),
        }),
      );
    } finally {
      setRestartingJobId((cur) => (cur === job.id ? null : cur));
    }
  };

  const handleRetry = async (job: ReleaseJob) => {
    if (retryingJobId === job.id) return;
    setRetryingJobId(job.id);
    try {
      const started = await triggerRelease(job.threadId, job.kind);
      if (started) {
        void props.onDismissRelease(job.id);
      }
    } finally {
      setRetryingJobId((cur) => (cur === job.id ? null : cur));
    }
  };

  const handleStartReadyDeploy = async () => {
    if (startingReadyDeploy) return;
    setStartingReadyDeploy(true);
    try {
      await triggerRelease(props.threadId, "deploy");
    } finally {
      setStartingReadyDeploy(false);
    }
  };

  const headerDotClass =
    summary.activeCount > 0
      ? "bg-info"
      : summary.failedJobs.length > 0
        ? "bg-error"
        : summary.restartJobs.length > 0
          ? "bg-success"
          : "bg-muted-foreground/60";

  return (
    <section aria-label={gt("Merge & deploy queue")} className="flex shrink-0 flex-col gap-1.5">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <span className={cn("size-1.5 shrink-0 rounded-full", headerDotClass)} />
          <span className="text-[11px] font-medium tracking-[0.06em] text-muted-foreground uppercase">
            {gt("Merge & deploy queue")}
          </span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {summary.totalCount}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        {summary.runningJobs.map((job) => {
          const branch = job.branch.trim();
          return (
            <button
              key={`deploy-run:${job.id}`}
              type="button"
              onClick={() => props.onOpenThread(props.environmentId, job.threadId)}
              className="flex w-full flex-col gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent/55"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {job.kind === "merge" ? (
                    <PullRequestGlyph.merged className="size-3.5 shrink-0 text-info-foreground" />
                  ) : (
                    <RocketIcon className="size-3.5 shrink-0 text-info-foreground" />
                  )}
                  <span className="truncate text-[13px] leading-snug font-medium text-foreground">
                    {job.kind === "merge" ? gt("Merging") : gt("Deploying")} {job.projectTitle}
                  </span>
                </div>
                <ElapsedLabel startedAt={job.startedAt} />
              </div>
              {branch ? (
                <span className="truncate pl-5.5 font-mono text-[11px] text-muted-foreground">
                  {branch}
                </span>
              ) : null}
              <p className="truncate pl-5.5 font-mono text-[11px] text-info-foreground">
                {job.step}
              </p>
              <p className="pl-5.5 text-[11px] text-muted-foreground">
                {gt("Running in background. Wait to finish before restarting.")}
              </p>
            </button>
          );
        })}

        {summary.queuedJobs.map((job, idx) => {
          const branch = job.branch.trim();
          const position = readReleaseQueuePosition(job, summary.runningJobs.length + idx + 1);
          return (
            <button
              key={`deploy-queued:${job.id}`}
              type="button"
              onClick={() => props.onOpenThread(props.environmentId, job.threadId)}
              className="flex w-full flex-col gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent/55"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {job.kind === "merge" ? (
                    <PullRequestGlyph.merged className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <RocketIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate text-[13px] leading-snug font-medium text-foreground">
                    {job.kind === "merge" ? gt("Merging") : gt("Deploying")} {job.projectTitle}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                    {gt("Queued #{position}", { position })}
                  </span>
                  <ElapsedLabel startedAt={job.startedAt} />
                </div>
              </div>
              {branch ? (
                <span className="truncate pl-5.5 font-mono text-[11px] text-muted-foreground">
                  {branch}
                </span>
              ) : null}
              <p className="truncate pl-5.5 font-mono text-[11px] text-info-foreground">
                {job.step}
              </p>
            </button>
          );
        })}

        {summary.restartJobs.map((job) => {
          const isRestarting = restartingJobId === job.id;
          return (
            <div
              key={`deploy-restart:${job.id}`}
              className="flex flex-col gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="size-1.5 shrink-0 rounded-full bg-success" />
                  <span className="truncate text-[13px] leading-snug font-medium text-foreground">
                    {gt("Restart {project}", { project: job.projectTitle })}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={isRestarting}
                    onClick={() => void handleRestart(job)}
                    className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <RotateCwIcon className="size-3" />
                    <span>{isRestarting ? gt("Restarting…") : gt("Restart")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void props.onDismissRelease(job.id)}
                    aria-label={gt("Dismiss release")}
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              </div>
              <p className="truncate pl-3.5 text-[11px] text-muted-foreground">
                {job.summary ?? job.step}
              </p>
            </div>
          );
        })}

        {summary.failedJobs.map((job) => {
          const isRetrying = retryingJobId === job.id;
          return (
            <div
              key={`deploy-err:${job.id}`}
              className="flex flex-col gap-1 rounded-lg border border-error/30 bg-error-surface/65 px-2.5 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => props.onOpenThread(props.environmentId, job.threadId)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <AlertCircleIcon className="size-3.5 shrink-0 text-error-foreground" />
                  <span className="truncate text-[13px] leading-snug font-medium text-error-foreground">
                    {job.kind === "merge"
                      ? gt("Merge failed · {project}", { project: job.projectTitle })
                      : gt("Deploy failed · {project}", { project: job.projectTitle })}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={isRetrying}
                    onClick={() => void handleRetry(job)}
                    className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {isRetrying ? gt("Retrying…") : gt("Retry")}
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onOpenThread(props.environmentId, job.threadId)}
                    className="rounded-md border border-error/30 bg-card/80 px-2 py-1 text-xs font-medium text-error-foreground transition-colors hover:bg-card"
                  >
                    {gt("Open")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void props.onDismissRelease(job.id)}
                    aria-label={gt("Dismiss release")}
                    className="rounded p-1 text-error-foreground/75 transition-colors hover:bg-error/15 hover:text-error-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              </div>
              <p className="truncate pl-5.5 text-[11px] text-error-foreground/80">
                {job.error ?? job.step}
              </p>
            </div>
          );
        })}

        {summary.showReadyToDeploy && deployStatus ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-xs">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-2">
                <RocketIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-[13px] leading-snug font-medium text-foreground">
                  {deployStatus.projectTitle}
                </span>
              </div>
              <span className="truncate pl-5.5 text-xs text-muted-foreground">
                {deployStatus.undeployedCommits === 1
                  ? gt("1 commit ready")
                  : gt("{count} commits ready", { count: deployStatus.undeployedCommits })}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={startingReadyDeploy}
                onClick={() => void handleStartReadyDeploy()}
                className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {startingReadyDeploy ? gt("Starting…") : gt("Merge & Deploy")}
              </button>
              <button
                type="button"
                onClick={() => props.onDismissReadyDeploy()}
                aria-label={gt("Dismiss deploy notice")}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
