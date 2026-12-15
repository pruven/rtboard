import { describe, expect, it } from "vitest";
import { bounds } from "./model";
import {
  MINIMAP_HEIGHT,
  MINIMAP_PADDING,
  MINIMAP_WIDTH,
  minimapItemRect,
  minimapLayout,
  minimapPointToWorld,
  minimapViewportRect,
  offsetToCenterWorld,
  visibleWorldRect,
} from "./minimap";

describe("minimap layout", () => {
  it("fits wide content inside the minimap preserving aspect ratio", () => {
    const layout = minimapLayout({ x: 0, y: 0, w: 1100, h: 100 });
    expect(layout.scale).toBeCloseTo((MINIMAP_WIDTH - MINIMAP_PADDING * 2) / 1100);
    expect(layout.originX).toBeCloseTo((MINIMAP_WIDTH - 1100 * layout.scale) / 2);
    expect(layout.originY).toBeGreaterThan(MINIMAP_PADDING);
    const rect = minimapItemRect({ x: 1000, y: 0, w: 100, h: 100 }, layout);
    expect(rect.x + rect.w).toBeLessThanOrEqual(MINIMAP_WIDTH - MINIMAP_PADDING + 0.001);
    expect(rect.y).toBeGreaterThanOrEqual(MINIMAP_PADDING - 0.001);
  });

  it("fits tall content inside the minimap preserving aspect ratio", () => {
    const layout = minimapLayout({ x: -500, y: -200, w: 100, h: 1100 });
    expect(layout.scale).toBeCloseTo((MINIMAP_HEIGHT - MINIMAP_PADDING * 2) / 1100);
    const rect = minimapItemRect({ x: -500, y: -200, w: 100, h: 100 }, layout);
    expect(rect.x).toBeCloseTo(layout.originX);
    expect(rect.y).toBeCloseTo(MINIMAP_PADDING);
  });

  it("maps item rects relative to the content bounds origin", () => {
    const items = [
      { id: "a", kind: "shape" as const, x: 200, y: 300, w: 100, h: 50, text: "A" },
      { id: "b", kind: "shape" as const, x: 600, y: 300, w: 200, h: 50, text: "B" },
    ];
    const layout = minimapLayout(bounds(items));
    const a = minimapItemRect(items[0], layout);
    const b = minimapItemRect(items[1], layout);
    expect(a.x).toBeLessThan(b.x);
    expect(b.x - a.x).toBeCloseTo(400 * layout.scale);
    expect(b.w).toBeCloseTo(200 * layout.scale);
    expect(a.y).toBeCloseTo(b.y);
  });

  it("handles the empty-board default bounds from bounds()", () => {
    const layout = minimapLayout(bounds([]));
    expect(layout.bounds).toEqual({ x: 0, y: 0, w: 800, h: 600 });
    expect(layout.scale).toBeGreaterThan(0);
    expect(minimapPointToWorld({ x: layout.originX, y: layout.originY }, layout)).toEqual({ x: 0, y: 0 });
  });

  it("round-trips minimap points to world points", () => {
    const layout = minimapLayout({ x: -100, y: 50, w: 900, h: 400 });
    const world = minimapPointToWorld({ x: 100, y: 70 }, layout);
    const back = {
      x: layout.originX + (world.x - layout.bounds.x) * layout.scale,
      y: layout.originY + (world.y - layout.bounds.y) * layout.scale,
    };
    expect(back.x).toBeCloseTo(100);
    expect(back.y).toBeCloseTo(70);
  });
});

describe("minimap viewport and recentering", () => {
  it("derives the visible world rect from offset and zoom", () => {
    expect(visibleWorldRect({ x: -250, y: -100 }, 2, { width: 1000, height: 700 })).toEqual({
      x: 125,
      y: 50,
      w: 500,
      h: 350,
    });
  });

  it("maps the visible rect into minimap coordinates", () => {
    const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 700 });
    const viewport = minimapViewportRect({ x: 0, y: 0 }, 1, { width: 1000, height: 700 }, layout);
    expect(viewport.x).toBeCloseTo(layout.originX);
    expect(viewport.y).toBeCloseTo(layout.originY);
    expect(viewport.w).toBeCloseTo(1000 * layout.scale);
    expect(viewport.h).toBeCloseTo(700 * layout.scale);
  });

  it("centres a world point in the viewport without changing zoom", () => {
    const offset = offsetToCenterWorld({ x: 550, y: 50 }, { width: 1000, height: 700 }, 1);
    expect(offset).toEqual({ x: -50, y: 300 });
    // The world point lands at the viewport centre: centre - offset*zoom... i.e. offset + world*zoom == centre.
    expect(offset.x + 550 * 1).toBe(500);
    expect(offset.y + 50 * 1).toBe(350);

    const zoomed = offsetToCenterWorld({ x: 550, y: 50 }, { width: 1000, height: 700 }, 2);
    expect(zoomed).toEqual({ x: -600, y: 250 });
    expect(zoomed.x + 550 * 2).toBe(500);
    expect(zoomed.y + 50 * 2).toBe(350);
  });
});
