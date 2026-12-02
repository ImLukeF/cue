import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildReleaseDoneBriefing,
  buildReleaseErrorBriefing,
  buildSpokenStatusSummary,
  buildThreadDoneBriefing,
  buildThreadErrorBriefing,
  clampSpeechText,
  findMatchingThread,
  parseBriefingReply,
  parseVoiceAction,
  playListeningChime,
  readVoiceBriefingEnabled,
  setVoiceBriefingEnabled,
  summarizeForVoiceBriefing,
} from "./voiceBriefing.ts";

describe("parseVoiceAction", () => {
  it("parses merge, deploy, and merge+deploy actions with negation guards", () => {
    expect(parseVoiceAction("yeah merge it")).toEqual({ kind: "merge" });
    expect(parseVoiceAction("Deploy.")).toEqual({ kind: "deploy" });
    expect(parseVoiceAction("ship and deploy it")).toEqual({ kind: "merge_and_deploy" });
    expect(parseVoiceAction("merge and install")).toEqual({ kind: "merge_and_deploy" });
    expect(parseVoiceAction("no don't merge")).toEqual({ kind: "ignore" });
    expect(parseVoiceAction("don't deploy yet")).toEqual({ kind: "ignore" });
  });

  it("parses settle, stop, and status commands", () => {
    expect(parseVoiceAction("settle it")).toEqual({ kind: "settle" });
    expect(parseVoiceAction("we're all done")).toEqual({ kind: "settle" });
    expect(parseVoiceAction("stop running")).toEqual({ kind: "stop" });
    expect(parseVoiceAction("interrupt")).toEqual({ kind: "stop" });
    expect(parseVoiceAction("what's running?")).toEqual({ kind: "status" });
    expect(parseVoiceAction("give me a status")).toEqual({ kind: "status" });
  });

  it("parses snooze durations naturally", () => {
    const fixedNow = Date.UTC(2026, 5, 1, 10, 0, 0);
    expect(parseVoiceAction("snooze it", { nowMs: fixedNow })).toEqual({
      kind: "snooze",
      durationMs: 60 * 60 * 1000,
      label: "1 hour",
    });
    expect(parseVoiceAction("snooze for 30 minutes", { nowMs: fixedNow })).toEqual({
      kind: "snooze",
      durationMs: 30 * 60 * 1000,
      label: "30 minutes",
    });
    expect(parseVoiceAction("remind me in two hours", { nowMs: fixedNow })).toEqual({
      kind: "snooze",
      durationMs: 2 * 60 * 60 * 1000,
      label: "2 hours",
    });
    expect(parseVoiceAction("snooze for half an hour", { nowMs: fixedNow })).toEqual({
      kind: "snooze",
      durationMs: 30 * 60 * 1000,
      label: "30 minutes",
    });
    const tomorrow = parseVoiceAction("snooze until tomorrow", { nowMs: fixedNow });
    expect(tomorrow.kind).toBe("snooze");
    if (tomorrow.kind === "snooze") {
      expect(tomorrow.label).toBe("until tomorrow");
      expect(tomorrow.durationMs).toBeGreaterThanOrEqual(60 * 60 * 1000);
    }
  });

  it("parses plan logging before release keywords", () => {
    expect(parseVoiceAction("log to plan add a merge shortcut")).toEqual({
      kind: "log_plan",
      text: "add a merge shortcut",
    });
    expect(parseVoiceAction("Hey Cue add to plan dark mode polish.")).toEqual({
      kind: "log_plan",
      text: "dark mode polish",
    });
    expect(parseVoiceAction("remind me to test iOS notifications")).toEqual({
      kind: "log_plan",
      text: "test iOS notifications",
    });
  });

  it("parses explicit and implicit replies to a thread", () => {
    expect(parseVoiceAction("tell it to run the unit tests")).toEqual({
      kind: "reply",
      text: "run the unit tests",
    });
    expect(parseVoiceAction("reply looks great, also check the deploy script")).toEqual({
      kind: "reply",
      text: "looks great, also check the deploy script",
    });
    expect(parseVoiceAction("add a test for the edge case", { allowImplicitReply: true })).toEqual({
      kind: "reply",
      text: "add a test for the edge case",
    });
    expect(parseVoiceAction("add a test for the edge case", { allowImplicitReply: false })).toEqual(
      {
        kind: "unknown",
        text: "add a test for the edge case",
      },
    );
  });

  it("parses open with and without a named thread", () => {
    expect(parseBriefingReply("hey I'll come and have a look at it")).toEqual({
      kind: "open",
      query: null,
    });
    expect(parseVoiceAction("open it")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("take a look")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("take look")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("a look")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("look")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("look at it")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("check it out")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("see it")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("let's look")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("view it")).toEqual({ kind: "open", query: null });
    expect(parseVoiceAction("look into the auth bug please", { allowImplicitReply: true })).toEqual(
      {
        kind: "reply",
        text: "look into the auth bug please",
      },
    );
    expect(parseVoiceAction("open Parley auth")).toEqual({
      kind: "open",
      query: "Parley auth",
    });
    expect(parseVoiceAction("jump to voice briefings")).toEqual({
      kind: "open",
      query: "voice briefings",
    });
  });

  it("parses ignore responses", () => {
    expect(parseBriefingReply("hey don't worry about it")).toEqual({ kind: "ignore" });
    expect(parseVoiceAction("never mind")).toEqual({ kind: "ignore" });
  });
});

describe("readVoiceBriefingEnabled", () => {
  it("defaults to false (opt-in) on SSR, empty storage, non-true values, and storage errors", () => {
    const originalWindow = globalThis.window;
    try {
      // SSR / no window
      Reflect.deleteProperty(globalThis, "window");
      expect(readVoiceBriefingEnabled()).toBe(false);

      // Empty localStorage -> opt-in default is false
      const storage = new Map<string, string>();
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: {
          localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => {
              storage.set(key, value);
            },
          },
        },
      });
      expect(readVoiceBriefingEnabled()).toBe(false);

      // Explicit opt-in enables voice briefings
      setVoiceBriefingEnabled(true);
      expect(readVoiceBriefingEnabled()).toBe(true);

      // Explicit opt-out disables voice briefings
      setVoiceBriefingEnabled(false);
      expect(readVoiceBriefingEnabled()).toBe(false);

      // Arbitrary non-"true" values remain disabled
      storage.set("cue:voice-briefing-enabled", "yes");
      expect(readVoiceBriefingEnabled()).toBe(false);

      // Restricted / throwing localStorage fails closed (false)
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: {
          localStorage: {
            getItem: () => {
              throw new Error("storage blocked");
            },
          },
        },
      });
      expect(readVoiceBriefingEnabled()).toBe(false);
    } finally {
      if (originalWindow === undefined) {
        Reflect.deleteProperty(globalThis, "window");
      } else {
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          writable: true,
          value: originalWindow,
        });
      }
    }
  });
});

describe("playListeningChime", () => {
  it("is safe to call when AudioContext is unavailable", () => {
    expect(() => playListeningChime()).not.toThrow();
  });
});

describe("findMatchingThread", () => {
  const env = EnvironmentId.make("env-1");
  const threads = [
    {
      id: ThreadId.make("t-1"),
      environmentId: env,
      title: "Fix voice briefings",
      projectTitle: "Cue",
    },
    {
      id: ThreadId.make("t-2"),
      environmentId: env,
      title: "Auth token refresh",
      projectTitle: "Parley",
    },
  ];

  it("matches threads by title substring or project name", () => {
    expect(findMatchingThread(threads, "voice")?.id).toBe("t-1");
    expect(findMatchingThread(threads, "parley")?.id).toBe("t-2");
    expect(findMatchingThread(threads, "nonexistent")).toBeNull();
  });
});

describe("buildSpokenStatusSummary", () => {
  it("builds a crisp natural spoken readout", () => {
    expect(
      buildSpokenStatusSummary({
        workingThreads: 0,
        waitingThreads: 0,
        errorThreads: 0,
        runningSubagents: 0,
        runningReleases: [],
      }),
    ).toBe("All quiet right now. Nothing running.");

    expect(
      buildSpokenStatusSummary({
        workingThreads: 2,
        waitingThreads: 1,
        errorThreads: 0,
        runningSubagents: 3,
        runningReleases: [{ kind: "deploy", projectTitle: "Cue" }],
      }),
    ).toBe("2 threads working, 3 subagents running and 1 thread waiting on you. Deploying Cue.");
  });
});

describe("clampSpeechText", () => {
  it("clamps long speech text to at most 880 characters on a clean boundary", () => {
    const short = "Hey Luke, all done.";
    expect(clampSpeechText(short, 880)).toBe(short);

    const longText = Array.from(
      { length: 40 },
      (_, idx) => `Sentence number ${idx + 1} explains what shipped cleanly for the user.`,
    ).join(" ");
    const clamped = clampSpeechText(longText, 880);
    expect(clamped.length).toBeLessThanOrEqual(880);
    expect(clamped).toMatch(/[.!?]$/);
    expect(clamped.endsWith("Sentence number")).toBe(false);
  });
});

describe("summarizeForVoiceBriefing", () => {
  it("strips code fences, markdown tables, rules, HTML, and section headers while keeping prose", () => {
    const markdown = [
      "## Summary",
      "Fixed the TTS payload overflow so long voice briefings never fail validation.",
      "",
      "```ts",
      "export const VoiceSynthesizeInput = Schema.Struct({ text: Schema.String });",
      "```",
      "",
      "<!-- hidden comment -->",
      "---",
      "",
      "### Changes",
      "| File | Change |",
      "| --- | --- |",
      "| bots.ts | Raised limit to 900 |",
      "",
      "- Raised the speech limit from 600 -> 900 characters — cleanly clamped on word boundaries.",
      "- Added unit test coverage for markdown stripping.",
      "",
      "### Verification",
      "- Ran `vp test run packages/tasks-web/src/ui/voiceBriefing.test.ts` and all tests passed.",
    ].join("\n");

    const summary = summarizeForVoiceBriefing(markdown);
    expect(summary).toBe(
      "Fixed the TTS payload overflow so long voice briefings never fail validation. Raised the speech limit from 600 to 900 characters, cleanly clamped on word boundaries.",
    );
    expect(summary).not.toContain("—");
    expect(summary).not.toContain("```");
    expect(summary).not.toContain("|");
  });

  it("drops parenthesized file-link lists, file links, URLs, commit SHAs, and CLI code spans while keeping readable labels", () => {
    const markdown = [
      "Updated the `Deploy` button and kept `Voice on` active across restarts ([VoiceTtsService.ts](/Users/luke/Development/cue/apps/server/src/VoiceTtsService.ts), [voiceBriefing.ts:42](/Users/luke/Development/cue/packages/tasks-web/src/ui/voiceBriefing.ts#L42)) (fb1b318155).",
      "Removed a broken check in [bots.ts:335](/abs/path/bots.ts#L335) and `packages/tasks-web/src/ui/voiceBriefing.ts` with `git status` and `--noEmit` (d114f69a32).",
      "See [the release guide](https://example.com/guide) or https://example.com/raw for more.",
    ].join("\n");

    const summary = summarizeForVoiceBriefing(markdown, { maxSentences: 3, maxChars: 360 });
    expect(summary).toBe(
      "Updated the Deploy button and kept Voice on active across restarts. Removed a broken check. See the release guide for more.",
    );
  });

  it("truncates a single very long sentence cleanly at a clause or word boundary", () => {
    const longSentence =
      "Refactored the background release pipeline to stream live progress over websockets, recover cleanly from transient disconnects, and keep the active thread responsive throughout long builds.";

    const summary = summarizeForVoiceBriefing(longSentence, { maxSentences: 1, maxChars: 110 });
    expect(summary).not.toBeNull();
    expect(summary!.length).toBeLessThanOrEqual(110);
    expect(summary).toMatch(/[.!?]$/);
    expect(summary).toBe(
      "Refactored the background release pipeline to stream live progress over websockets.",
    );
  });

  it("skips coding-agent git/test/deploy meta-chatter and section headers to surface substance", () => {
    const agentReply = [
      "Committed locally on cue (fece931dbd), 53/53 tests passing.",
      "",
      "### What's built",
      "1. Added ElevenLabs live voice briefings with barge-in.",
      "",
      "Hit Deploy whenever you want to test.",
    ].join("\n");

    expect(summarizeForVoiceBriefing(agentReply)).toBe(
      "Added ElevenLabs live voice briefings with barge-in.",
    );

    const richReply = [
      "Pushed to origin/main.",
      "53/53 tests passed.",
      "All tests passing.",
      "Verified locally with the preview.",
      "vp lint and typecheck are clean.",
      "",
      "### Files changed",
      "- **Updated:** [voiceBriefing.ts](/abs/path/voiceBriefing.ts)",
      "",
      "### To test it live",
      "1. **Briefing cleanup:** Removed canned suffixes from spoken thread summaries.",
      "2. **Chatter filter:** Skips commit and test noise when real substance is present.",
      "",
      "### How to test",
      "Click Deploy to try it out. Let me know what you think.",
    ].join("\n");

    expect(summarizeForVoiceBriefing(richReply)).toBe(
      "Removed canned suffixes from spoken thread summaries. Skips commit and test noise when real substance is present.",
    );

    // Falls back to meta-chatter only when the entire reply is meta-chatter.
    expect(
      summarizeForVoiceBriefing("Committed locally on cue (fece931dbd), 53/53 tests passing."),
    ).toBe("Committed locally on cue, 53/53 tests passing.");
  });

  it("returns null for empty, code-only, table-only, or header-only inputs", () => {
    expect(summarizeForVoiceBriefing(null)).toBeNull();
    expect(summarizeForVoiceBriefing(undefined)).toBeNull();
    expect(summarizeForVoiceBriefing("   \n\n  ")).toBeNull();
    expect(summarizeForVoiceBriefing("```ts\nconst x = 1;\n```")).toBeNull();
    expect(
      summarizeForVoiceBriefing(
        "## Summary\n\n### What's built\n### To test it live\n### How to test\n### Verification\n---",
      ),
    ).toBeNull();
    expect(summarizeForVoiceBriefing("| Col A | Col B |\n| --- | --- |\n| 1 | 2 |")).toBeNull();
  });
});

describe("voice briefing builders", () => {
  it("builds crisp boilerplate-free thread done briefings with and without summary", () => {
    const withSummary = buildThreadDoneBriefing({
      title: "Voice briefings",
      assistantText:
        "## Summary\n- Added natural spoken summaries for finished threads ([voiceBriefing.ts](/abs/voiceBriefing.ts)).\n- Bumped the TTS text cap to 900 characters.",
    });
    expect(withSummary).toBe(
      "Voice briefings is done. Added natural spoken summaries for finished threads. Bumped the TTS text cap to 900 characters.",
    );

    const withoutSummary = buildThreadDoneBriefing({
      title: "Voice briefings",
      assistantText: "```sh\nvp test run\n```",
    });
    expect(withoutSummary).toBe("Voice briefings is done.");

    const fromChatterReply = buildThreadDoneBriefing({
      title: "Live voice",
      assistantText:
        "Committed locally on cue (fece931dbd), 53/53 tests passing.\n\n### What's built\n1. Added ElevenLabs live voice briefings with barge-in.\n\nHit Deploy whenever you want to test.",
    });
    expect(fromChatterReply).toBe(
      "Live voice is done. Added ElevenLabs live voice briefings with barge-in.",
    );

    for (const spoken of [withSummary, withoutSummary, fromChatterReply]) {
      expect(spoken).not.toContain("Hey Luke");
      expect(spoken).not.toContain("Good to merge, deploy, or take a look?");
      expect(spoken).not.toMatch(/Say open to/i);
    }
  });

  it("builds boilerplate-free thread error briefings stripping stack frames and falling back to assistantText", () => {
    const stackError = [
      "Error: EADDRINUSE: address already in use :::3773",
      "    at Server.setupListenHandle [as _listen2] (node:net:1898:16)",
      "    at listenInCluster (node:net:1946:12)",
    ].join("\n");

    const fromError = buildThreadErrorBriefing({
      title: "Local dev server",
      lastError: stackError,
      assistantText: "Could not boot server.",
    });
    expect(fromError).toBe(
      "Local dev server hit an error. EADDRINUSE: address already in use 3773.",
    );

    const fromFallback = buildThreadErrorBriefing({
      title: "Auth migration",
      lastError: null,
      assistantText: "**Root cause:** Missing OAuth client secret in the local environment.",
    });
    expect(fromFallback).toBe(
      "Auth migration hit an error. Missing OAuth client secret in the local environment.",
    );

    const noDetail = buildThreadErrorBriefing({
      title: "Nightly sync",
      lastError: "",
      assistantText: null,
    });
    expect(noDetail).toBe("Nightly sync hit an error.");

    for (const spoken of [fromError, fromFallback, noDetail]) {
      expect(spoken).not.toContain("Heads up Luke");
      expect(spoken).not.toMatch(/Say open to/i);
    }
  });

  it("builds crisp release done briefings with concise detail when helpful", () => {
    expect(
      buildReleaseDoneBriefing({
        projectTitle: "Cue",
        kind: "merge",
        summary: "Merged to main.",
      }),
    ).toBe("Cue merged to main.");

    expect(
      buildReleaseDoneBriefing({
        projectTitle: "Cue",
        kind: "merge",
        summary: "Squashed 3 commits and deleted the feature branch (fb1b318155).",
      }),
    ).toBe("Cue merged to main. Squashed 3 commits and deleted the feature branch.");

    expect(
      buildReleaseDoneBriefing({
        projectTitle: "Cue",
        kind: "deploy",
        summary: "Installed the new build — restart the app to pick up the update.",
      }),
    ).toBe("Cue deployed. Installed the new build, restart the app to pick up the update.");

    expect(
      buildReleaseDoneBriefing({
        projectTitle: "Cue",
        kind: "deploy",
        summary: null,
      }),
    ).toBe("Cue deployed.");
  });

  it("builds boilerplate-free release error briefings from error or step fallback", () => {
    const fromError = buildReleaseErrorBriefing({
      projectTitle: "Cue",
      kind: "merge",
      error:
        "Error: Merge conflict in `packages/tasks-web/src/ui/voiceBriefing.ts`\n    at gitMerge (/app/release.ts:88:12)",
      step: "Merging branch",
    });
    expect(fromError).toBe("Cue merge failed. Merge conflict.");

    const fromStep = buildReleaseErrorBriefing({
      projectTitle: "Parley",
      kind: "deploy",
      error: null,
      step: "Building production bundle",
    });
    expect(fromStep).toBe("Parley deploy failed. Building production bundle.");

    const noDetail = buildReleaseErrorBriefing({
      projectTitle: "Parley",
      kind: "deploy",
      error: null,
      step: null,
    });
    expect(noDetail).toBe("Parley deploy failed.");

    for (const spoken of [fromError, fromStep, noDetail]) {
      expect(spoken).not.toContain("Heads up Luke");
      expect(spoken).not.toMatch(/Say open to/i);
      expect(spoken).not.toContain("Good to merge, deploy, or take a look?");
    }
  });
});
