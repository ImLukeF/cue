import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, PanelRightOpenIcon, XIcon } from "lucide-react";
import { useMemo } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Dialog, DialogPopup } from "../ui/dialog";
import { closeSubagentPeek, useSubagentPeekTarget } from "./subagentPeekStore";

const noop = () => {};

/**
 * Lightweight floating peek overlay for inspecting a running or recent subagent
 * without leaving the active parent thread or closing the Monitor HUD.
 */
export function SubagentPeekHost() {
  const target = useSubagentPeekTarget();
  const gt = useGT();
  const navigate = useNavigate();

  const threadRef = useMemo(
    () => (target ? scopeThreadRef(target.environmentId, target.threadId) : null),
    [target],
  );
  const shell = useQuietThreadShell(threadRef);

  const embeddedParent = useMemo<SideChatParentPanel | null>(() => {
    if (!target || !threadRef) return null;
    return {
      hostRef: target.parentRef ?? threadRef,
      openToolDiff: noop,
      runShellCommand: noop,
    };
  }, [target, threadRef]);

  if (!target || !threadRef || !embeddedParent) return null;

  const displayTitle = formatSubagentDisplayTitle(shell?.title ?? target.title ?? gt`Subagent`);
  const canPinToRightPanel =
    target.parentRef !== undefined &&
    target.parentRef.environmentId === target.environmentId &&
    target.parentRef.threadId !== target.threadId;

  const handleOpenFullThread = () => {
    const { environmentId, threadId } = target;
    closeSubagentPeek();
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
    });
  };

  const handlePinTab = () => {
    if (!target.parentRef) return;
    useRightPanelStore.getState().openThread(target.parentRef, target.threadId);
    closeSubagentPeek();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeSubagentPeek();
      }}
    >
      <DialogPopup
        showCloseButton={false}
        className="flex h-[min(84vh,820px)] max-w-3xl flex-col overflow-hidden p-0"
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card/80 px-3">
          <span className="size-2 shrink-0 rounded-full bg-info" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{displayTitle}</p>
          </div>
          {canPinToRightPanel ? (
            <Button size="xs" variant="ghost" onClick={handlePinTab}>
              <PanelRightOpenIcon />
              <T>Keep as tab</T>
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={handleOpenFullThread}>
            <T>Open full thread</T>
            <ArrowUpRightIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Close subagent peek`}
            onClick={closeSubagentPeek}
          >
            <XIcon />
          </Button>
        </div>

        <div
          data-side-chat-pane={target.threadId}
          data-testid="subagent-peek-pane"
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
        >
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                key={`${target.environmentId}:${target.threadId}`}
                environmentId={target.environmentId}
                threadId={target.threadId}
                routeKind="server"
                embedded={embeddedParent}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
