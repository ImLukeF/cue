import { TrimmedNonEmptyString, type EnvironmentId, type ThreadId } from "@t3tools/contracts";

import { readTasksWebClient } from "../environmentApi.ts";

const VOICE_ENABLED_KEY = "cue:voice-briefing-enabled";

export interface VoiceBriefingPrompt {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly kind: "thread_done" | "thread_error" | "release_done" | "release_error" | "command";
  readonly spokenText: string;
  readonly autoListening?: boolean;
  readonly lastHeard?: string;
}

export interface VoiceListeningState {
  readonly listening: boolean;
  readonly available: boolean;
  readonly transcript: string;
  readonly liveActive?: boolean;
  readonly level?: number;
  readonly micLabel?: string;
}

export type ParsedVoiceAction =
  | { readonly kind: "merge_and_deploy" }
  | { readonly kind: "merge" }
  | { readonly kind: "deploy" }
  | { readonly kind: "settle" }
  | { readonly kind: "snooze"; readonly durationMs: number; readonly label: string }
  | { readonly kind: "stop" }
  | { readonly kind: "status" }
  | { readonly kind: "log_plan"; readonly text: string }
  | { readonly kind: "open"; readonly query: string | null }
  | { readonly kind: "reply"; readonly text: string }
  | { readonly kind: "ignore" }
  | { readonly kind: "unknown"; readonly text: string };

export type ParsedBriefingReply = ParsedVoiceAction;

const prefListeners = new Set<() => void>();

export function readVoiceBriefingEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(VOICE_ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

export function setVoiceBriefingEnabled(enabled: boolean): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(VOICE_ENABLED_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore restricted storage.
    }
    if (!enabled) {
      stopBriefingSpeech();
      setActiveVoicePrompt(null);
    }
  }
  for (const listener of prefListeners) listener();
}

export function subscribeVoiceBriefingEnabled(listener: () => void): () => void {
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

let activePrompt: VoiceBriefingPrompt | null = null;
const promptListeners = new Set<() => void>();

export function readActiveVoicePrompt(): VoiceBriefingPrompt | null {
  return activePrompt;
}

export function setActiveVoicePrompt(next: VoiceBriefingPrompt | null): void {
  activePrompt = next;
  for (const listener of promptListeners) listener();
}

export function subscribeActiveVoicePrompt(listener: () => void): () => void {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
}

let listeningState: VoiceListeningState = {
  listening: false,
  available: false,
  transcript: "",
  liveActive: false,
  level: 0,
  micLabel: "",
};
const listeningListeners = new Set<() => void>();

export function readVoiceListeningState(): VoiceListeningState {
  return listeningState;
}

export function setVoiceListeningState(next: VoiceListeningState): void {
  const nextLiveActive = Boolean(next.liveActive);
  const rawLevel = next.level ?? 0;
  const nextLevel = Number.isFinite(rawLevel) ? Math.max(0, Math.min(1, rawLevel)) : 0;
  const nextMicLabel = next.micLabel ?? "";
  if (
    listeningState.listening === next.listening &&
    listeningState.available === next.available &&
    listeningState.transcript === next.transcript &&
    Boolean(listeningState.liveActive) === nextLiveActive &&
    (listeningState.level ?? 0) === nextLevel &&
    (listeningState.micLabel ?? "") === nextMicLabel
  ) {
    return;
  }
  listeningState = {
    ...next,
    liveActive: nextLiveActive,
    level: nextLevel,
    micLabel: nextMicLabel,
  };
  for (const listener of listeningListeners) listener();
}

export function subscribeVoiceListeningState(listener: () => void): () => void {
  listeningListeners.add(listener);
  return () => {
    listeningListeners.delete(listener);
  };
}

export interface VoiceCommandController {
  readonly toggleListen: () => void;
  readonly cancelListen: () => void;
}

let voiceCommandController: VoiceCommandController | null = null;

export function registerVoiceCommandController(controller: VoiceCommandController): () => void {
  voiceCommandController = controller;
  return () => {
    if (voiceCommandController === controller) {
      voiceCommandController = null;
    }
  };
}

export function toggleVoiceCommandListen(): void {
  voiceCommandController?.toggleListen();
}

export function cancelVoiceCommandListen(): void {
  voiceCommandController?.cancelListen();
}

let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let speakGeneration = 0;
let chimeAudioContext: AudioContext | null = null;

/** Plays a subtle 2-note sine chime when the microphone is hot and ready for voice replies. */
export function playListeningChime(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext;
    if (typeof AudioCtx !== "function") return;
    if (!chimeAudioContext || chimeAudioContext.state === "closed") {
      chimeAudioContext = new AudioCtx();
    }
    const ctx = chimeAudioContext;
    const playNotes = () => {
      const now = ctx.currentTime;
      const notes = [
        { freq: 587.33, start: now, duration: 0.055, peak: 0.08 },
        { freq: 880, start: now + 0.045, duration: 0.065, peak: 0.075 },
      ];
      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(note.freq, note.start);
        gain.gain.setValueAtTime(0.0001, note.start);
        gain.gain.linearRampToValueAtTime(note.peak, note.start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, note.start + note.duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(note.start);
        osc.stop(note.start + note.duration + 0.005);
      }
    };
    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(playNotes)
        .catch(() => {});
    } else {
      playNotes();
    }
  } catch {
    // Ignore audio context failures in headless or restricted environments.
  }
}

export function stopBriefingSpeech(): void {
  speakGeneration += 1;
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.src = "";
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

const MAX_TTS_SPEECH_CHARS = 880;

/** Clamps speech text to at most maxChars on a clean sentence or word boundary. */
export function clampSpeechText(text: string, maxChars: number = MAX_TTS_SPEECH_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length <= maxChars) return normalized;
  if (maxChars <= 1) return normalized.slice(0, Math.max(0, maxChars));

  const windowSlice = normalized.slice(0, maxChars);
  const minSentenceCut = Math.floor(maxChars * 0.55);
  let lastSentenceEnd = -1;
  for (let i = windowSlice.length - 1; i >= minSentenceCut; i--) {
    const ch = windowSlice[i];
    const next = normalized[i + 1];
    if ((ch === "." || ch === "!" || ch === "?") && (!next || /\s/.test(next))) {
      lastSentenceEnd = i + 1;
      break;
    }
  }
  if (lastSentenceEnd > 0) {
    return windowSlice.slice(0, lastSentenceEnd).trim();
  }

  return truncateSentenceForSpeech(normalized, maxChars);
}

/** Synthesizes neural TTS on the server and plays it cleanly; calls onEnded when finished. */
export async function speakNeuralBriefing(
  environmentId: EnvironmentId,
  text: string,
  options?: {
    readonly onEnded?: () => void;
    readonly onError?: (message: string) => void;
    readonly force?: boolean;
  },
): Promise<boolean> {
  const clean = clampSpeechText(text, MAX_TTS_SPEECH_CHARS);
  if (!clean || typeof window === "undefined") return false;
  const force = options?.force === true;
  if (!force && !readVoiceBriefingEnabled()) return false;

  stopBriefingSpeech();
  const generation = speakGeneration;

  const reportError = (error: unknown) => {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Neural TTS playback failed.";
    console.error("[cue:voice] neural TTS failed", error);
    options?.onError?.(message);
  };

  try {
    const result = await readTasksWebClient(environmentId).bots.synthesizeVoice({
      text: TrimmedNonEmptyString.make(clean),
    });
    if (generation !== speakGeneration || (!force && !readVoiceBriefingEnabled())) return false;

    const blob = base64ToBlob(result.audioBase64, result.mimeType);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudio = audio;
    activeAudioUrl = url;

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (completed: boolean) => {
        if (settled) return;
        settled = true;
        if (activeAudio === audio) activeAudio = null;
        if (activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl = null;
        }
        if (completed && generation === speakGeneration && (force || readVoiceBriefingEnabled())) {
          options?.onEnded?.();
        }
        resolve(completed);
      };
      const failPlayback = (error: unknown) => {
        if (settled) return;
        if (generation === speakGeneration) {
          reportError(error);
        }
        finish(false);
      };
      audio.onended = () => finish(true);
      audio.onerror = () => failPlayback(audio.error?.message || "Audio playback failed.");
      void audio.play().catch(failPlayback);
    });
  } catch (error) {
    reportError(error);
    return false;
  }
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fortyfive: 45,
};

function parseSnoozeDuration(
  normalized: string,
  nowMs: number = Date.now(),
): { readonly durationMs: number; readonly label: string } {
  if (/\btomorrow\b/.test(normalized)) {
    const target = new Date(nowMs);
    target.setDate(target.getDate() + 1);
    target.setHours(9, 0, 0, 0);
    const diff = Math.max(60 * 60 * 1000, target.getTime() - nowMs);
    return { durationMs: diff, label: "until tomorrow" };
  }
  if (/\bhalf an hour\b|\bhalf hour\b/.test(normalized)) {
    return { durationMs: 30 * 60 * 1000, label: "30 minutes" };
  }
  const match =
    /\b(\d+|a|an|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty)\s*(min|mins|minute|minutes|hr|hrs|hour|hours|day|days)\b/.exec(
      normalized,
    );
  if (match) {
    const rawCount = match[1] ?? "1";
    const unit = match[2] ?? "hour";
    const count = /^\d+$/.test(rawCount)
      ? Number.parseInt(rawCount, 10)
      : (NUMBER_WORDS[rawCount] ?? 1);
    const clamped = Math.max(1, Math.min(count, 72));
    if (unit.startsWith("min")) {
      return {
        durationMs: clamped * 60 * 1000,
        label: clamped === 1 ? "1 minute" : `${clamped} minutes`,
      };
    }
    if (unit.startsWith("day")) {
      return {
        durationMs: clamped * 24 * 60 * 60 * 1000,
        label: clamped === 1 ? "1 day" : `${clamped} days`,
      };
    }
    return {
      durationMs: clamped * 60 * 60 * 1000,
      label: clamped === 1 ? "1 hour" : `${clamped} hours`,
    };
  }
  return { durationMs: 60 * 60 * 1000, label: "1 hour" };
}

function stripLeadingFiller(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:(?:hey|hi|ok|okay|yo|um|uh|cue|please|can you|could you|go ahead and)\s+)+/i, "")
    .trim();
}

function cleanCapturedTail(text: string): string {
  return text
    .trim()
    .replace(/^[:,.\-\s]+/, "")
    .replace(/[.!?]+$/, "")
    .trim();
}

const OPEN_GENERIC_TAILS = new Set([
  "",
  "it",
  "it out",
  "that",
  "that out",
  "this",
  "this out",
  "out",
  "thread",
  "the thread",
  "this thread",
  "me",
  "a look",
  "at it",
  "it up",
  "up",
]);

/** Parses natural spoken commands and replies into concrete Cue voice actions. */
export function parseVoiceAction(
  raw: string,
  options?: { readonly allowImplicitReply?: boolean; readonly nowMs?: number },
): ParsedVoiceAction {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "unknown", text: "" };

  const stripped = stripLeadingFiller(trimmed);
  const normalized = trimmed
    .toLowerCase()
    .replaceAll(/[.,!?]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  const strippedNormalized = stripped
    .toLowerCase()
    .replaceAll(/[.,!?]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

  // 1. Explicit Plan logging (checked first so ideas containing "merge"/"deploy" stay intact).
  const planMatch =
    /^(?:(?:log|add|save|put)\s+(?:(?:that|this|it)\s+)?(?:to|in|into|on)\s+(?:the\s+)?plan|(?:log|add)\s+plan|save\s+for\s+later|remind\s+me\s+to|log\s+that)\b[:,-]?\s*(.+)$/i.exec(
      stripped,
    );
  if (planMatch?.[1]) {
    const idea = cleanCapturedTail(planMatch[1]);
    if (idea.length > 0) {
      return { kind: "log_plan", text: idea };
    }
  }

  // 2. Explicit Reply to thread ("tell it ...", "reply ...", "ask it ...").
  const replyMatch =
    /^(?:(?:tell|ask)\s+(?:it|them|him|her|the\s+thread|this\s+thread|the\s+agent)\s+(?:to\s+)?|(?:reply|respond|send(?:\s+message)?)\s*(?:with\s+)?)\b[:,-]?\s*(.+)$/i.exec(
      stripped,
    );
  if (replyMatch?.[1]) {
    const message = cleanCapturedTail(replyMatch[1]);
    if (message.length > 0) {
      return { kind: "reply", text: message };
    }
  }

  const hasNegation = /\b(don't|dont|do not|not|no|nah)\b/.test(normalized);

  // 3. Status readout ("status", "what's running", "what's going on").
  if (
    /\b(status|what'?s running|whats running|what is running|what'?s going on|whats going on|what'?s active|whats active|brief me|give me an update|how are things|anything running)\b/.test(
      normalized,
    )
  ) {
    return { kind: "status" };
  }

  // 4. Merge & Deploy / Merge / Deploy (guarded against negation like "no don't merge").
  const wantsMerge = /\b(merge|ship|pr|main)\b/.test(normalized);
  const wantsDeploy = /\b(deploy|install|build|release)\b/.test(normalized);
  if (!hasNegation && wantsMerge && wantsDeploy) {
    return { kind: "merge_and_deploy" };
  }
  if (!hasNegation && wantsMerge) {
    return { kind: "merge" };
  }
  if (!hasNegation && wantsDeploy) {
    return { kind: "deploy" };
  }

  // 5. Snooze with optional natural duration ("snooze for 30 minutes", "snooze until tomorrow").
  const wantsSnooze = /\b(snooze|remind me later|remind me in)\b/.test(normalized);
  if (!hasNegation && wantsSnooze) {
    const { durationMs, label } = parseSnoozeDuration(normalized, options?.nowMs);
    return { kind: "snooze", durationMs, label };
  }

  // 6. Settle / Archive / Done.
  const wantsSettle =
    /\b(settle|archive|close it|close thread|close this|mark done|mark it done|we'?re done|all done|wrap it up)\b/.test(
      normalized,
    );
  if (!hasNegation && wantsSettle) {
    return { kind: "settle" };
  }

  // 7. Stop / Interrupt active turn.
  const wantsStop = /\b(stop|stop it|stop running|interrupt|abort|halt|kill it)\b/.test(normalized);
  if (!hasNegation && wantsStop) {
    return { kind: "stop" };
  }

  // 8. Open / Jump / Switch to thread (optionally by name).
  const openNamedMatch =
    /^(?:open|jump\s+to|switch\s+to|go\s+to|show(?:\s+me)?|check|view)\s+(.+)$/i.exec(stripped);
  const wantsOpen =
    Boolean(openNamedMatch?.[1]) ||
    /\b(open|have a look|take a look|take look|let'?s look|look at it|check it|check it out|show me|jump there|see it|view it)\b/.test(
      normalized,
    ) ||
    /^(?:a\s+)?look$/.test(strippedNormalized);
  if (!hasNegation && openNamedMatch?.[1]) {
    const tail = cleanCapturedTail(openNamedMatch[1]);
    const tailLower = tail.toLowerCase();
    return {
      kind: "open",
      query: OPEN_GENERIC_TAILS.has(tailLower) ? null : tail,
    };
  }
  if (!hasNegation && wantsOpen) {
    return { kind: "open", query: null };
  }

  // 9. Ignore / Dismiss / Negated action.
  if (
    (hasNegation &&
      (wantsMerge || wantsDeploy || wantsSnooze || wantsSettle || wantsStop || wantsOpen)) ||
    /\b(ignore|dismiss|skip|never ?mind|don't worry|dont worry|no|nah|later|fine|cancel|close|nothing|all good|leave it|forget it)\b/.test(
      normalized,
    )
  ) {
    return { kind: "ignore" };
  }

  // 10. Implicit follow-up reply when responding directly to a finished thread briefing.
  const wordCount = normalized.split(" ").filter(Boolean).length;
  if (options?.allowImplicitReply && wordCount >= 3) {
    return { kind: "reply", text: trimmed };
  }

  return { kind: "unknown", text: trimmed };
}

/** Backwards-compatible alias for briefing reply parsing. */
export function parseBriefingReply(raw: string): ParsedBriefingReply {
  return parseVoiceAction(raw);
}

export interface MatchableThread {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly projectTitle?: string | null;
}

/** Finds the closest open thread matching a spoken thread or project name. */
export function findMatchingThread<T extends MatchableThread>(
  threads: readonly T[],
  query: string,
): T | null {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) return null;

  const queryTokens = cleanQuery.split(/\s+/).filter((token) => token.length >= 2);
  let best: T | null = null;
  let bestScore = 0;

  for (const thread of threads) {
    const titleLower = thread.title.toLowerCase();
    const projectLower = (thread.projectTitle ?? "").toLowerCase();
    const combined = `${titleLower} ${projectLower}`.trim();

    let score = 0;
    if (titleLower === cleanQuery) {
      score = 100;
    } else if (titleLower.includes(cleanQuery)) {
      score = 80;
    } else if (projectLower && projectLower.includes(cleanQuery)) {
      score = 60;
    } else if (queryTokens.length > 0) {
      let matched = 0;
      for (const token of queryTokens) {
        if (titleLower.includes(token)) {
          matched += 2;
        } else if (combined.includes(token)) {
          matched += 1;
        }
      }
      score = matched * 15;
    }

    if (score > bestScore) {
      bestScore = score;
      best = thread;
    }
  }

  return bestScore > 0 ? best : null;
}

/** Builds a concise, natural spoken status summary for active threads, subagents, and releases. */
export function buildSpokenStatusSummary(input: {
  readonly workingThreads: number;
  readonly waitingThreads: number;
  readonly errorThreads: number;
  readonly runningSubagents: number;
  readonly runningReleases: readonly {
    readonly kind: "merge" | "deploy";
    readonly projectTitle: string;
  }[];
}): string {
  const parts: string[] = [];
  if (input.workingThreads > 0) {
    parts.push(
      input.workingThreads === 1 ? "1 thread working" : `${input.workingThreads} threads working`,
    );
  }
  if (input.runningSubagents > 0) {
    parts.push(
      input.runningSubagents === 1
        ? "1 subagent running"
        : `${input.runningSubagents} subagents running`,
    );
  }
  if (input.waitingThreads > 0) {
    parts.push(
      input.waitingThreads === 1
        ? "1 thread waiting on you"
        : `${input.waitingThreads} threads waiting on you`,
    );
  }
  if (input.errorThreads > 0) {
    parts.push(
      input.errorThreads === 1
        ? "1 thread with an error"
        : `${input.errorThreads} threads with errors`,
    );
  }

  const releaseSentences = input.runningReleases.map((job) =>
    job.kind === "merge"
      ? `Merging ${job.projectTitle} to main.`
      : `Deploying ${job.projectTitle}.`,
  );

  if (parts.length === 0 && releaseSentences.length === 0) {
    return "All quiet right now. Nothing running.";
  }

  const mainSentence =
    parts.length === 0
      ? ""
      : parts.length === 1
        ? `${parts[0]}.`
        : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}.`;
  const capitalizedMain = mainSentence
    ? mainSentence.charAt(0).toUpperCase() + mainSentence.slice(1)
    : "";

  return [capitalizedMain, ...releaseSentences].filter(Boolean).join(" ");
}

const DROPPED_TOKEN = "\uE000";

const CODE_FILE_EXTENSION_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|json|sh|bash|zsh|md|mdx|css|scss|less|html|yml|yaml|toml|sql|py|rb|rs|go|java|kt|swift|c|cpp|h|hpp|env|lock|xml|svg)(?:(?::\d+(?::\d+)?)|(?:#L\d+(?:-L\d+)?))?$/i;

const CLI_COMMAND_RE =
  /^(?:vp|vpr|npm|pnpm|yarn|bun|npx|node|git|gh|curl|wget|cd|ls|cat|rg|grep|sed|awk|mkdir|rm|cp|mv|chmod|chown|docker|kubectl|vitest|tsc|oxlint|eslint|prettier|cargo|go|python|python3|pip|uv|brew|make|sh|bash|zsh|sudo|env|export)\b(?:\s|$)/i;

const PURE_SECTION_HEADERS = new Set([
  "summary",
  "tl;dr",
  "tldr",
  "overview",
  "changes",
  "change",
  "what changed",
  "what i changed",
  "what we changed",
  "what's changed",
  "what's built",
  "whats built",
  "what is built",
  "what was built",
  "what we built",
  "what i built",
  "what's new",
  "what's fixed",
  "what's next",
  "key changes",
  "files",
  "files changed",
  "files updated",
  "modified files",
  "updates",
  "updated",
  "verification",
  "verified",
  "testing",
  "to test",
  "to test it live",
  "how to test",
  "how to test it",
  "how to verify",
  "to verify",
  "try it out",
  "trying it out",
  "live testing",
  "manual testing",
  "tests",
  "test results",
  "checks",
  "validation",
  "root cause",
  "cause",
  "issue",
  "problem",
  "diagnosis",
  "background",
  "context",
  "fix",
  "fixes",
  "fixed",
  "solution",
  "resolution",
  "implementation",
  "details",
  "notes",
  "result",
  "results",
  "status",
  "next steps",
  "next",
  "follow-up",
  "follow up",
  "follow-ups",
  "remaining",
  "caveats",
  "limitations",
]);

const NON_SPLITTING_ABBREVS = new Set([
  "e.g",
  "i.e",
  "vs",
  "etc",
  "mr",
  "mrs",
  "ms",
  "dr",
  "jr",
  "sr",
  "st",
  "no",
  "fig",
  "approx",
]);

const STACK_FRAME_LINE_RE =
  /^\s*at\s+(?:async\s+)?(?:[^\s(]+\s+\([^)]*(?::\d+|native|anonymous|internal)[^)]*\)|(?:\S*[/\\]\S*|file:\/\/\S+|node:\S+)(?::\d+)?|\S+:\d+:\d+)\s*$/;

const TRIVIAL_RELEASE_SUMMARY_RE =
  /^(?:merged(?:\s+cleanly)?(?:\s+to\s+main)?|has\s+been\s+merged(?:\s+to\s+main)?|deployed|has\s+been\s+deployed|is\s+deployed|merge\s+(?:complete|completed|done|succeeded)|deploy\s+(?:complete|completed|done|succeeded)|done)[.!?]?$/i;

const META_CHATTER_SENTENCE_RES: readonly RegExp[] = [
  /^committed\b.*\bon\s+[a-z0-9/_-]+/i,
  /^committed\s+(?:locally|cleanly)\b/i,
  /^pushed\b/i,
  /^\d+\s*\/\s*\d+\s+tests?\b/i,
  /^(?:all\s+)?tests?\s+(?:passed|passing|green)\b/i,
  /^verified\b/i,
  /^(?:vp\s+)?(?:fmt|lint|typecheck)\b/i,
  /^(?:hit|click|press|run)\s+deploy\b/i,
  /^let me know\b/i,
];

const LEADING_BOLD_LABEL_COLON_RE =
  /^(?:\*\*([^*\n]{1,60}?)\s*:\*\*|\*\*([^*\n]{1,60}?)\*\*\s*:|__([^_\n]{1,60}?)\s*:__|__([^_\n]{1,60}?)__\s*:)(?:\s+(.*)|\s*)$/;

function isMetaChatterSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  return META_CHATTER_SENTENCE_RES.some((pattern) => pattern.test(trimmed));
}

function isHexCommitSha(text: string): boolean {
  return /^[0-9a-f]{7,40}$/.test(text) || /^(?=.*\d)[0-9a-fA-F]{7,40}$/.test(text);
}

function looksLikeFilePathOrUrl(raw: string): boolean {
  const value = raw.trim().replace(/^`+|`+$/g, "");
  if (!value) return true;
  if (/^(?:https?:\/\/|file:\/\/|www\.)/i.test(value)) return true;
  if (CODE_FILE_EXTENSION_RE.test(value)) return true;
  if (/^(?:\/|\.{1,2}\/|~\/)/.test(value)) return true;
  if ((value.includes("/") || value.includes("\\")) && !/\s/.test(value)) return true;
  return false;
}

function looksLikeLocalFileUrl(url: string): boolean {
  const value = url.trim();
  return (
    /^(?:file:\/\/|\/|\.{1,2}\/|~\/)/i.test(value) ||
    CODE_FILE_EXTENSION_RE.test(value.split(/[?#]/, 1)[0] ?? value)
  );
}

function shouldDropInlineCode(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed || trimmed.length > 60 || trimmed.includes("\n")) return true;
  if (trimmed.includes("/") || trimmed.includes("\\")) return true;
  if (CODE_FILE_EXTENSION_RE.test(trimmed)) return true;
  if (isHexCommitSha(trimmed)) return true;
  if (trimmed.startsWith("-")) return true;
  if (CLI_COMMAND_RE.test(trimmed)) return true;
  if (/\s--?[a-zA-Z0-9]/.test(trimmed)) return true;
  if (/(?:&&|\|\||\|>|\$\(|\$\{)/.test(trimmed)) return true;
  return false;
}

function ensureSentenceEnding(sentence: string): string {
  const cleaned = sentence
    .trim()
    .replace(/[,;:\s-]+$/, "")
    .trim();
  if (!cleaned) return "";
  if (/[.!?]$/.test(cleaned)) return cleaned;
  return `${cleaned}.`;
}

function capitalizeSentence(sentence: string): string {
  const trimmed = sentence.trim();
  if (!trimmed) return "";
  return /^[a-z]/.test(trimmed) ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : trimmed;
}

function truncateSentenceForSpeech(sentence: string, maxChars: number): string {
  const clean = sentence.trim();
  if (clean.length <= maxChars) return ensureSentenceEnding(clean);
  if (maxChars <= 2) return `${clean.slice(0, Math.max(0, maxChars - 1))}.`;

  const limit = maxChars - 1;
  const slice = clean.slice(0, limit);

  let cut = -1;
  const minClauseCut = Math.floor(limit * 0.5);
  for (let i = slice.length - 1; i >= minClauseCut; i--) {
    const ch = slice[i];
    const next = clean[i + 1];
    if ((ch === "," || ch === ";" || ch === ":") && (!next || /\s/.test(next))) {
      cut = i;
      break;
    }
  }

  if (cut < 0) {
    const minWordCut = Math.floor(limit * 0.35);
    const spaceIdx = slice.lastIndexOf(" ");
    if (spaceIdx >= minWordCut) {
      cut = spaceIdx;
    }
  }

  let head = (cut > 0 ? slice.slice(0, cut) : slice).trim().replace(/[,;:\s-]+$/, "");
  const withoutTrailingConnector = head.replace(
    /\s+\b(?:and|or|but|the|a|an|to|of|in|on|for|with|at|by|from|that|which|as)$/i,
    "",
  );
  if (withoutTrailingConnector.length >= Math.floor(limit * 0.4)) {
    head = withoutTrailingConnector;
  }

  return ensureSentenceEnding(head);
}

function splitIntoSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    const next = text[i + 1];
    if (next !== undefined && !/\s/.test(next)) continue;

    if (ch === ".") {
      const fragment = text.slice(start, i);
      const lastWordMatch = /([A-Za-z.]+)$/.exec(fragment);
      const lastWord = lastWordMatch?.[1]?.toLowerCase() ?? "";
      if (NON_SPLITTING_ABBREVS.has(lastWord)) continue;
      if (/(?:^|\s)[A-Z]$/.test(fragment)) continue;
    }

    const piece = text.slice(start, i + 1).trim();
    if (piece) sentences.push(piece);
    start = i + 1;
    while (start < text.length && /\s/.test(text[start] ?? "")) {
      start += 1;
    }
    i = start - 1;
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function cleanInlineMarkdown(line: string): string {
  let result = line;

  // Drop images before markdown links so leading "!" is not left behind.
  result = result.replace(/!\[[^\]]*\]\([^)]*\)/g, "");

  // Drop parenthesized markdown file-link lists like ([VoiceTtsService.ts](/abs/path), [Foo.ts](/abs/path)).
  result = result.replace(/\(([^()]*\[[^\]]+\]\([^)]+\)[^()]*)\)/g, (full, inner: string) => {
    let sawFileLink = false;
    const remainder = inner.replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      (linkFull, label: string, url: string) => {
        if (looksLikeFilePathOrUrl(label) || looksLikeLocalFileUrl(url)) {
          sawFileLink = true;
          return "";
        }
        return linkFull;
      },
    );
    if (
      sawFileLink &&
      remainder.replace(/\b(?:see|in|via|from|files?|and|or|lines?|L\d+)\b|[,;:\s&/-]/gi, "") === ""
    ) {
      return "";
    }
    return full;
  });

  // Convert remaining markdown links to their label, or drop file/URL labels.
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_full, label: string, url: string) => {
    const cleanLabel = label.trim().replace(/^`+|`+$/g, "");
    if (!cleanLabel || looksLikeFilePathOrUrl(cleanLabel)) {
      return DROPPED_TOKEN;
    }
    if (looksLikeLocalFileUrl(url) && shouldDropInlineCode(cleanLabel)) {
      return DROPPED_TOKEN;
    }
    return cleanLabel;
  });

  // Remove raw URLs while preserving trailing sentence punctuation.
  result = result.replace(/(?:https?|file):\/\/[^\s<>()]*[^\s<>().,!?;:)\]]/gi, DROPPED_TOKEN);

  // Clean inline code spans.
  result = result.replace(/`([^`\n]+)`/g, (_full, code: string) =>
    shouldDropInlineCode(code) ? DROPPED_TOKEN : code.trim(),
  );

  // Strip bare parenthesized commit hashes like (fb1b318155).
  result = result.replace(
    /\(\s*(?:commit\s+)?([0-9a-fA-F]{7,40}(?:\s*,\s*[0-9a-fA-F]{7,40})*)\s*\)/gi,
    (full, list: string) => {
      const parts = list.split(",").map((part) => part.trim());
      return parts.every(isHexCommitSha) ? "" : full;
    },
  );

  // Collapse runs of dropped tokens and clean surrounding connectors or empty parens.
  result = result.replace(
    new RegExp(`${DROPPED_TOKEN}(?:\\s*(?:,|;|and|or|&)\\s*${DROPPED_TOKEN})+`, "gi"),
    DROPPED_TOKEN,
  );
  result = result.replace(
    new RegExp(`\\(\\s*(?:(?:in|see|via|from|files?)\\s+)?${DROPPED_TOKEN}\\s*\\)`, "gi"),
    "",
  );
  result = result.replace(
    new RegExp(
      `^(?:ran|run|executed|running)\\s+${DROPPED_TOKEN}\\s*(?:[,;:\\u2014\\u2013-]|\\band\\b)\\s*`,
      "i",
    ),
    "",
  );
  result = result.replace(
    new RegExp(
      `^(?:in|at|from|via|into|inside|for|on|to|with|using|see)\\s+${DROPPED_TOKEN}\\s*(?:[,;:]\\s*|\\s+|$)`,
      "i",
    ),
    "",
  );
  result = result.replace(
    new RegExp(
      `\\s+\\b(?:in|at|from|via|into|inside|for|on|to|with|using|see)\\s+${DROPPED_TOKEN}(?=\\s*(?:[.,!?;:]|$|\\b(?:in|at|from|via|with|using|on|to|for|and|or)\\b))`,
      "gi",
    ),
    "",
  );
  result = result.replace(new RegExp(`\\s+\\b(?:and|or)\\s+${DROPPED_TOKEN}`, "gi"), "");
  result = result.replace(new RegExp(`${DROPPED_TOKEN}\\s+\\b(?:and|or)\\b\\s+`, "gi"), "");
  result = result.replaceAll(DROPPED_TOKEN, "");

  // Clean empty or punctuation-only parentheses left behind after stripping.
  result = result.replace(/\(\s*(?:(?:in|see|via|from|files?)\s*)?[,;:\s&-]*\)/gi, "");

  // Strip bold, italic, and strikethrough markers without damaging snake_case words.
  result = result.replace(/\*\*([^*\n]+)\*\*/g, "$1");
  result = result.replace(/__([^_\n]+)__/g, "$1");
  result = result.replace(/~~([^~\n]+)~~/g, "$1");
  result = result.replace(/\*([^*\n]+)\*/g, "$1");
  result = result.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2");

  // Normalize dashes, arrows, and symbols that read poorly aloud.
  result = result.replace(/\s*(?:->|=>|\u2192|\u21D2|\u279C)\s*/g, " to ");
  result = result.replace(/\s*[\u2014\u2013]\s*/g, ", ");
  result = result.replace(/\s+--\s+/g, ", ");
  result = result.replace(/[\u{2600}-\u{27BF}\u{1F300}-\u{1FAFF}]/gu, "");
  result = result.replace(/[`|~^<>[\]{}#*\\]/g, " ");
  result = result.replace(/::+/g, " ");

  // Tidy punctuation spacing.
  result = result.replace(/\s+([.,!?;:])/g, "$1");
  result = result.replace(/,\s*([.!?])/g, "$1");
  result = result.replace(/,\s*,+/g, ", ");
  result = result.replace(/\.{2,}/g, ".");
  result = result.replace(/\s+/g, " ").trim();
  result = result.replace(/^[,;:-]+\s*/, "").trim();

  return result;
}

function stripLeadingHeaderLabel(line: string): string {
  const match =
    /^(?:summary|tl;?dr|overview|changes|what changed|what['’]?s built|what was built|what we built|verification|testing|to test(?: it live)?|how to test|files changed|next(?: steps)?|root cause|fix|solution|result|notes?|updates?|details|status)\s*:\s+(.+)$/i.exec(
      line,
    );
  return match?.[1] ? match[1].trim() : line;
}

function isPureSectionHeader(line: string): boolean {
  const normalized = line
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[:.!?-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return PURE_SECTION_HEADERS.has(normalized);
}

/** Distills coding-agent markdown or error text into 1-2 crisp, natural spoken sentences. */
export function summarizeForVoiceBriefing(
  rawText: string | null | undefined,
  options?: { readonly maxSentences?: number; readonly maxChars?: number },
): string | null {
  if (!rawText) return null;
  const maxSentences = Math.max(1, options?.maxSentences ?? 2);
  const maxChars = Math.max(20, options?.maxChars ?? 240);

  let text = rawText.replace(/\r\n?/g, "\n");
  text = text.replace(/```[\s\S]*?(?:```|$)/g, "\n");
  text = text.replace(/~~~[\s\S]*?(?:~~~|$)/g, "\n");
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");

  const rawLines = text.split("\n");
  const cleanedEntries: Array<{ readonly text: string; readonly standalone: boolean }> = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^\|/.test(trimmed)) continue;
    if (/^:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+$/.test(trimmed)) continue;
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) continue;
    if (STACK_FRAME_LINE_RE.test(rawLine)) continue;

    let line = trimmed.replace(/^(?:>\s*)+/, "");
    const wasHeading = /^#{1,6}\s+/.test(line);
    if (wasHeading) {
      line = line.replace(/^#{1,6}\s+/, "");
    }
    const wasListItem = /^(?:[-*+•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/.test(line);
    if (wasListItem) {
      line = line.replace(/^(?:[-*+•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "");
    }
    const hadBoldNumber = /^(?:\*\*|__)\d{1,2}[.)](?:\*\*|__)\s+/.test(line);
    if (hadBoldNumber) {
      line = line.replace(/^(?:\*\*|__)\d{1,2}[.)](?:\*\*|__)\s+/, "");
    }

    let cleaned: string;
    const boldLabelMatch = LEADING_BOLD_LABEL_COLON_RE.exec(line);
    if (boldLabelMatch) {
      const rawLabel =
        boldLabelMatch[1] ?? boldLabelMatch[2] ?? boldLabelMatch[3] ?? boldLabelMatch[4] ?? "";
      const rawRest = boldLabelMatch[5] ?? "";
      const cleanedRest = cleanInlineMarkdown(rawRest)
        .replace(/^\d{1,2}[.)]\s+/, "")
        .trim();
      if (!cleanedRest || !/[a-zA-Z0-9]/.test(cleanedRest)) continue;

      const cleanedLabel = cleanInlineMarkdown(rawLabel)
        .replace(/^\d{1,2}[.)]\s+/, "")
        .trim();
      const restWords = cleanedRest.split(/\s+/).filter(Boolean).length;
      const labelIsHeader =
        !cleanedLabel ||
        isPureSectionHeader(cleanedLabel) ||
        stripLeadingHeaderLabel(`${cleanedLabel}: placeholder`) === "placeholder";
      cleaned = labelIsHeader || restWords >= 3 ? cleanedRest : `${cleanedLabel}: ${cleanedRest}`;
    } else {
      cleaned = cleanInlineMarkdown(line)
        .replace(/^\d{1,2}[.)]\s+/, "")
        .trim();
    }

    if (!cleaned || !/[a-zA-Z0-9]/.test(cleaned)) continue;
    if (cleaned.endsWith(":") && !/[.!?]/.test(cleaned) && cleaned.length <= 80) continue;
    if (isPureSectionHeader(cleaned)) continue;

    const withoutLabel = stripLeadingHeaderLabel(cleaned)
      .replace(/^\d{1,2}[.)]\s+/, "")
      .trim();
    if (!withoutLabel || !/[a-zA-Z0-9]/.test(withoutLabel)) continue;
    if (isPureSectionHeader(withoutLabel)) continue;

    cleanedEntries.push({
      text: withoutLabel,
      standalone: wasHeading || wasListItem || hadBoldNumber,
    });
  }

  if (cleanedEntries.length === 0) return null;

  const stitchedParts: string[] = [];
  for (let i = 0; i < cleanedEntries.length; i++) {
    const entry = cleanedEntries[i]!;
    const next = cleanedEntries[i + 1];
    const hasTerminalPunct = /[.!?]$/.test(entry.text);
    const continuesProse =
      !entry.standalone &&
      !hasTerminalPunct &&
      next !== undefined &&
      !next.standalone &&
      /^[a-z]/.test(next.text);

    if (continuesProse) {
      stitchedParts.push(entry.text);
    } else {
      stitchedParts.push(ensureSentenceEnding(entry.text));
    }
  }

  const combined = stitchedParts.join(" ").replace(/\s+/g, " ").trim();
  const allSentences = splitIntoSentences(combined)
    .map((sentence) => capitalizeSentence(ensureSentenceEnding(sentence)))
    .filter((sentence) => /[a-zA-Z0-9]{2,}/.test(sentence));

  if (allSentences.length === 0) return null;

  const substantiveSentences = allSentences.filter((sentence) => !isMetaChatterSentence(sentence));
  const sentences = substantiveSentences.length > 0 ? substantiveSentences : allSentences;

  const selected: string[] = [];
  for (const sentence of sentences) {
    if (selected.length >= maxSentences) break;
    if (selected.length === 0) {
      selected.push(
        sentence.length <= maxChars ? sentence : truncateSentenceForSpeech(sentence, maxChars),
      );
      if (sentence.length > maxChars) break;
      continue;
    }
    const candidate = `${selected.join(" ")} ${sentence}`;
    if (candidate.length <= maxChars) {
      selected.push(sentence);
    } else {
      break;
    }
  }

  if (selected.length === 0) return null;
  return ensureSentenceEnding(selected.join(" "));
}

function summarizeErrorForVoice(
  rawError: string | null | undefined,
  maxChars: number,
): string | null {
  if (!rawError) return null;
  const lines = rawError
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line, index) => {
      if (STACK_FRAME_LINE_RE.test(line)) return false;
      if (index > 0 && /^\s*at\s+\S/.test(line)) return false;
      return true;
    });
  const withoutInlineStack = lines
    .join("\n")
    .replace(/\s+at\s+(?:async\s+)?[^\s(]+\s+\([^)]*(?::\d+|native|internal)[^)]*\)/g, "")
    .replace(/^\s*(?:unhandled\s+)?error:\s*/i, "");

  return summarizeForVoiceBriefing(withoutInlineStack, { maxSentences: 1, maxChars });
}

/** Builds a natural spoken briefing when a thread finishes. */
export function buildThreadDoneBriefing(input: {
  readonly title: string;
  readonly assistantText?: string | null;
}): string {
  const title = input.title.trim() || "Your thread";
  const summary = summarizeForVoiceBriefing(input.assistantText, {
    maxSentences: 2,
    maxChars: 180,
  });
  return summary ? `${title} is done. ${summary}` : `${title} is done.`;
}

/** Builds a natural spoken briefing when a thread hits an error. */
export function buildThreadErrorBriefing(input: {
  readonly title: string;
  readonly lastError?: string | null;
  readonly assistantText?: string | null;
}): string {
  const title = input.title.trim() || "Your thread";
  const reason =
    summarizeErrorForVoice(input.lastError, 150) ??
    summarizeErrorForVoice(input.assistantText, 150);
  return reason ? `${title} hit an error. ${reason}` : `${title} hit an error.`;
}

/** Builds a natural spoken briefing when a background merge or deploy succeeds. */
export function buildReleaseDoneBriefing(input: {
  readonly projectTitle: string;
  readonly kind: "merge" | "deploy";
  readonly summary?: string | null;
}): string {
  const project = input.projectTitle.trim() || "Your project";
  const rawDetail = summarizeForVoiceBriefing(input.summary, {
    maxSentences: 1,
    maxChars: 160,
  });
  const detail = rawDetail && !TRIVIAL_RELEASE_SUMMARY_RE.test(rawDetail) ? rawDetail : null;

  if (input.kind === "merge") {
    return detail ? `${project} merged to main. ${detail}` : `${project} merged to main.`;
  }
  return detail ? `${project} deployed. ${detail}` : `${project} deployed.`;
}

/** Builds a natural spoken briefing when a background merge or deploy fails. */
export function buildReleaseErrorBriefing(input: {
  readonly projectTitle: string;
  readonly kind: "merge" | "deploy";
  readonly error?: string | null;
  readonly step?: string | null;
}): string {
  const project = input.projectTitle.trim() || "Your project";
  const reason =
    summarizeErrorForVoice(input.error, 150) ??
    summarizeForVoiceBriefing(input.step, { maxSentences: 1, maxChars: 150 });
  return reason ? `${project} ${input.kind} failed. ${reason}` : `${project} ${input.kind} failed.`;
}
