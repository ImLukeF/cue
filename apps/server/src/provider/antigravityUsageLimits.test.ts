import { describe, expect, it } from "vite-plus/test";

import { antigravityUsageLimitsFromOutput } from "./antigravityUsageLimits.ts";

const CHECKED_AT = "2026-12-03T01:15:00.000Z";

const SAMPLE_AGY_USAGE_JSON = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.79075,
              reset_time: "2026-12-08T06:10:47Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.9075,
              reset_time: "2026-12-03T04:04:36Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "2026-12-06T06:03:18Z",
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
});

describe("antigravityUsageLimitsFromOutput", () => {
  it("maps Gemini and 3P 5h/weekly buckets into usage windows and drops epoch-0 reset times", () => {
    const limits = antigravityUsageLimitsFromOutput(SAMPLE_AGY_USAGE_JSON, CHECKED_AT);
    expect(limits).toEqual({
      checkedAt: CHECKED_AT,
      windows: [
        {
          id: "3p-5h",
          kind: "session",
          label: "5h · Claude & GPT",
          usedPercent: 0,
          windowDurationMins: 300,
        },
        {
          id: "gemini-5h",
          kind: "session",
          label: "5h · Gemini",
          usedPercent: 9.3,
          windowDurationMins: 300,
          resetsAt: "2026-12-03T04:04:36.000Z",
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Weekly · Claude & GPT",
          usedPercent: 0,
          windowDurationMins: 10080,
          resetsAt: "2026-12-06T06:03:18.000Z",
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Weekly · Gemini",
          usedPercent: 20.9,
          windowDurationMins: 10080,
          resetsAt: "2026-12-08T06:10:47.000Z",
        },
      ],
    });
  });

  it("returns undefined for malformed, failed, or empty outputs", () => {
    expect(antigravityUsageLimitsFromOutput("", CHECKED_AT)).toBeUndefined();
    expect(antigravityUsageLimitsFromOutput("not json", CHECKED_AT)).toBeUndefined();
    expect(
      antigravityUsageLimitsFromOutput(
        JSON.stringify({ status: "ERROR", command: { name: "usage", data: { groups: [] } } }),
        CHECKED_AT,
      ),
    ).toBeUndefined();
    expect(
      antigravityUsageLimitsFromOutput(
        JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [] } } }),
        CHECKED_AT,
      ),
    ).toBeUndefined();
  });
});
