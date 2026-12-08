import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  BOTS_RPC_METHODS as M,
  BOTS_RPC_NAMESPACE,
  BotsRpcGroup,
  TaskError,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import {
  defineNamespacedRpcContribution,
  forkParked,
  registerRuntimePolicyOverrideResolver,
  registerThreadProjectMoveGate,
  registerTurnContextResolver,
} from "../../../../apps/server/src/extensionApi.ts";
import { retryOperational } from "../retryOperational.ts";
import { BotLookAroundService } from "./BotLookAroundService.ts";
import { BotMentions, withMentionNote } from "./BotMentions.ts";
import { BotService } from "./BotService.ts";
import { ReleaseService } from "../releases/ReleaseService.ts";

export const BotContextLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const bots = yield* BotService;
    const mentions = yield* BotMentions;
    const lookAround = yield* BotLookAroundService;
    yield* registerTurnContextResolver((input) =>
      Effect.zipWith(bots.context(input), mentions.note(input), withMentionNote),
    );
    yield* registerRuntimePolicyOverrideResolver(lookAround.runtimePolicyOverride);
    yield* registerThreadProjectMoveGate(bots.projectMoveRefusal);
    yield* forkParked(
      bots.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot chat recovery failed", { cause })),
        Effect.andThen(retryOperational(bots.followChatRenames, { operation: "bot-chat-renames" })),
      ),
    );
    // A reply's command id names the mention and run, so both posting one records it once.
    yield* forkParked(retryOperational(mentions.relay, { operation: "bot-mention-replies" }));
    yield* forkParked(
      mentions.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot mention recovery failed", { cause })),
      ),
    );
    yield* forkParked(
      retryOperational(lookAround.loop, { operation: "bot-look-around-scheduler" }),
    );
  }),
);

export const BOTS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "bots-rpc-v1",
  ownerId: "cue.tasks",
  version: 1,
  namespace: BOTS_RPC_NAMESPACE,
  group: BotsRpcGroup,
  requiredScopes: {
    [M.list]: AuthOrchestrationReadScope,
    [M.memory]: AuthOrchestrationReadScope,
    [M.save]: AuthOrchestrationOperateScope,
    [M.remove]: AuthOrchestrationOperateScope,
    [M.remember]: AuthOrchestrationOperateScope,
    [M.forget]: AuthOrchestrationOperateScope,
    [M.proposals]: AuthOrchestrationReadScope,
    [M.acceptProposal]: AuthOrchestrationOperateScope,
    [M.rejectProposal]: AuthOrchestrationOperateScope,
    [M.assign]: AuthOrchestrationOperateScope,
    [M.extract]: AuthOrchestrationOperateScope,
    [M.mention]: AuthOrchestrationOperateScope,
    [M.startRelease]: AuthOrchestrationOperateScope,
    [M.listReleases]: AuthOrchestrationReadScope,
    [M.dismissRelease]: AuthOrchestrationOperateScope,
    [M.restartReleaseApp]: AuthOrchestrationOperateScope,
    [M.subscribeReleases]: AuthOrchestrationReadScope,
    [M.getDeployStatus]: AuthOrchestrationReadScope,
    [M.setProjectReleasePrefs]: AuthOrchestrationOperateScope,
    [M.saveLookAround]: AuthOrchestrationOperateScope,
    [M.runLookAround]: AuthOrchestrationOperateScope,
    [M.startFinding]: AuthOrchestrationOperateScope,
  },
  handlers: () =>
    BotsRpcGroup.toLayer(
      BotsRpcGroup.of({
        [M.list]: Effect.fn("BotsRpc.list")(function* () {
          const bots = yield* BotService;
          const lookAround = yield* BotLookAroundService;
          const [list, states] = yield* Effect.all([bots.list, lookAround.statesByBot]);
          return list.map((bot) => ({
            ...bot,
            lookAround: states.get(bot.agent.id) ?? null,
          }));
        }),
        [M.save]: Effect.fn("BotsRpc.save")(function* (input) {
          const bots = yield* BotService;
          const lookAround = yield* BotLookAroundService;
          const saved = yield* bots.save(input);
          return { ...saved, lookAround: yield* lookAround.stateForBot(saved.agent.id) };
        }),
        [M.remove]: (input) => Effect.flatMap(BotService, (bots) => bots.remove(input.agentId)),
        [M.memory]: (input) => Effect.flatMap(BotService, (bots) => bots.memory(input.agentId)),
        [M.remember]: (input) =>
          Effect.flatMap(BotService, (bots) =>
            bots.remember(input, "user").pipe(
              Effect.filterOrFail(
                (entry) => entry !== null,
                () => new TaskError({ message: "This entry was deleted. Create a new memory." }),
              ),
            ),
          ),
        [M.forget]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.forget(input.agentId, input.id, "user")),
        [M.proposals]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.proposals(input.agentId)),
        [M.acceptProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.acceptProposal(input.agentId, input.id)),
        [M.rejectProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.rejectProposal(input.agentId, input.id)),
        [M.assign]: (input) => Effect.flatMap(BotService, (bots) => bots.assign(input)),
        [M.extract]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.extract(input.agentId, input.requestId)),
        [M.mention]: (input) => Effect.flatMap(BotMentions, (mentions) => mentions.mention(input)),
        [M.startRelease]: (input) =>
          Effect.flatMap(ReleaseService, (releases) => releases.start(input)),
        [M.listReleases]: () => Effect.flatMap(ReleaseService, (releases) => releases.list),
        [M.dismissRelease]: (input) =>
          Effect.flatMap(ReleaseService, (releases) =>
            releases.dismiss(input.id).pipe(Effect.asVoid),
          ),
        [M.restartReleaseApp]: (input) =>
          Effect.flatMap(ReleaseService, (releases) => releases.restartApp(input.id)),
        [M.subscribeReleases]: () =>
          Stream.unwrap(Effect.map(ReleaseService, (releases) => releases.stream)),
        [M.getDeployStatus]: (input) =>
          Effect.flatMap(ReleaseService, (releases) => releases.getDeployStatus(input)),
        [M.setProjectReleasePrefs]: (input) =>
          Effect.flatMap(ReleaseService, (releases) => releases.setProjectReleasePrefs(input)),
        [M.saveLookAround]: (input) =>
          Effect.flatMap(BotLookAroundService, (lookAround) => lookAround.saveConfig(input)),
        [M.runLookAround]: (input) =>
          Effect.flatMap(BotLookAroundService, (lookAround) => lookAround.runNow(input.agentId)),
        [M.startFinding]: (input) =>
          Effect.flatMap(BotLookAroundService, (lookAround) =>
            lookAround.startFinding(input.taskId),
          ),
      }),
    ),
});
