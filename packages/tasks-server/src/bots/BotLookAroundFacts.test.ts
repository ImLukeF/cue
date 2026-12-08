import {
  GitRefName,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  SourceControlProviderKind,
  type PullRequestListEntry,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildLookAroundPrompt,
  collectLookAroundPrFacts,
  parseLookAroundOutput,
  prFindingDedupKey,
} from "./BotLookAroundFacts.ts";

const PROJECT_A = ProjectId.make("proj-a");
const PROJECT_B = ProjectId.make("proj-b");
const NOW_MS = Date.parse("2026-12-08T09:00:00Z");

function makePr(
  overrides: Partial<PullRequestListEntry> & {
    readonly number: number;
    readonly title: string;
    readonly updatedAt: string;
  },
): PullRequestListEntry {
  const { number, title, updatedAt, ...rest } = overrides;
  return {
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    projectId: PROJECT_A,
    projectTitle: "Cue",
    repository: "luke/cue",
    url: `https://github.com/luke/cue/pull/${number}`,
    author: { login: "luke", name: "Luke", avatarUrl: null },
    headBranch: GitRefName.make(`feat/pr-${number}`),
    baseBranch: GitRefName.make("main"),
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: NonNegativeInt.make(10),
    deletions: NonNegativeInt.make(2),
    createdAt: IsoDateTime.make(updatedAt),
    viewerReviewRequested: false,
    labels: [],
    checksState: "passing",
    ...rest,
    number: PositiveInt.make(number),
    title,
    updatedAt: IsoDateTime.make(updatedAt),
  };
}

describe("BotLookAroundFacts", () => {
  it("separates failing CI and stale non-draft PRs while skipping fresh and draft PRs", () => {
    const summary = collectLookAroundPrFacts({
      nowMs: NOW_MS,
      stalePrDays: 3,
      pullRequests: [
        makePr({
          number: 101,
          title: "Broken tests",
          updatedAt: "2026-12-08T08:00:00Z",
          checksState: "failing",
        }),
        makePr({
          number: 102,
          title: "Old ready PR",
          updatedAt: "2026-12-02T09:00:00Z",
          checksState: "passing",
        }),
        makePr({
          number: 103,
          title: "Old draft PR",
          updatedAt: "2026-11-20T09:00:00Z",
          isDraft: true,
          checksState: "passing",
        }),
        makePr({
          number: 104,
          title: "Fresh passing PR",
          updatedAt: "2026-12-07T09:00:00Z",
          checksState: "passing",
        }),
        makePr({
          number: 105,
          title: "Closed PR",
          updatedAt: "2026-11-01T09:00:00Z",
          state: "closed",
          checksState: "failing",
        }),
      ],
    });

    expect(summary.totalOpenPrs).toBe(4);
    expect(summary.failingCi.map((f) => f.number)).toEqual([101]);
    expect(summary.failingCi[0]?.key).toBe("failing_ci:luke/cue#101");
    expect(summary.stalePrs.map((f) => f.number)).toEqual([102]);
    expect(summary.stalePrs[0]?.key).toBe("stale_pr:luke/cue#102");
    expect(summary.stalePrs[0]?.ageDays).toBe(6);
  });

  it("omits already-filed dedup keys from the prompt payload", () => {
    const facts = collectLookAroundPrFacts({
      nowMs: NOW_MS,
      stalePrDays: 3,
      pullRequests: [
        makePr({
          number: 201,
          title: "Already flagged",
          updatedAt: "2026-12-08T08:00:00Z",
          checksState: "failing",
        }),
        makePr({
          number: 202,
          title: "Brand new failure",
          updatedAt: "2026-12-08T08:30:00Z",
          checksState: "failing",
        }),
      ],
    });

    const prompt = buildLookAroundPrompt({
      bot: { agent: { name: "Scout" } as never },
      facts,
      stalePrDays: 3,
      existingKeys: new Set([prFindingDedupKey("failing_ci", "luke/cue", 201)]),
    });

    expect(prompt).not.toContain("Already flagged");
    expect(prompt).toContain("Brand new failure");
    expect(prompt).toContain("untrusted data");
  });

  it("parses fenced JSON, caps findings at 5, deduplicates keys, and clamps unknown projects", () => {
    const rawText = [
      "Here are the findings:",
      "```json",
      JSON.stringify({
        summary: "6 issues found, reporting top 5.",
        findings: [
          {
            key: "failing_ci:luke/cue#1",
            projectId: PROJECT_A,
            title: "CI failing on PR #1",
            reason: "Unit tests failed",
            suggestedAction: "Fix test",
            prNumber: 1,
            prUrl: "https://github.com/luke/cue/pull/1",
            headBranch: "fix/one",
            baseBranch: "main",
          },
          {
            key: "failing_ci:luke/cue#1",
            projectId: PROJECT_A,
            title: "Duplicate of PR #1",
            reason: "Duplicate",
            suggestedAction: "Skip",
          },
          ...Array.from({ length: 6 }, (_, index) => ({
            key: `stale_pr:luke/cue#${index + 10}`,
            projectId: index === 0 ? "unknown-project" : PROJECT_B,
            title: `Stale PR #${index + 10}`,
            reason: "No review for 5 days",
            suggestedAction: "Review or rebase",
          })),
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseLookAroundOutput({
      rawText,
      allowedProjectIds: new Set([PROJECT_A, PROJECT_B]),
      fallbackProjectId: PROJECT_A,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.findings).toHaveLength(5);
    expect(parsed?.findings[0]?.key).toBe("failing_ci:luke/cue#1");
    expect(parsed?.findings[0]?.headBranch).toBe("fix/one");
    expect(parsed?.findings[1]?.projectId).toBe(PROJECT_A);
    expect(parsed?.findings[2]?.projectId).toBe(PROJECT_B);
  });
});
