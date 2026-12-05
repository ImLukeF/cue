import { useAuth } from "@clerk/react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { LogInIcon, RotateCwIcon, Settings2Icon } from "lucide-react";

import { APP_BASE_NAME } from "../../branding";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { retryClerkLoad, useClerkLoadFailed } from "../clerk/clerkLoadFailure";
import { useT3ConnectAuthPrompt } from "../clerk/useT3ConnectAuthPrompt";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { CueConnectFeatureGrid, CueConnectPrivacyNote } from "./CueConnectFeatureGrid";
import { closeCueConnectSplash, useCueConnectSplashStore } from "./cueConnectSplashStore";

export function CueConnectSplashHost() {
  const open = useCueConnectSplashStore((state) => state.open);
  if (!open || !hasCloudPublicConfig()) return null;
  return <ConfiguredCueConnectSplashHost />;
}

function ConfiguredCueConnectSplashHost() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const loadFailed = useClerkLoadFailed();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const navigate = useNavigate();

  return (
    <CueConnectSplashDialog
      open
      isAuthLoaded={isLoaded}
      isSignedIn={isSignedIn === true}
      loadFailed={loadFailed}
      onDismiss={closeCueConnectSplash}
      onRetrySignIn={retryClerkLoad}
      onSignIn={() => {
        closeCueConnectSplash();
        openAuthPrompt();
      }}
      onOpenSettings={() => {
        closeCueConnectSplash();
        void navigate({ to: "/settings/access" });
      }}
    />
  );
}

export function CueConnectSplashDialog({
  open,
  isAuthLoaded = true,
  isSignedIn = false,
  loadFailed = false,
  onDismiss,
  onSignIn,
  onRetrySignIn,
  onOpenSettings,
}: {
  readonly open: boolean;
  readonly isAuthLoaded?: boolean;
  readonly isSignedIn?: boolean;
  readonly loadFailed?: boolean;
  readonly onDismiss: () => void;
  readonly onSignIn: () => void;
  readonly onRetrySignIn?: () => void;
  readonly onOpenSettings?: () => void;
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
          <div className="flex items-center gap-3.5 pr-8">
            <img
              src="/apple-touch-icon.png"
              alt={APP_BASE_NAME}
              width={44}
              height={44}
              className="size-11 shrink-0 rounded-xl border border-border/60 shadow-xs"
            />
            <div className="min-w-0">
              <DialogTitle>
                <T>Cue Connect</T>
              </DialogTitle>
              <DialogDescription>
                <T>Control your local coding agents from anywhere, without managing tunnels.</T>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-3">
            <CueConnectFeatureGrid />
            <CueConnectPrivacyNote />
          </div>
        </DialogPanel>

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            {onOpenSettings ? (
              <Button size="sm" variant="ghost" onClick={onOpenSettings}>
                <Settings2Icon className="size-3.5" aria-hidden="true" />
                <T>Sharing &amp; access</T>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              {isSignedIn ? <T context="verb, closes a dialog">Close</T> : <T>Not now</T>}
            </Button>
            {isSignedIn ? (
              onOpenSettings ? (
                <Button size="sm" onClick={onOpenSettings}>
                  <T>Manage Cue Connect</T>
                </Button>
              ) : null
            ) : loadFailed ? (
              <Button size="sm" onClick={onRetrySignIn ?? onSignIn}>
                <RotateCwIcon className="size-3.5" aria-hidden="true" />
                <T>Retry sign-in</T>
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!isAuthLoaded}
                onClick={onSignIn}
                aria-label={gt("Sign in to Cue Connect")}
              >
                <LogInIcon className="size-3.5" aria-hidden="true" />
                <T>Sign in to Cue Connect</T>
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
