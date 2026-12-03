import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  ChatAttachmentId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
  TrimmedString,
  type EnvironmentId,
  type OrchestrationV2ThreadProjection,
  type RunId,
  type ThreadId,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { TaskTag } from "@t3tools/tasks-contracts/v1";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useGT } from "gt-react";

import { readComposerImageBytes } from "../../../../apps/web/src/components/chat/composerAttachmentFiles.ts";
import {
  useComposerDraftStore,
  type ComposerImageAttachment,
} from "../../../../apps/web/src/composerDraftStore.ts";
import { setAppearanceMode } from "../../../../apps/web/src/hooks/useTheme.ts";
import { newMessageId, newThreadId } from "../../../../apps/web/src/lib/utils.ts";
import {
  readThreadDeployStatus,
  registerReleaseTrigger,
  setThreadDeployStatus,
  updateProjectDeployStatus,
  type ThreadDeployStatus,
} from "../../../../apps/web/src/product/releaseActions.ts";
import {
  deriveProviderInstanceEntries,
  resolveDefaultProviderModelSelection,
  resolveProjectDefaultProviderModelSelection,
} from "../../../../apps/web/src/providerInstances.ts";
import { rightPanelHostRef, useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { appAtomRegistry } from "../../../../apps/web/src/rpc/atomRegistry.ts";
import { useAppleSpeechLocales } from "../../../../apps/web/src/speech/appleSpeech.ts";
import { subscribeDictationShortcut } from "../../../../apps/web/src/speech/useDictationShortcut.ts";
import {
  useEnvironmentSpeechInput,
  useVoiceTranscriptionDestination,
} from "../../../../apps/web/src/speech/useEnvironmentSpeechInput.ts";
import { chooseAudioDestination } from "../../../../apps/web/src/speech/voiceConsent.ts";
import { useRetainedVoiceInputSession } from "../../../../apps/web/src/speech/voiceInputSession.ts";
import {
  readEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import {
  useActiveSubagentParentProjections,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShells,
} from "../../../../apps/web/src/state/entities.ts";
import { threadProjectionRead } from "../../../../apps/web/src/state/orchestration.ts";
import { projectEnvironment } from "../../../../apps/web/src/state/projects.ts";
import { serverEnvironment } from "../../../../apps/web/src/state/server.ts";
import {
  environmentThreadDetails,
  environmentThreadStateAtom,
  threadEnvironment,
} from "../../../../apps/web/src/state/threads.ts";
import { useAtomQueryRunner } from "../../../../apps/web/src/state/use-atom-query-runner.ts";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { stackedThreadToast, toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import {
  dataUrlToImageFile,
  findMatchingModel,
  findMatchingPlanTask,
  findMatchingProject,
  findMatchingVoice,
  isActivePlanTask,
  normalizeApprovalDecision,
  normalizeInteractionMode,
  normalizeRuntimeMode,
  resolveSettingsRoute,
} from "./cueBotTools.ts";
import {
  buildSubagentStatusHints,
  describeThreadPlainly,
  isBotThreadId,
  isSubagentThread,
  summarizeLiveThreadsStatus,
} from "./cueThreadStatus.ts";
import {
  startElevenLabsLiveSession,
  type ElevenLabsLiveSessionHandle,
  type ElevenLabsLiveToolCall,
} from "./elevenLabsLive.ts";
import { setPanelTaskKey } from "./openTask.ts";
import { startThreadRelease, useCueReleases } from "./useCueReleases.ts";
import {
  buildReleaseDoneBriefing,
  buildReleaseErrorBriefing,
  buildSpokenStatusSummary,
  buildThreadDoneBriefing,
  buildThreadErrorBriefing,
  findMatchingThread,
  parseVoiceAction,
  playListeningChime,
  readActiveVoicePrompt,
  readVoiceBriefingEnabled,
  readVoiceListeningState,
  registerVoiceCommandController,
  setActiveVoicePrompt,
  setVoiceListeningState,
  speakNeuralBriefing,
  stopBriefingSpeech,
  subscribeActiveVoicePrompt,
  subscribeVoiceBriefingEnabled,
  subscribeVoiceListeningState,
  type VoiceBriefingPrompt,
} from "./voiceBriefing.ts";

const AUTO_LISTEN_WINDOW_MS = 7_000;
const MANUAL_LISTEN_WINDOW_MS = 10_000;
const VAD_CHIME_GUARD_MS = 160;
const VAD_SPEECH_START_LEVEL = 0.06;
const VAD_SPEECH_KEEPALIVE_LEVEL = 0.04;
const VAD_SILENCE_LEVEL = 0.03;
const VAD_MIN_SPEECH_MS = 350;
const VAD_SILENCE_STOP_MS = 1_100;
const LIVE_SESSION_IDLE_TIMEOUT_MS = 3_500;
const LIVE_SESSION_RESPONSE_TIMEOUT_MS = 10_000;
const LIVE_SESSION_SPEECH_HOLD_TIMEOUT_MS = 10_000;
const LIVE_SESSION_MAX_DURATION_MS = 90_000;
const LIVE_UNAVAILABLE_COOLDOWN_MS = 60_000;
const GLOBAL_DICTATION_RELEASE_COOLDOWN_MS = 1_500;
const MAX_LIVE_DETAIL_CHARS = 4_000;
const MAX_LIVE_CONTEXT_CHARS = 5_200;
const LIVE_BRIEFING_INITIAL_PROMPT =
  "Give the user a natural, casual 1-2 sentence spoken update on what just happened in the Focus thread above using the Latest update already in context (do not call read_thread). Skip git commits, file paths, and test counts. Don't ask canned menu questions.";

interface LiveTargetThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly shell: ReturnType<typeof useQuietThreadShells>[number] | null;
  readonly detail?: string | null;
}

function readStringParam(
  params: Readonly<Record<string, unknown>>,
  ...keys: ReadonlyArray<string>
): string | null {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function readNumberParam(
  params: Readonly<Record<string, unknown>>,
  ...keys: ReadonlyArray<string>
): number | null {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function readBooleanParam(
  params: Readonly<Record<string, unknown>>,
  ...keys: ReadonlyArray<string>
): boolean | null {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
      if (normalized === "false" || normalized === "0" || normalized === "no") return false;
    }
  }
  return null;
}

function pickBestMatchingPath(
  entries: ReadonlyArray<{ readonly path: string }>,
  fileQuery: string,
): string | null {
  if (entries.length === 0) return null;
  const normalizedQuery = fileQuery.trim().toLowerCase();
  const exactPath = entries.find((entry) => entry.path.toLowerCase() === normalizedQuery);
  if (exactPath) return exactPath.path;
  const exactBasename = entries.find((entry) => {
    const base = entry.path.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
    return base === normalizedQuery;
  });
  return exactBasename?.path ?? entries[0]?.path ?? null;
}

function isLiveUnavailableError(error: unknown): boolean {
  const parts: string[] = [];
  if (typeof error === "string") {
    parts.push(error);
  } else if (error instanceof Error) {
    parts.push(error.message);
  }
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") parts.push(record.message);
    if (typeof record.code === "string") parts.push(record.code);
    if (typeof record.reason === "string") parts.push(record.reason);
    try {
      parts.push(JSON.stringify(record));
    } catch {
      // Ignore non-serializable fields.
    }
  }
  const combined = parts.join(" ");
  return combined.includes("MISSING_CONVAI_PERMISSION") || combined.includes("LIVE_UNSUPPORTED");
}

function clampContextSnippet(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function clampLiveDetail(text: string, maxChars: number): string {
  const stripped = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const base = stripped.length > 0 ? stripped : text.trim();
  if (base.length <= maxChars) return base;
  return `${base.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

type AssistantMessageTurnItem = Extract<
  OrchestrationV2ThreadProjection["turnItems"][number],
  { readonly type: "assistant_message" }
>;

function isActiveStatus(status: string | undefined): boolean {
  return (
    status === "running" ||
    status === "starting" ||
    status === "preparing" ||
    status === "queued" ||
    status === "waiting"
  );
}

function assistantMessageRank(item: AssistantMessageTurnItem): number {
  if (item.phase === "final_answer") return item.delivery === "async" ? 3 : 4;
  if (item.delivery !== "async" && item.phase !== "commentary") return 2;
  if (item.phase !== "commentary") return 1;
  return 0;
}

function extractLatestAssistantText(
  projection: OrchestrationV2ThreadProjection,
  expectedRunId: RunId | null,
): string | null {
  const candidates: AssistantMessageTurnItem[] = [];
  for (const item of projection.turnItems) {
    if (
      item.type === "assistant_message" &&
      item.parentItemId === null &&
      item.text.trim().length > 0
    ) {
      candidates.push(item);
    }
  }

  const runCandidates =
    expectedRunId !== null ? candidates.filter((item) => item.runId === expectedRunId) : [];
  const pool = runCandidates.length > 0 ? runCandidates : candidates;

  let best: AssistantMessageTurnItem | null = null;
  let bestRank = -1;
  for (const candidate of pool) {
    const rank = assistantMessageRank(candidate);
    if (
      best === null ||
      rank > bestRank ||
      (rank === bestRank && candidate.ordinal >= best.ordinal)
    ) {
      best = candidate;
      bestRank = rank;
    }
  }
  if (best !== null) {
    return best.text.trim();
  }

  if (expectedRunId !== null) {
    for (let i = projection.messages.length - 1; i >= 0; i -= 1) {
      const message = projection.messages[i];
      if (
        message &&
        message.role === "assistant" &&
        message.runId === expectedRunId &&
        message.text.trim().length > 0
      ) {
        return message.text.trim();
      }
    }
  }

  for (let i = projection.messages.length - 1; i >= 0; i -= 1) {
    const message = projection.messages[i];
    if (message && message.role === "assistant" && message.text.trim().length > 0) {
      return message.text.trim();
    }
  }

  return null;
}

async function readLatestAssistantMessage(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  expectedRunId: RunId | null,
): Promise<string | null> {
  try {
    const cached = appAtomRegistry.get(environmentThreadStateAtom(environmentId, threadId));
    if (AsyncResult.isSuccess(cached) && Option.isSome(cached.value.data)) {
      const projection = cached.value.data.value;
      const settled =
        expectedRunId !== null
          ? (() => {
              const run = projection.runs.find((entry) => entry.id === expectedRunId);
              if (run?.status !== "completed" && run?.status !== "failed") return false;
              return !projection.turnItems.some(
                (item) =>
                  item.type === "assistant_message" &&
                  item.runId === expectedRunId &&
                  item.streaming,
              );
            })()
          : cached.value.status === "live" &&
            !projection.runs.some((run) => isActiveStatus(run.status));
      if (settled) {
        const text = extractLatestAssistantText(projection, expectedRunId);
        if (text) return text;
      }
    }
  } catch {
    // Fall through to RPC projection read.
  }

  try {
    const result = await runAtomCommand(
      appAtomRegistry,
      threadProjectionRead,
      { environmentId, input: { threadId } },
      { reportFailure: false },
    );
    if (result._tag === "Success") {
      return extractLatestAssistantText(result.value, expectedRunId);
    }
    return null;
  } catch {
    return null;
  }
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/**
 * Registers composer Merge/Deploy buttons, runs automatic voice briefings + auto-listen,
 * and executes all spoken voice actions (both post-briefing and on-demand Talk commands).
 */
export function VoiceBriefingCoordinator() {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const threads = useQuietThreadShells();
  const voiceEnabled = useSyncExternalStore(
    subscribeVoiceBriefingEnabled,
    readVoiceBriefingEnabled,
    () => false,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers composer Merge and Deploy buttons against ReleaseService
  useEffect(() => {
    return registerReleaseTrigger(async (environmentId, threadId, kind) => {
      try {
        await startThreadRelease(environmentId, threadId, kind);
        toastManager.add(
          stackedThreadToast({
            type: "success",
            title:
              kind === "merge"
                ? gt("Merging to main in background")
                : gt("Deploying in background"),
            description: gt("Your thread stays free. Watch Live for status."),
          }),
        );
      } catch (error) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: kind === "merge" ? gt("Couldn't start merge") : gt("Couldn't start deploy"),
            description: error instanceof Error ? error.message : gt("Try again."),
          }),
        );
      }
    });
  }, [gt]);

  if (!primaryEnvironmentId) return null;
  return (
    <AutoVoiceSession
      environmentId={primaryEnvironmentId}
      threads={threads}
      voiceEnabled={voiceEnabled}
    />
  );
}

function AutoVoiceSession(props: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReturnType<typeof useQuietThreadShells>;
  readonly voiceEnabled: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const routeParams = useParams({ strict: false });
  const projects = useProjects();
  const { releases } = useCueReleases(props.environmentId);
  const activePrompt = useSyncExternalStore(
    subscribeActiveVoicePrompt,
    readActiveVoicePrompt,
    () => null,
  );

  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const interruptThreadTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const settleThread = useOrchestrationCommand(
    threadEnvironment.settle,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const snoozeThread = useOrchestrationCommand(
    threadEnvironment.snooze,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const respondToApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const pinThread = useOrchestrationCommand(threadEnvironment.pin, {
    reportFailure: false,
  });
  const unpinThread = useOrchestrationCommand(threadEnvironment.unpin, {
    reportFailure: false,
  });
  const archiveThread = useOrchestrationCommand(threadEnvironment.archive, {
    reportFailure: false,
  });
  const unarchiveThread = useOrchestrationCommand(threadEnvironment.unarchive, {
    reportFailure: false,
  });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const setThreadModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    reportFailure: false,
  });
  const setThreadInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const setThreadRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const searchProjectEntries = useAtomQueryRunner(projectEnvironment.searchEntries, {
    reportFailure: false,
  });

  const speechDraftRef = useRef("");
  const waitingReplyModeRef = useRef<"none" | "briefing" | "command">("none");
  const waitingPromptIdRef = useRef<string | null>(null);
  const lastTriggerManualRef = useRef(false);
  const pendingStartRef = useRef<{
    readonly prompt: VoiceBriefingPrompt;
    readonly mode: "briefing" | "command";
    readonly manual: boolean;
  } | null>(null);
  const listenTimerRef = useRef<number | null>(null);
  const vadSilenceTimerRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const heardSpeechRef = useRef(false);
  const speechStartedAtRef = useRef<number | null>(null);
  const lastSpeechAtRef = useRef<number | null>(null);
  const handleTranscriptRef = useRef<(transcript: string, mode: "briefing" | "command") => void>(
    () => {},
  );
  const activePromptRef = useRef<VoiceBriefingPrompt | null>(activePrompt);
  const voiceEnabledRef = useRef(props.voiceEnabled);
  const briefingNonceRef = useRef(0);
  const liveSessionRef = useRef<ElevenLabsLiveSessionHandle | null>(null);
  const liveActiveRef = useRef(false);
  const liveStartingRef = useRef(false);
  const liveCooldownUntilRef = useRef(0);
  const liveStartNonceRef = useRef(0);
  const liveTranscriptRef = useRef("");
  const liveMicLabelRef = useRef("");
  const liveLevelRef = useRef(0);
  const speechAvailableRef = useRef(false);
  const speechBusyElsewhereRef = useRef(false);
  const liveActive = useSyncExternalStore(
    subscribeVoiceListeningState,
    () => readVoiceListeningState().liveActive === true,
    () => false,
  );
  const buildLiveContextRef = useRef<
    (target: LiveTargetThread | null, detail?: string | null) => string
  >(() => "");
  const executeLiveToolCallRef = useRef<
    (call: ElevenLabsLiveToolCall, target: LiveTargetThread | null) => Promise<string>
  >(async () => "Unavailable.");

  const routeEnvironmentId =
    typeof routeParams.environmentId === "string"
      ? (routeParams.environmentId as EnvironmentId)
      : null;
  const routeThreadId =
    typeof routeParams.threadId === "string" ? (routeParams.threadId as ThreadId) : null;
  const routeAccess = useTasksWebAccess(routeEnvironmentId ?? props.environmentId);
  const releasesRef = useRef(releases);
  const inFlightAutoDeploysRef = useRef(new Set<string>());

  const refreshThreadDeployStatus = useCallback(
    async (
      environmentId: EnvironmentId,
      threadId: ThreadId,
    ): Promise<ThreadDeployStatus | null> => {
      try {
        const status = await readTasksWebClient(environmentId).bots.getDeployStatus({ threadId });
        const deploying =
          environmentId === props.environmentId &&
          releasesRef.current.some(
            (r) =>
              r.status === "running" &&
              r.kind === "deploy" &&
              (r.threadId === threadId ||
                (status.projectId !== null && r.projectId === status.projectId)),
          );
        const nextStatus: ThreadDeployStatus = {
          projectId: status.projectId,
          projectTitle: status.projectTitle,
          branch: status.branch,
          headSha: status.headSha,
          undeployedCommits: status.undeployedCommits,
          hasDeployScript: status.hasDeployScript,
          isSelfApp: status.isSelfApp,
          autoDeploy: status.autoDeploy,
          autoRestartApp: status.autoRestartApp,
          deploying,
        };
        setThreadDeployStatus(environmentId, threadId, nextStatus);
        return nextStatus;
      } catch {
        return null;
      }
    },
    [props.environmentId],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes deploy status whenever the active route thread changes so composer and Live badges stay accurate
  useEffect(() => {
    if (!routeEnvironmentId || !routeThreadId || !routeAccess.canReadAgents) return;
    if (isBotThreadId(routeThreadId)) return;
    void refreshThreadDeployStatus(routeEnvironmentId, routeThreadId);
  }, [refreshThreadDeployStatus, routeAccess.canReadAgents, routeEnvironmentId, routeThreadId]);
  const routeProjection = useQuietThreadProjection(
    routeEnvironmentId && routeThreadId
      ? { environmentId: routeEnvironmentId, threadId: routeThreadId }
      : null,
  );
  const activeParentProjections = useActiveSubagentParentProjections();
  const subagentHints = useMemo(
    () => buildSubagentStatusHints([routeProjection, ...activeParentProjections]),
    [activeParentProjections, routeProjection],
  );

  const appleSpeechAvailable = useAppleSpeechLocales().length > 0;
  const destination = useVoiceTranscriptionDestination();
  const retainedSession = useRetainedVoiceInputSession(destination);

  const speech = useEnvironmentSpeechInput({
    environmentId: activePrompt?.environmentId ?? routeEnvironmentId ?? props.environmentId,
    ownerKey: `cue-auto-voice:${props.environmentId}`,
    offerSetup: true,
    label: gt("Cue voice command"),
    presented: true,
    readDraft: () => ({
      text: speechDraftRef.current,
      selection: { start: speechDraftRef.current.length, end: speechDraftRef.current.length },
    }),
    commitDraft: (next) => {
      speechDraftRef.current = next;
      const trimmed = next.trim();
      if (!liveActiveRef.current) {
        setVoiceListeningState({
          listening: speech.state.phase === "recording" || speech.state.phase === "preparing",
          available: speech.available,
          transcript: trimmed,
          liveActive: false,
          level: speech.level,
          micLabel: "",
        });
      }
      if (trimmed && waitingReplyModeRef.current !== "none") {
        const mode = waitingReplyModeRef.current;
        waitingReplyModeRef.current = "none";
        waitingPromptIdRef.current = null;
        speechDraftRef.current = "";
        handleTranscriptRef.current(trimmed, mode);
      }
    },
  });

  const isListening = speech.state.phase === "recording" || speech.state.phase === "preparing";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defaults unset voice input to local Apple Speech on macOS when voice briefings are enabled
  useEffect(() => {
    if (props.voiceEnabled && destination.offerFirstRunSetup && appleSpeechAvailable) {
      chooseAudioDestination({ kind: "device" });
    }
  }, [appleSpeechAvailable, destination.offerFirstRunSetup, props.voiceEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors speech listening state and live mic level for Talk button and action bar
  useEffect(() => {
    if (liveActiveRef.current) return;
    setVoiceListeningState({
      listening: isListening,
      available: speech.available,
      transcript: isListening ? speechDraftRef.current.trim() : "",
      liveActive: false,
      level: isListening ? speech.level : 0,
      micLabel: "",
    });
  }, [isListening, speech.available, speech.level]);

  const clearListenTimer = useCallback(() => {
    if (listenTimerRef.current !== null) {
      window.clearTimeout(listenTimerRef.current);
      listenTimerRef.current = null;
    }
  }, []);

  const clearVadSilenceTimer = useCallback(() => {
    if (vadSilenceTimerRef.current !== null) {
      window.clearTimeout(vadSilenceTimerRef.current);
      vadSilenceTimerRef.current = null;
    }
  }, []);

  const resetVadState = useCallback(() => {
    clearVadSilenceTimer();
    recordingStartedAtRef.current = null;
    heardSpeechRef.current = false;
    speechStartedAtRef.current = null;
    lastSpeechAtRef.current = null;
  }, [clearVadSilenceTimer]);

  const stopCaptureAndFinish = useCallback(
    (promptId: string | null) => {
      clearListenTimer();
      resetVadState();
      void speech.stop().finally(() => {
        const current = readActiveVoicePrompt();
        if (promptId !== null && current?.id === promptId && current.autoListening) {
          if (current.kind === "command") {
            setActiveVoicePrompt(null);
          } else {
            setActiveVoicePrompt({ ...current, autoListening: false });
          }
        }
      });
    },
    [clearListenTimer, resetVadState, speech],
  );

  const resolveTargetThread = useCallback(
    (preferPrompt: boolean) => {
      const prompt = activePromptRef.current;
      if (preferPrompt && prompt && prompt.kind !== "command") {
        const matchingShell =
          props.threads.find(
            (shell) => shell.environmentId === prompt.environmentId && shell.id === prompt.threadId,
          ) ?? null;
        return {
          environmentId: prompt.environmentId,
          threadId: prompt.threadId,
          title: prompt.title,
          shell: matchingShell,
        };
      }

      if (routeEnvironmentId && routeThreadId) {
        const currentShell =
          props.threads.find(
            (shell) => shell.environmentId === routeEnvironmentId && shell.id === routeThreadId,
          ) ?? null;
        if (currentShell) {
          return {
            environmentId: currentShell.environmentId,
            threadId: currentShell.id,
            title: currentShell.title.trim() || "this thread",
            shell: currentShell,
          };
        }
      }

      const fallback = props.threads.find(
        (shell) =>
          !isBotThreadId(shell.id) &&
          shell.archivedAt === null &&
          shell.settledAt === null &&
          !isSubagentThread(shell),
      );
      if (fallback) {
        return {
          environmentId: fallback.environmentId,
          threadId: fallback.id,
          title: fallback.title.trim() || "your thread",
          shell: fallback,
        };
      }
      return null;
    },
    [props.threads, routeEnvironmentId, routeThreadId],
  );

  const lastSpeechErrorToastAtRef = useRef(0);
  const reportSpeechError = useCallback(
    (message: string) => {
      const now = Date.now();
      if (now - lastSpeechErrorToastAtRef.current < 15_000) return;
      lastSpeechErrorToastAtRef.current = now;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Couldn't play voice"),
          description: message,
          actionProps: {
            children: gt("Voice settings"),
            onClick: () => void navigate({ to: "/settings/voice", hash: "voice-briefings" }),
          },
        }),
      );
    },
    [gt, navigate],
  );

  const openVoiceSetup = useCallback(() => {
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: gt("Set up voice input"),
        description: gt("Set up voice input in Settings → Voice"),
      }),
    );
    void navigate({ to: "/settings/voice", hash: "voice-transcription-destination" });
  }, [gt, navigate]);

  const beginSpeechCapture = useCallback(
    (prompt: VoiceBriefingPrompt, mode: "briefing" | "command", manual: boolean) => {
      clearListenTimer();
      resetVadState();
      stopBriefingSpeech();
      waitingReplyModeRef.current = mode;
      waitingPromptIdRef.current = prompt.id;
      lastTriggerManualRef.current = manual;
      speechDraftRef.current = "";
      setActiveVoicePrompt({ ...prompt, autoListening: true });
      void speech.start();
    },
    [clearListenTimer, resetVadState, speech],
  );

  const startListeningWindow = useCallback(
    (prompt: VoiceBriefingPrompt, mode: "briefing" | "command", manual = false) => {
      if (!manual && mode === "briefing" && !voiceEnabledRef.current) return;

      if (destination.grantId === null && destination.offerFirstRunSetup && appleSpeechAvailable) {
        pendingStartRef.current = { prompt, mode, manual };
        stopBriefingSpeech();
        setActiveVoicePrompt({ ...prompt, autoListening: true });
        chooseAudioDestination({ kind: "device" });
        return;
      }

      if (
        destination.grantId === null ||
        (speech.status?.supported && speech.status.state === "missing-model")
      ) {
        if (manual) openVoiceSetup();
        return;
      }

      if (!speech.available) {
        if (manual) {
          const browserCaptureAvailable =
            typeof navigator !== "undefined" &&
            Boolean(navigator.mediaDevices?.getUserMedia) &&
            typeof AudioWorkletNode !== "undefined";
          if (!browserCaptureAvailable) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Microphone unavailable"),
                description: gt("Audio capture is not available in this window."),
              }),
            );
          } else if (speech.status && !speech.status.supported) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Voice input unavailable"),
                description: speech.status.reason,
              }),
            );
          } else if (!destination.onDevice && !destination.prepared) {
            openVoiceSetup();
          } else {
            toastManager.add(
              stackedThreadToast({
                type: "info",
                title: gt("Microphone busy"),
                description: gt("Another voice recording is already in progress."),
              }),
            );
          }
        }
        return;
      }

      if (!retainedSession) {
        pendingStartRef.current = { prompt, mode, manual };
        stopBriefingSpeech();
        setActiveVoicePrompt({ ...prompt, autoListening: true });
        return;
      }

      beginSpeechCapture(prompt, mode, manual);
    },
    [
      appleSpeechAvailable,
      beginSpeechCapture,
      destination.grantId,
      destination.offerFirstRunSetup,
      destination.onDevice,
      destination.prepared,
      gt,
      openVoiceSetup,
      retainedSession,
      speech.available,
      speech.status,
    ],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes deferred voice capture once the transcription session is retained
  useEffect(() => {
    const pending = pendingStartRef.current;
    if (!pending || !destination.grantId || !retainedSession || !speech.available) return;
    pendingStartRef.current = null;
    beginSpeechCapture(pending.prompt, pending.mode, pending.manual);
  }, [beginSpeechCapture, destination.grantId, retainedSession, speech.available]);

  const speechState = speech.state;
  const cancelSpeech = speech.cancel;
  const prevSpeechPhaseRef = useRef(speechState.phase);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays listening chime and starts max-window timer only once the microphone is actively recording
  useEffect(() => {
    const prevPhase = prevSpeechPhaseRef.current;
    prevSpeechPhaseRef.current = speechState.phase;

    if (
      prevPhase !== "recording" &&
      speechState.phase === "recording" &&
      waitingReplyModeRef.current !== "none"
    ) {
      resetVadState();
      recordingStartedAtRef.current = Date.now();
      playListeningChime();
      clearListenTimer();
      const mode = waitingReplyModeRef.current;
      const promptId = waitingPromptIdRef.current;
      const timeoutMs = mode === "command" ? MANUAL_LISTEN_WINDOW_MS : AUTO_LISTEN_WINDOW_MS;
      listenTimerRef.current = window.setTimeout(() => {
        listenTimerRef.current = null;
        stopCaptureAndFinish(promptId);
      }, timeoutMs);
    } else if (prevPhase === "recording" && speechState.phase !== "recording") {
      clearListenTimer();
      resetVadState();
    }
  }, [clearListenTimer, resetVadState, speechState.phase, stopCaptureAndFinish]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops voice capture early via silence detection once speech has finished
  useEffect(() => {
    if (speechState.phase !== "recording" || waitingReplyModeRef.current === "none") {
      clearVadSilenceTimer();
      return;
    }

    const level = speech.level;
    const now = Date.now();

    if (
      !heardSpeechRef.current &&
      recordingStartedAtRef.current !== null &&
      now - recordingStartedAtRef.current < VAD_CHIME_GUARD_MS
    ) {
      return;
    }

    if (level >= VAD_SPEECH_START_LEVEL) {
      if (!heardSpeechRef.current) {
        heardSpeechRef.current = true;
        speechStartedAtRef.current = now;
      }
      lastSpeechAtRef.current = now;
      clearVadSilenceTimer();
      return;
    }

    if (level >= VAD_SPEECH_KEEPALIVE_LEVEL) {
      if (heardSpeechRef.current) {
        lastSpeechAtRef.current = now;
      }
      clearVadSilenceTimer();
      return;
    }

    if (
      heardSpeechRef.current &&
      speechStartedAtRef.current !== null &&
      level < VAD_SILENCE_LEVEL &&
      vadSilenceTimerRef.current === null
    ) {
      const elapsedSinceStart = now - speechStartedAtRef.current;
      const delayMs =
        elapsedSinceStart >= VAD_MIN_SPEECH_MS
          ? VAD_SILENCE_STOP_MS
          : VAD_MIN_SPEECH_MS - elapsedSinceStart + VAD_SILENCE_STOP_MS;
      const promptId = waitingPromptIdRef.current;
      vadSilenceTimerRef.current = window.setTimeout(() => {
        vadSilenceTimerRef.current = null;
        if (waitingReplyModeRef.current === "none") return;
        stopCaptureAndFinish(promptId);
      }, delayMs);
    }
  }, [clearVadSilenceTimer, speech.level, speechState.phase, stopCaptureAndFinish]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears listening state and surfaces accurate mic or transcription errors from the voice session
  useEffect(() => {
    if (speechState.phase !== "error") return;
    const manual = lastTriggerManualRef.current;
    const { error, errorCode } = speechState;
    clearListenTimer();
    resetVadState();
    waitingReplyModeRef.current = "none";
    waitingPromptIdRef.current = null;
    speechDraftRef.current = "";
    const current = readActiveVoicePrompt();
    if (current?.autoListening) {
      if (current.kind === "command") {
        setActiveVoicePrompt(null);
      } else {
        setActiveVoicePrompt({ ...current, autoListening: false });
      }
    }
    if (errorCode === "microphone-blocked") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Microphone permission denied"),
          description:
            error ??
            gt(
              "Allow microphone access for Cue in System Settings → Privacy & Security → Microphone.",
            ),
        }),
      );
    } else if (errorCode !== "no-speech") {
      console.error("[cue:voice] speech input failed", { errorCode, error, manual });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Voice input failed"),
          description: error ?? gt("Try again or check Settings → Voice."),
        }),
      );
    } else if (manual && errorCode === "no-speech") {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt("No speech heard"),
          description: gt("Try clicking Talk again and speaking clearly."),
        }),
      );
    }
    cancelSpeech();
  }, [cancelSpeech, clearListenTimer, gt, resetVadState, speechState]);

  const executeVoiceTranscript = useCallback(
    (transcript: string, mode: "briefing" | "command") => {
      clearListenTimer();
      resetVadState();
      waitingPromptIdRef.current = null;
      const forceSpeak = mode === "command";
      const parsed = parseVoiceAction(transcript, {
        allowImplicitReply: mode === "briefing",
      });
      const target = resolveTargetThread(mode === "briefing");
      const taskEnvId = target?.environmentId ?? props.environmentId;
      // Always synthesize speech through the local primary environment where voice-tts.json lives.
      const speakEnvId = props.environmentId;

      if (parsed.kind === "ignore") {
        setActiveVoicePrompt(null);
        stopBriefingSpeech();
        return;
      }

      if (parsed.kind === "status") {
        const { workingThreads, waitingThreads, errorThreads, runningSubagents } =
          summarizeLiveThreadsStatus(props.threads, subagentHints);
        const runningReleases = releases
          .filter((job) => job.status === "running")
          .map((job) => ({ kind: job.kind, projectTitle: job.projectTitle }));
        const summary = buildSpokenStatusSummary({
          workingThreads,
          waitingThreads,
          errorThreads,
          runningSubagents,
          runningReleases,
        });
        setActiveVoicePrompt(null);
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: gt("Live status"),
            description: summary,
          }),
        );
        void speakNeuralBriefing(speakEnvId, summary, {
          force: forceSpeak,
          onError: reportSpeechError,
        });
        return;
      }

      if (parsed.kind === "log_plan") {
        const projectId = target?.shell?.projectId ?? null;
        setActiveVoicePrompt(null);
        void readTasksWebClient(taskEnvId)
          .tasks.create({
            ...(projectId ? { projectId } : {}),
            title: TrimmedNonEmptyString.make(parsed.text),
            description: "",
            status: TrimmedNonEmptyString.make("Backlog"),
            tags: [TaskTag.make("plan")],
            audience: "agent",
          })
          .then(() => {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Logged to Plan"),
                description: parsed.text,
              }),
            );
            void speakNeuralBriefing(speakEnvId, "Logged to Plan.", {
              force: forceSpeak,
              onError: reportSpeechError,
            });
          })
          .catch((error) => {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't log to Plan"),
                description: error instanceof Error ? error.message : gt("Try again."),
              }),
            );
          });
        return;
      }

      if (parsed.kind === "open") {
        setActiveVoicePrompt(null);
        stopBriefingSpeech();
        if (parsed.query) {
          const projectTitleByKey = new Map(
            projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
          );
          const candidates = props.threads
            .filter((shell) => !isBotThreadId(shell.id) && shell.archivedAt === null)
            .map((shell) => ({
              id: shell.id,
              environmentId: shell.environmentId,
              title: shell.title,
              projectTitle:
                projectTitleByKey.get(`${shell.environmentId}:${shell.projectId}`) ?? null,
            }));
          const matched = findMatchingThread(candidates, parsed.query);
          if (matched) {
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: matched.environmentId, threadId: matched.id },
            });
            void speakNeuralBriefing(speakEnvId, `Opening ${matched.title}.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
            return;
          }
          void speakNeuralBriefing(speakEnvId, `Couldn't find a thread matching ${parsed.query}.`, {
            force: forceSpeak,
            onError: reportSpeechError,
          });
          return;
        }
        if (target) {
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: target.environmentId, threadId: target.threadId },
          });
        }
        return;
      }

      if (!target) {
        setActiveVoicePrompt(null);
        void speakNeuralBriefing(speakEnvId, "No active thread to act on.", {
          force: forceSpeak,
          onError: reportSpeechError,
        });
        return;
      }

      if (parsed.kind === "merge_and_deploy" || parsed.kind === "deploy") {
        const isMergeAndDeploy = parsed.kind === "merge_and_deploy";
        setActiveVoicePrompt(null);
        // `deploy` already merges to the base branch before building and pushing, so never double-enqueue `merge` + `deploy`.
        void startThreadRelease(target.environmentId, target.threadId, "deploy").then(
          () => {
            void speakNeuralBriefing(
              speakEnvId,
              isMergeAndDeploy
                ? `Merging and deploying ${target.title}.`
                : `Deploying ${target.title} now.`,
              { force: forceSpeak, onError: reportSpeechError },
            );
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: isMergeAndDeploy
                  ? gt("Merging and deploying {title}", { title: target.title })
                  : gt("Deploying {title}", { title: target.title }),
              }),
            );
          },
          (error: unknown) => {
            const message = error instanceof Error ? error.message : gt("Try again.");
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't start deploy"),
                description: message,
              }),
            );
          },
        );
        return;
      }

      if (parsed.kind === "merge") {
        setActiveVoicePrompt(null);
        void startThreadRelease(target.environmentId, target.threadId, "merge").then(
          () => {
            void speakNeuralBriefing(speakEnvId, `Merging ${target.title} to main.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Merging {title} to main", { title: target.title }),
              }),
            );
          },
          (error: unknown) => {
            const message = error instanceof Error ? error.message : gt("Try again.");
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't start merge"),
                description: message,
              }),
            );
          },
        );
        return;
      }

      if (parsed.kind === "settle") {
        setActiveVoicePrompt(null);
        void settleThread({
          environmentId: target.environmentId,
          input: { threadId: target.threadId },
        }).then((result) => {
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Settled {title}", { title: target.title }),
              }),
            );
            void speakNeuralBriefing(speakEnvId, `Settled ${target.title}.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
          } else {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't settle {title}", { title: target.title }),
              }),
            );
          }
        });
        return;
      }

      if (parsed.kind === "snooze") {
        setActiveVoicePrompt(null);
        const snoozedUntil = new Date(Date.now() + parsed.durationMs).toISOString();
        void snoozeThread({
          environmentId: target.environmentId,
          input: { threadId: target.threadId, snoozedUntil },
        }).then((result) => {
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Snoozed {title}", { title: target.title }),
                description: parsed.label,
              }),
            );
            void speakNeuralBriefing(speakEnvId, `Snoozed ${target.title} for ${parsed.label}.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
          } else {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't snooze {title}", { title: target.title }),
              }),
            );
          }
        });
        return;
      }

      if (parsed.kind === "stop") {
        setActiveVoicePrompt(null);
        void interruptThreadTurn({
          environmentId: target.environmentId,
          input: { threadId: target.threadId },
        }).then((result) => {
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "info",
                title: gt("Stopped {title}", { title: target.title }),
              }),
            );
            void speakNeuralBriefing(speakEnvId, `Stopped ${target.title}.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
          } else {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't stop {title}", { title: target.title }),
              }),
            );
          }
        });
        return;
      }

      if (parsed.kind === "reply") {
        setActiveVoicePrompt(null);
        void startThreadTurn({
          environmentId: target.environmentId,
          input: {
            threadId: target.threadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              text: parsed.text,
              attachments: [],
            },
            runtimeMode: target.shell?.runtimeMode ?? "full-access",
            interactionMode: target.shell?.interactionMode ?? "default",
            dispatchMode: "auto",
            createdAt: new Date().toISOString(),
          },
        }).then((result) => {
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Sent to {title}", { title: target.title }),
                description: parsed.text,
              }),
            );
            void speakNeuralBriefing(speakEnvId, `Sent to ${target.title}.`, {
              force: forceSpeak,
              onError: reportSpeechError,
            });
          } else {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't send message to {title}", { title: target.title }),
              }),
            );
          }
        });
        return;
      }

      // Unknown phrase: show what was heard so the user sees the transcript clearly.
      if (mode === "command") {
        setActiveVoicePrompt(null);
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: gt("Didn't catch an action"),
            description: gt(
              'Heard: "{text}". Try merge, deploy, settle, snooze, status, plan, or tell it…',
              {
                text: parsed.text,
              },
            ),
          }),
        );
      } else {
        const current = activePromptRef.current;
        if (current) {
          setActiveVoicePrompt({ ...current, autoListening: false, lastHeard: parsed.text });
        }
        if (parsed.text.trim().length > 0) {
          toastManager.add(
            stackedThreadToast({
              type: "info",
              title: gt('Heard: "{text}"', { text: parsed.text }),
              description: gt("Try merge, deploy, open, settle, or ignore."),
            }),
          );
        }
      }
    },
    [
      clearListenTimer,
      gt,
      interruptThreadTurn,
      navigate,
      projects,
      props.environmentId,
      props.threads,
      releases,
      reportSpeechError,
      resetVadState,
      resolveTargetThread,
      settleThread,
      snoozeThread,
      startThreadTurn,
      subagentHints,
    ],
  );

  const buildLiveContext = useCallback(
    (target: LiveTargetThread | null, detail?: string | null): string => {
      const lines: string[] = [];
      const projectTitleByKey = new Map(
        projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
      );

      if (target) {
        const targetState = target.shell ? describeThreadPlainly(target.shell) : null;
        const statusPart = targetState ? ` (${targetState.label})` : "";
        const metaParts: string[] = [];
        if (target.shell) {
          const projectTitle = projectTitleByKey.get(
            `${target.shell.environmentId}:${target.shell.projectId}`,
          );
          if (projectTitle) metaParts.push(`project: ${projectTitle}`);
          if (target.shell.modelSelection?.model) {
            metaParts.push(`model: ${target.shell.modelSelection.model}`);
          }
          metaParts.push(`mode: ${target.shell.interactionMode}`);
          metaParts.push(`permissions: ${target.shell.runtimeMode}`);
          const cachedPending = appAtomRegistry.get(
            environmentThreadDetails.pendingRequestsAtom(
              scopeThreadRef(target.environmentId, target.threadId),
            ),
          );
          const hasPendingApproval =
            target.shell.hasPendingApprovals ||
            (cachedPending?.approvals.some((entry) => entry.responseCapability === "live") ??
              false);
          if (hasPendingApproval) {
            metaParts.push("pending approval: yes");
          }
        }
        const metaSuffix = metaParts.length > 0 ? ` [${metaParts.join(", ")}]` : "";
        lines.push(`Focus thread: "${target.title}"${statusPart}${metaSuffix}.`);
        const deployStatus = readThreadDeployStatus(target.environmentId, target.threadId);
        if (deployStatus && deployStatus.hasDeployScript && deployStatus.undeployedCommits > 0) {
          const commitWord = deployStatus.undeployedCommits === 1 ? "commit" : "commits";
          lines.push(
            `Deploy status: ${deployStatus.undeployedCommits} undeployed ${commitWord} (${deployStatus.autoDeploy ? "auto-deploy on" : "manual deploy"}).`,
          );
        }
        const rawDetail = (detail ?? target.detail)?.trim();
        const shellError = (
          target.shell?.runtime?.lastError ?? target.shell?.source.lastError
        )?.trim();
        if (rawDetail) {
          lines.push(`Latest update: ${clampLiveDetail(rawDetail, MAX_LIVE_DETAIL_CHARS)}`);
        } else if (shellError) {
          lines.push(`Error: ${clampLiveDetail(shellError, MAX_LIVE_DETAIL_CHARS)}`);
        }
      }

      const { workingThreads, waitingThreads, errorThreads, runningSubagents } =
        summarizeLiveThreadsStatus(props.threads, subagentHints);

      const activeEntries: Array<{
        readonly title: string;
        readonly label: string;
        readonly rank: number;
        readonly error: string | null;
      }> = [];
      for (const shell of props.threads) {
        if (isBotThreadId(shell.id) || shell.archivedAt !== null || isSubagentThread(shell))
          continue;
        const state = describeThreadPlainly(shell);
        if (shell.settledAt !== null && !state.active && state.tone !== "error") continue;
        if (state.active || state.tone === "error") {
          activeEntries.push({
            title: shell.title.trim() || "Untitled thread",
            label: state.label,
            rank: state.rank,
            error:
              state.tone === "error"
                ? (shell.runtime?.lastError ?? shell.source.lastError ?? null)
                : null,
          });
        }
      }
      activeEntries.sort((a, b) => a.rank - b.rank);

      if (activeEntries.length > 0) {
        const listed = activeEntries
          .slice(0, 8)
          .map((entry) =>
            entry.error
              ? `"${entry.title}" (${entry.label}: ${clampContextSnippet(entry.error, 80)})`
              : `"${entry.title}" (${entry.label})`,
          )
          .join("; ");
        lines.push(
          `Threads (${workingThreads} working, ${waitingThreads} waiting, ${errorThreads} errors): ${listed}.`,
        );
      } else {
        lines.push("Threads: none actively working, waiting, or failing.");
      }

      if (runningSubagents > 0) {
        lines.push(`Running subagents: ${runningSubagents}.`);
      }

      const runningReleases = releases.filter((job) => job.status === "running");
      if (runningReleases.length > 0) {
        const releaseList = runningReleases
          .slice(0, 4)
          .map((job) => `${job.kind} for ${job.projectTitle} (${job.step})`)
          .join("; ");
        lines.push(`Running releases: ${releaseList}.`);
      }

      const projectTitles: string[] = [];
      const seenTitles = new Set<string>();
      for (const project of projects) {
        const title = project.title.trim();
        if (!title || seenTitles.has(title.toLowerCase())) continue;
        seenTitles.add(title.toLowerCase());
        projectTitles.push(title);
        if (projectTitles.length >= 16) break;
      }
      if (projectTitles.length > 0) {
        lines.push(`Projects: ${projectTitles.join(", ")}.`);
      }

      const joined = lines.join("\n");
      return joined.length <= MAX_LIVE_CONTEXT_CHARS
        ? joined
        : `${joined.slice(0, Math.max(0, MAX_LIVE_CONTEXT_CHARS - 1)).trimEnd()}…`;
    },
    [projects, props.threads, releases, subagentHints],
  );

  const executeLiveToolCall = useCallback(
    async (call: ElevenLabsLiveToolCall, target: LiveTargetThread | null): Promise<string> => {
      const effectiveTarget = target && target.threadId ? target : resolveTargetThread(false);
      const projectByKey = new Map(
        projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
      );

      const resolveToolTarget = (
        query: string | null,
        fallbackTarget: LiveTargetThread | null,
        options?: { readonly includeArchived?: boolean },
      ): LiveTargetThread | null => {
        if (query) {
          const candidates = props.threads
            .filter(
              (shell) =>
                !isBotThreadId(shell.id) &&
                (options?.includeArchived === true || shell.archivedAt === null),
            )
            .map((shell) => ({
              id: shell.id,
              environmentId: shell.environmentId,
              title: shell.title,
              projectTitle:
                projectByKey.get(`${shell.environmentId}:${shell.projectId}`)?.title ?? null,
              shell,
            }));
          const matched = findMatchingThread(candidates, query);
          if (!matched) return null;
          return {
            environmentId: matched.environmentId,
            threadId: matched.id,
            title: matched.title.trim() || "Untitled thread",
            shell: matched.shell,
          };
        }
        return fallbackTarget ?? resolveTargetThread(false);
      };

      const resolveTargetOrMessage = (
        fallbackMessage: string,
        options?: { readonly includeArchived?: boolean },
      ):
        | { readonly ok: true; readonly target: LiveTargetThread }
        | { readonly ok: false; readonly message: string } => {
        const query = readStringParam(call.parameters, "query");
        const resolved = resolveToolTarget(query, effectiveTarget, options);
        if (resolved) {
          return { ok: true, target: resolved };
        }
        return {
          ok: false,
          message: query ? `Couldn't find a thread matching ${query}.` : fallbackMessage,
        };
      };

      const findWorkspaceFile = async (
        threadTarget: LiveTargetThread,
        fileQuery: string,
      ): Promise<
        | { readonly ok: true; readonly path: string }
        | { readonly ok: false; readonly message: string }
      > => {
        const matchingProject = threadTarget.shell
          ? projectByKey.get(`${threadTarget.shell.environmentId}:${threadTarget.shell.projectId}`)
          : undefined;
        const cwd = threadTarget.shell?.worktreePath ?? matchingProject?.workspaceRoot ?? null;
        if (!cwd) {
          return {
            ok: false,
            message: `Couldn't find a workspace folder for ${threadTarget.title}.`,
          };
        }
        const searchResult = await searchProjectEntries({
          environmentId: threadTarget.environmentId,
          input: {
            cwd: TrimmedNonEmptyString.make(cwd),
            query: TrimmedString.make(fileQuery),
            limit: PositiveInt.make(10),
            kind: "file",
          },
        });
        if (searchResult._tag !== "Success") {
          return {
            ok: false,
            message: `Couldn't search files in ${threadTarget.title}.`,
          };
        }
        const matchedPath = pickBestMatchingPath(searchResult.value.entries, fileQuery);
        if (!matchedPath) {
          return {
            ok: false,
            message: `Couldn't find a file matching ${fileQuery}.`,
          };
        }
        return { ok: true, path: matchedPath };
      };

      switch (call.toolName) {
        case "open_thread": {
          const resolved = resolveTargetOrMessage("No active thread to open.");
          if (!resolved.ok) return resolved.message;
          void navigate({
            to: "/$environmentId/$threadId",
            params: {
              environmentId: resolved.target.environmentId,
              threadId: resolved.target.threadId,
            },
          });
          return `Opened ${resolved.target.title}.`;
        }

        case "merge_thread": {
          const resolved = resolveTargetOrMessage("No active thread to merge.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          try {
            await startThreadRelease(t.environmentId, t.threadId, "merge");
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Merging {title} to main", { title: t.title }),
              }),
            );
            return `Started merging ${t.title} to main.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : "Try again.";
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't start merge"),
                description: message,
              }),
            );
            return `Couldn't start merging ${t.title}: ${message}`;
          }
        }

        case "deploy_thread": {
          const resolved = resolveTargetOrMessage("No active thread to deploy.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          try {
            await startThreadRelease(t.environmentId, t.threadId, "deploy");
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Deploying {title}", { title: t.title }),
              }),
            );
            return `Started deploying ${t.title}.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : "Try again.";
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't start deploy"),
                description: message,
              }),
            );
            return `Couldn't start deploying ${t.title}: ${message}`;
          }
        }

        case "merge_and_deploy": {
          const resolved = resolveTargetOrMessage("No active thread to merge and deploy.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          try {
            // `deploy` merges to the base branch before building and pushing.
            await startThreadRelease(t.environmentId, t.threadId, "deploy");
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Merging and deploying {title}", { title: t.title }),
              }),
            );
            return `Started merging and deploying ${t.title}.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : "Try again.";
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't start merge and deploy"),
                description: message,
              }),
            );
            return `Couldn't start merging and deploying ${t.title}: ${message}`;
          }
        }

        case "reply_to_thread": {
          const resolved = resolveTargetOrMessage("No active thread to message.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const message = readStringParam(call.parameters, "message", "text");
          if (!message) return "No message provided.";
          const result = await startThreadTurn({
            environmentId: t.environmentId,
            input: {
              threadId: t.threadId,
              message: {
                messageId: newMessageId(),
                role: "user",
                text: message,
                attachments: [],
              },
              runtimeMode: t.shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
              interactionMode: t.shell?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
              dispatchMode: "auto",
              createdAt: new Date().toISOString(),
            },
          });
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Sent to {title}", { title: t.title }),
                description: message,
              }),
            );
            return `Sent message to ${t.title}.`;
          }
          return `Couldn't send message to ${t.title}.`;
        }

        case "settle_thread": {
          const resolved = resolveTargetOrMessage("No active thread to settle.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const result = await settleThread({
            environmentId: t.environmentId,
            input: { threadId: t.threadId },
          });
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Settled {title}", { title: t.title }),
              }),
            );
            return `Settled ${t.title}.`;
          }
          return `Couldn't settle ${t.title}.`;
        }

        case "snooze_thread": {
          const resolved = resolveTargetOrMessage("No active thread to snooze.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const rawMinutes = readNumberParam(call.parameters, "minutes");
          const minutes = Math.max(1, Math.min(Math.round(rawMinutes ?? 60), 7 * 24 * 60));
          const snoozedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
          const result = await snoozeThread({
            environmentId: t.environmentId,
            input: { threadId: t.threadId, snoozedUntil },
          });
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Snoozed {title}", { title: t.title }),
                description: gt("{minutes} minutes", { minutes }),
              }),
            );
            return `Snoozed ${t.title} for ${minutes} minutes.`;
          }
          return `Couldn't snooze ${t.title}.`;
        }

        case "stop_thread": {
          const resolved = resolveTargetOrMessage("No active thread to stop.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const result = await interruptThreadTurn({
            environmentId: t.environmentId,
            input: { threadId: t.threadId },
          });
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "info",
                title: gt("Stopped {title}", { title: t.title }),
              }),
            );
            return `Stopped ${t.title}.`;
          }
          return `Couldn't stop ${t.title}.`;
        }

        case "create_thread": {
          const prompt = readStringParam(call.parameters, "prompt", "message", "text");
          if (!prompt) return "No prompt provided.";
          const projectQuery = readStringParam(call.parameters, "project", "projectName");
          const matchedProject = projectQuery
            ? findMatchingProject(projects, projectQuery)
            : ((effectiveTarget?.shell
                ? projectByKey.get(
                    `${effectiveTarget.shell.environmentId}:${effectiveTarget.shell.projectId}`,
                  )
                : undefined) ??
              projects.find((project) => project.environmentId === props.environmentId) ??
              projects[0] ??
              null);
          if (!matchedProject) {
            return projectQuery
              ? `Couldn't find a project matching ${projectQuery}.`
              : "No project available to start a thread in.";
          }

          const providers = readEnvironmentProviders(matchedProject.environmentId) ?? [];
          const settings = appAtomRegistry.get(
            serverEnvironment.settingsValueAtom(matchedProject.environmentId),
          );
          const modelSelection =
            (settings
              ? resolveProjectDefaultProviderModelSelection(providers, settings, matchedProject.id)
              : null) ??
            resolveDefaultProviderModelSelection(
              providers,
              matchedProject.defaultModelSelection ?? null,
            ) ??
            resolveDefaultProviderModelSelection(providers, null);
          if (!modelSelection) {
            return `No runnable AI provider is available for ${matchedProject.title}.`;
          }

          const threadId = newThreadId();
          const now = new Date().toISOString();
          const initialTitle = clampContextSnippet(prompt, 60) || "New thread";
          const result = await startThreadTurn({
            environmentId: matchedProject.environmentId,
            input: {
              threadId,
              message: {
                messageId: newMessageId(),
                role: "user",
                text: prompt,
                attachments: [],
              },
              modelSelection,
              titleSeed: prompt,
              runtimeMode: DEFAULT_RUNTIME_MODE,
              interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
              bootstrap: {
                createThread: {
                  projectId: matchedProject.id,
                  title: initialTitle,
                  modelSelection,
                  runtimeMode: DEFAULT_RUNTIME_MODE,
                  interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
                  branch: null,
                  worktreePath: null,
                  createdAt: now,
                },
              },
              createdAt: now,
            },
          });
          if (result._tag === "Success") {
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: matchedProject.environmentId, threadId },
            });
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Started thread in {project}", { project: matchedProject.title }),
                description: prompt,
              }),
            );
            return `Started a new thread in ${matchedProject.title}.`;
          }
          return `Couldn't start a new thread in ${matchedProject.title}.`;
        }

        case "read_thread": {
          const resolved = resolveTargetOrMessage("No active thread to read.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const assistantText = await readLatestAssistantMessage(
            t.environmentId,
            t.threadId,
            t.shell?.latestRun?.runId ?? null,
          );
          if (!assistantText) {
            return `No assistant reply yet in ${t.title}.`;
          }
          return clampLiveDetail(assistantText, 1_500);
        }

        case "approve_request": {
          const resolved = resolveTargetOrMessage("No active thread with a pending approval.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const decision = normalizeApprovalDecision(
            readStringParam(call.parameters, "decision", "action"),
          );
          if (!decision) {
            return "Specify accept, accept_session, or decline.";
          }
          const feedback = readStringParam(call.parameters, "feedback", "reason", "message");

          const ref = scopeThreadRef(t.environmentId, t.threadId);
          let liveApproval =
            appAtomRegistry
              .get(environmentThreadDetails.pendingRequestsAtom(ref))
              ?.approvals.find((entry) => entry.responseCapability === "live") ?? null;

          if (!liveApproval) {
            const projResult = await runAtomCommand(
              appAtomRegistry,
              threadProjectionRead,
              { environmentId: t.environmentId, input: { threadId: t.threadId } },
              { reportFailure: false },
            );
            if (projResult._tag === "Success") {
              liveApproval =
                derivePendingThreadRequests(projResult.value).approvals.find(
                  (entry) => entry.responseCapability === "live",
                ) ?? null;
            }
          }

          if (!liveApproval) {
            return `No pending approval request on ${t.title}.`;
          }

          const result = await respondToApproval({
            environmentId: t.environmentId,
            input: {
              threadId: t.threadId,
              requestId: liveApproval.requestId,
              decision,
              ...(feedback ? { feedback } : {}),
            },
          });
          if (result._tag === "Success") {
            const verb =
              decision === "decline"
                ? "Declined"
                : decision === "acceptForSession"
                  ? "Approved for this session on"
                  : "Approved";
            toastManager.add(
              stackedThreadToast({
                type: decision === "decline" ? "info" : "success",
                title:
                  decision === "decline"
                    ? gt("Declined request on {title}", { title: t.title })
                    : gt("Approved request on {title}", { title: t.title }),
              }),
            );
            return decision === "acceptForSession"
              ? `${verb} ${t.title}.`
              : `${verb} request on ${t.title}.`;
          }
          return `Couldn't respond to approval on ${t.title}.`;
        }

        case "manage_thread": {
          const action = readStringParam(call.parameters, "action")?.toLowerCase();
          if (!action) return "No thread action specified.";
          const resolved = resolveTargetOrMessage("No active thread to update.", {
            includeArchived: action === "unarchive",
          });
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;

          if (action === "pin") {
            const result = await pinThread({
              environmentId: t.environmentId,
              input: { threadId: t.threadId },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "success",
                  title: gt("Pinned {title}", { title: t.title }),
                }),
              );
              return `Pinned ${t.title}.`;
            }
            return `Couldn't pin ${t.title}.`;
          }

          if (action === "unpin") {
            const result = await unpinThread({
              environmentId: t.environmentId,
              input: { threadId: t.threadId },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "info",
                  title: gt("Unpinned {title}", { title: t.title }),
                }),
              );
              return `Unpinned ${t.title}.`;
            }
            return `Couldn't unpin ${t.title}.`;
          }

          if (action === "archive") {
            if (t.shell && !threadRuntimeCanArchive(t.shell.runtime)) {
              return `Can't archive ${t.title} while it's still running.`;
            }
            const result = await archiveThread({
              environmentId: t.environmentId,
              input: { threadId: t.threadId },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "info",
                  title: gt("Archived {title}", { title: t.title }),
                }),
              );
              return `Archived ${t.title}.`;
            }
            return `Couldn't archive ${t.title}.`;
          }

          if (action === "unarchive") {
            const result = await unarchiveThread({
              environmentId: t.environmentId,
              input: { threadId: t.threadId },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "success",
                  title: gt("Unarchived {title}", { title: t.title }),
                }),
              );
              return `Unarchived ${t.title}.`;
            }
            return `Couldn't unarchive ${t.title}.`;
          }

          if (action === "rename") {
            const title = readStringParam(call.parameters, "title", "name");
            if (!title) return "No new title provided.";
            const result = await updateThreadMetadata({
              environmentId: t.environmentId,
              input: { threadId: t.threadId, title },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "success",
                  title: gt("Renamed thread to {title}", { title }),
                }),
              );
              return `Renamed thread to ${title}.`;
            }
            return `Couldn't rename ${t.title}.`;
          }

          return `Unsupported thread action: ${action}.`;
        }

        case "change_model": {
          const resolved = resolveTargetOrMessage("No active thread to switch model on.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const modelQuery = readStringParam(call.parameters, "model", "name");
          if (!modelQuery) return "No model specified.";

          const providers = readEnvironmentProviders(t.environmentId) ?? [];
          const entries = deriveProviderInstanceEntries(providers);
          const matched = findMatchingModel(entries, modelQuery);
          if (!matched) {
            return `Couldn't find an available model matching ${modelQuery}.`;
          }

          const result = await setThreadModelSelection({
            environmentId: t.environmentId,
            input: {
              threadId: t.threadId,
              modelSelection: createModelSelection(matched.instanceId, matched.modelSlug),
            },
          });
          if (result._tag === "Success") {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Switched {title} to {model}", {
                  title: t.title,
                  model: matched.displayName,
                }),
              }),
            );
            return `Switched ${t.title} to ${matched.displayName}.`;
          }
          return `Couldn't switch ${t.title} to ${matched.displayName}.`;
        }

        case "change_mode": {
          const resolved = resolveTargetOrMessage("No active thread to change mode on.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const interactionMode = normalizeInteractionMode(
            readStringParam(call.parameters, "interaction_mode", "interactionMode"),
          );
          const runtimeMode = normalizeRuntimeMode(
            readStringParam(call.parameters, "runtime_mode", "runtimeMode"),
          );
          if (!interactionMode && !runtimeMode) {
            return "Specify an interaction mode (default or plan) or a runtime permission mode.";
          }

          const applied: string[] = [];
          if (interactionMode) {
            const res = await setThreadInteractionMode({
              environmentId: t.environmentId,
              input: { threadId: t.threadId, interactionMode },
            });
            if (res._tag === "Success") {
              applied.push(`${interactionMode} mode`);
            }
          }
          if (runtimeMode) {
            const res = await setThreadRuntimeMode({
              environmentId: t.environmentId,
              input: { threadId: t.threadId, runtimeMode },
            });
            if (res._tag === "Success") {
              applied.push(`${runtimeMode} permissions`);
            }
          }

          if (applied.length > 0) {
            const summary = applied.join(" and ");
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Updated {title}", { title: t.title }),
                description: summary,
              }),
            );
            return `Switched ${t.title} to ${summary}.`;
          }
          return `Couldn't update mode on ${t.title}.`;
        }

        case "attach_file": {
          const resolved = resolveTargetOrMessage("No active thread to attach a file to.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const fileQuery = readStringParam(call.parameters, "file", "path", "name");
          if (!fileQuery) return "No file name provided.";
          const message = readStringParam(call.parameters, "message", "text");
          const shouldSend = readBooleanParam(call.parameters, "send") === true || message !== null;

          const found = await findWorkspaceFile(t, fileQuery);
          if (!found.ok) return found.message;
          const matchedPath = found.path;

          if (shouldSend) {
            const text = message ? `@${matchedPath} ${message}` : `@${matchedPath}`;
            const result = await startThreadTurn({
              environmentId: t.environmentId,
              input: {
                threadId: t.threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user",
                  text,
                  attachments: [],
                },
                runtimeMode: t.shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
                interactionMode: t.shell?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
                dispatchMode: "auto",
                createdAt: new Date().toISOString(),
              },
            });
            if (result._tag === "Success") {
              toastManager.add(
                stackedThreadToast({
                  type: "success",
                  title: gt("Sent {file} to {title}", { file: matchedPath, title: t.title }),
                }),
              );
              return `Sent ${matchedPath} to ${t.title}.`;
            }
            return `Couldn't send ${matchedPath} to ${t.title}.`;
          }

          const ref = scopeThreadRef(t.environmentId, t.threadId);
          const draftStore = useComposerDraftStore.getState();
          const currentPrompt = draftStore.getComposerDraft(ref)?.prompt ?? "";
          const nextPrompt =
            currentPrompt.trim().length > 0
              ? `${currentPrompt.trimEnd()} @${matchedPath} `
              : `@${matchedPath} `;
          draftStore.setPrompt(ref, nextPrompt);
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: t.environmentId, threadId: t.threadId },
          });
          toastManager.add(
            stackedThreadToast({
              type: "success",
              title: gt("Attached {file}", { file: matchedPath }),
              description: t.title,
            }),
          );
          return `Attached ${matchedPath} to ${t.title}.`;
        }

        case "attach_latest_screenshot": {
          const resolved = resolveTargetOrMessage("No active thread to attach a screenshot to.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const message = readStringParam(call.parameters, "message", "text");
          const shouldSend = readBooleanParam(call.parameters, "send") === true || message !== null;

          let screenshot: {
            readonly name: string;
            readonly mimeType: string;
            readonly sizeBytes: number;
            readonly dataUrl: string;
          };
          try {
            screenshot = await readTasksWebClient(props.environmentId).bots.getLatestScreenshot({});
          } catch (error) {
            return error instanceof Error ? error.message : "Couldn't find a recent screenshot.";
          }

          if (shouldSend) {
            const attachment: UploadChatImageAttachment = {
              type: "image",
              name: TrimmedNonEmptyString.make(screenshot.name),
              mimeType: TrimmedNonEmptyString.make(screenshot.mimeType),
              sizeBytes: NonNegativeInt.make(Math.max(0, Math.trunc(screenshot.sizeBytes))),
              dataUrl: TrimmedNonEmptyString.make(screenshot.dataUrl),
            };
            const result = await startThreadTurn({
              environmentId: t.environmentId,
              input: {
                threadId: t.threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user",
                  text: message ?? "",
                  attachments: [attachment],
                },
                runtimeMode: t.shell?.runtimeMode ?? DEFAULT_RUNTIME_MODE,
                interactionMode: t.shell?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
                dispatchMode: "auto",
                createdAt: new Date().toISOString(),
              },
            });
            if (result._tag === "Success") {
              void navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: t.environmentId, threadId: t.threadId },
              });
              toastManager.add(
                stackedThreadToast({
                  type: "success",
                  title: gt("Sent screenshot to {title}", { title: t.title }),
                  description: screenshot.name,
                }),
              );
              return `Sent ${screenshot.name} to ${t.title}.`;
            }
            return `Couldn't send screenshot to ${t.title}.`;
          }

          const file = dataUrlToImageFile(screenshot.dataUrl, screenshot.name, screenshot.mimeType);
          await readComposerImageBytes(file);
          const ref = scopeThreadRef(t.environmentId, t.threadId);
          const imageId = ChatAttachmentId.make(
            `voice-shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          );
          const image: ComposerImageAttachment = {
            type: "image",
            id: imageId,
            name: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            previewUrl: screenshot.dataUrl,
            file,
          };
          const draftStore = useComposerDraftStore.getState();
          const added = draftStore.addImage(ref, image);
          if (!added) {
            return `Couldn't attach ${screenshot.name} to ${t.title}.`;
          }
          await draftStore.appendPersistedAttachments(
            ref,
            [image],
            [
              {
                id: imageId,
                name: file.name,
                mimeType: file.type,
                sizeBytes: file.size,
                dataUrl: screenshot.dataUrl,
              },
            ],
          );
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: t.environmentId, threadId: t.threadId },
          });
          toastManager.add(
            stackedThreadToast({
              type: "success",
              title: gt("Attached screenshot"),
              description: screenshot.name,
            }),
          );
          return `Attached ${screenshot.name} to ${t.title}.`;
        }

        case "open_file": {
          const resolved = resolveTargetOrMessage("No active thread workspace to open a file in.");
          if (!resolved.ok) return resolved.message;
          const t = resolved.target;
          const fileQuery = readStringParam(call.parameters, "file", "path", "name");
          if (!fileQuery) return "No file name provided.";
          const rawLine = readNumberParam(call.parameters, "line", "lineNumber");
          const line = rawLine !== null && rawLine >= 1 ? Math.trunc(rawLine) : undefined;

          const found = await findWorkspaceFile(t, fileQuery);
          if (!found.ok) return found.message;
          const matchedPath = found.path;

          if (routeEnvironmentId !== t.environmentId || routeThreadId !== t.threadId) {
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: t.environmentId, threadId: t.threadId },
            });
          }
          useRightPanelStore
            .getState()
            .openFile(scopeThreadRef(t.environmentId, t.threadId), matchedPath, line);
          return line ? `Opened ${matchedPath} at line ${line}.` : `Opened ${matchedPath}.`;
        }

        case "open_settings": {
          const section = readStringParam(call.parameters, "section", "page", "tab");
          const route = resolveSettingsRoute(section);
          if (!route) {
            return `Couldn't find a Settings section matching ${section}.`;
          }
          if (route === "/settings/instructions") {
            void navigate({ to: "/settings/$section", params: { section: "instructions" } });
          } else {
            void navigate({ to: route });
          }
          return section ? `Opened ${section} Settings.` : "Opened Settings.";
        }

        case "switch_sidebar_tab": {
          const rawTab = readStringParam(call.parameters, "tab", "section")?.toLowerCase();
          const isMonitor = rawTab === "live" || rawTab === "monitor" || rawTab === "cue";
          const isPlan = rawTab === "plan" || rawTab === "tasks" || rawTab === "mine";
          if (!isMonitor && !isPlan) {
            return "Specify live/monitor or plan/tasks.";
          }
          if (!effectiveTarget) {
            return "Open a thread first to switch the right panel.";
          }
          const ref = scopeThreadRef(effectiveTarget.environmentId, effectiveTarget.threadId);
          setPanelTaskKey(rightPanelHostRef(ref), undefined);
          useRightPanelStore.getState().openFeature(ref, isMonitor ? "tasks" : "tasks.mine");
          return isMonitor ? "Opened Cue Monitor." : "Opened My tasks.";
        }

        case "change_appearance": {
          const rawMode = readStringParam(
            call.parameters,
            "mode",
            "theme",
            "appearance",
          )?.toLowerCase();
          const mode =
            rawMode === "light" || rawMode === "dark" || rawMode === "system"
              ? rawMode
              : rawMode === "auto"
                ? "system"
                : null;
          if (!mode) {
            return "Specify light, dark, or system appearance.";
          }
          setAppearanceMode(mode);
          return `Switched appearance to ${mode} mode.`;
        }

        case "change_voice": {
          const voiceQuery = readStringParam(call.parameters, "voice", "name", "query");
          if (!voiceQuery) return "No voice name provided.";
          try {
            const client = readTasksWebClient(props.environmentId);
            const config = await client.bots.getVoiceConfig({});
            const matched = findMatchingVoice(config.voices, voiceQuery);
            if (!matched) {
              return `Couldn't find a voice matching ${voiceQuery}.`;
            }
            await client.bots.saveVoiceConfig({ voiceId: matched.id });
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Voice set to {name}", { name: matched.name }),
                description: gt("Applies on the next live session."),
              }),
            );
            return `Switched Cue voice to ${matched.name} for next time.`;
          } catch (error) {
            return error instanceof Error ? error.message : "Couldn't update Cue voice.";
          }
        }

        case "list_plan": {
          try {
            const result = await readTasksWebClient(props.environmentId).tasks.search({
              limit: 200,
            });
            const active = result.tasks.filter(isActivePlanTask);
            if (active.length === 0) {
              return "Your Plan is clear.";
            }
            const shown = active.slice(0, 8).map((task) => task.title);
            const remaining = active.length - shown.length;
            const more = remaining > 0 ? `, plus ${remaining} more` : "";
            return `Plan (${active.length}): ${shown.join("; ")}${more}.`;
          } catch (error) {
            return error instanceof Error ? error.message : "Couldn't load Plan items.";
          }
        }

        case "complete_plan_item": {
          const query = readStringParam(call.parameters, "query", "title", "item", "text");
          if (!query) return "No Plan item specified.";
          try {
            const client = readTasksWebClient(props.environmentId);
            const result = await client.tasks.search({ limit: 200 });
            const matched = findMatchingPlanTask(result.tasks, query);
            if (!matched) {
              return `Couldn't find an open Plan item matching ${query}.`;
            }
            await client.tasks.update({
              id: matched.id,
              status: TrimmedNonEmptyString.make("Done"),
            });
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Marked done on Plan"),
                description: matched.title,
              }),
            );
            return `Marked ${matched.title} done on Plan.`;
          } catch (error) {
            return error instanceof Error ? error.message : "Couldn't complete Plan item.";
          }
        }

        case "log_to_plan": {
          const idea = readStringParam(call.parameters, "idea", "title", "text");
          if (!idea) return "No plan idea provided.";
          const taskEnvId = effectiveTarget?.environmentId ?? props.environmentId;
          const projectId = effectiveTarget?.shell?.projectId ?? null;
          try {
            await readTasksWebClient(taskEnvId).tasks.create({
              ...(projectId ? { projectId } : {}),
              title: TrimmedNonEmptyString.make(idea),
              description: "",
              status: TrimmedNonEmptyString.make("Backlog"),
              tags: [TaskTag.make("plan")],
              audience: "agent",
            });
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: gt("Logged to Plan"),
                description: idea,
              }),
            );
            return "Logged to Plan.";
          } catch (error) {
            const message = error instanceof Error ? error.message : "Try again.";
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't log to Plan"),
                description: message,
              }),
            );
            return `Couldn't log to Plan: ${message}`;
          }
        }

        case "get_live_status": {
          const { workingThreads, waitingThreads, errorThreads, runningSubagents } =
            summarizeLiveThreadsStatus(props.threads, subagentHints);
          const runningReleases = releases
            .filter((job) => job.status === "running")
            .map((job) => ({ kind: job.kind, projectTitle: job.projectTitle }));
          return buildSpokenStatusSummary({
            workingThreads,
            waitingThreads,
            errorThreads,
            runningSubagents,
            runningReleases,
          });
        }

        case "set_auto_deploy": {
          const enabled = readBooleanParam(call.parameters, "enabled", "auto_deploy", "autoDeploy");
          if (enabled === null) {
            return "Specify whether to turn auto-deploy on or off.";
          }
          const autoRestart = readBooleanParam(
            call.parameters,
            "auto_restart",
            "autoRestart",
            "autoRestartApp",
          );
          const projectQuery = readStringParam(call.parameters, "project", "projectName", "query");
          const matchedProject = projectQuery
            ? findMatchingProject(projects, projectQuery)
            : ((effectiveTarget?.shell
                ? projectByKey.get(
                    `${effectiveTarget.shell.environmentId}:${effectiveTarget.shell.projectId}`,
                  )
                : undefined) ??
              projects.find((project) => project.environmentId === props.environmentId) ??
              projects[0] ??
              null);
          if (!matchedProject) {
            return projectQuery
              ? `Couldn't find a project matching ${projectQuery}.`
              : "No project available to update auto-deploy for.";
          }

          try {
            const saved = await readTasksWebClient(
              matchedProject.environmentId,
            ).bots.setProjectReleasePrefs({
              projectId: matchedProject.id,
              autoDeploy: enabled,
              ...(autoRestart !== null ? { autoRestartApp: autoRestart } : {}),
            });
            updateProjectDeployStatus(matchedProject.environmentId, saved.projectId, (cur) => ({
              ...cur,
              autoDeploy: saved.autoDeploy,
              autoRestartApp: saved.autoRestartApp,
            }));
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: saved.autoDeploy
                  ? gt("Auto-deploy on for {project}", { project: matchedProject.title })
                  : gt("Auto-deploy off for {project}", { project: matchedProject.title }),
              }),
            );
            return saved.autoDeploy
              ? `Auto-deploy is now on for ${matchedProject.title}.`
              : `Auto-deploy is off for ${matchedProject.title}.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : "Try again.";
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Couldn't update auto-deploy"),
                description: message,
              }),
            );
            return `Couldn't update auto-deploy for ${matchedProject.title}: ${message}`;
          }
        }

        case "end_briefing": {
          return "Ended.";
        }

        default: {
          return `Unknown tool: ${call.toolName}.`;
        }
      }
    },
    [
      archiveThread,
      gt,
      interruptThreadTurn,
      navigate,
      pinThread,
      projects,
      props.environmentId,
      props.threads,
      releases,
      resolveTargetThread,
      respondToApproval,
      routeEnvironmentId,
      routeThreadId,
      searchProjectEntries,
      setThreadInteractionMode,
      setThreadModelSelection,
      setThreadRuntimeMode,
      settleThread,
      snoozeThread,
      startThreadTurn,
      subagentHints,
      unarchiveThread,
      unpinThread,
      updateThreadMetadata,
    ],
  );

  const stopLiveSession = useCallback((options?: { readonly clearPrompt?: boolean }) => {
    liveStartNonceRef.current += 1;
    liveStartingRef.current = false;
    const handle = liveSessionRef.current;
    liveSessionRef.current = null;
    const wasActive = liveActiveRef.current;
    liveActiveRef.current = false;
    liveTranscriptRef.current = "";
    liveMicLabelRef.current = "";
    liveLevelRef.current = 0;
    handle?.stop();
    if (wasActive) {
      setVoiceListeningState({
        listening: false,
        liveActive: false,
        available: speechAvailableRef.current,
        transcript: "",
        level: 0,
        micLabel: "",
      });
    }
    if (options?.clearPrompt) {
      setActiveVoicePrompt(null);
    }
  }, []);

  const tryStartLiveSession = useCallback(
    async (options: {
      readonly prompt: VoiceBriefingPrompt;
      readonly firstMessage: string;
      readonly initialPrompt?: string;
      readonly target: LiveTargetThread | null;
      readonly manual: boolean;
      readonly onFallbackBeforeLive?: () => void;
    }): Promise<boolean> => {
      if (!options.manual && !voiceEnabledRef.current) return false;
      if (
        speechBusyElsewhereRef.current ||
        globalDictationActiveRef.current ||
        (!options.manual && Date.now() < globalDictationCooldownUntilRef.current)
      ) {
        return false;
      }
      if (Date.now() < liveCooldownUntilRef.current) return false;
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return false;

      const sessionId = ++liveStartNonceRef.current;
      liveStartingRef.current = true;
      let session: { readonly signedUrl: string; readonly voiceId: string };
      try {
        session = await readTasksWebClient(props.environmentId).bots.startLiveVoiceSession({});
      } catch (error) {
        if (liveStartNonceRef.current === sessionId) {
          liveStartingRef.current = false;
        }
        if (isLiveUnavailableError(error)) {
          liveCooldownUntilRef.current = Date.now() + LIVE_UNAVAILABLE_COOLDOWN_MS;
        }
        return false;
      }

      if (liveStartNonceRef.current !== sessionId) {
        return true;
      }
      liveStartingRef.current = false;

      if (
        (!options.manual && !voiceEnabledRef.current) ||
        speechBusyElsewhereRef.current ||
        globalDictationActiveRef.current ||
        (!options.manual && Date.now() < globalDictationCooldownUntilRef.current)
      ) {
        return true;
      }

      const previousHandle = liveSessionRef.current;
      liveSessionRef.current = null;
      previousHandle?.stop();
      pendingStartRef.current = null;
      clearListenTimer();
      resetVadState();
      waitingReplyModeRef.current = "none";
      waitingPromptIdRef.current = null;
      speechDraftRef.current = "";
      speech.cancel();
      stopBriefingSpeech();

      liveActiveRef.current = true;
      liveTranscriptRef.current = "";
      liveMicLabelRef.current = "";
      liveLevelRef.current = 0;
      setVoiceListeningState({
        listening: true,
        liveActive: true,
        available: true,
        transcript: "",
        level: 0,
        micLabel: "",
      });
      setActiveVoicePrompt({ ...options.prompt, autoListening: true });

      const pushLiveListeningState = () => {
        if (!liveActiveRef.current || liveStartNonceRef.current !== sessionId) return;
        setVoiceListeningState({
          listening: true,
          liveActive: true,
          available: true,
          transcript: liveTranscriptRef.current,
          level: liveLevelRef.current,
          micLabel: liveMicLabelRef.current,
        });
      };

      const liveContext = buildLiveContextRef.current(options.target, options.target?.detail);
      let reachedLive = false;
      let sessionFinished = false;

      const handle = startElevenLabsLiveSession({
        signedUrl: session.signedUrl,
        voiceId: session.voiceId,
        firstMessage: options.firstMessage,
        liveContext,
        ...(options.initialPrompt ? { initialPrompt: options.initialPrompt } : {}),
        idleTimeoutMs: LIVE_SESSION_IDLE_TIMEOUT_MS,
        responseTimeoutMs: LIVE_SESSION_RESPONSE_TIMEOUT_MS,
        speechHoldTimeoutMs: LIVE_SESSION_SPEECH_HOLD_TIMEOUT_MS,
        maxDurationMs: LIVE_SESSION_MAX_DURATION_MS,
        onStateChange: (state) => {
          if (sessionFinished || liveStartNonceRef.current !== sessionId) return;
          if (state === "live" || state === "speaking") {
            reachedLive = true;
          }
        },
        onMicLevel: (level) => {
          if (sessionFinished || liveStartNonceRef.current !== sessionId) return;
          liveLevelRef.current = level;
          pushLiveListeningState();
        },
        onMicReady: (micLabel) => {
          if (sessionFinished || liveStartNonceRef.current !== sessionId) return;
          liveMicLabelRef.current = micLabel;
          pushLiveListeningState();
        },
        onUserTranscript: (text) => {
          if (sessionFinished || liveStartNonceRef.current !== sessionId) return;
          const trimmed = text.trim();
          if (!trimmed) return;
          liveTranscriptRef.current = trimmed;
          pushLiveListeningState();
          const current = readActiveVoicePrompt();
          if (current) {
            setActiveVoicePrompt({ ...current, autoListening: true, lastHeard: trimmed });
          }
        },
        onAgentResponse: (text) => {
          if (sessionFinished || liveStartNonceRef.current !== sessionId) return;
          const trimmed = text.trim();
          if (!trimmed) return;
          const current = readActiveVoicePrompt();
          if (current) {
            setActiveVoicePrompt({ ...current, spokenText: trimmed, autoListening: true });
          }
        },
        onToolCall: (call) => executeLiveToolCallRef.current(call, options.target),
        onError: (message) => {
          console.error("[cue:voice] ElevenLabs live session error:", message);
          if (reachedLive || !options.onFallbackBeforeLive) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt("Live voice disconnected"),
                description: message,
                actionProps: {
                  children: gt("Voice settings"),
                  onClick: () => void navigate({ to: "/settings/voice", hash: "voice-briefings" }),
                },
              }),
            );
          }
        },
        onEnded: (reason) => {
          if (sessionFinished) return;
          sessionFinished = true;
          const isCurrent = liveStartNonceRef.current === sessionId;
          if (isCurrent) {
            liveSessionRef.current = null;
            liveActiveRef.current = false;
            liveTranscriptRef.current = "";
            liveMicLabelRef.current = "";
            liveLevelRef.current = 0;
            setVoiceListeningState({
              listening: false,
              liveActive: false,
              available: speechAvailableRef.current,
              transcript: "",
              level: 0,
              micLabel: "",
            });
            setActiveVoicePrompt(null);
            if (reason === "error" && !reachedLive && options.onFallbackBeforeLive) {
              options.onFallbackBeforeLive();
            }
          }
        },
      });

      if (sessionFinished || liveStartNonceRef.current !== sessionId) {
        handle.stop();
      } else {
        liveSessionRef.current = handle;
      }

      return true;
    },
    [clearListenTimer, gt, navigate, props.environmentId, resetVadState, speech],
  );

  const toggleManualListen = useCallback(() => {
    if (liveActiveRef.current || liveStartingRef.current) {
      stopLiveSession({ clearPrompt: true });
      return;
    }
    if (isListening || pendingStartRef.current !== null) {
      pendingStartRef.current = null;
      if (isListening) {
        stopCaptureAndFinish(waitingPromptIdRef.current);
      } else {
        clearListenTimer();
        resetVadState();
        waitingReplyModeRef.current = "none";
        waitingPromptIdRef.current = null;
        const current = readActiveVoicePrompt();
        if (current?.kind === "command") {
          setActiveVoicePrompt(null);
        } else if (current?.autoListening) {
          setActiveVoicePrompt({ ...current, autoListening: false });
        }
      }
      return;
    }
    const existing = activePromptRef.current;
    if (existing && existing.kind !== "command") {
      const matchingShell =
        props.threads.find(
          (shell) =>
            shell.environmentId === existing.environmentId && shell.id === existing.threadId,
        ) ?? null;
      const target: LiveTargetThread = {
        environmentId: existing.environmentId,
        threadId: existing.threadId,
        title: existing.title,
        shell: matchingShell,
        detail: existing.spokenText || null,
      };
      void tryStartLiveSession({
        prompt: existing,
        firstMessage: "Hey, what's up?",
        target,
        manual: true,
        onFallbackBeforeLive: () => startListeningWindow(existing, "briefing", true),
      }).then((started) => {
        if (!started) {
          startListeningWindow(existing, "briefing", true);
        }
      });
      return;
    }
    const target = resolveTargetThread(false);
    const commandPrompt: VoiceBriefingPrompt = {
      id: `command:${Date.now()}`,
      environmentId: target?.environmentId ?? props.environmentId,
      threadId: target?.threadId ?? ("" as ThreadId),
      title: target?.title ?? gt("Voice command"),
      kind: "command",
      spokenText: "",
      autoListening: true,
    };
    void tryStartLiveSession({
      prompt: commandPrompt,
      firstMessage: "Hey, what's up?",
      target: target ? { ...target, detail: null } : null,
      manual: true,
      onFallbackBeforeLive: () => startListeningWindow(commandPrompt, "command", true),
    }).then((started) => {
      if (!started) {
        startListeningWindow(commandPrompt, "command", true);
      }
    });
  }, [
    clearListenTimer,
    gt,
    isListening,
    props.environmentId,
    props.threads,
    resetVadState,
    resolveTargetThread,
    startListeningWindow,
    stopCaptureAndFinish,
    stopLiveSession,
    tryStartLiveSession,
  ]);

  const cancelListening = useCallback(() => {
    briefingNonceRef.current += 1;
    pendingStartRef.current = null;
    stopLiveSession();
    clearListenTimer();
    resetVadState();
    waitingReplyModeRef.current = "none";
    waitingPromptIdRef.current = null;
    speechDraftRef.current = "";
    speech.cancel();
    stopBriefingSpeech();
    setActiveVoicePrompt(null);
  }, [clearListenTimer, resetVadState, speech, stopLiveSession]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the single authoritative voice command controller for Talk buttons
  useEffect(() => {
    return registerVoiceCommandController({
      toggleListen: toggleManualListen,
      cancelListen: cancelListening,
    });
  }, [cancelListening, toggleManualListen]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Cmd+Shift+V outside text fields to toggle on-demand voice actions
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "v"
      ) {
        if (isEditableEventTarget(event.target)) return;
        event.preventDefault();
        toggleManualListen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleManualListen]);

  const micBusy = speech.busyElsewhere || isListening || liveActive;
  const micBusyRef = useRef(micBusy);
  const globalDictationActiveRef = useRef(false);
  const globalDictationCooldownUntilRef = useRef(0);
  const deferredBriefingRef = useRef<{
    readonly prompt: VoiceBriefingPrompt | null;
    readonly spokenText: string;
    readonly listenAfter: boolean;
    readonly detail?: string | null;
  } | null>(null);
  const deferTimerRef = useRef<number | null>(null);

  const clearDeferTimer = useCallback(() => {
    if (deferTimerRef.current !== null) {
      window.clearTimeout(deferTimerRef.current);
      deferTimerRef.current = null;
    }
  }, []);

  const speakOrDeferBriefing = useCallback(
    (item: {
      readonly prompt: VoiceBriefingPrompt | null;
      readonly spokenText: string;
      readonly listenAfter: boolean;
      readonly detail?: string | null;
    }) => {
      if (!voiceEnabledRef.current) return;
      // Skip briefings completely when the mic, global dictation key, or another voice session is active.
      if (
        micBusyRef.current ||
        globalDictationActiveRef.current ||
        Date.now() < globalDictationCooldownUntilRef.current ||
        liveActiveRef.current ||
        liveStartingRef.current
      ) {
        return;
      }
      deferredBriefingRef.current = null;
      clearDeferTimer();
      const speakFallback = () => {
        if (
          !voiceEnabledRef.current ||
          micBusyRef.current ||
          globalDictationActiveRef.current ||
          Date.now() < globalDictationCooldownUntilRef.current ||
          liveActiveRef.current
        ) {
          return;
        }
        if (item.prompt) {
          setActiveVoicePrompt(item.prompt);
        }
        void speakNeuralBriefing(props.environmentId, item.spokenText, {
          onError: reportSpeechError,
          ...(item.listenAfter && item.prompt
            ? { onEnded: () => startListeningWindow(item.prompt!, "briefing") }
            : {}),
        });
      };
      if (item.listenAfter && item.prompt) {
        const matchingShell =
          props.threads.find(
            (shell) =>
              shell.environmentId === item.prompt!.environmentId &&
              shell.id === item.prompt!.threadId,
          ) ?? null;
        const target: LiveTargetThread = {
          environmentId: item.prompt.environmentId,
          threadId: item.prompt.threadId,
          title: item.prompt.title,
          shell: matchingShell,
          detail: item.detail?.trim() ? item.detail : item.spokenText,
        };
        void tryStartLiveSession({
          prompt: item.prompt,
          firstMessage: "",
          initialPrompt: LIVE_BRIEFING_INITIAL_PROMPT,
          target,
          manual: false,
          onFallbackBeforeLive: speakFallback,
        }).then((started) => {
          if (!started) {
            speakFallback();
          }
        });
        return;
      }
      speakFallback();
    },
    [
      clearDeferTimer,
      props.environmentId,
      props.threads,
      reportSpeechError,
      startListeningWindow,
      tryStartLiveSession,
    ],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest prompt, preference, mic state, releases, and live handlers current for async speech callbacks
  useLayoutEffect(() => {
    activePromptRef.current = activePrompt;
    voiceEnabledRef.current = props.voiceEnabled;
    micBusyRef.current = micBusy;
    speechAvailableRef.current = speech.available;
    speechBusyElsewhereRef.current = speech.busyElsewhere;
    releasesRef.current = releases;
    handleTranscriptRef.current = executeVoiceTranscript;
    buildLiveContextRef.current = buildLiveContext;
    executeLiveToolCallRef.current = executeLiveToolCall;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mutes and skips active briefings immediately whenever another Cue mic starts
  useEffect(() => {
    if (speech.busyElsewhere) {
      briefingNonceRef.current += 1;
      deferredBriefingRef.current = null;
      clearDeferTimer();
      stopBriefingSpeech();
      stopLiveSession({ clearPrompt: true });
    }
  }, [clearDeferTimer, speech.busyElsewhere, stopLiveSession]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cuts Cue voice immediately whenever the global dictation key (Globe/Fn or Halo shortcut) or Cue dictation chord is held
  useEffect(() => {
    const cutVoiceForDictation = () => {
      briefingNonceRef.current += 1;
      deferredBriefingRef.current = null;
      clearDeferTimer();
      cancelListening();
    };

    const unsubChord = subscribeDictationShortcut(() => {
      globalDictationCooldownUntilRef.current = Date.now() + GLOBAL_DICTATION_RELEASE_COOLDOWN_MS;
      cutVoiceForDictation();
    });

    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key === "Fn" || event.code === "Fn") {
        globalDictationActiveRef.current = true;
        cutVoiceForDictation();
      }
    };
    const onKeyUpCapture = (event: KeyboardEvent) => {
      if (event.key === "Fn" || event.code === "Fn") {
        globalDictationActiveRef.current = false;
        globalDictationCooldownUntilRef.current = Date.now() + GLOBAL_DICTATION_RELEASE_COOLDOWN_MS;
      }
    };
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keyup", onKeyUpCapture, true);

    const unsubGlobal = readTasksWebClient(props.environmentId).bots.subscribeGlobalDictation(
      (state) => {
        if (state.active) {
          globalDictationActiveRef.current = true;
          cutVoiceForDictation();
        } else if (globalDictationActiveRef.current) {
          globalDictationActiveRef.current = false;
          globalDictationCooldownUntilRef.current =
            Date.now() + GLOBAL_DICTATION_RELEASE_COOLDOWN_MS;
        }
      },
      () => {
        // Ignore stream errors on non-macOS or disconnecting environments.
      },
    );

    return () => {
      unsubChord();
      unsubGlobal();
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keyup", onKeyUpCapture, true);
    };
  }, [cancelListening, clearDeferTimer, props.environmentId]);

  const prevVoiceEnabledRef = useRef(props.voiceEnabled);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels in-flight async briefing reads, live sessions, and timers on unmount
  useEffect(() => {
    return () => {
      briefingNonceRef.current += 1;
      liveStartNonceRef.current += 1;
      liveStartingRef.current = false;
      liveSessionRef.current?.stop();
      liveSessionRef.current = null;
      liveActiveRef.current = false;
      deferredBriefingRef.current = null;
      clearDeferTimer();
      clearListenTimer();
      resetVadState();
    };
  }, [clearDeferTimer, clearListenTimer, resetVadState]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- immediately stops background briefings and live sessions when Voice is toggled Off
  useEffect(() => {
    const wasEnabled = prevVoiceEnabledRef.current;
    prevVoiceEnabledRef.current = props.voiceEnabled;
    if (wasEnabled && !props.voiceEnabled) {
      briefingNonceRef.current += 1;
      pendingStartRef.current = null;
      deferredBriefingRef.current = null;
      stopLiveSession();
      clearDeferTimer();
      clearListenTimer();
      resetVadState();
      waitingReplyModeRef.current = "none";
      waitingPromptIdRef.current = null;
      speech.cancel();
      stopBriefingSpeech();
      setActiveVoicePrompt(null);
    }
  }, [
    clearDeferTimer,
    clearListenTimer,
    props.voiceEnabled,
    resetVadState,
    speech,
    stopLiveSession,
  ]);

  const seenThreadStatesRef = useRef<Map<string, string> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes deploy status, triggers auto-deploy or deploy reminder toast, and speaks neural briefings when active threads finish
  useEffect(() => {
    const nextMap = new Map<string, string>();
    const prevMap = seenThreadStatesRef.current;

    for (const thread of props.threads) {
      if (isBotThreadId(thread.id)) continue;
      if (isSubagentThread(thread)) continue;
      if (thread.archivedAt !== null || thread.settledAt !== null) continue;

      const status = thread.runtime?.status ?? thread.latestRun?.status ?? "idle";
      const key = `${thread.environmentId}:${thread.id}`;
      nextMap.set(key, status);

      if (prevMap === null) continue;
      const previous = prevMap.get(key);
      if (!isActiveStatus(previous)) continue;

      const title = thread.title.trim() || "your thread";
      const expectedRunId = thread.latestRun?.runId ?? null;
      const threadEnvironmentId = thread.environmentId;
      const threadId = thread.id;
      const promptId = `thread:${thread.id}:${thread.updatedAt}`;

      if (status === "completed") {
        void (async () => {
          const deployStatus = await refreshThreadDeployStatus(threadEnvironmentId, threadId);
          if (
            !deployStatus ||
            !deployStatus.hasDeployScript ||
            deployStatus.undeployedCommits <= 0
          ) {
            return;
          }
          const deployScopeKey = `${threadEnvironmentId}:${deployStatus.projectId ?? threadId}`;
          const alreadyDeploying =
            deployStatus.deploying ||
            inFlightAutoDeploysRef.current.has(deployScopeKey) ||
            (threadEnvironmentId === props.environmentId &&
              releasesRef.current.some(
                (r) =>
                  r.status === "running" &&
                  r.kind === "deploy" &&
                  (r.threadId === threadId ||
                    (deployStatus.projectId !== null && r.projectId === deployStatus.projectId)),
              ));
          if (alreadyDeploying) return;

          if (deployStatus.autoDeploy) {
            inFlightAutoDeploysRef.current.add(deployScopeKey);
            void startThreadRelease(threadEnvironmentId, threadId, "deploy")
              .catch((error) => {
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: gt("Couldn't start deploy"),
                    description: error instanceof Error ? error.message : gt("Try again."),
                  }),
                );
              })
              .finally(() => {
                inFlightAutoDeploysRef.current.delete(deployScopeKey);
              });
            toastManager.add(
              stackedThreadToast({
                type: "info",
                title: gt("Auto-deploying {project}", { project: deployStatus.projectTitle }),
                description:
                  !deployStatus.isSelfApp && deployStatus.autoRestartApp
                    ? gt("Building in background and restarting automatically.")
                    : gt("Building in background. You'll be notified when ready."),
              }),
            );
          } else {
            const count = deployStatus.undeployedCommits;
            const toastTitle =
              count === 1
                ? gt("1 undeployed commit in {project}", { project: deployStatus.projectTitle })
                : gt("{count} undeployed commits in {project}", {
                    count,
                    project: deployStatus.projectTitle,
                  });
            const deployProjectId = deployStatus.projectId;
            toastManager.add(
              stackedThreadToast({
                type: "info",
                title: toastTitle,
                description: title,
                actionProps: {
                  children: gt("Deploy"),
                  onClick: () => {
                    void startThreadRelease(threadEnvironmentId, threadId, "deploy").catch(
                      (error) => {
                        toastManager.add(
                          stackedThreadToast({
                            type: "error",
                            title: gt("Couldn't start deploy"),
                            description: error instanceof Error ? error.message : gt("Try again."),
                          }),
                        );
                      },
                    );
                  },
                },
                ...(deployProjectId
                  ? {
                      data: {
                        secondaryActionProps: {
                          children: gt("Auto-deploy"),
                          onClick: () => {
                            void readTasksWebClient(threadEnvironmentId)
                              .bots.setProjectReleasePrefs({
                                projectId: ProjectId.make(deployProjectId),
                                autoDeploy: true,
                              })
                              .then((saved) => {
                                updateProjectDeployStatus(
                                  threadEnvironmentId,
                                  saved.projectId,
                                  (cur) => ({
                                    ...cur,
                                    autoDeploy: saved.autoDeploy,
                                    autoRestartApp: saved.autoRestartApp,
                                  }),
                                );
                                return startThreadRelease(threadEnvironmentId, threadId, "deploy");
                              })
                              .catch((error) => {
                                toastManager.add(
                                  stackedThreadToast({
                                    type: "error",
                                    title: gt("Couldn't enable auto-deploy"),
                                    description:
                                      error instanceof Error ? error.message : gt("Try again."),
                                  }),
                                );
                              });
                          },
                        },
                      },
                    }
                  : {}),
              }),
            );
          }
        })();

        if (props.voiceEnabled) {
          const nonce = ++briefingNonceRef.current;
          void (async () => {
            const assistantText = await readLatestAssistantMessage(
              threadEnvironmentId,
              threadId,
              expectedRunId,
            );
            if (briefingNonceRef.current !== nonce || !voiceEnabledRef.current) return;
            const spokenText = buildThreadDoneBriefing({ title, assistantText });
            const prompt: VoiceBriefingPrompt = {
              id: promptId,
              environmentId: threadEnvironmentId,
              threadId,
              title,
              kind: "thread_done",
              spokenText,
            };
            speakOrDeferBriefing({
              prompt,
              spokenText,
              listenAfter: true,
              detail: assistantText,
            });
          })();
        }
      } else if (status === "failed" && props.voiceEnabled) {
        const nonce = ++briefingNonceRef.current;
        const lastError = thread.runtime?.lastError ?? null;
        const speakFailure = (assistantText: string | null) => {
          if (briefingNonceRef.current !== nonce || !voiceEnabledRef.current) return;
          const spokenText = buildThreadErrorBriefing({
            title,
            lastError,
            assistantText,
          });
          const prompt: VoiceBriefingPrompt = {
            id: promptId,
            environmentId: threadEnvironmentId,
            threadId,
            title,
            kind: "thread_error",
            spokenText,
          };
          speakOrDeferBriefing({
            prompt,
            spokenText,
            listenAfter: true,
            detail: lastError ?? assistantText,
          });
        };
        if (lastError !== null && lastError.trim().length > 0) {
          speakFailure(null);
        } else {
          void (async () => {
            const assistantText = await readLatestAssistantMessage(
              threadEnvironmentId,
              threadId,
              expectedRunId,
            );
            speakFailure(assistantText);
          })();
        }
      }
    }

    seenThreadStatesRef.current = nextMap;
  }, [
    gt,
    props.environmentId,
    props.threads,
    props.voiceEnabled,
    refreshThreadDeployStatus,
    speakOrDeferBriefing,
  ]);

  const prevReleaseStatusRef = useRef<Map<string, string> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates deploy status badges on release start/finish and speaks neural status when a background Merge or Deploy finishes
  useEffect(() => {
    const nextMap = new Map<string, string>();
    const prevMap = prevReleaseStatusRef.current;
    const threadsToRefresh = new Set<ThreadId>();

    for (const job of releases) {
      nextMap.set(job.id, job.status);
      const previous = prevMap?.get(job.id);

      if (job.kind === "deploy") {
        if (job.status === "running" && previous !== "running") {
          if (job.projectId) {
            updateProjectDeployStatus(props.environmentId, job.projectId, (cur) => ({
              ...cur,
              deploying: true,
            }));
          }
          threadsToRefresh.add(job.threadId);
          if (routeEnvironmentId === props.environmentId && routeThreadId) {
            threadsToRefresh.add(routeThreadId);
          }
        } else if (previous === "running" && job.status !== "running") {
          if (job.projectId) {
            updateProjectDeployStatus(props.environmentId, job.projectId, (cur) => ({
              ...cur,
              deploying: false,
            }));
          }
          threadsToRefresh.add(job.threadId);
          if (routeEnvironmentId === props.environmentId && routeThreadId) {
            threadsToRefresh.add(routeThreadId);
          }
        }
      } else if (job.kind === "merge" && previous === "running" && job.status === "succeeded") {
        threadsToRefresh.add(job.threadId);
        if (routeEnvironmentId === props.environmentId && routeThreadId) {
          threadsToRefresh.add(routeThreadId);
        }
      }

      if (prevMap === null || !props.voiceEnabled) continue;
      if (previous !== "running") continue;

      if (job.status === "succeeded") {
        briefingNonceRef.current += 1;
        const spokenText = buildReleaseDoneBriefing({
          projectTitle: job.projectTitle,
          kind: job.kind,
          summary: job.summary,
        });
        speakOrDeferBriefing({ prompt: null, spokenText, listenAfter: false });
      } else if (job.status === "failed") {
        briefingNonceRef.current += 1;
        const spokenText = buildReleaseErrorBriefing({
          projectTitle: job.projectTitle,
          kind: job.kind,
          error: job.error,
          step: job.step,
        });
        const prompt: VoiceBriefingPrompt = {
          id: `release:${job.id}`,
          environmentId: props.environmentId,
          threadId: job.threadId as ThreadId,
          title: `${job.projectTitle} ${job.kind}`,
          kind: "release_error",
          spokenText,
        };
        speakOrDeferBriefing({
          prompt,
          spokenText,
          listenAfter: true,
          detail: job.error ?? job.step,
        });
      }
    }

    for (const threadId of threadsToRefresh) {
      if (!isBotThreadId(threadId)) {
        void refreshThreadDeployStatus(props.environmentId, threadId);
      }
    }

    prevReleaseStatusRef.current = nextMap;
  }, [
    props.environmentId,
    props.voiceEnabled,
    refreshThreadDeployStatus,
    releases,
    routeEnvironmentId,
    routeThreadId,
    speakOrDeferBriefing,
  ]);

  return null;
}
