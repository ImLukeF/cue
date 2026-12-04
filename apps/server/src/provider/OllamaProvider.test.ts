import { it } from "@effect/vitest";
import { OllamaSettings, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { describe, expect } from "vite-plus/test";

import { makeClaudeQueryOptions } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import {
  buildOllamaClaudeEnvironment,
  checkOllamaProviderStatus,
  OLLAMA_CLOUD_BASE_URL,
  OLLAMA_LOCAL_DEFAULT_BASE_URL,
  resolveOllamaEndpoint,
} from "./OllamaProvider.ts";

const decodeOllamaSettings = Schema.decodeSync(OllamaSettings);

const mockSpawner = (stdout: string, exitCode = 0) =>
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, {
    spawn: () =>
      Effect.succeed({
        pid: 12345 as never,
        stdin: {} as never,
        stdout: Stream.make(new TextEncoder().encode(stdout)),
        stderr: Stream.empty,
        all: Stream.make(new TextEncoder().encode(stdout)),
        exitCode: Effect.succeed(exitCode as never),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.void,
      } as never),
  } as never);

const mockHttpClient = (
  handler: (request: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
  }) => { readonly status: number; readonly body: unknown } | Error,
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const result = handler({
        url: request.url,
        headers: request.headers as Record<string, string>,
      });
      if (result instanceof Error) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: result,
            }),
          }),
        );
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(result.body), {
            status: result.status,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
    }),
  );

describe("resolveOllamaEndpoint", () => {
  it("uses ollama.com in cloud mode regardless of baseUrl", () => {
    expect(resolveOllamaEndpoint({ mode: "cloud", baseUrl: "http://127.0.0.1:9999" })).toEqual({
      ok: true,
      endpoint: {
        baseUrl: OLLAMA_CLOUD_BASE_URL,
        origin: OLLAMA_CLOUD_BASE_URL,
        tagsUrl: "https://ollama.com/api/tags",
        psUrl: "https://ollama.com/api/ps",
      },
    });
  });

  it("defaults to localhost:11434 in local mode and normalizes /v1 or /api suffixes", () => {
    expect(resolveOllamaEndpoint({ mode: "local", baseUrl: "" })).toEqual({
      ok: true,
      endpoint: {
        baseUrl: OLLAMA_LOCAL_DEFAULT_BASE_URL,
        origin: OLLAMA_LOCAL_DEFAULT_BASE_URL,
        tagsUrl: "http://localhost:11434/api/tags",
        psUrl: "http://localhost:11434/api/ps",
      },
    });
    expect(resolveOllamaEndpoint({ mode: "local", baseUrl: "http://10.0.0.5:11434/v1/" })).toEqual({
      ok: true,
      endpoint: {
        baseUrl: "http://10.0.0.5:11434",
        origin: "http://10.0.0.5:11434",
        tagsUrl: "http://10.0.0.5:11434/api/tags",
        psUrl: "http://10.0.0.5:11434/api/ps",
      },
    });
  });

  it("rejects invalid schemes and embedded credentials", () => {
    expect(resolveOllamaEndpoint({ mode: "local", baseUrl: "file:///etc/passwd" }).ok).toBe(false);
    expect(
      resolveOllamaEndpoint({ mode: "local", baseUrl: "http://user:pass@localhost:11434" }).ok,
    ).toBe(false);
  });
});

describe("buildOllamaClaudeEnvironment", () => {
  it.effect("strips host Anthropic and Claude state and isolates CLAUDE_CONFIG_DIR", () =>
    Effect.gen(function* () {
      const env = yield* buildOllamaClaudeEnvironment({
        configDir: "/tmp/cue-state/provider/ollama/ollama-cloud",
        endpointBaseUrl: OLLAMA_CLOUD_BASE_URL,
        mode: "cloud",
        apiKey: "ollama-cloud-secret",
        instanceEnvironment: undefined,
        hostEnvironment: {
          PATH: "/usr/bin",
          HOME: "/Users/example",
          ANTHROPIC_API_KEY: "sk-ant-host-secret",
          ANTHROPIC_AUTH_TOKEN: "host-auth-token",
          ANTHROPIC_BASE_URL: "https://api.anthropic.com",
          ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4-5",
          CLAUDE_CONFIG_DIR: "/Users/example/.claude",
          CLAUDE_CODE_OAUTH_TOKEN: "host-oauth",
          CLAUDECODE: "1",
          ELECTRON_RUN_AS_NODE: "1",
        },
      });

      expect(env.PATH).toBe("/usr/bin");
      expect(env.CLAUDE_CONFIG_DIR).toBe("/tmp/cue-state/provider/ollama/ollama-cloud");
      expect(env.ANTHROPIC_BASE_URL).toBe("https://ollama.com");
      expect(env.ANTHROPIC_AUTH_TOKEN).toBe("ollama-cloud-secret");
      expect(env.ANTHROPIC_API_KEY).toBe("");
      expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
      expect(env.DISABLE_TELEMETRY).toBe("1");
      expect(env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBeUndefined();
      expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
      expect(env.CLAUDECODE).toBeUndefined();
      expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    }),
  );

  it.effect("uses placeholder 'ollama' auth token in local mode when no key is configured", () =>
    Effect.gen(function* () {
      const env = yield* buildOllamaClaudeEnvironment({
        configDir: "/tmp/cue-state/provider/ollama/ollama",
        endpointBaseUrl: OLLAMA_LOCAL_DEFAULT_BASE_URL,
        mode: "local",
        apiKey: "",
        instanceEnvironment: undefined,
        hostEnvironment: { PATH: "/usr/bin" },
      });

      expect(env.ANTHROPIC_BASE_URL).toBe("http://localhost:11434");
      expect(env.ANTHROPIC_AUTH_TOKEN).toBe("ollama");
      expect(env.ANTHROPIC_API_KEY).toBe("");
    }),
  );
});

describe("checkOllamaProviderStatus", () => {
  it.effect(
    "reports unauthenticated without making an HTTP request when Ollama Cloud has no API key",
    () =>
      Effect.gen(function* () {
        let called = false;
        const result = yield* checkOllamaProviderStatus(
          decodeOllamaSettings({ enabled: true, mode: "cloud", apiKey: "" }),
          { PATH: "/usr/bin" },
        ).pipe(
          Effect.provide(mockSpawner("2.1.100 (Claude Code)\n")),
          Effect.provide(
            mockHttpClient(() => {
              called = true;
              return { status: 200, body: { models: [] } };
            }),
          ),
        );

        expect(called).toBe(false);
        expect(result.status).toBe("error");
        expect(result.auth.status).toBe("unauthenticated");
        expect(result.models).toEqual([]);
      }),
  );

  it.effect("rejects an Ollama Cloud API key with spaces without making an HTTP request", () =>
    Effect.gen(function* () {
      let called = false;
      const result = yield* checkOllamaProviderStatus(
        decodeOllamaSettings({ enabled: true, mode: "cloud", apiKey: "not a valid api key" }),
        { PATH: "/usr/bin" },
      ).pipe(
        Effect.provide(mockSpawner("2.1.100 (Claude Code)\n")),
        Effect.provide(
          mockHttpClient(() => {
            called = true;
            return { status: 200, body: { models: [] } };
          }),
        ),
      );

      expect(called).toBe(false);
      expect(result.status).toBe("error");
      expect(result.auth.status).toBe("unauthenticated");
      expect(result.message).toContain("spaces or line breaks");
    }),
  );

  it.effect(
    "discovers Ollama Cloud models via Bearer auth and never includes stock Claude models",
    () =>
      Effect.gen(function* () {
        const seenRequests: Array<{ readonly url: string; readonly auth: string | undefined }> = [];
        const result = yield* checkOllamaProviderStatus(
          decodeOllamaSettings({
            enabled: true,
            mode: "cloud",
            apiKey: "test-ollama-key",
            customModels: ["custom-coder:cloud"],
          }),
          { PATH: "/usr/bin" },
        ).pipe(
          Effect.provide(mockSpawner("2.1.100 (Claude Code)\n")),
          Effect.provide(
            mockHttpClient((request) => {
              seenRequests.push({ url: request.url, auth: request.headers.authorization });
              if (request.url === "https://ollama.com/api/ps") {
                return { status: 200, body: { models: [] } };
              }
              return {
                status: 200,
                body: {
                  models: [
                    { name: "qwen3-coder:480b-cloud", model: "qwen3-coder:480b-cloud" },
                    { name: "glm-4.7:cloud", model: "glm-4.7:cloud" },
                  ],
                },
              };
            }),
          ),
        );

        expect(seenRequests).toEqual([
          { url: "https://ollama.com/api/ps", auth: "Bearer test-ollama-key" },
          { url: "https://ollama.com/api/tags", auth: "Bearer test-ollama-key" },
        ]);
        expect(result.status).toBe("ready");
        expect(result.auth).toMatchObject({
          status: "authenticated",
          type: "customEndpoint",
          label: "Ollama Cloud",
          endpoint: "https://ollama.com",
        });
        expect(result.models.map((model) => model.slug)).toEqual([
          "glm-4.7:cloud",
          "qwen3-coder:480b-cloud",
          "custom-coder:cloud",
        ]);
      }),
  );

  it.effect(
    "reports unauthenticated when /api/ps rejects the API key with 401 even if /api/tags is public",
    () =>
      Effect.gen(function* () {
        const result = yield* checkOllamaProviderStatus(
          decodeOllamaSettings({ enabled: true, mode: "cloud", apiKey: "bad-key" }),
          { PATH: "/usr/bin" },
        ).pipe(
          Effect.provide(mockSpawner("2.1.100 (Claude Code)\n")),
          Effect.provide(
            mockHttpClient((request) =>
              request.url === "https://ollama.com/api/ps"
                ? { status: 401, body: { error: "unauthorized" } }
                : { status: 200, body: { models: [{ name: "glm-5.4" }] } },
            ),
          ),
        );

        expect(result.status).toBe("error");
        expect(result.auth.status).toBe("unauthenticated");
        expect(result.message).toContain("rejected the API key");
      }),
  );

  it.effect("discovers local Ollama models without an API key", () =>
    Effect.gen(function* () {
      let seenAuth: string | undefined;
      const result = yield* checkOllamaProviderStatus(
        decodeOllamaSettings({ enabled: true, mode: "local", baseUrl: "http://127.0.0.1:11434" }),
        { PATH: "/usr/bin" },
      ).pipe(
        Effect.provide(mockSpawner("2.1.100 (Claude Code)\n")),
        Effect.provide(
          mockHttpClient((request) => {
            seenAuth = request.headers.authorization;
            return {
              status: 200,
              body: { models: [{ name: "qwen3-coder:latest" }] },
            };
          }),
        ),
      );

      expect(seenAuth).toBeUndefined();
      expect(result.status).toBe("ready");
      expect(result.auth).toMatchObject({
        status: "authenticated",
        label: "Local Ollama",
        endpoint: "http://127.0.0.1:11434",
      });
      expect(result.models.map((model) => model.slug)).toEqual(["qwen3-coder:latest"]);
    }),
  );
});

describe("makeClaudeQueryOptions Ollama alias pinning", () => {
  it("maps internal Claude model aliases to the selected Ollama model unless overridden", () => {
    const options = makeClaudeQueryOptions({
      modelSelection: {
        instanceId: ProviderInstanceId.make("ollama"),
        model: "qwen3-coder:480b-cloud",
      },
      modelCatalog: { models: [] },
      nativeThreadId: "session-1",
      resume: false,
      cwd: "/tmp/repo",
      environment: {
        ANTHROPIC_DEFAULT_HAIKU_MODEL: "custom-fast:cloud",
      },
      pinModelAliasesToSelectedModel: true,
    });

    expect(options.model).toBe("qwen3-coder:480b-cloud");
    expect(options.settings).toMatchObject({
      env: {
        ANTHROPIC_DEFAULT_SONNET_MODEL: "qwen3-coder:480b-cloud",
        ANTHROPIC_DEFAULT_OPUS_MODEL: "qwen3-coder:480b-cloud",
        ANTHROPIC_SMALL_FAST_MODEL: "qwen3-coder:480b-cloud",
      },
    });
    expect(
      (options.settings as { readonly env?: Record<string, string> }).env
        ?.ANTHROPIC_DEFAULT_HAIKU_MODEL,
    ).toBeUndefined();
  });

  it("uses the ollama driver kind distinctly from claudeAgent", () => {
    expect(ProviderDriverKind.make("ollama")).not.toBe(ProviderDriverKind.make("claudeAgent"));
  });
});
