import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, SidebarProjectGroupingMode } from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";

export {
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function sortHomeProjectScopes(
  input: Parameters<typeof HomeProjectScopes.sortHomeProjectScopes>[0],
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.sortHomeProjectScopes({
    ...input,
    threads: input.threads.filter(
      (thread) =>
        thread.sidebarHidden !== true &&
        !thread.id.startsWith("bot-chat:") &&
        !thread.id.startsWith("bot-chat-"),
    ),
  });
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.buildHomeProjectScopes(input, resolve);
}
