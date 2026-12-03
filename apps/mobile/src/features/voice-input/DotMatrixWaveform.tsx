import { memo, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { cn } from "../../lib/cn";
import { computeDotMatrixCellIntensity } from "./dotMatrixWaveformMath";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

const DOT_MATRIX_ROWS = 5;
const DOT_MATRIX_COMPACT_ROWS = 3;
const DOT_MATRIX_FULL_HEIGHT = 32;
const DOT_MATRIX_COMPACT_HEIGHT = 14;
const DOT_MATRIX_COLUMN_STEP = 6;
const DOT_MATRIX_COMPACT_COLUMNS = 7;

const DOT_TIMING = {
  duration: 90,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.System,
} as const;

const DotMatrixCell = memo(function DotMatrixCell(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly sampleIndex: number;
  readonly rowIndex: number;
  readonly rowCount: number;
  readonly columnIndex: number;
  readonly columnCount: number;
  readonly dotSize: number;
  readonly dotClassName?: string;
}) {
  const { audioLevels, sampleIndex, rowIndex, rowCount, columnIndex, columnCount, dotSize } = props;
  const animatedStyle = useAnimatedStyle(() => {
    const level = audioLevels.value[sampleIndex] ?? 0;
    const intensity = computeDotMatrixCellIntensity(
      level,
      rowIndex,
      rowCount,
      columnIndex,
      columnCount,
    );
    const scale = 0.72 + intensity * 0.34;
    return {
      opacity: withTiming(intensity, DOT_TIMING),
      transform: [{ scale: withTiming(scale, DOT_TIMING) }],
    };
  });

  return (
    <Animated.View
      className={cn("rounded-full bg-foreground", props.dotClassName)}
      style={[{ width: dotSize, height: dotSize }, animatedStyle]}
    />
  );
});

const DotMatrixColumn = memo(function DotMatrixColumn(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly sampleIndex: number;
  readonly rowCount: number;
  readonly columnIndex: number;
  readonly columnCount: number;
  readonly dotSize: number;
  readonly rowGap: number;
  readonly dotClassName?: string;
}) {
  return (
    <View className="items-center justify-center" style={{ gap: props.rowGap }}>
      {Array.from({ length: props.rowCount }, (_, rowIndex) => (
        <DotMatrixCell
          key={rowIndex}
          audioLevels={props.audioLevels}
          sampleIndex={props.sampleIndex}
          rowIndex={rowIndex}
          rowCount={props.rowCount}
          columnIndex={props.columnIndex}
          columnCount={props.columnCount}
          dotSize={props.dotSize}
          dotClassName={props.dotClassName}
        />
      ))}
    </View>
  );
});

export const DotMatrixVoiceWaveform = memo(function DotMatrixVoiceWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly height?: number;
  readonly dotClassName?: string;
}) {
  const [columnCount, setColumnCount] = useState(0);
  const height = props.height ?? DOT_MATRIX_FULL_HEIGHT;
  const handleLayout = (event: LayoutChangeEvent) => {
    setColumnCount(
      Math.max(
        5,
        Math.min(
          VOICE_WAVEFORM_SAMPLE_COUNT,
          Math.floor(event.nativeEvent.layout.width / DOT_MATRIX_COLUMN_STEP),
        ),
      ),
    );
  };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="min-w-0 flex-1 flex-row items-center justify-between overflow-hidden"
      style={{ height }}
      onLayout={handleLayout}
    >
      {Array.from({ length: columnCount }, (_, columnIndex) => (
        <DotMatrixColumn
          key={columnIndex}
          audioLevels={props.audioLevels}
          sampleIndex={Math.max(0, VOICE_WAVEFORM_SAMPLE_COUNT - columnCount + columnIndex)}
          rowCount={DOT_MATRIX_ROWS}
          columnIndex={columnIndex}
          columnCount={columnCount}
          dotSize={3}
          rowGap={3}
          dotClassName={props.dotClassName}
        />
      ))}
    </View>
  );
});

export const CompactDotMatrixWaveform = memo(function CompactDotMatrixWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly dotClassName?: string;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-row items-center gap-[3px]"
      style={{ height: DOT_MATRIX_COMPACT_HEIGHT }}
    >
      {Array.from({ length: DOT_MATRIX_COMPACT_COLUMNS }, (_, columnIndex) => (
        <DotMatrixColumn
          key={columnIndex}
          audioLevels={props.audioLevels}
          sampleIndex={VOICE_WAVEFORM_SAMPLE_COUNT - DOT_MATRIX_COMPACT_COLUMNS + columnIndex}
          rowCount={DOT_MATRIX_COMPACT_ROWS}
          columnIndex={columnIndex}
          columnCount={DOT_MATRIX_COMPACT_COLUMNS}
          dotSize={2.5}
          rowGap={2}
          dotClassName={props.dotClassName}
        />
      ))}
    </View>
  );
});
