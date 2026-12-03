import type { TaskAutomationStatus } from "@t3tools/tasks-contracts/v1";

/** Minimal bot or agent fields needed to match automations targeting that bot. */
export interface BotAutomationTarget {
  readonly id: string;
  readonly projectId: string | null;
  readonly startTags: ReadonlyArray<string>;
}

/** Minimal automation shape needed to match against a bot. */
export interface BotAutomationCandidate {
  readonly projectId: string;
  readonly template: {
    readonly tags: ReadonlyArray<string>;
  };
}

export interface BotAutomationCounts {
  readonly total: number;
  readonly enabled: number;
  readonly draft: number;
  readonly disabled: number;
}

export function botAutomationTag(botId: string): string {
  return `bot:${botId}`;
}

/**
 * Whether an automation creates tasks routed to `bot`: its template tags include
 * `bot:<id>` or overlap with `bot.startTags`, and when `bot.projectId` is scoped
 * to a single project, the automation belongs to that same project.
 */
export function automationBelongsToBot(
  automation: BotAutomationCandidate,
  bot: BotAutomationTarget,
): boolean {
  if (bot.projectId !== null && automation.projectId !== bot.projectId) {
    return false;
  }
  const tags = automation.template.tags;
  if (tags.length === 0) {
    return false;
  }
  if (tags.includes(botAutomationTag(bot.id))) {
    return true;
  }
  return bot.startTags.some((tag) => tags.includes(tag));
}

export function automationsForBot<T extends BotAutomationCandidate>(
  automations: ReadonlyArray<T>,
  bot: BotAutomationTarget,
): ReadonlyArray<T> {
  return automations.filter((automation) => automationBelongsToBot(automation, bot));
}

export function botAutomationCounts<
  T extends BotAutomationCandidate & { readonly status: TaskAutomationStatus },
>(automations: ReadonlyArray<T>, bot: BotAutomationTarget): BotAutomationCounts {
  let enabled = 0;
  let draft = 0;
  let disabled = 0;
  for (const automation of automations) {
    if (!automationBelongsToBot(automation, bot)) continue;
    if (automation.status === "enabled") enabled += 1;
    else if (automation.status === "draft") draft += 1;
    else disabled += 1;
  }
  return {
    total: enabled + draft + disabled,
    enabled,
    draft,
    disabled,
  };
}
