import type { EnvironmentId } from "@t3tools/contracts";
import { TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { CircleAlertIcon, MessageCircleIcon, XIcon } from "lucide-react";
import { useState, useSyncExternalStore, type FormEvent } from "react";

import { Button, InlineButton } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { newMessageId } from "../../../../apps/web/src/lib/utils.ts";
import type { ExperimentalWebNotificationCardProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { formatShortTimestamp } from "../../../../apps/web/src/timestampFormat.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { BotAvatar, useBots } from "./botData.tsx";

const DISMISSED_STORAGE_KEY = "cue:dismissed-bot-notifications:v1";
const MAX_STORED_IDS = 400;
const MAX_HIDDEN_SENT_PER_THREAD = 20;

interface DismissedBotNotificationsState {
  readonly ids: Readonly<Record<string, true>>;
  readonly beforeByThread: Readonly<Record<string, string>>;
  readonly hiddenSentByThread: Readonly<Record<string, ReadonlyArray<string>>>;
}

const EMPTY_DISMISSED_STATE: DismissedBotNotificationsState = {
  ids: {},
  beforeByThread: {},
  hiddenSentByThread: {},
};

const listeners = new Set<() => void>();
let cachedState: DismissedBotNotificationsState | null = null;

function readDismissedState(): DismissedBotNotificationsState {
  if (cachedState !== null) return cachedState;
  if (typeof window === "undefined") return EMPTY_DISMISSED_STATE;
  try {
    const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) {
      cachedState = EMPTY_DISMISSED_STATE;
      return cachedState;
    }
    const parsed = JSON.parse(raw) as Partial<DismissedBotNotificationsState>;
    cachedState = {
      ids: parsed.ids && typeof parsed.ids === "object" ? parsed.ids : {},
      beforeByThread:
        parsed.beforeByThread && typeof parsed.beforeByThread === "object"
          ? parsed.beforeByThread
          : {},
      hiddenSentByThread:
        parsed.hiddenSentByThread && typeof parsed.hiddenSentByThread === "object"
          ? parsed.hiddenSentByThread
          : {},
    };
    return cachedState;
  } catch {
    cachedState = EMPTY_DISMISSED_STATE;
    return cachedState;
  }
}

function writeDismissedState(next: DismissedBotNotificationsState) {
  cachedState = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors; in-memory state still hides the card for this session.
    }
  }
  for (const listener of listeners) listener();
}

function subscribeDismissed(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function trimIds(ids: Readonly<Record<string, true>>): Readonly<Record<string, true>> {
  const keys = Object.keys(ids);
  if (keys.length <= MAX_STORED_IDS) return ids;
  return Object.fromEntries(keys.slice(-MAX_STORED_IDS).map((key) => [key, true as const]));
}

function dismissNotificationId(id: string) {
  const current = readDismissedState();
  if (current.ids[id]) return;
  writeDismissedState({
    ...current,
    ids: trimIds({ ...current.ids, [id]: true }),
  });
}

function dismissActionedCard(
  threadId: string,
  notificationId: string,
  _createdAt: string,
  sentText: string,
) {
  const current = readDismissedState();
  const prevHidden = current.hiddenSentByThread[threadId] ?? [];
  const nextHidden = [...prevHidden.filter((entry) => entry !== sentText), sentText].slice(
    -MAX_HIDDEN_SENT_PER_THREAD,
  );
  // Dismiss only this card's ID (not earlier cards from other bots in the same thread).
  writeDismissedState({
    ...current,
    ids: trimIds({ ...current.ids, [notificationId]: true }),
    hiddenSentByThread: { ...current.hiddenSentByThread, [threadId]: nextHidden },
  });
}

function isNotificationHidden(
  state: DismissedBotNotificationsState,
  threadId: string | undefined,
  notificationId: string,
  createdAt: string,
  step: "sent" | "request" | "reply",
  detail: string | null | undefined,
): boolean {
  if (state.ids[notificationId]) return true;
  if (!threadId) return false;
  const before = state.beforeByThread[threadId];
  if (before && createdAt <= before) return true;
  if (step === "sent" && detail) {
    const hiddenSent = state.hiddenSentByThread[threadId];
    if (hiddenSent?.includes(detail.trim())) return true;
  }
  return false;
}

function BotFace(props: {
  readonly environmentId: EnvironmentId;
  readonly agentId: string;
  readonly size: number;
}) {
  const { bots } = useBots(props.environmentId);
  const bot = bots.find((item) => item.agent.id === props.agentId);
  return (
    <span
      className="flex shrink-0 items-center justify-center text-muted-foreground"
      style={{ width: props.size, height: props.size }}
    >
      <BotAvatar id={props.agentId} appearance={bot?.appearance} state="idle" size={props.size} />
    </span>
  );
}

/**
 * A bot the person asked with `@` from this chat (or a proactive bot interjection):
 * supports one-click action replies and inline replies directly to the bot without
 * waking this thread's coding agent, and disappears once actioned or dismissed.
 */
export function BotMentionNotificationCard(props: ExperimentalWebNotificationCardProps) {
  const gt = useGT();
  const { notification } = props;
  const dismissed = useSyncExternalStore(
    subscribeDismissed,
    readDismissedState,
    () => EMPTY_DISMISSED_STATE,
  );
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  if (notification.source.kind !== "bot_mention") return null;
  const { source } = notification;
  if (
    isNotificationHidden(
      dismissed,
      props.threadId,
      notification.id,
      props.createdAt,
      source.step,
      notification.detail,
    )
  ) {
    return null;
  }

  const replied = source.step === "reply" && notification.outcome === "completed";
  const canReplyInline = replied && props.threadId !== undefined;

  const sendToBot = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !props.threadId || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await readTasksWebClient(props.environmentId).bots.mention({
        agentId: TaskAgentId.make(source.agentId),
        threadId: props.threadId,
        messageId: newMessageId(),
        text: trimmed,
      });
      setReplyDraft("");
      setReplyOpen(false);
      dismissActionedCard(props.threadId, notification.id, props.createdAt, trimmed);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : gt("Couldn't send your reply. Try again."),
      );
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendToBot(replyDraft);
  };

  const openChat = (
    <InlineButton
      tone="muted"
      aria-label={gt("Open {name}'s chat", { name: source.name })}
      onClick={() => props.onOpenThread(source.botThreadId)}
    >
      {gt("Open chat")}
    </InlineButton>
  );
  const dismissButton = (
    <InlineButton
      tone="muted"
      aria-label={gt("Dismiss message")}
      onClick={() => dismissNotificationId(notification.id)}
    >
      <XIcon aria-hidden className="size-3.5" />
    </InlineButton>
  );
  const time = (
    <span className="shrink-0 font-mono text-3xs text-muted-foreground/80">
      {formatShortTimestamp(props.createdAt, props.timestampFormat)}
    </span>
  );
  if (source.step === "sent") {
    return (
      <div data-v2-item-type="notification" className="flex flex-col gap-1 px-0.5 py-1">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <BotFace environmentId={props.environmentId} agentId={source.agentId} size={16} />
          <span className="min-w-0 flex-1 truncate">
            {gt("You asked {name}", { name: source.name })}
          </span>
          {time}
          {dismissButton}
        </div>
        {notification.detail ? (
          <p className="ps-6 text-xs whitespace-pre-wrap break-words text-foreground">
            {notification.detail}
          </p>
        ) : null}
      </div>
    );
  }
  const actions = source.actions ?? [];
  return (
    <div
      data-v2-item-type="notification"
      className="flex flex-col gap-1.5 rounded-md border border-border/70 px-2.5 py-2"
    >
      <div className="flex min-w-0 items-center gap-2 text-xs">
        {source.step === "request" ? (
          <MessageCircleIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : replied ? (
          <BotFace environmentId={props.environmentId} agentId={source.agentId} size={20} />
        ) : (
          <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-destructive" />
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {replied
            ? notification.summary && notification.summary !== source.name
              ? `${source.name} · ${notification.summary}`
              : source.name
            : notification.summary}
        </span>
        {canReplyInline ? (
          <InlineButton
            tone="muted"
            aria-label={gt("Reply to {name}", { name: source.name })}
            onClick={() => setReplyOpen((open) => !open)}
          >
            {replyOpen ? gt("Cancel") : gt("Reply")}
          </InlineButton>
        ) : null}
        {openChat}
        {time}
        {dismissButton}
      </div>
      {notification.detail ? (
        replied ? (
          props.renderMarkdown(notification.detail)
        ) : (
          <p className="text-xs whitespace-pre-wrap break-words text-muted-foreground">
            {notification.detail}
          </p>
        )
      ) : null}
      {canReplyInline && actions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {actions.map((action) => (
            <Button
              key={action.label}
              type="button"
              size="xs"
              variant="outline"
              disabled={sending}
              onClick={() => void sendToBot(action.reply)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : null}
      {canReplyInline && replyOpen ? (
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5 pt-0.5">
          <Input
            size="compact"
            autoFocus
            disabled={sending}
            value={replyDraft}
            onChange={(event) => setReplyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setReplyOpen(false);
            }}
            placeholder={gt("Reply to {name}...", { name: source.name })}
          />
          <Button type="submit" size="xs" disabled={sending || replyDraft.trim().length === 0}>
            {sending ? gt("Sending...") : gt("Send")}
          </Button>
        </form>
      ) : null}
      {sendError !== null ? <p className="text-2xs text-destructive">{sendError}</p> : null}
    </div>
  );
}
