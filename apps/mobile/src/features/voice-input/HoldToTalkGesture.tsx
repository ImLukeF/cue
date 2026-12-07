import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";
import { Linking, Pressable, View, type ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  HOLD_TO_TALK_CANCEL_TRANSLATION_X,
  HOLD_TO_TALK_LOCK_TRANSLATION_Y,
  HOLD_TO_TALK_THRESHOLD_MS,
  INITIAL_HOLD_TO_TALK_STATE,
  transitionHoldToTalk,
  type HoldToTalkEvent,
  type HoldToTalkMode,
  type HoldToTalkState,
} from "./holdToTalkMachine";

const SPRING_CONFIG = { damping: 20, stiffness: 320 } as const;
const LOCK_PILL_ENTERING = FadeIn.duration(140).reduceMotion(ReduceMotion.System);
const LOCK_PILL_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

function triggerHaptic(kind: "start" | "lock" | "cancel"): void {
  if (kind === "cancel") {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    return;
  }
  void Haptics.impactAsync(
    kind === "lock" ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light,
  ).catch(() => {});
}

export interface HoldToTalkGestureProps {
  readonly ref?: Ref<ViewInstance>;
  readonly size?: "regular" | "large";
  readonly bottomOffset: number;
  readonly idleEndOffset: number;
  readonly voiceState: VoiceInputState;
  readonly isAvailable: boolean;
  readonly disabled?: boolean;
  readonly onModeChange: (mode: HoldToTalkMode) => void;
  readonly onStartRecording: () => void;
  readonly onFinishHold: () => void;
  readonly onCancelRecording: () => void;
}

export function HoldToTalkGesture({ ref, ...props }: HoldToTalkGestureProps) {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const { scale } = useAndroidControlSizing();
  const [state, setState] = useState<HoldToTalkState>(INITIAL_HOLD_TO_TALK_STATE);
  const stateRef = useRef<HoldToTalkState>(INITIAL_HOLD_TO_TALK_STATE);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTouchBeginAtRef = useRef(0);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const applyEvent = useEffectEvent((event: HoldToTalkEvent) => {
    const result = transitionHoldToTalk(stateRef.current, event);
    const previousMode = stateRef.current.mode;
    stateRef.current = result.state;
    if (result.state.mode !== previousMode) {
      setState(result.state);
      props.onModeChange(result.state.mode);
    }
    if (result.state.mode !== "pressed") clearHoldTimer();

    switch (result.effect) {
      case "lock":
        triggerHaptic("lock");
        break;
      case "cancel":
        triggerHaptic("cancel");
        props.onCancelRecording();
        break;
      case "finish-hold":
        props.onFinishHold();
        break;
      case "keep-tap-dictation":
      case "none":
        break;
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors external VoiceInputSession termination into local gesture state
  useEffect(() => {
    if (props.voiceState.phase === "idle" || props.voiceState.phase === "error") {
      applyEvent({ type: "session-ended" });
    }
  }, [props.voiceState.phase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending hold timer on unmount
  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    },
    [],
  );

  const isHolding = state.mode === "holding";
  const isPressedOrHolding = state.mode === "pressed" || state.mode === "holding";
  const sessionActive =
    props.voiceState.phase === "preparing" ||
    props.voiceState.phase === "recording" ||
    props.voiceState.phase === "transcribing" ||
    props.voiceState.phase === "post-processing";
  const openSettings =
    props.voiceState.phase === "error" && props.voiceState.errorAction === "settings";
  const showIdleTrigger = !sessionActive && !isPressedOrHolding;
  const showHoldingOverlay = isHolding && sessionActive;

  const activeScale = useDerivedValue(() => {
    const target = showHoldingOverlay ? 1 : 0;
    return reducedMotion
      ? target
      : withTiming(target, {
          duration: 150,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snaps shared drag offsets back to rest when hold overlay hides
  useEffect(() => {
    if (!showHoldingOverlay) {
      dragX.set(reducedMotion ? 0 : withSpring(0, SPRING_CONFIG));
      dragY.set(reducedMotion ? 0 : withSpring(0, SPRING_CONFIG));
    }
  }, [dragX, dragY, reducedMotion, showHoldingOverlay]);

  const handleTouchBegin = useEffectEvent(() => {
    if (!props.isAvailable || props.disabled) return;
    if (props.voiceState.phase === "error" && props.voiceState.errorAction === "settings") {
      return;
    }
    if (props.voiceState.phase !== "idle" && props.voiceState.phase !== "error") return;

    const now = Date.now();
    lastTouchBeginAtRef.current = now;
    applyEvent({ type: "press-start", atMs: now });
    props.onStartRecording();

    clearHoldTimer();
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (stateRef.current.mode === "pressed") {
        triggerHaptic("start");
        applyEvent({ type: "hold-timer", atMs: Date.now() });
      }
    }, HOLD_TO_TALK_THRESHOLD_MS);
  });

  const handleTouchMove = useEffectEvent((translationX: number, translationY: number) => {
    applyEvent({ type: "move", translationX, translationY, atMs: Date.now() });
  });

  const handleTouchEnd = useEffectEvent((interrupted: boolean) => {
    if (interrupted) {
      applyEvent({ type: "interrupt" });
      return;
    }
    applyEvent({ type: "release", atMs: Date.now() });
  });

  const handleAccessiblePress = () => {
    if (props.voiceState.phase === "error" && props.voiceState.errorAction === "settings") {
      props.onCancelRecording();
      void Linking.openSettings();
      return;
    }
    // Touch interaction already started in onBegin; only handle non-gesture activation (TalkBack/VoiceOver).
    if (Date.now() - lastTouchBeginAtRef.current < 500) return;
    if (!props.isAvailable || props.disabled) return;
    props.onStartRecording();
  };

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const panGesture = Gesture.Pan()
    .enabled(props.isAvailable && !props.disabled && !openSettings)
    .minDistance(0)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .onBegin(() => {
      runOnJS(handleTouchBegin)();
    })
    .onUpdate((event) => {
      dragX.set(Math.min(0, Math.max(HOLD_TO_TALK_CANCEL_TRANSLATION_X, event.translationX)));
      dragY.set(Math.min(0, Math.max(HOLD_TO_TALK_LOCK_TRANSLATION_Y, event.translationY)));
      runOnJS(handleTouchMove)(event.translationX, event.translationY);
    })
    .onEnd(() => {
      runOnJS(handleTouchEnd)(false);
    })
    .onFinalize((_, success) => {
      if (!success) {
        runOnJS(handleTouchEnd)(true);
      }
    });

  const holdingMicStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: dragX.value * 0.35 },
      { translateY: dragY.value * 0.25 },
      { scale: interpolate(activeScale.value, [0, 1], [0.82, 1], Extrapolation.CLAMP) },
    ],
  }));

  const lockPillStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      dragY.value,
      [0, HOLD_TO_TALK_LOCK_TRANSLATION_Y],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      transform: [
        { translateY: interpolate(progress, [0, 1], [0, -10], Extrapolation.CLAMP) },
        { scale: interpolate(progress, [0, 1], [1, 1.12], Extrapolation.CLAMP) },
      ],
    };
  });

  if (!props.isAvailable && !showHoldingOverlay) return null;

  const iconSize = Math.round((props.size === "large" ? 24 : 20) * scale);

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "relative",
        height: 0,
        overflow: "visible",
      }}
    >
      {showHoldingOverlay ? (
        <Animated.View
          pointerEvents="none"
          entering={reducedMotion ? undefined : LOCK_PILL_ENTERING}
          exiting={reducedMotion ? undefined : LOCK_PILL_EXITING}
          style={[
            {
              position: "absolute",
              bottom: props.bottomOffset + 58,
              end: props.idleEndOffset + 4,
            },
            lockPillStyle,
          ]}
        >
          <View className="size-[36px] items-center justify-center rounded-full border border-border bg-card shadow-md shadow-black/40">
            <SymbolView
              name="lock"
              size={15}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
          </View>
        </Animated.View>
      ) : null}

      {showIdleTrigger || isPressedOrHolding ? (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            bottom: props.bottomOffset,
            end: props.idleEndOffset,
          }}
        >
          <GestureDetector gesture={panGesture}>
            <Pressable
              ref={ref}
              accessibilityLabel={openSettings ? gt`Open microphone settings` : gt`Start dictation`}
              accessibilityHint={
                openSettings ? undefined : gt`Hold to record and send, or tap to dictate into draft`
              }
              accessibilityRole="button"
              accessibilityState={{ disabled: props.disabled }}
              disabled={props.disabled}
              onPress={handleAccessiblePress}
              className="size-[44px] items-center justify-center"
              style={{ opacity: props.disabled && !showHoldingOverlay ? 0.4 : 1 }}
            >
              {showHoldingOverlay ? (
                <Animated.View
                  style={holdingMicStyle}
                  className="size-[52px] items-center justify-center rounded-full bg-primary shadow-lg shadow-black/45"
                >
                  <SymbolView
                    name="mic"
                    size={22}
                    weight="semibold"
                    tintColorClassName="accent-primary-foreground"
                    type="monochrome"
                  />
                </Animated.View>
              ) : (
                <SymbolView
                  name="mic"
                  size={iconSize}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              )}
            </Pressable>
          </GestureDetector>
        </View>
      ) : null}
    </View>
  );
}
