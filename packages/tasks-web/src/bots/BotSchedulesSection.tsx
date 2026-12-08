import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CalendarClockIcon,
  EyeIcon,
  InfoIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
} from "lucide-react";
import { n, part, plural, useGT, useLocale, useMessages } from "gt-react";
import type { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import {
  BOT_LOOK_AROUND_DEFAULT_CRON,
  BOT_LOOK_AROUND_DEFAULT_STALE_DAYS,
  BOT_LOOK_AROUND_SUPPORTED_DRIVERS,
  BOTS_RPC_METHODS,
  TASK_AUTOMATIONS_RPC_METHODS,
  type Bot,
  type BotLookAroundConfig,
  type TaskAutomationListItem,
  type TaskAutomationStatus,
} from "@t3tools/tasks-contracts/v1";
import { SettingsSection } from "../../../../apps/web/src/components/settings/settingsLayout.tsx";
import { Badge } from "../../../../apps/web/src/components/ui/badge.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../../apps/web/src/components/ui/select.tsx";
import { Switch } from "../../../../apps/web/src/components/ui/switch.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { automationStoreFor, useAutomations } from "../planner/data/hooks.ts";
import { storeAutomationsView } from "../planner/data/preferences.ts";
import { shortDateTime } from "../planner/logic/automationForm.ts";
import { windowStoreFor } from "../planner/windows/windowStore.ts";
import { describeCron } from "../ui/automationCalendarSchedule.ts";
import { automationsForBot, botAutomationCounts } from "./botAutomations.ts";
import { botsChanged, errorText } from "./botData.tsx";

const SCHEDULES_SECTION_ID = "bot-schedules";

const LOOK_AROUND_CRON_PRESETS = [
  { cron: "0 9 * * 1-5", label: "Weekdays at 9:00 AM" },
  { cron: "0 9 * * *", label: "Daily at 9:00 AM" },
  { cron: "0 9,13,17 * * 1-5", label: "Weekdays at 9 AM, 1 PM, 5 PM" },
  { cron: "0 */4 * * 1-5", label: "Every 4 hours (weekdays)" },
] as const;

const LOOK_AROUND_STALE_DAY_OPTIONS = [1, 2, 3, 5, 7, 14] as const;

function isLookAroundDriverSupported(driverKind: ProviderDriverKind | null | undefined): boolean {
  return (
    driverKind !== null &&
    driverKind !== undefined &&
    (BOT_LOOK_AROUND_SUPPORTED_DRIVERS as readonly string[]).includes(driverKind)
  );
}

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

function localTimeZone(): string {
  return typeof Intl !== "undefined"
    ? new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    : "UTC";
}

function BotLookAroundCard({
  bot,
  environmentId,
  driverKind,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly driverKind?: ProviderDriverKind | null | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const access = useTasksWebAccess(environmentId);
  const canEditLookAround =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.saveLookAround) &&
    access.canMutateAgents;
  const supported = driverKind === undefined ? true : isLookAroundDriverSupported(driverKind);
  const current = bot.lookAround ?? null;
  const defaultTz = localTimeZone();
  const config: BotLookAroundConfig = {
    enabled: current?.enabled ?? false,
    cron: current?.cron ?? BOT_LOOK_AROUND_DEFAULT_CRON,
    timezone: current?.timezone ?? defaultTz,
    stalePrDays: current?.stalePrDays ?? BOT_LOOK_AROUND_DEFAULT_STALE_DAYS,
  };
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  const save = async (next: BotLookAroundConfig) => {
    setSaving(true);
    try {
      await readTasksWebClient(environmentId).bots.saveLookAround({
        agentId: bot.agent.id,
        config: next,
      });
      botsChanged();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save Look around`,
        description: errorText(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const result = await readTasksWebClient(environmentId).bots.runLookAround({
        agentId: bot.agent.id,
      });
      botsChanged();
      toastManager.add({
        type: "success",
        title:
          result.findingCount > 0
            ? gt`Added ${{ count: result.findingCount }} to Needs you`
            : gt`Look around complete`,
        description: result.summary,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Look around failed`,
        description: errorText(error),
      });
    } finally {
      setRunning(false);
    }
  };

  const presetMatch = LOOK_AROUND_CRON_PRESETS.find((preset) => preset.cron === config.cron);
  const lastRunLabel = current?.lastRunAt ? shortDateTime(current.lastRunAt, locale) : null;
  const nextRunLabel =
    config.enabled && current?.nextRunAt ? shortDateTime(current.nextRunAt, locale) : null;
  const statusBadge =
    running || current?.lastStatus === "running"
      ? { variant: "warning" as const, label: gt`Running…` }
      : current?.lastStatus === "error"
        ? { variant: "error" as const, label: gt`Error` }
        : config.enabled
          ? { variant: "success" as const, label: gt`Enabled` }
          : { variant: "secondary" as const, label: gt`Off` };

  return (
    <div
      data-bot-look-around="true"
      className="flex flex-col gap-3 border-b border-border/70 px-3 py-3 sm:px-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <EyeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-sm font-medium text-foreground">
              {gt`Look around (read-only)`}
            </span>
            <Badge variant={statusBadge.variant} size="sm">
              {statusBadge.label}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {gt`Checks open PRs for failing CI and stale reviews in a read-only sandbox, then files up to 5 items under Needs you.`}
          </p>
          {!supported ? (
            <p className="text-xs text-warning-foreground">
              {gt`Switch this bot to Claude or Codex to enable Look around (other providers cannot enforce a read-only sandbox).`}
            </p>
          ) : null}
          {current?.lastSummary ? (
            <p className="text-xs text-foreground/85">{current.lastSummary}</p>
          ) : null}
          {current?.lastError ? (
            <p className="text-xs text-destructive-foreground">{current.lastError}</p>
          ) : null}
          {lastRunLabel || nextRunLabel ? (
            <p className="text-xs text-muted-foreground">
              {nextRunLabel && lastRunLabel
                ? gt`Next ${{ next: nextRunLabel }} · Last ${{ last: lastRunLabel }}`
                : nextRunLabel
                  ? gt`Next ${{ next: nextRunLabel }}`
                  : gt`Last run ${{ last: lastRunLabel! }}`}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canEditLookAround || !supported || running || saving}
            onClick={() => void runNow()}
          >
            <RefreshCwIcon className={`size-3.5${running ? " animate-spin" : ""}`} />
            {running ? gt`Checking…` : gt`Run now`}
          </Button>
          <Switch
            aria-label={gt`Enable read-only Look around`}
            checked={config.enabled}
            disabled={!canEditLookAround || (!supported && !config.enabled) || saving}
            onCheckedChange={(enabled) => void save({ ...config, enabled })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={presetMatch ? config.cron : "__custom__"}
          disabled={!canEditLookAround || !supported || saving}
          onValueChange={(value) => {
            if (!value || value === "__custom__") return;
            void save({ ...config, cron: value });
          }}
        >
          <SelectTrigger aria-label={gt`Look around schedule`} size="sm">
            <SelectValue>{presetMatch ? presetMatch.label : config.cron}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {LOOK_AROUND_CRON_PRESETS.map((preset) => (
              <SelectItem key={preset.cron} value={preset.cron}>
                {preset.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select
          value={String(config.stalePrDays)}
          disabled={!canEditLookAround || !supported || saving}
          onValueChange={(value) => {
            const days = Number(value);
            if (!Number.isInteger(days) || days < 1 || days > 30) return;
            void save({ ...config, stalePrDays: days });
          }}
        >
          <SelectTrigger aria-label={gt`Stale PR threshold`} size="sm">
            <SelectValue>{gt`Stale after ${{ days: config.stalePrDays }}d`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {LOOK_AROUND_STALE_DAY_OPTIONS.map((days) => (
              <SelectItem key={days} value={String(days)}>
                {days === 1 ? gt`Stale after 1 day` : gt`Stale after ${{ days }} days`}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <span className="text-xs text-muted-foreground">{config.timezone}</span>
      </div>
    </div>
  );
}

/**
 * Automations wired to a single bot, rendered directly on the Bot page so
 * users can review draft schedules and enable or pause them in one click.
 */
export function BotSchedulesSection({
  bot,
  environmentId,
  driverKind,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly driverKind?: ProviderDriverKind | null;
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
      title={gt`Schedules`}
      titleAction={
        <div className="flex items-center gap-1.5">
          <SchedulesInfoTip label={gt`About schedules`}>
            {gt`Automations that create tasks for this bot on a schedule. Draft schedules stay off until you enable them.`}
          </SchedulesInfoTip>
          {counts.draft > 0 ? (
            <Badge variant="warning" size="sm">
              {gt`${plural(
                { count: counts.draft },
                {
                  one: part`${n} draft`,
                  other: part`${n} drafts`,
                },
              )}`}
            </Badge>
          ) : null}
        </div>
      }
      headerAction={
        <Button size="xs" variant="outline" onClick={openAutomations}>
          {gt`Automations`}
          <ArrowUpRightIcon className="size-3" />
        </Button>
      }
    >
      <BotLookAroundCard bot={bot} environmentId={environmentId} driverKind={driverKind} />
      {loading ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">{gt`Loading schedules…`}</p>
      ) : snapshot.error && automations.length === 0 ? (
        <p role="alert" className="px-3 py-3 text-sm text-destructive sm:px-4">
          {gt`Couldn't load schedules.`}
        </p>
      ) : automations.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-4">
          <p className="text-sm text-muted-foreground">
            {gt`No schedules yet. Create one in Automations or ask this bot to set one up.`}
          </p>
          <Button size="sm" variant="outline" onClick={openNewAutomation}>
            {gt`New schedule`}
          </Button>
        </div>
      ) : (
        automations.map((automation) => {
          const isPending = pendingIds.has(automation.id);
          const isDraft = automation.status === "draft";
          const isEnabled = automation.status === "enabled";
          const schedule = describeCron(automation.schedule.cron, m);
          const scheduleWithZone = gt`${{ schedule }} · ${{ timezone: automation.schedule.timezone }}`;
          const nextRun =
            isEnabled && automation.nextRunAt ? shortDateTime(automation.nextRunAt, locale) : "";
          const lastRun = automation.lastFiredAt
            ? shortDateTime(automation.lastFiredAt, locale)
            : "";
          const timingLine =
            nextRun && lastRun
              ? gt`Next ${{ next: nextRun }} · Last ${{ last: lastRun }}`
              : nextRun
                ? gt`Next ${{ next: nextRun }}`
                : lastRun
                  ? gt`Last run ${{ last: lastRun }}`
                  : isDraft
                    ? gt`Draft schedule. Enable it to start running automatically.`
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
                      ? gt({ context: "automation status" })`Draft`
                      : isEnabled
                        ? gt({ context: "automation status" })`Enabled`
                        : gt({ context: "automation status" })`Paused`}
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
                      ? gt`Pausing…`
                      : gt`Enabling…`
                    : isEnabled
                      ? gt`Pause`
                      : gt`Enable`}
                </Button>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Open ${{ name: automation.name }} in Automations`}
                        onClick={() => openAutomation(automation.id)}
                      >
                        <ArrowUpRightIcon className="size-3.5" />
                      </Button>
                    }
                  />
                  <TooltipPopup side="top">{gt`Open in Automations`}</TooltipPopup>
                </Tooltip>
              </div>
            </div>
          );
        })
      )}
    </SettingsSection>
  );
}
