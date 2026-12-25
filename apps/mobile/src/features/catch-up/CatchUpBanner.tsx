import { part, plural, useGT } from "gt-react-native";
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
      gt`${plural(
        { count: props.summary.needsInputCount },
        {
          one: part`${{ count: props.summary.needsInputCount }} needs input`,
          other: part`${{ count: props.summary.needsInputCount }} need input`,
        },
      )}`,
    );
  }
  if (props.summary.finishedCount > 0) {
    subtitleParts.push(
      gt`${plural(
        { count: props.summary.finishedCount },
        {
          one: part`${{ count: props.summary.finishedCount }} finished`,
          other: part`${{ count: props.summary.finishedCount }} finished`,
        },
      )}`,
    );
  }

  return (
    <View className="px-4 pb-2 pt-0.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count: props.summary.total },
          {
            one: part`Catch up on ${{ count: props.summary.total }} thread`,
            other: part`Catch up on ${{ count: props.summary.total }} threads`,
          },
        )}`}
        onPress={props.onPress}
        className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3.5 py-2.5 active:opacity-80"
      >
        <View className="min-w-0 flex-1 flex-row items-center gap-3">
          <View className="h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15">
            <SymbolView
              name="bolt.circle"
              size={18}
              weight="medium"
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              className="font-t3-medium text-sm leading-tight text-foreground"
              numberOfLines={1}
            >
              {gt`Catch Up`}
            </Text>
            {subtitleParts.length > 0 ? (
              <Text
                className="font-sans text-xs leading-tight text-foreground-muted"
                numberOfLines={1}
              >
                {subtitleParts.join(" · ")}
              </Text>
            ) : null}
          </View>
        </View>
        <View className="min-w-[26px] shrink-0 items-center justify-center rounded-full bg-primary px-2.5 py-0.5">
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
