import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { CueConnectSplashDialog } from "./CueConnectSplashDialog";

describe("CueConnectSplashDialog", () => {
  it("shows Cue Connect features and triggers sign-in when signed out", async () => {
    const onDismiss = vi.fn();
    const onSignIn = vi.fn();
    await page.viewport(1280, 900);
    await using screen = await render(
      <CueConnectSplashDialog open onDismiss={onDismiss} onSignIn={onSignIn} />,
    );

    await expect.element(page.getByText("Cue Connect")).toBeVisible();
    await expect.element(page.getByText("Remote access, zero setup")).toBeVisible();
    await expect.element(page.getByText("Push alerts when agents need you")).toBeVisible();
    await expect.element(page.getByText("Multi-machine sync & fallback")).toBeVisible();
    await expect.element(page.getByText("Offline webhooks & device approval")).toBeVisible();
    await expect.element(page.getByText("Local first:")).toBeVisible();

    await page.getByRole("button", { name: "Sign in to Cue Connect" }).click();
    expect(onSignIn).toHaveBeenCalledTimes(1);

    await page.getByRole("button", { name: "Not now" }).click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    void screen;
  });

  it("offers Sharing & access management when already signed in", async () => {
    const onOpenSettings = vi.fn();
    await page.viewport(1280, 900);
    await using screen = await render(
      <CueConnectSplashDialog
        open
        isSignedIn
        onDismiss={() => undefined}
        onSignIn={() => undefined}
        onOpenSettings={onOpenSettings}
      />,
    );

    await expect.element(page.getByRole("button", { name: "Manage Cue Connect" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Sign in to Cue Connect" }))
      .not.toBeInTheDocument();

    await page.getByRole("button", { name: "Manage Cue Connect" }).click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    void screen;
  });

  it("shows Retry sign-in when Clerk failed to load", async () => {
    const onRetrySignIn = vi.fn();
    await page.viewport(1280, 900);
    await using screen = await render(
      <CueConnectSplashDialog
        open
        loadFailed
        onDismiss={() => undefined}
        onSignIn={() => undefined}
        onRetrySignIn={onRetrySignIn}
      />,
    );

    await page.getByRole("button", { name: "Retry sign-in" }).click();
    expect(onRetrySignIn).toHaveBeenCalledTimes(1);
    void screen;
  });
});
