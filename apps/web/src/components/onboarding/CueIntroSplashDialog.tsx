import {
  BotIcon,
  CompassIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  LayersIcon,
  MicIcon,
  RocketIcon,
  TerminalIcon,
} from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useEffect } from "react";

import { APP_BASE_NAME } from "../../branding";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  dismissCueIntroSplash,
  maybeAutoOpenCueIntroSplash,
  useCueIntroSplashStore,
} from "./cueIntroSplashStore";

const CUE_OPEN_SOURCE_URL = "https://heyparley.app/open-source/cue";

export function CueIntroSplashHost({ autoOpen = true }: { readonly autoOpen?: boolean }) {
  const open = useCueIntroSplashStore((state) => state.open);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads first-launch persistence once when the authenticated shell mounts
  useEffect(() => {
    if (!autoOpen) return;
    maybeAutoOpenCueIntroSplash();
  }, [autoOpen]);

  return <CueIntroSplashDialog open={open} onDismiss={dismissCueIntroSplash} />;
}

export function CueIntroSplashDialog({
  open,
  onDismiss,
}: {
  readonly open: boolean;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onDismiss();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-hidden">
        <DialogHeader>
          <div className="flex items-center gap-3.5">
            <img
              src="/apple-touch-icon.png"
              alt={APP_BASE_NAME}
              width={44}
              height={44}
              className="size-11 shrink-0 rounded-xl border border-border/60 shadow-xs"
            />
            <div className="min-w-0">
              <DialogTitle>
                <T>
                  Welcome to <Var>{APP_BASE_NAME}</Var>
                </T>
              </DialogTitle>
              <DialogDescription>
                <T>Mission control for coding agents, background bots, tasks, and local deploys.</T>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogPanel>
          <section className="rounded-xl border border-border/70 bg-muted/35 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <LayersIcon className="size-3.5" aria-hidden="true" />
              <T>What it does</T>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-foreground">
              <T>
                Run Claude Code, Codex, Cursor, OpenCode, Antigravity, Grok, and ACP agents side by
                side across your local repos and linked SSH or VPS machines, using the subscriptions
                you already pay for, with zero token markup.
              </T>
            </p>
          </section>

          <section>
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <TerminalIcon className="size-3.5" aria-hidden="true" />
              <T>How it works</T>
            </div>
            <ol className="grid gap-2.5 sm:grid-cols-3">
              <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  <T>1. Connect your CLIs</T>
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  <T>
                    A local Node server drives the agents already signed in on your Mac, Linux box,
                    or remote server.
                  </T>
                </p>
              </li>
              <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  <T>2. Isolate every job</T>
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Interactive threads and background bots work in separate git worktrees so
                    parallel tasks never collide.
                  </T>
                </p>
              </li>
              <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  <T>3. Review &amp; ship</T>
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Check diffs, preview web apps or mobile simulators, then merge and deploy
                    straight from the thread.
                  </T>
                </p>
              </li>
            </ol>
          </section>

          <section>
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <CompassIcon className="size-3.5" aria-hidden="true" />
              <T>How Cue is different</T>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
              <T>
                Cue is an unofficial open-source fork based on T3 Code, adding a persistent
                automation layer on top of upstream:
              </T>
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              <li className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3">
                <BotIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    <T>Live Multi-Thread Queue &amp; Bots</T>
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    <T>
                      Sorts threads across machines into Needs you, Working, and Recent, plus
                      scheduled Bots and Tasks.
                    </T>
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3">
                <RocketIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    <T>Serialized Merge &amp; Deploy</T>
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    <T>
                      Ask any thread to deploy: merges to main, builds in a clean temp worktree,
                      restarts apps safely, and tracks undeployed commits.
                    </T>
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3">
                <MicIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    <T>Live Voice Briefings</T>
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    <T>
                      Hear quick updates when threads finish and reply, merge, or deploy hands-free.
                    </T>
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3">
                <GitBranchIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    <T>Side-by-side &amp; Phone Ready</T>
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                    <T>
                      Uses isolated <code className="font-mono">~/.cue</code> state and works with
                      the official T3 Code mobile app while Cue&apos;s own phone app is built.
                    </T>
                  </p>
                </div>
              </li>
            </ul>
          </section>
        </DialogPanel>

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Button
              size="sm"
              variant="ghost"
              render={<a href={CUE_OPEN_SOURCE_URL} target="_blank" rel="noreferrer noopener" />}
            >
              <T>Read overview</T>
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <DialogAction onClick={onDismiss} aria-label={gt("Get started with Cue")}>
            <T>Get started</T>
          </DialogAction>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
