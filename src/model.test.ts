// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import {
  type Item,
  createBoard,
  initialWorkspace,
  safeUrl,
  embedUrl,
  validateBoard,
  shareHtml,
  parseBoardFile,
  duplicateItems,
  alignItems,
  distributeItems,
  arrowEndpoints,
  linkItem,
  linkHostTitle,
  canAdoptPreviewTitle,
  connectionPoints,
  encodeShare,
  decodeShare,
} from "./model";
const item = (id = "a"): Item => ({
  id,
  kind: "text",
  x: 0,
  y: 0,
  w: 200,
  h: 100,
  text: "Hello",
});
const fixture = () => ({
  ...createBoard("Research"),
  items: [
    item(),
    { ...item("b"), kind: "note" as const, x: 400, color: "#ffe58a" },
  ],
  connections: [{ id: "c", from: "a", to: "b" }],
});
describe("boards, media, and portable files", () => {
  it("starts with an empty board library", () => {
    expect(initialWorkspace()).toEqual({ boards: [], active: "" });
    expect(createBoard().items).toEqual([]);
  });
  it("round-trips editable boards without reusing board identity", () => {
    const b = fixture(),
      copy = parseBoardFile(JSON.stringify(b));
    expect(copy.name).toBe(b.name);
    expect(copy.id).not.toBe(b.id);
    expect(copy.items.map((i) => i.text)).toEqual(["Hello", "Hello"]);
    expect(copy.connections).toHaveLength(1);
  });
  it("only accepts safe web URLs", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("file:///etc/passwd")).toBeNull();
    expect(safeUrl("https://example.com")).toBe("https://example.com/");
  });
  it.each([
    ["https://youtu.be/abc", "https://www.youtube-nocookie.com/embed/abc"],
    [
      "https://www.youtube.com/shorts/abc",
      "https://www.youtube-nocookie.com/embed/abc",
    ],
    ["https://vimeo.com/12345", "https://player.vimeo.com/video/12345"],
    [
      "https://www.instagram.com/reel/ABC/",
      "https://www.instagram.com/reel/ABC/embed/",
    ],
    [
      "https://www.tiktok.com/@user/video/1234",
      "https://www.tiktok.com/player/v1/1234",
    ],
    [
      "https://x.com/user/status/1234",
      "https://platform.twitter.com/embed/Tweet.html?id=1234&theme=dark",
    ],
    [
      "https://open.spotify.com/track/abc",
      "https://open.spotify.com/embed/track/abc",
    ],
    [
      "https://www.reddit.com/r/art/comments/abc/post/",
      "https://www.redditmedia.com/r/art/comments/abc/post/?ref_source=embed&ref=share&embed=true",
    ],
    ["https://www.loom.com/share/abc", "https://www.loom.com/embed/abc"],
    [
      "https://codepen.io/user/pen/ABC",
      "https://codepen.io/user/embed/ABC?default-tab=result",
    ],
  ])("embeds %s", (url, expected) => expect(embedUrl(url)).toBe(expected));
  it("rejects lookalike provider domains", () => {
    expect(embedUrl("https://youtube.com.evil.com/watch?v=abc")).toBeNull();
    expect(embedUrl("https://instagram.evil/reel/abc")).toBeNull();
  });
  it("rejects unsafe media, malformed drawing geometry, and duplicate IDs", () => {
    const b = fixture();
    expect(() =>
      validateBoard({
        ...b,
        items: [{ ...item(), src: "javascript:alert(1)" }],
      }),
    ).toThrow();
    expect(() =>
      validateBoard({ ...b, items: [{ ...item(), x: NaN }] }),
    ).toThrow();
    expect(() => validateBoard({ ...b, items: [item(), item()] })).toThrow();
    expect(() =>
      validateBoard({
        ...b,
        items: [{ ...item(), kind: "drawing", points: [[1, "x"]] }],
      }),
    ).toThrow();
    expect(() =>
      validateBoard({ ...b, items: [{ ...item(), kind: "drawing" }] }),
    ).toThrow();
  });
  it("keeps supported media attachments on import", () => {
    const b = fixture();
    b.items = [
      { ...item(), kind: "audio", src: "data:audio/mpeg;base64,YWJj" },
    ];
    expect(validateBoard(b).items[0].src).toBe(b.items[0].src);
  });
  it("duplicates a selected group and reconnects the copied cards", () => {
    const b = fixture(),
      result = duplicateItems(b, ["a", "b"]);
    expect(result.board.items).toHaveLength(4);
    expect(result.board.connections).toHaveLength(2);
    expect(result.board.connections[1].from).toBe(result.ids[0]);
    expect(result.board.items[2].x).toBe(24);
    expect(result.board.items[2].id).not.toBe("a");
  });
  it("drops dangling connections and sanitizes imported styles", () => {
    const b = fixture();
    b.connections.push({ id: "bad", from: "a", to: "absent" });
    b.items[0].color = "url(javascript:alert(1))";
    const copy = validateBoard(b);
    expect(copy.connections).toHaveLength(1);
    expect(copy.items[0].color).toBeUndefined();
  });
  it("exports safe HTML that can be opened for editing again", () => {
    const b = fixture();
    b.items[0].text = "</script><script>alert(1)</script>";
    const html = shareHtml(b);
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script>");
    expect(parseBoardFile(html).items[0].text).toBe(b.items[0].text);
    expect(html).toContain("onpointerdown");
  });
  it("rejects unrelated HTML rather than executing it", () =>
    expect(() =>
      parseBoardFile("<html><script>alert(1)</script></html>"),
    ).toThrow());
  it("uses a portrait frame for social videos and direct media controls for video URLs", () => {
    expect(
      linkItem("https://www.instagram.com/reel/ABC/", { x: 2, y: 3 }).h,
    ).toBeGreaterThan(400);
    expect(linkItem("https://example.com/film.mp4", { x: 0, y: 0 }).kind).toBe(
      "video",
    );
  });
  it("keeps a sanitized link preview on validated boards and drops unsafe ones", () => {
    const b = {
      ...createBoard("Links"),
      items: [
        {
          ...linkItem("https://example.com/article", { x: 0, y: 0 }),
          preview: {
            image: "https://cdn.example.com/og.jpg",
            imageWidth: 1200,
            imageHeight: 630,
            title: "  Article title  ",
            description: "Article summary.",
          },
          previewFailed: true,
        },
        {
          ...linkItem("https://example.com/bad", { x: 0, y: 300 }),
          preview: { image: "javascript:alert(1)" },
        },
      ],
      connections: [],
    };
    const validated = validateBoard(b);
    expect(validated.items[0].preview).toEqual({
      image: "https://cdn.example.com/og.jpg",
      imageWidth: 1200,
      imageHeight: 630,
      title: "Article title",
      description: "Article summary.",
    });
    expect(validated.items[0].previewFailed).toBe(true);
    expect(validated.items[1].preview).toBeUndefined();
  });
  it("drops future preview failure timestamps so retries are not suppressed", () => {
    const b = {
      ...createBoard("Links"),
      items: [
        {
          ...linkItem("https://example.com/future", { x: 0, y: 0 }),
          previewFailed: true,
          previewFailedAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
        },
        {
          ...linkItem("https://example.com/past", { x: 0, y: 200 }),
          previewFailed: true,
          previewFailedAt: 12345,
        },
      ],
      connections: [],
    };
    const validated = validateBoard(b);
    expect(validated.items[0].previewFailed).toBe(true);
    expect(validated.items[0].previewFailedAt).toBeUndefined();
    expect(validated.items[1].previewFailedAt).toBe(12345);
  });
  it("migrates legacy custom link titles to the explicit marker", () => {
    const b = {
      ...createBoard("Links"),
      items: [
        // Pre-marker custom title: non-hostname text, no flag.
        {
          ...linkItem("https://example.com/legacy", { x: 0, y: 0 }),
          text: "My saved article",
        },
        // Unmodified card: text is exactly the hostname label.
        linkItem("https://www.example.com/plain", { x: 0, y: 200 }),
      ],
      connections: [],
    };
    const validated = validateBoard(b);
    expect(validated.items[0].titleCustom).toBe(true);
    expect(validated.items[1].titleCustom).toBeUndefined();
  });
  it("decides preview-title adoption from the marker and legacy text", () => {
    expect(linkHostTitle("https://www.example.com/a?b=1")).toBe("example.com");
    expect(linkHostTitle("not a url")).toBe("");
    const base = { src: "https://example.com/a", text: "example.com" };
    // Automatic hostname label: the page title may take over.
    expect(canAdoptPreviewTitle(base)).toBe(true);
    // Explicit custom title, even equal to the hostname: never replaced.
    expect(
      canAdoptPreviewTitle({ ...base, titleCustom: true }),
    ).toBe(false);
    // Legacy custom title without the marker: treated as custom.
    expect(
      canAdoptPreviewTitle({ ...base, text: "My saved article" }),
    ).toBe(false);
    expect(canAdoptPreviewTitle({ ...base, text: "" })).toBe(true);
  });
  it("embeds the preview image in shared HTML", () => {
    const b = {
      ...createBoard("Links"),
      items: [
        {
          ...linkItem("https://example.com/article", { x: 0, y: 0 }),
          text: "Article title",
          preview: {
            image: "https://cdn.example.com/og.jpg",
            imageWidth: 1200,
            imageHeight: 630,
            description: "Article summary.",
          },
        },
      ],
      connections: [],
    };
    const html = shareHtml(validateBoard(b));
    expect(html).toContain("https://cdn.example.com/og.jpg");
    expect(html).toContain("Article summary.");
    expect(parseBoardFile(html).items[0].preview?.image).toBe(
      "https://cdn.example.com/og.jpg",
    );
    expect(parseBoardFile(html).items[0].preview?.imageWidth).toBe(1200);
    expect(parseBoardFile(html).items[0].preview?.imageHeight).toBe(630);
    // A broken preview image may only unfurl the height the preview added,
    // mirroring the board — user-sized cards keep their height.
    expect(html).toContain(
      "if (i.previewAutoHeight && i.h === i.previewAutoHeight)",
    );
  });
  it("anchors connections at card boundaries", () => {
    const b = fixture(),
      p = connectionPoints(b.items[0], b.items[1]);
    expect(p.a).toEqual({ x: 200, y: 50 });
    expect(p.b).toEqual({ x: 400, y: 50 });
  });
  const arrangeFixture = () => ({
    ...createBoard("Arrange"),
    items: [
      { ...item("a"), x: 0, y: 20, w: 100, h: 100 },
      { ...item("b"), x: 300, y: 0, w: 200, h: 50 },
      { ...item("c"), x: 150, y: 80, w: 50, h: 200 },
      { ...item("d"), x: 900, y: 900 },
    ],
    connections: [{ id: "link", from: "a", to: "b" }],
  });
  it.each([
    ["left", "x", { a: 0, b: 0, c: 0 }],
    ["center", "x", { a: 200, b: 150, c: 225 }],
    ["right", "x", { a: 400, b: 300, c: 450 }],
    ["top", "y", { a: 0, b: 0, c: 0 }],
    ["middle", "y", { a: 90, b: 115, c: 40 }],
    ["bottom", "y", { a: 180, b: 230, c: 80 }],
  ] as const)("aligns a selection to the %s", (mode, axis, expected) => {
    const b = arrangeFixture(), result = alignItems(b, ["a", "b", "c"], mode);
    expect(Object.fromEntries(result.items.slice(0, 3).map((i) => [i.id, i[axis]]))).toEqual(expected);
    expect(result.items[3]).toEqual(b.items[3]);
    expect(result.connections).toEqual(b.connections);
    expect(b.items[1].x).toBe(300);
  });
  it("does nothing for a single item, an unknown id, or an already aligned selection", () => {
    const b = arrangeFixture();
    expect(alignItems(b, ["a"], "left")).toBe(b);
    expect(alignItems(b, ["missing"], "left")).toBe(b);
    const aligned = alignItems(b, ["a", "b", "c"], "left");
    expect(alignItems(aligned, ["a", "b", "c"], "left")).toBe(aligned);
  });
  it("distributes three items by evenly spacing their centers on each axis", () => {
    const across = {
      ...createBoard("Across"),
      items: [
        { ...item("a"), x: 0, w: 100 },
        { ...item("b"), x: 210, w: 100 },
        { ...item("c"), x: 600, w: 200 },
      ],
      connections: [],
    };
    expect(distributeItems(across, ["c", "a", "b"], "x").items.map((i) => i.x)).toEqual([0, 325, 600]);
    const down = {
      ...createBoard("Down"),
      items: [
        { ...item("a"), y: 0, h: 100 },
        { ...item("b"), y: 210, h: 60 },
        { ...item("c"), y: 500, h: 200 },
      ],
      connections: [],
    };
    expect(distributeItems(down, ["b", "c", "a"], "y").items.map((i) => i.y)).toEqual([0, 295, 500]);
  });
  it("does nothing when distributing fewer than three items or items sharing a center", () => {
    const b = arrangeFixture();
    expect(distributeItems(b, ["a", "b"], "x")).toBe(b);
    const stacked = {
      ...b,
      items: b.items.map((i) => ({ ...i, x: 100 - i.w / 2 })),
    };
    expect(distributeItems(stacked, ["a", "b", "c"], "x")).toBe(stacked);
  });
  it("keeps bound arrows attached when their endpoints are aligned", () => {
    const source = { ...item("s"), x: 0, y: 0, w: 100, h: 100 },
      target = { ...item("t"), x: 300, y: 200, w: 100, h: 100 },
      arrow: Item = { id: "arrow", kind: "drawing", arrow: true, x: 0, y: 0, w: 10, h: 10, text: "", points: [[0, 0], [10, 10]], startBinding: "s", endBinding: "t", bindingsInitialized: true };
    const board = alignItems({ ...createBoard(), items: [source, target, arrow], connections: [] }, ["s", "t"], "left");
    expect(board.items[1].x).toBe(0);
    expect(arrowEndpoints(board.items[2])).toEqual({ a: { x: 50, y: 100 }, b: { x: 50, y: 200 } });
  });
  it("carries a frame's contained items along when aligning the frame", () => {
    const frame: Item = { id: "frame", kind: "frame", x: 100, y: 0, w: 400, h: 300, text: "Slide" },
      inner = { ...item("inner"), x: 150, y: 50, w: 100, h: 100 },
      partial = { ...item("partial"), x: 450, y: 50, w: 100, h: 100 },
      other = { ...item("other"), x: 600, y: 0, w: 100, h: 100 };
    const board = { ...createBoard(), items: [frame, inner, partial, other], connections: [] };
    // Align right: the frame moves 100 -> 300 (+200); contained items follow.
    const result = alignItems(board, ["frame", "other"], "right");
    expect(result.items.map((i) => [i.id, i.x])).toEqual([
      ["frame", 300],
      ["inner", 350],
      ["partial", 450],
      ["other", 600],
    ]);
    // Aligning only the other item leaves the frame and its contents alone.
    const untouched = alignItems(board, ["inner", "other"], "right");
    expect(untouched.items[0].x).toBe(100);
    expect(untouched.items[2]).toEqual(partial);
  });
  it("carries a frame's contained items along when distributing the frame", () => {
    const frame: Item = { id: "frame", kind: "frame", x: 300, y: 0, w: 200, h: 200, text: "Slide" },
      inner = { ...item("inner"), x: 320, y: 20, w: 50, h: 50 },
      a = { ...item("a"), x: 0, y: 0, w: 100, h: 100 },
      b = { ...item("b"), x: 900, y: 0, w: 100, h: 100 };
    const board = { ...createBoard(), items: [a, frame, inner, b], connections: [] };
    // Centers 50 / 400 / 950 distribute to 50 / 500 / 950: frame +100 in x.
    const result = distributeItems(board, ["a", "frame", "b"], "x");
    expect(result.items.map((i) => [i.id, i.x])).toEqual([
      ["a", 0],
      ["frame", 400],
      ["inner", 420],
      ["b", 900],
    ]);
  });
});
