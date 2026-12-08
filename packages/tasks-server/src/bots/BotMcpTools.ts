import * as NodeCrypto from "node:crypto";
import { CommandId, ThreadId, TrimmedNonEmptyString, TurnItemId } from "@t3tools/contracts";
import { TaskError } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- registers nothing: only hides memory tools and sends tools/list_changed
import { McpSchema, McpServer } from "effect/ai";
import {
  McpInvocationContext,
  McpToolAccess,
  registerToolSearchFilter,
  resultToolkitRegistration,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { agentRunModes, broaderRunMode } from "../agents/runModes.ts";
import { BotService } from "./BotService.ts";
import { BotToolkit } from "./BotToolDefinitions.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";

const handlers = McpToolAccess.toLayer(
  BotToolkit,
  Effect.gen(function* () {
    const bots = yield* BotService;
    const repository = yield* TaskRepository;
    const threads = yield* ThreadManagementService;
    const caller = Effect.fn("BotMcpTools.caller")(function* (write: boolean) {
      const invocation = yield* McpInvocationContext;
      if (!invocation.thread)
        return yield* new TaskError({ message: "This tool needs a bot's calling thread." });
      const { threadId } = invocation.thread;
      const bot = yield* bots.forThread(threadId);
      if (!bot) return yield* new TaskError({ message: "This chat does not belong to a bot." });
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      if (write && thread.interactionMode === "plan")
        return yield* new TaskError({
          message: "Memory and task writes are unavailable in plan mode.",
        });
      if (bot.threadId !== threadId && thread.projectId !== bot.projectId)
        return yield* new TaskError({
          message: `This chat is in a project ${bot.agent.name} isn't set up for, so its memory and tasks are unavailable here. Ask the user to open the bot's settings and choose its working project again.`,
        });
      return { bot, thread };
    });
    const result = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.match({
          onFailure: (cause) =>
            new McpSchema.CallToolResult({
              isError: true,
              content: [
                {
                  type: "text",
                  // Agents read the plain sentence first, then the exact reason.
                  text:
                    cause instanceof TaskError
                      ? cause.message
                      : `Cue couldn't read or save the bot's data. Try again.${cause instanceof Error ? `\nDetails: ${cause.message}` : ""}`,
                },
              ],
            }),
          onSuccess: (value) =>
            new McpSchema.CallToolResult({
              content: [{ type: "text", text: JSON.stringify(value) }],
            }),
        }),
      );
    return {
      bot_memory: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            return yield* bots.memoryPage(bot.agent.id, input.offset ?? 0);
          }),
        ),
      ),
      bot_remember: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            // Task runs read untrusted pages and repositories; the bot's chat decides what stays.
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot save memories. Put what is worth remembering in the run's result; the bot decides in its chat.",
              });
            return yield* bots.remember(
              {
                agentId: bot.agent.id,
                id: input.id,
                text: input.text,
                projectId: null,
                source: `chat:${thread.id}`,
              },
              "bot",
            );
          }),
        ),
      ),
      bot_forget: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot remove memories. Ask the user in the bot's chat.",
              });
            yield* bots.forget(bot.agent.id, input.id, "bot");
            return { forgotten: input.id };
          }),
        ),
      ),
      bot_history_search: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            const found = yield* threads.searchThread({
              threadId: bot.threadId,
              query: input.query,
              ...(input.index == null ? {} : { index: input.index }),
            });
            return {
              ...found,
              ...(found.match === null
                ? {}
                : {
                    page: yield* threads.getTimelinePage(bot.threadId, {
                      itemId: TurnItemId.make(found.match.entryId),
                      view: "messages",
                      limit: 20,
                    }),
                  }),
            };
          }),
        ),
      ),
      bot_assign: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            if (thread.id !== bot.threadId)
              return yield* new TaskError({
                message: "Assign work from the bot's permanent chat.",
              });
            if (broaderRunMode(agentRunModes(bot.agent.config), thread) !== null)
              return yield* new TaskError({
                message: "The task would run in broader modes than this chat.",
              });
            return yield* bots.assign({ agentId: bot.agent.id, ...input });
          }),
        ),
      ),
      bot_interject: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(true);
            const targetThreadId = ThreadId.make(input.threadId.trim());
            if (targetThreadId === bot.threadId) {
              return yield* new TaskError({
                message: "Write directly in your own chat instead of interjecting on it.",
              });
            }
            const shell = yield* threads
              .getThreadShell(targetThreadId)
              .pipe(Effect.orElseSucceed(() => null));
            if (shell === null || shell.deletedAt !== null) {
              return yield* new TaskError({ message: "Target thread not found." });
            }
            if (shell.settledAt !== null || shell.settledOverride === "settled") {
              return yield* new TaskError({
                message:
                  "That thread is settled. Ignore settled threads unless the user reopens them.",
              });
            }
            const body = input.message.trim();
            const digest = NodeCrypto.createHash("sha256")
              .update(`${bot.agent.id}:${targetThreadId}:${Date.now()}:${body}`)
              .digest("hex")
              .slice(0, 24);
            const actions = input.actions
              ?.map((action) => ({
                label: action.label.trim(),
                reply: action.reply.trim(),
              }))
              .filter((action) => action.label.length > 0 && action.reply.length > 0)
              .map((action) => ({
                label: TrimmedNonEmptyString.make(action.label),
                reply: TrimmedNonEmptyString.make(action.reply),
              }));
            yield* threads.dispatch({
              type: "thread.notification.record",
              commandId: CommandId.make(`bot:interject:${digest}`),
              threadId: targetThreadId,
              notification: {
                source: {
                  kind: "bot_mention",
                  agentId: bot.agent.id,
                  name: bot.agent.name,
                  botThreadId: bot.threadId,
                  step: "reply",
                  ...(actions && actions.length > 0 ? { actions } : {}),
                },
                outcome: "completed",
                summary: input.summary?.trim() || `Message from ${bot.agent.name}`,
                detail: body,
              },
            });
            return { delivered: true, threadId: targetThreadId, title: shell.title };
          }),
        ),
      ),
    };
  }),
);
const memoryTools = new Set(["bot_memory", "bot_remember", "bot_forget"]);
const allBotTools = new Set([...memoryTools, "bot_history_search", "bot_assign", "bot_interject"]);

/**
 * Bot tools belong only to bot threads (a bot's chat or its background runs).
 * A bot whose agent keeps its own memory also gets no memory tools: they are
 * hidden from lists and `tool_search`, and refused when called. Product tools
 * take no local middleware, so the check is global and passes every other tool at once.
 */
const botToolShown = (bots: BotService["Service"]) =>
  // Untraced: it runs once per tool on every list request.
  Effect.fnUntraced(function* (target: string) {
    if (!allBotTools.has(target)) return true;
    const scope = yield* Effect.serviceOption(McpInvocationContext);
    const thread = Option.getOrUndefined(scope)?.thread;
    if (thread === undefined) return false;
    return yield* bots.forThread(thread.threadId).pipe(
      Effect.map((bot) => {
        if (bot === null) return false;
        return memoryTools.has(target) ? bot.memoryMode !== "agent" : true;
      }),
      Effect.orElseSucceed(() => false),
    );
  });

const MemoryToolVisibility = Layer.mergeAll(
  McpServer.visibility(
    Effect.map(BotService, (bots) => {
      const shown = botToolShown(bots);
      return ({ target }: McpServer.MiddlewareOptions) => shown(target);
    }),
    { global: true },
  ),
  Layer.effectDiscard(
    Effect.flatMap(BotService, (bots) => registerToolSearchFilter(botToolShown(bots))),
  ),
  // A switch applies on the bot's next turn: open sessions list their tools again.
  Layer.effectDiscard(
    Effect.gen(function* () {
      const bots = yield* BotService;
      const server = yield* McpServer.McpServer;
      yield* bots.memoryModeChanges.pipe(
        Stream.runForEach(() =>
          server.notifications["notifications/tools/list_changed"]({}).pipe(Effect.ignore),
        ),
        Effect.forkScoped,
      );
    }),
  ),
);

export const BotMcpToolsLive = Layer.merge(
  resultToolkitRegistration(BotToolkit, handlers),
  MemoryToolVisibility,
);
