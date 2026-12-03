import { useGT } from "gt-react-native";
import { Pressable, Text as SystemText, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { CatchUpSummary } from "./catchUpModel";

export function CatchUpBanner(props: {
  readonly summary: CatchUpSummary;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  if (props.summary.total === 0) return null;

  const subtitleParts: string[] = [];
  if (props.summary.needsInputCount > 0) {
    subtitleParts.push(
      gt("{count, plural, one {# needs input} other {# need input}}", {
        count: props.summary.needsInputCount,
      }),
    );
  }
  if (props.summary.finishedCount > 0) {
    subtitleParts.push(
      gt("{count, plural, one {# finished} other {# finished}}", {
        count: props.summary.finishedCount,
      }),
    );
  }

  return (
    <View className="px-4 pb-2 pt-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt(
          "{count, plural, one {Catch up on # thread} other {Catch up on # threads}}",
          { count: props.summary.total },
        )}
        onPress={props.onPress}
        className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card-alt px-3.5 py-3 active:opacity-80"
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-3">
          <View className="size-9 items-center justify-center rounded-xl bg-primary">
            <SystemText
              className="text-sm font-bold text-primary-foreground"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {props.summary.total}
            </SystemText>
          </View>
          <View className="min-w-0 flex-1">
            <Text className="font-t3-bold text-sm text-foreground">{gt("Catch Up")}</Text>
            <Text className="font-sans text-xs text-foreground-muted" numberOfLines={1}>
              {subtitleParts.join(" · ")}
            </Text>
          </View>
        </View>
        <SymbolView
          name="chevron.right"
          size={14}
          weight="semibold"
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}
