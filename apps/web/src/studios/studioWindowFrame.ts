import * as Schema from "effect/Schema";

import type { BrowserViewportResizeDirection } from "../browser/browserViewportLayout";

export const StudioWindowFrame = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type StudioWindowFrame = typeof StudioWindowFrame.Type;

const MIN_SIZE = { width: 360, height: 280 };

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));

/** The frame a drag leaves, kept inside `container`. A null direction moves it whole. */
export function dragStudioWindowFrame(input: {
  readonly start: StudioWindowFrame;
  readonly direction: BrowserViewportResizeDirection | null;
  readonly delta: { readonly x: number; readonly y: number };
  readonly container: { readonly width: number; readonly height: number };
}): StudioWindowFrame {
  const { start, direction, delta, container } = input;
  if (direction === null) {
    return {
      ...start,
      x: clamp(start.x + delta.x, 0, container.width - start.width),
      y: clamp(start.y + delta.y, 0, container.height - start.height),
    };
  }
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  // The edge opposite the handle stays where it is.
  const x = direction.includes("west")
    ? clamp(start.x + delta.x, 0, right - MIN_SIZE.width)
    : start.x;
  const y = direction.includes("north")
    ? clamp(start.y + delta.y, 0, bottom - MIN_SIZE.height)
    : start.y;
  return {
    x,
    y,
    width: direction.includes("east")
      ? clamp(start.width + delta.x, MIN_SIZE.width, container.width - x)
      : right - x,
    height: direction.includes("south")
      ? clamp(start.height + delta.y, MIN_SIZE.height, container.height - y)
      : bottom - y,
  };
}
