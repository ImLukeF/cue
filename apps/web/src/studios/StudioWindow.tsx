import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";

import type { BrowserViewportResizeDirection } from "~/browser/browserViewportLayout";
import SideThreadPane, { SubagentPaneHeader } from "~/components/chat/SideThreadPane";
import { RESIZE_HANDLES } from "~/components/preview/previewMiniPlayerLayout";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { threadSurface } from "~/rightPanelStore";
import { readThreadShell } from "~/state/entities";
import { readEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { StudioContextPanel } from "./StudioContextPanel";
import { StudioThreadsPanel } from "./StudioThreadsPanel";
import { closeStudioWindow, openStudioWindow, type StudioWindowView } from "./studioWindowStore";
import { dragStudioWindowFrame, StudioWindowFrame } from "./studioWindowFrame";

const FRAME_STORAGE_KEY = "cue:studio-window-frame";
const SavedFrame = Schema.NullOr(StudioWindowFrame);

interface Drag {
  readonly pointerId: number;
  readonly pointer: { readonly x: number; readonly y: number };
  readonly start: StudioWindowFrame;
  readonly container: { readonly width: number; readonly height: number };
  readonly direction: BrowserViewportResizeDirection | null;
}

/** A Studio's thread, thread list or context in a window over the chat it was opened from. */
export function StudioWindow({
  studio,
  parentPanel,
  view,
  fill,
}: {
  readonly studio: EnvironmentProject;
  readonly parentPanel: SideChatParentPanel;
  readonly view: StudioWindowView;
  /** Covers the chat below its header, on screens with no room for a window. */
  readonly fill: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const deleteThread = useAtomCommand(threadEnvironment.delete, "side chat delete");
  const windowRef = useRef<HTMLElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [savedFrame, setSavedFrame] = useLocalStorage(FRAME_STORAGE_KEY, null, SavedFrame);
  const [draggedFrame, setDraggedFrame] = useState<StudioWindowFrame | null>(null);
  const frame = fill ? null : (draggedFrame ?? savedFrame);
  const { hostRef } = parentPanel;
  const isMainChat = studio.studioMainThreadId === hostRef.threadId;

  const close = () => {
    closeStudioWindow(hostRef);
    if (view.kind !== "thread") return;
    const shell = readThreadShell(scopeThreadRef(hostRef.environmentId, view.threadId));
    if (
      shell?.lineage.sideChat === true &&
      readEnvironmentScope(hostRef.environmentId, AuthOrchestrationOperateScope)
    ) {
      // The server keeps a side chat with a run or message.
      void deleteThread({
        environmentId: hostRef.environmentId,
        input: { threadId: view.threadId, onlyIfUnused: true },
      });
    }
  };
  const openFullScreen = (threadId: ThreadId) => {
    closeStudioWindow(hostRef);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(hostRef.environmentId, threadId)),
    });
  };

  const startDrag = (
    event: ReactPointerEvent<HTMLElement>,
    direction: BrowserViewportResizeDirection | null,
  ) => {
    const element = windowRef.current;
    const container = element?.offsetParent;
    if (fill || event.button !== 0 || !element || !container) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      pointer: { x: event.clientX, y: event.clientY },
      start: {
        x: element.offsetLeft,
        y: element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
      },
      container: { width: container.clientWidth, height: container.clientHeight },
      direction,
    };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    setDraggedFrame(
      dragStudioWindowFrame({
        ...drag,
        delta: { x: event.clientX - drag.pointer.x, y: event.clientY - drag.pointer.y },
      }),
    );
  };
  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (draggedFrame) setSavedFrame(draggedFrame);
    setDraggedFrame(null);
  };

  return (
    <section
      ref={windowRef}
      aria-label={gt`Studio window`}
      data-testid="studio-window"
      className={cn(
        "absolute z-30 flex flex-col bg-background",
        fill
          ? "inset-x-0 top-(--workspace-topbar-height) bottom-0 border-t border-border/60"
          : "rounded-xl border border-border shadow-2xl [&_[data-side-thread-header]]:cursor-move [&_[data-side-thread-header]]:touch-none",
        !fill &&
          frame === null &&
          "inset-x-0 top-16 bottom-6 mx-auto w-[min(46rem,calc(100%-3rem))]",
      )}
      style={
        frame === null
          ? undefined
          : {
              // The chat can be smaller now than when the frame was saved.
              width: `min(${frame.width}px, 100%)`,
              height: `min(${frame.height}px, 100%)`,
              left: `clamp(0px, ${frame.x}px, 100% - ${frame.width}px)`,
              top: `clamp(0px, ${frame.y}px, 100% - ${frame.height}px)`,
            }
      }
      onPointerDown={(event) => {
        const target = event.target as Element;
        if (target.closest("[data-side-thread-header]") && !target.closest("button")) {
          startDrag(event, null);
        }
      }}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        {view.kind === "thread" ? (
          <SideThreadPane
            key={view.threadId}
            inStudioWindow
            parentRef={hostRef}
            surface={threadSurface(view.threadId)}
            parentPanel={parentPanel}
            onClose={close}
            onBackToSubagents={
              isMainChat ? () => openStudioWindow(hostRef, { kind: "threads" }) : undefined
            }
            onOpenInMainView={() => openFullScreen(view.threadId)}
          />
        ) : (
          <>
            <SubagentPaneHeader
              title={view.kind === "threads" ? gt`Threads` : gt`Context`}
              onClose={close}
            />
            <div className="min-h-0 flex-1">
              {view.kind === "threads" ? (
                <StudioThreadsPanel
                  threadRef={hostRef}
                  environmentId={studio.environmentId}
                  projectId={studio.id}
                />
              ) : (
                <StudioContextPanel
                  threadRef={hostRef}
                  environmentId={studio.environmentId}
                  projectId={studio.id}
                />
              )}
            </div>
          </>
        )}
      </div>
      {fill
        ? null
        : RESIZE_HANDLES.map(({ direction, className }) => (
            <div
              key={direction}
              aria-hidden
              className={cn("absolute touch-none", className)}
              onPointerDown={(event) => {
                event.stopPropagation();
                startDrag(event, direction);
              }}
            />
          ))}
    </section>
  );
}
