// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  recentBoardLimit,
  recentBoardsKey,
  readRecentBoards,
  recordRecentBoard,
  removeRecentBoard,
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
