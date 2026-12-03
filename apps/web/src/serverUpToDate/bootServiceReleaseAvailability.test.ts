import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ensureBootServiceReleaseChecked,
  probeBootServiceReleasePublished,
  resetBootServiceReleaseAvailabilityForTest,
} from "./bootServiceReleaseAvailability";

describe("bootServiceReleaseAvailability", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetBootServiceReleaseAvailabilityForTest();
  });

  it("returns pending on 404 or when SHA256SUMS is not uploaded yet", async () => {
    const fetch404 = vi.fn(
      async () => new Response(null, { status: 404 }),
    ) as unknown as typeof fetch;
    expect(await probeBootServiceReleasePublished("0.2.0-beta.14", fetch404)).toBe("pending");

    const fetchNoChecksums = vi.fn(
      async () =>
        new Response(JSON.stringify({ draft: false, assets: [{ name: "Cue-0.2.0-arm64.dmg" }] }), {
          status: 200,
        }),
    ) as unknown as typeof fetch;
    expect(await probeBootServiceReleasePublished("0.2.0", fetchNoChecksums)).toBe("pending");
  });

  it("returns published once SHA256SUMS is attached and caches it", async () => {
    const fetchOk = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            draft: false,
            assets: [{ name: "SHA256SUMS" }, { name: "t3-0.2.0-linux-x64.tar.gz" }],
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;

    expect(await ensureBootServiceReleaseChecked("0.2.0", fetchOk)).toBe("published");
    expect(await ensureBootServiceReleaseChecked("0.2.0", fetchOk)).toBe("published");
    expect(fetchOk).toHaveBeenCalledTimes(1);
  });

  it("fails open on rate limit or network error so updates are never locked out", async () => {
    const fetch403 = vi.fn(
      async () => new Response(null, { status: 403 }),
    ) as unknown as typeof fetch;
    expect(await probeBootServiceReleasePublished("0.2.0-beta.15", fetch403)).toBe("published");

    const fetchBoom = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await probeBootServiceReleasePublished("0.2.0-beta.15", fetchBoom)).toBe("published");
  });

  it("rechecks pending versions until published", async () => {
    vi.useFakeTimers();
    let call = 0;
    const fetchEventually = vi.fn(async () => {
      call += 1;
      if (call === 1) return new Response(null, { status: 404 });
      return new Response(JSON.stringify({ draft: false, assets: [{ name: "SHA256SUMS" }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    expect(await ensureBootServiceReleaseChecked("0.2.0-beta.16", fetchEventually)).toBe("pending");
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await ensureBootServiceReleaseChecked("0.2.0-beta.16", fetchEventually)).toBe(
      "published",
    );
    expect(fetchEventually).toHaveBeenCalledTimes(2);
  });
});
