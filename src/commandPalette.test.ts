import { describe, expect, it } from "vitest";
import { filterCommands, scoreCommand } from "./commandPalette";

const commands = [
  { title: "Toggle theme", keywords: "dark light switch mode" },
  { title: "Toggle grid", keywords: "dot grid dots background" },
  { title: "Fit to content", keywords: "zoom frame view" },
  { title: "Zoom in", keywords: "magnify bigger" },
  { title: "Zoom out", keywords: "smaller scale down" },
  { title: "Reset zoom to 100%", keywords: "actual size 100 percent" },
  { title: "Undo" },
  { title: "Redo" },
  { title: "Duplicate selection" },
];

const titles = (query: string) =>
  filterCommands(commands, query).map((c) => c.title);

describe("filterCommands", () => {
  it("returns every command in order for an empty query", () => {
    expect(titles("")).toEqual(commands.map((c) => c.title));
    expect(titles("   ")).toEqual(commands.map((c) => c.title));
  });

  it("ranks the intended command first for exact phrases", () => {
    expect(titles("toggle theme")[0]).toBe("Toggle theme");
    expect(titles("fit")[0]).toBe("Fit to content");
    expect(titles("duplicate")[0]).toBe("Duplicate selection");
  });

  it("does not match Zoom out for 'zoom in'", () => {
    const result = titles("zoom in");
    expect(result[0]).toBe("Zoom in");
    expect(result).not.toContain("Zoom out");
  });

  it("matches keywords that are not in the title", () => {
    expect(titles("dark")).toContain("Toggle theme");
    expect(titles("switch to dark mode")).toContain("Toggle theme");
    expect(titles("dots")).toContain("Toggle grid");
  });

  it("matches scattered subsequences per token", () => {
    expect(titles("tg theme")).toContain("Toggle theme");
    expect(titles("zm in")).toContain("Zoom in");
  });

  it("requires every token to match somewhere", () => {
    expect(titles("reset 100")).toEqual(["Reset zoom to 100%"]);
    expect(titles("toggle zebra")).toEqual([]);
  });

  it("returns nothing for a query with no matches", () => {
    expect(titles("qqqq")).toEqual([]);
  });
});

describe("scoreCommand", () => {
  it("scores an empty query as 0 for every command", () => {
    expect(scoreCommand("", commands[0])).toBe(0);
    expect(scoreCommand("  ", commands[0])).toBe(0);
  });

  it("returns null when a token cannot match", () => {
    expect(scoreCommand("zebra", { title: "Toggle theme" })).toBeNull();
  });

  it("prefers title matches over keyword matches", () => {
    const byTitle = scoreCommand("grid", { title: "Toggle grid" });
    const byKeyword = scoreCommand("grid", {
      title: "Dots",
      keywords: "grid",
    });
    expect(byTitle).not.toBeNull();
    expect(byKeyword).not.toBeNull();
    expect(byTitle!).toBeGreaterThan(byKeyword!);
  });
});
