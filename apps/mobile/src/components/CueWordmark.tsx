import type { ColorValue } from "react-native";
import Svg, { Text as SvgText } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedText = withUniwind(SvgText);

export function CueWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 1.9;
  return (
    <Svg
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name stays English
      accessibilityLabel="Cue"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 38 20"
    >
      <ThemedText
        x={0}
        y={15}
        fontSize={19}
        fontWeight="700"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      >
        cue
      </ThemedText>
    </Svg>
  );
}
