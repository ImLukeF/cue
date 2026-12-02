import type { EnvironmentId } from "@t3tools/contracts";
import type { Bot } from "@t3tools/tasks-contracts/v1";

import type { ExperimentalWebRightPanelThreadLauncher } from "../../../../apps/web/src/product/WebFeature.ts";
import { readTasksWebAccess } from "../environmentApi.ts";
import { readShownBots } from "./botData.tsx";

export { subscribeBotRecipients as subscribeBotLaunchers } from "./botRecipients.ts";

const EMPTY: ReadonlyArray<ExperimentalWebRightPanelThreadLauncher> = [];
const cache = new WeakMap<
  ReadonlyArray<Bot>,
  ReadonlyArray<ExperimentalWebRightPanelThreadLauncher>
>();

/** The environment's bots as right panel "+" entries: each opens its bot's chat as a tab. */
export function readBotLaunchers(
  environmentId: EnvironmentId,
): ReadonlyArray<ExperimentalWebRightPanelThreadLauncher> {
  if (!readTasksWebAccess(environmentId).canReadAgents) return EMPTY;
  const bots = readShownBots(environmentId);
  if (!bots || bots.length === 0) return EMPTY;
  // The same list reads as the same entries, so React sees no change until the bots change.
  let launchers = cache.get(bots);
  if (!launchers) {
    launchers = bots.map((bot) => ({
      id: bot.agent.id,
      label: bot.agent.name,
      threadId: bot.threadId,
    }));
    cache.set(bots, launchers);
  }
  return launchers;
}
