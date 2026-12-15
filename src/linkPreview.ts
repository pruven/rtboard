import {
  safeUrl,
  sanitizeLinkPreview,
  type LinkPreview,
} from "./model";

export type { LinkPreview };

const API = "https://api.microlink.io/";
const CACHE_KEY = "rtboard.linkPreviews.v1";
const MAX_CONCURRENT = 4;

type Cache = Record<string, LinkPreview | null>;

let cache: Cache | null = null;
const inFlight = new Map<string, Promise<LinkPreview | null>>();

function loadCache(): Cache {
  if (cache) return cache;
  cache = {};
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        for (const [url, value] of Object.entries(parsed)) {
          cache[url] = value === null ? null : sanitizeLinkPreview(value) ?? null;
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
 * Open Graph preview for a URL, from the local cache (persisted in
 * localStorage) or the Microlink API. Concurrent calls for the same URL
 * share one request; failures resolve to null and are cached too, so a
 * dead link is not retried on every board load.
 */
export function fetchLinkPreview(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<LinkPreview | null> {
  const store = loadCache();
  if (url in store) return Promise.resolve(store[url]);
  const pending = inFlight.get(url);
  if (pending) return pending;
  const request = requestPreview(url, fetcher)
    .then((preview) => {
      store[url] = preview;
      saveCache();
      return preview;
    })
    .finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}
