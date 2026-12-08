import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import {
  GitWorkflowService,
  ProjectStoreV2,
  ProviderRegistry,
  PullRequestService,
  runExperimentalFeatureMigrations,
  ServerSettingsService,
  ThreadLaunchService,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { TASK_MIGRATION_CONTRIBUTION } from "../persistence/migrations/index.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TaskRepositoryLive } from "../persistence/TaskRepositoryLive.ts";
import {
  BotLookAroundService,
  layer as BotLookAroundServiceLayer,
} from "./BotLookAroundService.ts";
import { BotService } from "./BotService.ts";

const projectId = ProjectId.make("project-look-around");
const botId = TaskAgentId.make("bot:watcher");
const instanceId = ProviderInstanceId.make("claude");

function makeBot(driverInstanceId: ProviderInstanceId): Bot {
  return {
    agent: {
      id: botId,
      projectId,
      name: "Watcher",
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [],
      startRunStatuses: [],
      config: {
        role: "CI watcher",
        modelSelection: { instanceId: driverInstanceId, model: "claude-sonnet-4-6" },
        instructions: "Watch CI and stale PRs.",
      },
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
      archivedAt: null,
    },
    projectId,
    threadId: ThreadId.make("bot-chat:watcher"),
    allowedProjectIds: [projectId],
    lookAround: null,
  };
}

const makeHarness = (options: {
  readonly driverKind?: ProviderDriverKind;
  readonly pullRequests?: ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly projectTitle?: string;
    readonly repository: string;
    readonly number: number;
    readonly title: string;
    readonly url: string;
    readonly state?: "open" | "closed" | "merged";
    readonly isDraft: boolean;
    readonly checksState: "passing" | "failing" | "pending";
    readonly headBranch: string;
    readonly baseBranch: string;
    readonly updatedAt: string;
  }>;
  readonly assistantReply?: string;
  readonly submittedOutput?: unknown;
  readonly runStatus?: "running" | "completed";
  readonly mcpServerIds?: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const driverKind = options.driverKind ?? ProviderDriverKind.make("claudeAgent");
    const launched: Array<Record<string, unknown>> = [];
    const interrupted: Array<Record<string, unknown>> = [];
    const seenRuntimePolicyDuringLaunch: Array<unknown> = [];
    const domainEvents = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    let serviceRef: typeof BotLookAroundService.Service | null = null;
    let currentRunStatus: "running" | "completed" = options.runStatus ?? "completed";

    const sqlLayer = NodeSqliteClient.layer({ filename: ":memory:" });
    const repoLayer = TaskRepositoryLive.pipe(Layer.provide(sqlLayer));
    const bot = makeBot(instanceId);

    const botServiceLayer = Layer.mock(BotService)({
      list: Effect.succeed([bot]),
    });

    const providerRegistryLayer = Layer.mock(ProviderRegistry)({
      getProviders: Effect.succeed([{ instanceId, driver: driverKind } as never]),
    });

    const projectStoreLayer = Layer.mock(ProjectStoreV2)({
      getShell: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({
                id: projectId,
                title: "Cue",
                workspaceRoot: "/tmp/cue",
              } as never)
            : Option.none(),
        ),
    });

    const prLayer = Layer.mock(PullRequestService)({
      list: () =>
        Effect.succeed({
          entries: (options.pullRequests ?? []).map((pr) => ({
            state: "open",
            projectTitle: "Cue",
            author: null,
            reviewDecision: null,
            mergeability: "clean",
            ...pr,
          })),
        } as never),
    });

    const settingsLayer = Layer.mock(ServerSettingsService)({
      getSettings: Effect.succeed({
        mcpServers: Object.fromEntries(
          (options.mcpServerIds ?? ["linear", "github"]).map((id) => [
            id,
            { id, name: id, enabled: true },
          ]),
        ),
      } as never),
    });

    const gitLayer = Layer.mock(GitWorkflowService)({
      currentBranch: () =>
        Effect.succeed({
          branch: "main",
          defaultBranch: "main",
        } as never),
    });

    const threadLaunchLayer = Layer.mock(ThreadLaunchService)({
      launch: (input) =>
        Effect.sync(() => {
          launched.push(input as unknown as Record<string, unknown>);
          if (serviceRef && input.threadId) {
            const override = serviceRef.runtimePolicyOverride({
              thread: { id: input.threadId },
            });
            seenRuntimePolicyDuringLaunch.push(override);
          }
          return {
            threadId: input.threadId ?? ThreadId.make("launched-thread"),
            projection: {
              thread: {
                worktreePath:
                  input.workspaceStrategy?.type === "worktree" ? "/tmp/cue-worktree-1" : null,
              },
            },
          } as never;
        }),
    });

    const threadMgmtLayer = Layer.mock(ThreadManagementService)({
      streamDomainEvents: Stream.fromQueue(domainEvents),
      interruptThread: (input) =>
        Effect.sync(() => {
          interrupted.push(input as unknown as Record<string, unknown>);
          return { type: "interrupt_requested" } as never;
        }),
      getThreadRecords: (threadId) =>
        Effect.succeed({
          thread: { id: threadId, projectId },
          runs: [
            {
              id: "run-1",
              status: currentRunStatus,
              errorMessage: null,
              ...(options.submittedOutput === undefined
                ? {}
                : { output: { value: options.submittedOutput } }),
            },
          ],
          messages: [
            {
              id: "msg-1",
              runId: "run-1",
              role: "assistant",
              text:
                options.assistantReply ?? JSON.stringify({ summary: "All quiet", findings: [] }),
              createdAt: DateTime.makeUnsafe("2026-10-01T00:00:00.000Z"),
              updatedAt: DateTime.makeUnsafe("2026-10-01T00:00:00.000Z"),
            },
          ],
          turnItems: [],
          runtimeRequests: [],
        } as never),
    });

    let counter = 1;
    const randomLayer = Layer.succeed(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => {
        const bytes = new Uint8Array(size);
        bytes.fill(counter++);
        return bytes;
      }),
    );

    const appLayer = Layer.mergeAll(
      sqlLayer,
      repoLayer,
      randomLayer,
      BotLookAroundServiceLayer.pipe(
        Layer.provide(sqlLayer),
        Layer.provide(repoLayer),
        Layer.provide(randomLayer),
        Layer.provide(botServiceLayer),
        Layer.provide(providerRegistryLayer),
        Layer.provide(projectStoreLayer),
        Layer.provide(prLayer),
        Layer.provide(settingsLayer),
        Layer.provide(gitLayer),
        Layer.provide(threadLaunchLayer),
        Layer.provide(threadMgmtLayer),
      ),
    );

    const runWithApp = <A, E>(effect: Effect.Effect<A, E, BotLookAroundService | TaskRepository>) =>
      Effect.gen(function* () {
        yield* runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION]);
        serviceRef = yield* BotLookAroundService;
        return yield* effect;
      }).pipe(Effect.provide(appLayer));

    return {
      launched,
      interrupted,
      seenRuntimePolicyDuringLaunch,
      setRunStatus: (status: "running" | "completed") => {
        currentRunStatus = status;
      },
      runWithApp,
    };
  });

it.effect("refuses unsupported provider drivers on saveConfig and runNow", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness({
      driverKind: ProviderDriverKind.make("antigravity"),
    });
    const result = yield* h.runWithApp(
      Effect.gen(function* () {
        const svc = yield* BotLookAroundService;
        const saveExit = yield* Effect.exit(
          svc.saveConfig({
            agentId: botId,
            config: {
              enabled: true,
              cron: "0 8 * * *",
              timezone: "UTC",
              stalePrDays: 7,
            },
          }),
        );
        const runExit = yield* Effect.exit(svc.runNow(botId));
        return { saveExit, runExit };
      }),
    );

    assert.isTrue(Exit.isFailure(result.saveExit));
    assert.isTrue(Exit.isFailure(result.runExit));
    if (Exit.isFailure(result.saveExit)) {
      assert.match(String(result.saveExit.cause), /Claude and Codex/);
    }
    if (Exit.isFailure(result.runExit)) {
      assert.match(String(result.runExit.cause), /Claude and Codex/);
    }
    assert.strictEqual(h.launched.length, 0);
  }),
);

it.effect("short-circuits with zero LLM launches when nothing needs attention", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness({
      pullRequests: [
        {
          projectId,
          repository: "acme/cue",
          number: 12,
          title: "Clean PR",
          url: "https://github.com/acme/cue/pull/12",
          isDraft: false,
          checksState: "passing",
          headBranch: "feat/clean",
          baseBranch: "main",
          updatedAt: "1970-01-01T00:00:00.000Z",
        },
      ],
    });
    const runResult = yield* h.runWithApp(
      Effect.flatMap(BotLookAroundService, (svc) => svc.runNow(botId)),
    );

    assert.strictEqual(runResult.threadId, null);
    assert.strictEqual(runResult.findingCount, 0);
    assert.strictEqual(h.launched.length, 0);
  }),
);

it.effect(
  "enforces read-only sandbox + disables MCP during sweep, files deduped Needs You tasks, and starts in a worktree",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        pullRequests: [
          {
            projectId,
            repository: "acme/cue",
            number: 42,
            title: "Fix flaky worker",
            url: "https://github.com/acme/cue/pull/42",
            isDraft: false,
            checksState: "failing",
            headBranch: "fix/flaky-worker",
            baseBranch: "main",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ],
        assistantReply: JSON.stringify({
          summary: "Found 1 failing PR.",
          findings: [
            {
              key: "failing_ci:acme/cue#42",
              title: "PR #42 has failing CI",
              reason: "Checks failed on fix/flaky-worker.",
              suggestedAction: "Inspect failing CI logs and fix.",
              projectId,
              prNumber: 42,
              prUrl: "https://github.com/acme/cue/pull/42",
              headBranch: "fix/flaky-worker",
              baseBranch: "main",
            },
          ],
        }),
      });

      const outcome = yield* h.runWithApp(
        Effect.gen(function* () {
          const svc = yield* BotLookAroundService;
          const repo = yield* TaskRepository;
          const first = yield* svc.runNow(botId);
          const afterOverride = first.threadId
            ? svc.runtimePolicyOverride({ thread: { id: first.threadId } })
            : undefined;
          const second = yield* svc.runNow(botId);
          const taskId = first.createdTaskIds[0]!;
          const createdTask = Option.getOrUndefined(yield* repo.getById({ id: taskId }));
          const started = yield* svc.startFinding(taskId);
          const startedTask = Option.getOrUndefined(yield* repo.getById({ id: taskId }));
          return { first, afterOverride, second, createdTask, started, startedTask };
        }),
      );

      assert.strictEqual(outcome.first.findingCount, 1);
      assert.strictEqual(outcome.first.createdTaskIds.length, 1);
      // Read-only runtime policy was active during sweep launch and cleared afterward.
      assert.deepStrictEqual(h.seenRuntimePolicyDuringLaunch[0], {
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly" },
      });
      assert.strictEqual(outcome.afterOverride, undefined);
      // Sweep disabled every configured user MCP server.
      assert.deepStrictEqual(h.launched[0]?.toolOverrides, {
        mcpServers: { linear: false, github: false },
      });
      // Repeat run short-circuited because finding key was already recorded.
      assert.strictEqual(outcome.second.threadId, null);
      assert.strictEqual(outcome.second.findingCount, 0);
      // Task was filed in Needs You and moved to In Progress when started in a worktree.
      assert.strictEqual(outcome.createdTask?.status, "Needs You");
      assert.strictEqual(outcome.startedTask?.status, "In Progress");
      assert.strictEqual(h.launched.length, 2);
      assert.deepStrictEqual(h.launched[1]?.workspaceStrategy, {
        type: "worktree",
        baseRef: "fix/flaky-worker",
        startFromOrigin: true,
      });
      assert.strictEqual(outcome.started.worktreePath, "/tmp/cue-worktree-1");
    }),
);

it.effect("accepts structured t3_submit_output even when assistant reply is plain prose", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness({
      pullRequests: [
        {
          projectId,
          repository: "acme/cue",
          number: 77,
          title: "Broken build",
          url: "https://github.com/acme/cue/pull/77",
          isDraft: false,
          checksState: "failing",
          headBranch: "fix/build",
          baseBranch: "main",
          updatedAt: "1970-01-01T00:00:00.000Z",
        },
      ],
      assistantReply: "Done.",
      submittedOutput: {
        summary: "Found 1 broken build.",
        findings: [
          {
            key: "failing_ci:acme/cue#77",
            title: "PR #77 build failing",
            reason: "Typecheck failed.",
            suggestedAction: "Fix the type error.",
            projectId,
            prNumber: 77,
            prUrl: "https://github.com/acme/cue/pull/77",
            headBranch: "fix/build",
            baseBranch: "main",
          },
        ],
      },
    });

    const result = yield* h.runWithApp(
      Effect.flatMap(BotLookAroundService, (svc) => svc.runNow(botId)),
    );

    assert.strictEqual(result.findingCount, 1);
    assert.strictEqual(result.summary, "Found 1 broken build.");
  }),
);

it.effect(
  "interrupts timed-out sweep, keeps read-only protection until stopped, blocks overlap, and preserves thread link",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        runStatus: "running",
        pullRequests: [
          {
            projectId,
            repository: "acme/cue",
            number: 88,
            title: "Slow sweep PR",
            url: "https://github.com/acme/cue/pull/88",
            isDraft: false,
            checksState: "failing",
            headBranch: "fix/slow",
            baseBranch: "main",
            updatedAt: "1970-01-01T00:00:00.000Z",
          },
        ],
      });

      const outcome = yield* h.runWithApp(
        Effect.gen(function* () {
          const svc = yield* BotLookAroundService;
          const fiber = yield* Effect.forkChild(Effect.exit(svc.runNow(botId)));
          yield* TestClock.adjust(Duration.minutes(4));
          yield* TestClock.adjust(Duration.seconds(15));
          const firstExit = yield* Fiber.join(fiber);
          const stateAfterTimeout = yield* svc.stateForBot(botId);
          const sweepThreadId = stateAfterTimeout?.lastThreadId ?? null;
          const overrideWhileLingering = sweepThreadId
            ? svc.runtimePolicyOverride({ thread: { id: sweepThreadId } })
            : undefined;
          const overlapExit = yield* Effect.exit(svc.runNow(botId));
          h.setRunStatus("completed");
          const nextRun = yield* svc.runNow(botId);
          const overrideAfterSettled = sweepThreadId
            ? svc.runtimePolicyOverride({ thread: { id: sweepThreadId } })
            : undefined;
          return {
            firstExit,
            stateAfterTimeout,
            overrideWhileLingering,
            overlapExit,
            nextRun,
            overrideAfterSettled,
          };
        }),
      );

      assert.isTrue(Exit.isFailure(outcome.firstExit));
      assert.strictEqual(outcome.stateAfterTimeout?.lastStatus, "error");
      assert.isNotNull(outcome.stateAfterTimeout?.lastThreadId);
      assert.isAtLeast(h.interrupted.length, 1);
      assert.deepStrictEqual(outcome.overrideWhileLingering, {
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly" },
      });
      assert.isTrue(Exit.isFailure(outcome.overlapExit));
      assert.strictEqual(outcome.overrideAfterSettled, undefined);
      assert.strictEqual(outcome.nextRun.findingCount, 0);
    }),
);
