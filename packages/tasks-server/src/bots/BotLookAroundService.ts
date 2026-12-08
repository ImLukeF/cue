import {
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
  type OrchestrationV2Run,
  type ProviderDriverKind,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import {
  BOT_LOOK_AROUND_DEFAULT_CRON,
  BOT_LOOK_AROUND_DEFAULT_STALE_DAYS,
  BOT_LOOK_AROUND_SUPPORTED_DRIVERS,
  TaskAgentId,
  TaskError,
  TaskId,
  type Bot,
  type BotLookAroundConfig,
  type BotLookAroundRunResult,
  type BotLookAroundStartFindingResult,
  type BotLookAroundState,
  type BotLookAroundStatus,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  GitWorkflowService,
  isActiveRun,
  ProjectStoreV2,
  ProviderRegistry,
  PullRequestService,
  ServerSettingsService,
  ThreadLaunchService,
  ThreadManagementService,
  type RuntimePolicyV2Override,
} from "../../../../apps/server/src/extensionApi.ts";
import { computeNextRunAt } from "../automations/automationSchedule.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import {
  buildLookAroundPrompt,
  collectLookAroundPrFacts,
  LOOK_AROUND_OUTPUT_SCHEMA,
  LOOK_AROUND_TIMEOUT_MINUTES,
  parseLookAroundOutput,
  type ParsedLookAroundFinding,
} from "./BotLookAroundFacts.ts";
import { BotService } from "./BotService.ts";

const LOOK_AROUND_TICK_INTERVAL = Duration.seconds(30);
const LOOK_AROUND_RUN_TIMEOUT = Duration.minutes(LOOK_AROUND_TIMEOUT_MINUTES);
const LOOK_AROUND_INTERRUPT_GRACE = Duration.seconds(15);
const LOOK_AROUND_SUPPORTED_SET: ReadonlySet<string> = new Set(BOT_LOOK_AROUND_SUPPORTED_DRIVERS);

interface LookAroundRow {
  readonly agentId: string;
  readonly enabled: number;
  readonly cron: string;
  readonly timezone: string;
  readonly stalePrDays: number;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  readonly lastStatus: string;
  readonly lastError: string | null;
  readonly lastFindingCount: number;
  readonly lastSummary: string | null;
  readonly lastThreadId: string | null;
  readonly updatedAt: string;
}

const COLUMNS = `
  agent_id AS "agentId",
  enabled,
  cron,
  timezone,
  stale_pr_days AS "stalePrDays",
  next_run_at AS "nextRunAt",
  last_run_at AS "lastRunAt",
  last_status AS "lastStatus",
  last_error AS "lastError",
  last_finding_count AS "lastFindingCount",
  last_summary AS "lastSummary",
  last_thread_id AS "lastThreadId",
  updated_at AS "updatedAt"
`;

function toLookAroundStatus(value: string): BotLookAroundStatus {
  switch (value) {
    case "running":
    case "ok":
    case "error":
      return value;
    default:
      return "idle";
  }
}

function rowToState(row: LookAroundRow): BotLookAroundState {
  return {
    enabled: row.enabled === 1,
    cron: row.cron,
    timezone: row.timezone,
    stalePrDays: row.stalePrDays,
    nextRunAt: row.nextRunAt,
    lastRunAt: row.lastRunAt,
    lastStatus: toLookAroundStatus(row.lastStatus),
    lastError: row.lastError,
    lastFindingCount: Math.max(0, row.lastFindingCount),
    lastSummary: row.lastSummary,
    lastThreadId: row.lastThreadId ? ThreadId.make(row.lastThreadId) : null,
  };
}

const fail = (message: string, cause?: unknown) => new TaskError({ message, cause });

function errorMessage(cause: unknown, fallback: string): string {
  if (cause instanceof TaskError) return cause.message;
  if (cause instanceof Error && cause.message.trim().length > 0) return cause.message.trim();
  return fallback;
}

export function isLookAroundDriverSupported(
  driver: ProviderDriverKind | null | undefined,
): boolean {
  return driver !== null && driver !== undefined && LOOK_AROUND_SUPPORTED_SET.has(driver);
}

export interface BotLookAroundServiceShape {
  readonly stateForBot: (agentId: TaskAgentId) => Effect.Effect<BotLookAroundState | null>;
  readonly statesByBot: Effect.Effect<ReadonlyMap<TaskAgentId, BotLookAroundState>>;
  readonly saveConfig: (input: {
    readonly agentId: TaskAgentId;
    readonly config: BotLookAroundConfig;
  }) => Effect.Effect<Bot, TaskError>;
  readonly runNow: (agentId: TaskAgentId) => Effect.Effect<BotLookAroundRunResult, TaskError>;
  readonly startFinding: (
    taskId: TaskId,
  ) => Effect.Effect<BotLookAroundStartFindingResult, TaskError>;
  /** One scheduler pass, exposed for deterministic tests. */
  readonly tick: Effect.Effect<void>;
  /** Scoped runtime-policy override for active read-only Look-around sweep threads. */
  readonly runtimePolicyOverride: (input: {
    readonly thread: { readonly id: ThreadId };
  }) => RuntimePolicyV2Override | undefined;
  readonly loop: Effect.Effect<void>;
}

export class BotLookAroundService extends Context.Service<
  BotLookAroundService,
  BotLookAroundServiceShape
>()("@t3tools/tasks-server/bots/BotLookAroundService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* BotService;
  const repository = yield* TaskRepository;
  const threads = yield* ThreadManagementService;
  const threadLaunch = yield* ThreadLaunchService;
  const providers = yield* ProviderRegistry;
  const projects = yield* ProjectStoreV2;
  const serverSettings = yield* ServerSettingsService;
  const pullRequestsOption = yield* Effect.serviceOption(PullRequestService);
  const gitWorkflowOption = yield* Effect.serviceOption(GitWorkflowService);
  const crypto = yield* SecureRandom.SecureRandom;

  const activeReadOnlyThreads = new Set<ThreadId>();
  const lingeringSweepByBot = new Map<
    TaskAgentId,
    { readonly threadId: ThreadId; readonly projectId: ProjectId }
  >();
  const runningBots = new Set<TaskAgentId>();
  const lock = Semaphore.makeUnsafe(1);

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const randomId = (prefix: string) =>
    crypto.uuidV4().pipe(Effect.map((uuid) => `${prefix}-${uuid}`));

  const readRow = (agentId: TaskAgentId) =>
    sql<LookAroundRow>`SELECT ${sql.unsafe(COLUMNS)} FROM bot_look_around WHERE agent_id = ${agentId} LIMIT 1`.pipe(
      Effect.map((rows) => rows[0] ?? null),
      Effect.orElseSucceed(() => null),
    );

  const stateForBot = Effect.fn("BotLookAroundService.stateForBot")(function* (
    agentId: TaskAgentId,
  ) {
    const row = yield* readRow(agentId);
    return row ? rowToState(row) : null;
  });

  const statesByBot = sql<LookAroundRow>`SELECT ${sql.unsafe(COLUMNS)} FROM bot_look_around`.pipe(
    Effect.map((rows) => {
      const map = new Map<TaskAgentId, BotLookAroundState>();
      for (const row of rows) map.set(TaskAgentId.make(row.agentId), rowToState(row));
      return map as ReadonlyMap<TaskAgentId, BotLookAroundState>;
    }),
    Effect.orElseSucceed(() => new Map<TaskAgentId, BotLookAroundState>()),
  );

  const resolveBotDriver = Effect.fn("BotLookAroundService.resolveBotDriver")(function* (bot: Bot) {
    const list = yield* providers.getProviders;
    const match = list.find(
      (provider) => provider.instanceId === bot.agent.config.modelSelection.instanceId,
    );
    return match?.driver ?? null;
  });

  const requireSupportedBot = Effect.fn("BotLookAroundService.requireSupportedBot")(function* (
    agentId: TaskAgentId,
  ) {
    const allBots = yield* bots.list;
    const bot = allBots.find((candidate) => candidate.agent.id === agentId);
    if (!bot) return yield* fail("Bot was not found.");
    const driver = yield* resolveBotDriver(bot);
    if (!isLookAroundDriverSupported(driver)) {
      return yield* fail(
        "Look around only supports Claude and Codex bots because other providers cannot enforce a read-only sandbox.",
      );
    }
    return { bot, driver: driver! };
  });

  const saveConfig = Effect.fn("BotLookAroundService.saveConfig")(function* (input: {
    readonly agentId: TaskAgentId;
    readonly config: BotLookAroundConfig;
  }) {
    const allBots = yield* bots.list;
    const bot = allBots.find((candidate) => candidate.agent.id === input.agentId);
    if (!bot) return yield* fail("Bot was not found.");

    if (input.config.enabled) {
      const driver = yield* resolveBotDriver(bot);
      if (!isLookAroundDriverSupported(driver)) {
        return yield* fail(
          "Look around only supports Claude and Codex bots because other providers cannot enforce a read-only sandbox.",
        );
      }
    }

    const nowDate = new Date(DateTime.toEpochMillis(yield* DateTime.now));
    const nextResult = computeNextRunAt(
      { cron: input.config.cron, timezone: input.config.timezone },
      nowDate,
    );
    if (Result.isFailure(nextResult)) {
      return yield* fail(nextResult.failure);
    }
    const nextRunAt = input.config.enabled ? nextResult.success : null;
    const updatedAt = yield* nowIso;
    const existing = yield* readRow(input.agentId);

    yield* sql`
      INSERT INTO bot_look_around (
        agent_id, enabled, cron, timezone, stale_pr_days, next_run_at,
        last_run_at, last_status, last_error, last_finding_count, last_summary, last_thread_id,
        updated_at
      ) VALUES (
        ${input.agentId}, ${input.config.enabled ? 1 : 0}, ${input.config.cron},
        ${input.config.timezone}, ${input.config.stalePrDays}, ${nextRunAt},
        ${existing?.lastRunAt ?? null}, ${existing?.lastStatus ?? "idle"},
        ${existing?.lastError ?? null}, ${existing?.lastFindingCount ?? 0},
        ${existing?.lastSummary ?? null}, ${existing?.lastThreadId ?? null},
        ${updatedAt}
      )
      ON CONFLICT(agent_id) DO UPDATE SET
        enabled = excluded.enabled,
        cron = excluded.cron,
        timezone = excluded.timezone,
        stale_pr_days = excluded.stale_pr_days,
        next_run_at = excluded.next_run_at,
        updated_at = excluded.updated_at
    `.pipe(Effect.mapError((cause) => fail("Couldn't save Look around settings.", cause)));

    const state = yield* stateForBot(input.agentId);
    return { ...bot, lookAround: state };
  });

  const buildMcpDisableOverrides = Effect.fn("BotLookAroundService.buildMcpDisableOverrides")(
    function* (): Effect.fn.Return<ThreadToolOverrides> {
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.orElseSucceed(() => ({ mcpServers: {} as Record<string, unknown> })),
      );
      const mcpServers: Record<string, boolean> = {};
      for (const name of Object.keys(settings.mcpServers ?? {})) {
        mcpServers[name] = false;
      }
      return { mcpServers };
    },
  );

  const loadExistingDedupKeys = (agentId: TaskAgentId) =>
    sql<{ readonly dedupKey: string }>`
      SELECT dedup_key AS "dedupKey" FROM bot_look_around_findings WHERE agent_id = ${agentId}
    `.pipe(
      Effect.map((rows) => new Set(rows.map((row) => row.dedupKey))),
      Effect.orElseSucceed(() => new Set<string>()),
    );

  const updateRunStatus = Effect.fn("BotLookAroundService.updateRunStatus")(function* (input: {
    readonly agentId: TaskAgentId;
    readonly status: BotLookAroundStatus;
    readonly error: string | null;
    readonly findingCount: number;
    readonly summary: string | null;
    readonly threadId: ThreadId | null;
    readonly runAt?: string;
    readonly nextRunAt?: string | null;
  }) {
    const timestamp = yield* nowIso;
    const existing = yield* readRow(input.agentId);
    const cron = existing?.cron ?? BOT_LOOK_AROUND_DEFAULT_CRON;
    const timezone =
      existing?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
    const stalePrDays = existing?.stalePrDays ?? BOT_LOOK_AROUND_DEFAULT_STALE_DAYS;
    const enabled = existing?.enabled ?? 0;
    const nextRunAt =
      input.nextRunAt !== undefined ? input.nextRunAt : (existing?.nextRunAt ?? null);
    const lastRunAt = input.runAt ?? existing?.lastRunAt ?? timestamp;
    yield* sql`
        INSERT INTO bot_look_around (
          agent_id, enabled, cron, timezone, stale_pr_days, next_run_at,
          last_run_at, last_status, last_error, last_finding_count, last_summary, last_thread_id,
          updated_at
        ) VALUES (
          ${input.agentId}, ${enabled}, ${cron}, ${timezone}, ${stalePrDays}, ${nextRunAt},
          ${lastRunAt}, ${input.status}, ${input.error}, ${input.findingCount},
          ${input.summary}, ${input.threadId}, ${timestamp}
        )
        ON CONFLICT(agent_id) DO UPDATE SET
          next_run_at = excluded.next_run_at,
          last_run_at = excluded.last_run_at,
          last_status = excluded.last_status,
          last_error = excluded.last_error,
          last_finding_count = excluded.last_finding_count,
          last_summary = excluded.last_summary,
          last_thread_id = excluded.last_thread_id,
          updated_at = excluded.updated_at
      `.pipe(Effect.ignore);
  });

  const checkSettledRun = Effect.fn("BotLookAroundService.checkSettledRun")(function* (
    threadId: ThreadId,
  ) {
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    const run = runs.at(-1);
    if (run && !isActiveRun(run) && run.status !== "queued") {
      return Option.some(run);
    }
    return Option.none<OrchestrationV2Run>();
  });

  const interruptSweepThread = Effect.fn("BotLookAroundService.interruptSweepThread")(function* (
    projectId: ProjectId,
    threadId: ThreadId,
    reason: string,
  ) {
    yield* threads
      .interruptThread({
        projectId,
        threadId,
        commandId: CommandId.make(yield* randomId("bot-look-around-interrupt")),
        reason,
      })
      .pipe(Effect.ignore);
  });

  const awaitRunTerminal = Effect.fn("BotLookAroundService.awaitRunTerminal")(function* (
    projectId: ProjectId,
    threadId: ThreadId,
  ) {
    const alreadySettled = yield* checkSettledRun(threadId);
    if (Option.isSome(alreadySettled)) {
      return { settled: true as const, run: alreadySettled.value };
    }

    const waitStream = Stream.suspend(() => threads.streamDomainEvents).pipe(
      Stream.filter(
        (event): event is Extract<typeof event, { readonly type: "run.updated" }> =>
          event.type === "run.updated" &&
          event.threadId === threadId &&
          !isActiveRun(event.payload) &&
          event.payload.status !== "queued",
      ),
      Stream.map((event) => event.payload),
      Stream.runHead,
    );

    const terminal = yield* waitStream.pipe(Effect.timeoutOption(LOOK_AROUND_RUN_TIMEOUT));
    if (Option.isSome(terminal) && Option.isSome(terminal.value)) {
      return { settled: true as const, run: terminal.value.value };
    }
    const afterTimeout = yield* checkSettledRun(threadId);
    if (Option.isSome(afterTimeout)) {
      return { settled: true as const, run: afterTimeout.value };
    }

    // Stop the timed-out run and wait briefly so read-only protection stays active until it halts.
    yield* interruptSweepThread(projectId, threadId, "Look around sweep timed out.");
    const afterInterrupt = yield* waitStream.pipe(
      Effect.timeoutOption(LOOK_AROUND_INTERRUPT_GRACE),
    );
    if (Option.isSome(afterInterrupt) && Option.isSome(afterInterrupt.value)) {
      const settledRun = afterInterrupt.value.value;
      return {
        settled: true as const,
        run: settledRun.status === "completed" ? settledRun : null,
      };
    }
    const settledAfterGrace = yield* checkSettledRun(threadId).pipe(
      Effect.orElseSucceed(() => Option.none<OrchestrationV2Run>()),
    );
    if (Option.isSome(settledAfterGrace)) {
      return {
        settled: true as const,
        run: settledAfterGrace.value.status === "completed" ? settledAfterGrace.value : null,
      };
    }
    return { settled: false as const, run: null };
  });

  const readFinalAssistantReply = Effect.fn("BotLookAroundService.readFinalAssistantReply")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      const records = yield* threads.getThreadRecords(threadId, ["messages", "turnItems"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
        turnItemRunId: run.id,
        turnItemTypes: ["error"],
      });
      const reply = records.messages
        .filter((message) => message.runId === run.id && message.text.trim().length > 0)
        .toSorted(
          (a, b) =>
            DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
            DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
        )[0]?.text;
      const errorItem = records.turnItems
        .filter((item) => item.runId === run.id && item.type === "error")
        .toSorted((a, b) => b.ordinal - a.ordinal)[0];
      return {
        reply: reply?.trim() ?? "",
        failure: errorItem?.type === "error" ? errorItem.failure.message : undefined,
      };
    },
  );

  const fileFindingTask = Effect.fn("BotLookAroundService.fileFindingTask")(function* (input: {
    readonly bot: Bot;
    readonly finding: ParsedLookAroundFinding;
    readonly sweepThreadId: ThreadId;
  }) {
    const timestamp = yield* nowIso;
    const taskId = TaskId.make(yield* randomId("task"));
    const lines = [
      input.finding.reason,
      "",
      `**Suggested next step:** ${input.finding.suggestedAction}`,
      ...(input.finding.prUrl ? ["", `**PR:** ${input.finding.prUrl}`] : []),
      ...(input.finding.headBranch
        ? [
            `**Branch:** \`${input.finding.headBranch}\`${
              input.finding.baseBranch ? ` → \`${input.finding.baseBranch}\`` : ""
            }`,
          ]
        : []),
    ];

    const saved = yield* repository
      .upsert({
        id: taskId,
        projectId: input.finding.projectId,
        title: input.finding.title,
        description: lines.join("\n"),
        output: input.finding.reason,
        status: "Needs You",
        priority: input.finding.key.startsWith("failing_ci:") ? "high" : "medium",
        createdBy: `look-around:${input.bot.agent.id}`,
        assigneeAgentRunId: null,
        sourceThreadId: input.bot.threadId,
        sourceRunId: null,
        metadata: {
          source: "look-around",
          lookAroundKey: input.finding.key,
          botAgentId: input.bot.agent.id,
          sweepThreadId: input.sweepThreadId,
          prNumber: input.finding.prNumber,
          prUrl: input.finding.prUrl,
          headBranch: input.finding.headBranch,
          baseBranch: input.finding.baseBranch,
          suggestedAction: input.finding.suggestedAction,
        },
        tags: [`bot:${input.bot.agent.id}`, "look-around"],
        createdAt: timestamp,
        updatedAt: timestamp,
        archivedAt: null,
      })
      .pipe(Effect.mapError((cause) => fail("Couldn't file Look around task.", cause)));

    yield* sql`
      INSERT OR IGNORE INTO bot_look_around_findings (agent_id, dedup_key, task_id, created_at)
      VALUES (${input.bot.agent.id}, ${input.finding.key}, ${saved.id}, ${timestamp})
    `.pipe(Effect.ignore);

    return saved.id;
  });

  const executeSweep = Effect.fn("BotLookAroundService.executeSweep")(function* (
    agentId: TaskAgentId,
    nextRunAtOverride?: string | null,
  ): Effect.fn.Return<BotLookAroundRunResult, TaskError> {
    if (runningBots.has(agentId)) {
      return yield* fail("A Look around sweep is already running for this bot.");
    }
    const lingering = lingeringSweepByBot.get(agentId);
    if (lingering) {
      const settled = yield* checkSettledRun(lingering.threadId).pipe(
        Effect.orElseSucceed(() => Option.none<OrchestrationV2Run>()),
      );
      if (Option.isNone(settled)) {
        yield* interruptSweepThread(
          lingering.projectId,
          lingering.threadId,
          "Look around sweep timed out.",
        );
        return yield* fail("Previous Look around sweep is still stopping.");
      }
      lingeringSweepByBot.delete(agentId);
      activeReadOnlyThreads.delete(lingering.threadId);
    }
    const { bot } = yield* requireSupportedBot(agentId);
    runningBots.add(agentId);

    const startedAt = yield* nowIso;
    const row = yield* readRow(agentId);
    const stalePrDays = row?.stalePrDays ?? BOT_LOOK_AROUND_DEFAULT_STALE_DAYS;
    const projectIds = bot.allowedProjectIds.length > 0 ? bot.allowedProjectIds : [bot.projectId];
    const allowedProjectSet = new Set<ProjectId>(projectIds);
    let launchedThreadId: ThreadId | null = null;

    return yield* Effect.gen(function* () {
      yield* updateRunStatus({
        agentId,
        status: "running",
        error: null,
        findingCount: row?.lastFindingCount ?? 0,
        summary: row?.lastSummary ?? null,
        threadId: row?.lastThreadId ? ThreadId.make(row.lastThreadId) : null,
        runAt: startedAt,
        ...(nextRunAtOverride !== undefined ? { nextRunAt: nextRunAtOverride } : {}),
      });

      if (Option.isNone(pullRequestsOption)) {
        return yield* fail("Pull request service is unavailable on this server.");
      }

      const prList = yield* pullRequestsOption.value
        .list({ state: "open", projectIds: [...projectIds] })
        .pipe(Effect.mapError((cause) => fail("Couldn't read open pull requests.", cause)));

      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const facts = collectLookAroundPrFacts({
        pullRequests: prList.entries,
        stalePrDays,
        nowMs,
      });

      const existingKeys = yield* loadExistingDedupKeys(agentId);
      const newFactCount =
        facts.failingCi.filter((fact) => !existingKeys.has(fact.key)).length +
        facts.stalePrs.filter((fact) => !existingKeys.has(fact.key)).length;

      // Zero-token short-circuit when nothing new needs attention.
      if (newFactCount === 0) {
        const summary =
          facts.failingCi.length + facts.stalePrs.length === 0
            ? "All quiet: no failing CI or stale PRs."
            : "All quiet: every failing CI or stale PR has already been flagged.";
        yield* updateRunStatus({
          agentId,
          status: "ok",
          error: null,
          findingCount: 0,
          summary,
          threadId: null,
          runAt: startedAt,
        });
        return { threadId: null, findingCount: 0, createdTaskIds: [], summary };
      }

      const sweepThreadId = ThreadId.make(yield* randomId("bot-look-around"));
      const toolOverrides = yield* buildMcpDisableOverrides();
      const prompt = buildLookAroundPrompt({
        bot,
        facts,
        stalePrDays,
        existingKeys,
        timeoutMinutes: LOOK_AROUND_TIMEOUT_MINUTES,
      });

      activeReadOnlyThreads.add(sweepThreadId);
      let keepReadOnlyUntilSettled = false;
      const runResult = yield* Effect.gen(function* () {
        yield* threadLaunch
          .launch({
            commandId: CommandId.make(yield* randomId("bot-look-around-launch")),
            threadId: sweepThreadId,
            projectId: bot.projectId,
            title: `${bot.agent.name} · Look around`,
            titleRenamed: true,
            modelSelection: bot.agent.config.modelSelection,
            runtimeMode: "approval-required",
            interactionMode: "default",
            toolOverrides,
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make(yield* randomId("bot-look-around-msg")),
              text: prompt,
              attachments: [],
              outputSchema: LOOK_AROUND_OUTPUT_SCHEMA,
            },
            createdBy: "agent",
            creationSource: "server",
          })
          .pipe(Effect.mapError((cause) => fail("Couldn't start Look around sweep.", cause)));
        launchedThreadId = sweepThreadId;

        const awaited = yield* awaitRunTerminal(bot.projectId, sweepThreadId).pipe(
          Effect.mapError((cause) =>
            cause instanceof TaskError ? cause : fail("Couldn't inspect Look around sweep.", cause),
          ),
        );
        if (awaited.run === null) {
          if (!awaited.settled) {
            keepReadOnlyUntilSettled = true;
            lingeringSweepByBot.set(agentId, {
              threadId: sweepThreadId,
              projectId: bot.projectId,
            });
          }
          return yield* fail("Look around timed out waiting for the bot to finish.");
        }
        const terminalRun = awaited.run;
        const { reply, failure } = yield* readFinalAssistantReply(sweepThreadId, terminalRun).pipe(
          Effect.mapError((cause) => fail("Couldn't read Look around sweep output.", cause)),
        );
        if (terminalRun.status !== "completed") {
          return yield* fail(
            failure ?? `Look around run ended with status "${terminalRun.status}".`,
          );
        }

        const parsed = parseLookAroundOutput({
          submittedOutput: terminalRun.output?.value,
          rawText: reply,
          allowedProjectIds: allowedProjectSet,
          fallbackProjectId: bot.projectId,
        });
        if (!parsed) {
          return yield* fail("Look around run returned invalid JSON output.");
        }

        const createdTaskIds: TaskId[] = [];
        for (const finding of parsed.findings) {
          if (existingKeys.has(finding.key)) continue;
          existingKeys.add(finding.key);
          const taskId = yield* fileFindingTask({ bot, finding, sweepThreadId });
          createdTaskIds.push(taskId);
        }

        yield* updateRunStatus({
          agentId,
          status: "ok",
          error: null,
          findingCount: createdTaskIds.length,
          summary: parsed.summary,
          threadId: sweepThreadId,
          runAt: startedAt,
        });

        return {
          threadId: sweepThreadId,
          findingCount: createdTaskIds.length,
          createdTaskIds,
          summary: parsed.summary,
        };
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (!keepReadOnlyUntilSettled) {
              activeReadOnlyThreads.delete(sweepThreadId);
            }
          }),
        ),
      );

      return runResult;
    }).pipe(
      Effect.tapError((error) =>
        updateRunStatus({
          agentId,
          status: "error",
          error: errorMessage(error, "Look around sweep failed."),
          findingCount: 0,
          summary: null,
          threadId: launchedThreadId,
          runAt: startedAt,
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          runningBots.delete(agentId);
        }),
      ),
    );
  });

  const runNow = Effect.fn("BotLookAroundService.runNow")(function* (agentId: TaskAgentId) {
    return yield* executeSweep(agentId);
  });

  const resolveDefaultBaseRef = Effect.fn("BotLookAroundService.resolveDefaultBaseRef")(function* (
    projectId: ProjectId,
  ) {
    const projectOption = yield* projects
      .get(projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(projectOption)) return "main";
    if (Option.isSome(gitWorkflowOption)) {
      const current = yield* gitWorkflowOption.value
        .currentBranch(projectOption.value.workspaceRoot)
        .pipe(Effect.orElseSucceed(() => null));
      if (current) return current;
    }
    return "main";
  });

  const startFinding = Effect.fn("BotLookAroundService.startFinding")(function* (taskId: TaskId) {
    const taskOption = yield* repository
      .getById({ id: taskId })
      .pipe(Effect.mapError((cause) => fail("Couldn't read task.", cause)));
    if (Option.isNone(taskOption)) {
      return yield* fail("Task was not found.");
    }
    const task = taskOption.value;
    const meta =
      typeof task.metadata === "object" && task.metadata !== null && !Array.isArray(task.metadata)
        ? (task.metadata as Record<string, unknown>)
        : {};
    const botAgentId =
      typeof meta.botAgentId === "string" ? TaskAgentId.make(meta.botAgentId) : null;
    const allBots = yield* bots.list;
    const bot =
      (botAgentId ? allBots.find((candidate) => candidate.agent.id === botAgentId) : undefined) ??
      allBots.find((candidate) => candidate.projectId === task.projectId) ??
      allBots[0];
    if (!bot) {
      return yield* fail("No bot is configured to start this finding.");
    }

    const headBranch =
      typeof meta.headBranch === "string" && meta.headBranch.trim() ? meta.headBranch.trim() : null;
    const baseBranch =
      typeof meta.baseBranch === "string" && meta.baseBranch.trim() ? meta.baseBranch.trim() : null;
    const baseRef = headBranch ?? baseBranch ?? (yield* resolveDefaultBaseRef(task.projectId));

    const promptLines = [
      `Work on this finding surfaced by ${bot.agent.name}'s Look around sweep:`,
      "",
      `# ${task.title}`,
      "",
      task.description,
    ];

    const launched = yield* threadLaunch
      .launch({
        commandId: CommandId.make(yield* randomId("bot-finding-start")),
        projectId: task.projectId,
        title: task.title,
        titleRenamed: true,
        modelSelection: bot.agent.config.modelSelection,
        runtimeMode: bot.agent.config.runtimeMode ?? "full-access",
        interactionMode: "default",
        workspaceStrategy: {
          type: "worktree",
          baseRef,
          startFromOrigin: true,
        },
        initialMessage: {
          messageId: MessageId.make(yield* randomId("bot-finding-msg")),
          text: promptLines.join("\n"),
          attachments: [],
        },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.mapError((cause) =>
          fail("Couldn't start a worktree thread for this finding.", cause),
        ),
      );

    const worktreePath = launched.projection.thread.worktreePath;
    const updatedAt = yield* nowIso;
    yield* repository
      .upsert({
        ...task,
        status: "In Progress",
        sourceThreadId: launched.threadId,
        metadata: {
          ...meta,
          threadId: launched.threadId,
          worktreePath,
        },
        updatedAt,
      })
      .pipe(Effect.ignore);

    return {
      threadId: launched.threadId,
      worktreePath,
    };
  });

  const tick = Effect.fn("BotLookAroundService.tick")(function* () {
    const nowDate = new Date(DateTime.toEpochMillis(yield* DateTime.now));
    const nowString = nowDate.toISOString();
    const enabledRows = yield* sql<LookAroundRow>`
        SELECT ${sql.unsafe(COLUMNS)} FROM bot_look_around WHERE enabled = 1
      `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LookAroundRow>));

    for (const row of enabledRows) {
      const agentId = TaskAgentId.make(row.agentId);
      const nextResult = computeNextRunAt({ cron: row.cron, timezone: row.timezone }, nowDate);
      if (Result.isFailure(nextResult)) {
        yield* updateRunStatus({
          agentId,
          status: "error",
          error: nextResult.failure,
          findingCount: row.lastFindingCount,
          summary: row.lastSummary,
          threadId: row.lastThreadId ? ThreadId.make(row.lastThreadId) : null,
          nextRunAt: null,
        });
        continue;
      }
      if (row.nextRunAt === null) {
        yield* sql`UPDATE bot_look_around SET next_run_at = ${nextResult.success} WHERE agent_id = ${agentId}`.pipe(
          Effect.ignore,
        );
        continue;
      }
      if (row.nextRunAt > nowString) continue;
      yield* executeSweep(agentId, nextResult.success).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Bot Look around scheduled sweep failed", { agentId, cause }),
        ),
      );
    }
  }, lock.withPermits(1));

  const loop = tick().pipe(
    Effect.repeat(Schedule.spaced(LOOK_AROUND_TICK_INTERVAL)),
    Effect.asVoid,
  );

  const runtimePolicyOverride = (input: {
    readonly thread: { readonly id: ThreadId };
  }): RuntimePolicyV2Override | undefined =>
    activeReadOnlyThreads.has(input.thread.id)
      ? {
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly" },
        }
      : undefined;

  return BotLookAroundService.of({
    stateForBot,
    statesByBot,
    saveConfig,
    runNow,
    startFinding,
    tick: tick(),
    runtimePolicyOverride,
    loop,
  });
});

export const layer = Layer.effect(BotLookAroundService, make);
