import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import {
  McpInvocationContext,
  McpToolAccess,
  resultToolkitRegistration,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { ReleaseService } from "./ReleaseService.ts";

export const ReleaseToolkit = Toolkit.make(
  Tool.make("thread_deploy", {
    description:
      "Deploy this thread's work, exactly like the Deploy button: merges the thread's latest commit to the project's main branch, then runs the project's deploy command in a temporary copy. Call it only when the user asks you to deploy in this turn. Commit your work first. It runs in the background; the result is posted to this thread when it finishes.",
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
);

const handlers = McpToolAccess.toLayer(
  ReleaseToolkit,
  Effect.gen(function* () {
    const releases = yield* ReleaseService;
    return {
      thread_deploy: McpToolAccess.writes(() =>
        Effect.gen(function* () {
          const invocation = yield* McpInvocationContext;
          if (!invocation.thread) {
            return new McpSchema.CallToolResult({
              isError: true,
              content: [{ type: "text", text: "Deploy needs a calling thread." }],
            });
          }
          const job = yield* releases.start({
            kind: "deploy",
            threadId: invocation.thread.threadId,
          });
          return new McpSchema.CallToolResult({
            content: [
              {
                type: "text",
                text: `Deploy started (${job.id}). It merges to main first, then deploys; the result is posted to this thread when it finishes.`,
              },
            ],
          });
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed(
              new McpSchema.CallToolResult({
                isError: true,
                content: [{ type: "text", text: `Couldn't start the deploy: ${error.message}` }],
              }),
            ),
          ),
        ),
      ),
    };
  }),
);

export const ReleaseMcpToolsLive = resultToolkitRegistration(ReleaseToolkit, handlers);
