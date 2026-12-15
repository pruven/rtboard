import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAILURE_TTL, fetchLinkPreview } from "./linkPreview";

const jsonResponse = (data: unknown, ok = true) =>
  ({ ok, json: async () => ({ data }) }) as Response;

describe("fetchLinkPreview", () => {
  beforeEach(() => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads title, description, and image from the Microlink response", async () => {
    const fetcher = vi.fn(async () =>
      jsonResponse({
        title: "  Example article  ",
        description: "A summary.",
        image: {
          url: "https://cdn.example.com/og.jpg",
          width: 1200,
          height: 630,
          type: "image/jpeg",
          size: 42000,
        },
      }),
    );
    const preview = await fetchLinkPreview(
      "https://example.com/article-1",
      fetcher as unknown as typeof fetch,
    );
    expect(preview).toEqual({
      image: "https://cdn.example.com/og.jpg",
      imageWidth: 1200,
      imageHeight: 630,
      title: "Example article",
      description: "A summary.",
    });
    expect(fetcher).toHaveBeenCalledWith(
      `https://api.microlink.io/?url=${encodeURIComponent("https://example.com/article-1")}`,
    );
  });

  it("drops favicon-sized and non-image results but keeps the text", async () => {
    const tiny = await fetchLinkPreview(
      "https://example.com/post/tiny",
      (async () =>
        jsonResponse({
          title: "Tiny icon page",
          image: {
            url: "https://example.com/favicon.ico",
            width: 32,
            height: 32,
            type: "image/x-icon",
          },
        })) as unknown as typeof fetch,
    );
    expect(tiny).toEqual({ title: "Tiny icon page" });

    const wrongType = await fetchLinkPreview(
      "https://example.com/post/wrong-type",
      (async () =>
        jsonResponse({
          title: "Video page",
          image: {
            url: "https://cdn.example.com/clip.mp4",
            width: 1280,
            height: 720,
            type: "video/mp4",
          },
        })) as unknown as typeof fetch,
    );
    expect(wrongType).toEqual({ title: "Video page" });
  });

  it("resolves relative image URLs against the page URL", async () => {
    const preview = await fetchLinkPreview(
      "https://example.com/post/2",
      (async () =>
        jsonResponse({ image: { url: "/images/og.png" } })) as unknown as typeof fetch,
    );
    expect(preview?.image).toBe("https://example.com/images/og.png");
  });

  it("drops unsafe image URLs and empty text", async () => {
    const preview = await fetchLinkPreview(
      "https://example.com/post/3",
      (async () =>
        jsonResponse({
          title: "   ",
          description: "",
          image: { url: "javascript:alert(1)" },
        })) as unknown as typeof fetch,
    );
    expect(preview).toBeNull();
  });

  it("resolves null when the request fails", async () => {
    await expect(
      fetchLinkPreview("https://example.com/post/4", (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch),
    ).resolves.toBeNull();
    await expect(
      fetchLinkPreview(
        "https://example.com/post/5",
        (async () => jsonResponse({}, false)) as unknown as typeof fetch,
      ),
    ).resolves.toBeNull();
  });

  it("serves repeat lookups from the persisted cache after a module reload", async () => {
    // The in-memory cache survives between tests in this file, so a plain
    // second lookup would never exercise the localStorage read path. Reload
    // the module to prove loadCache() really restores persisted previews.
    const url = "https://example.com/post/6";
    const fetcher = vi.fn(async () => jsonResponse({ title: "Cached" }));
    const first = await fetchLinkPreview(url, fetcher as unknown as typeof fetch);
    expect(localStorage.getItem("rtboard.linkPreviews.v1")).toContain(url);

    vi.resetModules();
    const fresh = await import("./linkPreview");
    const mustNotBeCalled = vi.fn(async (): Promise<Response> => {
      throw new Error("must not be called");
    });
    const second = await fresh.fetchLinkPreview(
      url,
      mustNotBeCalled as unknown as typeof fetch,
    );
    expect(mustNotBeCalled).not.toHaveBeenCalled();
    expect(second).toEqual(first);
  });

  it("does not persist failures, and retries them after the TTL", async () => {
    const url = "https://example.com/post/transient";
    let now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const failing = vi.fn(async (): Promise<Response> => {
        throw new Error("offline");
      });
      await expect(
        fetchLinkPreview(url, failing as unknown as typeof fetch),
      ).resolves.toBeNull();
      // Within the TTL the failure is remembered (no second request)...
      now += FAILURE_TTL - 1;
      await expect(
        fetchLinkPreview(url, failing as unknown as typeof fetch),
      ).resolves.toBeNull();
      expect(failing).toHaveBeenCalledTimes(1);
      // ...but nothing was written to localStorage for it.
      expect(localStorage.getItem("rtboard.linkPreviews.v1") ?? "").not.toContain(
        url,
      );
      // Once the TTL expires the lookup is retried — and now succeeds.
      now += 2;
      const succeeding = vi.fn(async () =>
        jsonResponse({ title: "Recovered" }),
      );
      await expect(
        fetchLinkPreview(url, succeeding as unknown as typeof fetch),
      ).resolves.toEqual({ title: "Recovered" });
      expect(succeeding).toHaveBeenCalledTimes(1);
      expect(failing).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("shares one in-flight request between concurrent lookups", async () => {
    const url = "https://example.com/post/7";
    let resolveFetch!: (r: Response) => void;
    const fetcher = vi.fn(
      () => new Promise<Response>((resolve) => (resolveFetch = resolve)),
    );
    const a = fetchLinkPreview(url, fetcher as unknown as typeof fetch);
    const b = fetchLinkPreview(url, fetcher as unknown as typeof fetch);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    resolveFetch(jsonResponse({ title: "Shared" }));
    await expect(a).resolves.toMatchObject({ title: "Shared" });
    await expect(b).resolves.toMatchObject({ title: "Shared" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
