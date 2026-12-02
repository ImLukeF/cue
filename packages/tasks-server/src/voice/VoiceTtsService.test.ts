import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  clearElevenLabsVoicesCache,
  resolveVoiceConfigPath,
  VoiceTtsService,
  VoiceTtsServiceLive,
} from "./VoiceTtsService.ts";

describe("VoiceTtsService", () => {
  let tempHome: string;

  beforeEach(() => {
    tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cue-voice-tts-test-"));
    vi.stubEnv("CUE_HOME", tempHome);
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    clearElevenLabsVoicesCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    clearElevenLabsVoicesCache();
    NodeFS.rmSync(tempHome, { recursive: true, force: true });
  });

  it.effect("returns default ElevenLabs config and curated voices when unconfigured", () =>
    Effect.gen(function* () {
      const voice = yield* VoiceTtsService;
      const config = yield* voice.getConfig();

      expect(config.provider).toBe("elevenlabs");
      expect(config.voiceId).toBe("JBFqnCBsd6RMkjVDRZzb");
      expect(config.modelId).toBe("eleven_v4_turbo");
      expect(config.hasApiKey).toBe(false);
      expect(config.apiKeySource).toBe("none");
      expect(config.liveSupported).toBe(false);
      expect(config.liveStatus).toBe("unsupported");
      expect(config.liveAgentId).toBeNull();
      expect(config.voices.map((v) => v.name)).toEqual([
        "George",
        "Brian",
        "Chris",
        "Daniel",
        "Liam",
        "Rachel",
        "Charlotte",
      ]);
    }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "saves config with 0o600 permissions, never leaks raw API keys, and supports clearing",
    () =>
      Effect.gen(function* () {
        const secretKey = "sk_eleven_super_secret_test_key_12345";
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = String(input);
          if (url === "https://api.elevenlabs.io/v1/voices") {
            return new Response(
              JSON.stringify({
                voices: [
                  {
                    voice_id: "premade_1",
                    name: "George",
                    category: "premade",
                    labels: { accent: "british", description: "warm" },
                  },
                  {
                    voice_id: "cloned_1",
                    name: "Luke Clone",
                    category: "cloned",
                    labels: { accent: "australian", description: "personal" },
                  },
                  {
                    voice_id: "gen_1",
                    name: "Custom Synth",
                    category: "generated",
                    labels: { description: "crisp" },
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents?page_size=1") {
            return new Response(JSON.stringify({ agents: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        });

        const voice = yield* VoiceTtsService;
        const saved = yield* voice.saveConfig({
          provider: "elevenlabs",
          voiceId: "cloned_1",
          modelId: "eleven_turbo_v2_5",
          apiKey: secretKey,
        });

        expect(saved.provider).toBe("elevenlabs");
        expect(saved.voiceId).toBe("cloned_1");
        expect(saved.modelId).toBe("eleven_turbo_v2_5");
        expect(saved.hasApiKey).toBe(true);
        expect(saved.apiKeySource).toBe("saved");
        expect(saved.liveSupported).toBe(true);
        expect(saved.liveStatus).toBe("ready");
        expect(saved.liveAgentId).toBeNull();
        expect(JSON.stringify(saved)).not.toContain(secretKey);

        expect(saved.voices).toEqual([
          { id: "cloned_1", name: "Luke Clone", label: "australian · personal" },
          { id: "gen_1", name: "Custom Synth", label: "crisp" },
          { id: "premade_1", name: "George", label: "british · warm" },
        ]);

        const configPath = resolveVoiceConfigPath();
        expect(configPath).toBe(NodePath.join(tempHome, "voice-tts.json"));
        const stat = NodeFS.statSync(configPath);
        expect(stat.mode & 0o777).toBe(0o600);

        const reread = yield* voice.getConfig();
        expect(reread.hasApiKey).toBe(true);
        expect(reread.apiKeySource).toBe("saved");
        expect(reread.liveSupported).toBe(true);
        expect(reread.liveStatus).toBe("ready");
        expect(reread.liveAgentId).toBeNull();
        expect(JSON.stringify(reread)).not.toContain(secretKey);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        const cleared = yield* voice.saveConfig({ clearApiKey: true });
        expect(cleared.hasApiKey).toBe(false);
        expect(cleared.apiKeySource).toBe("none");
        expect(cleared.liveSupported).toBe(false);
        expect(cleared.liveStatus).toBe("unsupported");
        expect(cleared.liveAgentId).toBeNull();
        expect(cleared.voices[0]?.id).toBe("JBFqnCBsd6RMkjVDRZzb");
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "falls back to env API key when no saved key exists and falls back to curated voices offline",
    () =>
      Effect.gen(function* () {
        const envSecret = "sk_eleven_from_env_999";
        vi.stubEnv("ELEVENLABS_API_KEY", envSecret);
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

        const voice = yield* VoiceTtsService;
        const config = yield* voice.getConfig();

        expect(config.hasApiKey).toBe(true);
        expect(config.apiKeySource).toBe("env");
        expect(config.liveSupported).toBe(false);
        expect(config.liveStatus).toBe("unsupported");
        expect(config.liveAgentId).toBeNull();
        expect(JSON.stringify(config)).not.toContain(envSecret);
        expect(config.voices.length).toBe(7);
        expect(config.voices[0]?.id).toBe("JBFqnCBsd6RMkjVDRZzb");
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect("switches providers with curated voices while preserving other provider keys", () =>
    Effect.gen(function* () {
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("skip network"));

      const voice = yield* VoiceTtsService;
      yield* voice.saveConfig({ provider: "elevenlabs", apiKey: "el_key_1" });

      const openAiConfig = yield* voice.saveConfig({ provider: "openai" });
      expect(openAiConfig.provider).toBe("openai");
      expect(openAiConfig.voiceId).toBe("cedar");
      expect(openAiConfig.modelId).toBe("gpt-4o-mini-tts");
      expect(openAiConfig.hasApiKey).toBe(false);
      expect(openAiConfig.liveSupported).toBe(false);
      expect(openAiConfig.liveStatus).toBe("unsupported");
      expect(openAiConfig.liveAgentId).toBeNull();
      expect(openAiConfig.voices.map((v) => v.id)).toEqual([
        "cedar",
        "marin",
        "ash",
        "ballad",
        "coral",
        "sage",
        "verse",
      ]);

      const geminiConfig = yield* voice.saveConfig({ provider: "gemini" });
      expect(geminiConfig.provider).toBe("gemini");
      expect(geminiConfig.voiceId).toBe("Charon");
      expect(geminiConfig.modelId).toBe("gemini-2.5-flash-preview-tts");
      expect(geminiConfig.liveSupported).toBe(false);
      expect(geminiConfig.liveStatus).toBe("unsupported");
      expect(geminiConfig.liveAgentId).toBeNull();
      expect(geminiConfig.voices.map((v) => v.id)).toEqual([
        "Charon",
        "Puck",
        "Fenrir",
        "Kore",
        "Aoede",
        "Orus",
      ]);

      const backToEleven = yield* voice.saveConfig({ provider: "elevenlabs" });
      expect(backToEleven.hasApiKey).toBe(true);
      expect(backToEleven.apiKeySource).toBe("saved");
      expect(backToEleven.liveSupported).toBe(false);
      expect(backToEleven.liveStatus).toBe("unsupported");
      expect(backToEleven.liveAgentId).toBeNull();
    }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect("fails cleanly with a helpful TaskError when no API key is configured", () =>
    Effect.gen(function* () {
      const voice = yield* VoiceTtsService;
      const exit = yield* Effect.exit(
        voice.synthesize({ text: TrimmedNonEmptyString.make("Morning briefing ready.") }),
      );

      expect(exit._tag).toBe("Failure");
      if (exit._tag === "Failure") {
        expect(String(exit.cause)).toContain(
          "Add your ElevenLabs API key in Settings -> Voice to enable voice briefings.",
        );
      }
    }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "synthesizes via ElevenLabs using configured model and voice and reports 401 cleanly",
    () =>
      Effect.gen(function* () {
        let ttsAttempt = 0;
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = String(input);
          if (url === "https://api.elevenlabs.io/v1/voices") {
            return new Response(JSON.stringify({ voices: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents?page_size=1") {
            return new Response(JSON.stringify({ agents: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.startsWith("https://api.elevenlabs.io/v1/text-to-speech/")) {
            ttsAttempt += 1;
            if (ttsAttempt === 1) {
              return new Response(Uint8Array.from([1, 2, 3, 4]), {
                status: 200,
                headers: { "content-type": "audio/mpeg" },
              });
            }
            return new Response("Unauthorized", { status: 401 });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        });

        const voice = yield* VoiceTtsService;
        yield* voice.saveConfig({
          provider: "elevenlabs",
          voiceId: "nPczCjzI2devNBz1zQrb",
          modelId: "eleven_v4_turbo",
          apiKey: "el_live_key",
        });

        const audio = yield* voice.synthesize({
          text: TrimmedNonEmptyString.make("All builds are green."),
        });

        expect(audio.engine).toBe("elevenlabs");
        expect(audio.mimeType).toBe("audio/mpeg");
        expect(audio.audioBase64).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));

        const ttsCall = fetchMock.mock.calls.find(([url]) =>
          String(url).startsWith("https://api.elevenlabs.io/v1/text-to-speech/"),
        );
        expect(ttsCall?.[0]).toBe(
          "https://api.elevenlabs.io/v1/text-to-speech/nPczCjzI2devNBz1zQrb",
        );
        expect(JSON.parse(String(ttsCall?.[1]?.body))).toEqual({
          text: "All builds are green.",
          model_id: "eleven_v4_turbo",
        });

        const failedExit = yield* Effect.exit(
          voice.synthesize({ text: TrimmedNonEmptyString.make("Try again.") }),
        );
        expect(failedExit._tag).toBe("Failure");
        if (failedExit._tag === "Failure") {
          expect(String(failedExit.cause)).toContain(
            "ElevenLabs API key rejected (401). Check your key in Settings -> Voice.",
          );
        }
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "startLiveSession auto-creates Cue Live agent, persists liveAgentId, reuses it, and clears it on key change",
    () =>
      Effect.gen(function* () {
        let createCalls = 0;
        let signedUrlCalls = 0;
        const createBodies: Array<Record<string, unknown>> = [];

        vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          const url = String(input);
          if (url === "https://api.elevenlabs.io/v1/voices") {
            return new Response(JSON.stringify({ voices: [] }), { status: 200 });
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents?page_size=1") {
            return new Response(JSON.stringify({ agents: [] }), { status: 200 });
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents/create") {
            createCalls += 1;
            createBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
            return new Response(JSON.stringify({ agent_id: "agent_cue_001" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            url ===
            "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=agent_cue_001"
          ) {
            signedUrlCalls += 1;
            return new Response(
              JSON.stringify({
                signed_url: `wss://api.elevenlabs.io/v1/convai/conversation?signed=${signedUrlCalls}`,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`Unexpected fetch: ${url}`);
        });

        const voice = yield* VoiceTtsService;
        yield* voice.saveConfig({
          provider: "elevenlabs",
          voiceId: "onwK4e9ZLuTAKqWW03F9",
          apiKey: "el_convai_ready_key",
        });

        const first = yield* voice.startLiveSession({});
        expect(first).toEqual({
          signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?signed=1",
          agentId: "agent_cue_001",
          voiceId: "onwK4e9ZLuTAKqWW03F9",
        });
        expect(createCalls).toBe(1);
        expect(signedUrlCalls).toBe(1);

        const createBody = createBodies[0];
        expect(createBody).toBeDefined();
        const convConfig = createBody?.conversation_config as {
          agent: {
            language: string;
            first_message: string;
            disable_first_message_interruptions: boolean;
            prompt: {
              llm: string;
              temperature: number;
              prompt: string;
              tools: Array<{
                type: string;
                name: string;
                description: string;
                expects_response: boolean;
                parameters: { type: string };
              }>;
            };
          };
          tts: { model_id: string; voice_id: string; agent_output_audio_format: string };
          asr: { user_input_audio_format: string };
          turn: { turn_timeout: number };
          conversation: { max_duration_seconds: number };
        };
        expect(createBody?.name).toBe("Cue Live Voice");
        expect(convConfig.agent.language).toBe("en");
        expect(convConfig.agent.first_message).toBe("");
        expect(convConfig.agent.disable_first_message_interruptions).toBe(false);
        expect(convConfig.agent.prompt.llm).toBe("gemini-2.5-flash");
        expect(convConfig.agent.prompt.temperature).toBe(0.2);
        expect(convConfig.agent.prompt.prompt).toContain("{{live_context}}");
        expect(convConfig.agent.prompt.prompt).toContain(
          "NEVER call log_to_plan unless Luke EXPLICITLY",
        );
        expect(convConfig.agent.prompt.prompt).toContain("INSTANT DISMISSIVE HANG-UP");
        expect(convConfig.agent.prompt.prompt).toContain("end_briefing");
        expect(convConfig.agent.prompt.tools.map((t) => t.name)).toEqual([
          "open_thread",
          "merge_thread",
          "deploy_thread",
          "merge_and_deploy",
          "reply_to_thread",
          "settle_thread",
          "snooze_thread",
          "stop_thread",
          "log_to_plan",
          "get_live_status",
          "end_briefing",
          "create_thread",
          "read_thread",
          "approve_request",
          "manage_thread",
          "change_model",
          "change_mode",
          "attach_file",
          "attach_latest_screenshot",
          "open_file",
          "open_settings",
          "switch_sidebar_tab",
          "change_appearance",
          "change_voice",
          "list_plan",
          "complete_plan_item",
          "set_auto_deploy",
        ]);
        const logToPlanTool = convConfig.agent.prompt.tools.find((t) => t.name === "log_to_plan");
        expect(logToPlanTool?.description).toBe(
          "ONLY call when Luke EXPLICITLY says 'log that', 'add to plan', 'put on my plan', or 'remind me later'. NEVER call proactively or on casual remarks.",
        );
        for (const tool of convConfig.agent.prompt.tools) {
          expect(tool.type).toBe("client");
          expect(tool.expects_response).toBe(true);
          expect(tool.parameters.type).toBe("object");
        }
        expect(convConfig.tts).toEqual({
          model_id: "eleven_v4_turbo",
          voice_id: "onwK4e9ZLuTAKqWW03F9",
          agent_output_audio_format: "pcm_16000",
        });
        expect(convConfig.asr).toEqual({ user_input_audio_format: "pcm_16000" });
        expect(convConfig.turn).toEqual({ turn_timeout: 4 });
        expect(convConfig.conversation).toEqual({ max_duration_seconds: 90 });

        const persistedAfterCreate = JSON.parse(
          NodeFS.readFileSync(resolveVoiceConfigPath(), "utf8"),
        ) as { liveAgentVersion?: number };
        expect(persistedAfterCreate.liveAgentVersion).toBe(7);

        const second = yield* voice.startLiveSession({ voiceId: "JBFqnCBsd6RMkjVDRZzb" });
        expect(second).toEqual({
          signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?signed=2",
          agentId: "agent_cue_001",
          voiceId: "JBFqnCBsd6RMkjVDRZzb",
        });
        expect(createCalls).toBe(1);
        expect(signedUrlCalls).toBe(2);

        const cfg = yield* voice.getConfig();
        expect(cfg.liveAgentId).toBe("agent_cue_001");
        expect(cfg.liveSupported).toBe(true);
        expect(cfg.liveStatus).toBe("ready");

        // Offline fallback with an existing liveAgentId optimistically reports ready.
        clearElevenLabsVoicesCache();
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
        const offlineCfg = yield* voice.getConfig();
        expect(offlineCfg.liveAgentId).toBe("agent_cue_001");
        expect(offlineCfg.liveSupported).toBe(true);
        expect(offlineCfg.liveStatus).toBe("ready");

        // Saving a new ElevenLabs key clears liveAgentId.
        const rotated = yield* voice.saveConfig({
          provider: "elevenlabs",
          apiKey: "el_brand_new_key",
        });
        expect(rotated.liveAgentId).toBeNull();
        expect(rotated.liveStatus).toBe("unsupported");
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect("startLiveSession recovers on 404 by clearing liveAgentId and recreating once", () =>
    Effect.gen(function* () {
      let createCalls = 0;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url === "https://api.elevenlabs.io/v1/voices") {
          return new Response(JSON.stringify({ voices: [] }), { status: 200 });
        }
        if (url === "https://api.elevenlabs.io/v1/convai/agents?page_size=1") {
          return new Response(JSON.stringify({ agents: [] }), { status: 200 });
        }
        if (
          url ===
          "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=agent_deleted_old"
        ) {
          return new Response(JSON.stringify({ detail: "Agent not found" }), { status: 404 });
        }
        if (url === "https://api.elevenlabs.io/v1/convai/agents/create") {
          createCalls += 1;
          return new Response(JSON.stringify({ agent_id: "agent_recreated_002" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (
          url ===
          "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=agent_recreated_002"
        ) {
          return new Response(
            JSON.stringify({
              signed_url: "wss://api.elevenlabs.io/v1/convai/conversation?recreated=1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      NodeFS.writeFileSync(
        resolveVoiceConfigPath(),
        JSON.stringify({
          provider: "elevenlabs",
          voiceId: "JBFqnCBsd6RMkjVDRZzb",
          modelId: "eleven_v4_turbo",
          apiKeys: { elevenlabs: "el_key_recover" },
          liveAgentId: "agent_deleted_old",
        }),
        { mode: 0o600 },
      );

      const voice = yield* VoiceTtsService;
      const session = yield* voice.startLiveSession({});

      expect(createCalls).toBe(1);
      expect(session).toEqual({
        signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?recreated=1",
        agentId: "agent_recreated_002",
        voiceId: "JBFqnCBsd6RMkjVDRZzb",
      });

      const persisted = JSON.parse(NodeFS.readFileSync(resolveVoiceConfigPath(), "utf8")) as {
        liveAgentId?: string;
      };
      expect(persisted.liveAgentId).toBe("agent_recreated_002");
    }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "reports liveStatus needs_permission and MISSING_CONVAI_PERMISSION on 401 missing_permissions",
    () =>
      Effect.gen(function* () {
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
          const url = String(input);
          if (url === "https://api.elevenlabs.io/v1/voices") {
            return new Response(JSON.stringify({ voices: [] }), { status: 200 });
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents?page_size=1") {
            return new Response(
              JSON.stringify({
                detail: {
                  status: "missing_permissions",
                  message: "The API key is missing permission convai_read.",
                },
              }),
              { status: 401, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "https://api.elevenlabs.io/v1/convai/agents/create") {
            return new Response(
              JSON.stringify({
                detail: {
                  status: "missing_permissions",
                  message: "The API key is missing permission convai_write.",
                },
              }),
              { status: 401, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`Unexpected fetch: ${url}`);
        });

        const voice = yield* VoiceTtsService;
        const cfg = yield* voice.saveConfig({
          provider: "elevenlabs",
          apiKey: "el_tts_only_key",
        });

        expect(cfg.liveSupported).toBe(false);
        expect(cfg.liveStatus).toBe("needs_permission");
        expect(cfg.liveAgentId).toBeNull();

        const exit = yield* Effect.exit(voice.startLiveSession({}));
        expect(exit._tag).toBe("Failure");
        if (exit._tag === "Failure") {
          expect(String(exit.cause)).toContain(
            "MISSING_CONVAI_PERMISSION: Enable Agents Platform (Read & Write) on your ElevenLabs API key in Settings -> Voice.",
          );
        }
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect("startLiveSession fails with LIVE_UNSUPPORTED when ElevenLabs is not active", () =>
    Effect.gen(function* () {
      const voice = yield* VoiceTtsService;
      const exit = yield* Effect.exit(voice.startLiveSession({}));
      expect(exit._tag).toBe("Failure");
      if (exit._tag === "Failure") {
        expect(String(exit.cause)).toContain(
          "LIVE_UNSUPPORTED: Configure an ElevenLabs API key in Settings -> Voice for live voice.",
        );
      }
    }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "startLiveSession patches existing v5 agent to v6 with interruptions enabled and 27 tools",
    () =>
      Effect.gen(function* () {
        const patchBodies: Array<Record<string, unknown>> = [];

        vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          const url = String(input);
          if (
            url === "https://api.elevenlabs.io/v1/convai/agents/agent_v5_existing" &&
            init?.method === "PATCH"
          ) {
            patchBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
            return new Response(JSON.stringify({ agent_id: "agent_v5_existing" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            url ===
            "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=agent_v5_existing"
          ) {
            return new Response(
              JSON.stringify({
                signed_url: "wss://api.elevenlabs.io/v1/convai/conversation?v6=1",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`Unexpected fetch: ${init?.method ?? "GET"} ${url}`);
        });

        NodeFS.writeFileSync(
          resolveVoiceConfigPath(),
          JSON.stringify({
            provider: "elevenlabs",
            voiceId: "JBFqnCBsd6RMkjVDRZzb",
            modelId: "eleven_v4_turbo",
            apiKeys: { elevenlabs: "el_key_v5" },
            liveAgentId: "agent_v5_existing",
            liveAgentVersion: 5,
          }),
          { mode: 0o600 },
        );

        const voice = yield* VoiceTtsService;
        const session = yield* voice.startLiveSession({});
        expect(session.agentId).toBe("agent_v5_existing");
        expect(patchBodies).toHaveLength(1);

        const patchConfig = patchBodies[0]?.conversation_config as {
          agent: {
            first_message: string;
            disable_first_message_interruptions: boolean;
            prompt: {
              prompt: string;
              tools: Array<{ name: string; description: string }>;
            };
          };
          tts: { model_id: string };
          turn: { turn_timeout: number };
        };
        expect(patchConfig.agent.first_message).toBe("");
        expect(patchConfig.agent.disable_first_message_interruptions).toBe(false);
        expect(patchConfig.tts.model_id).toBe("eleven_v4_turbo");
        expect(patchConfig.turn.turn_timeout).toBe(4);
        expect(patchConfig.agent.prompt.prompt).toContain("INSTANT DISMISSIVE HANG-UP");
        expect(patchConfig.agent.prompt.prompt).toContain("ACTION FIRST");
        expect(patchConfig.agent.prompt.tools).toHaveLength(27);
        expect(
          patchConfig.agent.prompt.tools.find((t) => t.name === "attach_latest_screenshot"),
        ).toBeDefined();
        expect(
          patchConfig.agent.prompt.tools.find((t) => t.name === "set_auto_deploy"),
        ).toBeDefined();

        const persisted = JSON.parse(NodeFS.readFileSync(resolveVoiceConfigPath(), "utf8")) as {
          liveAgentVersion?: number;
        };
        expect(persisted.liveAgentVersion).toBe(7);
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );

  it.effect(
    "getLatestScreenshot reads newest screenshot from CUE_SCREENSHOT_DIR and errors when empty or too large",
    () =>
      Effect.gen(function* () {
        const screenshotDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "cue-screenshot-test-"),
        );
        vi.stubEnv("CUE_SCREENSHOT_DIR", screenshotDir);
        try {
          const voice = yield* VoiceTtsService;

          // Empty directory fails cleanly.
          const emptyExit = yield* Effect.exit(voice.getLatestScreenshot());
          expect(emptyExit._tag).toBe("Failure");
          if (emptyExit._tag === "Failure") {
            expect(String(emptyExit.cause)).toContain("No recent screenshot found on Desktop.");
          }

          // Non-screenshot image is newer, but recent screenshot-named PNG is preferred.
          const olderShotPath = NodePath.join(screenshotDir, "Screenshot 2026-11-28 at 10.00.png");
          const newerShotPath = NodePath.join(screenshotDir, "CleanShot 2026-11-28 at 11.00.png");
          const randomImagePath = NodePath.join(screenshotDir, "wallpaper.jpg");
          const olderBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01]);
          const newerBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x02, 0x03]);
          NodeFS.writeFileSync(olderShotPath, olderBytes);
          NodeFS.writeFileSync(newerShotPath, newerBytes);
          NodeFS.writeFileSync(randomImagePath, Buffer.from([0xff, 0xd8, 0xff]));

          const nowSec = Math.floor(NodeFS.statSync(olderShotPath).mtimeMs / 1000);
          NodeFS.utimesSync(olderShotPath, nowSec - 120, nowSec - 120);
          NodeFS.utimesSync(newerShotPath, nowSec - 60, nowSec - 60);
          NodeFS.utimesSync(randomImagePath, nowSec - 10, nowSec - 10);

          const latest = yield* voice.getLatestScreenshot();
          expect(latest).toEqual({
            name: "CleanShot 2026-11-28 at 11.00.png",
            mimeType: "image/png",
            sizeBytes: newerBytes.byteLength,
            dataUrl: `data:image/png;base64,${newerBytes.toString("base64")}`,
          });

          // Oversized screenshot (> 10 MiB) is rejected cleanly.
          const hugeShotPath = NodePath.join(screenshotDir, "Screenshot huge.png");
          NodeFS.writeFileSync(hugeShotPath, Buffer.alloc(10 * 1024 * 1024 + 1));
          NodeFS.utimesSync(hugeShotPath, nowSec, nowSec);

          const hugeExit = yield* Effect.exit(voice.getLatestScreenshot());
          expect(hugeExit._tag).toBe("Failure");
          if (hugeExit._tag === "Failure") {
            expect(String(hugeExit.cause)).toContain("10 MiB");
          }
        } finally {
          NodeFS.rmSync(screenshotDir, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(VoiceTtsServiceLive)),
  );
});
