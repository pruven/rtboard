// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

class FakeBroadcastChannel {
  static instances = new Set<FakeBroadcastChannel>();
  readonly name: string;
  private listeners = new Set<(event: MessageEvent) => void>();
  constructor(name: string) {
    this.name = name;
    FakeBroadcastChannel.instances.add(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (type === "message") this.listeners.add(listener);
  }
  removeEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (type === "message") this.listeners.delete(listener);
  }
  postMessage(data: unknown) {
    for (const other of [...FakeBroadcastChannel.instances]) {
      if (other === this || other.name !== this.name) continue;
      for (const listener of [...other.listeners])
        listener({ data } as MessageEvent);
    }
  }
  close() {
    FakeBroadcastChannel.instances.delete(this);
    this.listeners.clear();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const channel of [...FakeBroadcastChannel.instances]) channel.close();
});

// Each load gets a fresh module (fresh tab id and lazy channel), mirroring
// a separate browser tab.
async function loadTabSync(withChannel = true) {
  vi.resetModules();
  vi.stubGlobal(
    "BroadcastChannel",
    withChannel ? FakeBroadcastChannel : undefined,
  );
  return import("./tabSync");
}

describe("tab sync channel", () => {
  it("delivers another tab's save notification and stops after unsubscribe", async () => {
    const sync = await loadTabSync();
    const handler = vi.fn();
    const unsubscribe = sync.subscribeToWorkspaceSaves(handler);

    // Our own save must not echo back to this tab.
    sync.notifyWorkspaceSaved(100);
    expect(handler).not.toHaveBeenCalled();

    const otherTab = new FakeBroadcastChannel(sync.workspaceSyncChannel);
    otherTab.postMessage({
      type: "workspace-saved",
      senderId: "another-tab",
      savedAt: 200,
    });
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ senderId: "another-tab", savedAt: 200 }),
    );

    unsubscribe();
    otherTab.postMessage({
      type: "workspace-saved",
      senderId: "another-tab",
      savedAt: 300,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    otherTab.close();
  });

  it("ignores its own messages and malformed payloads", async () => {
    const sync = await loadTabSync();
    const handler = vi.fn();
    sync.subscribeToWorkspaceSaves(handler);
    const otherTab = new FakeBroadcastChannel(sync.workspaceSyncChannel);

    otherTab.postMessage({
      type: "workspace-saved",
      senderId: sync.currentTabId(),
      savedAt: 1,
    });
    otherTab.postMessage(null);
    otherTab.postMessage("workspace-saved");
    otherTab.postMessage({ type: "something-else", senderId: "x", savedAt: 1 });
    otherTab.postMessage({ type: "workspace-saved", senderId: "x" });
    otherTab.postMessage({ type: "workspace-saved", senderId: "", savedAt: 1 });

    expect(handler).not.toHaveBeenCalled();
    expect(sync.currentTabId()).toBe(sync.currentTabId());
    expect(sync.currentTabId().length).toBeGreaterThan(0);
    otherTab.close();
  });

  it("fails open when BroadcastChannel is unavailable", async () => {
    const sync = await loadTabSync(false);
    expect(() => sync.notifyWorkspaceSaved()).not.toThrow();
    const unsubscribe = sync.subscribeToWorkspaceSaves(vi.fn());
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe()).not.toThrow();
  });
});

describe("saveWorkspace broadcasting", () => {
  it("broadcasts only after the workspace was actually persisted", async () => {
    vi.resetModules();
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    vi.stubGlobal("indexedDB", undefined);
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    });
    const storage = await import("./storage");
    const sync = await import("./tabSync");

    const received: unknown[] = [];
    const otherTab = new FakeBroadcastChannel(sync.workspaceSyncChannel);
    otherTab.addEventListener("message", (e) => received.push(e.data));

    await storage.saveWorkspace({ boards: [], active: "" });
    expect(received).toEqual([
      expect.objectContaining({
        type: "workspace-saved",
        senderId: sync.currentTabId(),
        savedAt: expect.any(Number),
      }),
    ]);

    // IndexedDB is unavailable here, so persistence falls back to
    // localStorage; when that write fails the save rejects and no
    // other tab is told about a save that never happened.
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {},
    });
    await expect(
      storage.saveWorkspace({ boards: [], active: "" }),
    ).rejects.toThrow();
    expect(received).toHaveLength(1);
    otherTab.close();
  });
});
