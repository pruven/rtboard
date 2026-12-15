// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoard } from "./model";
import {
  recentBoardLimit,
  recentBoardsKey,
  readRecentBoards,
  readWorkspace,
  readWorkspaceStrict,
  recordRecentBoard,
  removeRecentBoard,
  storageKey,
} from "./storage";

beforeEach(() => {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("recent boards", () => {
  it("starts empty and records opened boards most-recent first", () => {
    expect(readRecentBoards()).toEqual([]);
    expect(recordRecentBoard("a")).toEqual(["a"]);
    expect(recordRecentBoard("b")).toEqual(["b", "a"]);
    expect(JSON.parse(localStorage.getItem(recentBoardsKey)!)).toEqual(["b", "a"]);
  });
  it("moves a reopened board to the front without duplicating it", () => {
    recordRecentBoard("a");
    recordRecentBoard("b");
    expect(recordRecentBoard("a")).toEqual(["a", "b"]);
  });
  it("caps the list and drops the oldest boards", () => {
    for (let i = 0; i < recentBoardLimit + 2; i++) recordRecentBoard(`board-${i}`);
    const ids = readRecentBoards();
    expect(ids).toHaveLength(recentBoardLimit);
    expect(ids[0]).toBe(`board-${recentBoardLimit + 1}`);
    expect(ids).not.toContain("board-0");
  });
  it("ignores empty ids and removes deleted boards", () => {
    recordRecentBoard("a");
    recordRecentBoard("b");
    expect(recordRecentBoard("")).toEqual(["b", "a"]);
    expect(removeRecentBoard("a")).toEqual(["b"]);
    expect(readRecentBoards()).toEqual(["b"]);
  });
  it("sanitizes malformed stored values", () => {
    localStorage.setItem(recentBoardsKey, JSON.stringify(["a", 1, null, "a", "", "b"]));
    expect(readRecentBoards()).toEqual(["a", "b"]);
    localStorage.setItem(recentBoardsKey, "{not json");
    expect(readRecentBoards()).toEqual([]);
    localStorage.setItem(recentBoardsKey, JSON.stringify({ id: "a" }));
    expect(readRecentBoards()).toEqual([]);
  });
  it("still updates in memory when browser storage is blocked", async () => {
    vi.resetModules();
    const fresh = await import("./storage");
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    });
    expect(fresh.readRecentBoards()).toEqual([]);
    expect(fresh.recordRecentBoard("a")).toEqual(["a"]);
    expect(fresh.recordRecentBoard("b")).toEqual(["b", "a"]);
    expect(fresh.readRecentBoards()).toEqual(["b", "a"]);
    expect(fresh.removeRecentBoard("a")).toEqual(["b"]);
    expect(fresh.readRecentBoards()).toEqual(["b"]);
  });
  it("keeps recents in memory when writes fail but reads succeed stale", async () => {
    vi.resetModules();
    const fresh = await import("./storage");
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => { throw new Error("quota exceeded"); },
      removeItem: () => {},
    });
    expect(fresh.recordRecentBoard("a")).toEqual(["a"]);
    expect(fresh.recordRecentBoard("b")).toEqual(["b", "a"]);
    expect(fresh.readRecentBoards()).toEqual(["b", "a"]);
  });
});

// Minimal IndexedDB that opens successfully; `stored` is the record its
// get returns (undefined for no workspace stored yet).
function stubEmptyIndexedDB(stored: unknown = undefined) {
  const makeRequest = (result?: unknown) => {
    const request: Record<string, unknown> = { result };
    queueMicrotask(() => {
      (request.onsuccess as (() => void) | undefined)?.();
    });
    return request;
  };
  const db = {
    transaction: () => ({
      objectStore: () => ({ get: () => makeRequest(stored) }),
    }),
    close: () => {},
  };
  vi.stubGlobal("indexedDB", {
    open: () => makeRequest(db),
  });
}

describe("readWorkspaceStrict", () => {
  it("resolves an empty workspace when storage reads successfully but holds nothing", async () => {
    stubEmptyIndexedDB();
    await expect(readWorkspaceStrict()).resolves.toEqual({ boards: [], active: "" });
  });

  it("falls back to the localStorage workspace when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const board = createBoard("Legacy board");
    localStorage.setItem(storageKey, JSON.stringify({ boards: [board], active: board.id }));
    const workspace = await readWorkspaceStrict();
    expect(workspace.active).toBe(board.id);
    expect(workspace.boards[0]).toMatchObject({ id: board.id, name: "Legacy board" });
  });

  it("rejects when neither store can be read, while readWorkspace still falls back to empty", async () => {
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => {},
      removeItem: () => {},
    });
    await expect(readWorkspaceStrict()).rejects.toThrow("blocked");
    await expect(readWorkspace()).resolves.toEqual({ boards: [], active: "" });
  });

  it("rejects a present malformed IndexedDB record instead of resolving empty", async () => {
    stubEmptyIndexedDB({ boards: "corrupt" });
    await expect(readWorkspaceStrict()).rejects.toThrow("malformed");
    // The lenient startup read still falls back to an empty workspace.
    await expect(readWorkspace()).resolves.toEqual({ boards: [], active: "" });
  });

  it("rejects a present malformed localStorage record instead of resolving empty", async () => {
    stubEmptyIndexedDB();
    localStorage.setItem(storageKey, JSON.stringify({ boards: "corrupt" }));
    await expect(readWorkspaceStrict()).rejects.toThrow("malformed");
    await expect(readWorkspace()).resolves.toEqual({ boards: [], active: "" });
  });
});
