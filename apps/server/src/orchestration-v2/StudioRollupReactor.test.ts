import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import {
  makeMessage,
  makeRun,
  makeThread,
  messageUpdatedEvent,
  runEvent,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as StudioRollupReactor from "./StudioRollupReactor.ts";

const adapter = {
  instanceId: TEST_PROVIDER_INSTANCE_ID,
  driver: TEST_PROVIDER_DRIVER,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process runs in this test"),
} as ProviderAdapter.ProviderAdapter["Service"];

const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
const mainThreadId = ThreadId.make("studio-main");
const projectId = ProjectId.make("studio");

const layer = StudioRollupReactor.layer.pipe(
  Layer.provideMerge(
    ProviderReplayHarness.layerWithRegistry(
      { name: "studio-rollup-reactor" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { runEffectWorker: false },
    ),
  ),
  Layer.provideMerge(RuntimeLayer.layerProjectService),
  Layer.provideMerge(
    ProjectEnrichmentService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
            resolve: () => Effect.succeed(null),
          }),
          Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
            invalidate: () => Effect.void,
            resolvePath: () => Effect.succeed(null),
          }),
        ),
      ),
    ),
  ),
  Layer.provideMerge(WorkspacePaths.layer),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "cue-studio-rollup-" })),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

describe("StudioRollupReactor", () => {
  it.effect("wakes the main chat for finished threads and folds later ones into one wake", () =>
    Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const reactor = yield* StudioRollupReactor.StudioRollupReactor;
      const projects = yield* ProjectService.ProjectService;
      const fileSystem = yield* FileSystem.FileSystem;
      yield* projects.create({
        commandId: CommandId.make("create-studio"),
        projectId,
        title: "Studio",
        workspaceRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: "cue-studio-" }),
      });
      yield* projects.update({
        commandId: CommandId.make("make-studio"),
        projectId,
        studioMainThreadId: mainThreadId,
      });
      yield* eventSink.write({
        events: [threadCreatedEvent("main", makeThread(mainThreadId, now, { projectId }), now)],
      });

      const finish = Effect.fnUntraced(function* (name: string, prompt = "Do it") {
        const threadId = ThreadId.make(name);
        const runId = RunId.make(`run:${name}`);
        const run = makeRun(threadId, runId, now);
        const done = runEvent(`${name}:done`, "run.updated", run);
        yield* eventSink.write({
          events: [
            threadCreatedEvent(
              `${name}:created`,
              makeThread(threadId, now, { projectId, title: name }),
              now,
            ),
            runEvent(`${name}:run`, "run.created", {
              ...run,
              status: "running",
              completedAt: null,
            }),
            messageUpdatedEvent(
              `${name}:prompt`,
              makeMessage(threadId, run.userMessageId, now, { role: "user", runId, text: prompt }),
            ),
            messageUpdatedEvent(
              `${name}:answer`,
              makeMessage(threadId, MessageId.make(`answer:${name}`), now, {
                runId,
                text: `${name} answer`,
              }),
            ),
            done,
          ],
        });
        yield* reactor.handle(done);
        // The same run is published again whenever its record changes.
        yield* reactor.handle(done);
      });
      const mainState = Effect.gen(function* () {
        const main = yield* projections.getThreadProjection(mainThreadId);
        return {
          wakes: main.messages.map((message) => message.notification?.summary),
          notes: main.turnItems.flatMap((item) =>
            item.type === "notification" && item.runId === null ? [item.summary] : [],
          ),
          texts: main.messages.map((message) => message.text),
        };
      });

      yield* finish("compact", "/compact");
      assert.deepStrictEqual((yield* mainState).wakes, []);

      yield* finish("first");
      yield* finish("second");
      yield* finish("third");
      const state = yield* mainState;
      assert.deepStrictEqual(state.wakes, [
        'Studio thread "first" finished',
        'Studio thread "second" finished',
      ]);
      assert.deepStrictEqual(state.notes, ['Studio thread "third" finished']);
      assert.include(state.texts[0] ?? "", "first answer");
    }).pipe(Effect.provide(layer)),
  );
});
