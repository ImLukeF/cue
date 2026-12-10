import type {
  EnvironmentThreadShell,
  EnvironmentThreadStructure,
} from "@t3tools/client-runtime/state/models";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import { deriveProviderSubagentStatus } from "@t3tools/client-runtime/state/thread-execution";
import {
  isOrchestrationV2WorkActive,
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";

export interface SubagentStatusHint {
  readonly status:
    | "pending"
    | "running"
    | "waiting"
    | "idle"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted"
    | "rolled_back";
  readonly startedAt?: string | null;
  readonly progress?: string | null;
  readonly prompt?: string | null;
  readonly result?: string | null;
  readonly driver?: ProviderDriverKind | null;
  readonly providerInstanceId?: ProviderInstanceId | null;
}

export interface ThreadPlainState {
  readonly label: string;
  readonly tone: "working" | "waiting" | "done" | "error" | "idle";
  readonly active: boolean;
  readonly rank: number;
  readonly needsUser?: boolean;
  readonly startedAt?: string | null;
  readonly activityDetail?: string | null;
}

export interface LiveThreadEntry {
  readonly shell: EnvironmentThreadShell;
  readonly state: ThreadPlainState;
}

export interface GroupedLiveThreads {
  readonly needsYou: ReadonlyArray<LiveThreadEntry>;
  readonly working: ReadonlyArray<LiveThreadEntry>;
  readonly recent: ReadonlyArray<LiveThreadEntry>;
}

export const CUE_USER_DISPLAY_NAME_STORAGE_KEY = "cue:user-display-name";

const CUE_USER_DISPLAY_NAME_EVENT = "cue:user-display-name-change";
const MAX_USER_DISPLAY_NAME_LENGTH = 32;

export function sanitizeUserDisplayName(raw: string): string | null {
  const collapsed = raw.trim().replaceAll(/\s+/g, " ");
  if (!collapsed) return null;
  const capped = collapsed.slice(0, MAX_USER_DISPLAY_NAME_LENGTH).trim();
  return capped.length > 0 ? capped : null;
}

export function readSavedUserDisplayName(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CUE_USER_DISPLAY_NAME_STORAGE_KEY);
    if (raw === null) return null;
    return sanitizeUserDisplayName(raw) ?? "";
  } catch {
    return null;
  }
}

export function writeSavedUserDisplayName(name: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (name === null) {
      window.localStorage.removeItem(CUE_USER_DISPLAY_NAME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        CUE_USER_DISPLAY_NAME_STORAGE_KEY,
        sanitizeUserDisplayName(name) ?? "",
      );
    }
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
  try {
    window.dispatchEvent(new Event(CUE_USER_DISPLAY_NAME_EVENT));
  } catch {
    // Ignore environments without Event dispatch support.
  }
}

export function subscribeUserDisplayName(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CUE_USER_DISPLAY_NAME_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(CUE_USER_DISPLAY_NAME_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CUE_USER_DISPLAY_NAME_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

const GENERIC_USERNAMES = new Set([
  "root",
  "admin",
  "administrator",
  "user",
  "ubuntu",
  "debian",
  "runner",
  "ec2-user",
  "developer",
  "vscode",
  "node",
  "codespace",
  "workspace",
  "guest",
  "default",
]);

/** Infers a personal first name from local home paths like /Users/alex/... when available. */
export function inferUserFirstName(paths: ReadonlyArray<string | null | undefined>): string | null {
  for (const raw of paths) {
    if (!raw) continue;
    const match = /^\/(?:Users|home)\/([^/]+)/i.exec(raw.trim());
    const segment = match?.[1]?.trim();
    if (!segment) continue;
    const lower = segment.toLowerCase();
    if (GENERIC_USERNAMES.has(lower)) continue;
    const cleaned = segment.split(/[._\-\s]+/)[0];
    if (!cleaned || cleaned.length < 2 || !/^[a-zA-Z]+$/.test(cleaned)) continue;
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
  }
  return null;
}

export type SidebarGreetingPeriod = "welcome_back" | "morning" | "afternoon" | "evening";

export function resolveSidebarGreetingPeriod(
  hour: number,
  returningFromIdle = false,
): SidebarGreetingPeriod {
  if (returningFromIdle) return "welcome_back";
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  return "evening";
}

/** Compact editorial greeting for the top of the right sidebar. */
export function formatSidebarGreeting(
  hour: number,
  firstName: string | null,
  returningFromIdle = false,
): string {
  switch (resolveSidebarGreetingPeriod(hour, returningFromIdle)) {
    case "welcome_back":
      return firstName ? `Welcome back, ${firstName}.` : "Welcome back.";
    case "morning":
      return firstName ? `Morning, ${firstName}.` : "Good morning.";
    case "afternoon":
      return firstName ? `Afternoon, ${firstName}.` : "Good afternoon.";
    case "evening":
      return firstName ? `Evening, ${firstName}.` : "Good evening.";
  }
}

/** True when a recently finished, unsettled thread sits on a branch or worktree ready to merge/deploy. */
export function isReadyToShipThread(
  entry: LiveThreadEntry,
  deployStatus?: {
    readonly hasDeployScript: boolean;
    readonly undeployedCommits: number;
    readonly deploying: boolean;
  } | null,
): boolean {
  if (
    entry.state.tone !== "done" ||
    entry.shell.settledAt !== null ||
    (entry.shell.branch === null && entry.shell.worktreePath === null)
  ) {
    return false;
  }
  if (deployStatus === undefined) return true;
  if (deployStatus === null) return false;
  return (
    deployStatus.hasDeployScript && deployStatus.undeployedCommits > 0 && !deployStatus.deploying
  );
}

/** Single-line context snippet from the thread's latest error or visible message. */
export function extractLatestSnippet(shell: EnvironmentThreadShell, maxLength = 96): string | null {
  const raw =
    shell.runtime?.lastError ??
    shell.source.lastError ??
    shell.source.latestVisibleMessage?.text ??
    null;
  if (!raw) return null;
  const collapsed = raw
    .replaceAll(/```[\s\S]*?```/g, " ")
    .replaceAll(/[#*_`>[\]]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (!collapsed) return null;
  return collapsed.length > maxLength
    ? `${collapsed.slice(0, maxLength - 1).trimEnd()}…`
    : collapsed;
}

/** Splits top-level live threads into Needs you / Working / Recent buckets for the Live sidebar. */
export function groupLiveThreads(entries: ReadonlyArray<LiveThreadEntry>): GroupedLiveThreads {
  const needsYou: LiveThreadEntry[] = [];
  const working: LiveThreadEntry[] = [];
  const recent: LiveThreadEntry[] = [];

  for (const entry of entries) {
    if (entry.state.needsUser || entry.state.tone === "error") {
      needsYou.push(entry);
    } else if (entry.state.active) {
      working.push(entry);
    } else {
      recent.push(entry);
    }
  }

  return { needsYou, working, recent };
}

export interface DescribeThreadContext {
  readonly subagentHint?: SubagentStatusHint | null;
  readonly parentShell?: EnvironmentThreadShell | null;
  readonly projection?: EnvironmentThreadStructure | null;
}

function collapseLine(raw: string | null | undefined, maxLength = 72): string | null {
  if (!raw) return null;
  const firstNonEmpty = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstNonEmpty) return null;
  const collapsed = firstNonEmpty.replaceAll(/\s+/g, " ").trim();
  if (!collapsed) return null;
  return collapsed.length > maxLength
    ? `${collapsed.slice(0, maxLength - 1).trimEnd()}…`
    : collapsed;
}

function basenameOfPath(raw: string): string {
  const normalized = raw.replaceAll("\\", "/").replace(/\/+$/, "");
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

function extractDynamicToolDetail(
  toolName: string | null,
  input: unknown,
  viewedImagePath?: string,
): string | null {
  if (viewedImagePath) {
    return `Viewing ${basenameOfPath(viewedImagePath)}`;
  }
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    if (typeof record.toolSummary === "string" && record.toolSummary.trim()) {
      return collapseLine(record.toolSummary);
    }
    const targetPath =
      typeof record.Path === "string"
        ? record.Path
        : typeof record.path === "string"
          ? record.path
          : typeof record.file_path === "string"
            ? record.file_path
            : null;
    if (targetPath && toolName) {
      const lower = toolName.toLowerCase();
      const base = basenameOfPath(targetPath);
      if (lower.includes("read")) return `Reading ${base}`;
      if (lower.includes("edit") || lower.includes("write")) return `Editing ${base}`;
      return `${toolName}: ${base}`;
    }
    const query =
      typeof record.query === "string"
        ? record.query
        : typeof record.Query === "string"
          ? record.Query
          : typeof record.pattern === "string"
            ? record.pattern
            : null;
    if (query) {
      return collapseLine(`Searching ${query}`);
    }
    const command =
      typeof record.CommandLine === "string"
        ? record.CommandLine
        : typeof record.command === "string"
          ? record.command
          : null;
    if (command) {
      return collapseLine(`$ ${command}`);
    }
  }
  if (!toolName) return null;
  const cleanName = toolName.replace(/^mcp_[^_]+_/, "").replaceAll("_", " ");
  return collapseLine(`Running ${cleanName}`);
}

/** Extracts a concise, human-readable current step for a live working thread. */
export function extractWorkingActivityDetail(
  shell: EnvironmentThreadShell,
  projection?: EnvironmentThreadStructure | null,
): string | null {
  const activeRunId = shell.runtime?.activeRunId ?? shell.latestRun?.runId ?? null;
  const turnItems = projection?.projection.turnItems;
  if (turnItems && turnItems.length > 0) {
    let fallbackDetail: string | null = null;
    for (let i = turnItems.length - 1; i >= 0; i -= 1) {
      const item = turnItems[i];
      if (!item) continue;
      if (activeRunId && item.runId !== null && item.runId !== activeRunId) {
        if (fallbackDetail) break;
        continue;
      }
      switch (item.type) {
        case "command_execution": {
          const cmd = collapseLine(item.input, 68);
          if (cmd) return `$ ${cmd}`;
          break;
        }
        case "file_change": {
          return `Editing ${basenameOfPath(item.fileName)}`;
        }
        case "file_search": {
          const pattern = collapseLine(item.pattern, 56);
          return pattern ? `Searching ${pattern}` : "Searching files";
        }
        case "web_search": {
          const query = collapseLine(item.patterns?.[0], 56);
          return query ? `Searching web: ${query}` : "Searching web";
        }
        case "subagent": {
          const detail = subagentCardDetail(item.progress ?? item.prompt);
          return detail ? `Subagent: ${collapseLine(detail, 58) ?? detail}` : "Running subagent";
        }
        case "todo_list": {
          const runningStep = item.steps.find((step) => step.status === "running");
          const stepText = collapseLine(runningStep?.text ?? item.explanation, 68);
          if (stepText) return stepText;
          break;
        }
        case "dynamic_tool": {
          const detail = extractDynamicToolDetail(item.toolName, item.input, item.viewedImagePath);
          if (detail) return detail;
          break;
        }
        case "approval_request":
          return "Waiting for approval";
        case "user_input_request":
          return "Waiting for your reply";
        case "assistant_message":
          if (item.streaming && !fallbackDetail) fallbackDetail = "Writing reply…";
          break;
        case "reasoning":
          if (!fallbackDetail) fallbackDetail = "Thinking…";
          break;
        default:
          break;
      }
    }
    if (fallbackDetail) return fallbackDetail;
  }

  const runningSubagent = projection?.projection.subagents.find((subagent) =>
    isOrchestrationV2WorkActive(subagent.status),
  );
  if (runningSubagent) {
    const label = collapseLine(
      runningSubagent.progress ?? runningSubagent.title ?? runningSubagent.prompt,
      60,
    );
    return label ? `Subagent: ${label}` : "Running subagent";
  }

  const pendingTask = shell.pendingBackgroundTasks.find((task) => task.description?.trim());
  if (pendingTask?.description) {
    return collapseLine(pendingTask.description, 68);
  }

  if (shell.goal?.lastCheck?.trim()) {
    return collapseLine(shell.goal.lastCheck, 68);
  }
  if (shell.goal?.objective?.trim()) {
    return collapseLine(shell.goal.objective, 68);
  }

  return null;
}

export interface InlineSubagentEntry {
  readonly key: string;
  readonly id: EnvironmentThreadShell["id"] | null;
  readonly environmentId: EnvironmentThreadShell["environmentId"];
  readonly providerEnvironmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly driver: ProviderDriverKind | null;
  readonly title: string;
  readonly detail: string | null;
  readonly tone: ThreadPlainState["tone"];
}

/** Collects active subagents declared directly on a parent projection (even before a child shell exists). */
export function extractActiveProjectionSubagents(
  projection: EnvironmentThreadStructure | null | undefined,
): ReadonlyArray<InlineSubagentEntry> {
  if (!projection) return [];
  const entries: InlineSubagentEntry[] = [];
  for (const subagent of projection.projection.subagents) {
    if (!isOrchestrationV2WorkActive(subagent.status)) continue;
    const rawTitle = subagent.title?.trim() || subagent.prompt.trim() || "Subagent";
    const title = formatSubagentDisplayTitle(rawTitle);
    const rawDetail = subagentCardDetail(subagent.progress ?? subagent.prompt);
    const detail =
      rawDetail && rawDetail.trim().toLowerCase() !== title.trim().toLowerCase()
        ? collapseLine(rawDetail, 64)
        : null;
    entries.push({
      key: subagent.childThreadId
        ? `${projection.environmentId}:${subagent.childThreadId}`
        : `${projection.environmentId}:sub:${subagent.id}`,
      id: subagent.childThreadId,
      environmentId: projection.environmentId,
      providerEnvironmentId: subagent.remoteChild?.environmentId ?? projection.environmentId,
      providerInstanceId:
        subagent.modelSelection?.instanceId ?? subagent.providerInstanceId ?? null,
      driver: subagent.remoteChild === undefined ? (subagent.driver ?? null) : null,
      title,
      detail,
      tone: subagent.status === "waiting" ? "waiting" : "working",
    });
  }
  return entries;
}

export function isBotThreadId(id: string): boolean {
  return id.startsWith("bot-chat:") || id.startsWith("bot-chat-");
}

export function isSubagentThread(
  shell: Pick<EnvironmentThreadShell, "lineage" | "delegatedFrom">,
): boolean {
  return shell.lineage.relationshipToParent === "subagent" || shell.delegatedFrom !== null;
}

function isActiveRunStatus(status: string | null | undefined): boolean {
  return (
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "queued" ||
    status === "waiting"
  );
}

function isActiveHintStatus(status: SubagentStatusHint["status"] | null | undefined): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

function isStoppedStatus(status: string | null | undefined): boolean {
  return status === "interrupted" || status === "cancelled" || status === "rolled_back";
}

function parentTracksChildAsPending(
  parentShell: EnvironmentThreadShell | null | undefined,
  childShell: EnvironmentThreadShell,
): boolean {
  if (!parentShell) return false;
  return parentShell.pendingBackgroundTasks.some(
    (task) => task.kind === "subagent" && task.childThreadId === childShell.id,
  );
}

/**
 * Extracts live native subagent statuses from loaded parent (or child) thread projections.
 * Provider-native subagents have no Orchestrator runs, so their status lives on the parent's
 * `projection.subagents` and the child's runless `root_turn` node rather than its shell.
 */
export function buildSubagentStatusHints(
  projections: ReadonlyArray<EnvironmentThreadStructure | null | undefined>,
): ReadonlyMap<string, SubagentStatusHint> {
  const hints = new Map<
    string,
    { readonly hint: SubagentStatusHint; readonly updatedMs: number }
  >();

  const record = (key: string, hint: SubagentStatusHint, updatedMs: number) => {
    const existing = hints.get(key);
    if (!existing) {
      hints.set(key, { hint, updatedMs });
      return;
    }
    const existingActive = isOrchestrationV2WorkActive(existing.hint.status);
    const nextActive = isOrchestrationV2WorkActive(hint.status);
    if (nextActive && !existingActive) {
      hints.set(key, { hint, updatedMs });
      return;
    }
    if (existingActive && !nextActive) return;
    if (updatedMs >= existing.updatedMs) {
      hints.set(key, { hint, updatedMs });
    }
  };

  for (const entry of projections) {
    if (!entry) continue;
    const { environmentId, projection } = entry;
    for (const subagent of projection.subagents) {
      if (subagent.childThreadId === null) continue;
      record(
        `${environmentId}:${subagent.childThreadId}`,
        {
          status: subagent.status,
          startedAt: subagent.startedAt === null ? null : DateTime.formatIso(subagent.startedAt),
          progress: subagent.progress ?? null,
          prompt: subagent.prompt || null,
          result: subagent.result ?? null,
          driver: subagent.driver ?? null,
          providerInstanceId:
            subagent.modelSelection?.instanceId ?? subagent.providerInstanceId ?? null,
        },
        DateTime.toEpochMillis(subagent.updatedAt),
      );
    }

    if (isProviderNativeSubagentThread(projection.thread)) {
      const nativeStatus = deriveProviderSubagentStatus(projection);
      if (nativeStatus !== null) {
        const key = `${environmentId}:${projection.thread.id}`;
        if (!hints.has(key)) {
          hints.set(key, {
            hint: {
              status: nativeStatus.status,
              startedAt: nativeStatus.startedAt,
            },
            updatedMs: 0,
          });
        }
      }
    }
  }

  return new Map(Array.from(hints, ([key, value]) => [key, value.hint]));
}

function resolveSubagentActivityDetail(
  shell: EnvironmentThreadShell,
  state: Pick<ThreadPlainState, "tone" | "active">,
  context?: DescribeThreadContext,
): string | null {
  const hint = context?.subagentHint ?? null;
  const rawTitle = shell.title.trim().toLowerCase();
  const sourceTitle = shell.source.title.trim().toLowerCase();
  const displayTitle = formatSubagentDisplayTitle(shell.title).trim().toLowerCase();

  const pick = (candidate: string | null | undefined): string | null => {
    const cleaned = subagentCardDetail(candidate);
    if (!cleaned) return null;
    const normalized = cleaned.trim().toLowerCase();
    const normalizedDisplay = formatSubagentDisplayTitle(cleaned).trim().toLowerCase();
    if (
      normalized === rawTitle ||
      normalized === sourceTitle ||
      normalized === displayTitle ||
      normalizedDisplay === displayTitle
    ) {
      return null;
    }
    return cleaned;
  };

  if (state.tone === "error") {
    return (
      pick(hint?.result) ??
      pick(shell.runtime?.lastError) ??
      pick(shell.source.lastError) ??
      pick(hint?.progress) ??
      pick(hint?.prompt)
    );
  }

  if (state.active) {
    const matchingPendingTask = context?.parentShell?.pendingBackgroundTasks.find(
      (task) => task.kind === "subagent" && task.childThreadId === shell.id,
    );
    return pick(hint?.progress) ?? pick(hint?.prompt) ?? pick(matchingPendingTask?.description);
  }

  return null;
}

function describeThreadPlainlyBase(
  shell: EnvironmentThreadShell,
  context?: DescribeThreadContext,
): ThreadPlainState {
  const hint = context?.subagentHint ?? null;
  const runStatus =
    shell.source.activityRunStatus ??
    shell.runtime?.status ??
    shell.latestRun?.status ??
    shell.source.status ??
    "idle";

  if (
    runStatus === "failed" ||
    shell.latestRun?.status === "failed" ||
    Boolean(shell.runtime?.lastError) ||
    Boolean(shell.source.lastError) ||
    hint?.status === "failed"
  ) {
    return { label: "Error", tone: "error", active: false, rank: 0, needsUser: true };
  }
  if (shell.hasPendingApprovals || shell.pendingSubagentRequest === "approval") {
    return { label: "Needs approval", tone: "waiting", active: true, rank: 1, needsUser: true };
  }
  if (shell.hasPendingUserInput || shell.pendingSubagentRequest === "user_input") {
    return { label: "Waiting on you", tone: "waiting", active: true, rank: 1, needsUser: true };
  }
  if (shell.hasActionableProposedPlan && !isSubagentThread(shell)) {
    return { label: "Plan ready", tone: "waiting", active: false, rank: 1, needsUser: true };
  }

  const holdsBackground = backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks);

  if (isSubagentThread(shell)) {
    const hasOwnRun = shell.latestRun !== null || shell.source.activityRunStatus != null;

    if (
      isActiveRunStatus(shell.source.activityRunStatus ?? shell.runtime?.status) ||
      holdsBackground
    ) {
      return {
        label: "Working",
        tone: "working",
        active: true,
        rank: 2,
        startedAt:
          shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? shell.createdAt,
      };
    }

    if (
      isActiveHintStatus(hint?.status) ||
      parentTracksChildAsPending(context?.parentShell, shell)
    ) {
      return {
        label: "Working",
        tone: "working",
        active: true,
        rank: 2,
        startedAt: hint?.startedAt ?? shell.createdAt,
      };
    }

    if (hasOwnRun) {
      const ownStatus = shell.runtime?.status ?? shell.latestRun?.status;
      if (isActiveRunStatus(ownStatus)) {
        return {
          label: "Working",
          tone: "working",
          active: true,
          rank: 2,
          startedAt:
            shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? shell.createdAt,
        };
      }
      if (isStoppedStatus(ownStatus)) {
        return { label: "Stopped", tone: "idle", active: false, rank: 4 };
      }
      return { label: "Done", tone: "done", active: false, rank: 3 };
    }

    if (isStoppedStatus(hint?.status)) {
      return { label: "Stopped", tone: "idle", active: false, rank: 4 };
    }

    // Provider-native subagents report "idle" (Antigravity) or "completed" when finished,
    // and have no shell runs once settled.
    return { label: "Done", tone: "done", active: false, rank: 3 };
  }

  if (runStatus === "preparing" || runStatus === "starting") {
    return {
      label: "Thinking",
      tone: "working",
      active: true,
      rank: 2,
      startedAt: shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? null,
    };
  }
  if (runStatus === "running" || runStatus === "queued" || runStatus === "waiting") {
    return {
      label: "Working",
      tone: "working",
      active: true,
      rank: 2,
      startedAt: shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? null,
    };
  }
  if (holdsBackground) {
    return {
      label: "Waiting",
      tone: "waiting",
      active: true,
      rank: 2,
      startedAt: shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? null,
    };
  }
  if (runStatus === "completed" || shell.latestRun?.status === "completed") {
    return { label: "Done", tone: "done", active: false, rank: 3 };
  }
  if (isStoppedStatus(runStatus)) {
    return { label: "Stopped", tone: "idle", active: false, rank: 4 };
  }
  return { label: "Idle", tone: "idle", active: false, rank: 5 };
}

export function describeThreadPlainly(
  shell: EnvironmentThreadShell,
  context?: DescribeThreadContext,
): ThreadPlainState {
  const state = describeThreadPlainlyBase(shell, context);
  if (isSubagentThread(shell)) {
    return {
      ...state,
      activityDetail: resolveSubagentActivityDetail(shell, state, context),
    };
  }
  if (!state.active) return state;
  return {
    ...state,
    activityDetail: extractWorkingActivityDetail(shell, context?.projection),
  };
}

export function summarizeLiveThreadsStatus(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  subagentHints?: ReadonlyMap<string, SubagentStatusHint>,
): {
  readonly workingThreads: number;
  readonly waitingThreads: number;
  readonly errorThreads: number;
  readonly runningSubagents: number;
} {
  const shellByKey = new Map<string, EnvironmentThreadShell>();
  for (const shell of shells) {
    shellByKey.set(`${shell.environmentId}:${shell.id}`, shell);
  }

  let workingThreads = 0;
  let waitingThreads = 0;
  let errorThreads = 0;
  let runningSubagents = 0;

  for (const shell of shells) {
    if (isBotThreadId(shell.id) || shell.archivedAt !== null) continue;
    const key = `${shell.environmentId}:${shell.id}`;
    const parentShell = shell.lineage.parentThreadId
      ? (shellByKey.get(`${shell.environmentId}:${shell.lineage.parentThreadId}`) ?? null)
      : null;
    const state = describeThreadPlainly(shell, {
      subagentHint: subagentHints?.get(key) ?? null,
      parentShell,
    });

    if (isSubagentThread(shell)) {
      if (state.active) runningSubagents += 1;
      continue;
    }

    if (shell.settledAt !== null && !state.active && state.tone !== "error") continue;
    if (state.tone === "error") {
      errorThreads += 1;
    } else if (state.tone === "waiting") {
      waitingThreads += 1;
    } else if (state.active) {
      workingThreads += 1;
    }
  }

  return { workingThreads, waitingThreads, errorThreads, runningSubagents };
}
