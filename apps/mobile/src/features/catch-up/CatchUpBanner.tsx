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
    <View className="px-4 pb-2 pt-0.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt(
          "{count, plural, one {Catch up on # thread} other {Catch up on # threads}}",
          { count: props.summary.total },
        )}
        onPress={props.onPress}
        className="flex-row items-center justify-between gap-2.5 rounded-2xl bg-card-alt px-3.5 py-2.5 active:opacity-80"
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          <SymbolView
            name="bolt.circle"
            size={18}
            weight="medium"
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
          <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
            <Text className="shrink-0 font-t3-medium text-sm text-foreground">
              {gt("Catch Up")}
            </Text>
            {subtitleParts.length > 0 ? (
              <Text
                className="min-w-0 flex-1 font-sans text-xs text-foreground-muted"
                numberOfLines={1}
              >
                {subtitleParts.join(" · ")}
              </Text>
            ) : null}
          </View>
        </View>
        <View className="min-w-[26px] items-center justify-center rounded-full bg-primary px-2 py-0.5">
          <SystemText
            className="text-xs font-semibold text-primary-foreground"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {props.summary.total}
          </SystemText>
        </View>
      </Pressable>
    </View>
  );
}
