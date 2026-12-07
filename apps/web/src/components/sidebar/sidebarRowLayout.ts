import * as SharedRowLayout from "@t3tools/client-runtime/thread-row-layout";
import type {
  SidebarRowLayout,
  SidebarRowToken,
  StoredSidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";

import { productSurface } from "../../product/productFlags";

export * from "@t3tools/client-runtime/thread-row-layout";

/** Cue's detailed card: two lines, with the thread's badges beside its title. */
const CUE_DEFAULT_STORED_LAYOUT = {
  top: ["projectIcon", "projectName", "environment:wide", "spacer", "time"],
  middle: ["title", "terminals", "subagents", "pullRequest", "issues", "agents"],
  bottom: [],
  hidden: ["branch:wide"],
} satisfies Parameters<typeof SharedRowLayout.resolveSidebarRowLayout>[1];

/** Follows Cue's sidebar, not `sidebarThreadRow`: Cue ships upstream's card with that surface off. */
export const isCueSidebarCard = () => productSurface("sidebarProjects") === "cue";

const productDefaults = () => (isCueSidebarCard() ? CUE_DEFAULT_STORED_LAYOUT : undefined);

// These shadow the shared exports, so the sidebar and Settings agree on this product's default.
export const resolveSidebarRowLayout = (stored: StoredSidebarRowLayout) =>
  SharedRowLayout.resolveSidebarRowLayout(stored, productDefaults());

export const isDefaultSidebarRowLayout = (layout: SidebarRowLayout) =>
  SharedRowLayout.isDefaultSidebarRowLayout(layout, productDefaults());

export const storedSidebarRowLayout = (layout: SidebarRowLayout) =>
  SharedRowLayout.storedSidebarRowLayout(layout, productDefaults());

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short branch
 * keeps its full width beside a long project name. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "branch":
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
