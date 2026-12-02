export interface ElevenLabsLiveToolCall {
  readonly toolName: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ElevenLabsLiveSessionOptions {
  readonly signedUrl: string;
  readonly voiceId: string;
  readonly firstMessage: string;
  readonly liveContext: string;
  readonly initialPrompt?: string;
  readonly idleTimeoutMs?: number;
  readonly responseTimeoutMs?: number;
  readonly speechHoldTimeoutMs?: number;
  readonly maxDurationMs?: number;
  readonly onStateChange?: (state: "connecting" | "live" | "speaking" | "ended") => void;
  readonly onUserTranscript?: (text: string) => void;
  readonly onAgentResponse?: (text: string) => void;
  readonly onMicLevel?: (level: number) => void;
  readonly onMicReady?: (micLabel: string) => void;
  readonly onToolCall: (call: ElevenLabsLiveToolCall) => Promise<string> | string;
  readonly onError?: (message: string) => void;
  readonly onEnded?: (reason: "completed" | "idle" | "max_duration" | "stopped" | "error") => void;
}

export interface ElevenLabsLiveSessionHandle {
  readonly stop: () => void;
}

type LiveSessionState = "connecting" | "live" | "speaking" | "ended";
type LiveSessionEndReason = "completed" | "idle" | "max_duration" | "stopped" | "error";

const DEFAULT_IDLE_TIMEOUT_MS = 3_500;
const DEFAULT_RESPONSE_TIMEOUT_MS = 10_000;
const DEFAULT_SPEECH_HOLD_TIMEOUT_MS = 10_000;
const MIC_SPEECH_ACTIVE_RMS = 0.025;
const SPEECH_KEEPALIVE_THROTTLE_MS = 250;
const DEFAULT_MAX_DURATION_MS = 90_000;
const TARGET_INPUT_SAMPLE_RATE = 16_000;
const DEFAULT_OUTPUT_SAMPLE_RATE = 16_000;
const MIC_CHUNK_SAMPLES = 1_600;
const PLAYBACK_LOOKAHEAD_SEC = 0.01;
const END_BRIEFING_TAIL_MS = 350;
const END_BRIEFING_MAX_WAIT_MS = 2_500;
const DISMISSIVE_HANGUP_DELAY_MS = 120;
const INITIAL_PROMPT_FALLBACK_MS = 600;
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const PCM_FORMAT_RE = /^pcm_(\d+)$/i;
const WORKLET_PROCESSOR_NAME = "cue-pcm-capture-processor";

const CURLY_APOSTROPHE_RE = /[\u2018\u2019\u2032]/g;
const LIGHT_PUNCTUATION_RE = /[.,!?;:"\u201c\u201d()[\]\u2026\u2013\u2014-]+/g;
const MULTI_SPACE_RE = /\s+/g;
const VOCATIVE_WORDS: ReadonlySet<string> = new Set([
  "bro",
  "mate",
  "man",
  "dude",
  "cue",
  "please",
]);
const LEADING_DISMISSIVE_FILLERS: ReadonlyArray<string> = [
  "all right",
  "alright",
  "yeah",
  "yep",
  "ok",
  "okay",
];

const DISMISSIVE_CLOSING_PHRASES: ReadonlySet<string> = new Set([
  // Short acknowledgements / closures
  "cool",
  "nice",
  "sweet",
  "awesome",
  "great",
  "sounds good",
  "all good",
  "all right",
  "alright",
  "we're good",
  "were good",
  "we're all good",
  "were all good",
  "i'm good",
  "im good",
  "i'm all good",
  "im all good",
  "good",
  "ok",
  "okay",
  "k",
  "mm hmm",
  "mmhmm",
  "mhm",
  "uh huh",
  "got it",
  "gotcha",
  "copy that",
  "roger",
  "all set",
  "i'm all set",
  "im all set",
  "we're all set",
  "were all set",
  // Gratitude / wrap-ups
  "thanks",
  "thank you",
  "cheers",
  "ta",
  "appreciate it",
  // Dismissals
  "leave it",
  "ignore",
  "ignore it",
  "skip",
  "skip it",
  "never mind",
  "nevermind",
  "forget it",
  "forget about it",
  "dismiss",
  "dismiss it",
  "no worries",
  "no problem",
  "don't worry",
  "dont worry",
  // Negatives / nothing else
  "no",
  "nah",
  "nope",
  "no thanks",
  "no thank you",
  "nah thanks",
  "nope thanks",
  "nah i'm good",
  "nah im good",
  "no i'm good",
  "no im good",
  "nope i'm good",
  "nope im good",
  "nah all good",
  "no all good",
  "nothing",
  "nothing else",
  "that's all",
  "thats all",
  "that's it",
  "thats it",
  "all done",
  "done",
  // Goodbyes / explicit hangup
  "bye",
  "bye bye",
  "goodbye",
  "good bye",
  "see ya",
  "see you",
  "see ya later",
  "later",
  "hang up",
  "end call",
  "end the call",
  "shut up",
  "be quiet",
  "stop",
  "stop talking",
  "cancel",
]);

const SORTED_DISMISSIVE_PHRASES: ReadonlyArray<string> = [...DISMISSIVE_CLOSING_PHRASES].toSorted(
  (left, right) => right.length - left.length,
);

function matchesComposedDismissive(remaining: string, depth = 0): boolean {
  if (!remaining) {
    return depth > 0;
  }
  if (depth >= 6) {
    return false;
  }
  if (DISMISSIVE_CLOSING_PHRASES.has(remaining)) {
    return true;
  }
  for (const phrase of SORTED_DISMISSIVE_PHRASES) {
    if (remaining.startsWith(`${phrase} `)) {
      if (matchesComposedDismissive(remaining.slice(phrase.length + 1), depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

export function isDismissiveClosingPhrase(text: string): boolean {
  const normalized = text
    .replace(CURLY_APOSTROPHE_RE, "'")
    .toLowerCase()
    .replace(LIGHT_PUNCTUATION_RE, " ")
    .replace(MULTI_SPACE_RE, " ")
    .trim();

  if (!normalized) {
    return false;
  }

  const words = normalized
    .split(" ")
    .filter((word) => word.length > 0 && !VOCATIVE_WORDS.has(word));
  if (words.length === 0) {
    return false;
  }
  const stripped = words.join(" ");

  if (matchesComposedDismissive(stripped)) {
    return true;
  }

  for (const filler of LEADING_DISMISSIVE_FILLERS) {
    if (stripped.startsWith(`${filler} `)) {
      const rest = stripped.slice(filler.length + 1);
      if (rest.length > 0 && matchesComposedDismissive(rest)) {
        return true;
      }
    }
  }

  return false;
}

const CAPTURE_WORKLET_SOURCE = `
class CuePcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length > 0) {
      this.port.postMessage(channel.slice());
    }
    return true;
  }
}
registerProcessor("${WORKLET_PROCESSOR_NAME}", CuePcmCaptureProcessor);
`;

function floatToPcm16Sample(sample: number): number {
  const finite = Number.isFinite(sample) ? sample : 0;
  const clamped = Math.max(-1, Math.min(1, finite));
  const scaled = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  return Math.max(-0x8000, Math.min(0x7fff, scaled));
}

export function downsampleFloat32ToPcm16(
  samples: Float32Array,
  inputSampleRate: number,
  outputSampleRate = TARGET_INPUT_SAMPLE_RATE,
): Int16Array {
  if (samples.length === 0 || inputSampleRate <= 0 || outputSampleRate <= 0) {
    return new Int16Array(0);
  }

  if (inputSampleRate === outputSampleRate) {
    const output = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      output[i] = floatToPcm16Sample(samples[i] ?? 0);
    }
    return output;
  }

  const ratio = inputSampleRate / outputSampleRate;

  if (ratio < 1) {
    const outputLength = Math.floor(samples.length / ratio);
    const output = new Int16Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const position = i * ratio;
      const lower = Math.floor(position);
      const upper = Math.min(samples.length - 1, lower + 1);
      const fraction = position - lower;
      const interpolated =
        (samples[lower] ?? 0) * (1 - fraction) + (samples[upper] ?? 0) * fraction;
      output[i] = floatToPcm16Sample(interpolated);
    }
    return output;
  }

  const outputLength = Math.floor(samples.length / ratio);
  const output = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j] ?? 0;
    }
    output[i] = floatToPcm16Sample(sum / (end - start));
  }
  return output;
}

export function pcm16ToBase64(pcm: Int16Array): string {
  if (pcm.length === 0) {
    return "";
  }
  const bytes = new Uint8Array(pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i] ?? 0;
    bytes[i * 2] = sample & 0xff;
    bytes[i * 2 + 1] = (sample >> 8) & 0xff;
  }

  let binary = "";
  const chunkSize = 0x2000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToPcm16Float32(base64: string): Float32Array {
  if (!base64) {
    return new Float32Array(0);
  }
  const binary = atob(base64);
  const sampleCount = Math.floor(binary.length / 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let int16 = lo | (hi << 8);
    if (int16 >= 0x8000) {
      int16 -= 0x10000;
    }
    samples[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
  }
  return samples;
}

export function parseElevenLabsAudioFormatSampleRate(format: string | undefined): number {
  if (!format) {
    return DEFAULT_OUTPUT_SAMPLE_RATE;
  }
  const match = PCM_FORMAT_RE.exec(format.trim());
  if (!match?.[1]) {
    return DEFAULT_OUTPUT_SAMPLE_RATE;
  }
  const rate = Number.parseInt(match[1], 10);
  if (!Number.isFinite(rate) || rate < 8_000 || rate > 96_000) {
    return DEFAULT_OUTPUT_SAMPLE_RATE;
  }
  return rate;
}

function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i] ?? 0;
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  return Math.max(0, Math.min(1, Number.isFinite(rms) ? rms : 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getAudioContextCtor():
  | (new (contextOptions?: AudioContextOptions) => AudioContext)
  | undefined {
  const globalWithWebkit = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };
  return globalWithWebkit.AudioContext ?? globalWithWebkit.webkitAudioContext;
}

function createAudioContext(sampleRate?: number): AudioContext | null {
  const AudioContextCtor = getAudioContextCtor();
  if (!AudioContextCtor) {
    return null;
  }
  if (sampleRate !== undefined) {
    try {
      return new AudioContextCtor({ sampleRate });
    } catch {
      return new AudioContextCtor();
    }
  }
  return new AudioContextCtor();
}

function safeCloseAudioContext(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === "closed" || typeof ctx.close !== "function") {
    return;
  }
  try {
    const result = ctx.close();
    if (result && typeof result.catch === "function") {
      void result.catch(() => {});
    }
  } catch {
    // Context may already be closed or torn down.
  }
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore tracks that are already stopped.
    }
  }
}

export function startElevenLabsLiveSession(
  options: ElevenLabsLiveSessionOptions,
): ElevenLabsLiveSessionHandle {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const responseTimeoutMs =
    options.responseTimeoutMs ??
    (options.idleTimeoutMs !== undefined ? idleTimeoutMs : DEFAULT_RESPONSE_TIMEOUT_MS);
  const speechHoldTimeoutMs =
    options.speechHoldTimeoutMs ?? Math.max(idleTimeoutMs, DEFAULT_SPEECH_HOLD_TIMEOUT_MS);
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const initialPrompt = options.initialPrompt?.trim() ?? "";

  let disposed = false;
  let currentState: LiveSessionState = "connecting";
  let outputSampleRate = DEFAULT_OUTPUT_SAMPLE_RATE;
  let nextPlayTime = 0;
  let closingAfterSpeech = false;
  let suppressIncomingAudio = false;
  let lastInterruptionEventId: number | null = null;
  let initialPromptSent = false;
  let lastSpeechKeepaliveAt = 0;

  let ws: WebSocket | null = null;
  let mediaStream: MediaStream | null = null;
  let captureContext: AudioContext | null = null;
  let playbackContext: AudioContext | null = createAudioContext();
  let micSourceNode: MediaStreamAudioSourceNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let scriptProcessorNode: ScriptProcessorNode | null = null;
  let silentGainNode: GainNode | null = null;

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  let endTailTimer: ReturnType<typeof setTimeout> | null = null;
  let endSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  let initialPromptFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const activeSources = new Set<AudioBufferSourceNode>();

  const setState = (next: LiveSessionState) => {
    if (disposed && next !== "ended") {
      return;
    }
    if (currentState === next) {
      return;
    }
    currentState = next;
    options.onStateChange?.(next);
  };

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const clearEndTailTimer = () => {
    if (endTailTimer !== null) {
      clearTimeout(endTailTimer);
      endTailTimer = null;
    }
  };

  const clearInitialPromptFallbackTimer = () => {
    if (initialPromptFallbackTimer !== null) {
      clearTimeout(initialPromptFallbackTimer);
      initialPromptFallbackTimer = null;
    }
  };

  const clearAllTimers = () => {
    clearIdleTimer();
    clearEndTailTimer();
    clearInitialPromptFallbackTimer();
    if (maxDurationTimer !== null) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (endSafetyTimer !== null) {
      clearTimeout(endSafetyTimer);
      endSafetyTimer = null;
    }
  };

  const stopAllPlaybackSources = () => {
    for (const source of activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Source may already be stopped.
      }
      try {
        source.disconnect();
      } catch {
        // Source may already be disconnected.
      }
    }
    activeSources.clear();
    nextPlayTime = 0;
  };

  const teardown = (reason: LiveSessionEndReason) => {
    if (disposed) {
      return;
    }
    disposed = true;
    clearAllTimers();
    stopAllPlaybackSources();

    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      } catch {
        // Ignore already disconnected worklet.
      }
      workletNode = null;
    }
    if (scriptProcessorNode) {
      try {
        scriptProcessorNode.onaudioprocess = null;
        scriptProcessorNode.disconnect();
      } catch {
        // Ignore already disconnected processor.
      }
      scriptProcessorNode = null;
    }
    if (micSourceNode) {
      try {
        micSourceNode.disconnect();
      } catch {
        // Ignore already disconnected source.
      }
      micSourceNode = null;
    }
    if (silentGainNode) {
      try {
        silentGainNode.disconnect();
      } catch {
        // Ignore already disconnected gain node.
      }
      silentGainNode = null;
    }

    stopMediaStream(mediaStream);
    mediaStream = null;

    safeCloseAudioContext(captureContext);
    captureContext = null;
    safeCloseAudioContext(playbackContext);
    playbackContext = null;

    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN) {
        try {
          ws.close();
        } catch {
          // Ignore close errors during teardown.
        }
      }
      ws = null;
    }

    setState("ended");
    options.onEnded?.(reason);
  };

  const armIdleTimer = (timeoutMs = idleTimeoutMs) => {
    clearIdleTimer();
    if (disposed || closingAfterSpeech || idleTimeoutMs <= 0 || timeoutMs <= 0) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = null;
      teardown("idle");
    }, timeoutMs);
  };

  const scheduleEndAfterTail = (delayMs = END_BRIEFING_TAIL_MS) => {
    clearEndTailTimer();
    if (disposed) {
      return;
    }
    endTailTimer = setTimeout(() => {
      endTailTimer = null;
      teardown("completed");
    }, delayMs);
  };

  const sendJson = (payload: unknown): boolean => {
    if (disposed || !ws || ws.readyState !== WS_OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  const sendInitialPromptOnce = () => {
    if (disposed || initialPromptSent || !initialPrompt) {
      return;
    }
    clearInitialPromptFallbackTimer();
    if (sendJson({ type: "user_message", text: initialPrompt })) {
      initialPromptSent = true;
      armIdleTimer(responseTimeoutMs);
    }
  };

  const scheduleAudioPlayback = (base64: string) => {
    if (disposed || !base64) {
      return;
    }
    let samples: Float32Array;
    try {
      samples = base64ToPcm16Float32(base64);
    } catch {
      return;
    }
    if (samples.length === 0) {
      return;
    }

    if (!playbackContext) {
      playbackContext = createAudioContext();
    }
    if (!playbackContext) {
      return;
    }

    if (playbackContext.state === "suspended" && typeof playbackContext.resume === "function") {
      try {
        const res = playbackContext.resume();
        if (res && typeof res.catch === "function") {
          void res.catch(() => {});
        }
      } catch {
        // Playback resume can fail if autoplay is blocked.
      }
    }

    clearIdleTimer();
    clearEndTailTimer();

    const buffer = playbackContext.createBuffer(1, samples.length, outputSampleRate);
    buffer.getChannelData(0).set(samples);

    const source = playbackContext.createBufferSource();
    source.buffer = buffer;
    source.connect(playbackContext.destination);

    const startTime = Math.max(playbackContext.currentTime + PLAYBACK_LOOKAHEAD_SEC, nextPlayTime);
    const durationSec =
      typeof buffer.duration === "number" && buffer.duration > 0
        ? buffer.duration
        : samples.length / outputSampleRate;
    nextPlayTime = startTime + durationSec;

    activeSources.add(source);
    setState("speaking");

    source.onended = () => {
      activeSources.delete(source);
      try {
        source.disconnect();
      } catch {
        // Ignore already disconnected source.
      }
      if (disposed) {
        return;
      }
      if (activeSources.size === 0) {
        if (closingAfterSpeech) {
          scheduleEndAfterTail();
        } else {
          setState("live");
          armIdleTimer();
        }
      }
    };

    source.start(startTime);
  };

  const handleClientToolCall = async (toolCall: Record<string, unknown>) => {
    const toolCallId = typeof toolCall.tool_call_id === "string" ? toolCall.tool_call_id : "";
    const toolName = typeof toolCall.tool_name === "string" ? toolCall.tool_name : "";
    const parameters = isRecord(toolCall.parameters) ? toolCall.parameters : {};

    if (!toolCallId || !toolName) {
      return;
    }

    clearIdleTimer();

    let resultText = "";
    let isError = false;
    try {
      resultText = await options.onToolCall({ toolName, parameters });
    } catch (error) {
      isError = true;
      resultText = error instanceof Error ? error.message : String(error);
    }

    if (disposed) {
      return;
    }

    sendJson({
      type: "client_tool_result",
      tool_call_id: toolCallId,
      result: resultText,
      is_error: isError,
    });

    if (toolName === "end_briefing") {
      closingAfterSpeech = true;
      clearIdleTimer();
      if (endSafetyTimer === null) {
        endSafetyTimer = setTimeout(() => {
          endSafetyTimer = null;
          teardown("completed");
        }, END_BRIEFING_MAX_WAIT_MS);
      }
      if (activeSources.size === 0 && endTailTimer === null) {
        scheduleEndAfterTail();
      }
      return;
    }

    if (activeSources.size === 0) {
      armIdleTimer(responseTimeoutMs);
    }
  };

  const handleServerMessage = (rawData: unknown) => {
    if (disposed || typeof rawData !== "string") {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (!isRecord(parsed) || typeof parsed.type !== "string") {
      return;
    }

    switch (parsed.type) {
      case "conversation_initiation_metadata": {
        const meta = isRecord(parsed.conversation_initiation_metadata_event)
          ? parsed.conversation_initiation_metadata_event
          : parsed;
        const format =
          typeof meta.agent_output_audio_format === "string"
            ? meta.agent_output_audio_format
            : undefined;
        outputSampleRate = parseElevenLabsAudioFormatSampleRate(format);
        sendInitialPromptOnce();
        return;
      }
      case "audio": {
        if (suppressIncomingAudio) {
          return;
        }
        const audioEvent = isRecord(parsed.audio_event) ? parsed.audio_event : null;
        const eventId = audioEvent?.event_id;
        if (
          lastInterruptionEventId !== null &&
          typeof eventId === "number" &&
          Number.isFinite(eventId) &&
          eventId <= lastInterruptionEventId
        ) {
          return;
        }
        const base64 =
          audioEvent && typeof audioEvent.audio_base_64 === "string"
            ? audioEvent.audio_base_64
            : "";
        if (base64) {
          scheduleAudioPlayback(base64);
        }
        return;
      }
      case "interruption": {
        const interruptionEvent = isRecord(parsed.interruption_event)
          ? parsed.interruption_event
          : null;
        const eventId = interruptionEvent?.event_id;
        if (typeof eventId === "number" && Number.isFinite(eventId)) {
          lastInterruptionEventId =
            lastInterruptionEventId === null ? eventId : Math.max(lastInterruptionEventId, eventId);
        }
        stopAllPlaybackSources();
        if (closingAfterSpeech) {
          teardown("completed");
        } else {
          setState("live");
          armIdleTimer(speechHoldTimeoutMs);
        }
        return;
      }
      case "ping": {
        const pingEvent = isRecord(parsed.ping_event) ? parsed.ping_event : null;
        const eventId = pingEvent?.event_id;
        if (typeof eventId === "number" || typeof eventId === "string") {
          sendJson({ type: "pong", event_id: eventId });
        }
        return;
      }
      case "user_transcript": {
        const transcriptEvent = isRecord(parsed.user_transcription_event)
          ? parsed.user_transcription_event
          : null;
        const text =
          transcriptEvent && typeof transcriptEvent.user_transcript === "string"
            ? transcriptEvent.user_transcript
            : "";
        if (text) {
          options.onUserTranscript?.(text);
          if (disposed) {
            return;
          }
          if (!closingAfterSpeech && isDismissiveClosingPhrase(text)) {
            closingAfterSpeech = true;
            suppressIncomingAudio = true;
            stopAllPlaybackSources();
            clearIdleTimer();
            scheduleEndAfterTail(DISMISSIVE_HANGUP_DELAY_MS);
            return;
          }
          if (activeSources.size === 0 && !closingAfterSpeech) {
            armIdleTimer(responseTimeoutMs);
          } else {
            clearIdleTimer();
          }
        }
        return;
      }
      case "agent_response": {
        const responseEvent = isRecord(parsed.agent_response_event)
          ? parsed.agent_response_event
          : null;
        const text =
          responseEvent && typeof responseEvent.agent_response === "string"
            ? responseEvent.agent_response
            : "";
        if (text) {
          options.onAgentResponse?.(text);
        }
        return;
      }
      case "client_tool_call": {
        if (isRecord(parsed.client_tool_call)) {
          void handleClientToolCall(parsed.client_tool_call);
        }
        return;
      }
      default:
        return;
    }
  };

  const startMicrophoneCapture = async () => {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
      options.onError?.("Microphone capture is unavailable in this environment.");
      teardown("error");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (error) {
      if (disposed) {
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      options.onError?.(`Microphone permission failed: ${message}`);
      teardown("error");
      return;
    }

    if (disposed) {
      stopMediaStream(stream);
      return;
    }
    mediaStream = stream;

    const audioTrack =
      typeof stream.getAudioTracks === "function"
        ? stream.getAudioTracks()[0]
        : stream.getTracks()[0];
    options.onMicReady?.(audioTrack?.label || "Default mic");

    const ctx = createAudioContext(TARGET_INPUT_SAMPLE_RATE);
    if (!ctx) {
      return;
    }
    captureContext = ctx;

    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        const res = ctx.resume();
        if (res && typeof res.catch === "function") {
          void res.catch(() => {});
        }
      } catch {
        // Capture context resume can fail without user gesture.
      }
    }

    if (typeof ctx.createMediaStreamSource !== "function") {
      return;
    }
    micSourceNode = ctx.createMediaStreamSource(stream);

    const inputSampleRate =
      typeof ctx.sampleRate === "number" && ctx.sampleRate > 0
        ? ctx.sampleRate
        : TARGET_INPUT_SAMPLE_RATE;
    const inputChunkSamples = Math.max(
      1,
      Math.round((inputSampleRate * MIC_CHUNK_SAMPLES) / TARGET_INPUT_SAMPLE_RATE),
    );
    const pendingInput = new Float32Array(inputChunkSamples);
    let pendingOffset = 0;

    const pushMicSamples = (samples: Float32Array) => {
      if (disposed || !ws || ws.readyState !== WS_OPEN) {
        return;
      }
      let readOffset = 0;
      while (readOffset < samples.length) {
        const toCopy = Math.min(samples.length - readOffset, inputChunkSamples - pendingOffset);
        pendingInput.set(samples.subarray(readOffset, readOffset + toCopy), pendingOffset);
        pendingOffset += toCopy;
        readOffset += toCopy;

        if (pendingOffset === inputChunkSamples) {
          const rmsLevel = computeRmsLevel(pendingInput);
          options.onMicLevel?.(rmsLevel);
          // Keep the session alive while the user is actively talking so idle timeout never cuts them off mid-sentence.
          if (currentState === "live" && !closingAfterSpeech && rmsLevel >= MIC_SPEECH_ACTIVE_RMS) {
            const now = Date.now();
            if (now - lastSpeechKeepaliveAt >= SPEECH_KEEPALIVE_THROTTLE_MS) {
              lastSpeechKeepaliveAt = now;
              armIdleTimer(speechHoldTimeoutMs);
            }
          }
          const pcm = downsampleFloat32ToPcm16(
            pendingInput,
            inputSampleRate,
            TARGET_INPUT_SAMPLE_RATE,
          );
          const base64 = pcm16ToBase64(pcm);
          if (base64) {
            sendJson({ user_audio_chunk: base64 });
          }
          pendingOffset = 0;
        }
      }
    };

    // Route capture nodes through a muted gain node so Chromium pulls audio without sidetone.
    const connectToMutedOutput = (node: AudioNode) => {
      if (typeof ctx.createGain === "function" && ctx.destination) {
        silentGainNode = ctx.createGain();
        silentGainNode.gain.value = 0;
        node.connect(silentGainNode);
        silentGainNode.connect(ctx.destination);
      }
    };

    let workletAttached = false;
    if (
      ctx.audioWorklet &&
      typeof ctx.audioWorklet.addModule === "function" &&
      typeof globalThis.AudioWorkletNode === "function" &&
      typeof Blob === "function" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function"
    ) {
      const blob = new Blob([CAPTURE_WORKLET_SOURCE], { type: "application/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(blobUrl);
        if (disposed) {
          return;
        }
        const node = new globalThis.AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME);
        workletNode = node;
        node.port.onmessage = (event: MessageEvent) => {
          if (disposed) {
            return;
          }
          if (event.data instanceof Float32Array && event.data.length > 0) {
            pushMicSamples(event.data);
          }
        };
        micSourceNode.connect(node);
        connectToMutedOutput(node);
        workletAttached = true;
      } catch {
        workletAttached = false;
      } finally {
        if (typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(blobUrl);
        }
      }
    }

    if (!workletAttached && !disposed && typeof ctx.createScriptProcessor === "function") {
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      scriptProcessorNode = processor;
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (disposed) {
          return;
        }
        const channel = event.inputBuffer.getChannelData(0);
        if (channel.length > 0) {
          pushMicSamples(channel);
        }
      };
      micSourceNode.connect(processor);
      connectToMutedOutput(processor);
    }
  };

  options.onStateChange?.("connecting");

  if (maxDurationMs > 0) {
    maxDurationTimer = setTimeout(() => {
      maxDurationTimer = null;
      teardown("max_duration");
    }, maxDurationMs);
  }

  try {
    ws = new WebSocket(options.signedUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    options.onError?.(`Failed to open ElevenLabs WebSocket: ${message}`);
    teardown("error");
    return {
      stop: () => {
        teardown("stopped");
      },
    };
  }

  ws.onopen = () => {
    if (disposed) {
      return;
    }
    sendJson({
      type: "conversation_initiation_client_data",
      dynamic_variables: {
        first_message: options.firstMessage,
        live_context: options.liveContext,
      },
      conversation_config_override: {
        agent: { first_message: options.firstMessage },
        tts: { voice_id: options.voiceId },
      },
    });
    if (initialPrompt) {
      initialPromptFallbackTimer = setTimeout(() => {
        initialPromptFallbackTimer = null;
        sendInitialPromptOnce();
      }, INITIAL_PROMPT_FALLBACK_MS);
    }
    setState("live");
    armIdleTimer(initialPrompt ? responseTimeoutMs : idleTimeoutMs);
    void startMicrophoneCapture();
  };

  ws.onmessage = (event: MessageEvent) => {
    handleServerMessage(event.data);
  };

  ws.onerror = () => {
    if (disposed) {
      return;
    }
    options.onError?.("ElevenLabs live voice connection error.");
    teardown("error");
  };

  ws.onclose = (event: CloseEvent) => {
    if (disposed) {
      return;
    }
    if (closingAfterSpeech || event.wasClean || event.code === 1000) {
      teardown("completed");
      return;
    }
    const reason = event.reason || `ElevenLabs live voice closed unexpectedly (${event.code}).`;
    options.onError?.(reason);
    teardown("error");
  };

  return {
    stop: () => {
      teardown("stopped");
    },
  };
}
