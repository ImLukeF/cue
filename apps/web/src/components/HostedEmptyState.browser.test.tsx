import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SidebarProvider } from "./ui/sidebar";

const state = vi.hoisted(() => ({
  cloudEnabled: true,
  localEnvironmentOff: false,
  isLoaded: true,
  isSignedIn: false,
  loadFailed: false,
  openAuthPrompt: vi.fn(),
  retryClerkLoad: vi.fn(),
}));

vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isLoaded: state.isLoaded, isSignedIn: state.isSignedIn }),
}));

vi.mock("~/cloud/publicConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/cloud/publicConfig")>()),
  hasCloudPublicConfig: () => state.cloudEnabled,
}));

vi.mock("../localEnvironment", () => ({
  isLocalEnvironmentDisabled: () => state.localEnvironmentOff,
}));

vi.mock("../state/environments", () => ({
  useRelayEnvironmentDiscovery: () => ({ environments: new Map() }),
}));

vi.mock("./clerk/clerkLoadFailure", () => ({
  useClerkLoadFailed: () => state.loadFailed,
  retryClerkLoad: () => state.retryClerkLoad(),
}));

vi.mock("./clerk/useT3ConnectAuthPrompt", () => ({
  useT3ConnectAuthPrompt: () => ({ openAuthPrompt: () => state.openAuthPrompt() }),
}));

vi.mock("./cloud/CloudEnvironmentConnectList", () => ({
  CloudEnvironmentConnectRows: ({ empty }: { empty?: React.ReactNode }) => (
    <div data-testid="connect-rows">{empty}</div>
  ),
}));

import { HostedEmptyState } from "./HostedEmptyState";

function resetHostedState(): Disposable {
  const applyDefaults = () => {
    state.cloudEnabled = true;
    state.localEnvironmentOff = false;
    state.isLoaded = true;
    state.isSignedIn = false;
    state.loadFailed = false;
    state.openAuthPrompt.mockReset();
    state.retryClerkLoad.mockReset();
  };
  applyDefaults();
  return {
    [Symbol.dispose]() {
      applyDefaults();
    },
  };
}

describe("HostedEmptyState", () => {
  it("renders the Cue Connect splash screen when signed out", async () => {
    using _reset = resetHostedState();
    await page.viewport(1280, 960);
    await using screen = await render(
      <SidebarProvider>
        <HostedEmptyState />
      </SidebarProvider>,
    );

    await expect.element(page.getByRole("heading", { name: "Cue Connect" })).toBeVisible();
    await expect.element(page.getByText("Remote access, zero setup")).toBeVisible();
    await expect.element(page.getByText("Push alerts when agents need you")).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Download for Mac" })).toBeVisible();

    await page.getByRole("button", { name: "Sign in to Cue Connect" }).click();
    expect(state.openAuthPrompt).toHaveBeenCalledTimes(1);
    void screen;
  });

  it("shows waiting state and computer discovery once signed in", async () => {
    using _reset = resetHostedState();
    state.isSignedIn = true;
    await page.viewport(1280, 960);
    await using screen = await render(
      <SidebarProvider>
        <HostedEmptyState />
      </SidebarProvider>,
    );

    await expect.element(page.getByText("Signed in to Cue Connect")).toBeVisible();
    await expect.element(page.getByText("Waiting for your computer…")).toBeVisible();
    void screen;
  });

  it("renders local pairing fallback when Cue Connect is disabled", async () => {
    using _reset = resetHostedState();
    state.cloudEnabled = false;
    await page.viewport(1280, 960);
    await using screen = await render(
      <SidebarProvider>
        <HostedEmptyState />
      </SidebarProvider>,
    );

    await expect.element(page.getByRole("link", { name: "Add pairing link" })).toBeVisible();
    await expect.element(page.getByText("Remote access, zero setup")).not.toBeInTheDocument();
    void screen;
  });
});
