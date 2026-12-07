import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { part, plural, useGT } from "gt-react-native";
import { useEffectEvent, useMemo, useState } from "react";
import { Pressable, Text as SystemText, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../state/use-composer-drafts";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { DotMatrixVoiceWaveform } from "../voice-input/DotMatrixWaveform";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { deriveCatchUpQueue, type CatchUpItem, type CatchUpReason } from "./catchUpModel";

const SWIPE_COMMIT_DISTANCE = 110;
const SWIPE_COMMIT_VELOCITY = 650;
const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_PROGRESS_SEGMENTS = 8;

interface UndoEntry {
  readonly item: CatchUpItem;
  readonly action: "settled" | "snoozed" | "skipped";
}

function formatRelativeTime(timestampMs: number): string {
  if (timestampMs <= 0) return "";
  const deltaMinutes = Math.max(0, Math.round((Date.now() - timestampMs) / 60_000));
  if (deltaMinutes < 1) return "now";
  if (deltaMinutes < 60) return `${deltaMinutes}m ago`;
  const hours = Math.round(deltaMinutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

function reasonLabel(reason: CatchUpReason, gt: ReturnType<typeof useGT>): string {
  switch (reason) {
    case "approval":
      return gt`Approval needed`;
    case "question":
      return gt`Needs input`;
    case "plan":
      return gt`Plan ready`;
    case "failed":
      return gt`Run failed`;
    case "finished":
      return gt`Finished`;
  }
}

function CatchUpVoiceReplyBar(props: {
  readonly item: CatchUpItem;
  readonly onTranscriptCommitted: () => void;
}) {
  const gt = useGT();
  const { thread } = props.item;
  const draftKey = scopedThreadKey(thread.environmentId, thread.id);
  const onCommitted = useEffectEvent(props.onTranscriptCommitted);
  const voiceInput = useVoiceInputController({
    ownerKey: `catch-up:${draftKey}`,
    label: thread.title || gt`Untitled thread`,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection: { start: 0, end: 0 },
    onChangeDraftMessage: (text) => setComposerDraftText(draftKey, text),
    onChangeSelection: () => {},
  });

  if (!voiceInput.isAvailable) return null;

  const isRecording = voiceInput.state.phase === "recording";
  const isBusy =
    voiceInput.state.phase === "preparing" ||
    voiceInput.state.phase === "transcribing" ||
    voiceInput.state.phase === "post-processing";

  const handlePressIn = () => {
    if (voiceInput.state.phase !== "idle" && voiceInput.state.phase !== "error") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    voiceInput.start();
  };

  const handlePressOut = () => {
    if (voiceInput.state.phase !== "recording" && voiceInput.state.phase !== "preparing") return;
    void voiceInput.finish().then((outcome) => {
      if (outcome === "committed") onCommitted();
    });
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Hold to reply by voice`}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      className="h-[46px] flex-row items-center justify-between gap-2.5 rounded-full border border-border bg-screen/90 pl-4 pr-1.5 active:opacity-90"
    >
      {isRecording ? (
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <DotMatrixVoiceWaveform audioLevels={voiceInput.audioLevels} height={24} />
          <SystemText
            className="text-xs text-foreground-muted"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {Math.floor(voiceInput.elapsedSeconds / 60)}:
            {String(voiceInput.elapsedSeconds % 60).padStart(2, "0")}
          </SystemText>
        </View>
      ) : (
        <Text className="min-w-0 flex-1 font-sans text-xs text-foreground-muted" numberOfLines={1}>
          {isBusy
            ? gt`Transcribing…`
            : props.item.reason === "approval"
              ? gt`Hold mic to steer by voice…`
              : gt`Hold mic to reply by voice…`}
        </Text>
      )}
      <View className="size-[34px] shrink-0 items-center justify-center rounded-full bg-primary">
        {isBusy ? (
          <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
        ) : (
          <SymbolView
            name="mic"
            size={16}
            weight="semibold"
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
          />
        )}
      </View>
    </Pressable>
  );
}

function CatchUpCardContent(props: {
  readonly item: CatchUpItem;
  readonly onOpen: () => void;
  readonly onSettle: () => void;
  readonly onSnooze: () => void;
}) {
  const gt = useGT();
  const { thread } = props.item;
  const errorPreview = thread.runtime?.lastError?.trim() || null;
  const goalPreview = thread.goal?.objective?.trim() || null;
  const codeDetail = errorPreview ?? goalPreview;
  const summaryCopy =
    props.item.reason === "approval"
      ? gt`An agent action is waiting for your approval.`
      : props.item.reason === "question"
        ? gt`The agent asked a question and is paused waiting for your reply.`
        : props.item.reason === "plan"
          ? gt`A proposed plan is ready to review.`
          : gt`${plural(
              { count: thread.visibleItemCount },
              {
                one: part`${{ count: thread.visibleItemCount }} turn item`,
                other: part`${{ count: thread.visibleItemCount }} turn items`,
              },
            )} ready to review.`;

  const canSettle =
    props.item.reason !== "approval" &&
    props.item.reason !== "question" &&
    props.item.reason !== "plan";
  const isAttention =
    props.item.reason === "approval" ||
    props.item.reason === "question" ||
    props.item.reason === "failed";

  return (
    <View className="flex-1 justify-between rounded-[24px] border border-border bg-card p-5 shadow-lg shadow-black/40">
      <View className="gap-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <View
              className={cn(
                "size-1.5 rounded-full",
                props.item.reason === "failed"
                  ? "bg-danger-foreground"
                  : isAttention
                    ? "bg-warning-foreground"
                    : "bg-foreground-muted",
              )}
            />
            <Text className="font-t3-medium text-xs text-foreground-secondary">
              {reasonLabel(props.item.reason, gt)}
            </Text>
          </View>
          <Text
            className="min-w-0 shrink font-mono text-xs text-foreground-muted"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {props.item.projectTitle ?? gt`Workspace`}
            {props.item.activityAtMs > 0 ? ` · ${formatRelativeTime(props.item.activityAtMs)}` : ""}
          </Text>
        </View>

        <Text
          className="font-t3-bold text-xl leading-snug tracking-tight text-foreground"
          numberOfLines={3}
        >
          {thread.title || gt`Untitled thread`}
        </Text>

        <Text className="font-sans text-sm leading-relaxed text-foreground-muted" numberOfLines={3}>
          {summaryCopy}
        </Text>

        {codeDetail ? (
          <View className="rounded-xl border border-border bg-screen/90 px-3 py-2.5">
            <Text
              className="font-mono text-xs leading-relaxed text-foreground-secondary"
              numberOfLines={4}
            >
              {codeDetail}
            </Text>
          </View>
        ) : null}

        {thread.branch || thread.pullRequests.length > 0 ? (
          <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
            {thread.branch ? (
              <Text className="font-mono text-xs text-foreground-muted" numberOfLines={1}>
                {thread.branch}
              </Text>
            ) : null}
            {thread.pullRequests.length > 0 ? (
              <View className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5">
                <SymbolView
                  name={PullRequestGlyph.pullRequest}
                  size={11}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text className="font-mono text-xs text-foreground-muted">
                  {gt`${plural(
                    { count: thread.pullRequests.length },
                    {
                      one: part`${{ count: thread.pullRequests.length }} PR`,
                      other: part`${{ count: thread.pullRequests.length }} PRs`,
                    },
                  )}`}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <View className="gap-2.5 pt-4">
        <View className="flex-row gap-2">
          <View className="min-w-0 flex-1 overflow-hidden rounded-full border border-border">
            <Button
              label={canSettle ? gt`Settle` : gt`Snooze 1h`}
              tone="secondary"
              onPress={canSettle ? props.onSettle : props.onSnooze}
              fullWidth
            />
          </View>
          <View className="min-w-0 flex-1">
            <Button label={gt`Open`} tone="primary" onPress={props.onOpen} fullWidth />
          </View>
        </View>
        <CatchUpVoiceReplyBar item={props.item} onTranscriptCommitted={props.onOpen} />
        {canSettle ? (
          <Pressable
            accessibilityRole="button"
            onPress={props.onSnooze}
            className="items-center justify-center py-1 active:opacity-70"
          >
            <Text className="font-t3-medium text-xs text-foreground-muted">
              {gt`Snooze for 1 hour`}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SwipeableCatchUpCard(props: {
  readonly item: CatchUpItem;
  readonly onOpen: (item: CatchUpItem) => void;
  readonly onSettle: (item: CatchUpItem) => void;
  readonly onSnooze: (item: CatchUpItem) => void;
}) {
  const gt = useGT();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const canSettle =
    props.item.reason !== "approval" &&
    props.item.reason !== "question" &&
    props.item.reason !== "plan";

  const commitRight = () => (canSettle ? props.onSettle(props.item) : props.onSnooze(props.item));
  const commitLeft = () => props.onOpen(props.item);

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const pan = Gesture.Pan()
    .activeOffsetX([-14, 14])
    .onUpdate((event) => {
      translateX.set(event.translationX);
      translateY.set(event.translationY * 0.25);
    })
    .onEnd((event) => {
      const goRight =
        event.translationX > SWIPE_COMMIT_DISTANCE || event.velocityX > SWIPE_COMMIT_VELOCITY;
      const goLeft =
        event.translationX < -SWIPE_COMMIT_DISTANCE || event.velocityX < -SWIPE_COMMIT_VELOCITY;
      if (goRight) {
        translateX.set(
          withTiming(width * 1.25, { duration: reducedMotion ? 80 : 200 }, () => {
            runOnJS(commitRight)();
          }),
        );
        return;
      }
      if (goLeft) {
        translateX.set(
          withTiming(-width * 1.25, { duration: reducedMotion ? 80 : 200 }, () => {
            runOnJS(commitLeft)();
          }),
        );
        return;
      }
      translateX.set(reducedMotion ? 0 : withSpring(0, { damping: 20, stiffness: 260 }));
      translateY.set(reducedMotion ? 0 : withSpring(0, { damping: 20, stiffness: 260 }));
    });

  const cardStyle = useAnimatedStyle(() => {
    const rotateDeg = reducedMotion
      ? 0
      : interpolate(translateX.value, [-width / 2, 0, width / 2], [-7, 0, 7], Extrapolation.CLAMP);
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotate: `${rotateDeg}deg` },
      ],
    };
  });

  const settleBadgeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateX.value,
      [24, SWIPE_COMMIT_DISTANCE],
      [0, 1],
      Extrapolation.CLAMP,
    ),
  }));

  const openBadgeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateX.value,
      [-SWIPE_COMMIT_DISTANCE, -24],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View className="flex-1" style={cardStyle}>
        <CatchUpCardContent
          item={props.item}
          onOpen={() => props.onOpen(props.item)}
          onSettle={() => props.onSettle(props.item)}
          onSnooze={() => props.onSnooze(props.item)}
        />
        <Animated.View
          pointerEvents="none"
          style={settleBadgeStyle}
          className="absolute left-5 top-5 rounded-full bg-foreground px-3 py-1.5"
        >
          <Text className="font-t3-bold text-xs text-screen">
            {canSettle ? gt`Settle →` : gt`Snooze 1h →`}
          </Text>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={openBadgeStyle}
          className="absolute right-5 top-5 rounded-full bg-primary px-3 py-1.5"
        >
          <Text className="font-t3-bold text-xs text-primary-foreground">{gt`← Open`}</Text>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

export function CatchUpRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const projects = useProjects();
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const selectDetail = useSelectWorkspaceDetail();
  const { settleThread, unsettleThread, snoozeThread, unsnoozeThread } = useThreadListActions();

  const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [undoStack, setUndoStack] = useState<ReadonlyArray<UndoEntry>>([]);
  const [settlingAll, setSettlingAll] = useState(false);

  const fullQueue = useMemo(() => deriveCatchUpQueue({ threads, projects }), [projects, threads]);
  const queue = useMemo(
    () => fullQueue.filter((item) => !dismissedKeys.has(item.key)),
    [dismissedKeys, fullQueue],
  );

  const dismissLocally = (entry: UndoEntry) => {
    setDismissedKeys((current) => {
      const next = new Set(current);
      next.add(entry.item.key);
      return next;
    });
    setUndoStack((current) => [...current, entry]);
  };

  const handleOpen = (item: CatchUpItem) => {
    void Haptics.selectionAsync().catch(() => {});
    navigation.goBack();
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(item.thread.environmentId),
        threadId: String(item.thread.id),
      },
    });
  };

  const handleSettle = (item: CatchUpItem) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    dismissLocally({ item, action: "settled" });
    void settleThread(item.thread);
  };

  const handleSnooze = (item: CatchUpItem) => {
    void Haptics.selectionAsync().catch(() => {});
    dismissLocally({ item, action: "snoozed" });
    const untilIso = new Date(Date.now() + ONE_HOUR_MS).toISOString();
    void snoozeThread(item.thread, untilIso);
  };

  const handleUndo = () => {
    const last = undoStack.at(-1);
    if (!last) return;
    void Haptics.selectionAsync().catch(() => {});
    setUndoStack((current) => current.slice(0, -1));
    setDismissedKeys((current) => {
      const next = new Set(current);
      next.delete(last.item.key);
      return next;
    });
    if (last.action === "settled") {
      unsettleThread(last.item.thread);
    } else if (last.action === "snoozed") {
      void unsnoozeThread(last.item.thread);
    }
  };

  const settleableQueue = queue.filter(
    (item) => item.reason !== "approval" && item.reason !== "question" && item.reason !== "plan",
  );

  const handleSettleAll = () => {
    if (settlingAll || settleableQueue.length === 0) return;
    setSettlingAll(true);
    const targets: ReadonlyArray<EnvironmentThreadShell> = settleableQueue.map(
      (item) => item.thread,
    );
    setDismissedKeys((current) => {
      const next = new Set(current);
      for (const item of settleableQueue) next.add(item.key);
      return next;
    });
    setUndoStack((current) => [
      ...current,
      ...settleableQueue.map((item): UndoEntry => ({ item, action: "settled" })),
    ]);
    void Promise.all(targets.map((thread) => settleThread(thread))).finally(() => {
      setSettlingAll(false);
    });
  };

  const visibleCards = queue.slice(0, 3);
  const frontItem = visibleCards[0] ?? null;
  const frontCanSettle =
    frontItem !== null &&
    frontItem.reason !== "approval" &&
    frontItem.reason !== "question" &&
    frontItem.reason !== "plan";
  const totalCount = Math.max(fullQueue.length, queue.length);
  const completedCount = Math.max(0, totalCount - queue.length);
  const segmentCount = Math.min(totalCount, MAX_PROGRESS_SEGMENTS);
  const activeSegment =
    totalCount > 0
      ? Math.min(segmentCount - 1, Math.floor((completedCount / totalCount) * segmentCount))
      : 0;

  return (
    <ScreenContent surface="screen">
      <AppBar
        title={queue.length > 0 ? gt`${{ count: queue.length }} Left` : gt`Catch Up`}
        onClose={() => navigation.goBack()}
        actions={
          undoStack.length > 0
            ? [
                {
                  accessibilityLabel: gt`Undo last action`,
                  icon: "arrow.uturn.backward",
                  onPress: handleUndo,
                },
              ]
            : undefined
        }
      />

      <View
        className="flex-1 justify-between px-5"
        style={{
          paddingTop: contentTopInset + 10,
          paddingBottom: Math.max(insets.bottom, 20),
        }}
      >
        {frontItem ? (
          <>
            {segmentCount > 1 ? (
              <View className="mb-3 w-full max-w-[440px] flex-row gap-1.5 self-center px-1">
                {Array.from({ length: segmentCount }, (_, index) => (
                  <View
                    key={index}
                    className={cn(
                      "h-[2px] flex-1 rounded-full",
                      index < activeSegment
                        ? "bg-foreground/45"
                        : index === activeSegment
                          ? "bg-foreground"
                          : "bg-border",
                    )}
                  />
                ))}
              </View>
            ) : null}

            <View className="relative flex-1 max-h-[540px] w-full max-w-[440px] self-center">
              {visibleCards[2] ? (
                <View
                  pointerEvents="none"
                  className="absolute inset-0 rounded-[24px] border border-border bg-card opacity-35"
                  style={{ transform: [{ translateY: -16 }, { scale: 0.92 }] }}
                />
              ) : null}
              {visibleCards[1] ? (
                <View
                  pointerEvents="none"
                  className="absolute inset-0 rounded-[24px] border border-border bg-card opacity-65"
                  style={{ transform: [{ translateY: -8 }, { scale: 0.96 }] }}
                />
              ) : null}
              <SwipeableCatchUpCard
                key={frontItem.key}
                item={frontItem}
                onOpen={handleOpen}
                onSettle={handleSettle}
                onSnooze={handleSnooze}
              />
            </View>

            <View className="flex-row items-center justify-between pt-4">
              <Text className="font-sans text-xs text-foreground-muted">{gt`← Swipe to open`}</Text>
              {settleableQueue.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={settlingAll}
                  onPress={() => void handleSettleAll()}
                  className="rounded-full border border-border bg-card px-3.5 py-1.5 active:opacity-75"
                >
                  <Text className="font-t3-medium text-xs text-foreground">
                    {settlingAll ? gt`Settling…` : gt`Settle All`}
                  </Text>
                </Pressable>
              ) : null}
              <Text className="font-sans text-xs text-foreground-muted">
                {frontCanSettle ? gt`Settle →` : gt`Snooze →`}
              </Text>
            </View>
          </>
        ) : (
          <View className="flex-1 items-center justify-center gap-4 px-6">
            <View className="size-16 items-center justify-center rounded-full border border-border bg-card">
              <SymbolView
                name="checkmark"
                size={28}
                weight="semibold"
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </View>
            <View className="items-center gap-1.5">
              <Text className="font-t3-bold text-xl text-foreground">{gt`All caught up`}</Text>
              <Text className="text-center font-sans text-sm text-foreground-muted">
                {gt`Every approval, question, and finished run has been reviewed.`}
              </Text>
            </View>
            <View className="flex-row gap-2 pt-2">
              {undoStack.length > 0 ? (
                <Button label={gt`Undo`} tone="secondary" onPress={handleUndo} />
              ) : null}
              <Button label={gt`Done`} tone="primary" onPress={() => navigation.goBack()} />
            </View>
          </View>
        )}
      </View>
    </ScreenContent>
  );
}
