// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  GRID_SIZE,
  SNAP_THRESHOLD,
  snapDragPosition,
  snapToGrid,
  type Item,
} from "./model";

const item = (id: string, x: number, y: number, w = 100, h = 100): Item =>
  ({ id, kind: "shape", x, y, w, h, text: id });

describe("snapToGrid", () => {
  it("rounds to the nearest grid multiple, including negatives", () => {
    expect(snapToGrid(0)).toBe(0);
    expect(snapToGrid(11)).toBe(0);
    expect(snapToGrid(13)).toBe(GRID_SIZE);
    expect(snapToGrid(40)).toBe(48);
    expect(snapToGrid(-11)).toBe(0);
    expect(snapToGrid(-13)).toBe(-GRID_SIZE);
  });

  it("supports a custom grid size and treats 0 as disabled", () => {
    expect(snapToGrid(15, 10)).toBe(20);
    expect(snapToGrid(13, 0)).toBe(13);
  });
});

describe("snapDragPosition", () => {
  it("quantizes the proposed box origin to the grid", () => {
    const a = item("a", 0, 0);
    const result = snapDragPosition([a], ["a"], 40, 45);
    expect(result).toMatchObject({ dx: 48, dy: 48, gridSnapped: { x: true, y: true } });
    expect(result.guides).toEqual([]);
  });

  it("snaps edges to other items and reports guide spans", () => {
    const a = item("a", 0, 0), b = item("b", 300, 200);
    const result = snapDragPosition([a, b], ["a"], 296, 200);
    expect(result).toMatchObject({ dx: 300, dy: 200, gridSnapped: { x: false, y: false } });
    expect(result.guides).toEqual([
      { axis: "x", kind: "left", position: 300, from: 200, to: 300, sourceId: "b", id: "b" },
      { axis: "y", kind: "top", position: 200, from: 300, to: 400, sourceId: "b", id: "b" },
    ]);
  });

  it("spans guides from the final snapped box on the cross axis", () => {
    const a = item("a", 0, 0), b = item("b", 300, 200);
    // x snaps to b's left edge; y is 7px from every guide target so it falls
    // back to the grid (193 -> 192). The x-guide span must use the snapped
    // y (192), not the proposed y (193).
    const result = snapDragPosition([a, b], ["a"], 296, 193);
    expect(result).toMatchObject({ dx: 300, dy: 192 });
    expect(result.guides).toEqual([
      { axis: "x", kind: "left", position: 300, from: 192, to: 300, sourceId: "b", id: "b" },
    ]);
  });

  it("snaps centers, not just edges", () => {
    const a = item("a", 0, 0, 200), b = item("b", 250, 300);
    const result = snapDragPosition([a, b], ["a"], 204, 0, { grid: false });
    expect(result.dx).toBe(200);
    expect(result.guides).toEqual([
      { axis: "x", kind: "center", position: 300, from: 0, to: 400, sourceId: "b", id: "b" },
    ]);
  });

  it("prefers a guide over the grid on the same axis", () => {
    const a = item("a", 0, 0), b = item("b", 106, 300);
    const result = snapDragPosition([a, b], ["a"], 103, 0);
    // The grid would move 103 to 96; the guide at 106 wins.
    expect(result.dx).toBe(106);
    expect(result.gridSnapped.x).toBe(false);
    expect(result.guides[0]).toMatchObject({ axis: "x", kind: "left", position: 106, sourceId: "b" });
  });

  it("prefers the nearest guide target", () => {
    const a = item("a", 0, 0), near = item("near", 102, 300), far = item("far", 105, 300);
    const result = snapDragPosition([a, far, near], ["a"], 103, 0, { grid: false });
    expect(result.dx).toBe(102);
    expect(result.guides[0]?.sourceId).toBe("near");
  });

  it("snaps at exactly the threshold and not beyond it", () => {
    const a = item("a", 0, 0), b = item("b", 106, 300);
    expect(snapDragPosition([a, b], ["a"], 100, 0, { grid: false }).dx).toBe(106);
    const beyond = snapDragPosition([a, b], ["a"], 99, 0, { grid: false });
    expect(beyond.dx).toBe(99);
    expect(beyond.guides).toEqual([]);
  });

  it("falls back to the grid when guides are off, and to guides when the grid is off", () => {
    const a = item("a", 0, 0), b = item("b", 106, 300);
    const gridOnly = snapDragPosition([a, b], ["a"], 103, 0, { guides: false });
    expect(gridOnly).toMatchObject({ dx: 96, gridSnapped: { x: true } });
    expect(gridOnly.guides).toEqual([]);
    const guidesOnly = snapDragPosition([a, b], ["a"], 103, 0, { grid: false });
    expect(guidesOnly.dx).toBe(106);
    expect(snapDragPosition([a, b], ["a"], 40, 0, { grid: false }).dx).toBe(40);
  });

  it("leaves the delta unchanged when both behaviors are off", () => {
    const a = item("a", 0, 0), b = item("b", 106, 300);
    const result = snapDragPosition([a, b], ["a"], 103, 45, { grid: false, guides: false });
    expect(result).toEqual({ dx: 103, dy: 45, guides: [], gridSnapped: { x: false, y: false } });
  });

  it("disables snapping per axis, e.g. for a Shift-locked axis", () => {
    const a = item("a", 0, 0), b = item("b", 106, 300);
    const lockedX = snapDragPosition([a, b], ["a"], 103, 45, { snapX: false });
    expect(lockedX.dx).toBe(103);
    expect(lockedX.dy).toBe(48);
    const lockedY = snapDragPosition([a, b], ["a"], 103, 45, { snapY: false });
    expect(lockedY.dx).toBe(106);
    expect(lockedY.dy).toBe(45);
  });

  it("ignores dragged items and arrow drawings as targets", () => {
    const a = item("a", 0, 0), b = item("b", 300, 200);
    const both = snapDragPosition([a, b], ["a", "b"], 296, 200, { grid: false });
    expect(both).toMatchObject({ dx: 296, dy: 200 });
    expect(both.guides).toEqual([]);
    const arrow: Item = { ...item("arrow", 103, 300), kind: "drawing", arrow: true };
    const withArrow = snapDragPosition([a, arrow], ["a"], 100, 0, { grid: false });
    expect(withArrow.dx).toBe(100);
    expect(withArrow.guides).toEqual([]);
  });

  it("snaps using the bounds of a multi-item drag", () => {
    const a = item("a", 0, 0), b = item("b", 300, 0), c = item("c", 600, 300);
    const result = snapDragPosition([a, b, c], ["a", "b"], 297, 0, { grid: false });
    // The combined box is 400 wide, so its right edge (697) snaps to c's right edge (700).
    expect(result.dx).toBe(300);
    expect(result.guides[0]).toMatchObject({
      axis: "x", kind: "right", position: 700, from: 0, to: 400, sourceId: "c",
    });
  });

  it("returns the delta unchanged for an empty drag and defaults sanely", () => {
    const a = item("a", 0, 0);
    expect(snapDragPosition([a], [], 40, 45)).toEqual({
      dx: 40, dy: 45, guides: [], gridSnapped: { x: false, y: false },
    });
    expect(SNAP_THRESHOLD).toBeGreaterThan(0);
    expect(GRID_SIZE).toBe(24);
  });
});
