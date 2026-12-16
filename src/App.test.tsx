// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableIframePageLoading":true,"handleDisabledFileLoadingAsSuccess":true}}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import App from "./App";
import { sketchPath } from "./sketch";
import { createBoard, linkItem, type Board, type Workspace, type Item } from "./model";
import { storageKey } from "./storage";
import { workspaceSyncChannel } from "./tabSync";

// Minimal BroadcastChannel stand-in: messages reach every other live
// channel with the same name, never the sender (as in browsers).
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
const seed = (): Workspace => {
  const b = createBoard();
  return { boards: [b], active: b.id };
};
beforeEach(() => {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const write = (text: string) => {
  const input = screen.getByLabelText("Edit text");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
};
describe("theme switching", () => {
  it("switches from the library, keeps the theme on the canvas, and restores it", () => {
    const first = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("rtboard.theme")).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Create your first board" }));
    expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeTruthy();
    first.unmount();
    render(<App initial={seed()} />);
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("rtboard.theme")).toBe("dark");
  });

  it("allows switching when theme storage is blocked", () => {
    const getItem = localStorage.getItem.bind(localStorage);
    const setItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
      if (key === "rtboard.theme") throw new Error("Storage blocked");
      return getItem(key);
    });
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "rtboard.theme") throw new Error("Storage blocked");
      setItem(key, value);
    });
    render(<App initial={seed()} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
describe("Select and Hand modes", () => {
  const withNode = () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "Node" }];
    return render(<App initial={initial} />);
  };

  it("switches between Select (V) and Hand (H), panning over selected items without moving or editing them", () => {
    const { container } = withNode();
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.keyDown(window, { key: "h" });
    expect(screen.getByRole("button", { name: "Hand" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 2 });
    expect(canvas.classList.contains("is-panning")).toBe(true);
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 120, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 150, clientY: 120, pointerId: 2 });
    expect(container.querySelector<HTMLElement>(".world")!.style.transform).toBe("translate(100px,70px) scale(1)");
    expect(node.style.left).toBe("0px");
    expect(node.style.top).toBe("0px");
    expect(node.classList.contains("selected")).toBe(true);
    expect(canvas.classList.contains("is-panning")).toBe(false);
    fireEvent.doubleClick(node);
    expect(screen.queryByLabelText("Edit text")).toBeNull();
    fireEvent.keyDown(window, { key: "v" });
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerDown(node, { button: 0, clientX: 150, clientY: 120, pointerId: 3 });
    fireEvent.pointerMove(canvas, { clientX: 170, clientY: 120, pointerId: 3 });
    fireEvent.pointerUp(canvas, { clientX: 170, clientY: 120, pointerId: 3 });
    expect(node.style.left).toBe("24px");
  });

  it.each(["Select", "Draw", "Connector", "Text", "Shapes"])("temporarily pans with the middle mouse button and restores %s", (tool) => {
    const { container } = withNode();
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    const button = screen.getByRole("button", { name: tool });
    fireEvent.click(button);
    if (tool === "Draw") fireEvent.doubleClick(button);
    expect(fireEvent.pointerDown(node, { button: 1, clientX: 50, clientY: 50, pointerId: 1 })).toBe(false);
    expect(screen.getByRole("button", { name: "Hand" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 1, clientX: 150, clientY: 100, pointerId: 1 });
    expect(container.querySelector<HTMLElement>(".world")!.style.transform).toBe("translate(100px,50px) scale(1)");
    expect(node.style.left).toBe("0px");
    expect(node.style.top).toBe("0px");
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    expect(container.querySelectorAll(".connector-line")).toHaveLength(0);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    if (tool === "Draw") expect(button.querySelector(".locked")).toBeTruthy();
  });

  it("pans over resize handles and links, suppresses middle-click navigation, and restores the tool on cancel or blur", () => {
    const { container } = withNode();
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerDown(screen.getByTitle("Drag to resize"), { button: 1, clientX: 100, clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 120, clientY: 130, pointerId: 2 });
    fireEvent.pointerCancel(canvas, { pointerId: 2 });
    expect(node.style.width).toBe("100px");
    expect(node.style.height).toBe("100px");
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    const link = document.createElement("a");
    link.href = "https://example.com/";
    canvas.append(link);
    expect(fireEvent.pointerDown(link, { button: 1, clientX: 100, clientY: 100, pointerId: 3 })).toBe(false);
    expect(fireEvent(link, new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }))).toBe(false);
    fireEvent.blur(window);
    expect(canvas.classList.contains("is-panning")).toBe(false);
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    link.remove();
  });

  it("keeps Space-drag as a temporary Hand shortcut", () => {
    const { container } = withNode();
    const canvas = container.querySelector(".canvas")!;
    fireEvent.click(screen.getByRole("button", { name: "Connector" }));
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(screen.getByRole("button", { name: "Hand" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerDown(canvas, { button: 0, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 240, clientY: 260, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 240, clientY: 260, pointerId: 1 });
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(container.querySelector<HTMLElement>(".world")!.style.transform).toBe("translate(40px,60px) scale(1)");
    expect(screen.getByRole("button", { name: "Connector" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("dragging selected elements", () => {
  it.each(["link", "video", "audio"] as const)("drags selected %s media and provides an explicit playback interaction", (kind) => {
    const initial = seed();
    initial.boards[0].items = [{ id: "media", kind, x: 20, y: 30, w: 300, h: 200, text: "Media",
      src: kind === "link" ? "https://www.instagram.com/reel/abc/" : `https://example.com/media.${kind === "video" ? "mp4" : "mp3"}` }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    const item = container.querySelector<HTMLElement>('[data-item-id="media"]')!;
    fireEvent.pointerDown(screen.getByLabelText("Drag Media"), { button: 0, clientX: 50, clientY: 60, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 100, pointerId: 1 });
    expect(item.style.left).toBe("72px");
    expect(item.style.top).toBe("72px");
    fireEvent.click(screen.getByRole("button", { name: "Interact with media" }));
    expect(container.querySelector(".media-drag-surface")).toBeNull();
    if (kind === "link") expect(item.querySelector("iframe")!.style.pointerEvents).toBe("auto");
    // The border stays draggable even while the media itself accepts input.
    fireEvent.pointerDown(item.querySelector(".drag-edge.right")!, { button: 0, clientX: 370, clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 390, clientY: 110, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 390, clientY: 110, pointerId: 2 });
    expect(item.style.left).toBe("96px");
    expect(item.style.top).toBe("72px");
    expect(container.querySelector(".media-drag-surface")).toBeTruthy();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(item.style.left).toBe("72px");
    expect(item.style.top).toBe("72px");
  });

  it("drags a multiselection from its empty space and preserves middle-button panning", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 0, w: 100, h: 100, text: "B" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.pointerDown(screen.getByLabelText("Drag selected elements"), { button: 0, clientX: 200, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 240, clientY: 80, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 240, clientY: 80, pointerId: 1 });
    const a = container.querySelector<HTMLElement>('[data-item-id="a"]')!;
    const b = container.querySelector<HTMLElement>('[data-item-id="b"]')!;
    expect([a.style.left, b.style.left]).toEqual(["48px", "348px"]);
    expect([a.style.top, b.style.top]).toEqual(["24px", "24px"]);
    fireEvent.pointerDown(screen.getByLabelText("Drag selected elements"), { button: 1, clientX: 240, clientY: 80, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 280, clientY: 110, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 1, clientX: 280, clientY: 110, pointerId: 2 });
    expect([a.style.left, b.style.left]).toEqual(["48px", "348px"]);
    expect(container.querySelector<HTMLElement>(".world")!.style.transform).toBe("translate(40px,30px) scale(1)");
    expect(container.querySelectorAll(".board-item.selected")).toHaveLength(2);
  });
});

describe("snap-to-grid and alignment guides", () => {
  const twoItems = () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "B" },
    ];
    return initial;
  };
  const toggleViaPalette = (query: string) => {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = screen.getByLabelText("Search commands");
    fireEvent.change(input, { target: { value: query } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("snaps a dragged item to the dot grid by default", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "Node" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    // Proposed 40,45 quantizes to the 24-unit grid.
    fireEvent.pointerMove(canvas, { clientX: 90, clientY: 95, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 90, clientY: 95, pointerId: 1 });
    expect(node.style.left).toBe("48px");
    expect(node.style.top).toBe("48px");
  });

  it("snaps to edges of other items and shows alignment guides while dragging", () => {
    const { container } = render(<App initial={twoItems()} />);
    const canvas = container.querySelector(".canvas")!;
    const a = container.querySelector<HTMLElement>('[data-item-id="a"]')!;
    fireEvent.pointerDown(a, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    // Proposed 296,200 is 4px from b's left edge and level with b's top edge.
    fireEvent.pointerMove(canvas, { clientX: 346, clientY: 250, pointerId: 1 });
    expect(a.style.left).toBe("300px");
    expect(a.style.top).toBe("200px");
    const lines = container.querySelectorAll(".snap-guides line");
    expect(lines).toHaveLength(2);
    expect([lines[0].getAttribute("x1"), lines[0].getAttribute("x2"),
      lines[0].getAttribute("y1"), lines[0].getAttribute("y2")]).toEqual(["300", "300", "200", "300"]);
    expect([lines[1].getAttribute("x1"), lines[1].getAttribute("x2"),
      lines[1].getAttribute("y1"), lines[1].getAttribute("y2")]).toEqual(["300", "400", "200", "200"]);
    fireEvent.pointerUp(canvas, { clientX: 346, clientY: 250, pointerId: 1 });
    expect(container.querySelector(".snap-guides")).toBeNull();
  });

  it("Shift-dragging two items keeps the locked axis fixed while the other snaps to a target", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 200, y: 0, w: 100, h: 100, text: "B" },
      { id: "c", kind: "shape", x: 600, y: 50, w: 100, h: 100, text: "C" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const a = container.querySelector<HTMLElement>('[data-item-id="a"]')!;
    const b = container.querySelector<HTMLElement>('[data-item-id="b"]')!;
    fireEvent.pointerDown(a, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerDown(b, { button: 0, clientX: 250, clientY: 50, shiftKey: true, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 250, clientY: 50, pointerId: 2 });
    expect(container.querySelectorAll(".board-item.selected")).toHaveLength(2);
    fireEvent.pointerDown(screen.getByLabelText("Drag selected elements"), { button: 0, clientX: 150, clientY: 50, pointerId: 3 });
    // dx=296, dy=140: |dx| wins so the axis locks to x and dy is zeroed. The
    // proposed group right edge (596) snaps to c's left edge (600); the tops
    // must stay at 0 even though the pointer travelled diagonally.
    fireEvent.pointerMove(canvas, { clientX: 446, clientY: 190, shiftKey: true, pointerId: 3 });
    expect([a.style.left, a.style.top]).toEqual(["300px", "0px"]);
    expect([b.style.left, b.style.top]).toEqual(["500px", "0px"]);
    const lines = container.querySelectorAll(".snap-guides line");
    expect(lines).toHaveLength(1);
    expect([lines[0].getAttribute("x1"), lines[0].getAttribute("x2"),
      lines[0].getAttribute("y1"), lines[0].getAttribute("y2")]).toEqual(["600", "600", "0", "150"]);
    fireEvent.pointerUp(canvas, { clientX: 446, clientY: 190, pointerId: 3 });
  });

  it("records history when snapping moves an item on a sub-threshold pointer drag", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 10, y: 0, w: 100, h: 100, text: "Node" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 60, clientY: 50, pointerId: 1 });
    // Only 2px of raw pointer travel, but the proposed x (12) snaps to the grid at 24.
    fireEvent.pointerMove(canvas, { clientX: 62, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 62, clientY: 50, pointerId: 1 });
    expect(node.style.left).toBe("24px");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(node.style.left).toBe("10px");
  });

  it("drags freely after snap-to-grid is toggled off in the palette and persisted", () => {
    const first = render(<App initial={seed()} />);
    toggleViaPalette("snap to grid");
    expect(localStorage.getItem("rtboard.snap-grid")).toBe("off");
    first.unmount();
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "Node" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 90, clientY: 95, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 90, clientY: 95, pointerId: 1 });
    expect(node.style.left).toBe("40px");
    expect(node.style.top).toBe("45px");
  });

  it("falls back to the grid without guides after alignment guides are toggled off in the palette", () => {
    const first = render(<App initial={seed()} />);
    toggleViaPalette("alignment guides");
    expect(localStorage.getItem("rtboard.snap-guides")).toBe("off");
    first.unmount();
    const { container } = render(<App initial={twoItems()} />);
    const canvas = container.querySelector(".canvas")!;
    const a = container.querySelector<HTMLElement>('[data-item-id="a"]')!;
    fireEvent.pointerDown(a, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 346, clientY: 250, pointerId: 1 });
    expect(container.querySelector(".snap-guides")).toBeNull();
    // Proposed 296,200 quantizes to 288,192 without guide precedence.
    expect(a.style.left).toBe("288px");
    expect(a.style.top).toBe("192px");
    fireEvent.pointerUp(canvas, { clientX: 346, clientY: 250, pointerId: 1 });
  });
});

describe("review regressions", () => {
  const connected = (drawing = false) => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "B" },
      { id: "c", kind: "shape", x: 600, y: 200, w: 100, h: 100, text: "C" },
    ];
    if (drawing) initial.boards[0].items.push({ id: "arrow", kind: "drawing", x: 95, y: 45, w: 210, h: 210,
      text: "", arrow: true, route: "elbow", points: [[5, 5], [205, 205]],
      startBinding: "a", endBinding: "b", bindingsInitialized: true });
    else initial.boards[0].connections = [{ id: "line", from: "a", to: "b", route: "elbow" }];
    return initial;
  };

  it("deletes all selected elements after selecting a connector then pressing Ctrl+A", () => {
    const { container } = render(<App initial={connected()} />);
    fireEvent.pointerDown(container.querySelector(".connector-line")!, { button: 0 });
    expect(screen.getByLabelText("Reconnect end")).toBeTruthy();
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(container.querySelectorAll(".board-item.selected")).toHaveLength(3);
    expect(screen.queryByLabelText("Reconnect end")).toBeNull();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(container.querySelectorAll(".board-item")).toHaveLength(0);
    expect(container.querySelectorAll(".connector-line")).toHaveLength(0);
  });

  it.each([false, true])("can commit and cancel keyboard reconnection (drawing=%s)", async (drawing) => {
    const { container } = render(<App initial={connected(drawing)} />);
    const canvas = container.querySelector(".canvas")!;
    const selectable = container.querySelector(drawing ? '[data-item-id="arrow"]' : ".connector-line")!;
    fireEvent.pointerDown(selectable, { button: 0, clientX: 100, clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 50, pointerId: 1 });
    const path = () => container.querySelector(drawing ? ".item-drawing path" : ".connector-line")!.getAttribute("data-geometry");
    const before = path();
    const handle = screen.getByRole("button", { name: "Reconnect end" });
    expect(handle.getAttribute("tabindex")).toBe("0");
    handle.focus();
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Reconnect endpoint" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "A" })).toBeNull(); // No self-loop.
    const select = screen.getByLabelText("Attach to element");
    select.focus();
    // happy-dom does not navigate on Tab; verify neither trap cancels native navigation.
    expect(fireEvent.keyDown(select, { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(select);
    expect(fireEvent.keyDown(select, { key: "Tab", shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(select);
    const apply = screen.getByRole("button", { name: "Apply connection" });
    const close = screen.getByRole("button", { name: "Close dialog" });
    apply.focus();
    fireEvent.keyDown(apply, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(apply);
    fireEvent.change(select, { target: { value: "c" } });
    fireEvent.keyDown(select, { key: "Escape" });
    expect(path()).toBe(before);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(handle));
    fireEvent.keyDown(handle, { key: " " });
    fireEvent.change(screen.getByLabelText("Attach to element"), { target: { value: "c" } });
    fireEvent.submit(screen.getByRole("button", { name: "Apply connection" }).closest("form")!);
    expect(path()).not.toBe(before);
    expect(path()!.endsWith(drawing ? "505 205" : "600 250")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(path()).toBe(before);
  });

  it("renders bound drawing routes using the element centers rather than the endpoint gap", () => {
    const initial = connected(true);
    initial.boards[0].items[0].w = 500;
    Object.assign(initial.boards[0].items[1], { x: 600, y: 400, w: 500 });
    const { container } = render(<App initial={initial} />);
    const rendered = container.querySelector(".item-drawing path")!;
    expect(rendered.getAttribute("data-geometry")).toBe("M 5 5 L 55 5 L 55 405 L 105 405");
    expect(rendered.getAttribute("d")).toBe(sketchPath(rendered.getAttribute("data-geometry")!, "arrow"));
  });

  it("keeps a parent-side pan area available while an Instagram player is interactive", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "media", kind: "link", x: 0, y: 0, w: 330, h: 520,
      text: "Instagram", src: "https://instagram.com/p/ABC/" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Interact with media" }));
    const frame = container.querySelector("iframe")!;
    expect(frame.style.pointerEvents).toBe("auto");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-popups allow-popups-to-escape-sandbox");
    const footer = container.querySelector(".embed-footer")!;
    expect(footer.getAttribute("title")).toContain("Middle-drag this footer");
    fireEvent.pointerDown(footer, { button: 1, clientX: 50, clientY: 510, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 550, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 1, clientX: 150, clientY: 550, pointerId: 1 });
    expect(container.querySelector<HTMLElement>(".world")!.style.transform).toBe("translate(100px,40px) scale(1)");
    expect(container.querySelector<HTMLElement>(".board-item")!.style.left).toBe("0px");
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Hand" }));
    expect(frame.style.pointerEvents).toBe("none");
  });
});

describe("canvas workflow", () => {
  it.each(["start", "end"] as const)("keeps a snapped %s endpoint attached when the other end is free", (endpoint) => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "Node" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const start = endpoint === "start" ? { x: 288, y: 250 } : { x: 50, y: 250 };
    const end = endpoint === "end" ? { x: 288, y: 250 } : { x: 50, y: 250 };
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.pointerDown(canvas, { button: 0, clientX: start.x, clientY: start.y, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: end.x, clientY: end.y, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: end.x, clientY: end.y, pointerId: 1 });
    const line = () => container.querySelector<HTMLElement>(".item-drawing")!;
    const path = () => line().querySelector("path")!.getAttribute("data-geometry");
    const beforeX = Number.parseFloat(line().style.left);
    const beforePath = path();
    fireEvent.pointerDown(container.querySelector('[data-item-id="node"]')!, { button: 0, clientX: 350, clientY: 250, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 450, clientY: 250, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 450, clientY: 250, pointerId: 2 });
    // The free endpoint remains at x=50 while the bound endpoint moves 300→400.
    expect(Number.parseFloat(line().style.left)).toBe(beforeX);
    expect(path()).not.toBe(beforePath);
    expect(path()).toContain(endpoint === "start" ? "M 363 5" : "L 363 5");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(path()).toBe(beforePath);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(path()).toContain(endpoint === "start" ? "M 363 5" : "L 363 5");
  });

  it("can bind an existing free connector endpoint and then follows its target", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "node", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "Node" },
      { id: "arrow", kind: "drawing", x: 45, y: 245, w: 160, h: 10, text: "", arrow: true,
        points: [[5, 5], [155, 5]], bindingsInitialized: true },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.pointerDown(container.querySelector('[data-item-id="arrow"]')!, { button: 0, clientX: 200, clientY: 250, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 200, clientY: 250, pointerId: 1 });
    fireEvent.pointerDown(screen.getByLabelText("Reconnect end"), { button: 0, clientX: 200, clientY: 250, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 288, clientY: 250, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 288, clientY: 250, pointerId: 2 });
    fireEvent.pointerDown(container.querySelector('[data-item-id="node"]')!, { button: 0, clientX: 350, clientY: 250, pointerId: 3 });
    fireEvent.pointerMove(canvas, { clientX: 450, clientY: 250, pointerId: 3 });
    fireEvent.pointerUp(canvas, { clientX: 450, clientY: 250, pointerId: 3 });
    expect(container.querySelector(".item-drawing path")!.getAttribute("data-geometry")).toBe("M 5 12.019607843137265 L 363 5");
  });

  it.each(["Straight", "Curved", "Elbow"])("supports all arrowhead modes on %s connectors and their previews", (route) => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "B" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.click(screen.getByRole("button", { name: route }));
    expect(screen.getByRole("button", { name: "One end" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Both ends" }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 112, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 288, clientY: 250, pointerId: 1 });
    const preview = container.querySelector('.connections > path[stroke="var(--selection)"]')!;
    expect(preview.getAttribute("marker-start")).toBe("url(#arrow)");
    expect(preview.getAttribute("marker-end")).toBe("url(#arrow)");
    fireEvent.pointerUp(canvas, { clientX: 288, clientY: 250, pointerId: 1 });
    const path = () => container.querySelector(".connector-line")!;
    expect(path().nextElementSibling!.getAttribute("marker-start")).toBe("url(#arrow)");
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBe("url(#arrow)");
    fireEvent.pointerDown(path(), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "None" }));
    expect(path().nextElementSibling!.getAttribute("marker-start")).toBeNull();
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "One end" }));
    expect(path().nextElementSibling!.getAttribute("marker-start")).toBeNull();
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBe("url(#arrow)");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBeNull();
    expect(screen.getByRole("button", { name: "None" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps standalone connectors editable when arrowheads are set to None", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.click(screen.getByRole("button", { name: "None" }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 20, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 220, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 220, clientY: 120, pointerId: 1 });
    const path = () => container.querySelector(".item-drawing path")!;
    expect(path().nextElementSibling!.getAttribute("marker-start")).toBeNull();
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Both ends" }));
    expect(path().nextElementSibling!.getAttribute("marker-start")).toBe("url(#arrow)");
    expect(path().nextElementSibling!.getAttribute("marker-end")).toBe("url(#arrow)");
  });

  it("snaps routed connectors to elements, edits routes, reconnects endpoints, and follows moved elements", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 200, w: 100, h: 100, text: "B" },
      { id: "c", kind: "shape", x: 600, y: 200, w: 100, h: 100, text: "C" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.click(screen.getByRole("button", { name: "Elbow" }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 112, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 288, clientY: 250, pointerId: 1 });
    expect(container.querySelector('[data-item-id="b"]')!.classList.contains("snap-target")).toBe(true);
    fireEvent.pointerUp(canvas, { clientX: 288, clientY: 250, pointerId: 1 });
    const path = () => container.querySelector<SVGPathElement>(".connector-line")!;
    expect(path().getAttribute("data-geometry")).toBe("M 100 50 L 200 50 L 200 250 L 300 250");
    fireEvent.pointerDown(path(), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Curved" }));
    expect(path().getAttribute("data-geometry")).toContain(" C ");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(path().getAttribute("data-geometry")).not.toContain(" C ");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(path().getAttribute("data-geometry")).toContain(" C ");
    fireEvent.pointerDown(screen.getByLabelText("Reconnect end"), { button: 0, clientX: 300, clientY: 250, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 588, clientY: 250, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 588, clientY: 250, pointerId: 2 });
    expect(path().getAttribute("data-geometry")).toBe("M 100 50 C 350 50 350 250 600 250");
    fireEvent.pointerDown(screen.getByLabelText("Reconnect start"), { button: 0, clientX: 100, clientY: 50, pointerId: 4 });
    fireEvent.pointerMove(canvas, { clientX: 900, clientY: 500, pointerId: 4 });
    fireEvent.pointerUp(canvas, { clientX: 900, clientY: 500, pointerId: 4 });
    expect(path().getAttribute("data-geometry")).toBe("M 100 50 C 350 50 350 250 600 250");
    fireEvent.pointerDown(container.querySelector('[data-item-id="a"]')!, { button: 0, clientX: 50, clientY: 50, pointerId: 3 });
    fireEvent.pointerMove(canvas, { clientX: 90, clientY: 50, pointerId: 3 });
    fireEvent.pointerUp(canvas, { clientX: 90, clientY: 50, pointerId: 3 });
    expect(path().getAttribute("data-geometry")).toBe("M 148 50 C 374 50 374 250 600 250");
  });

  it("keeps standalone arrows routed and supports cancelling a connector gesture", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.click(screen.getByRole("button", { name: "Curved" }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 20, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 220, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 220, clientY: 120, pointerId: 1 });
    expect(container.querySelector(".item-drawing path")!.getAttribute("data-geometry")).toContain(" C ");
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 320, clientY: 20, pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 520, clientY: 120, pointerId: 2 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(canvas, { clientX: 520, clientY: 120, pointerId: 2 });
    expect(container.querySelectorAll(".item-drawing")).toHaveLength(1);
  });
  it("copies and pastes connected selections through the system clipboard payload", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "text", x: 0, y: 0, w: 200, h: 80, text: "First" },
      { id: "b", kind: "note", x: 300, y: 0, w: 200, h: 100, text: "Second" },
    ];
    initial.boards[0].connections = [{ id: "c", from: "a", to: "b" }];
    const { container } = render(<App initial={initial} />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    const values = new Map<string, string>();
    const data = {
      getData: (key: string) => values.get(key) || "",
      setData: (key: string, value: string) => values.set(key, value),
      files: [],
    };
    fireEvent.copy(document.body, { clipboardData: data });
    expect(values.get("application/x-rtboard")).toContain("First");
    fireEvent.paste(document.body, { clipboardData: data });
    expect(container.querySelectorAll(".board-item")).toHaveLength(4);
    expect(container.querySelectorAll(".connector-line")).toHaveLength(2);
  });
  it("moves a selected group and attaches connectors to cards", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "text", x: 0, y: 0, w: 200, h: 80, text: "First" },
      { id: "b", kind: "note", x: 300, y: 0, w: 200, h: 100, text: "Second" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.pointerDown(container.querySelector("[data-item-id=a]")!, {
      button: 0,
      clientX: 20,
      clientY: 20,
      pointerId: 1,
    });
    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 60, clientY: 40, pointerId: 1 });
    expect(
      container.querySelector<HTMLElement>("[data-item-id=a]")!.style.left,
    ).toBe("48px");
    expect(
      container.querySelector<HTMLElement>("[data-item-id=b]")!.style.left,
    ).toBe("348px");
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.pointerDown(container.querySelector("[data-item-id=a]")!, {
      button: 0,
      clientX: 100,
      clientY: 40,
      pointerId: 2,
    });
    fireEvent.pointerMove(canvas, { clientX: 400, clientY: 50, pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 50, pointerId: 2 });
    expect(container.querySelectorAll(".connector-line")).toHaveLength(1);
  });

  it("opens a minimal empty canvas from the board library", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "No boards yet" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Create your first board" }),
    );
    expect(screen.getByRole("heading", { name: "Empty board" })).toBeTruthy();
    expect(screen.getByLabelText("Board name")).toHaveProperty(
      "value",
      "Untitled board",
    );
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(5);
  });
  it("opens a sticky note at a double-click, saves it, and restores it after reload", async () => {
    const first = render(<App initial={seed()} />);
    fireEvent.doubleClick(first.container.querySelector(".canvas")!, {
      clientX: 100,
      clientY: 120,
    });
    const note = first.container.querySelector<HTMLElement>(".item-note")!;
    expect(note.style.left).toBe("100px");
    expect(note.style.top).toBe("120px");
    expect(note.contains(screen.getByLabelText("Edit text"))).toBe(true);
    expect(first.container.querySelector(".item-text")).toBeNull();
    write("Remember this");
    expect(screen.getByText("Remember this")).toBeTruthy();
    await waitFor(() =>
      expect(localStorage.getItem(storageKey)).toContain("Remember this"),
    );
    first.unmount();
    render(<App />);
    expect(screen.getByText("Remember this")).toBeTruthy();
  });
  it("selects all, duplicates groups, nudges, deletes, and supports undo/redo", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "text", x: 0, y: 0, w: 200, h: 80, text: "First" },
      { id: "b", kind: "note", x: 300, y: 0, w: 200, h: 100, text: "Second" },
    ];
    const { container } = render(<App initial={initial} />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(container.querySelectorAll(".selected")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "d", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(4);
    const selected = container.querySelector<HTMLElement>(
      ".board-item.selected",
    )!;
    expect(selected.style.left).toBe("24px");
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(selected.style.left).toBe("34px");
    fireEvent.keyDown(window, { key: "Delete" });
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(4);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
  });
  it("draws a sticky note using the shape tool", () => {
    const { container } = render(<App initial={seed()} />);
    fireEvent.click(screen.getByRole("button", { name: "Shapes" }));
    fireEvent.click(screen.getByRole("button", { name: "Sticky note" }));
    const c = container.querySelector(".canvas")!;
    fireEvent.pointerDown(c, {
      button: 0,
      clientX: 80,
      clientY: 100,
      pointerId: 1,
    });
    fireEvent.pointerMove(c, { clientX: 320, clientY: 280, pointerId: 1 });
    fireEvent.pointerUp(c, { clientX: 320, clientY: 280, pointerId: 1 });
    write("A note");
    expect(container.querySelector(".item-note")).toBeTruthy();
    expect(screen.getByText("A note")).toBeTruthy();
  });
  it("opens provider embeds directly and supports board search", () => {
    render(<App initial={seed()} />);
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add a link…" }));
    fireEvent.change(screen.getByLabelText("Links"), {
      target: { value: "https://www.instagram.com/reel/ABC/" },
    });
    fireEvent.change(screen.getByLabelText("Title (optional)"), {
      target: { value: "Reference reel" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to board" }));
    expect(screen.getByTitle("Reference reel")).toHaveProperty(
      "src",
      "https://www.instagram.com/reel/ABC/embed/",
    );
    const frame = screen.getByTitle("Reference reel") as HTMLIFrameElement;
    const player = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    expect(player.querySelector("blockquote")?.dataset.instgrmPermalink).toBe(
      "https://www.instagram.com/reel/ABC/",
    );
    expect(player.querySelector("script[src]")?.getAttribute("src")).toBe(
      "https://www.instagram.com/embed.js",
    );
    expect(frame.style.pointerEvents).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "Interact with media" }));
    expect(frame.style.pointerEvents).toBe("auto");
    expect(frame.allow).toContain("autoplay");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    fireEvent.change(screen.getByLabelText("Find on board"), {
      target: { value: "Reference" },
    });
    expect(screen.getByText("1 / 1")).toBeTruthy();
  });
  it("keeps tools active when locked and switches to connector with C", () => {
    render(<App initial={seed()} />);
    const pen = screen.getByRole("button", { name: "Draw" });
    fireEvent.doubleClick(pen);
    expect(pen.querySelector(".locked")).toBeTruthy();
    fireEvent.keyDown(window, { key: "c" });
    expect(
      screen
        .getByRole("button", { name: "Connector" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
  it("returns to the library and creates a second independent board", async () => {
    render(<App initial={seed()} />);
    fireEvent.click(screen.getByRole("button", { name: "rtboard" }));
    fireEvent.click(screen.getByRole("button", { name: "New board" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(storageKey)!).boards).toHaveLength(
        2,
      ),
    );
  });
});

describe("sketch canvas interactions", () => {
  it("opens and focuses a text box immediately with T without intercepting typing", () => {
    const { container } = render(<App initial={seed()} />);
    fireEvent.keyDown(window, { key: "t" });
    const editor = screen.getByLabelText("Edit text");
    expect(document.activeElement).toBe(editor);
    expect(container.querySelector(".item-text")!.contains(editor)).toBe(true);
    for (const repeat of [false, true]) {
      const key = new KeyboardEvent("keydown", { key: "t", repeat, bubbles: true, cancelable: true });
      expect(fireEvent(editor, key)).toBe(true);
      expect(key.defaultPrevented).toBe(false);
    }
    fireEvent.change(editor, { target: { value: "text" } });
    expect(container.querySelectorAll(".item-text")).toHaveLength(1);
    expect(editor).toHaveProperty("value", "text");
    fireEvent.blur(editor);
    fireEvent.pointerMove(container.querySelector(".canvas")!, { clientX: 210, clientY: 160 });
    fireEvent.keyDown(window, { key: "T", shiftKey: true });
    const next = screen.getByLabelText("Edit text").closest<HTMLElement>(".item-text")!;
    expect(next.style.left).toBe("210px");
    expect(next.style.top).toBe("160px");
  });

  it("constrains shapes, draws sketch outlines, and supports ellipse shortcuts", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "r" });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 40, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 100, shiftKey: true, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 200, clientY: 100, shiftKey: true, pointerId: 1 });
    const shape = container.querySelector<HTMLElement>(".item-shape")!;
    expect(shape.style.width).toBe("160px");
    expect(shape.style.height).toBe("160px");
    expect(shape.querySelector(".sketch-shape path")!.getAttribute("d")).toContain("C");
    expect(shape.style.fontFamily).toContain("Kalam");
    fireEvent.keyDown(window, { key: "o" });
    expect(screen.getByRole("button", { name: "Ellipse" }).classList.contains("active")).toBe(true);
  });

  it("samples a pen gesture and renders a smooth path through the canvas", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "p" });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 40, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 80, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 90, pointerId: 1 });
    expect(container.querySelector(".connections > path")!.getAttribute("d"))
      .toBe("M 40 50 Q 60 80 80 85 L 100 90");
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 90, pointerId: 1 });
    const drawing = container.querySelector<HTMLElement>(".item-drawing")!;
    expect(drawing.style.left).toBe("36px");
    expect(drawing.style.top).toBe("46px");
    expect(drawing.querySelector("path")!.getAttribute("d")).toBe("M 4 4 Q 24 34 44 39 L 64 44");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelector(".item-drawing")).toBeNull();
  });

  it("shows the chosen sticky-note fill during drawing", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    fireEvent.keyDown(window, { key: "n" });
    fireEvent.click(screen.getByRole("button", { name: "Fill #a5d8ff" }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 40, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 180, pointerId: 1 });
    const fill = container.querySelector<HTMLElement>(".shape-preview")!.style.background;
    expect(fill).not.toBe("transparent");
    fireEvent.pointerUp(canvas, { clientX: 200, clientY: 180, pointerId: 1 });
    expect(container.querySelector<HTMLElement>(".item-note")!.style.background).toBe(fill);
  });

  it("passes the selected connector color to its endpoint markers", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 0, w: 100, h: 100, text: "B" },
    ];
    initial.boards[0].connections = [{ id: "ab", from: "a", to: "b" }];
    const { container } = render(<App initial={initial} />);
    const line = container.querySelector(".connector-line")!;
    const tips = line.nextElementSibling!;
    expect(tips.getAttribute("stroke")).toBe("currentColor");
    expect(tips.getAttribute("stroke-opacity")).toBe("0");
    const marker = container.querySelector("#arrow path")!;
    expect(marker.getAttribute("stroke")).toBe("context-stroke");
    expect(marker.getAttribute("stroke-opacity")).toBe("1");
    fireEvent.pointerDown(line, { button: 0 });
    expect((line.parentElement as unknown as SVGElement).style.color).toBe("var(--selection)");
    fireEvent.pointerDown(container.querySelector(".canvas")!, { button: 0, clientX: 600, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(container.querySelector(".canvas")!, { clientX: 600, clientY: 300, pointerId: 1 });
    expect((line.parentElement as unknown as SVGElement).style.color).toBe("");
  });

  it.each(["click", "cancel", "blur", "escape"])("does not leave an Alt-drag copy after %s", (ending) => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 20, y: 20, w: 100, h: 100, text: "Original" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, altKey: true, pointerId: 1 });
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    if (ending === "click") {
      fireEvent.pointerMove(canvas, { clientX: 51, clientY: 51, pointerId: 1 });
      fireEvent.pointerUp(canvas, { clientX: 51, clientY: 51, pointerId: 1 });
    } else {
      fireEvent.pointerMove(canvas, { clientX: 180, clientY: 80, pointerId: 1 });
      expect(container.querySelectorAll(".board-item")).toHaveLength(2);
      if (ending === "cancel") fireEvent.pointerCancel(canvas, { pointerId: 1 });
      else if (ending === "blur") fireEvent.blur(window);
      else fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.pointerUp(canvas, { clientX: 180, clientY: 80, pointerId: 1 });
    }
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    expect(node.style.left).toBe("20px");
    expect(node.style.top).toBe("20px");
  });

  it.each(["x", "y"])("keeps the initial Shift-drag %s axis when the pointer crosses the diagonal", (axis) => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 20, y: 20, w: 100, h: 100, text: "Node" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: axis === "x" ? 90 : 80, clientY: axis === "x" ? 80 : 90, shiftKey: true, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: axis === "x" ? 100 : 180, clientY: axis === "x" ? 180 : 100, shiftKey: true, pointerId: 1 });
    expect(node.style.left).toBe(axis === "x" ? "72px" : "20px");
    expect(node.style.top).toBe(axis === "x" ? "20px" : "72px");
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 180, pointerId: 1 });
  });

  it("Alt-drags a copy along one axis and undoes the entire gesture", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "node", kind: "shape", x: 20, y: 20, w: 100, h: 100, text: "Original" }];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const node = container.querySelector<HTMLElement>('[data-item-id="node"]')!;
    fireEvent.pointerDown(node, { button: 0, clientX: 50, clientY: 50, altKey: true, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 180, clientY: 80, shiftKey: true, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 180, clientY: 80, pointerId: 1 });
    const copy = container.querySelector<HTMLElement>('.board-item:not([data-item-id="node"])')!;
    expect(copy.style.left).toBe("144px");
    expect(copy.style.top).toBe("20px");
    expect(node.style.left).toBe("20px");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
  });
});

describe("Markdown import", () => {
  const openImport = () => {
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Import Markdown/ }));
  };

  it("imports connected editable notes alongside existing content and undoes in one step", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "existing", kind: "note", x: 0, y: 0, w: 200, h: 100, text: "Keep me" }];
    const { container } = render(<App initial={initial} />);
    openImport();
    fireEvent.change(screen.getByRole("textbox", { name: "Markdown" }), { target: { value: "# Roadmap\n- Build\n  - Test" } });
    fireEvent.click(screen.getByRole("button", { name: "Import notes" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelectorAll(".board-item")).toHaveLength(4);
    expect(screen.getByText("Keep me")).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(container.querySelectorAll(".board-item.selected")).toHaveLength(3);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    expect(screen.getByText("Keep me")).toBeTruthy();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(4);
    fireEvent.doubleClick(screen.getByText("Build"));
    expect(screen.getByLabelText("Edit text")).toBeTruthy();
  });

  it("reads a Markdown file into the dialog before importing", async () => {
    const { container } = render(<App initial={seed()} />);
    openImport();
    const file = new File(["# From file\n- Child"], "plan.md", { type: "text/markdown" });
    fireEvent.change(screen.getByLabelText("Choose Markdown file"), { target: { files: [file] } });
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Markdown" }) as HTMLTextAreaElement).value).toBe("# From file\n- Child"));
    fireEvent.click(screen.getByRole("button", { name: "Import notes" }));
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
  });

  it("imports dropped Markdown files", async () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    const event = createEvent.drop(canvas, { dataTransfer: { files: [new File(["# Dropped\n- Note"], "notes.markdown")] } });
    Object.defineProperties(event, { clientX: { value: 100 }, clientY: { value: 200 } });
    fireEvent(canvas, event);
    await waitFor(() => expect(container.querySelectorAll(".board-item")).toHaveLength(2));
    expect(screen.getByText("Dropped")).toBeTruthy();
  });

  const dropMarkdown = (canvas: Element, files: File[]) => {
    const event = createEvent.drop(canvas, { dataTransfer: { files } });
    Object.defineProperties(event, { clientX: { value: 100 }, clientY: { value: 200 } });
    fireEvent(canvas, event);
  };

  it("imports a multi-file Markdown drop with one undo/redo step and no overlaps", async () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "existing", kind: "note", x: -400, y: 0, w: 200, h: 100, text: "Keep me" }];
    const { container } = render(<App initial={initial} />);
    dropMarkdown(container.querySelector(".canvas")!, [
      new File(["# First\n- One"], "first.md"),
      new File(["# Second\n- Two"], "second.markdown"),
    ]);
    await waitFor(() => expect(container.querySelectorAll(".board-item")).toHaveLength(5));
    expect(container.querySelectorAll("[data-connection-id]")).toHaveLength(2);
    const notes = [...container.querySelectorAll<HTMLElement>(".board-item.selected")].map(({ style }) => ({
      x: parseFloat(style.left), y: parseFloat(style.top),
      w: parseFloat(style.width), h: parseFloat(style.height),
    }));
    expect(notes).toHaveLength(4);
    for (const [index, a] of notes.entries()) {
      for (const b of notes.slice(index + 1))
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    expect(container.querySelectorAll("[data-connection-id]")).toHaveLength(0);
    expect(screen.getByText("Keep me")).toBeTruthy();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(5);
    expect(container.querySelectorAll("[data-connection-id]")).toHaveLength(2);
  });

  it.each(["rtboard", "json", "html"].flatMap((extension) =>
    [true, false].map((markdownFirst) => ({ extension, markdownFirst })),
  ))("rejects mixed Markdown/board drops before reading files (%j)", async ({ extension, markdownFirst }) => {
    const initial = seed();
    initial.boards[0].name = "Current board";
    initial.boards[0].items = [{ id: "existing", kind: "note", x: 0, y: 0, w: 200, h: 100, text: "Keep me" }];
    const { container } = render(<App initial={initial} />);
    const markdownFile = new File(["# Imported notes"], "notes.md");
    const boardFile = new File([JSON.stringify(createBoard("Imported board"))], `board.${extension}`);
    const readMarkdown = vi.spyOn(markdownFile, "text");
    const readBoard = vi.spyOn(boardFile, "text");
    dropMarkdown(container.querySelector(".canvas")!, markdownFirst ? [markdownFile, boardFile] : [boardFile, markdownFile]);
    await waitFor(() => expect(container.querySelector(".toast")?.textContent).toContain("Drop board files and Markdown files separately."));
    expect(readMarkdown).not.toHaveBeenCalled();
    expect(readBoard).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Board name" }) as HTMLInputElement).value).toBe("Current board");
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
    expect(screen.getByText("Keep me")).toBeTruthy();
    expect(container.querySelectorAll("[data-connection-id]")).toHaveLength(0);
  });

  it.each([
    ["invalid", "---", "Add a Markdown"],
    ["combined note limit", "- Note\n".repeat(500), "500 Markdown"],
    ["file size limit", "a".repeat(1_000_001), "1 MB"],
  ])("rejects the whole Markdown drop on %s", async (_, source, message) => {
    const { container } = render(<App initial={seed()} />);
    dropMarkdown(container.querySelector(".canvas")!, [
      new File(["# Valid"], "first.md"), new File([source], "second.md"),
    ]);
    await waitFor(() => expect(container.querySelector(".toast")?.textContent).toContain(message));
    expect(container.querySelectorAll(".board-item")).toHaveLength(0);
    expect(container.querySelectorAll("[data-connection-id]")).toHaveLength(0);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(container.querySelectorAll(".board-item")).toHaveLength(0);
  });

  it("keeps keyboard focus inside the Markdown dialog as its submit button becomes enabled", () => {
    render(<App initial={seed()} />);
    openImport();
    const textarea = screen.getByRole("textbox", { name: "Markdown" });
    const close = screen.getByRole("button", { name: "Close dialog" });
    const choose = screen.getByRole("button", { name: "Choose .md file" });
    const submit = screen.getByRole("button", { name: "Import notes" }) as HTMLButtonElement;
    expect(document.activeElement).toBe(textarea);
    expect(submit.disabled).toBe(true);
    close.focus();
    expect(fireEvent.keyDown(close, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(choose);
    expect(fireEvent.keyDown(choose, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(close);
    fireEvent.change(textarea, { target: { value: "# Note" } });
    expect(submit.disabled).toBe(false);
    close.focus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(submit);
    fireEvent.keyDown(submit, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the dialog open and the board intact on invalid input", () => {
    const { container } = render(<App initial={seed()} />);
    openImport();
    fireEvent.change(screen.getByRole("textbox", { name: "Markdown" }), { target: { value: "---" } });
    fireEvent.click(screen.getByRole("button", { name: "Import notes" }));
    expect(screen.getByRole("alert").textContent).toContain("Add a Markdown");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(container.querySelectorAll(".board-item")).toHaveLength(0);
  });
});

describe("frames and presentation", () => {
  it("creates, renames, reorders and deletes slides without removing canvas content", () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "note", kind: "note", text: "Keep me", x: 0, y: 0, w: 200, h: 100 }];
    const { container } = render(<App initial={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Frames" }));
    fireEvent.click(screen.getByRole("button", { name: "Add frame" }));
    fireEvent.change(screen.getByLabelText("Slide 1 title"), { target: { value: "Opening" } });
    fireEvent.click(screen.getByRole("button", { name: "Frame selection" }));
    fireEvent.change(screen.getByLabelText("Slide 2 title"), { target: { value: "Closing" } });
    fireEvent.click(screen.getByRole("button", { name: "Move slide 2 up" }));
    expect((screen.getByLabelText("Slide 1 title") as HTMLInputElement).value).toBe("Closing");
    fireEvent.click(screen.getByRole("button", { name: "Delete slide 1" }));
    expect((screen.getByLabelText("Slide 1 title") as HTMLInputElement).value).toBe("Opening");
    expect(container.querySelector('[data-item-id="note"]')).toBeTruthy();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect((screen.getByLabelText("Slide 1 title") as HTMLInputElement).value).toBe("Closing");
    expect((screen.getByLabelText("Slide 2 title") as HTMLInputElement).value).toBe("Opening");
  });

  it("presents slides with bounded keyboard navigation, blocks edits, and restores the camera", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "frame", text: "Opening", x: 0, y: 0, w: 960, h: 540 },
      { id: "b", kind: "frame", text: "Closing", x: 1100, y: 0, w: 960, h: 540 },
    ];
    const { container } = render(<App initial={initial} />);
    const world = container.querySelector<HTMLElement>(".world")!;
    const before = world.style.transform;
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    expect(container.querySelector(".canvas.presenting")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2 · Closing")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2 · Closing")).toBeTruthy();
    fireEvent.keyDown(window, { key: "t" });
    fireEvent.paste(window, { clipboardData: { getData: () => "Unwanted edit", files: [] } });
    expect(screen.queryByLabelText("Edit text")).toBeNull();
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "Home" });
    expect(screen.getByText("1 / 2 · Opening")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".canvas.presenting")).toBeNull();
    expect(world.style.transform).toBe(before);
  });
});

it("moves a frame with contained content and undoes the entire move", () => {
  const initial = seed();
  initial.boards[0].items = [
    { id: "frame", kind: "frame", text: "Slide", x: 0, y: 0, w: 960, h: 540 },
    { id: "inside", kind: "note", text: "Inside", x: 50, y: 50, w: 200, h: 100 },
    { id: "outside", kind: "note", text: "Outside", x: 1100, y: 50, w: 200, h: 100 },
  ];
  const { container } = render(<App initial={initial} />);
  const canvas = container.querySelector(".canvas")!;
  const frame = container.querySelector<HTMLElement>('[data-item-id="frame"]')!;
  const inside = container.querySelector<HTMLElement>('[data-item-id="inside"]')!;
  const outside = container.querySelector<HTMLElement>('[data-item-id="outside"]')!;
  fireEvent.pointerDown(frame.querySelector(".frame-label")!, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 100, clientY: 50 });
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 100, clientY: 50 });
  expect(frame.style.left).toBe("96px");
  expect(inside.style.left).toBe("146px");
  expect(outside.style.left).toBe("1100px");
  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(frame.style.left).toBe("0px");
  expect(inside.style.left).toBe("50px");
});

describe("frame review regressions", () => {
  const withFrame = () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "frame", kind: "frame", text: "Slide", x: 0, y: 0, w: 960, h: 540 },
      { id: "inside-a", kind: "note", text: "First", x: 50, y: 50, w: 200, h: 100 },
      { id: "inside-b", kind: "note", text: "Second", x: 350, y: 50, w: 200, h: 100 },
      { id: "outside", kind: "note", text: "Outside", x: 1100, y: 50, w: 200, h: 100 },
    ];
    initial.boards[0].connections = [{ id: "edge", from: "inside-a", to: "inside-b" }];
    const result = render(<App initial={initial} />);
    const canvas = result.container.querySelector(".canvas")!;
    fireEvent.pointerDown(result.container.querySelector(".frame-label")!, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 0, clientY: 0, pointerId: 1 });
    return result;
  };

  it("copies a frame with its contents and internal connections through the system clipboard", () => {
    const { container } = withFrame();
    const data = new Map<string, string>();
    fireEvent.copy(window, { clipboardData: { setData: (type: string, value: string) => data.set(type, value) } });
    const copied = JSON.parse(data.get("application/x-rtboard")!);
    expect(copied.items.map((i: Item) => i.id)).toEqual(["frame", "inside-a", "inside-b"]);
    expect(copied.connections).toEqual([{ id: "edge", from: "inside-a", to: "inside-b" }]);
    fireEvent.paste(window, { clipboardData: { getData: (type: string) => data.get(type) || "", files: [] } });
    expect(container.querySelectorAll(".board-item")).toHaveLength(7);
    expect(container.querySelectorAll(".connector-line")).toHaveLength(2);
  });

  it("copies frame contents through the keyboard clipboard fallback", () => {
    const { container } = withFrame();
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });
    fireEvent.paste(window, { clipboardData: { getData: () => "", files: [] } });
    expect(container.querySelectorAll(".board-item")).toHaveLength(7);
    expect(container.querySelectorAll(".item-frame")).toHaveLength(2);
    expect(screen.getAllByText("First")).toHaveLength(2);
    expect(screen.getAllByText("Second")).toHaveLength(2);
    expect(screen.getAllByText("Outside")).toHaveLength(1);
  });

  it("nudges a frame and its contents exactly once while leaving outside items in place", () => {
    const { container } = withFrame();
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(container.querySelector<HTMLElement>('[data-item-id="frame"]')!.style.left).toBe("10px");
    expect(container.querySelector<HTMLElement>('[data-item-id="inside-a"]')!.style.left).toBe("60px");
    expect(container.querySelector<HTMLElement>('[data-item-id="inside-b"]')!.style.left).toBe("360px");
    expect(container.querySelector<HTMLElement>('[data-item-id="outside"]')!.style.left).toBe("1100px");
  });

  it("centers the first empty frame in a panned and zoomed viewport", () => {
    const { container } = render(<App initial={seed()} />);
    const canvas = container.querySelector(".canvas")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ x: 0, y: 50, left: 0, top: 50, width: 1200, height: 800, right: 1200, bottom: 850, toJSON: () => ({}) });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.wheel(canvas, { deltaX: 100, deltaY: 50 });
    fireEvent.click(screen.getByRole("button", { name: "Frames" }));
    fireEvent.click(screen.getByRole("button", { name: "Add frame" }));
    const frame = container.querySelector<HTMLElement>(".item-frame")!;
    const [x, y, zoom] = container.querySelector<HTMLElement>(".world")!.style.transform.match(/-?[\d.]+/g)!.map(Number);
    expect((parseFloat(frame.style.left) + parseFloat(frame.style.width) / 2) * zoom + x).toBeCloseTo(600);
    expect((parseFloat(frame.style.top) + parseFloat(frame.style.height) / 2) * zoom + y).toBeCloseTo(400);
  });

  it("warns on oversized selections without creating a cropped frame", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "left", kind: "note", text: "Left", x: 0, y: 0, w: 200, h: 100 },
      { id: "right", kind: "note", text: "Right", x: 20000, y: 0, w: 200, h: 100 },
    ];
    const { container } = render(<App initial={initial} />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Frames" }));
    fireEvent.click(screen.getByRole("button", { name: "Frame selection" }));
    expect(screen.getByText("This selection is too large for one frame. Split it into smaller slides.")).toBeTruthy();
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
    expect(container.querySelector(".item-frame")).toBeNull();
  });
});

describe("fullscreen presentation", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenElement");
    Reflect.deleteProperty(document, "exitFullscreen");
  });
  const setup = () => {
    const initial = seed();
    initial.boards[0].items = [{ id: "slide", kind: "frame", text: "Opening", x: 0, y: 0, w: 960, h: 540 }];
    const result = render(<App initial={initial} />);
    const canvas = result.container.querySelector<HTMLElement>(".canvas")!;
    let fullscreen: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
    const enterFullscreen = (element: Element = canvas) => {
      fullscreen = element;
      fireEvent(document, new Event("fullscreenchange"));
    };
    const request = vi.fn(async () => enterFullscreen());
    const exit = vi.fn(async () => {
      fullscreen = null;
      fireEvent(document, new Event("fullscreenchange"));
    });
    Object.defineProperty(canvas, "requestFullscreen", { configurable: true, value: request });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    return { ...result, canvas, request, exit, enterFullscreen, leaveFullscreen: () => {
      fullscreen = null;
      fireEvent(document, new Event("fullscreenchange"));
    } };
  };

  it("requests fullscreen on Present and leaves it on Exit", async () => {
    const { canvas, request, exit } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    expect(request).toHaveBeenCalledOnce();
    expect(document.fullscreenElement).toBe(canvas);
    fireEvent.click(screen.getByRole("button", { name: "Exit presentation" }));
    expect(exit).toHaveBeenCalledOnce();
    expect(canvas.classList.contains("presenting")).toBe(false);
  });

  it("restores the canvas when the browser leaves fullscreen", () => {
    const { container, canvas, leaveFullscreen } = setup();
    const world = container.querySelector<HTMLElement>(".world")!;
    const camera = world.style.transform;
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    leaveFullscreen();
    expect(canvas.classList.contains("presenting")).toBe(false);
    expect(world.style.transform).toBe(camera);
  });

  it("keeps presenting when the browser rejects fullscreen", async () => {
    const { canvas, request } = setup();
    request.mockRejectedValueOnce(new Error("Fullscreen denied"));
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    await waitFor(() => expect(screen.getByText("Fullscreen is unavailable. Presenting in this window.")).toBeTruthy());
    expect(canvas.classList.contains("presenting")).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(canvas.classList.contains("presenting")).toBe(false);
  });

  it("leaves fullscreen if entry completes after the presentation has exited", async () => {
    const { canvas, request, exit, enterFullscreen } = setup();
    let finishEntry = () => {};
    request.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishEntry = () => { enterFullscreen(); resolve(); };
    }));
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    fireEvent.click(screen.getByRole("button", { name: "Exit presentation" }));
    finishEntry();
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    expect(canvas.classList.contains("presenting")).toBe(false);
    expect(document.fullscreenElement).toBeNull();
  });

  it("ignores rejection from an earlier fullscreen request after restarting presentation", async () => {
    const { canvas, request, exit, leaveFullscreen } = setup();
    let rejectEarlier = (_reason: Error) => {};
    request.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
      rejectEarlier = reject;
    }));
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    fireEvent.click(screen.getByRole("button", { name: "Exit presentation" }));
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    await act(async () => rejectEarlier(new Error("Old request denied")));
    expect(screen.queryByText("Fullscreen is unavailable. Presenting in this window.")).toBeNull();
    expect(canvas.classList.contains("presenting")).toBe(true);
    expect(document.fullscreenElement).toBe(canvas);
    expect(exit).not.toHaveBeenCalled();
    leaveFullscreen();
    expect(canvas.classList.contains("presenting")).toBe(false);
  });

  it.each(["video", "iframe"])("keeps presenting when a slide %s enters fullscreen", (tag) => {
    const { canvas, enterFullscreen, leaveFullscreen } = setup();
    const media = document.createElement(tag);
    if (tag === "iframe") media.setAttribute("srcdoc", "<p>Slide embed</p>");
    canvas.appendChild(media);
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    enterFullscreen(media);
    expect(canvas.classList.contains("presenting")).toBe(true);
    expect(screen.getByRole("button", { name: "Exit presentation" })).toBeTruthy();
    enterFullscreen(canvas);
    expect(canvas.classList.contains("presenting")).toBe(true);
    leaveFullscreen();
    expect(canvas.classList.contains("presenting")).toBe(false);
  });

  it("releases fullscreen when exiting a presentation with fullscreen media", () => {
    const { canvas, enterFullscreen, exit } = setup();
    const media = document.createElement("video");
    canvas.appendChild(media);
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    enterFullscreen(media);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(exit).toHaveBeenCalledOnce();
    expect(canvas.classList.contains("presenting")).toBe(false);
  });

  it("releases fullscreen when the presentation unmounts", () => {
    const { unmount, exit } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Present slides" }));
    unmount();
    expect(exit).toHaveBeenCalledOnce();
  });
});

describe("print handout", () => {
  const setup = () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "frame", text: "Opening", x: 0, y: 0, w: 960, h: 540 },
      { id: "b", kind: "frame", text: "Closing", x: 1100, y: 0, w: 960, h: 540 },
      { id: "first", kind: "note", text: "First slide note", x: 50, y: 50, w: 200, h: 100 },
      { id: "second", kind: "note", text: "Second slide note", x: 1150, y: 50, w: 200, h: 100 },
      { id: "outside", kind: "note", text: "Outside any frame", x: 400, y: 700, w: 200, h: 100 },
      { id: "clip", kind: "link", text: "youtube.com", src: "https://www.youtube.com/watch?v=abc123", x: 350, y: 50, w: 480, h: 305 },
    ];
    initial.boards[0].connections = [
      { id: "edge", from: "first", to: "clip" },
      { id: "crossing", from: "first", to: "outside" },
    ];
    const print = vi.fn();
    Object.defineProperty(window, "print", { configurable: true, value: print });
    return { ...render(<App initial={initial} />), print };
  };
  afterEach(() => {
    fireEvent(window, new Event("afterprint"));
    Reflect.deleteProperty(window, "print");
    document.title = "";
  });

  it("prints one slide per page in frame order, then removes the handout on afterprint", () => {
    const { container, print } = setup();
    expect(container.querySelector(".print-handout")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Print handout" }));
    expect(print).toHaveBeenCalledOnce();
    expect(document.title).toBe("Untitled board handout");
    const slides = [...container.querySelectorAll(".print-slide")];
    expect(slides.map((s) => s.getAttribute("data-frame-id"))).toEqual(["a", "b"]);
    expect(slides[0].querySelector(".print-slide-index")?.textContent).toBe("01");
    expect(slides[0].querySelector(".print-slide-title")?.textContent).toBe("Opening");
    expect(slides[0].querySelector(".print-slide-footer")?.textContent).toContain("Untitled board");
    expect(slides[0].textContent).toContain("First slide note");
    expect(slides[0].textContent).not.toContain("Second slide note");
    expect(slides[0].textContent).not.toContain("Outside any frame");
    expect(slides[1].textContent).toContain("Second slide note");
    expect(slides[1].textContent).toContain("2 / 2");
    const note = slides[0].querySelector<HTMLElement>('[data-print-item-id="first"]')!;
    expect(note.style.left).toBe("50px");
    expect(note.style.top).toBe("50px");
    const frameBox = slides[0].querySelector<HTMLElement>(".print-slide-frame")!;
    expect(parseFloat(frameBox.style.width)).toBeLessThanOrEqual(1047);
    expect(parseFloat(frameBox.style.height)).toBeLessThanOrEqual(718 - 96);
    expect(parseFloat(frameBox.style.width) / parseFloat(frameBox.style.height)).toBeCloseTo(960 / 540);
    // Marker definition plus both connections (including the one leaving the
    // frame, which the slide clips outside): 1 + 2 * 2 paths.
    expect(slides[0].querySelectorAll(".print-connections path").length).toBeGreaterThanOrEqual(5);
    expect(slides[1].querySelectorAll(".print-connections path").length).toBe(1);
    const tile = slides[0].querySelector(".print-media-tile")!;
    expect(tile.querySelector(".print-media-icon svg")).toBeTruthy();
    expect(tile.querySelector(".print-media-kind")?.textContent).toBe("Link");
    expect(tile.textContent).toContain("https://www.youtube.com/watch?v=abc123");
    expect(slides[0].querySelector("iframe")).toBeNull();
    fireEvent(window, new Event("afterprint"));
    expect(container.querySelector(".print-handout")).toBeNull();
    expect(container.querySelector(".app")?.classList.contains("printing-handout")).toBe(false);
    expect(document.title).not.toContain("handout");
  });

  it("prints the handout on Ctrl/Cmd P", () => {
    const { container, print } = setup();
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    expect(print).toHaveBeenCalledOnce();
    expect(container.querySelectorAll(".print-slide")).toHaveLength(2);
    fireEvent.keyDown(window, { key: "p", metaKey: true });
    expect(print).toHaveBeenCalledTimes(2);
  });

  it("does not print on Ctrl+P while editing text or with a dialog open", () => {
    const { container, print } = setup();
    fireEvent.doubleClick(screen.getByText("First slide note"));
    const editor = screen.getByLabelText("Edit text");
    fireEvent.keyDown(editor, { key: "p", ctrlKey: true });
    expect(print).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Edit text")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    expect(screen.getByText("Print handout (one slide per page)")).toBeTruthy();
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    expect(print).not.toHaveBeenCalled();
    expect(container.querySelector(".print-handout")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    expect(print).toHaveBeenCalledOnce();
  });

  it("waits for handout images before opening print", async () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "frame", text: "Opening", x: 0, y: 0, w: 960, h: 540 },
      {
        id: "pic", kind: "image", text: "", x: 50, y: 50, w: 200, h: 100,
        src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      },
    ];
    initial.boards[0].connections = [];
    const print = vi.fn();
    Object.defineProperty(window, "print", { configurable: true, value: print });
    const { container } = render(<App initial={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Print handout" }));
    await vi.waitFor(() => expect(print).toHaveBeenCalledOnce(), { timeout: 5000 });
    expect(container.querySelector('[data-print-item-id="pic"] img')).toBeTruthy();
  });

  it("is disabled without frames and explains itself on Ctrl+P", () => {
    const print = vi.fn();
    Object.defineProperty(window, "print", { configurable: true, value: print });
    render(<App initial={seed()} />);
    expect((screen.getByRole("button", { name: "Print handout" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    expect(print).not.toHaveBeenCalled();
    expect(screen.getByText("Add a frame to print a handout.")).toBeTruthy();
  });
});

describe("align and distribute selection", () => {
  it("arranges selected items from the properties panel and supports undo", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 20, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 300, y: 0, w: 200, h: 50, text: "B" },
      { id: "c", kind: "shape", x: 150, y: 80, w: 50, h: 200, text: "C" },
    ];
    const { container } = render(<App initial={initial} />);
    const canvas = container.querySelector(".canvas")!;
    const left = (id: string) =>
      container.querySelector<HTMLElement>(`[data-item-id="${id}"]`)!.style.left;
    fireEvent.pointerDown(container.querySelector('[data-item-id="a"]')!, { button: 0, clientX: 10, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 10, clientY: 30, pointerId: 1 });
    expect(screen.queryByRole("button", { name: "Align left edges" })).toBeNull();
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Align left edges" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Distribute horizontally" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Align left edges" }));
    expect([left("a"), left("b"), left("c")]).toEqual(["0px", "0px", "0px"]);
    fireEvent.click(screen.getByRole("button", { name: "Distribute horizontally" }));
    expect([left("a"), left("b"), left("c")]).toEqual(["12.5px", "0px", "0px"]);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect([left("a"), left("b"), left("c")]).toEqual(["0px", "0px", "0px"]);
  });
});

describe("recent boards", () => {
  it("tracks opened boards in localStorage, reorders on reopen, and prunes deletions", async () => {
    const alpha = createBoard("Alpha"), beta = createBoard("Beta");
    const { container } = render(<App initial={{ boards: [alpha, beta], active: beta.id }} />);
    const recentNames = () =>
      [...container.querySelectorAll(".recent-name")].map((n) => n.textContent);
    const stored = () => localStorage.getItem("rtboard.recentBoards.v1");
    const library = () => fireEvent.click(screen.getByRole("button", { name: "rtboard" }));
    library();
    expect(recentNames()).toEqual(["Beta"]);
    expect(stored()).toBe(JSON.stringify([beta.id]));
    fireEvent.click(screen.getByRole("button", { name: "Open Alpha" }));
    await waitFor(() => expect(stored()).toBe(JSON.stringify([alpha.id, beta.id])));
    library();
    expect(recentNames()).toEqual(["Alpha", "Beta"]);
    fireEvent.click(container.querySelectorAll(".recent-item")[1]);
    await waitFor(() => expect(stored()).toBe(JSON.stringify([beta.id, alpha.id])));
    library();
    expect(recentNames()).toEqual(["Beta", "Alpha"]);
    fireEvent.click(screen.getByRole("button", { name: "Delete Beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete board" }));
    expect(recentNames()).toEqual(["Alpha"]);
    expect(stored()).toBe(JSON.stringify([alpha.id]));
  });
});

describe("multi-tab sync guard", () => {
  // Simulates a second tab: it persists its workspace first (IndexedDB is
  // unavailable in this environment, so the localStorage fallback that
  // readWorkspace reads back), then broadcasts the save.
  const remoteSave = (otherTab: FakeBroadcastChannel, board: Board) => {
    const remote: Board = {
      ...board,
      name: "Remote title",
      items: [
        { id: "remote-item", kind: "text", x: 0, y: 0, w: 220, h: 60, text: "From other tab" },
      ],
      connections: [],
      updated: Date.now(),
    };
    localStorage.setItem(storageKey, JSON.stringify({ boards: [remote], active: remote.id }));
    otherTab.postMessage({
      type: "workspace-saved",
      senderId: "another-tab",
      savedAt: Date.now(),
    });
  };
  const renameBoard = (name: string) => {
    const input = screen.getByLabelText("Board name");
    fireEvent.change(input, { target: { value: name } });
    fireEvent.blur(input);
  };

  it("reloads the latest version when another tab saves and this tab is clean", async () => {
    const initial = seed();
    const otherTab = new FakeBroadcastChannel(workspaceSyncChannel);
    render(<App initial={initial} />);

    remoteSave(otherTab, initial.boards[0]);

    await waitFor(() => expect(screen.getByText("From other tab")).toBeTruthy());
    expect(screen.getByText(/Updated in another tab/)).toBeTruthy();
    expect((screen.getByLabelText("Board name") as HTMLInputElement).value).toBe("Remote title");
    otherTab.close();
  });

  it("pauses autosave behind a warning when this tab has unsaved changes, then keeps them on request", async () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "mine", kind: "text", x: 0, y: 0, w: 200, h: 60, text: "Mine" },
    ];
    const otherTab = new FakeBroadcastChannel(workspaceSyncChannel);
    render(<App initial={initial} />);
    renameBoard("My unsaved title");

    remoteSave(otherTab, initial.boards[0]);

    await waitFor(() => expect(screen.getByText(/Changed in another tab/)).toBeTruthy());
    // Past the 350ms autosave debounce: storage still holds the other
    // tab's version, so this tab did not silently overwrite it.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    const storedAfterRemote = JSON.parse(localStorage.getItem(storageKey)!);
    expect(storedAfterRemote.boards[0].name).toBe("Remote title");

    fireEvent.click(screen.getByRole("button", { name: "Keep my changes" }));

    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(storageKey)!);
      expect(stored.boards[0].name).toBe("My unsaved title");
      expect(stored.boards[0].items.map((i: Item) => i.text)).toEqual(["Mine"]);
    });
    expect(screen.queryByText(/Changed in another tab/)).toBeNull();
    otherTab.close();
  });

  it("discards unsaved changes and reloads the other tab's version on request", async () => {
    const initial = seed();
    const otherTab = new FakeBroadcastChannel(workspaceSyncChannel);
    render(<App initial={initial} />);
    renameBoard("My unsaved title");

    remoteSave(otherTab, initial.boards[0]);

    await waitFor(() => expect(screen.getByText(/Changed in another tab/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Reload latest version" }));

    await waitFor(() => expect(screen.getByText("From other tab")).toBeTruthy());
    expect(screen.queryByText(/Changed in another tab/)).toBeNull();
    expect((screen.getByLabelText("Board name") as HTMLInputElement).value).toBe("Remote title");
    otherTab.close();
  });

  it("does not keep this tab's deleted board open when the other tab saves without it", async () => {
    const alpha = createBoard("Alpha");
    const beta = createBoard("Beta");
    const initial: Workspace = { boards: [alpha, beta], active: alpha.id };
    const otherTab = new FakeBroadcastChannel(workspaceSyncChannel);
    render(<App initial={initial} />);

    // The other tab's workspace no longer contains the board this tab has
    // open (Alpha); its active board is Beta.
    remoteSave(otherTab, beta);

    await waitFor(() =>
      expect((screen.getByLabelText("Board name") as HTMLInputElement).value).toBe("Remote title"),
    );
    // Adopting must not retain Alpha's id as active: the autosave of the
    // adopted workspace points at Beta, the remote active board.
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(storageKey)!);
      expect(stored.active).toBe(beta.id);
      expect(stored.boards.map((b: Board) => b.id)).toEqual([beta.id]);
    });
    otherTab.close();
  });

  it("ignores a save notification it cannot read, keeping its own boards", async () => {
    const initial = seed();
    const otherTab = new FakeBroadcastChannel(workspaceSyncChannel);
    render(<App initial={initial} />);

    // Writes still land, but reads fail: reconciling the notification
    // must abort instead of adopting an empty workspace.
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: localStorage.setItem.bind(localStorage),
      removeItem: localStorage.removeItem.bind(localStorage),
    });
    remoteSave(otherTab, initial.boards[0]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });

    expect(screen.queryByText("From other tab")).toBeNull();
    expect(screen.queryByText(/Updated in another tab/)).toBeNull();
    expect((screen.getByLabelText("Board name") as HTMLInputElement).value).toBe(
      initial.boards[0].name,
    );
    otherTab.close();
  });
});

describe("minimap navigator", () => {
  const withItems = () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
      { id: "b", kind: "shape", x: 1000, y: 0, w: 100, h: 100, text: "B" },
    ];
    return render(<App initial={initial} />);
  };
  const transform = (container: HTMLElement) => {
    const value = container.querySelector<HTMLElement>(".world")!.style.transform;
    const match = value.match(/translate\((-?[\d.]+)px,(-?[\d.]+)px\) scale\(([\d.]+)\)/);
    expect(match).toBeTruthy();
    return { x: Number(match![1]), y: Number(match![2]), scale: Number(match![3]) };
  };

  it("renders a mini rect per item, ordered like the board, plus the viewport rect", () => {
    const { container } = withItems();
    const minimap = screen.getByRole("group", { name: "Minimap" });
    expect(minimap).toBe(container.querySelector(".minimap"));
    const rects = [...container.querySelectorAll<HTMLElement>(".minimap-rect")];
    expect(rects.map((r) => r.dataset.minimapId)).toEqual(["a", "b"]);
    expect(parseFloat(rects[0].style.left)).toBeLessThan(parseFloat(rects[1].style.left));
    expect(container.querySelector(".minimap-viewport")).toBeTruthy();
  });

  it("renders on an empty board with no mini rects", () => {
    const { container } = render(<App initial={seed()} />);
    expect(container.querySelector(".minimap")).toBeTruthy();
    expect(container.querySelectorAll(".minimap-rect")).toHaveLength(0);
  });

  it("click and drag recenters the viewport without moving items or changing zoom", () => {
    const { container } = withItems();
    const canvas = container.querySelector(".canvas")!;
    const nodeA = container.querySelector<HTMLElement>('[data-item-id="a"]')!;
    fireEvent.pointerDown(nodeA, { button: 0, clientX: 50, clientY: 50, pointerId: 9 });
    fireEvent.pointerUp(canvas, { clientX: 50, clientY: 50, pointerId: 9 });
    expect(nodeA.classList.contains("selected")).toBe(true);

    const minimap = container.querySelector(".minimap")!;
    // Happy-dom reports a 0x0 minimap rect, so client coords map straight onto
    // the 200x140 minimap: (100,70) is the centre of the 1100x100 content
    // bounds in world space (550,50).
    fireEvent.pointerDown(minimap, { button: 0, clientX: 100, clientY: 70, pointerId: 1 });
    let view = transform(container);
    expect(view.x).toBeCloseTo(-50);
    expect(view.y).toBeCloseTo(300);
    expect(view.scale).toBe(1);

    // Dragging (move/up targeted at the canvas) keeps recentering.
    fireEvent.pointerMove(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 1 });
    view = transform(container);
    expect(view.x).toBeCloseTo(500);
    expect(view.y).toBeCloseTo(300);
    fireEvent.pointerUp(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 1 });

    // After release, further moves no longer recenter.
    fireEvent.pointerMove(canvas, { button: 0, clientX: 100, clientY: 70, pointerId: 1 });
    view = transform(container);
    expect(view.x).toBeCloseTo(500);
    expect(view.y).toBeCloseTo(300);

    expect(nodeA.style.left).toBe("0px");
    expect(nodeA.style.top).toBe("0px");
    expect(nodeA.classList.contains("selected")).toBe(true);
  });

  it("recenters on a plain click", () => {
    const { container } = withItems();
    fireEvent.click(container.querySelector(".minimap")!, { clientX: 100, clientY: 70 });
    const view = transform(container);
    expect(view.x).toBeCloseTo(-50);
    expect(view.y).toBeCloseTo(300);
    expect(view.scale).toBe(1);
  });

  it("ignores a second pointer during a minimap drag", () => {
    const { container } = withItems();
    const canvas = container.querySelector(".canvas")!;
    const minimap = container.querySelector(".minimap")!;
    fireEvent.pointerDown(minimap, { button: 0, clientX: 100, clientY: 70, pointerId: 1 });
    expect(transform(container).x).toBeCloseTo(-50);

    // Moves, a fresh down, and an up from another pointer must not affect the drag.
    fireEvent.pointerMove(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 2 });
    fireEvent.pointerDown(minimap, { button: 0, clientX: 10, clientY: 70, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 2 });
    expect(transform(container).x).toBeCloseTo(-50);

    // The click generated by that rejected pointer's release is skipped too,
    // with or without a pointerId on the click event.
    fireEvent.click(minimap, { clientX: 10, clientY: 70 });
    expect(transform(container).x).toBeCloseTo(-50);

    // The initiating pointer still drives and ends the drag.
    fireEvent.pointerMove(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 1 });
    expect(transform(container).x).toBeCloseTo(500);
    fireEvent.pointerUp(canvas, { button: 0, clientX: 10, clientY: 70, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 100, clientY: 70, pointerId: 1 });
    expect(transform(container).x).toBeCloseTo(500);
  });

  it("shows a clamped edge indicator when the view is panned entirely past the content", () => {
    const { container } = withItems();
    const minimap = container.querySelector(".minimap")!;
    expect(container.querySelector(".minimap-viewport-edge")).toBeNull();
    for (let n = 0; n < 30; n++) fireEvent.keyDown(minimap, { key: "ArrowLeft" });
    const viewport = container.querySelector<HTMLElement>(".minimap-viewport")!;
    expect(viewport).toBeTruthy();
    expect(viewport.classList.contains("minimap-viewport-edge")).toBe(true);
    expect(parseFloat(viewport.style.left)).toBe(0);
  });

  it("pans with the arrow keys when the minimap is focused", () => {
    const { container } = withItems();
    const minimap = container.querySelector(".minimap")!;
    fireEvent.keyDown(minimap, { key: "ArrowRight" });
    fireEvent.keyDown(minimap, { key: "ArrowDown" });
    const view = transform(container);
    expect(view.x).toBeCloseTo(-100);
    expect(view.y).toBeCloseTo(-70);
    expect(view.scale).toBe(1);
  });
});

describe("command palette", () => {
  const openPalette = () =>
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const searchAndRun = (query: string) => {
    const input = screen.getByLabelText("Search commands");
    fireEvent.change(input, { target: { value: query } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("opens with Ctrl+K, focuses search, and closes with Escape", () => {
    render(<App initial={seed()} />);
    openPalette();
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
    const input = screen.getByLabelText("Search commands");
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("option", { name: "Toggle theme" })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
  });

  it("toggles closed with a second Ctrl+K and leaves Ctrl+F for find", () => {
    render(<App initial={seed()} />);
    openPalette();
    openPalette();
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(screen.getByLabelText("Find on board")).toBeTruthy();
  });

  it("also opens and closes with Cmd+K", () => {
    render(<App initial={seed()} />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
  });

  it("restores focus to the opener after running a command", () => {
    render(<App initial={seed()} />);
    const opener = screen.getByRole("button", { name: "Command palette" });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(
      screen.getByLabelText("Search commands"),
    );
    searchAndRun("dark");
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("disables Crop image in the library even with an image selected", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "img", kind: "image", x: 0, y: 0, w: 200, h: 100, text: "Pic", src: "https://example.com/pic.png" },
    ];
    render(<App initial={initial} />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "rtboard" }));
    openPalette();
    const input = screen.getByLabelText("Search commands");
    fireEvent.change(input, { target: { value: "crop image" } });
    expect(
      screen.getByRole("option", { name: "Crop image" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("opens from the header button and the File menu", () => {
    render(<App initial={seed()} />);
    fireEvent.click(screen.getByRole("button", { name: "Command palette" }));
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Search commands"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Command palette/ }));
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
  });

  it("moves the active row with the arrow keys", () => {
    render(<App initial={seed()} />);
    openPalette();
    const input = screen.getByLabelText("Search commands");
    expect(
      screen.getByRole("option", { name: "Toggle theme" }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByRole("option", { name: "Toggle grid" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByRole("option", { name: "Toggle theme" })).toBeTruthy();
  });

  it("toggles the theme by searching 'dark'", () => {
    render(<App initial={seed()} />);
    expect(document.documentElement.dataset.theme).toBe("dark");
    openPalette();
    searchAndRun("dark");
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("rtboard.theme")).toBe("light");
  });

  it("toggles and persists the grid off", () => {
    const first = render(<App initial={seed()} />);
    const canvas = first.container.querySelector(".canvas")!;
    expect(canvas.classList.contains("no-grid")).toBe(false);
    openPalette();
    searchAndRun("grid");
    expect(canvas.classList.contains("no-grid")).toBe(true);
    expect(localStorage.getItem("rtboard.grid")).toBe("off");
    first.unmount();
    const second = render(<App initial={seed()} />);
    expect(
      second.container.querySelector(".canvas")!.classList.contains("no-grid"),
    ).toBe(true);
  });

  it("zooms in through the palette", () => {
    render(<App initial={seed()} />);
    expect(screen.getByRole("button", { name: "Fit to content" }).textContent).toBe("100%");
    openPalette();
    searchAndRun("zoom in");
    expect(screen.getByRole("button", { name: "Fit to content" }).textContent).toBe("120%");
  });

  it("shows unavailable undo as disabled and does not run it", () => {
    render(<App initial={seed()} />);
    openPalette();
    const input = screen.getByLabelText("Search commands");
    fireEvent.change(input, { target: { value: "undo" } });
    const option = screen.getByRole("option", { name: "Undo" });
    expect(option.getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
  });

  it("duplicates the selection and undoes it via the palette", () => {
    const initial = seed();
    initial.boards[0].items = [
      { id: "a", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "A" },
    ];
    const { container } = render(<App initial={initial} />);
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    openPalette();
    searchAndRun("duplicate");
    expect(container.querySelectorAll(".board-item")).toHaveLength(2);
    openPalette();
    searchAndRun("undo");
    expect(container.querySelectorAll(".board-item")).toHaveLength(1);
  });

  it("works from the library, with canvas-only commands disabled", () => {
    render(<App />);
    openPalette();
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
    const input = screen.getByLabelText("Search commands");
    fireEvent.change(input, { target: { value: "grid" } });
    expect(
      screen.getByRole("option", { name: "Toggle grid" }).getAttribute("aria-disabled"),
    ).toBe("true");
    fireEvent.change(input, { target: { value: "dark" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("link previews", () => {
  const withLink = (
    url = "https://example.com/article",
    extra: Partial<Item> = {},
  ) => {
    const initial = seed();
    initial.boards[0].items = [linkItem(url, { x: 0, y: 0 })];
    Object.assign(initial.boards[0].items[0], extra);
    return initial;
  };
  const stubPreviewFetch = (data: unknown) =>
    vi.fn(async () =>
      ({ ok: true, json: async () => ({ data }) }) as Response,
    );

  it("shows the Open Graph image, title, and description for a pasted link", async () => {
    const fetcher = stubPreviewFetch({
      title: "Example article",
      description: "A summary of the article.",
      image: {
        url: "https://cdn.example.com/og.jpg",
        width: 1200,
        height: 630,
        type: "image/jpeg",
      },
    });
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(<App initial={withLink()} />);
    await waitFor(() =>
      expect(container.querySelector(".bookmark-image")).toBeTruthy(),
    );
    const img = container.querySelector<HTMLImageElement>(".bookmark-image");
    expect(img?.getAttribute("src")).toBe("https://cdn.example.com/og.jpg");
    expect(img?.getAttribute("width")).toBe("1200");
    expect(img?.getAttribute("height")).toBe("630");
    // The image itself links through to the page.
    expect(img?.closest("a")?.getAttribute("href")).toBe(
      "https://example.com/article",
    );
    expect(screen.getByText("Example article")).toBeTruthy();
    expect(screen.getByText("A summary of the article.")).toBeTruthy();
    // 220px image (natural 1200x630 ratio at card width, capped) + body.
    expect(
      container.querySelector<HTMLElement>('[data-item-id]')?.style.height,
    ).toBe("340px");
    expect(fetcher).toHaveBeenCalledWith(
      `https://api.microlink.io/?url=${encodeURIComponent("https://example.com/article")}`,
    );
  });

  it("does not overwrite a custom link title with the preview title", async () => {
    vi.stubGlobal(
      "fetch",
      stubPreviewFetch({
        title: "Site title",
        image: { url: "https://cdn.example.com/og.jpg" },
      }),
    );
    render(
      <App
        initial={withLink("https://example.com/custom", {
          text: "My saved link",
          titleCustom: true,
        })}
      />,
    );
    expect(await screen.findByText("My saved link")).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector(".bookmark-image")).toBeTruthy(),
    );
    expect(screen.queryByText("Site title")).toBeNull();
  });

  it("keeps a custom title that happens to equal the hostname", async () => {
    vi.stubGlobal(
      "fetch",
      stubPreviewFetch({
        title: "Site title",
        image: { url: "https://cdn.example.com/og2.jpg" },
      }),
    );
    render(
      <App
        initial={withLink("https://example.com/hostname-title", {
          text: "example.com",
          titleCustom: true,
        })}
      />,
    );
    await waitFor(() =>
      expect(document.querySelector(".bookmark-image")).toBeTruthy(),
    );
    expect(screen.getByText("example.com")).toBeTruthy();
    expect(screen.queryByText("Site title")).toBeNull();
  });

  it("keeps a legacy custom title that predates the titleCustom marker", async () => {
    // Boards saved before the marker existed have non-hostname text but no
    // flag; the fetched page title must still not replace it.
    vi.stubGlobal(
      "fetch",
      stubPreviewFetch({
        title: "Site title",
        image: { url: "https://cdn.example.com/og3.jpg" },
      }),
    );
    render(
      <App
        initial={withLink("https://example.com/legacy-title", {
          text: "My saved link",
        })}
      />,
    );
    await waitFor(() =>
      expect(document.querySelector(".bookmark-image")).toBeTruthy(),
    );
    expect(screen.getByText("My saved link")).toBeTruthy();
    expect(screen.queryByText("Site title")).toBeNull();
  });

  it("keeps the plain bookmark when the preview request fails", async () => {
    const fetcher = vi.fn(async (): Promise<Response> => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(
      <App initial={withLink("https://example.com/offline")} />,
    );
    expect(await screen.findByText("Open link")).toBeTruthy();
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(container.querySelector(".bookmark-image")).toBeNull();
    expect(screen.getByText("example.com")).toBeTruthy();
    expect(
      container.querySelector<HTMLElement>('[data-item-id]')?.style.height,
    ).toBe("130px");
  });

  it("does not fetch previews for embeddable links", () => {
    const fetcher = stubPreviewFetch({ title: "Video" });
    vi.stubGlobal("fetch", fetcher);
    const initial = seed();
    initial.boards[0].items = [
      linkItem("https://www.youtube.com/watch?v=abc123", { x: 0, y: 0 }),
    ];
    render(<App initial={initial} />);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("renders a stored preview without fetching again", () => {
    const fetcher = stubPreviewFetch({ title: "Other" });
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(
      <App
        initial={withLink("https://example.com/stored", {
          text: "Stored title",
          preview: {
            image: "https://cdn.example.com/stored.jpg",
            description: "Stored description.",
          },
        })}
      />,
    );
    expect(
      container
        .querySelector<HTMLImageElement>(".bookmark-image")
        ?.getAttribute("src"),
    ).toBe("https://cdn.example.com/stored.jpg");
    expect(screen.getByText("Stored description.")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("drops a broken preview image and shrinks the card back", async () => {
    const { container } = render(
      <App
        initial={withLink("https://example.com/broken-image", {
          text: "Broken image",
          h: 340,
          previewAutoHeight: 340,
          preview: {
            image: "https://cdn.example.com/dead.jpg",
            imageWidth: 1200,
            imageHeight: 630,
            description: "Still here.",
          },
        })}
      />,
    );
    const img = container.querySelector<HTMLImageElement>(".bookmark-image");
    expect(img).toBeTruthy();
    fireEvent.error(img!);
    await waitFor(() =>
      expect(container.querySelector(".bookmark-image")).toBeNull(),
    );
    expect(
      container.querySelector<HTMLElement>('[data-item-id]')?.style.height,
    ).toBe("130px");
    expect(screen.getByText("Broken image")).toBeTruthy();
    expect(screen.getByText("Still here.")).toBeTruthy();
  });

  it("keeps a manually sized card height when its preview image breaks", async () => {
    const { container } = render(
      <App
        initial={withLink("https://example.com/manual-height", {
          text: "Manual height",
          h: 340,
          preview: {
            image: "https://cdn.example.com/dead2.jpg",
            imageWidth: 1200,
            imageHeight: 630,
            description: "Kept.",
          },
        })}
      />,
    );
    const img = container.querySelector<HTMLImageElement>(".bookmark-image");
    expect(img).toBeTruthy();
    fireEvent.error(img!);
    await waitFor(() =>
      expect(container.querySelector(".bookmark-image")).toBeNull(),
    );
    expect(
      container.querySelector<HTMLElement>('[data-item-id]')?.style.height,
    ).toBe("340px");
    expect(screen.getByText("Kept.")).toBeTruthy();
  });

  it("retries a link whose previous preview failure has expired", async () => {
    const fetcher = stubPreviewFetch({
      title: "Recovered",
      image: { url: "https://cdn.example.com/recovered.jpg" },
    });
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(
      <App
        initial={withLink("https://example.com/retry-after-failure", {
          previewFailed: true,
          previewFailedAt: 0,
        })}
      />,
    );
    await waitFor(() =>
      expect(container.querySelector(".bookmark-image")).toBeTruthy(),
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not retry a link whose preview failure is still fresh", async () => {
    const fetcher = stubPreviewFetch({
      title: "Too soon",
      image: { url: "https://cdn.example.com/too-soon.jpg" },
    });
    vi.stubGlobal("fetch", fetcher);
    const { container } = render(
      <App
        initial={withLink("https://example.com/still-suppressed", {
          previewFailed: true,
          previewFailedAt: Date.now(),
        })}
      />,
    );
    expect(await screen.findByText("Open link")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
    expect(container.querySelector(".bookmark-image")).toBeNull();
  });
});
