import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  base64ToPcm16Float32,
  downsampleFloat32ToPcm16,
  isDismissiveClosingPhrase,
  parseElevenLabsAudioFormatSampleRate,
  pcm16ToBase64,
  startElevenLabsLiveSession,
} from "./elevenLabsLive.ts";

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState: number = MockWebSocket.CONNECTING;
  readonly sent: string[] = [];
  closeCalls = 0;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = MockWebSocket.CLOSED;
  }

  emitOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.({} as Event);
  }

  emitJson(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  emitClose(code = 1000, reason = "", wasClean = true): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean } as CloseEvent);
  }
}

interface MockBufferSource {
  buffer: { duration: number; sampleRate: number; length: number } | null;
  onended: (() => void) | null;
  startedAt: number | null;
  stopped: boolean;
  disconnected: boolean;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

interface MockScriptProcessor {
  onaudioprocess: ((event: AudioProcessingEvent) => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];

  readonly sampleRate: number;
  currentTime = 0;
  state: AudioContextState = "running";
  readonly destination = {} as AudioDestinationNode;
  readonly sources: MockBufferSource[] = [];
  readonly scriptProcessors: MockScriptProcessor[] = [];
  closed = false;

  constructor(options?: AudioContextOptions) {
    this.sampleRate = options?.sampleRate ?? 48_000;
    MockAudioContext.instances.push(this);
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    const channelData = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => channelData,
    };
  }

  createBufferSource() {
    const source: MockBufferSource = {
      buffer: null,
      onended: null,
      startedAt: null,
      stopped: false,
      disconnected: false,
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        source.disconnected = true;
      }),
      start: vi.fn((when = 0) => {
        source.startedAt = when;
      }),
      stop: vi.fn(() => {
        source.stopped = true;
      }),
    };
    this.sources.push(source);
    return source;
  }

  createMediaStreamSource() {
    return {
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createGain() {
    return {
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createScriptProcessor() {
    const processor: MockScriptProcessor = {
      onaudioprocess: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    this.scriptProcessors.push(processor);
    return processor;
  }

  resume = vi.fn(async () => {
    this.state = "running";
  });

  close = vi.fn(async () => {
    this.closed = true;
    this.state = "closed";
  });
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("elevenLabsLive audio helpers", () => {
  it("downsamples 48kHz Float32 to 16kHz PCM16 with clamping and exact length", () => {
    const input = new Float32Array(4_800);
    input[0] = 1.8;
    input[1] = 1.8;
    input[2] = 1.8;
    input[3] = -2.5;
    input[4] = -2.5;
    input[5] = -2.5;
    input[6] = 0.25;
    input[7] = 0.5;
    input[8] = 0.75;

    const pcm = downsampleFloat32ToPcm16(input, 48_000, 16_000);
    expect(pcm).toBeInstanceOf(Int16Array);
    expect(pcm.length).toBe(1_600);
    expect(pcm[0]).toBe(32_767);
    expect(pcm[1]).toBe(-32_768);
    expect(pcm[2]).toBe(Math.round(0.5 * 32_767));
    expect(pcm[3]).toBe(0);
  });

  it("round-trips PCM16 through base64 to Float32 accurately", () => {
    const original = new Int16Array([0, 16_384, -16_384, 32_767, -32_768, 1_234, -9_876]);
    const encoded = pcm16ToBase64(original);
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = base64ToPcm16Float32(encoded);
    expect(decoded.length).toBe(original.length);
    expect(decoded[0]).toBe(0);
    expect(decoded[3]).toBeCloseTo(1, 5);
    expect(decoded[4]).toBe(-1);

    const reencoded = downsampleFloat32ToPcm16(decoded, 16_000, 16_000);
    expect(Array.from(reencoded)).toEqual(Array.from(original));
  });

  it("parses ElevenLabs audio format sample rates with 16kHz fallback", () => {
    expect(parseElevenLabsAudioFormatSampleRate("pcm_16000")).toBe(16_000);
    expect(parseElevenLabsAudioFormatSampleRate("pcm_24000")).toBe(24_000);
    expect(parseElevenLabsAudioFormatSampleRate("pcm_22050")).toBe(22_050);
    expect(parseElevenLabsAudioFormatSampleRate("pcm_44100")).toBe(44_100);
    expect(parseElevenLabsAudioFormatSampleRate(undefined)).toBe(16_000);
    expect(parseElevenLabsAudioFormatSampleRate("ulaw_8000")).toBe(16_000);
    expect(parseElevenLabsAudioFormatSampleRate("pcm_999999")).toBe(16_000);
  });
});

describe("isDismissiveClosingPhrase", () => {
  it.each([
    "cool",
    "cool.",
    "Cool!",
    "cool thanks",
    "cool, thanks!",
    "cool thanks bro",
    "nice",
    "sweet",
    "awesome",
    "great",
    "sounds good",
    "all good",
    "all good, mate.",
    "we're good",
    "we\u2019re good",
    "i'm good",
    "I\u2019m good.",
    "im good",
    "good",
    "ok",
    "okay",
    "k",
    "got it",
    "gotcha",
    "copy that",
    "roger",
    "thanks",
    "thank you",
    "cheers",
    "ta",
    "appreciate it",
    "thanks cue",
    "cheers bro",
    "thanks man",
    "leave it",
    "ignore",
    "ignore it",
    "skip",
    "skip it",
    "never mind",
    "nevermind",
    "forget it",
    "dismiss",
    "no worries",
    "no",
    "nah",
    "nope",
    "no thanks",
    "nah I'm good",
    "nah I\u2019m good.",
    "nothing",
    "nothing else",
    "that's all",
    "that's it",
    "thats all",
    "all done",
    "done",
    "bye",
    "goodbye",
    "see ya",
    "later",
    "hang up",
    "end call",
    "end the call",
    "shut up",
    "be quiet",
    "stop",
    "stop talking",
    "stop talking please",
    "cancel",
    "cancel please",
  ])("returns true for dismissive/closing utterance %j", (phrase) => {
    expect(isDismissiveClosingPhrase(phrase)).toBe(true);
  });

  it.each([
    "cool, merge it",
    "nice, deploy that",
    "ok open halo",
    "okay switch to opus",
    "thanks, can you reply to it",
    "no, switch to sonnet",
    "no, switch to opus",
    "nah open settings",
    "stop the thread",
    "stop halo",
    "done, now merge it",
    "wait",
    "what happened",
    "tell it to fix the bug",
    "yes",
    "yeah",
    "yep",
    "sure",
    "yes please",
    "yes thanks",
    "do it",
    "do it please",
    "bro",
    "mate",
    "man",
    "cue",
    "please",
    "hey cue",
    "",
    "   ",
    "...",
  ])("returns false for command or non-closing utterance %j", (phrase) => {
    expect(isDismissiveClosingPhrase(phrase)).toBe(false);
  });
});

describe("startElevenLabsLiveSession", () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalAudioContext = globalThis.AudioContext;
  const originalNavigator = globalThis.navigator;

  let stopTrack: ReturnType<typeof vi.fn>;
  let getUserMedia: ReturnType<typeof vi.fn>;
  let trackLabel: string;

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    MockAudioContext.instances = [];
    trackLabel = "MacBook Pro Microphone";
    stopTrack = vi.fn();
    const mockTrack = {
      get label() {
        return trackLabel;
      },
      stop: stopTrack,
    };
    getUserMedia = vi.fn(async () => ({
      getTracks: () => [mockTrack],
      getAudioTracks: () => [mockTrack],
    }));

    Object.defineProperty(globalThis, "WebSocket", {
      value: MockWebSocket,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "AudioContext", {
      value: MockAudioContext,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: { mediaDevices: { getUserMedia } },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "WebSocket", {
      value: originalWebSocket,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "AudioContext", {
      value: originalAudioContext,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
  });

  it("sends conversation_initiation_client_data handshake, emits mic label/level, and streams PCM chunks", async () => {
    const states: string[] = [];
    const micLabels: string[] = [];
    const micLevels: number[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?signed=1",
      voiceId: "voice_abc",
      firstMessage: "Hey Luke, your PR is green.",
      liveContext: "Branch feat/voice ready to merge",
      onStateChange: (state) => states.push(state),
      onMicReady: (label) => micLabels.push(label),
      onMicLevel: (level) => micLevels.push(level),
      onToolCall: () => "ok",
    });

    expect(states).toEqual(["connecting"]);
    const ws = MockWebSocket.instances[0];
    expect(ws?.url).toBe("wss://api.elevenlabs.io/v1/convai/conversation?signed=1");

    ws?.emitOpen();
    await flushMicrotasks();

    expect(states).toEqual(["connecting", "live"]);
    expect(JSON.parse(ws?.sent[0] ?? "{}")).toEqual({
      type: "conversation_initiation_client_data",
      dynamic_variables: {
        first_message: "Hey Luke, your PR is green.",
        live_context: "Branch feat/voice ready to merge",
      },
      conversation_config_override: {
        agent: { first_message: "Hey Luke, your PR is green." },
        tts: { voice_id: "voice_abc" },
      },
    });

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    expect(micLabels).toEqual(["MacBook Pro Microphone"]);

    const captureCtx = MockAudioContext.instances[1];
    const processor = captureCtx?.scriptProcessors[0];
    expect(processor?.onaudioprocess).toBeTypeOf("function");

    const samples = new Float32Array(1_600).fill(0.5);
    processor?.onaudioprocess?.({
      inputBuffer: { getChannelData: () => samples },
    } as unknown as AudioProcessingEvent);

    expect(micLevels).toHaveLength(1);
    expect(micLevels[0]).toBeCloseTo(0.5, 4);

    const chunkPayload = JSON.parse(ws?.sent[1] ?? "{}") as { user_audio_chunk?: string };
    expect(typeof chunkPayload.user_audio_chunk).toBe("string");
    expect(base64ToPcm16Float32(chunkPayload.user_audio_chunk ?? "").length).toBe(1_600);

    handle.stop();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it("falls back to Default mic label when track label is empty", async () => {
    trackLabel = "";
    const micLabels: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onMicReady: (label) => micLabels.push(label),
      onToolCall: () => "ok",
    });

    MockWebSocket.instances[0]?.emitOpen();
    await flushMicrotasks();

    expect(micLabels).toEqual(["Default mic"]);
    handle.stop();
  });

  it("replies pong immediately with matching event_id on ping", () => {
    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    ws.emitJson({ type: "ping", ping_event: { event_id: 42, ping_ms: 15 } });

    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({ type: "pong", event_id: 42 });
    handle.stop();
  });

  it("executes client_tool_call and replies with client_tool_result", async () => {
    const onToolCall = vi.fn(async ({ toolName, parameters }) => {
      return `ran:${toolName}:${String(parameters.action)}`;
    });

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onToolCall,
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    ws.emitJson({
      type: "client_tool_call",
      client_tool_call: {
        tool_call_id: "call_123",
        tool_name: "run_thread_action",
        parameters: { action: "merge" },
      },
    });
    await flushMicrotasks();

    expect(onToolCall).toHaveBeenCalledWith({
      toolName: "run_thread_action",
      parameters: { action: "merge" },
    });
    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      type: "client_tool_result",
      tool_call_id: "call_123",
      result: "ran:run_thread_action:merge",
      is_error: false,
    });

    handle.stop();
  });

  it("ends cleanly with reason completed and stops mic tracks after end_briefing tool call", async () => {
    const ended: string[] = [];
    const states: string[] = [];

    startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onStateChange: (state) => states.push(state),
      onEnded: (reason) => ended.push(reason),
      onToolCall: () => "closing",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    const audioBase64 = pcm16ToBase64(new Int16Array(1_600));
    ws.emitJson({
      type: "conversation_initiation_metadata",
      conversation_initiation_metadata_event: { agent_output_audio_format: "pcm_24000" },
    });
    ws.emitJson({ type: "audio", audio_event: { audio_base_64: audioBase64 } });

    ws.emitJson({
      type: "client_tool_call",
      client_tool_call: {
        tool_call_id: "call_end",
        tool_name: "end_briefing",
        parameters: {},
      },
    });
    await flushMicrotasks();

    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      type: "client_tool_result",
      tool_call_id: "call_end",
      result: "closing",
      is_error: false,
    });
    expect(ended).toEqual([]);

    const playbackCtx = MockAudioContext.instances[0]!;
    expect(playbackCtx.sources).toHaveLength(1);
    expect(playbackCtx.sources[0]?.buffer?.sampleRate).toBe(24_000);

    playbackCtx.sources[0]?.onended?.();
    vi.advanceTimersByTime(349);
    expect(ended).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(ended).toEqual(["completed"]);
    expect(states[states.length - 1]).toBe("ended");
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(ws.closeCalls).toBe(1);
  });

  it("stops active playback audio sources immediately on interruption", () => {
    const states: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onStateChange: (state) => states.push(state),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();

    const chunk = pcm16ToBase64(new Int16Array([1000, -1000, 2000, -2000]));
    ws.emitJson({ type: "audio", audio_event: { audio_base_64: chunk } });
    ws.emitJson({ type: "audio", audio_event: { audio_base_64: chunk } });

    const playbackCtx = MockAudioContext.instances[0]!;
    expect(playbackCtx.sources).toHaveLength(2);
    expect(states).toEqual(["connecting", "live", "speaking"]);

    ws.emitJson({ type: "interruption" });

    for (const source of playbackCtx.sources) {
      expect(source.stop).toHaveBeenCalledTimes(1);
      expect(source.disconnect).toHaveBeenCalledTimes(1);
    }
    expect(states).toEqual(["connecting", "live", "speaking", "live"]);

    handle.stop();
  });

  it("ends cleanly on idle timeout and stops mic tracks", async () => {
    const ended: string[] = [];
    const transcripts: string[] = [];

    startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      idleTimeoutMs: 5_000,
      onUserTranscript: (text) => transcripts.push(text),
      onEnded: (reason) => ended.push(reason),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    const chunk = pcm16ToBase64(new Int16Array(800));
    ws.emitJson({ type: "audio", audio_event: { audio_base_64: chunk } });
    MockAudioContext.instances[0]?.sources[0]?.onended?.();

    vi.advanceTimersByTime(4_000);
    expect(ended).toEqual([]);

    ws.emitJson({
      type: "user_transcript",
      user_transcription_event: { user_transcript: "merge it" },
    });
    expect(transcripts).toEqual(["merge it"]);

    vi.advanceTimersByTime(4_999);
    expect(ended).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(ended).toEqual(["idle"]);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(ws.closeCalls).toBe(1);
  });

  it("reports tool errors with is_error=true, emits agent_response, and enforces maxDurationMs", async () => {
    const ended: string[] = [];
    const responses: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      idleTimeoutMs: 60_000,
      maxDurationMs: 10_000,
      onAgentResponse: (text) => responses.push(text),
      onEnded: (reason) => ended.push(reason),
      onToolCall: async () => {
        throw new Error("merge conflict");
      },
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    ws.emitJson({
      type: "agent_response",
      agent_response_event: { agent_response: "Merging now." },
    });
    expect(responses).toEqual(["Merging now."]);

    ws.emitJson({
      type: "client_tool_call",
      client_tool_call: {
        tool_call_id: "call_err",
        tool_name: "run_thread_action",
        parameters: { action: "merge" },
      },
    });
    await flushMicrotasks();

    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      type: "client_tool_result",
      tool_call_id: "call_err",
      result: "merge conflict",
      is_error: true,
    });

    vi.advanceTimersByTime(10_000);
    expect(ended).toEqual(["max_duration"]);
    expect(stopTrack).toHaveBeenCalledTimes(1);

    handle.stop();
    expect(ended).toEqual(["max_duration"]);
  });

  it("sends initialPrompt as user_message once right after conversation_initiation_metadata", () => {
    const prompt = "Give Luke a quick 1-2 sentence spoken update on what just happened.";

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "",
      liveContext: 'Focus thread: "Voice refactor".\nLatest update: Switched live briefings.',
      initialPrompt: prompt,
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();

    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0] ?? "{}")).toEqual({
      type: "conversation_initiation_client_data",
      dynamic_variables: {
        first_message: "",
        live_context: 'Focus thread: "Voice refactor".\nLatest update: Switched live briefings.',
      },
      conversation_config_override: {
        agent: { first_message: "" },
        tts: { voice_id: "v1" },
      },
    });

    ws.emitJson({
      type: "conversation_initiation_metadata",
      conversation_initiation_metadata_event: { agent_output_audio_format: "pcm_16000" },
    });

    expect(ws.sent).toHaveLength(2);
    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      type: "user_message",
      text: prompt,
    });

    // Duplicate metadata or fallback timer must not re-send initialPrompt.
    ws.emitJson({
      type: "conversation_initiation_metadata",
      conversation_initiation_metadata_event: { agent_output_audio_format: "pcm_16000" },
    });
    vi.advanceTimersByTime(1_000);
    expect(ws.sent).toHaveLength(2);

    handle.stop();
  });

  it("sends initialPrompt via short fallback timer if conversation_initiation_metadata does not arrive", () => {
    const prompt = "Give Luke a casual update.";

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "",
      liveContext: "Focus thread: Build.",
      initialPrompt: prompt,
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    expect(ws.sent).toHaveLength(1);

    vi.advanceTimersByTime(600);
    expect(ws.sent).toHaveLength(2);
    expect(JSON.parse(ws.sent[1] ?? "{}")).toEqual({
      type: "user_message",
      text: prompt,
    });

    handle.stop();
  });

  it("auto-hangs up immediately on dismissive user_transcript, stops playback, and suppresses subsequent audio", async () => {
    const ended: string[] = [];
    const transcripts: string[] = [];

    startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onUserTranscript: (text) => transcripts.push(text),
      onEnded: (reason) => ended.push(reason),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    const chunk = pcm16ToBase64(new Int16Array([1000, -1000, 2000, -2000]));
    ws.emitJson({ type: "audio", audio_event: { event_id: 1, audio_base_64: chunk } });

    const playbackCtx = MockAudioContext.instances[0]!;
    expect(playbackCtx.sources).toHaveLength(1);

    ws.emitJson({
      type: "user_transcript",
      user_transcription_event: { user_transcript: "All good." },
    });

    expect(transcripts).toEqual(["All good."]);
    expect(playbackCtx.sources[0]?.stop).toHaveBeenCalledTimes(1);
    expect(playbackCtx.sources[0]?.disconnect).toHaveBeenCalledTimes(1);

    // LLM audio arriving during the 120ms close window must be suppressed.
    ws.emitJson({ type: "audio", audio_event: { event_id: 2, audio_base_64: chunk } });
    expect(playbackCtx.sources).toHaveLength(1);

    vi.advanceTimersByTime(119);
    expect(ended).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(ended).toEqual(["completed"]);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(ws.closeCalls).toBe(1);
  });

  it("does not auto-hangup on non-dismissive user_transcript containing a command", async () => {
    const ended: string[] = [];
    const transcripts: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      idleTimeoutMs: 5_000,
      onUserTranscript: (text) => transcripts.push(text),
      onEnded: (reason) => ended.push(reason),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    ws.emitJson({
      type: "user_transcript",
      user_transcription_event: { user_transcript: "cool, merge it" },
    });

    expect(transcripts).toEqual(["cool, merge it"]);
    vi.advanceTimersByTime(500);
    expect(ended).toEqual([]);

    const chunk = pcm16ToBase64(new Int16Array([500, -500]));
    ws.emitJson({ type: "audio", audio_event: { event_id: 1, audio_base_64: chunk } });
    expect(MockAudioContext.instances[0]?.sources).toHaveLength(1);

    handle.stop();
  });

  it("drops stale post-interruption audio chunks by event_id while playing fresh audio", () => {
    const states: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      onStateChange: (state) => states.push(state),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();

    const chunk = pcm16ToBase64(new Int16Array([1000, -1000, 2000, -2000]));
    ws.emitJson({ type: "audio", audio_event: { event_id: 3, audio_base_64: chunk } });

    const playbackCtx = MockAudioContext.instances[0]!;
    expect(playbackCtx.sources).toHaveLength(1);

    ws.emitJson({ type: "interruption", interruption_event: { event_id: 5 } });
    expect(playbackCtx.sources[0]?.stop).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["connecting", "live", "speaking", "live"]);

    // Stale chunks with event_id <= 5 must be dropped.
    ws.emitJson({ type: "audio", audio_event: { event_id: 4, audio_base_64: chunk } });
    ws.emitJson({ type: "audio", audio_event: { event_id: 5, audio_base_64: chunk } });
    expect(playbackCtx.sources).toHaveLength(1);
    expect(states).toEqual(["connecting", "live", "speaking", "live"]);

    // Fresh chunk with event_id > 5 must play.
    ws.emitJson({ type: "audio", audio_event: { event_id: 6, audio_base_64: chunk } });
    expect(playbackCtx.sources).toHaveLength(2);
    expect(states).toEqual(["connecting", "live", "speaking", "live", "speaking"]);

    handle.stop();
  });

  it("matches real composed dismissive replies while keeping spoken instructions alive", () => {
    expect(isDismissiveClosingPhrase("All right, shut up.")).toBe(true);
    expect(isDismissiveClosingPhrase("All right, shut up. Shut up. Shut up.")).toBe(true);
    expect(isDismissiveClosingPhrase("All good, bro. Thank you.")).toBe(true);
    expect(isDismissiveClosingPhrase("No, thank you.")).toBe(true);
    expect(isDismissiveClosingPhrase("Mm-hmm.")).toBe(true);
    expect(
      isDismissiveClosingPhrase(
        "Yeah, I don't like that. Can you tell that thread, remove the monitoring thing",
      ),
    ).toBe(false);
    expect(isDismissiveClosingPhrase("Yeah, merge it")).toBe(false);
    expect(isDismissiveClosingPhrase("All right, open Halo")).toBe(false);
  });

  it("keeps the session alive while the user is actively speaking into the mic", async () => {
    const ended: string[] = [];

    const handle = startElevenLabsLiveSession({
      signedUrl: "wss://example.test/live",
      voiceId: "v1",
      firstMessage: "Hi",
      liveContext: "ctx",
      idleTimeoutMs: 3_500,
      speechHoldTimeoutMs: 10_000,
      responseTimeoutMs: 10_000,
      onEnded: (reason) => ended.push(reason),
      onToolCall: () => "ok",
    });

    const ws = MockWebSocket.instances[0]!;
    ws.emitOpen();
    await flushMicrotasks();

    // Advance 3s (still before 3.5s silence cutoff), then emit loud speech frames.
    vi.advanceTimersByTime(3_000);
    const captureCtx = MockAudioContext.instances[1]!;
    const processor = captureCtx.scriptProcessors[0]!;
    const speechFrame = new Float32Array(1_600).fill(0.15);
    processor.onaudioprocess?.({
      inputBuffer: {
        getChannelData: () => speechFrame,
      },
    } as unknown as AudioProcessingEvent);

    // Must NOT cut off at 3.5s while the user is actively talking!
    vi.advanceTimersByTime(6_000);
    expect(ended).toEqual([]);

    // Once silence returns past the 10s speech hold, it cleanly ends as idle.
    vi.advanceTimersByTime(4_000);
    expect(ended).toEqual(["idle"]);

    handle.stop();
  });
});
