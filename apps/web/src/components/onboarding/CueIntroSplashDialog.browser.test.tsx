import "~/index.css";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { CueIntroSplashHost } from "./CueIntroSplashDialog";
import {
  CUE_INTRO_SPLASH_STORAGE_KEY,
  openCueIntroSplash,
  useCueIntroSplashStore,
} from "./cueIntroSplashStore";

function resetSplashState(): Disposable {
  window.localStorage.removeItem(CUE_INTRO_SPLASH_STORAGE_KEY);
  useCueIntroSplashStore.setState({ open: false, autoOpened: false });
  return {
    [Symbol.dispose]() {
      window.localStorage.removeItem(CUE_INTRO_SPLASH_STORAGE_KEY);
      useCueIntroSplashStore.setState({ open: false, autoOpened: false });
    },
  };
}

describe("CueIntroSplashHost", () => {
  it("opens on first launch, persists dismissal, and stays closed on reload", async () => {
    using _reset = resetSplashState();
    await page.viewport(1280, 900);
    await using first = await render(<CueIntroSplashHost />);

    await expect.element(page.getByText("Welcome to Cue")).toBeVisible();
    await expect.element(page.getByText("What it does")).toBeVisible();
    await expect.element(page.getByText("How it works")).toBeVisible();
    await expect.element(page.getByText("How Cue is different")).toBeVisible();

    const button = page.getByRole("button", { name: "Get started with Cue" });
    await expect.element(button).toBeVisible();
    await button.click();
    await expect.element(page.getByText("Welcome to Cue")).not.toBeInTheDocument();
    expect(window.localStorage.getItem(CUE_INTRO_SPLASH_STORAGE_KEY)).not.toBeNull();
    await first.unmount();

    // Simulate a subsequent launch after dismissal.
    useCueIntroSplashStore.setState({ open: false, autoOpened: false });
    await using second = await render(<CueIntroSplashHost />);
    await expect.element(page.getByText("Welcome to Cue")).not.toBeInTheDocument();

    // Can still be reopened explicitly from Settings or the Command Palette.
    openCueIntroSplash();
    await expect.element(page.getByText("Welcome to Cue")).toBeVisible();
    void second;
  });
});
