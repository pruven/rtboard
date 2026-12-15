import {
  safeUrl,
  sanitizeLinkPreview,
  type LinkPreview,
} from "./model";

export type { LinkPreview };

const API = "https://api.microlink.io/";
const CACHE_KEY = "rtboard.linkPreviews.v1";
const MAX_CONCURRENT = 4;
// Failures are only suppressed for a while, in memory: a transient network
// error or rate limit must not disable a link's preview forever, and a
// failure must not be persisted where it would outlive the outage.
export const FAILURE_TTL = 15 * 60 * 1000;

type Cache = Record<string, LinkPreview>;

let cache: Cache | null = null;
const inFlight = new Map<string, Promise<LinkPreview | null>>();
const failedAt = new Map<string, number>();

function loadCache(): Cache {
  if (cache) return cache;
  cache = {};
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        for (const [url, value] of Object.entries(parsed)) {
          // Only successful previews are persisted (older versions stored
          // null for failures; those entries are ignored and will be
          // overwritten on the next save).
          const preview = sanitizeLinkPreview(value);
          if (preview) cache[url] = preview;
        }
      }
    }
  } catch {
    // Storage blocked or corrupt: previews still work, just uncached.
  }
  return cache;
}

function saveCache() {
  try {
    globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore: caching is best-effort.
  }
}

// Microlink answers arbitrary pages' Open Graph tags with CORS enabled,
// which a direct fetch of the target page usually cannot. Requests are
// capped so importing a batch of links does not fire them all at once.
let activeRequests = 0;
const waiters: Array<() => void> = [];
const acquire = (): Promise<void> => {
  if (activeRequests < MAX_CONCURRENT) {
    activeRequests++;
    return Promise.resolve();
  }
  return new Promise((resolve) =>
    waiters.push(() => {
      activeRequests++;
      resolve();
    }),
  );
};
const release = () => {
  activeRequests--;
  waiters.shift()?.();
};

async function requestPreview(
  url: string,
  fetcher: typeof fetch,
): Promise<LinkPreview | null> {
  await acquire();
  try {
    const res = await fetcher(`${API}?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        title?: unknown;
        description?: unknown;
        image?:
          | {
              url?: unknown;
              width?: unknown;
              height?: unknown;
              type?: unknown;
              size?: unknown;
            }
          | string;
      };
    };
    const data = json?.data;
    if (!data) return null;
    const imageData = typeof data.image === "object" ? data.image : undefined;
    const rawImage =
      typeof data.image === "string"
        ? data.image
        : typeof imageData?.url === "string"
          ? imageData.url
          : undefined;
    let image: string | undefined;
    if (rawImage) {
      try {
        image = safeUrl(new URL(rawImage, url).href) || undefined;
      } catch {
        image = undefined;
      }
    }
    // Microlink sometimes reports a favicon or tracking pixel as the image.
    // A declared non-image type, or a tiny bitmap, is not a preview worth
    // growing the card for — the title/description are still useful.
    const width = typeof imageData?.width === "number" ? imageData.width : undefined;
    const height =
      typeof imageData?.height === "number" ? imageData.height : undefined;
    const declaredType =
      typeof imageData?.type === "string" ? imageData.type : undefined;
    if (
      image &&
      ((declaredType && !declaredType.startsWith("image/")) ||
        (width !== undefined && height !== undefined && (width < 120 || height < 120)))
    ) {
      image = undefined;
    }
    return (
      sanitizeLinkPreview({
        image,
        imageWidth: image ? width : undefined,
        imageHeight: image ? height : undefined,
        title: data.title,
        description: data.description,
      }) ?? null
    );
  } catch {
    return null;
  } finally {
    release();
  }
}

/**
 * Forget a cached preview image that turned out to be dead (it failed to
 * load on the board). Title/description are kept; an image-only preview is
 * dropped entirely and the URL is failure-stamped so it is not refetched
 * (and re-broken) until the TTL expires.
 */
export function forgetLinkPreviewImage(url: string) {
  const store = loadCache();
  const cached = store[url];
  if (!cached?.image) return;
  const stripped = sanitizeLinkPreview({
    ...cached,
    image: undefined,
    imageWidth: undefined,
    imageHeight: undefined,
  });
  if (stripped) {
    store[url] = stripped;
  } else {
    delete store[url];
    failedAt.set(url, Date.now());
  }
  saveCache();
}

/**
 * Open Graph preview for a URL, from the local cache (persisted in
 * localStorage) or the Microlink API. Concurrent calls for the same URL
 * share one request. Failures resolve to null and suppress retries only
 * for FAILURE_TTL (in memory), so transient errors recover on their own.
 */
export function fetchLinkPreview(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<LinkPreview | null> {
  const store = loadCache();
  if (url in store) return Promise.resolve(store[url]);
  const failed = failedAt.get(url);
  if (failed !== undefined) {
    if (Date.now() - failed < FAILURE_TTL) return Promise.resolve(null);
    failedAt.delete(url);
  }
  const pending = inFlight.get(url);
  if (pending) return pending;
  const request = requestPreview(url, fetcher)
    .then((preview) => {
      if (preview) {
        store[url] = preview;
        failedAt.delete(url);
        saveCache();
      } else {
        failedAt.set(url, Date.now());
      }
      return preview;
    })
    .finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}
