import type { Item, Point } from "./model";

export const MINIMAP_WIDTH = 200;
export const MINIMAP_HEIGHT = 140;
export const MINIMAP_PADDING = 10;

export type MinimapBounds = { x: number; y: number; w: number; h: number };

export type MinimapLayout = {
  bounds: MinimapBounds;
  width: number;
  height: number;
  padding: number;
  /** Minimap pixels per world unit. */
  scale: number;
  /** Minimap coordinates of the content bounds' top-left corner. */
  originX: number;
  originY: number;
};

/** Fit the whole content bounds inside the minimap, preserving aspect ratio. */
export function minimapLayout(
  contentBounds: MinimapBounds,
  width = MINIMAP_WIDTH,
  height = MINIMAP_HEIGHT,
  padding = MINIMAP_PADDING,
): MinimapLayout {
  const bounds = {
    x: contentBounds.x,
    y: contentBounds.y,
    w: Math.max(1, contentBounds.w),
    h: Math.max(1, contentBounds.h),
  };
  const scale = Math.max(
    0.00001,
    Math.min(
      (width - padding * 2) / bounds.w,
      (height - padding * 2) / bounds.h,
    ),
  );
  return {
    bounds,
    width,
    height,
    padding,
    scale,
    originX: (width - bounds.w * scale) / 2,
    originY: (height - bounds.h * scale) / 2,
  };
}

/** An item's rectangle in minimap coordinates. */
export function minimapItemRect(item: Pick<Item, "x" | "y" | "w" | "h">, layout: MinimapLayout) {
  return {
    x: layout.originX + (item.x - layout.bounds.x) * layout.scale,
    y: layout.originY + (item.y - layout.bounds.y) * layout.scale,
    w: Math.max(1.5, item.w * layout.scale),
    h: Math.max(1.5, item.h * layout.scale),
  };
}

/** Convert a point in minimap coordinates back to world coordinates. */
export function minimapPointToWorld(point: Point, layout: MinimapLayout): Point {
  return {
    x: layout.bounds.x + (point.x - layout.originX) / layout.scale,
    y: layout.bounds.y + (point.y - layout.originY) / layout.scale,
  };
}

/** The world rectangle currently visible in the canvas viewport. */
export function visibleWorldRect(offset: Point, zoom: number, viewport: { width: number; height: number }) {
  return {
    x: -offset.x / zoom,
    y: -offset.y / zoom,
    w: viewport.width / zoom,
    h: viewport.height / zoom,
  };
}

/** The visible world rectangle in minimap coordinates (may extend past the minimap). */
export function minimapViewportRect(
  offset: Point,
  zoom: number,
  viewport: { width: number; height: number },
  layout: MinimapLayout,
) {
  const visible = visibleWorldRect(offset, zoom, viewport);
  return {
    x: layout.originX + (visible.x - layout.bounds.x) * layout.scale,
    y: layout.originY + (visible.y - layout.bounds.y) * layout.scale,
    w: visible.w * layout.scale,
    h: visible.h * layout.scale,
  };
}

/** Offset that centres `world` in the viewport at the given zoom (zoom is unchanged). */
export function offsetToCenterWorld(
  world: Point,
  viewport: { width: number; height: number },
  zoom: number,
): Point {
  return {
    x: viewport.width / 2 - world.x * zoom,
    y: viewport.height / 2 - world.y * zoom,
  };
}
