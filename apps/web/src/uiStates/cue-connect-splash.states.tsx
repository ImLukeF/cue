import { it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const mockAuth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  cloudEnabled: true,
}));

vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isLoaded: mockAuth.isLoaded, isSignedIn: mockAuth.isSignedIn }),
}));

vi.mock("~/cloud/publicConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/cloud/publicConfig")>()),
  hasCloudPublicConfig: () => mockAuth.cloudEnabled,
}));

vi.mock("../localEnvironment", () => ({
  isLocalEnvironmentDisabled: () => false,
}));

vi.mock("../state/environments", () => ({
  useRelayEnvironmentDiscovery: () => ({ environments: new Map() }),
}));

vi.mock("../components/clerk/clerkLoadFailure", () => ({
  useClerkLoadFailed: () => false,
  retryClerkLoad: () => undefined,
}));

vi.mock("../components/clerk/useT3ConnectAuthPrompt", () => ({
  useT3ConnectAuthPrompt: () => ({ openAuthPrompt: () => undefined }),
}));

vi.mock("../components/cloud/CloudEnvironmentConnectList", () => ({
  CloudEnvironmentConnectRows: ({ empty }: { empty?: React.ReactNode }) => <div>{empty}</div>,
}));

import { CueConnectSplashDialog } from "../components/cloud/CueConnectSplashDialog";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { SidebarProvider } from "../components/ui/sidebar";
import { captureUiStateSheet, type UiState } from "./uiStateSheet";

async function copyPopup(popup: HTMLElement, cell: HTMLElement): Promise<void> {
  await Promise.all(
    [...popup.getAnimations({ subtree: true })].map((animation) =>
      animation.finished.catch(() => undefined),
    ),
  );
  const copy = popup.cloneNode(true) as HTMLElement;
  for (const property of ["position", "top", "bottom", "left", "right"]) {
    copy.style.removeProperty(property);
  }
  cell.querySelector("[data-popup-copy]")!.append(copy);
}

function makeDialogState(name: string, isSignedIn: boolean): UiState {
  return {
    name,
    render: () => (
      <div className="w-[720px] p-4">
        <div data-popup-copy="" />
        <CueConnectSplashDialog
          open
          isSignedIn={isSignedIn}
          onDismiss={() => undefined}
          onSignIn={() => undefined}
          onOpenSettings={() => undefined}
        />
      </div>
    ),
    setup: () => () => undefined,
    settle: async (cell) => {
      const popup = await vi.waitFor(() => {
        const found = [
          ...document.querySelectorAll<HTMLElement>('[data-slot="dialog-popup"]'),
        ].find((el) => !el.closest("[data-ui-states-sheet]"));
        if (!found) throw new Error("The dialog is not open");
        return found;
      });
      await copyPopup(popup, cell);
    },
  };
}

function makeHostedState(name: string, isSignedIn: boolean): UiState {
  return {
    name,
    render: () => (
      <div className="h-[820px] w-[900px] overflow-hidden rounded-xl border border-border">
        <SidebarProvider className="h-full min-h-0">
          <HostedEmptyState />
        </SidebarProvider>
      </div>
    ),
    setup: () => {
      mockAuth.cloudEnabled = true;
      mockAuth.isSignedIn = isSignedIn;
      return () => undefined;
    },
  };
}

it("cue-connect-splash", async () => {
  await page.viewport(1100, 2400);
  await captureUiStateSheet(
    "cue-connect-splash",
    [
      {
        title: "In-app Cue Connect splash dialog",
        states: [
          makeDialogState("dialog-signed-out", false),
          makeDialogState("dialog-signed-in", true),
        ],
      },
      {
        title: "Hosted web splash (cue.heyparley.app)",
        states: [
          makeHostedState("hosted-signed-out", false),
          makeHostedState("hosted-signed-in", true),
        ],
      },
    ],
    { cellWidth: 940 },
  );
});
