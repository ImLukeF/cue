import { describe, expect, it } from "vite-plus/test";

import { applyCueEnvAliases } from "./cueEnv.ts";

describe("applyCueEnvAliases", () => {
  it("maps each CUE_ variable to its T3CODE_ name", () => {
    const env: Record<string, string | undefined> = {
      CUE_HOME: "/Users/alice/.cue",
      CUE_TELEMETRY_ENABLED: "false",
      PATH: "/usr/bin",
    };

    applyCueEnvAliases(env);

    expect(env).toEqual({
      CUE_HOME: "/Users/alice/.cue",
      CUE_TELEMETRY_ENABLED: "false",
      T3CODE_HOME: "/Users/alice/.cue",
      T3CODE_TELEMETRY_ENABLED: "false",
      PATH: "/usr/bin",
    });
  });

  it("lets the CUE_ value win when both are set", () => {
    const env = applyCueEnvAliases({
      T3CODE_PORT: "3773",
      CUE_PORT: "4848",
    });

    expect(env.T3CODE_PORT).toBe("4848");
  });

  it("keeps T3CODE_ variables that have no CUE_ alias", () => {
    const env = applyCueEnvAliases({ T3CODE_PORT: "3773", CUE_HOME: undefined });

    expect(env).toEqual({ T3CODE_PORT: "3773", CUE_HOME: undefined });
  });
});
