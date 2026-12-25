import type { StudioThreadStatusKind } from "@t3tools/client-runtime/studio-threads";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export interface StudioStatusPillProps {
  readonly kind: StudioThreadStatusKind;
  /** How many threads share the status; without it the pill names the status alone. */
  readonly count?: number;
  readonly compact?: boolean;
}

type StatusSignal = "live" | "waiting" | "ready" | "needs-you" | "request" | "limited" | "failed";

const SIGNALS: Readonly<Record<StudioThreadStatusKind, StatusSignal>> = {
  approval: "needs-you",
  input: "needs-you",
  action: "needs-you",
  request: "request",
  preparing: "live",
  working: "live",
  waiting: "waiting",
  limited: "limited",
  failed: "failed",
  done: "ready",
};

const APPEARANCE: Readonly<
  Record<
    StatusSignal,
    {
      readonly icon: AppSymbolName;
      readonly tint: string;
      readonly surface: string;
      readonly text: string;
    }
  >
> = {
  live: {
    icon: "circle.fill",
    tint: "accent-adaptive-sky-600-400",
    surface: "bg-adaptive-sky-500-a12-a16",
    text: "text-adaptive-sky-700-300",
  },
  waiting: {
    icon: "circle",
    tint: "accent-foreground-muted",
    surface: "bg-subtle",
    text: "text-foreground-muted",
  },
  ready: {
    icon: "checkmark.circle.fill",
    tint: "accent-adaptive-emerald-600-400",
    surface: "bg-adaptive-emerald-500-a12-a16",
    text: "text-adaptive-emerald-700-300",
  },
  "needs-you": {
    icon: "circle.fill",
    tint: "accent-warning-foreground",
    surface: "bg-warning",
    text: "text-warning-foreground",
  },
  request: {
    icon: "circle.fill",
    tint: "accent-adaptive-violet-600-400",
    surface: "bg-adaptive-violet-500-a12-a16",
    text: "text-adaptive-violet-700-300",
  },
  limited: {
    icon: "exclamationmark.circle.fill",
    tint: "accent-warning-foreground",
    surface: "bg-warning",
    text: "text-warning-foreground",
  },
  failed: {
    icon: "exclamationmark.circle.fill",
    tint: "accent-danger-foreground",
    surface: "bg-danger",
    text: "text-danger-foreground",
  },
};

function useStudioStatusLabel({ kind, count }: StudioStatusPillProps): string {
  const gt = useGT();
  switch (SIGNALS[kind]) {
    case "live":
      return count === undefined
        ? gt({ context: "thread status, an agent is working" })`Live`
        : gt`${{ count }} live`;
    case "waiting":
      return count === undefined
        ? gt({ context: "thread status" })`Waiting`
        : gt`${{ count }} waiting`;
    case "ready":
      return count === undefined
        ? gt({ context: "thread status, finished with a result to read" })`Ready`
        : gt`${{ count }} ready`;
    case "needs-you":
    case "request":
      return count === undefined
        ? gt({ context: "thread status, waiting for the user" })`Needs you`
        : gt`${{ count }} needs you`;
    case "limited":
      return count === undefined
        ? gt({ context: "thread status, usage limit reached" })`Limited`
        : gt`${{ count }} limited`;
    case "failed":
      return count === undefined
        ? gt({ context: "thread status" })`Failed`
        : gt`${{ count }} failed`;
  }
}

/** The status mark alone. Decorative: its row says the status in words. */
export function StudioStatusGlyph({ kind, compact = false }: StudioStatusPillProps) {
  const { icon, tint } = APPEARANCE[SIGNALS[kind]];
  const dot = icon === "circle.fill" || icon === "circle";
  return (
    <View className="size-4 items-center justify-center">
      <SymbolView
        name={icon}
        size={dot ? (compact ? 7 : 9) : compact ? 12 : 14}
        tintColorClassName={tint}
        type="monochrome"
      />
    </View>
  );
}

export function StudioStatusPill(props: StudioStatusPillProps) {
  const label = useStudioStatusLabel(props);
  const { surface, text } = APPEARANCE[SIGNALS[props.kind]];
  return (
    <View
      className={cn(
        "shrink-0 self-center rounded-full",
        props.compact ? "px-2 py-0.5" : "px-2.5 py-1",
        surface,
      )}
    >
      <AppText
        numberOfLines={1}
        className={cn("font-t3-medium", props.compact ? "text-2xs" : "text-xs", text)}
      >
        {label}
      </AppText>
    </View>
  );
}
