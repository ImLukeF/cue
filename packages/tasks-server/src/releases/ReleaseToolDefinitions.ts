import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import {
  McpInvocationContext,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";

export const ReleaseToolkit = Toolkit.make(
  Tool.make("thread_deploy", {
    description:
      "Deploy this thread's work, exactly like the Deploy button: merges the thread's latest commit to the project's main branch, then runs the project's deploy command in a temporary copy. Call it when the user asks you to deploy, or when their instructions say finished work ships without asking. Commit your work first. It runs in the background, so end your turn; the result is posted to this thread, and a failure wakes you to fix it.",
    success: McpSchema.CallToolResult,
    failure: OrchestratorMcpFailure,
  })
    .addDependency(McpInvocationContext)
    .addDependency(ThreadManagementService),
);
