import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isCompactionCommandMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Notification,
} from "@t3tools/contracts/orchestrationV2";
import { reportLabel } from "@t3tools/provider-core/server/notification";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const APPROVAL_REQUEST_KINDS = new Set([
  "command",
  "file-change",
  "file-read",
  "permission",
  "mcp-elicitation",
]);

function isNeedsYouRequestKind(kind: string): boolean {
  return kind === "user_input" || APPROVAL_REQUEST_KINDS.has(kind);
}

const MAX_ROLLUP_DETAIL_CHARS = 280;
const MAX_WAKE_RESULT_CHARS = 2_000;
const WAKE_MESSAGE_PREFIX = "message:studio-rollup:";

function clip(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).toWellFormed()}…`;
}

function clipDetail(text: string | undefined): string | undefined {
  const normalized = text?.replace(/\s+/g, " ").trim();
  return normalized ? clip(normalized, MAX_ROLLUP_DETAIL_CHARS) : undefined;
}

/**
 * Wakes a Studio's main chat when a thread it did not delegate (opened from the Threads panel,
 * or started by a schedule) finishes, so it reports every thread. Delegated threads have their
 * own completion wake. A thread that needs input only leaves a note: the user answers it there.
 */
export class StudioRollupReactor extends Context.Service<
  StudioRollupReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/StudioRollupReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;

  const resolveStudioMainThreadId = Effect.fnUntraced(function* (threadId: ThreadId) {
    const thread = yield* projections.findThread(threadId);
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.lineage.relationshipToParent === "subagent"
    ) {
      return null;
    }
    const maybeProject = yield* projects
      .getById(thread.projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (
      Option.isNone(maybeProject) ||
      maybeProject.value.deletedAt !== null ||
      maybeProject.value.studioMainThreadId == null ||
      maybeProject.value.studioMainThreadId === thread.id
    ) {
      return null;
    }
    const mainThread = yield* projections.findThread(maybeProject.value.studioMainThreadId);
    if (mainThread === null || mainThread.archivedAt !== null || mainThread.deletedAt !== null) {
      return null;
    }
    return {
      thread,
      mainThreadId: maybeProject.value.studioMainThreadId,
    } as const;
  });

  const handle: StudioRollupReactor["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "run.updated") {
        const status = event.payload.status;
        if (status !== "completed" && status !== "failed") return;
        if (event.payload.delegatedTaskId !== undefined) return;
        const resolved = yield* resolveStudioMainThreadId(event.threadId);
        if (resolved === null) return;

        const records = yield* projections.getThreadRecords(resolved.thread.id, ["messages"], {
          messageRunIds: [event.payload.id],
        });
        const prompt = records.messages.find(
          (message) => message.id === event.payload.userMessageId,
        );
        if (prompt !== undefined && isCompactionCommandMessage(prompt)) return;
        const isScheduled = records.messages.some(
          (message) => message.role === "user" && message.scheduledTaskId !== undefined,
        );
        const lastAssistant = records.messages.findLast((message) => message.role === "assistant");
        const failedError =
          status === "failed"
            ? yield* projections
                .getThreadShell(resolved.thread.id)
                .pipe(Effect.map((shell) => shell?.lastError ?? undefined))
            : undefined;
        const result = (
          status === "failed" ? (failedError ?? lastAssistant?.text) : lastAssistant?.text
        )?.trim();
        const detail = clipDetail(result);
        const label = reportLabel(resolved.thread.title) ?? resolved.thread.title;
        const subject = isScheduled ? `Scheduled task "${label}"` : `Studio thread "${label}"`;
        const summary = status === "completed" ? `${subject} finished` : `${subject} failed`;
        const notification: OrchestrationV2Notification = {
          source: { kind: "subagent", childThreadId: resolved.thread.id },
          sourceRunId: event.payload.id,
          outcome: status,
          summary,
          ...(detail !== undefined ? { detail } : {}),
        };
        const key = `run:${event.payload.id}:${status}`;
        const commandId = CommandId.make(`server:studio-rollup:${key}`);

        // One waiting wake covers them all: its prompt carries every note recorded before it.
        const main = yield* projections.getThreadRecords(resolved.mainThreadId, ["runs"], {
          runStatuses: ["queued"],
        });
        if (main.runs.some((run) => run.userMessageId.startsWith(WAKE_MESSAGE_PREFIX))) {
          yield* engine.dispatch({
            type: "thread.notification.record",
            commandId,
            threadId: resolved.mainThreadId,
            notification,
          });
          return;
        }
        yield* engine.dispatch({
          type: "message.dispatch",
          commandId,
          threadId: resolved.mainThreadId,
          messageId: MessageId.make(`${WAKE_MESSAGE_PREFIX}${key}`),
          text: [
            `${summary}. Its thread ID is ${resolved.thread.id}; you did not start this turn. Tell the user the outcome in a sentence or two, with any decision they need to make. Start no other work unless they already asked for it.`,
            ...(result ? [`Its last message:\n\n${clip(result, MAX_WAKE_RESULT_CHARS)}`] : []),
          ].join("\n\n"),
          notification,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        });
        return;
      }

      if (event.type === "runtime-request.updated") {
        if (event.payload.status !== "pending" || !isNeedsYouRequestKind(event.payload.kind)) {
          return;
        }
        const resolved = yield* resolveStudioMainThreadId(event.threadId);
        if (resolved === null) return;

        const label = reportLabel(resolved.thread.title) ?? resolved.thread.title;
        const need = event.payload.kind === "user_input" ? "input" : "approval";
        yield* engine.dispatch({
          type: "thread.notification.record",
          commandId: CommandId.make(`server:studio-rollup:request:${event.payload.id}`),
          threadId: resolved.mainThreadId,
          notification: {
            source: { kind: "subagent", childThreadId: resolved.thread.id },
            outcome: "updated",
            summary: `Studio thread "${label}" needs your ${need}`,
          },
        });
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("recording a Studio main-chat roll-up failed", {
            threadId: event.threadId,
            eventType: event.type,
            cause,
          }),
        ),
      ),
  );

  const mainThreadOf = (event: OrchestrationV2DomainEvent) => {
    if (
      (event.type === "run.updated" &&
        (event.payload.status === "completed" || event.payload.status === "failed") &&
        event.payload.delegatedTaskId === undefined) ||
      (event.type === "runtime-request.updated" &&
        event.payload.status === "pending" &&
        isNeedsYouRequestKind(event.payload.kind))
    ) {
      return resolveStudioMainThreadId(event.threadId).pipe(
        Effect.map((resolved) => resolved?.mainThreadId ?? null),
      );
    }
    return Effect.succeed(null);
  };

  const start: StudioRollupReactor["Service"]["start"] = Effect.fn("StudioRollupReactor.start")(
    function* () {
      const studioReactions = yield* KeyedLock.makeRunner<ThreadId>();
      yield* forkParked(
        Stream.runForEach(engine.streamDomainEvents, (event) =>
          mainThreadOf(event).pipe(
            Effect.flatMap((mainThreadId) =>
              mainThreadId === null
                ? Effect.void
                : studioReactions.run(mainThreadId, handle(event)),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("resolving Studio main thread for roll-up failed", {
                threadId: event.threadId,
                cause,
              }),
            ),
          ),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Studio roll-up event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return { start, handle } satisfies StudioRollupReactor["Service"];
});

export const layer = Layer.effect(StudioRollupReactor, make);
