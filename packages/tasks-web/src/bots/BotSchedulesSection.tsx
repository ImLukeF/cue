import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, CalendarClockIcon, InfoIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useGT, useLocale, useMessages } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  TASK_AUTOMATIONS_RPC_METHODS,
  type Bot,
  type TaskAutomationListItem,
  type TaskAutomationStatus,
} from "@t3tools/tasks-contracts/v1";
import { SettingsSection } from "../../../../apps/web/src/components/settings/settingsLayout.tsx";
import { Badge } from "../../../../apps/web/src/components/ui/badge.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useTasksWebAccess } from "../environmentApi.ts";
import { automationStoreFor, useAutomations } from "../planner/data/hooks.ts";
import { storeAutomationsView } from "../planner/data/preferences.ts";
import { shortDateTime } from "../planner/logic/automationForm.ts";
import { windowStoreFor } from "../planner/windows/windowStore.ts";
import { describeCron } from "../ui/automationCalendarSchedule.ts";
import { automationsForBot, botAutomationCounts } from "./botAutomations.ts";

const SCHEDULES_SECTION_ID = "bot-schedules";

function SchedulesInfoTip({
  label,
  children,
}: {
  readonly label: string;
  readonly children: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          <Button size="icon-micro" variant="ghost-muted" aria-label={label}>
            <InfoIcon className="size-3.5" />
          </Button>
        }
      />
      <TooltipPopup side="top">{children}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * Automations wired to a single bot, rendered directly on the Bot page so
 * users can review draft schedules and enable or pause them in one click.
 */
export function BotSchedulesSection({
  bot,
  environmentId,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const access = useTasksWebAccess(environmentId);
  const store = automationStoreFor(environmentId);
  const snapshot = useAutomations(store, access.canReadAutomations);
  const canMutate =
    useExperimentalFeatureRpcPermission(environmentId, TASK_AUTOMATIONS_RPC_METHODS.setStatus) &&
    access.canMutateAutomations;
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const automations = useMemo(
    () => automationsForBot(snapshot.automations, bot.agent),
    [snapshot.automations, bot.agent],
  );
  const counts = useMemo(
    () => botAutomationCounts(snapshot.automations, bot.agent),
    [snapshot.automations, bot.agent],
  );

  const openAutomations = () => {
    storeAutomationsView(environmentId);
    void navigate({ to: "/tasks", search: { view: "table" } } as never);
  };
  const openAutomation = (automationId: string) => {
    storeAutomationsView(environmentId);
    windowStoreFor(environmentId, "automations-page").openAutomation(automationId);
    void navigate({ to: "/tasks", search: { view: "table" } } as never);
  };
  const openNewAutomation = () => {
    storeAutomationsView(environmentId);
    windowStoreFor(environmentId, "automations-page").openCreateAutomation({
      projectId: bot.projectId,
      tags: [`bot:${bot.agent.id}`],
    });
    void navigate({ to: "/tasks", search: { view: "table" } } as never);
  };
  const toggleAutomation = async (automation: TaskAutomationListItem) => {
    const nextStatus: TaskAutomationStatus =
      automation.status === "enabled" ? "disabled" : "enabled";
    setPendingIds((current) => new Set([...current, automation.id]));
    try {
      await store.setStatus(automation.id, nextStatus);
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(automation.id);
        return next;
      });
    }
  };

  const loading =
    access.availability === "loading" ||
    (access.canReadAutomations && snapshot.status === "loading" && automations.length === 0);

  return (
    <SettingsSection
      id={SCHEDULES_SECTION_ID}
      title={gt("Schedules")}
      titleAction={
        <div className="flex items-center gap-1.5">
          <SchedulesInfoTip label={gt("About schedules")}>
            {gt(
              "Automations that create tasks for this bot on a schedule. Draft schedules stay off until you enable them.",
            )}
          </SchedulesInfoTip>
          {counts.draft > 0 ? (
            <Badge variant="warning" size="sm">
              {gt("{count, plural, one {# draft} other {# drafts}}", { count: counts.draft })}
            </Badge>
          ) : null}
        </div>
      }
      headerAction={
        <Button size="xs" variant="outline" onClick={openAutomations}>
          {gt("Automations")}
          <ArrowUpRightIcon className="size-3" />
        </Button>
      }
    >
      {loading ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
          {gt("Loading schedules…")}
        </p>
      ) : snapshot.error && automations.length === 0 ? (
        <p role="alert" className="px-3 py-3 text-sm text-destructive sm:px-4">
          {gt("Couldn't load schedules.")}
        </p>
      ) : automations.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-4">
          <p className="text-sm text-muted-foreground">
            {gt("No schedules yet. Create one in Automations or ask this bot to set one up.")}
          </p>
          <Button size="sm" variant="outline" onClick={openNewAutomation}>
            {gt("New schedule")}
          </Button>
        </div>
      ) : (
        automations.map((automation) => {
          const isPending = pendingIds.has(automation.id);
          const isDraft = automation.status === "draft";
          const isEnabled = automation.status === "enabled";
          const schedule = describeCron(automation.schedule.cron, gt, m);
          const scheduleWithZone = gt("{schedule} · {timezone}", {
            schedule,
            timezone: automation.schedule.timezone,
          });
          const nextRun =
            isEnabled && automation.nextRunAt ? shortDateTime(automation.nextRunAt, locale) : "";
          const lastRun = automation.lastFiredAt
            ? shortDateTime(automation.lastFiredAt, locale)
            : "";
          const timingLine =
            nextRun && lastRun
              ? gt("Next {next} · Last {last}", { next: nextRun, last: lastRun })
              : nextRun
                ? gt("Next {next}", { next: nextRun })
                : lastRun
                  ? gt("Last run {last}", { last: lastRun })
                  : isDraft
                    ? gt("Draft schedule. Enable it to start running automatically.")
                    : null;

          return (
            <div
              key={automation.id}
              data-bot-schedule-id={automation.id}
              className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarClockIcon
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate text-sm font-medium text-foreground">
                    {automation.name}
                  </span>
                  <Badge
                    variant={isDraft ? "warning" : isEnabled ? "success" : "secondary"}
                    size="sm"
                  >
                    {isDraft
                      ? gt("Draft", { $context: "automation status" })
                      : isEnabled
                        ? gt("Enabled", { $context: "automation status" })
                        : gt("Paused", { $context: "automation status" })}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">{scheduleWithZone}</p>
                {timingLine ? <p className="text-xs text-muted-foreground">{timingLine}</p> : null}
                {automation.lastError ? (
                  <p className="text-xs text-destructive-foreground">{automation.lastError}</p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant={isDraft ? "default" : "outline"}
                  disabled={!canMutate || isPending}
                  onClick={() => void toggleAutomation(automation)}
                >
                  {isEnabled ? (
                    <PauseIcon className="size-3.5" />
                  ) : (
                    <PlayIcon className="size-3.5" />
                  )}
                  {isPending
                    ? isEnabled
                      ? gt("Pausing…")
                      : gt("Enabling…")
                    : isEnabled
                      ? gt("Pause")
                      : gt("Enable")}
                </Button>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt("Open {name} in Automations", { name: automation.name })}
                        onClick={() => openAutomation(automation.id)}
                      >
                        <ArrowUpRightIcon className="size-3.5" />
                      </Button>
                    }
                  />
                  <TooltipPopup side="top">{gt("Open in Automations")}</TooltipPopup>
                </Tooltip>
              </div>
            </div>
          );
        })
      )}
    </SettingsSection>
  );
}
