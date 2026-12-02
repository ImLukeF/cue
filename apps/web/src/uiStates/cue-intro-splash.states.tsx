import { it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { CueIntroSplashDialog } from "../components/onboarding/CueIntroSplashDialog";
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

const states: ReadonlyArray<UiState> = [
  {
    name: "first-launch-intro",
    render: () => (
      <div className="w-[720px] p-4">
        <div data-popup-copy="" />
        <CueIntroSplashDialog open onDismiss={() => undefined} />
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
  },
];

it("cue-intro-splash", async () => {
  await page.viewport(1080, 960);
  await captureUiStateSheet("cue-intro-splash", [{ title: "Cue intro splash", states }], {
    cellWidth: 740,
  });
});
