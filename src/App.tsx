import { useState, useRef, useEffect, useCallback } from "react";
import type { PointerEvent as PE, CSSProperties } from "react";
import {
  MousePointer2,
  Frame,
  Play,
  ChevronLeft,
  ChevronRight,
  Hand,
  Type,
  PenLine,
  MoveUpRight,
  Shapes,
  Square,
  Circle,
  StickyNote,
  Sun,
  Moon,
  Plus,
  Minus,
  X,
  Search,
  Copy,
  Trash2,
  ArrowUpRight,
  ImagePlus,
  Crop,
  Link2,
  Undo2,
  Redo2,
  Check,
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  ArrowUpToLine,
  ArrowDownToLine,
  LockKeyhole,
  ChevronDown,
  Download,
  FilePlus2,
  FolderOpen,
  Upload,
  Printer,
  Music,
  Command,
  LayoutGrid,
  Share2,
  Maximize,
  ZoomIn,
  ZoomOut,
  Keyboard,
  Layers,
} from "lucide-react";
import { flushSync } from "react-dom";
import {
  type Board,
  type Workspace,
  type Item,
  type Point,
  type AlignMode,
  type ConnectorRoute,
  type ConnectorArrowheads,
  uid,
  colors,
  strokes,
  createBoard,
  initialWorkspace,
  safeUrl,
  embedUrl,
  linkItem,
  parseBoardFile,
  duplicateItems,
  alignItems,
  distributeItems,
  bounds,
  connectionPoints,
  connectionGeometry,
  connectorPath,
  connectorArrowheads,
  connectorMarkers,
  snapConnection,
  GRID_SIZE,
  SNAP_THRESHOLD,
  snapDragPosition,
  type SnapGuide,
  arrowEndpoints,
  positionArrow,
  drawingConnectorPath,
  updateArrowBindings,
  validateBoard,
  canAdoptPreviewTitle,
  download,
  shareHtml,
  packageBoard,
  encodeShare,
  decodeShare,
} from "./model";
import { createFrame, emptyFrameSize, framePadding, frameContents, printPage, printScale, slideCamera, slideConnections, slideItems } from "./frames";
import {
  MINIMAP_HEIGHT,
  MINIMAP_WIDTH,
  minimapItemRect,
  minimapLayout,
  minimapPointToWorld,
  minimapViewportRect,
  offsetToCenterWorld,
  type MinimapLayout,
} from "./minimap";
import { canvasFont, shapePaths, sketchPath, penPath } from "./sketch";
import { readLegacy, readWorkspaceStrict, saveWorkspace, readRecentBoards, recordRecentBoard, removeRecentBoard } from "./storage";
import { subscribeToWorkspaceSaves } from "./tabSync";
import { exportPng } from "./exportPng";
import { ImageCropper } from "./ImageCropper";
import { BookmarkCard } from "./BookmarkCard";
import { FAILURE_TTL, fetchLinkPreview, forgetLinkPreviewImage } from "./linkPreview";
import { CommandPalette } from "./CommandPalette";
import type { PaletteCommand } from "./CommandPalette";
import { MAX_MEDIA_BYTES } from "./media";
import { importMarkdown, markdownLimit } from "./markdown";
import { readTheme, saveTheme } from "./theme";
import { instagramEmbedDocument, instagramPermalink, instagramSandbox } from "./instagram";
type Tool = "select" | "hand" | "text" | "draw" | "connect" | "shape";
type Modal = "crop" | "help" | "links" | "link" | "delete" | "reconnect" | "markdown" | null;
type Gesture = {
  kind: "pan" | "drag" | "resize" | "draw" | "shape" | "connect" | "marquee";
  start: Point;
  last: Point;
  before: Board;
  ids: string[];
  origin: Point;
  points: number[][];
  from?: string;
  connectionId?: string;
  arrowId?: string;
  fixedPoint?: Point;
  endpoint?: "from" | "to";
  selection?: string[];
  undoBefore?: Board;
  duplicate?: boolean;
  axis?: "x" | "y";
  guides?: SnapGuide[];
};
// Boards compare in normalized form, without `updated`: re-reading a board
// stamps it with the read time and fills in item defaults, so identical
// content saved by two tabs (one before normalization, one after) would
// otherwise never look equal. Boards that fail validation fall back to a
// raw comparison, which can only err towards treating them as changed.
const boardFingerprint = (boards: Board[]) =>
  JSON.stringify(
    boards.map((board) => {
      try {
        return { ...validateBoard(board), id: board.id, updated: 0 };
      } catch {
        const { updated: _updated, ...rest } = board;
        return rest;
      }
    }),
  );
const sameBoards = (a: Board[], b: Board[]) =>
  boardFingerprint(a) === boardFingerprint(b);
type BackupDirectory = {
  getFileHandle: (
    name: string,
    options: { create: boolean },
  ) => Promise<{
    createWritable: () => Promise<{
      write: (content: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
};
export default function App({ initial }: { initial?: Workspace }) {
  const [workspace, setWorkspace] = useState<Workspace>(
    () => {
      const loaded = initial || readLegacy();
      return { ...loaded, boards: loaded.boards.map((b) => updateArrowBindings(b, true)) };
    },
  );
  const fallback = useRef(createBoard());
  const board =
    workspace.boards.find((b) => b.id === workspace.active) || fallback.current;
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentBoards());
  const [gallery, setGallery] = useState(!workspace.active),
    [tool, setTool] = useState<Tool>("select"),
    [locked, setLocked] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [interacting, setInteracting] = useState<string | null>(null),
    [editing, setEditing] = useState<string | null>(null);
  const [dark, setDark] = useState(
      () => readTheme() === "dark",
    ),
    [offset, setOffset] = useState<Point>({ x: 0, y: 0 }),
    [zoom, setZoom] = useState(1),
    [canvasSize, setCanvasSize] = useState({ width: 1000, height: 700 }),
    [space, setSpace] = useState(false);
  const [menu, setMenu] = useState(false),
    [modal, setModal] = useState<Modal>(null),
    [paletteOpen, setPaletteOpen] = useState(false),
    [showGrid, setShowGrid] = useState(() => {
      try {
        return localStorage.getItem("rtboard.grid") !== "off";
      } catch {
        return true;
      }
    }),
    [snapGrid, setSnapGrid] = useState(() => {
      try {
        return localStorage.getItem("rtboard.snap-grid") !== "off";
      } catch {
        return true;
      }
    }),
    [snapGuides, setSnapGuides] = useState(() => {
      try {
        return localStorage.getItem("rtboard.snap-guides") !== "off";
      } catch {
        return true;
      }
    }),
    [searchOpen, setSearchOpen] = useState(false),
    [search, setSearch] = useState(""),
    [searchIndex, setSearchIndex] = useState(0),
    [notice, setNotice] = useState(""),
    [saved, setSaved] = useState("Saved"),
    [tabConflict, setTabConflict] = useState(false);
  const [framesOpen, setFramesOpen] = useState(false);
  const [slideIndex, setSlideIndex] = useState<number | null>(null);
  // The print handout is mounted only for the duration of a print, so the
  // screen canvas never carries a duplicate copy of every slide.
  const [printingHandout, setPrintingHandout] = useState(false);
  const printTitle = useRef<string | null>(null);
  const printStarting = useRef(false);
  const savedCamera = useRef<{ offset: Point; zoom: number } | null>(null);
  const recentBoards = recentIds
    .map((id) => workspace.boards.find((b) => b.id === id))
    .filter((b): b is Board => !!b);
  const frames = board.items.filter((i) => i.kind === "frame");
  const presenting = slideIndex !== null;
  const slide = presenting ? frames[slideIndex] : undefined;
  const fullscreenTarget = useRef<HTMLElement | null>(null);
  const fullscreenGeneration = useRef(0);
  const presentationActive = useRef(false);
  presentationActive.current = presenting;
  const [cropTarget, setCropTarget] = useState<{ boardId: string; item: Item } | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [markdownError, setMarkdownError] = useState("");
  const markdownFiles = useRef<HTMLInputElement>(null);
  const [links, setLinks] = useState(""),
    [linkTitle, setLinkTitle] = useState(""),
    [shape, setShape] = useState<"rectangle" | "ellipse" | "note">("rectangle"),
    [fill, setFill] = useState("transparent"),
    [stroke, setStroke] = useState("#ffffff"),
    [weight, setWeight] = useState(2),
    [fontSize, setFontSize] = useState(24),
    [bold, setBold] = useState(false),
    [italic, setItalic] = useState(false),
    [align, setAlign] = useState<"left" | "center" | "right">("left");
  const [history, setHistory] = useState<Board[]>([]),
    [future, setFuture] = useState<Board[]>([]),
    [preview, setPreview] = useState<Gesture | null>(null),
    [connecting, setConnecting] = useState<string | null>(null),
    [route, setRoute] = useState<ConnectorRoute>("straight"),
    [arrowheads, setArrowheads] = useState<ConnectorArrowheads>("one"),
    [selectedConnection, setSelectedConnection] = useState<string | null>(null),
    [snapTarget, setSnapTarget] = useState<string | null>(null),
    [context, setContext] = useState<Point | null>(null),
    [deleteId, setDeleteId] = useState(""),
    [busy, setBusy] = useState(false),
    [backup, setBackup] = useState(false);
  const [reconnectDraft, setReconnectDraft] = useState<{
    id: string; arrow: boolean; endpoint: "from" | "to"; target: string;
  } | null>(null);
  const reconnectHandle = useRef<SVGCircleElement | null>(null);
  const canvas = useRef<HTMLDivElement>(null),
    minimap = useRef<HTMLDivElement>(null),
    minimapDrag = useRef<{ pointerId: number; layout: MinimapLayout } | null>(null),
    minimapRejectedPointers = useRef(new Set<number>()),
    files = useRef<HTMLInputElement>(null),
    imports = useRef<HTMLInputElement>(null),
    gesture = useRef<Gesture | null>(null),
    current = useRef(board),
    selection = useRef(selected),
    camera = useRef({ offset, zoom }),
    backupDir = useRef<BackupDirectory | null>(null),
    toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    clipboard = useRef<Item[]>([]),
    lastPointer = useRef<Point | null>(null),
    pinch = useRef<{
      distance: number;
      zoom: number;
      offset: Point;
      world: Point;
    } | null>(null),
    pointers = useRef(new Map<number, Point>()),
    shareLoaded = useRef(false),
    workspaceRef = useRef(workspace),
    syncedWorkspace = useRef(workspace),
    tabConflictRef = useRef(false),
    tabSyncQueue = useRef<Promise<void>>(Promise.resolve()),
    tabSyncGeneration = useRef(0),
    // The other tab's version held behind a conflict banner. It is the
    // only copy (`pendingRemoteOnlyCopy`) when an in-flight save here had
    // already overwritten storage by the time the user chooses Reload.
    pendingRemoteWorkspace = useRef<Workspace | null>(null),
    pendingRemoteOnlyCopy = useRef(false),
    // When each autosaved snapshot was taken, keyed by the snapshot object
    // itself. Compared against a remote message's savedAt to tell a stale
    // in-flight save from a genuinely newer local one.
    saveSnapshotTimes = useRef(new WeakMap<Workspace, number>());
  current.current = board;
  selection.current = selected;
  camera.current = { offset, zoom };
  workspaceRef.current = workspace;
  tabConflictRef.current = tabConflict;
  useEffect(() => {
    if (interacting && (selected.length !== 1 || selected[0] !== interacting)) setInteracting(null);
  }, [selected, interacting]);
  const toast = useCallback((text: string) => {
    setNotice(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(""), 4000);
  }, []);
  const change = useCallback((next: Board, record = true) => {
    if (record) {
      const previous = current.current;
      setHistory((h) => [...h.slice(-79), previous]);
      setFuture([]);
    }
    next = updateArrowBindings(next);
    current.current = next;
    setWorkspace((w) => ({
      ...w,
      boards: w.boards.map((b) =>
        b.id === next.id ? { ...next, updated: Date.now() } : b,
      ),
    }));
  }, []);
  const update = (data: Partial<Item>) =>
    change({
      ...board,
      items: board.items.map((i) =>
        selected.includes(i.id) ? { ...i, ...data } : i,
      ),
    });
  const patch = (id: string, data: Partial<Item>) =>
    change(
      {
        ...current.current,
        items: current.current.items.map((i) =>
          i.id === id ? { ...i, ...data } : i,
        ),
      },
      false,
    );
  // A preview image that fails to load (dead CDN, hotlink protection) is
  // forgotten on the item and in the preview cache, so the dead URL is not
  // resurrected on the next load. The card height only resets when it is
  // still exactly the height the preview itself grew it to — a height the
  // user (or an imported board) chose is left alone.
  const handlePreviewImageError = (id: string) => {
    const currentItem = current.current.items.find((i) => i.id === id);
    if (!currentItem?.preview?.image) return;
    if (currentItem.src) forgetLinkPreviewImage(currentItem.src);
    const stripped = {
      ...currentItem.preview,
      image: undefined,
      imageWidth: undefined,
      imageHeight: undefined,
    };
    const hasText = Boolean(stripped.title || stripped.description);
    patch(id, {
      preview: hasText ? stripped : undefined,
      // With no text left the preview is empty; mark the failure (with a
      // timestamp) so enrichment does not immediately refetch it.
      ...(hasText
        ? {}
        : { previewFailed: true, previewFailedAt: Date.now() }),
      previewAutoHeight: undefined,
      ...(currentItem.previewAutoHeight &&
      currentItem.h === currentItem.previewAutoHeight
        ? { h: 130 }
        : {}),
    });
  };
  // Fetch Open Graph previews for plain (non-embed) links that do not have
  // one yet. Results are patched onto the item without a history entry, so
  // undo keeps referring to the paste/import that added the link. Failures
  // are timestamped and retried after FAILURE_TTL (the preview cache TTL),
  // so a transient outage does not disable previews for good.
  useEffect(() => {
    if (gallery) return;
    let cancelled = false;
    for (const item of board.items) {
      const failureFresh =
        item.previewFailed &&
        Date.now() - (item.previewFailedAt ?? 0) < FAILURE_TTL;
      if (
        item.kind !== "link" ||
        !item.src ||
        embedUrl(item.src) ||
        item.preview ||
        failureFresh
      )
        continue;
      const src = item.src;
      void fetchLinkPreview(src).then((preview) => {
        if (cancelled) return;
        const currentItem = current.current.items.find((i) => i.id === item.id);
        if (
          !currentItem ||
          currentItem.src !== src ||
          currentItem.preview ||
          (currentItem.previewFailed &&
            Date.now() - (currentItem.previewFailedAt ?? 0) < FAILURE_TTL)
        )
          return;
        if (!preview) {
          patch(item.id, {
            previewFailed: true,
            previewFailedAt: Date.now(),
          });
          return;
        }
        const ratio =
          preview.imageWidth && preview.imageHeight
            ? preview.imageWidth / preview.imageHeight
            : 1200 / 630;
        // Grow only untouched default-height cards: enough for the image at
        // its natural aspect ratio (capped), plus the text body and footer.
        const imageH = Math.min(
          220,
          Math.max(96, Math.round((currentItem.w - 2) / ratio)),
        );
        const grown = imageH + 92 + 28;
        patch(item.id, {
          preview,
          previewFailed: undefined,
          previewFailedAt: undefined,
          // Adopt the page title unless the user titled the link (explicit
          // marker, or legacy non-hostname text — see canAdoptPreviewTitle).
          ...(preview.title && canAdoptPreviewTitle(currentItem)
            ? { text: preview.title }
            : {}),
          ...(preview.image && currentItem.h === 130
            ? { h: grown, previewAutoHeight: grown }
            : {}),
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [board, gallery]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // While another tab's save is unreconciled, autosave stays paused so
    // this tab cannot silently overwrite it (or be overwritten until the
    // user chooses). Clearing the conflict re-runs this effect, which is
    // what saves "Keep my changes" over the other tab's version.
    if (tabConflict) return;
    setSaved("Saving…");
    const snapshot = workspace;
    saveSnapshotTimes.current.set(snapshot, Date.now());
    const timer = setTimeout(() => {
      void saveWorkspace(snapshot)
        .then(() => {
          syncedWorkspace.current = snapshot;
          if (!tabConflictRef.current) setSaved("Saved");
        })
        .catch(() => {
          if (tabConflictRef.current) return;
          setSaved("Not saved");
          toast("Storage is full. Save a file to keep your changes.");
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [workspace, toast, tabConflict]);
  // Adopt a workspace another tab saved, keeping this tab's open board and
  // library/canvas view where they still exist. Undo history and selection
  // are dropped: they refer to the superseded in-memory boards, and undoing
  // one would write the stale version back over the other tab's save.
  const adoptRemoteWorkspace = (latest: Workspace) => {
    const local = workspaceRef.current;
    // Keep this tab's open board only if it still exists in the adopted
    // workspace; the other tab may have deleted it.
    const active = latest.boards.some((b) => b.id === local.active)
      ? local.active
      : latest.boards.some((b) => b.id === latest.active)
        ? latest.active
        : latest.boards[0]?.id || "";
    pendingRemoteWorkspace.current = null;
    pendingRemoteOnlyCopy.current = false;
    const adopted: Workspace = {
      boards: latest.boards.map((b) => updateArrowBindings(b, true)),
      active,
    };
    syncedWorkspace.current = adopted;
    workspaceRef.current = adopted;
    setWorkspace(adopted);
    setHistory([]);
    setFuture([]);
    setSelected([]);
    setEditing(null);
    setInteracting(null);
    setContext(null);
    setModal(null);
    setCropTarget(null);
    if (!active) setGallery(true);
    return adopted;
  };
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = subscribeToWorkspaceSaves((message) => {
      const generation = tabSyncGeneration.current;
      // Serialize notifications: each one re-reads storage when it runs,
      // so a queued notification observes the newest save, never a stale
      // snapshot that could overwrite it by adopting out of order.
      tabSyncQueue.current = tabSyncQueue.current
        .then(async () => {
          if (cancelled || tabConflictRef.current) return;
          if (generation !== tabSyncGeneration.current) return;
          const syncedAtStart = syncedWorkspace.current;
          // Abort on a failed read: an unreadable store must never be
          // mistaken for an empty workspace and adopted over this tab.
          let latest: Workspace;
          try {
            latest = await readWorkspaceStrict();
          } catch {
            return;
          }
          if (cancelled || tabConflictRef.current) return;
          if (generation !== tabSyncGeneration.current) return;
          let synced = syncedWorkspace.current;
          let remoteOnlyCopy = false;
          if (synced !== syncedAtStart) {
            // A local save completed while the read was in flight. Its
            // completion alone does not prove it is newer than the remote
            // save: the snapshot may have been taken before the other tab
            // saved (message.savedAt), and storage order follows when
            // each put was issued, not when promises settle here. Re-read
            // now that the save has settled and reconcile against what
            // storage actually holds, instead of discarding either side.
            const firstRead = latest;
            let storedNow: Workspace;
            try {
              storedNow = await readWorkspaceStrict();
            } catch {
              return;
            }
            if (cancelled || tabConflictRef.current) return;
            if (generation !== tabSyncGeneration.current) return;
            synced = syncedWorkspace.current;
            const snapshotAt = saveSnapshotTimes.current.get(synced) ?? 0;
            if (
              sameBoards(storedNow.boards, synced.boards) &&
              !sameBoards(firstRead.boards, syncedAtStart.boards) &&
              !sameBoards(firstRead.boards, synced.boards) &&
              snapshotAt <= message.savedAt
            ) {
              // Storage now holds the just-saved snapshot, but that
              // snapshot predates the remote save, so the in-flight save
              // overwrote the other tab's version. The first read captured
              // the remote workspace before that landing; reconcile
              // against it (Reload later adopts this held copy, since
              // storage no longer contains it).
              latest = firstRead;
              synced = syncedAtStart;
              remoteOnlyCopy = true;
            } else {
              latest = storedNow;
            }
          }
          // The other tab saved exactly what this tab last synced (for
          // example its mount-time autosave): nothing diverged, and any
          // pending local edits are still ahead of both copies.
          if (sameBoards(latest.boards, synced.boards)) return;
          const dirty =
            presentationActive.current ||
            !sameBoards(workspaceRef.current.boards, synced.boards);
          if (dirty) {
            pendingRemoteWorkspace.current = latest;
            pendingRemoteOnlyCopy.current = remoteOnlyCopy;
            tabConflictRef.current = true;
            setTabConflict(true);
            return;
          }
          adoptRemoteWorkspace(latest);
          toast("Updated in another tab. Reloaded the latest version.");
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [toast]);
  const reloadFromOtherTab = async () => {
    tabSyncGeneration.current += 1;
    // Prefer the held copy only when an in-flight save here overwrote
    // storage before the user chose; otherwise storage may hold an even
    // newer save from the other tab, so re-read it. A failed read keeps
    // the conflict (and paused autosave) in place rather than adopting
    // an empty workspace, falling back to the held copy when there is one.
    let latest: Workspace | null = null;
    if (pendingRemoteWorkspace.current && pendingRemoteOnlyCopy.current) {
      latest = pendingRemoteWorkspace.current;
    } else {
      try {
        latest = await readWorkspaceStrict();
      } catch {
        latest = pendingRemoteWorkspace.current;
      }
    }
    if (!latest) {
      toast("Couldn't read the latest version. Your changes are kept and autosave stays paused.");
      return;
    }
    tabConflictRef.current = false;
    setTabConflict(false);
    adoptRemoteWorkspace(latest);
    toast("Reloaded the latest version from the other tab.");
  };
  const keepMyChanges = () => {
    tabSyncGeneration.current += 1;
    pendingRemoteWorkspace.current = null;
    pendingRemoteOnlyCopy.current = false;
    tabConflictRef.current = false;
    setTabConflict(false);
    toast("Keeping your changes. This tab will save over the other tab's version.");
  };
  useEffect(() => {
    if (workspace.active && !gallery) setRecentIds(recordRecentBoard(workspace.active));
  }, [workspace.active, gallery]);
  useEffect(() => {
    try {
      localStorage.setItem("rtboard.grid", showGrid ? "on" : "off");
    } catch {
      // The toggle still works when browser storage is unavailable.
    }
  }, [showGrid]);
  useEffect(() => {
    try {
      localStorage.setItem("rtboard.snap-grid", snapGrid ? "on" : "off");
    } catch {
      // The toggle still works when browser storage is unavailable.
    }
  }, [snapGrid]);
  useEffect(() => {
    try {
      localStorage.setItem("rtboard.snap-guides", snapGuides ? "on" : "off");
    } catch {
      // The toggle still works when browser storage is unavailable.
    }
  }, [snapGuides]);
  useEffect(() => {
    saveTheme(dark ? "dark" : "light");
    setStroke((current) =>
      current === "#ffffff" || current === "#0a0a0a"
        ? dark ? "#ffffff" : "#0a0a0a"
        : current,
    );
  }, [dark]);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );
  const point = (x: number, y: number): Point => {
    const r = canvas.current!.getBoundingClientRect(),
      c = camera.current;
    return {
      x: (x - r.left - c.offset.x) / c.zoom,
      y: (y - r.top - c.offset.y) / c.zoom,
    };
  };
  const center = (): Point => {
    const r = canvas.current?.getBoundingClientRect();
    return {
      x: ((r?.width || 1000) / 2 - offset.x) / zoom - 150,
      y: ((r?.height || 700) / 2 - offset.y) / zoom - 100,
    };
  };
  const chooseTool = (next: Tool) => {
    setInteracting(null);
    setSelectedConnection(null);
    setSnapTarget(null);
    setTool(next);
    if (next !== tool) setLocked(false);
    if (next !== "select" && next !== "hand") setSelected([]);
    setContext(null);
    setMenu(false);
    setConnecting(null);
    setEditing(null);
  };
  const finishTool = () => {
    if (!locked) setTool("select");
  };
  const openPalette = () => {
    setModal(null);
    setMenu(false);
    setContext(null);
    setPaletteOpen(true);
  };
  const reset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };
  const frameItems = (items: Item[]) => {
    if (!items.length) {
      reset();
      return;
    }
    const r = canvas.current?.getBoundingClientRect();
    if (!r) return;
    const b = bounds(items),
      z = Math.max(
        0.1,
        Math.min(
          1.5,
          (r.width - 100) / (b.w + 1),
          (r.height - 130) / (b.h + 1),
        ),
      );
    setZoom(z);
    setOffset({
      x: (r.width - b.w * z) / 2 - b.x * z,
      y: (r.height - b.h * z) / 2 - b.y * z - 15,
    });
  };
  const addFrame = () => {
    const last = frames.at(-1);
    const r = canvas.current?.getBoundingClientRect();
    const at = last ? { x: last.x + last.w + 112, y: last.y + framePadding } : {
      x: ((r?.width || 1000) / 2 - offset.x) / zoom - emptyFrameSize.w / 2 + framePadding,
      y: ((r?.height || 700) / 2 - offset.y) / zoom - emptyFrameSize.h / 2 + framePadding,
    };
    try {
      const frame = createFrame(board.items.filter((i) => selected.includes(i.id)), uid(), `Slide ${frames.length + 1}`, at);
      change({ ...board, items: [...board.items, frame] });
      setSelected([frame.id]);
      chooseTool("select");
      setFramesOpen(true);
    } catch (error) {
      toast((error as Error).message);
    }
  };
  const reorderFrame = (id: string, direction: number) => {
    const items = [...board.items];
    const index = frames.findIndex((f) => f.id === id);
    const other = frames[index + direction];
    if (!other) return;
    const a = items.findIndex((i) => i.id === id), b = items.findIndex((i) => i.id === other.id);
    [items[a], items[b]] = [items[b], items[a]];
    change({ ...board, items });
  };
  const startPresentation = () => {
    if (!frames.length) return;
    cancelGesture();
    savedCamera.current = camera.current;
    setEditing(null);
    setInteracting(null);
    setSelected([]);
    setSelectedConnection(null);
    setSearchOpen(false);
    setSearch("");
    setContext(null);
    setMenu(false);
    setModal(null);
    setSpace(false);
    chooseTool("select");
    setSlideIndex(0);
    presentationActive.current = true;
    const target = canvas.current;
    const generation = ++fullscreenGeneration.current;
    if (target?.requestFullscreen) {
      fullscreenTarget.current = target;
      void target.requestFullscreen().then(() => {
        if (generation !== fullscreenGeneration.current) return;
        // Exit may have been pressed while the browser was entering fullscreen.
        if (!presentationActive.current && target.contains(document.fullscreenElement)) {
          void document.exitFullscreen().catch(() => {});
        }
      }).catch(() => {
        if (generation !== fullscreenGeneration.current || !presentationActive.current) return;
        fullscreenTarget.current = null;
        toast("Fullscreen is unavailable. Presenting in this window.");
      });
    }
    requestAnimationFrame(() => document.getElementById("exit-presentation")?.focus());
  };
  const exitPresentation = () => {
    presentationActive.current = false;
    const target = fullscreenTarget.current;
    fullscreenTarget.current = null;
    if (target && target.contains(document.fullscreenElement)) {
      void document.exitFullscreen().catch(() => {});
    }
    setSlideIndex(null);
    if (savedCamera.current) {
      setOffset(savedCamera.current.offset);
      setZoom(savedCamera.current.zoom);
    }
    savedCamera.current = null;
    requestAnimationFrame(() => document.getElementById("present-slides")?.focus());
  };
  const restorePrintTitle = () => {
    if (printTitle.current !== null) {
      document.title = printTitle.current;
      printTitle.current = null;
    }
  };
  // Print/PDF handout: mount a static copy of every slide, then open the
  // browser print dialog (where the user can save as PDF). The print
  // stylesheet shows one slide per page; `afterprint` unmounts it again.
  const startPrint = () => {
    if (presenting) return;
    if (!frames.length) {
      toast("Add a frame to print a handout.");
      return;
    }
    cancelGesture();
    setEditing(null);
    setInteracting(null);
    setMenu(false);
    setModal(null);
    setContext(null);
    setSearchOpen(false);
    setSearch("");
    if (printingHandout) {
      // Already mounted (an earlier `afterprint` never arrived): just print.
      window.print();
      return;
    }
    if (printStarting.current) return;
    const printNow = () => {
      printStarting.current = false;
      printTitle.current = document.title;
      document.title = `${board.name} handout`;
      try {
        flushSync(() => {
          setEditing(null);
          setPrintingHandout(true);
        });
        window.print();
      } catch {
        setPrintingHandout(false);
        restorePrintTitle();
        toast("Printing is unavailable in this browser.");
      }
    };
    // The handout mounts fresh <img> elements; give remote slide images a
    // chance to load/decode first so they are not blank in the PDF. The
    // wait is bounded (and skipped entirely when a handout has no
    // images) so print still opens promptly within the click's
    // user-activation window.
    const imageSrcs = [...new Set(frames.flatMap((frame) =>
      slideItems(board.items, frame).filter((i) => i.kind === "image" && i.src).map((i) => i.src!),
    ))];
    if (!imageSrcs.length) {
      printNow();
      return;
    }
    printStarting.current = true;
    void Promise.race([
      Promise.allSettled(imageSrcs.map(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode?.().catch(() => {});
      })),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).then(printNow, printNow);
  };
  useEffect(() => {
    const done = () => {
      printStarting.current = false;
      setPrintingHandout(false);
      restorePrintTitle();
    };
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, []);
  useEffect(() => {
    const fullscreenChange = () => {
      if (fullscreenTarget.current && !fullscreenTarget.current.contains(document.fullscreenElement)) {
        exitPresentation();
      }
    };
    document.addEventListener("fullscreenchange", fullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", fullscreenChange);
      presentationActive.current = false;
      const target = fullscreenTarget.current;
      fullscreenTarget.current = null;
      if (target && target.contains(document.fullscreenElement)) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);
  useEffect(() => {
    if (!presenting) return;
    if (!slide) { exitPresentation(); return; }
    const fitSlide = () => {
      const r = canvas.current?.getBoundingClientRect();
      if (!r) return;
      const view = slideCamera(slide, r.width, r.height);
      setZoom(view.zoom);
      setOffset(view.offset);
    };
    fitSlide();
    window.addEventListener("resize", fitSlide);
    return () => window.removeEventListener("resize", fitSlide);
  }, [presenting, slide]);
  const fit = () => frameItems(board.items);
  const zoomAt = (next: number, cx?: number, cy?: number) => {
    const c = camera.current,
      r = canvas.current?.getBoundingClientRect(),
      x = cx ?? (r?.width || 1000) / 2,
      y = cy ?? (r?.height || 700) / 2,
      z = Math.max(0.1, Math.min(5, next));
    setOffset({
      x: x - ((x - c.offset.x) * z) / c.zoom,
      y: y - ((y - c.offset.y) * z) / c.zoom,
    });
    setZoom(z);
  };
  // Centre the canvas viewport on a minimap point, keeping the current zoom.
  // Reads zoom/sizes through refs so it is safe to call from window listeners
  // registered once (see the minimap drag effect below).
  const centerOnMinimapPoint = (clientX: number, clientY: number, layout: MinimapLayout) => {
    const el = minimap.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const world = minimapPointToWorld(
      {
        x: ((clientX - r.left) * layout.width) / (r.width || layout.width),
        y: ((clientY - r.top) * layout.height) / (r.height || layout.height),
      },
      layout,
    );
    const c = canvas.current?.getBoundingClientRect();
    setOffset(
      offsetToCenterWorld(
        world,
        { width: c?.width || 1000, height: c?.height || 700 },
        camera.current.zoom,
      ),
    );
  };
  // Forget a pointer whose minimap press was rejected (a second pointer
  // during a drag). After pointerup the forget is delayed so the click that
  // follows the release is still recognised and skipped; a cancelled
  // pointer produces no click, so it is forgotten immediately.
  const forgetRejectedMinimapPointer = (pointerId: number, delay = 0) => {
    const forget = () => minimapRejectedPointers.current.delete(pointerId);
    if (delay) setTimeout(forget, delay);
    else forget();
  };
  const openBoard = (id: string) => {
    chooseTool("select");
    setWorkspace((w) => ({ ...w, active: id }));
    setGallery(false);
    setSelected([]);
    setHistory([]);
    setFuture([]);
    setEditing(null);
    setSearch("");
    setContext(null);
    setMenu(false);
    reset();
  };
  const newBoard = () => {
    chooseTool("select");
    const b = createBoard();
    setWorkspace((w) => ({ boards: [...w.boards, b], active: b.id }));
    setGallery(false);
    setMenu(false);
    setSelected([]);
    setHistory([]);
    setFuture([]);
    setEditing(null);
    reset();
  };
  const insert = (items: Item[]) => {
    change({ ...current.current, items: [...current.current.items, ...items] });
    setSelected(items.map((i) => i.id));
    finishTool();
  };
  const addText = (at = center()) => {
    const i: Item = {
      id: uid(),
      kind: "text",
      ...at,
      w: 360,
      h: Math.max(80, fontSize * 3),
      text: "",
      fontSize,
      bold,
      italic,
      align,
    };
    insert([i]);
    setEditing(i.id);
  };
  const addNote = (at = center()) => {
    const i: Item = {
      id: uid(),
      kind: "note",
      ...at,
      w: 240,
      h: 180,
      text: "",
      fontSize: 20,
      color: fill === "transparent" ? colors[0] : fill,
      stroke: "transparent",
      strokeWidth: 2,
    };
    insert([i]);
    setEditing(i.id);
  };
  const duplicate = () => {
    const result = duplicateItems(board, frameContents(board.items, selected));
    change(result.board);
    setSelected(result.ids);
  };
  const remove = () => {
    change({
      ...board,
      items: board.items.filter((i) => !selected.includes(i.id)),
      connections: board.connections.filter(
        (c) => !selected.includes(c.from) && !selected.includes(c.to),
      ),
    });
    setSelected([]);
  };
  const undo = () => {
    if (!history.length) return;
    setFuture((f) => [board, ...f]);
    change(history.at(-1)!, false);
    setHistory((h) => h.slice(0, -1));
    setSelected([]);
    setEditing(null);
  };
  const redo = () => {
    if (!future.length) return;
    setHistory((h) => [...h, board]);
    change(future[0], false);
    setFuture((f) => f.slice(1));
    setSelected([]);
    setEditing(null);
  };
  const moveLayer = (front: boolean) => {
    const chosen = board.items.filter((i) => selected.includes(i.id)),
      rest = board.items.filter((i) => !selected.includes(i.id));
    change({
      ...board,
      items: front ? [...rest, ...chosen] : [...chosen, ...rest],
    });
  };
  const alignSelection = (mode: AlignMode) => {
    const next = alignItems(board, selected, mode);
    if (next !== board) change(next);
  };
  const distributeSelection = (axis: "x" | "y") => {
    const next = distributeItems(board, selected, axis);
    if (next !== board) change(next);
  };
  const save = async (format: "json" | "html" | "png") => {
    if (busy) return;
    setMenu(false);
    setBusy(true);
    try {
      const packaged = await packageBoard(current.current);
      if (format === "png") {
        await exportPng(packaged, dark);
      } else
        download(
          board.name + (format === "html" ? ".html" : ".rtboard"),
          format === "html" ? shareHtml(packaged) : JSON.stringify(packaged),
          format === "html" ? "text/html" : "application/json",
        );
      toast("Board exported");
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Export failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const loadFile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 100 * 1024 * 1024)
        throw new Error("The file is larger than 100 MB.");
      const b = parseBoardFile(await file.text());
      setWorkspace((w) => ({ boards: [...w.boards, b], active: b.id }));
      setGallery(false);
      setSelected([]);
      setHistory([]);
      setFuture([]);
      reset();
      requestAnimationFrame(() => setZoom(1));
      toast("Board opened");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not open this file.");
    }
  };
  const importLinks = (text: string) => {
    const urls = text.split(/\s+/).filter(Boolean),
      at = center(),
      items: Item[] = [];
    for (const url of urls) {
      if (safeUrl(url))
        items.push(
          linkItem(url, {
            x: at.x + (items.length % 3) * 510,
            y: at.y + Math.floor(items.length / 3) * 550,
          }),
        );
    }
    if (!items.length) {
      toast("Paste at least one complete http:// or https:// link.");
      return;
    }
    if (items.length > 100) {
      toast("Import up to 100 links at a time.");
      return;
    }
    if (linkTitle.trim() && items.length === 1) {
      items[0].text = linkTitle.trim();
      items[0].titleCustom = true;
    }
    insert(items);
    setModal(null);
    setLinks("");
    setLinkTitle("");
    toast(`${items.length} link${items.length === 1 ? "" : "s"} added`);
  };
  const addMarkdown = (text: string | string[], at?: Point) => {
    const existing = current.current;
    const area = existing.items.length ? bounds(existing.items) : null;
    const origin = at || (area
      ? { x: area.x + area.w + 120, y: area.y }
      : center());
    const imported: { items: Item[]; connections: Board["connections"] } = { items: [], connections: [] };
    let y = origin.y;
    for (const source of typeof text === "string" ? [text] : text) {
      const document = importMarkdown(source, { x: origin.x, y });
      imported.items.push(...document.items);
      imported.connections.push(...document.connections);
      if (imported.items.length > 500)
        throw new Error("Import up to 500 Markdown notes at a time.");
      const area = bounds(document.items);
      y = area.y + area.h + 60;
    }
    if (existing.items.length + imported.items.length > 2000)
      throw new Error("This import would exceed 2,000 items. Import into a new board instead.");
    change({
      ...existing,
      items: [...existing.items, ...imported.items],
      connections: [...existing.connections, ...imported.connections],
    });
    chooseTool("select");
    setSelected(imported.items.map((item) => item.id));
    frameItems(imported.items);
    toast(`${imported.items.length} Markdown note${imported.items.length === 1 ? "" : "s"} added`);
  };
  const readMarkdown = async (file: File) => {
    if (file.size > markdownLimit) throw new Error("Choose Markdown smaller than 1 MB.");
    return file.text();
  };
  const readFiles = async (list: FileList | File[], at = center()) => {
    const batch = Array.from(list);
    const markdownBatch = batch.filter((file) => /\.(md|markdown)$/i.test(file.name));
    if (markdownBatch.length) {
      if (batch.some((file) => /\.(rtboard|json|html)$/i.test(file.name))) {
        toast("Drop board files and Markdown files separately.");
        return;
      }
      const boardId = current.current.id;
      try {
        const sources = await Promise.all(markdownBatch.map(readMarkdown));
        if (current.current.id !== boardId) throw new Error("The board changed. Drop the Markdown files again.");
        addMarkdown(sources, at);
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not import Markdown.");
        return;
      }
    }
    const imported: Item[] = [];
    for (const [index, file] of batch.entries()) {
      if (/\.(md|markdown)$/i.test(file.name)) continue;
      if (/\.(rtboard|json|html)$/i.test(file.name)) {
        await loadFile(file);
        continue;
      }
      if (
        !/^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp3|wav|ogg|x-m4a|mp4))$/.test(
          file.type,
        )
      ) {
        toast("Supported: images, MP4/WebM video, audio, Markdown, and board files.");
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        toast("Choose media smaller than 40 MB.");
        continue;
      }
      try {
        const src = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result as string);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        const kind = file.type.startsWith("image")
          ? "image"
          : file.type.startsWith("video")
            ? "video"
            : "audio";
        let w = kind === "audio" ? 360 : 480,
          h = kind === "audio" ? 90 : 270;
        if (kind === "image") {
          const size = await new Promise<{ w: number; h: number }>(
            (resolve, reject) => {
              const img = new Image();
              img.onload = () =>
                resolve({
                  w: Math.min(600, img.naturalWidth),
                  h:
                    (Math.min(600, img.naturalWidth) * img.naturalHeight) /
                    img.naturalWidth,
                });
              img.onerror = reject;
              img.src = src;
            },
          );
          w = size.w;
          h = size.h;
        }
        imported.push({
          id: uid(),
          kind,
          x: at.x + index * 30,
          y: at.y + index * 30,
          w,
          h,
          text: file.name,
          src,
        });
      } catch {
        toast("Could not open " + file.name);
      }
    }
    if (imported.length) insert(imported);
  };
  const copyShare = async () => {
    setMenu(false);
    try {
      const packed = await packageBoard(board),
        hash = await encodeShare(packed);
      if (hash.length > 120000) {
        toast(
          "This board is too large for a link. Export shareable HTML instead.",
        );
        return;
      }
      await navigator.clipboard.writeText(
        location.origin + location.pathname + "#board=" + hash,
      );
      toast("Share link copied");
    } catch {
      toast("Could not copy a link. Use Export shareable HTML instead.");
    }
  };
  useEffect(() => {
    if (shareLoaded.current) return;
    shareLoaded.current = true;
    const hash = location.hash;
    if (!hash.startsWith("#board=")) return;
    void decodeShare(hash.slice(7))
      .then((b) => {
        setWorkspace((w) => ({ boards: [...w.boards, b], active: b.id }));
        setGallery(false);
        toast("Shared board opened as an editable copy");
        window.history.replaceState(
          null,
          "",
          location.pathname + location.search,
        );
      })
      .catch(() => toast("This share link could not be opened."));
  }, [toast]);
  const setupBackup = async () => {
    setMenu(false);
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: () => Promise<BackupDirectory>;
        }
      ).showDirectoryPicker;
      if (!picker) {
        toast(
          "Folder backups require a browser with File System Access support. You can still save board files.",
        );
        return;
      }
      backupDir.current = await picker.call(window);
      setBackup(true);
      await writeBackup();
      toast("Auto-backup enabled. A copy is saved every 10 minutes.");
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        toast("Could not set up the backup folder.");
    }
  };
  const writeBackup = async () => {
    if (!backupDir.current) return;
    const b = await packageBoard(current.current);
    const file = await backupDir.current.getFileHandle(
      b.name.replace(/[^\w .-]/g, "_") + ".rtboard",
      { create: true },
    );
    const writable = await file.createWritable();
    await writable.write(JSON.stringify(b));
    await writable.close();
  };
  useEffect(() => {
    if (!backup) return;
    const timer = setInterval(() => {
      void writeBackup().catch(() =>
        toast("Auto-backup failed. Choose your backup folder again."),
      );
    }, 600000);
    return () => clearInterval(timer);
  }, [backup]);
  const begin = (
    kind: Gesture["kind"],
    e: PE,
    ids = selected,
    from?: string,
  ) => {
    const p = point(e.clientX, e.clientY);
    const g: Gesture = {
      kind,
      start: p,
      last: p,
      before: board,
      ids: kind === "drag" ? frameContents(board.items, ids) : ids,
      origin: { x: e.clientX, y: e.clientY },
      points: [[p.x, p.y]],
      from,
      selection: e.shiftKey ? selected : [],
    };
    gesture.current = g;
    canvas.current?.setPointerCapture?.(e.pointerId);
    setPreview(g);
  };
  const cancelGesture = () => {
    minimapDrag.current = null;
    minimapRejectedPointers.current.clear();
    const g = gesture.current;
    if (g && ["drag", "resize"].includes(g.kind)) {
      change(g.undoBefore || g.before, false);
      if (g.undoBefore) setSelected([]);
    }
    gesture.current = null;
    setPreview(null);
  };
  const down = (e: PE) => {
    if (presenting) return;
    const pan = tool === "hand" || space || e.button === 1;
    if (
      (e.target as HTMLElement)?.closest?.("[data-ui]") ||
      (!pan && (e.target as HTMLElement)?.closest?.("button,input,textarea,a,iframe,video,audio"))
    )
      return;
    if (e.button !== 0 && e.button !== 1) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()],
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      pinch.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        zoom,
        offset,
        world: point(mid.x, mid.y),
      };
      cancelGesture();
      return;
    }
    setMenu(false);
    setContext(null);
    setEditing(null);
    setInteracting(null);
    if (pan) {
      e.preventDefault();
      setSnapTarget(null);
      begin("pan", e);
      return;
    }
    if (tool === "text") {
      addText(point(e.clientX, e.clientY));
      return;
    }
    if (tool === "shape") {
      begin("shape", e);
      return;
    }
    if (tool === "draw") {
      begin("draw", e);
      return;
    }
    if (tool === "connect") {
      const source = snapConnection(board.items, point(e.clientX, e.clientY), 18 / zoom);
      if (connecting && source && source.id !== connecting) {
        change({ ...board, connections: [...board.connections, { id: uid(), from: connecting, to: source.id, route, arrowheads }] });
        setConnecting(null);
        setSnapTarget(null);
        finishTool();
      } else {
        setConnecting(source?.id || null);
        begin("connect", e, [], source?.id);
      }
      return;
    }
    if ((e.target as HTMLElement)?.closest?.(".board-item")) return;
    setSelected(e.shiftKey ? selected : []);
    setSelectedConnection(null);
    begin("marquee", e);
  };
  const itemDown = (e: PE, i: Item) => {
    if (presenting) return;
    if (
      (e.target as HTMLElement)?.closest?.(
        "button,textarea,a,iframe,video,audio",
      )
    )
      return;
    if (e.button !== 0 && e.button !== 1) return;
    if (space || e.button === 1) {
      e.stopPropagation();
      begin("pan", e);
      return;
    }
    if (tool === "connect" && i.kind === "drawing" && i.arrow) {
      e.stopPropagation();
      down(e as PE<HTMLDivElement>);
      return;
    }
    if (tool === "connect") {
      e.stopPropagation();
      if (connecting && connecting !== i.id) {
        change({
          ...board,
          connections: [
            ...board.connections,
            { id: uid(), from: connecting, to: i.id, route, arrowheads },
          ],
        });
        setConnecting(null);
        setSnapTarget(null);
        finishTool();
        return;
      }
      setConnecting(i.id);
      begin("connect", e, [i.id], i.id);
      return;
    }
    if (tool !== "select") return;
    setInteracting(null);
    setSelectedConnection(null);
    e.stopPropagation();
    setEditing(null);
    setContext(null);
    const ids = e.shiftKey
      ? selected.includes(i.id)
        ? selected.filter((id) => id !== i.id)
        : [...selected, i.id]
      : selected.includes(i.id)
        ? selected
        : [i.id];
    setSelected(ids);
    begin("drag", e, ids);
    gesture.current!.duplicate = e.altKey;
  };
  const move = (e: PE) => {
    lastPointer.current = point(e.clientX, e.clientY);
    if ((tool === "connect" && !space && gesture.current?.kind !== "pan") || gesture.current?.kind === "connect") {
      setSnapTarget(snapConnection(board.items, lastPointer.current, 18 / zoom,
        gesture.current?.from || connecting || undefined)?.id || null);
    }
    if (pointers.current.has(e.pointerId))
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()],
        r = canvas.current!.getBoundingClientRect(),
        p = pinch.current,
        z = Math.max(
          0.1,
          Math.min(5, (p.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / p.distance),
        );
      setZoom(z);
      setOffset({
        x: (a.x + b.x) / 2 - r.left - p.world.x * z,
        y: (a.y + b.y) / 2 - r.top - p.world.y * z,
      });
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const p = point(e.clientX, e.clientY);
    if (g.kind === "pan") {
      const dx = e.clientX - g.origin.x, dy = e.clientY - g.origin.y;
      setOffset((o) => ({
        x: o.x + dx,
        y: o.y + dy,
      }));
      g.origin = { x: e.clientX, y: e.clientY };
      return;
    }
    if (g.kind === "shape" && e.shiftKey) {
      const size = Math.max(Math.abs(p.x - g.start.x), Math.abs(p.y - g.start.y));
      p.x = g.start.x + (p.x < g.start.x ? -size : size);
      p.y = g.start.y + (p.y < g.start.y ? -size : size);
    }
    g.last = p;
    if (g.kind === "drag") {
      let dx = (e.clientX - g.origin.x) / zoom,
        dy = (e.clientY - g.origin.y) / zoom;
      const pastThreshold = Math.hypot(dx, dy) > 3 / zoom;
      if (g.duplicate && !g.undoBefore) {
        if (!pastThreshold) return;
        const result = duplicateItems(g.before, g.ids, 0);
        g.undoBefore = g.before;
        g.before = result.board;
        g.ids = result.ids;
        setSelected(result.ids);
      }
      if (e.shiftKey) {
        if (!g.axis && pastThreshold) g.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        if (g.axis === "x") dy = 0;
        else if (g.axis === "y") dx = 0;
      } else g.axis = undefined;
      const snapped = snapDragPosition(g.before.items, g.ids, dx, dy, {
        threshold: SNAP_THRESHOLD / zoom,
        grid: snapGrid,
        guides: snapGuides,
        snapX: g.axis !== "y",
        snapY: g.axis !== "x",
      });
      dx = snapped.dx;
      dy = snapped.dy;
      g.guides = snapped.guides;
      // Snapping can move the item further than the raw pointer travelled;
      // record the snapped endpoint so `up` counts the gesture as moved and
      // the change enters history even below the raw-pointer threshold.
      g.last = { x: g.start.x + dx, y: g.start.y + dy };
      change(
        {
          ...g.before,
          items: g.before.items.map((i) =>
            g.ids.includes(i.id) ? { ...i, x: i.x + dx, y: i.y + dy } : i,
          ),
        },
        false,
      );
    }
    if (g.kind === "resize") {
      const original = g.before.items.find((i) => i.id === g.ids[0])!;
      const w = Math.max(30, original.w + (e.clientX - g.origin.x) / zoom),
        h = e.shiftKey
          ? (w * original.h) / original.w
          : Math.max(24, original.h + (e.clientY - g.origin.y) / zoom);
      patch(original.id, {
        w,
        h,
        ...(original.points
          ? {
              points: original.points.map((p) => [
                (p[0] * w) / original.w,
                (p[1] * h) / original.h,
              ]),
            }
          : {}),
      });
    }
    if (g.kind === "draw") {
      g.points.push([p.x, p.y]);
    }
    if (g.kind === "marquee") {
      const x = Math.min(g.start.x, p.x),
        y = Math.min(g.start.y, p.y),
        w = Math.abs(p.x - g.start.x),
        h = Math.abs(p.y - g.start.y);
      setSelected([
        ...new Set([
          ...(g.selection || []),
          ...board.items
            .filter(
              (i) =>
                i.x < x + w && i.x + i.w > x && i.y < y + h && i.y + i.h > y,
            )
            .map((i) => i.id),
        ]),
      ]);
    }
    setPreview({ ...g });
  };
  const up = (e: PE) => {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      return;
    }
    const g = gesture.current;
    gesture.current = null;
    setPreview(null);
    if (!g) return;
    if (g.kind === "connect") g.last = point(e.clientX, e.clientY);
    const dx = g.last.x - g.start.x,
      dy = g.last.y - g.start.y,
      moved = Math.hypot(dx, dy) > 3 / zoom;
    if ((g.kind === "drag" || g.kind === "resize") && (moved || g.undoBefore)) {
      setHistory((h) => [...h.slice(-79), g.undoBefore || g.before]);
      setFuture([]);
    }
    if (g.kind === "shape") {
      const at = {
          x: Math.min(g.start.x, g.last.x),
          y: Math.min(g.start.y, g.last.y),
        },
        i: Item = {
          id: uid(),
          kind: shape === "note" ? "note" : "shape",
          ...at,
          w: moved ? Math.max(30, Math.abs(dx)) : 240,
          h: moved ? Math.max(30, Math.abs(dy)) : 180,
          text: "",
          shape: shape === "ellipse" ? "ellipse" : "rectangle",
          color: shape === "note" && fill === "transparent" ? colors[0] : fill,
          stroke: shape === "note" ? "transparent" : stroke,
          strokeWidth: weight,
          fontSize: 20,
        };
      insert([i]);
      if (shape === "note") setEditing(i.id);
    }
    if (g.kind === "draw" && g.points.length > 2) {
      const x = Math.min(...g.points.map((p) => p[0])) - 4,
        y = Math.min(...g.points.map((p) => p[1])) - 4;
      insert([
        {
          id: uid(),
          kind: "drawing",
          x,
          y,
          w: Math.max(10, Math.max(...g.points.map((p) => p[0])) - x + 4),
          h: Math.max(10, Math.max(...g.points.map((p) => p[1])) - y + 4),
          text: "",
          stroke,
          strokeWidth: weight,
          points: g.points.map((p) => [p[0] - x, p[1] - y]),
        },
      ]);
    }
    if (g.kind === "connect" && (moved || g.connectionId || g.arrowId)) {
      const to = snapConnection(board.items, point(e.clientX, e.clientY), 18 / zoom, g.from);
      if (g.arrowId) {
        const release = point(e.clientX, e.clientY);
        change({ ...board, items: board.items.map((i) => {
          if (i.id !== g.arrowId) return i;
          const ends = arrowEndpoints(i);
          if (g.endpoint === "from") ends.a = release;
          else ends.b = release;
          return positionArrow({ ...i, bindingsInitialized: true,
            [g.endpoint === "from" ? "startBinding" : "endBinding"]: to?.id }, ends.a, ends.b);
        }) });
        setSnapTarget(null);
        return;
      }
      if (g.connectionId) {
        if (to) change({ ...board, connections: board.connections.map((c) =>
          c.id === g.connectionId ? { ...c, [g.endpoint!]: to.id } : c) });
        setSnapTarget(null);
        return;
      }
      if (g.from && to && to.id !== g.from) {
        change({
          ...board,
          connections: [
            ...board.connections,
            { id: uid(), from: g.from, to: to.id, route, arrowheads },
          ],
        });
      } else {
        const x = Math.min(g.start.x, g.last.x) - 5,
          y = Math.min(g.start.y, g.last.y) - 5;
        insert([
          {
            id: uid(),
            kind: "drawing",
            x,
            y,
            w: Math.abs(dx) + 10,
            h: Math.abs(dy) + 10,
            text: "",
            stroke,
            strokeWidth: weight,
            arrow: true,
            route,
            arrowheads,
            startBinding: g.from,
            endBinding: to?.id,
            bindingsInitialized: true,
            points: [
              [g.start.x - x, g.start.y - y],
              [g.last.x - x, g.last.y - y],
            ],
          },
        ]);
      }
      setConnecting(null);
      setSnapTarget(null);
      finishTool();
    }
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el || gallery) return;
    const wheel = (e: WheelEvent) => {
      if (presentationActive.current) { e.preventDefault(); return; }
      if (
        (e.target as HTMLElement)?.closest?.(
          "textarea,iframe,video,audio,[data-ui]",
        )
      )
        return;
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) {
        const r = el.getBoundingClientRect();
        zoomAt(
          camera.current.zoom * Math.exp(-e.deltaY * 0.008),
          e.clientX - r.left,
          e.clientY - r.top,
        );
      } else setOffset((o) => ({ x: o.x - (e.shiftKey ? e.deltaY : e.deltaX), y: o.y - (e.shiftKey ? e.deltaX : e.deltaY) }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [gallery]);
  // Track the canvas size in state so the minimap viewport rectangle stays
  // correct after a resize instead of reading the DOM during render.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height)
        setCanvasSize((s) =>
          s.width === r.width && s.height === r.height ? s : { width: r.width, height: r.height },
        );
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [gallery]);
  // A minimap drag keeps recentering even when pointermove/up target the
  // canvas (or anywhere else) instead of the minimap element itself.
  useEffect(() => {
    const moveMinimap = (e: PointerEvent) => {
      const drag = minimapDrag.current;
      if (drag && e.pointerId === drag.pointerId)
        centerOnMinimapPoint(e.clientX, e.clientY, drag.layout);
    };
    const endMinimap = (e: PointerEvent) => {
      if (minimapDrag.current?.pointerId === e.pointerId) minimapDrag.current = null;
      if (minimapRejectedPointers.current.has(e.pointerId))
        forgetRejectedMinimapPointer(e.pointerId, e.type === "pointerup" ? 500 : 0);
    };
    window.addEventListener("pointermove", moveMinimap);
    window.addEventListener("pointerup", endMinimap);
    window.addEventListener("pointercancel", endMinimap);
    return () => {
      window.removeEventListener("pointermove", moveMinimap);
      window.removeEventListener("pointerup", endMinimap);
      window.removeEventListener("pointercancel", endMinimap);
    };
    // centerOnMinimapPoint/forgetRejectedMinimapPointer only read refs, so the mount-time closure stays valid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const closeReconnect = () => {
    setModal(null);
    setReconnectDraft(null);
    requestAnimationFrame(() => reconnectHandle.current?.focus());
  };
  const commitReconnect = () => {
    if (!reconnectDraft) return;
    const { id, arrow, endpoint, target } = reconnectDraft;
    if (arrow) {
      change({ ...board, items: board.items.map((i) => i.id === id ? {
        ...i, bindingsInitialized: true,
        [endpoint === "from" ? "startBinding" : "endBinding"]: target || undefined,
      } : i) });
    } else if (target) {
      change({ ...board, connections: board.connections.map((c) => c.id === id ? { ...c, [endpoint]: target } : c) });
    }
    closeReconnect();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (presenting) {
        if (e.key === "Escape") { e.preventDefault(); exitPresentation(); }
        else if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) {
          e.preventDefault(); setSlideIndex((i) => Math.min(frames.length - 1, (i ?? 0) + 1));
        } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) {
          e.preventDefault(); setSlideIndex((i) => Math.max(0, (i ?? 0) - 1));
        } else if (e.key === "Home" || e.key === "End") {
          e.preventDefault(); setSlideIndex(e.key === "Home" ? 0 : frames.length - 1);
        }
        return;
      }
      // The command palette owns Ctrl/Cmd+K everywhere (including inputs
      // and the board library) and toggles closed when pressed again.
      // It sits above the input/modal guard below on purpose: typing in a
      // text box is exactly where a palette shortcut is most useful.
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        (e.key.toLowerCase() === "k" || e.code === "KeyK")
      ) {
        e.preventDefault();
        if (!e.repeat) {
          if (paletteOpen) setPaletteOpen(false);
          else openPalette();
        }
        return;
      }
      if (e.key === "Escape") {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          return;
        }
        if (modal === "crop") {
          e.preventDefault();
          setModal(null);
          return;
        }
        if (modal === "reconnect") {
          e.preventDefault();
          closeReconnect();
          return;
        }
        cancelGesture();
        setModal(null);
        setMenu(false);
        setSearchOpen(false);
        setSearch("");
        setEditing(null);
        setSelected([]);
        setConnecting(null);
        setContext(null);
        chooseTool("select");
        return;
      }
      if (
        (e.target as HTMLElement)?.closest?.(
          "input,textarea,select,[contenteditable]",
        ) ||
        modal
      )
        return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === "Space" && !gallery) {
        e.preventDefault();
        setSpace(true);
        return;
      }
      if (gallery) return;
      // Print stays below the input/modal guard above, so Ctrl/Cmd+P
      // inside an editor or dialog keeps its native behavior instead
      // of closing the UI and starting a handout.
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        startPrint();
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        newBoard();
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedConnection(null);
        setSelected(board.items.map((i) => i.id));
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (mod && e.key === "d") {
        e.preventDefault();
        duplicate();
      } else if (mod && e.key === "f") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (mod && e.key === "s") {
        e.preventDefault();
        void save("json");
      } else if (mod && e.key === "0") {
        e.preventDefault();
        reset();
      } else if (mod && e.key === "1") {
        e.preventDefault();
        fit();
      } else if (mod && e.key === "c" && selected.length) {
        const ids = new Set(frameContents(board.items, selected));
        clipboard.current = board.items.filter((i) => ids.has(i.id));
      } else if (["Delete", "Backspace"].includes(e.key) && selectedConnection) {
        e.preventDefault();
        change({ ...board, connections: board.connections.filter((c) => c.id !== selectedConnection) });
        setSelectedConnection(null);
      } else if (["Delete", "Backspace"].includes(e.key) && selected.length) {
        e.preventDefault();
        remove();
      } else if (
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
        selected.length
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const movedIds = new Set(frameContents(board.items, selected));
        change({
          ...board,
          items: board.items.map((i) =>
            movedIds.has(i.id)
              ? {
                  ...i,
                  x:
                    i.x +
                    (e.key === "ArrowRight"
                      ? step
                      : e.key === "ArrowLeft"
                        ? -step
                        : 0),
                  y:
                    i.y +
                    (e.key === "ArrowDown"
                      ? step
                      : e.key === "ArrowUp"
                        ? -step
                        : 0),
                }
              : i,
          ),
        });
      } else if (!mod) {
        if (!e.altKey && !e.isComposing && ["t", "8"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          if (!e.repeat) {
            chooseTool("select");
            addText(lastPointer.current || center());
          }
          return;
        }
        const tools: Record<string, Tool> = {
          v: "select",
          h: "hand",
          p: "draw",
          x: "draw",
          a: "connect",
          "1": "select",
          "2": "shape",
          "5": "connect",
          "7": "draw",
          c: "connect",
          s: "shape",
        };
        if (tools[e.key.toLowerCase()]) chooseTool(tools[e.key.toLowerCase()]);
        if (["r", "o", "2", "4"].includes(e.key.toLowerCase())) {
          setShape(["o", "4"].includes(e.key.toLowerCase()) ? "ellipse" : "rectangle");
          chooseTool("shape");
        }
        if (e.key === "?") setModal("help");
        if (e.key === "n") {
          setShape("note");
          chooseTool("shape");
        }
        if (e.key === "+" || e.key === "=") zoomAt(zoom * 1.2);
        if (e.key === "-") zoomAt(zoom / 1.2);
      }
    };
    const release = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpace(false);
    };
    const blur = () => {
      setSpace(false);
      pointers.current.clear();
      pinch.current = null;
      cancelGesture();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
    };
  });
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      if (
        presenting ||
        gallery ||
        modal ||
        !selected.length ||
        (e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable]")
      )
        return;
      e.preventDefault();
      const ids = new Set(frameContents(board.items, selected));
      const items = board.items.filter((i) => ids.has(i.id));
      const connections = board.connections.filter(
        (c) => ids.has(c.from) && ids.has(c.to),
      );
      e.clipboardData?.setData(
        "application/x-rtboard",
        JSON.stringify({ name: "Clipboard", items, connections }),
      );
      e.clipboardData?.setData(
        "text/plain",
        items.map((i) => i.text).join("\n"),
      );
      clipboard.current = items;
      toast("Selection copied");
    };
    const paste = (e: ClipboardEvent) => {
      if (
        presenting ||
        gallery ||
        modal ||
        (e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable]")
      )
        return;
      const custom = e.clipboardData?.getData("application/x-rtboard");
      if (custom) {
        e.preventDefault();
        try {
          const copied = parseBoardFile(custom);
          const duplicated = duplicateItems(
            copied,
            copied.items.map((i) => i.id),
          );
          change({
            ...board,
            items: [
              ...board.items,
              ...duplicated.board.items.filter((i) =>
                duplicated.ids.includes(i.id),
              ),
            ],
            connections: [
              ...board.connections,
              ...duplicated.board.connections.filter(
                (c) =>
                  duplicated.ids.includes(c.from) &&
                  duplicated.ids.includes(c.to),
              ),
            ],
          });
          setSelected(duplicated.ids);
        } catch {
          toast("The clipboard does not contain valid board items.");
        }
        return;
      }
      if (e.clipboardData?.files.length) {
        e.preventDefault();
        void readFiles(e.clipboardData.files);
        return;
      }
      const text = e.clipboardData?.getData("text/plain");
      if (text) {
        e.preventDefault();
        if (
          text
            .trim()
            .split(/\s+/)
            .every((t) => safeUrl(t))
        )
          importLinks(text);
        else {
          const at = center();
          insert([
            {
              id: uid(),
              kind: "text",
              ...at,
              w: 360,
              h: 180,
              text,
              fontSize: 24,
            },
          ]);
        }
      } else if (clipboard.current.length) {
        e.preventDefault();
        insert(
          clipboard.current.map((i) => ({
            ...i,
            id: uid(),
            x: i.x + 24,
            y: i.y + 24,
          })),
        );
      }
    };
    window.addEventListener("copy", copy);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("paste", paste);
    };
  });
  useEffect(() => {
    if (!modal) return;
    const dialog = document.querySelector<HTMLElement>("[role=dialog]"),
      previous = document.activeElement as HTMLElement,
      els = () =>
        Array.from(
          dialog?.querySelectorAll<HTMLElement>(
            'button:not(:disabled):not([hidden]),input:not(:disabled):not([type="hidden"]),textarea:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]',
          ) || [],
        );
    (dialog?.querySelector<HTMLElement>("input,textarea") || els()[0])?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = els(),
        index = list.indexOf(document.activeElement as HTMLElement);
      if (!list.length) return;
      if (index === -1) {
        e.preventDefault();
        (e.shiftKey ? list.at(-1) : list[0])?.focus();
      } else if (e.shiftKey && index === 0) {
        e.preventDefault();
        list.at(-1)?.focus();
      } else if (!e.shiftKey && index === list.length - 1) {
        e.preventDefault();
        list[0]?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      previous?.focus();
    };
  }, [modal]);
  const results = board.items.filter((i) =>
    i.text.toLowerCase().includes(search.toLowerCase()),
  );
  const jump = (index: number) => {
    if (!results.length) return;
    const next = (index + results.length) % results.length;
    setSearchIndex(next);
    const i = results[next],
      r = canvas.current!.getBoundingClientRect();
    setSelected([i.id]);
    setOffset({
      x: r.width / 2 - (i.x + i.w / 2) * zoom,
      y: r.height / 2 - (i.y + i.h / 2) * zoom,
    });
  };
  useEffect(() => {
    if (search && searchOpen) jump(0);
  }, [search]);
  const active = board.items.find((i) => i.id === selected[0]);
  const selectedBounds = selected.length > 1 ? bounds(board.items.filter((i) => selected.includes(i.id))) : null;
  const activeConnection = board.connections.find((c) => c.id === selectedConnection);
  const reconnectItem = reconnectDraft?.arrow ? board.items.find((i) => i.id === reconnectDraft.id) : undefined;
  const reconnectConnection = !reconnectDraft?.arrow ? board.connections.find((c) => c.id === reconnectDraft?.id) : undefined;
  const reconnectFixed = reconnectDraft?.endpoint === "from"
    ? reconnectItem?.endBinding || reconnectConnection?.to
    : reconnectItem?.startBinding || reconnectConnection?.from;
  const reconnectTargets = board.items.filter((i) => i.id !== reconnectFixed && !(i.kind === "drawing" && i.arrow));
  const currentRoute = activeConnection ? activeConnection.route || "straight"
    : active?.arrow ? active.route || "straight" : route;
  const currentArrowheads = connectorArrowheads(activeConnection ? activeConnection.arrowheads
    : active?.arrow ? active.arrowheads : arrowheads);
  const previewArrowheads = preview?.connectionId
    ? board.connections.find((c) => c.id === preview.connectionId)?.arrowheads
    : preview?.arrowId ? board.items.find((i) => i.id === preview.arrowId)?.arrowheads : arrowheads;
  const previewRoute = preview?.connectionId
    ? board.connections.find((c) => c.id === preview.connectionId)?.route || "straight"
    : preview?.arrowId ? board.items.find((i) => i.id === preview.arrowId)?.route || "straight" : route;
  const previewSource = board.items.find((i) => i.id === preview?.from);
  const previewTarget = board.items.find((i) => i.id === snapTarget);
  const previewOther: Item | undefined = preview && (previewTarget || {
    id: "preview", kind: "shape", text: "", ...preview.last, w: 1, h: 1,
  }) || undefined;
  const previewFixed: Item | undefined = previewSource || (preview?.fixedPoint ? {
    id: "fixed", kind: "shape", text: "", x: preview.fixedPoint.x - 0.5, y: preview.fixedPoint.y - 0.5, w: 1, h: 1,
  } : undefined);
  const previewPath = previewFixed && previewOther
    ? connectionGeometry(
      preview?.endpoint === "from" ? previewOther : previewFixed,
      preview?.endpoint === "from" ? previewFixed : previewOther,
      previewRoute,
    ).d
    : connectorPath(preview?.start || { x: 0, y: 0 }, preview?.last || { x: 0, y: 0 }, previewRoute).d;
  const textStyle = (i: Item): CSSProperties => ({
    fontFamily: ["text", "note", "shape"].includes(i.kind) ? canvasFont : undefined,
    fontSize: i.fontSize || 20,
    fontWeight: i.bold ? 700 : 400,
    fontStyle: i.italic ? "italic" : "normal",
    textAlign: i.align || "left",
    ...(i.kind === "text" && i.stroke ? { color: i.stroke } : {}),
  });
  const minimapView = minimapLayout(bounds(board.items));
  const minimapVisible = minimapViewportRect(offset, zoom, canvasSize, minimapView);
  const minimapViewport = (() => {
    const left = Math.max(0, minimapVisible.x),
      top = Math.max(0, minimapVisible.y),
      right = Math.min(MINIMAP_WIDTH, minimapVisible.x + minimapVisible.w),
      bottom = Math.min(MINIMAP_HEIGHT, minimapVisible.y + minimapVisible.h);
    if (right > left && bottom > top)
      return { left, top, width: right - left, height: bottom - top, edge: false };
    // The view lies entirely outside the content bounds: keep a small
    // indicator clamped to the nearest edge/corner so the user can still
    // see where they are relative to the board.
    const size = 10;
    return {
      left: Math.min(Math.max(minimapVisible.x, 0), MINIMAP_WIDTH - size),
      top: Math.min(Math.max(minimapVisible.y, 0), MINIMAP_HEIGHT - size),
      width: size,
      height: size,
      edge: true,
    };
  })();
  const minimapPercent = (value: number, total: number) => `${(value / total) * 100}%`;
  const toolButtons = [
    { id: "select", Icon: MousePointer2, label: "Select", key: "V" },
    { id: "hand", Icon: Hand, label: "Hand", key: "H" },
    { id: "text", Icon: Type, label: "Text", key: "T" },
    { id: "draw", Icon: PenLine, label: "Draw", key: "P" },
    { id: "connect", Icon: MoveUpRight, label: "Connector", key: "C" },
    { id: "shape", Icon: Shapes, label: "Shapes", key: "S" },
  ] as const;
  const noBoard = gallery ? "Open a board first" : undefined;
  const paletteCommands: PaletteCommand[] = [
    {
      id: "toggle-theme",
      title: "Toggle theme",
      keywords: `dark light appearance switch to ${dark ? "light" : "dark"} mode`,
      hint: dark ? "Dark" : "Light",
      Icon: dark ? Sun : Moon,
      run: () => setDark((current) => !current),
    },
    {
      id: "toggle-grid",
      title: "Toggle grid",
      keywords: "dot grid dots background canvas hide show",
      hint: showGrid ? "On" : "Off",
      Icon: LayoutGrid,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => setShowGrid((current) => !current),
    },
    {
      id: "snap-to-grid",
      title: "Snap to grid",
      keywords: "snap grid magnet dots move drag align points",
      hint: snapGrid ? "On" : "Off",
      Icon: LayoutGrid,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => setSnapGrid((current) => !current),
    },
    {
      id: "alignment-guides",
      title: "Alignment guides",
      keywords: "smart guides alignment align edges centers snap move drag",
      hint: snapGuides ? "On" : "Off",
      Icon: AlignCenterVertical,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => setSnapGuides((current) => !current),
    },
    {
      id: "fit-to-content",
      title: "Fit to content",
      shortcut: "⌘1",
      keywords: "fit zoom view whole board all items frame",
      Icon: Maximize,
      disabled: gallery,
      disabledReason: noBoard,
      run: fit,
    },
    {
      id: "zoom-in",
      title: "Zoom in",
      shortcut: "+",
      keywords: "zoom in larger magnify scale up",
      Icon: ZoomIn,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => zoomAt(zoom * 1.2),
    },
    {
      id: "zoom-out",
      title: "Zoom out",
      shortcut: "−",
      keywords: "zoom out smaller scale down",
      Icon: ZoomOut,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => zoomAt(zoom / 1.2),
    },
    {
      id: "reset-zoom",
      title: "Reset zoom to 100%",
      shortcut: "⌘0",
      keywords: "100% actual size reset zoom back",
      disabled: gallery,
      disabledReason: noBoard,
      run: reset,
    },
    {
      id: "undo",
      title: "Undo",
      shortcut: "⌘Z",
      keywords: "undo revert history back",
      Icon: Undo2,
      disabled: gallery || !history.length,
      disabledReason: gallery ? noBoard : "Nothing to undo",
      run: undo,
    },
    {
      id: "redo",
      title: "Redo",
      shortcut: "⇧⌘Z",
      keywords: "redo repeat history forward",
      Icon: Redo2,
      disabled: gallery || !future.length,
      disabledReason: gallery ? noBoard : "Nothing to redo",
      run: redo,
    },
    {
      id: "duplicate-selection",
      title: "Duplicate selection",
      shortcut: "⌘D",
      keywords: "duplicate copy clone selection",
      Icon: Copy,
      disabled: gallery || !selected.length,
      disabledReason: gallery ? noBoard : "Select something first",
      run: duplicate,
    },
    {
      id: "delete-selection",
      title: "Delete selection",
      shortcut: "Del",
      keywords: "delete remove trash selection",
      Icon: Trash2,
      disabled: gallery || (!selected.length && !selectedConnection),
      disabledReason: gallery ? noBoard : "Select something first",
      run: () => {
        if (selectedConnection) {
          change({ ...board, connections: board.connections.filter((c) => c.id !== selectedConnection) });
          setSelectedConnection(null);
        } else remove();
      },
    },
    {
      id: "select-all",
      title: "Select all",
      shortcut: "⌘A",
      keywords: "select all everything items",
      disabled: gallery,
      disabledReason: noBoard,
      run: () => {
        setSelectedConnection(null);
        setSelected(board.items.map((i) => i.id));
      },
    },
    {
      id: "find-on-board",
      title: "Find on board",
      shortcut: "⌘F",
      keywords: "find search text items board",
      Icon: Search,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => setSearchOpen(true),
    },
    {
      id: "bring-to-front",
      title: "Bring to front",
      keywords: "bring front layer above top order",
      Icon: ArrowUpToLine,
      disabled: gallery || !selected.length,
      disabledReason: gallery ? noBoard : "Select something first",
      run: () => moveLayer(true),
    },
    {
      id: "send-to-back",
      title: "Send to back",
      keywords: "send back layer below bottom order",
      Icon: ArrowDownToLine,
      disabled: gallery || !selected.length,
      disabledReason: gallery ? noBoard : "Select something first",
      run: () => moveLayer(false),
    },
    {
      id: "crop-image",
      title: "Crop image",
      keywords: "crop image trim picture",
      Icon: Crop,
      disabled: gallery || !(selected.length === 1 && active?.kind === "image" && active.src),
      disabledReason: gallery ? noBoard : "Select an image first",
      run: () => {
        if (active) {
          setCropTarget({ boardId: board.id, item: { ...active } });
          setModal("crop");
        }
      },
    },
    ...toolButtons.map((t) => ({
      id: `tool-${t.id}`,
      title: `${t.label} tool`,
      shortcut: t.key,
      keywords: `${t.label} tool switch mode`,
      Icon: t.Icon,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => chooseTool(t.id),
    })),
    {
      id: "shape-rectangle",
      title: "Rectangle tool",
      shortcut: "R",
      keywords: "rectangle shape box tool",
      Icon: Square,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => { setShape("rectangle"); chooseTool("shape"); },
    },
    {
      id: "shape-ellipse",
      title: "Ellipse tool",
      shortcut: "O",
      keywords: "ellipse circle oval shape tool",
      Icon: Circle,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => { setShape("ellipse"); chooseTool("shape"); },
    },
    {
      id: "add-text",
      title: "Add text",
      keywords: "add text type new label",
      Icon: Type,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => addText(center()),
    },
    {
      id: "add-note",
      title: "Add sticky note",
      keywords: "add sticky note new",
      Icon: StickyNote,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => addNote(center()),
    },
    {
      id: "add-frame",
      title: "Add frame",
      keywords: "add frame slide new page",
      Icon: Frame,
      disabled: gallery,
      disabledReason: noBoard,
      run: addFrame,
    },
    {
      id: "toggle-frames-panel",
      title: "Toggle frames panel",
      keywords: "frames panel slides toggle show hide list",
      hint: framesOpen ? "Open" : "Closed",
      Icon: Frame,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => setFramesOpen((current) => !current),
    },
    {
      id: "present-slides",
      title: "Present slides",
      keywords: "present slideshow play fullscreen frames",
      Icon: Play,
      disabled: gallery || !frames.length,
      disabledReason: gallery ? noBoard : "Add a frame first",
      run: startPresentation,
    },
    {
      id: "print-handout",
      title: "Print / PDF handout",
      shortcut: "⌘P",
      keywords: "print pdf handout export paper",
      Icon: Printer,
      disabled: gallery || !frames.length,
      disabledReason: gallery ? noBoard : "Add a frame first",
      run: startPrint,
    },
    {
      id: "new-board",
      title: "New board",
      shortcut: "⌘N",
      keywords: "new create board blank",
      Icon: FilePlus2,
      run: newBoard,
    },
    {
      id: "open-board-file",
      title: "Open a board file…",
      keywords: "open import rtboard html file load",
      Icon: FolderOpen,
      run: () => imports.current?.click(),
    },
    {
      id: "save-board",
      title: "Save as .rtboard",
      shortcut: "⌘S",
      keywords: "save download export rtboard file",
      Icon: Download,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => void save("json"),
    },
    {
      id: "copy-share-link",
      title: "Copy share link",
      keywords: "share link copy url send",
      Icon: Share2,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => void copyShare(),
    },
    {
      id: "export-html",
      title: "Export shareable HTML",
      keywords: "export shareable html share file download",
      Icon: Upload,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => void save("html"),
    },
    {
      id: "export-png",
      title: "Export as PNG",
      keywords: "export png image picture download",
      Icon: Download,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => void save("png"),
    },
    {
      id: "add-media",
      title: "Add images, video, or audio…",
      keywords: "add media image video audio upload import file",
      Icon: ImagePlus,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => files.current?.click(),
    },
    {
      id: "add-link",
      title: "Add a link…",
      keywords: "add link url embed import",
      Icon: Link2,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => { setLinks(""); setLinkTitle(""); setModal("link"); },
    },
    {
      id: "import-links",
      title: "Import links…",
      keywords: "import links batch paste urls many",
      Icon: Link2,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => { setLinks(""); setModal("links"); },
    },
    {
      id: "import-markdown",
      title: "Import Markdown…",
      keywords: "import markdown md notes headings list",
      Icon: FilePlus2,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => { setMarkdown(""); setMarkdownError(""); setModal("markdown"); },
    },
    {
      id: "auto-backup",
      title: backup ? "Change auto-backup folder…" : "Set up auto-backup folder…",
      keywords: "backup folder auto save every 10 minutes",
      Icon: Layers,
      disabled: gallery,
      disabledReason: noBoard,
      run: () => void setupBackup(),
    },
    {
      id: "board-library",
      title: "Go to board library",
      keywords: "all boards library gallery home back",
      Icon: Layers,
      disabled: gallery,
      disabledReason: "Already in the library",
      run: () => { setGallery(true); setEditing(null); setMenu(false); },
    },
    {
      id: "keyboard-shortcuts",
      title: "Keyboard shortcuts",
      shortcut: "?",
      keywords: "keyboard shortcuts help keys hotkeys",
      Icon: Keyboard,
      run: () => setModal("help"),
    },
    ...workspace.boards
      .filter((b) => gallery || b.id !== workspace.active)
      .map((b) => ({
        id: `open-board-${b.id}`,
        title: `Open board: ${b.name}`,
        keywords: "open switch go to board",
        hint: `${b.items.length} item${b.items.length === 1 ? "" : "s"}`,
        Icon: FolderOpen,
        run: () => openBoard(b.id),
      })),
  ];
  const effectiveTool = tool === "hand" || space || preview?.kind === "pan" ? "hand" : tool;
  return (
    <div className={`app${printingHandout ? " printing-handout" : ""}`}>
      <header className="topbar" inert={presenting}>
        <button
          className="wordmark"
          title="All boards"
          onClick={() => {
            setGallery(true);
            setEditing(null);
            setMenu(false);
          }}
        >
          rtboard
        </button>
        {!gallery && (
          <>
            <span className="header-divider" />
            <input
              key={`${board.id}:${board.name}`}
              className="board-name"
              aria-label="Board name"
              defaultValue={board.name}
              maxLength={120}
              onBlur={(e) => {
                const name = e.target.value.trim() || "Untitled board";
                e.target.value = name;
                if (name !== board.name) change({ ...board, name });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </>
        )}
        <div className="header-actions">
          {!gallery && (
            <>
              <span
                className={`save-status ${!tabConflict && saved === "Not saved" ? "error" : ""}`}
                role="status"
              >
                {tabConflict ? "Paused" : saved}
                {backup ? " · Backed up" : ""}
              </span>
              <button
                className="header-button"
                title="Keyboard shortcuts (?)"
                aria-label="Keyboard shortcuts"
                onClick={() => setModal("help")}
              >
                ?
              </button>
            </>
          )}
          <button
            className="header-button palette-button"
            aria-label="Command palette"
            title="Command palette (Ctrl+K)"
            aria-keyshortcuts="Control+K"
            onClick={openPalette}
          >
            <Command size={15} />
            <span>Commands</span>
          </button>
          <button
            className="header-button theme-toggle"
            aria-label={`Switch to ${dark ? "light" : "dark"} mode`}
            title={`${dark ? "Light" : "Dark"} mode`}
            onClick={() => setDark((current) => !current)}
          >
            {dark ? <Sun size={16} /> : <Moon size={16} />}
            <span>{dark ? "Light mode" : "Dark mode"}</span>
          </button>
          {gallery ? (
            <button className="file-button" onClick={newBoard}>
              <Plus size={14} /> New board
            </button>
          ) : (
            <button
              className="file-button"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              File
            </button>
          )}
        </div>
      </header>
      {tabConflict && (
        <div className="tab-conflict" role="alert">
          <p>
            <strong>Changed in another tab.</strong> Autosave is paused in
            this tab so neither version overwrites the other silently.
            Reload to use the other tab's version, or keep your changes to
            save over it.
          </p>
          <div className="tab-conflict-actions">
            <button
              className="secondary"
              onClick={() => void reloadFromOtherTab()}
            >
              Reload latest version
            </button>
            <button className="primary" onClick={keepMyChanges}>
              Keep my changes
            </button>
          </div>
        </div>
      )}
      {gallery ? (
        <main className="gallery">
          {workspace.boards.length === 0 ? (
            <div className="gallery-empty">
              <h1>No boards yet</h1>
              <button className="primary" onClick={newBoard}>
                Create your first board
              </button>
              <button
                className="text-button"
                onClick={() => imports.current?.click()}
              >
                Open a board file
              </button>
            </div>
          ) : (
            <>
              <div className="gallery-title">
                <h1>Your boards</h1>
                <button
                  onClick={() => imports.current?.click()}
                  className="secondary"
                >
                  <FolderOpen size={15} /> Open board
                </button>
              </div>
              {recentBoards.length > 0 && (
                <section className="recent-boards" aria-label="Recent boards">
                  <h2>Recent</h2>
                  <div className="recent-list">
                    {recentBoards.map((b) => (
                      <button key={b.id} className="recent-item" onClick={() => openBoard(b.id)}>
                        <span className="recent-name">{b.name}</span>
                        <small>
                          {b.items.length} items ·{" "}
                          {new Date(b.updated).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })}
                        </small>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <div className="boards-grid">
                {workspace.boards.map((b) => (
                  <article key={b.id} className="board-tile">
                    <button
                      className="board-preview"
                      aria-label={`Open ${b.name}`}
                      onClick={() => openBoard(b.id)}
                    >
                      {b.items.length ? (
                        <div
                          className="thumbnail-world"
                          style={{
                            transform: `scale(${Math.min(280 / (bounds(b.items).w + 60), 145 / (bounds(b.items).h + 40))}) translate(${-bounds(b.items).x + 20}px,${-bounds(b.items).y + 20}px)`,
                          }}
                        >
                          {b.items.slice(0, 40).map((i) => (
                            <div
                              key={i.id}
                              style={{
                                position: "absolute",
                                left: i.x,
                                top: i.y,
                                width: i.w,
                                height: i.h,
                                background:
                                  i.kind === "note" ? i.color : undefined,
                                border:
                                  i.kind === "shape"
                                    ? `2px solid ${i.stroke || "#888"}`
                                    : undefined,
                                borderRadius: i.shape === "ellipse" ? "50%" : 0,
                                overflow: "hidden",
                                fontSize: i.fontSize || 20,
                                padding: i.kind === "note" ? 20 : 0,
                              }}
                            >
                              {i.kind === "image" ? (
                                <img src={i.src} alt="" />
                              ) : i.kind === "link" ? (
                                <div className="thumb-link">
                                  <Link2 size={28} />
                                  {i.text}
                                </div>
                              ) : (
                                i.text
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="empty-thumbnail">Empty board</span>
                      )}
                    </button>
                    <div className="board-tile-info">
                      <button onClick={() => openBoard(b.id)}>{b.name}</button>
                      <button
                        className="icon-button"
                        aria-label={`Delete ${b.name}`}
                        onClick={() => {
                          setDeleteId(b.id);
                          setModal("delete");
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <small>
                      {b.items.length} items ·{" "}
                      {new Date(b.updated).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </small>
                  </article>
                ))}
              </div>
            </>
          )}
        </main>
      ) : (
        <main
          ref={canvas}
          className={`canvas${showGrid ? "" : " no-grid"} ${presenting ? "presenting" : ""} tool-${tool} ${effectiveTool === "hand" ? "panning" : ""} ${preview?.kind === "pan" ? "is-panning" : ""} ${preview?.kind === "drag" ? "is-dragging" : ""}`}
          onPointerDownCapture={(e) => {
            if (presenting && !(e.target as HTMLElement)?.closest?.("[data-ui]")) { e.stopPropagation(); return; }
            if ((e.button !== 0 && e.button !== 1) ||
                (e.target as HTMLElement)?.closest?.("[data-ui]")) return;
            if (tool === "hand" || space || e.button === 1) {
              // Capture panning before item, link, media, or endpoint handlers.
              e.stopPropagation();
              down(e);
            }
          }}
          onPointerDown={down}
          onAuxClickCapture={(e) => {
            if (e.button === 1 && !(e.target as HTMLElement)?.closest?.("[data-ui]")) e.preventDefault();
          }}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId);
            pinch.current = null;
            cancelGesture();
          }}
          onDoubleClick={(e) => {
            if (presenting) return;
            if (
              tool === "select" && !space &&
              !(e.target as HTMLElement)?.closest?.(".board-item,[data-ui]")
            )
              addNote(point(e.clientX, e.clientY));
          }}
          onContextMenu={(e) => {
            if (presenting) { e.preventDefault(); return; }
            if ((e.target as HTMLElement)?.closest?.("textarea,input,iframe"))
              return;
            e.preventDefault();
            setContext({
              x: Math.min(e.clientX, innerWidth - 220),
              y: Math.min(e.clientY, innerHeight - 360),
            });
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (presenting) return;
            const at = point(e.clientX, e.clientY);
            if (e.dataTransfer.files.length)
              void readFiles(e.dataTransfer.files, at);
            else {
              const text =
                e.dataTransfer.getData("text/uri-list") ||
                e.dataTransfer.getData("text/plain");
              if (safeUrl(text)) insert([linkItem(text, at)]);
            }
          }}
          style={{
            backgroundPosition: `${offset.x}px ${offset.y}px`,
            backgroundSize: `${Math.max(14, GRID_SIZE * zoom)}px ${Math.max(14, GRID_SIZE * zoom)}px`,
          }}
        >
          <div
            className="world"
            style={{
              transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom})`,
              ...(slide ? { clipPath: `polygon(${slide.x}px ${slide.y}px, ${slide.x + slide.w}px ${slide.y}px, ${slide.x + slide.w}px ${slide.y + slide.h}px, ${slide.x}px ${slide.y + slide.h}px)` } : {}),
            }}
          >
            <svg className="connections">
              <defs>
                <marker
                  id="arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="context-stroke" strokeOpacity="1" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </marker>
              </defs>
              {board.connections.map((c) => {
                const a = board.items.find((i) => i.id === c.from),
                  b = board.items.find((i) => i.id === c.to);
                if (!a || !b) return null;
                const p = connectionGeometry(a, b, c.route);
                return (
                  <g
                    key={c.id}
                    style={{ color: selectedConnection === c.id ? "var(--selection)" : undefined }}
                    onPointerDown={(e) => {
                      if (tool !== "select" || space) return;
                      e.stopPropagation();
                      setSelected([]);
                      setSelectedConnection(c.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      change({ ...board, connections: board.connections.filter((x) => x.id !== c.id) });
                      setSelectedConnection(null);
                    }}
                  >
                    <path data-connection-id={c.id} data-geometry={p.d} d={sketchPath(p.d, c.id)} fill="none"
                      className={`connector-line ${selectedConnection === c.id ? "selected" : ""}`} />
                    <path d={p.d} fill="none" stroke="currentColor" strokeOpacity="0" strokeWidth="2" {...connectorMarkers(c.arrowheads)} />
                    <path d={p.d} className="connector-hit" />
                  </g>
                );
              })}
            </svg>
            {selectedBounds && tool === "select" && (
              <div className="group-selection" aria-label="Drag selected elements"
                style={{ left: selectedBounds.x - 6, top: selectedBounds.y - 6,
                  width: selectedBounds.w + 12, height: selectedBounds.h + 12 }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || e.shiftKey) return;
                  e.stopPropagation();
                  setInteracting(null);
                  setEditing(null);
                  begin("drag", e, selected);
                }}
                onDoubleClick={(e) => e.stopPropagation()} />
            )}
            {[...board.items.filter((i) => i.kind === "frame"), ...board.items.filter((i) => i.kind !== "frame")].map((i) => (
              <div
                key={i.id}
                data-item-id={i.id}
                className={`board-item item-${i.kind} ${selected.includes(i.id) ? "selected" : ""} ${connecting === i.id ? "connecting" : ""} ${snapTarget === i.id ? "snap-target" : ""} ${search && !i.text.toLowerCase().includes(search.toLowerCase()) ? "dimmed" : ""}`}
                style={{
                  left: i.x,
                  top: i.y,
                  width: i.w,
                  height: i.h,
                  ...textStyle(i),
                  ...(i.kind === "note" || i.kind === "shape"
                    ? {
                        background: i.kind === "note" ? i.color : "transparent",
                        borderRadius: i.shape === "ellipse" ? "50%" : 4,
                      }
                    : {}),
                  ...(i.kind === "drawing"
                    ? { color: i.stroke || "var(--ink)" }
                    : {}),
                }}
                onPointerDown={(e) => itemDown(e, i)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (tool !== "select" || space) return;
                  if (["link", "video", "audio"].includes(i.kind)) {
                    setSelected([i.id]);
                    setInteracting(i.id);
                  }
                  if (["text", "note", "shape"].includes(i.kind)) {
                    setSelected([i.id]);
                    setEditing(i.id);
                  }
                }}
                onContextMenu={() => {
                  if (!selected.includes(i.id)) setSelected([i.id]);
                }}
              >
                {i.kind === "frame" && <div className="frame-label">{frames.findIndex((f) => f.id === i.id) + 1} · {i.text}</div>}
                {i.kind === "shape" && (
                  <svg className="sketch-shape" viewBox={`0 0 ${i.w} ${i.h}`} preserveAspectRatio="none" aria-hidden="true">
                    {shapePaths(i).map((p, n) => <path key={n} d={p.d} fill={p.fill || "none"} stroke={p.stroke} strokeWidth={p.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />)}
                  </svg>
                )}
                {i.kind === "image" && (
                  <img
                    src={i.src}
                    alt={i.text}
                    width={i.w}
                    height={i.h}
                    draggable={false}
                  />
                )}
                {(i.kind === "video" || i.kind === "audio") &&
                  (i.kind === "video" ? (
                    <video src={i.src} controls preload="metadata" />
                  ) : (
                    <audio src={i.src} controls preload="metadata" />
                  ))}
                {["text", "note", "shape"].includes(i.kind) &&
                  (editing === i.id ? (
                    <textarea
                      autoFocus
                      aria-label="Edit text"
                      value={i.text}
                      style={textStyle(i)}
                      placeholder="Type something…"
                      onChange={(e) =>
                        patch(i.id, {
                          text: e.target.value,
                          ...(i.kind === "link" ? { titleCustom: true } : {}),
                        })
                      }
                      onFocus={() => {
                        setHistory((h) => [...h.slice(-79), board]);
                        setFuture([]);
                      }}
                      onBlur={() => {
                        setEditing(null);
                        if (!i.text.trim() && i.kind === "text")
                          change(
                            {
                              ...current.current,
                              items: current.current.items.filter(
                                (x) => x.id !== i.id,
                              ),
                            },
                            false,
                          );
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <div className="card-text">{i.text}</div>
                  ))}
                {i.kind === "drawing" && (
                  <svg viewBox={`0 0 ${i.w} ${i.h}`} preserveAspectRatio="none">
                    {i.arrow && i.points && i.points.length > 1 ? (
                      <>
                      <path
                        data-geometry={drawingConnectorPath(i, board.items, true).d}
                        d={sketchPath(drawingConnectorPath(i, board.items, true).d, i.id, i.strokeWidth)}
                        fill="none" stroke="currentColor" strokeWidth={i.strokeWidth || 2}
                        strokeLinecap="round" strokeLinejoin="round"
                      />
                      <path d={drawingConnectorPath(i, board.items, true).d} fill="none" stroke="currentColor" strokeOpacity="0"
                        strokeWidth={i.strokeWidth || 2} {...connectorMarkers(i.arrowheads)} />
                      </>
                    ) : (
                      <path
                        d={penPath(i.points)}
                        fill="none" stroke="currentColor" strokeWidth={i.strokeWidth || 2}
                        strokeLinecap="round" strokeLinejoin="round"
                      />
                    )}
                  </svg>
                )}
                {i.kind === "link" && (
                  <>
                    {embedUrl(i.src || "") ? (
                      <iframe
                        src={embedUrl(i.src || "")!}
                        srcDoc={instagramEmbedDocument(i.src || "")}
                        sandbox={instagramPermalink(i.src || "") ? instagramSandbox : undefined}
                        title={i.text}
                        loading="lazy"
                        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                        allowFullScreen
                        style={{
                          pointerEvents:
                            tool === "select" && !space && preview?.kind !== "pan" &&
                            (!selected.includes(i.id) || interacting === i.id) ? "auto" : "none",
                        }}
                      />
                    ) : (
                      <BookmarkCard
                        item={i}
                        onImageError={() => handlePreviewImageError(i.id)}
                      />
                    )}
                    <div className="embed-footer" title="Middle-drag this footer to pan. Use Hand mode to pan over the player.">
                      <span>{i.src?.replace(/^https?:\/\/(www\.)?/, "")}</span>
                      <a
                        href={i.src}
                        aria-label={`Open ${i.text}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ArrowUpRight size={12} />
                      </a>
                    </div>
                  </>
                )}
                {selected.includes(i.id) && (
                  <>
                    {["link", "video", "audio"].includes(i.kind) && tool === "select" && (
                      <>
                        {interacting !== i.id && <div className="media-drag-surface" aria-label={`Drag ${i.text || "media"}`} />}
                        <button className="media-interact" aria-label={interacting === i.id ? "Done interacting" : "Interact with media"}
                          onClick={() => {
                            setSelected([i.id]);
                            setInteracting(interacting === i.id ? null : i.id);
                          }}>{interacting === i.id ? "Done interacting" : "Interact"}</button>
                      </>
                    )}
                    {tool === "select" && <div className="selection-drag-frame" aria-label="Drag selected element">
                      <span className="drag-edge top" /><span className="drag-edge right" />
                      <span className="drag-edge bottom" /><span className="drag-edge left" />
                    </div>}
                    <span className="selection-handle tl" />
                    <span className="selection-handle tr" />
                    <span className="selection-handle bl" />
                    <button
                      className="selection-handle br"
                      title="Drag to resize"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        begin("resize", e, [i.id]);
                      }}
                    />
                  </>
                )}
              </div>
            ))}
            {preview?.kind === "drag" && (preview.guides?.length ?? 0) > 0 && (
              <svg className="connections snap-guides" aria-hidden="true">
                {(preview.guides ?? []).map((guide) =>
                  guide.axis === "x" ? (
                    <line
                      key={`${guide.axis}-${guide.kind}-${guide.sourceId}-${guide.position}`}
                      x1={guide.position}
                      x2={guide.position}
                      y1={guide.from}
                      y2={guide.to}
                      vectorEffect="non-scaling-stroke"
                    />
                  ) : (
                    <line
                      key={`${guide.axis}-${guide.kind}-${guide.sourceId}-${guide.position}`}
                      x1={guide.from}
                      x2={guide.to}
                      y1={guide.position}
                      y2={guide.position}
                      vectorEffect="non-scaling-stroke"
                    />
                  ),
                )}
              </svg>
            )}
            {preview && ["shape", "marquee"].includes(preview.kind) && (
              <div
                className={
                  preview.kind === "marquee" ? "marquee" : "shape-preview"
                }
                style={{
                  left: Math.min(preview.start.x, preview.last.x),
                  top: Math.min(preview.start.y, preview.last.y),
                  width: Math.abs(preview.last.x - preview.start.x),
                  height: Math.abs(preview.last.y - preview.start.y),
                  ...(preview.kind === "shape"
                    ? {
                        background:
                          shape === "note"
                            ? (fill === "transparent" ? colors[0] : fill)
                            : "transparent",
                        borderRadius: shape === "ellipse" ? "50%" : 4,
                      }
                    : {}),
                }}
              >
                {preview.kind === "shape" && shape !== "note" && (
                  <svg className="sketch-shape" aria-hidden="true">
                    {shapePaths({ id: "preview", kind: "shape", text: "", x: 0, y: 0,
                      w: Math.abs(preview.last.x - preview.start.x), h: Math.abs(preview.last.y - preview.start.y),
                      shape, color: fill, stroke, strokeWidth: weight,
                    }).map((p, n) => <path key={n} d={p.d} fill={p.fill || "none"} stroke={p.stroke} strokeWidth={p.strokeWidth} />)}
                  </svg>
                )}
              </div>
            )}
            {(activeConnection || active?.arrow) && !preview && (() => {
              const a = board.items.find((i) => i.id === activeConnection?.from);
              const b = board.items.find((i) => i.id === activeConnection?.to);
              if (activeConnection && (!a || !b)) return null;
              const ends = activeConnection ? connectionPoints(a!, b!, activeConnection.route) : arrowEndpoints(active!);
              return <svg className="connections connector-handles">
                {(["from", "to"] as const).map((endpoint) => {
                  const p = endpoint === "from" ? ends.a : ends.b;
                  return <circle key={endpoint} cx={p.x} cy={p.y} r={6 / zoom}
                    className="connector-endpoint" aria-label={`Reconnect ${endpoint === "from" ? "start" : "end"}`}
                    role="button" tabIndex={0} aria-haspopup="dialog"
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      e.stopPropagation();
                      reconnectHandle.current = e.currentTarget;
                      setReconnectDraft({ id: activeConnection?.id || active!.id, arrow: !activeConnection, endpoint,
                        target: activeConnection ? activeConnection[endpoint]
                          : (endpoint === "from" ? active!.startBinding : active!.endBinding) || "" });
                      setModal("reconnect");
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const fixed = activeConnection
                        ? endpoint === "from" ? activeConnection.to : activeConnection.from
                        : endpoint === "from" ? active!.endBinding : active!.startBinding;
                      begin("connect", e, [], fixed);
                      gesture.current!.connectionId = activeConnection?.id;
                      gesture.current!.arrowId = activeConnection ? undefined : active!.id;
                      gesture.current!.fixedPoint = endpoint === "from" ? ends.b : ends.a;
                      gesture.current!.endpoint = endpoint;
                      setPreview({ ...gesture.current! });
                    }} />;
                })}
              </svg>;
            })()}
            {preview && ["draw", "connect"].includes(preview.kind) && (
              <svg className="connections">
                {preview.kind === "connect" ? (
                  <path d={previewPath}
                    fill="none" stroke="var(--selection)" strokeWidth={weight}
                    strokeLinecap="round" strokeLinejoin="round" {...connectorMarkers(previewArrowheads)} />
                ) : (
                  <path d={penPath(preview.points)}
                    fill="none" stroke={stroke} strokeWidth={weight} strokeLinecap="round" />
                )}
              </svg>
            )}
          </div>
          {!board.items.length && !preview && (
            <div className="empty-board">
              <h1>Empty board</h1>
              <p>Drag in images, videos, audio, or links, or paste a URL</p>
              <small>…or pick a tool below to write and draw</small>
            </div>
          )}
          {(tool === "shape" ||
            tool === "draw" ||
            tool === "connect" ||
            tool === "text" ||
            selected.length > 0 || activeConnection) && (
            <div
              className="properties"
              data-ui
              onPointerDown={(e) => e.stopPropagation()}
            >
              {(tool === "connect" || activeConnection || active?.arrow) && (
                <div className="property-row connector-routes" role="group" aria-label="Connector route">
                  {(["straight", "curved", "elbow"] as const).map((value) => (
                    <button key={value} aria-label={`${value[0].toUpperCase()}${value.slice(1)}`}
                      aria-pressed={currentRoute === value}
                      className={currentRoute === value ? "active" : ""}
                      onClick={() => {
                        setRoute(value);
                        if (activeConnection) change({ ...board, connections: board.connections.map((c) =>
                          c.id === activeConnection.id ? { ...c, route: value } : c) });
                        else if (active?.arrow) update({ route: value });
                      }}>
                      <svg viewBox="0 0 24 18" width="24" height="18" aria-hidden="true">
                        <path d={connectorPath({ x: 2, y: 3 }, { x: 22, y: 15 }, value).d}
                          fill="none" stroke="currentColor" strokeWidth="1.5" />
                      </svg>
                      {value[0].toUpperCase()}{value.slice(1)}
                    </button>
                  ))}
                </div>
              )}
              {(tool === "connect" || activeConnection || active?.arrow) && (
                <div className="property-row connector-routes" role="group" aria-label="Connector arrowheads">
                  {([
                    { value: "one", label: "One end" },
                    { value: "both", label: "Both ends" },
                    { value: "none", label: "None" },
                  ] as const).map(({ value, label }) => (
                    <button key={value} aria-label={label} aria-pressed={currentArrowheads === value}
                      className={currentArrowheads === value ? "active" : ""}
                      onClick={() => {
                        setArrowheads(value);
                        if (activeConnection) change({ ...board, connections: board.connections.map((c) =>
                          c.id === activeConnection.id ? { ...c, arrowheads: value } : c) });
                        else if (active?.arrow) update({ arrowheads: value });
                      }}>
                      <svg viewBox="0 0 24 18" width="24" height="18" aria-hidden="true">
                        <path d={`M 3 9 H 21${value !== "none" ? " M 17 5 L 21 9 L 17 13" : ""}${value === "both" ? " M 7 5 L 3 9 L 7 13" : ""}`}
                          fill="none" stroke="currentColor" strokeWidth="1.5" />
                      </svg>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {tool === "shape" && (
                <>
                  <div className="property-row">
                    {(
                      [
                        { kind: "rectangle", Icon: Square, label: "Rectangle" },
                        { kind: "ellipse", Icon: Circle, label: "Ellipse" },
                        {
                          kind: "note",
                          Icon: StickyNote,
                          label: "Sticky note",
                        },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.kind}
                        className={shape === s.kind ? "active" : ""}
                        title={s.label}
                        aria-label={s.label}
                        onClick={() => {
                          setShape(s.kind);
                          if (s.kind === "note") setFill(colors[0]);
                        }}
                      >
                        <s.Icon size={18} />
                      </button>
                    ))}
                  </div>
                  <span className="property-rule" />
                </>
              )}
              {(tool === "text" ||
                (active &&
                  ["text", "shape", "note"].includes(active.kind))) && (
                <div className="property-row">
                  <select
                    aria-label="Font size"
                    value={active?.fontSize || fontSize}
                    onChange={(e) => {
                      setFontSize(+e.target.value);
                      if (active) update({ fontSize: +e.target.value });
                    }}
                  >
                    {[14, 16, 20, 24, 32, 40, 48, 64, 96].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                  <button
                    aria-label="Bold"
                    className={(active?.bold ?? bold) ? "active" : ""}
                    onClick={() => {
                      setBold(!bold);
                      if (active) update({ bold: !active.bold });
                    }}
                  >
                    <Bold size={16} />
                  </button>
                  <button
                    aria-label="Italic"
                    className={(active?.italic ?? italic) ? "active" : ""}
                    onClick={() => {
                      setItalic(!italic);
                      if (active) update({ italic: !active.italic });
                    }}
                  >
                    <Italic size={16} />
                  </button>
                  {(
                    [
                      { value: "left", Icon: AlignLeft },
                      { value: "center", Icon: AlignCenter },
                      { value: "right", Icon: AlignRight },
                    ] as const
                  ).map((a) => (
                    <button
                      aria-label={`Align ${a.value}`}
                      key={a.value}
                      onClick={() => {
                        setAlign(a.value);
                        if (active) update({ align: a.value });
                      }}
                    >
                      <a.Icon size={15} />
                    </button>
                  ))}
                </div>
              )}
              {(tool === "shape" ||
                (active && ["note", "shape"].includes(active.kind))) && (
                <div className="property-row swatches">
                  <button
                    className="no-color"
                    aria-label="No fill"
                    title="No fill"
                    onClick={() => {
                      setFill("transparent");
                      if (active) update({ color: "transparent" });
                    }}
                  />
                  {colors.map((c) => (
                    <button
                      key={c}
                      aria-label={`Fill ${c}`}
                      title={`Fill ${c}`}
                      className={
                        (active?.color || fill) === c
                          ? "swatch active"
                          : "swatch"
                      }
                      style={{ background: c }}
                      onClick={() => {
                        setFill(c);
                        if (active) update({ color: c });
                      }}
                    />
                  ))}
                </div>
              )}
              {(tool === "draw" ||
                tool === "connect" ||
                tool === "shape" ||
                tool === "text" ||
                active?.kind === "text" ||
                active?.kind === "drawing" ||
                active?.kind === "shape") && (
                <div className="property-row swatches">
                  {(tool === "shape" || active?.kind === "shape") && (
                    <button
                      className="no-color"
                      aria-label="No border"
                      title="No border"
                      onClick={() => {
                        setStroke("transparent");
                        if (active) update({ stroke: "transparent" });
                      }}
                    />
                  )}
                  {strokes.map((c) => (
                    <button
                      key={c}
                      className="swatch"
                      title={`Stroke ${c}`}
                      aria-label={`Stroke ${c}`}
                      style={{ background: c }}
                      onClick={() => {
                        setStroke(c);
                        if (active) update({ stroke: c });
                      }}
                    />
                  ))}
                  <span className="property-rule" />
                  {[1, 2, 4, 8].map((n) => (
                    <button
                      key={n}
                      title={`${n}px stroke`}
                      className={weight === n ? "active" : ""}
                      aria-label={`Stroke width ${n}`}
                      onClick={() => {
                        setWeight(n);
                        if (active) update({ strokeWidth: n });
                      }}
                    >
                      <span className="stroke-preview" style={{ height: n }} />
                    </button>
                  ))}
                </div>
              )}
              {selected.length >= 2 && (
                <div className="property-row selection-arrange" role="group" aria-label="Arrange selection">
                  {([
                    { mode: "left", Icon: AlignStartVertical, label: "Align left edges" },
                    { mode: "center", Icon: AlignCenterVertical, label: "Align centers horizontally" },
                    { mode: "right", Icon: AlignEndVertical, label: "Align right edges" },
                  ] as const).map(({ mode, Icon, label }) => (
                    <button key={mode} title={label} aria-label={label} onClick={() => alignSelection(mode)}>
                      <Icon size={16} />
                    </button>
                  ))}
                  <span className="property-rule" />
                  {([
                    { mode: "top", Icon: AlignStartHorizontal, label: "Align top edges" },
                    { mode: "middle", Icon: AlignCenterHorizontal, label: "Align centers vertically" },
                    { mode: "bottom", Icon: AlignEndHorizontal, label: "Align bottom edges" },
                  ] as const).map(({ mode, Icon, label }) => (
                    <button key={mode} title={label} aria-label={label} onClick={() => alignSelection(mode)}>
                      <Icon size={16} />
                    </button>
                  ))}
                  {selected.length >= 3 && (
                    <>
                      <span className="property-rule" />
                      <button title="Distribute horizontally" aria-label="Distribute horizontally" onClick={() => distributeSelection("x")}>
                        <AlignHorizontalDistributeCenter size={16} />
                      </button>
                      <button title="Distribute vertically" aria-label="Distribute vertically" onClick={() => distributeSelection("y")}>
                        <AlignVerticalDistributeCenter size={16} />
                      </button>
                    </>
                  )}
                </div>
              )}
              {selected.length > 0 && (
                <div className="property-row selection-actions">
                  <button
                    title="Duplicate (⌘D)"
                    aria-label="Duplicate selection"
                    onClick={duplicate}
                  >
                    <Copy size={16} />
                  </button>
                  <button
                    title="Bring to front"
                    aria-label="Bring to front"
                    onClick={() => moveLayer(true)}
                  >
                    <ArrowUpToLine size={16} />
                  </button>
                  <button
                    title="Send to back"
                    aria-label="Send to back"
                    onClick={() => moveLayer(false)}
                  >
                    <ArrowDownToLine size={16} />
                  </button>
                  <button
                    title="Delete"
                    aria-label="Delete selection"
                    onClick={remove}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
          {!presenting && <div className="frame-actions" data-ui>
            <button aria-label="Frames" aria-expanded={framesOpen} className={framesOpen ? "active" : ""} onClick={() => setFramesOpen(!framesOpen)}><Frame size={17} /> Frames{frames.length > 0 && ` · ${frames.length}`}</button>
            <button id="present-slides" aria-label="Present slides" disabled={!frames.length} onClick={startPresentation}><Play size={16} /> Present</button>
            <button aria-label="Print handout" title="Print or save slides as PDF — one slide per page" disabled={!frames.length} onClick={startPrint}><Printer size={16} /> Print</button>
          </div>}
          {framesOpen && !presenting && <aside className="frames-panel" data-ui aria-label="Slides">
            <div className="frames-heading"><strong>Frames</strong><button aria-label="Close frames" onClick={() => setFramesOpen(false)}><X size={16} /></button></div>
            <p>Each frame is a slide. Drag its label to move it with its contents.</p>
            <button className="add-frame" onClick={addFrame}><Plus size={16} />{selected.length ? "Frame selection" : "Add frame"}</button>
            {!frames.length && <p>Add a frame, then arrange your content inside it.</p>}
            <ol>{frames.map((f, index) => <li key={f.id}>
              <button aria-label={`Go to slide ${index + 1}`} onClick={() => { setSelected([f.id]); frameItems([f]); }}>{index + 1}</button>
              <input aria-label={`Slide ${index + 1} title`} value={f.text} maxLength={120} onFocus={() => { setHistory((h) => [...h.slice(-79), board]); setFuture([]); }} onChange={(e) => patch(f.id, { text: e.target.value })} />
              <button aria-label={`Move slide ${index + 1} up`} disabled={index === 0} onClick={() => reorderFrame(f.id, -1)}>↑</button>
              <button aria-label={`Move slide ${index + 1} down`} disabled={index === frames.length - 1} onClick={() => reorderFrame(f.id, 1)}>↓</button>
              <button aria-label={`Delete slide ${index + 1}`} onClick={() => { change({ ...board, items: board.items.filter((i) => i.id !== f.id), connections: board.connections.filter((c) => c.from !== f.id && c.to !== f.id) }); setSelected(selected.filter((id) => id !== f.id)); }}><Trash2 size={14} /></button>
            </li>)}</ol>
          </aside>}
          {presenting && <div className="presentation-controls" data-ui role="toolbar" aria-label="Presentation controls">
            <button aria-label="Previous slide" disabled={slideIndex === 0} onClick={() => setSlideIndex((i) => Math.max(0, (i ?? 0) - 1))}><ChevronLeft size={20} /></button>
            <span aria-live="polite">{(slideIndex ?? 0) + 1} / {frames.length} · {slide?.text}</span>
            <button aria-label="Next slide" disabled={slideIndex === frames.length - 1} onClick={() => setSlideIndex((i) => Math.min(frames.length - 1, (i ?? 0) + 1))}><ChevronRight size={20} /></button>
            <button id="exit-presentation" aria-label="Exit presentation" onClick={exitPresentation}><X size={18} /> Exit</button>
          </div>}
          <div
            className="toolbar"
            role="toolbar"
            aria-label="Canvas tools"
            data-ui
          >
            {toolButtons.map((t) => (
              <button
                key={t.id}
                className={effectiveTool === t.id ? "active" : ""}
                aria-label={t.label}
                aria-pressed={effectiveTool === t.id}
                title={`${t.label} (${t.key})${t.id === "hand" || t.id === "select" ? "" : ", double-click to lock"}`}
                onClick={() => chooseTool(t.id)}
                onDoubleClick={() => {
                  chooseTool(t.id);
                  if (t.id !== "hand" && t.id !== "select") setLocked(!locked);
                }}
              >
                <t.Icon size={19} />
                {locked && effectiveTool === t.id && t.id !== "hand" && t.id !== "select" && (
                  <LockKeyhole className="locked" size={8} />
                )}
              </button>
            ))}
          </div>
          <div className="zoom-controls" data-ui>
            <button
              title="Zoom out"
              aria-label="Zoom out"
              onClick={() => zoomAt(zoom / 1.2)}
            >
              −
            </button>
            <button
              title="Fit to content (⌘1)"
              aria-label="Fit to content"
              onClick={fit}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              title="Zoom in"
              aria-label="Zoom in"
              onClick={() => zoomAt(zoom * 1.2)}
            >
              +
            </button>
          </div>
          {!presenting && (
            <div
              ref={minimap}
              className="minimap"
              data-ui
              role="group"
              aria-label="Minimap"
              title="Minimap — click or drag to navigate"
              tabIndex={0}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                // A second pointer must not hijack or restart an active drag.
                // Remember it so the click its release generates is skipped too.
                if (minimapDrag.current && minimapDrag.current.pointerId !== e.pointerId) {
                  minimapRejectedPointers.current.add(e.pointerId);
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                minimapDrag.current = { pointerId: e.pointerId, layout: minimapView };
                try {
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                } catch {
                  // Pointer capture is best-effort; window listeners still track the drag.
                }
                e.currentTarget.focus?.({ preventScroll: true });
                centerOnMinimapPoint(e.clientX, e.clientY, minimapView);
              }}
              onPointerMove={(e) => {
                const drag = minimapDrag.current;
                if (!drag || e.pointerId !== drag.pointerId) return;
                e.stopPropagation();
                centerOnMinimapPoint(e.clientX, e.clientY, drag.layout);
              }}
              onPointerUp={(e) => {
                if (minimapDrag.current?.pointerId !== e.pointerId) {
                  if (minimapRejectedPointers.current.has(e.pointerId))
                    forgetRejectedMinimapPointer(e.pointerId, 500);
                  return;
                }
                e.stopPropagation();
                minimapDrag.current = null;
              }}
              onPointerCancel={(e) => {
                if (minimapDrag.current?.pointerId === e.pointerId) minimapDrag.current = null;
                else if (minimapRejectedPointers.current.has(e.pointerId))
                  forgetRejectedMinimapPointer(e.pointerId);
              }}
              onClick={(e) => {
                const pointerId = (e.nativeEvent as { pointerId?: number }).pointerId;
                if (pointerId !== undefined && minimapRejectedPointers.current.has(pointerId)) {
                  minimapRejectedPointers.current.delete(pointerId);
                  return;
                }
                // Clicks without a pointerId: consume one rejected press.
                if (pointerId === undefined && minimapRejectedPointers.current.size) {
                  const oldest = minimapRejectedPointers.current.values().next().value;
                  if (oldest !== undefined) minimapRejectedPointers.current.delete(oldest);
                  return;
                }
                centerOnMinimapPoint(e.clientX, e.clientY, minimapView);
              }}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                const r = canvas.current?.getBoundingClientRect();
                const stepX = ((r?.width || 1000) * (e.shiftKey ? 0.25 : 0.1)),
                  stepY = ((r?.height || 700) * (e.shiftKey ? 0.25 : 0.1));
                setOffset((o) => ({
                  x: o.x - (e.key === "ArrowRight" ? stepX : e.key === "ArrowLeft" ? -stepX : 0),
                  y: o.y - (e.key === "ArrowDown" ? stepY : e.key === "ArrowUp" ? -stepY : 0),
                }));
              }}
            >
              {board.items.map((i) => {
                const rect = minimapItemRect(i, minimapView);
                return (
                  <div
                    key={i.id}
                    data-minimap-id={i.id}
                    className={`minimap-rect minimap-kind-${i.kind} ${selected.includes(i.id) ? "minimap-selected" : ""}`}
                    style={{
                      left: minimapPercent(rect.x, MINIMAP_WIDTH),
                      top: minimapPercent(rect.y, MINIMAP_HEIGHT),
                      width: minimapPercent(rect.w, MINIMAP_WIDTH),
                      height: minimapPercent(rect.h, MINIMAP_HEIGHT),
                      borderRadius: i.shape === "ellipse" ? "50%" : undefined,
                      ...(selected.includes(i.id)
                        ? { background: "var(--selection)" }
                        : i.kind === "note"
                          ? { background: i.color }
                          : i.kind === "shape" && i.color && i.color !== "transparent"
                            ? { background: i.color }
                            : i.kind === "drawing"
                              ? { background: i.stroke }
                              : {}),
                    }}
                  />
                );
              })}
              {minimapViewport && (
                <div
                  className={`minimap-viewport ${minimapViewport.edge ? "minimap-viewport-edge" : ""}`}
                  style={{
                    left: minimapPercent(minimapViewport.left, MINIMAP_WIDTH),
                    top: minimapPercent(minimapViewport.top, MINIMAP_HEIGHT),
                    width: minimapPercent(minimapViewport.width, MINIMAP_WIDTH),
                    height: minimapPercent(minimapViewport.height, MINIMAP_HEIGHT),
                  }}
                />
              )}
            </div>
          )}
          {searchOpen && (
            <div className="find-bar" data-ui>
              <Search size={15} />
              <input
                autoFocus
                aria-label="Find on board"
                placeholder="Find on board…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSearchIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    jump(searchIndex + (e.shiftKey ? -1 : 1));
                }}
              />
              <span>
                {search
                  ? `${Math.min(searchIndex + 1, results.length)} / ${results.length}`
                  : ""}
              </span>
              <button
                aria-label="Previous result"
                onClick={() => jump(searchIndex - 1)}
              >
                ↑
              </button>
              <button
                aria-label="Next result"
                onClick={() => jump(searchIndex + 1)}
              >
                ↓
              </button>
              <button
                aria-label="Close search"
                onClick={() => {
                  setSearchOpen(false);
                  setSearch("");
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}
        </main>
      )}
      {menu && !gallery && (
        <>
          <div className="scrim" onClick={() => setMenu(false)} />
          <div className="file-menu" role="menu">
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                openPalette();
              }}
            >
              Command palette <kbd>⌘K</kbd>
            </button>
            <button role="menuitem" onClick={newBoard}>
              New board <kbd>⌘N</kbd>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                imports.current?.click();
              }}
            >
              Open .rtboard or HTML…
            </button>
            <button role="menuitem" onClick={() => void save("json")}>
              Save as .rtboard <kbd>⌘S</kbd>
            </button>
            <hr />
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                setLinks("");
                setModal("links");
              }}
            >
              Import links…
              <small>Paste a list of links to add many items at once</small>
            </button>
            <button role="menuitem" onClick={() => {
              setMenu(false);
              setMarkdown("");
              setMarkdownError("");
              setModal("markdown");
            }}>
              Import Markdown…
              <small>Turn headings and lists into connected notes</small>
            </button>
            <button role="menuitem" onClick={() => void copyShare()}>
              Copy share link<small>Opens in browser, no download needed</small>
            </button>
            <button role="menuitem" onClick={() => void save("html")}>
              Export shareable .html
            </button>
            <button role="menuitem" onClick={() => void save("png")}>
              Export as PNG…
              <small>High-resolution image of the whole board</small>
            </button>
            <button role="menuitem" disabled={!frames.length} onClick={() => { setMenu(false); startPrint(); }}>
              Print / PDF handout <kbd>⌘P</kbd>
              <small>One slide per page, in frame order</small>
            </button>
            <hr />
            <button role="menuitem" onClick={() => void setupBackup()}>
              {backup
                ? "Change auto-backup folder…"
                : "Set up auto-backup folder…"}
              <small>Save a copy every 10 minutes</small>
            </button>
            <hr />
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                files.current?.click();
              }}
            >
              Add images, video, or audio…
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                setLinks("");
                setLinkTitle("");
                setModal("link");
              }}
            >
              Add a link…
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setSearchOpen(true);
                setMenu(false);
              }}
            >
              Find on board <kbd>⌘F</kbd>
            </button>
            <div className="menu-history">
              <button
                aria-label="Undo"
                disabled={!history.length}
                onClick={undo}
              >
                <Undo2 size={15} /> Undo
              </button>
              <button
                aria-label="Redo"
                disabled={!future.length}
                onClick={redo}
              >
                <Redo2 size={15} /> Redo
              </button>
            </div>
          </div>
        </>
      )}
      {context && (
        <>
          <div className="scrim" onClick={() => setContext(null)} />
          <div
            className="context-menu"
            style={{ left: context.x, top: context.y }}
          >
            <button
              onClick={() => {
                addText(lastPointer.current || center());
                setContext(null);
              }}
            >
              <Type size={15} /> Add text
            </button>
            <button
              onClick={() => {
                addNote(lastPointer.current || center());
                setContext(null);
              }}
            >
              <StickyNote size={15} /> Add sticky note
            </button>
            <button
              onClick={() => {
                files.current?.click();
                setContext(null);
              }}
            >
              <ImagePlus size={15} /> Add media…
            </button>
            <button
              onClick={() => {
                setModal("link");
                setLinks("");
                setContext(null);
              }}
            >
              <Link2 size={15} /> Add link…
            </button>
            <hr />
            {selected.length > 0 && (
              <>
                {selected.length === 1 && active?.kind === "image" && active.src && (
                  <button onClick={() => {
                    setCropTarget({ boardId: board.id, item: { ...active } });
                    setModal("crop");
                    setContext(null);
                  }}><Crop size={15} /> Crop image</button>
                )}
                <button
                  onClick={() => {
                    duplicate();
                    setContext(null);
                  }}
                >
                  <Copy size={15} /> Duplicate selection
                </button>
                <button
                  onClick={() => {
                    remove();
                    setContext(null);
                  }}
                >
                  <Trash2 size={15} /> Delete selection
                </button>
                <hr />
              </>
            )}
            <button
              onClick={() => {
                setSelectedConnection(null);
                setSelected(board.items.map((i) => i.id));
                setContext(null);
              }}
            >
              Select all <kbd>⌘A</kbd>
            </button>
            <button
              onClick={() => {
                fit();
                setContext(null);
              }}
            >
              Fit to content <kbd>⌘1</kbd>
            </button>
          </div>
        </>
      )}
      {paletteOpen && !presenting && (
        <CommandPalette
          commands={paletteCommands}
          onClose={() => setPaletteOpen(false)}
          onRun={(command) => {
            setPaletteOpen(false);
            command.run();
          }}
        />
      )}
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) modal === "reconnect" ? closeReconnect() : setModal(null);
          }}
        >
          <section
            className={`modal${modal === "crop" ? " image-crop-modal" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={
              modal === "crop" ? "Crop image" : modal === "markdown" ? "Import Markdown" : modal === "reconnect" ? "Reconnect endpoint" : modal === "help"
                ? "Keyboard shortcuts"
                : modal === "delete"
                  ? "Delete board"
                  : modal === "links"
                    ? "Import links"
                    : "Add a link"
            }
            onKeyDown={(e) => {
              if (modal !== "reconnect" || e.key !== "Tab") return;
              const controls = [...e.currentTarget.querySelectorAll<HTMLElement>("button,select")];
              const next = controls.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? -1 : 1);
              if (next < 0 || next >= controls.length) {
                e.preventDefault();
                controls[next < 0 ? controls.length - 1 : 0]?.focus();
              }
            }}
          >
            <button
              className="modal-close"
              aria-label="Close dialog"
              onClick={() => modal === "reconnect" ? closeReconnect() : setModal(null)}
            >
              <X size={18} />
            </button>
            {modal === "crop" && cropTarget?.item.src && (
              <ImageCropper key={cropTarget.item.id} src={cropTarget.item.src}
                onCancel={() => setModal(null)}
                onApply={({ src, width, height }) => {
                  const target = cropTarget.item;
                  const latest = current.current;
                  if (latest.id !== cropTarget.boardId || !latest.items.some((i) =>
                    i.id === target.id && i.kind === "image" && i.src === target.src)) {
                    toast("The image changed. Open the crop tool again.");
                    setModal(null);
                    return;
                  }
                  // Keep the displayed width and match the exported crop's aspect ratio.
                  change({ ...latest, items: latest.items.map((i) => i.id === target.id
                    ? { ...i, src, h: i.w * height / width } : i) });
                  setModal(null);
                }} />
            )}
            {modal === "reconnect" && reconnectDraft && (
              <form onSubmit={(e) => { e.preventDefault(); commitReconnect(); }}>
                <h2>Reconnect {reconnectDraft.endpoint === "from" ? "start" : "end"}</h2>
                <p>Choose an element, then apply. Press Escape to cancel.</p>
                <label htmlFor="attachment-target">Attach to element</label>
                <select id="attachment-target" autoFocus value={reconnectDraft.target}
                  onChange={(e) => setReconnectDraft({ ...reconnectDraft, target: e.target.value })}>
                  {reconnectDraft.arrow && <option value="">No attachment</option>}
                  {reconnectTargets.map((i, index) => <option key={i.id} value={i.id}>
                    {i.text.trim().slice(0, 60) || `${i.kind} ${index + 1}`}
                  </option>)}
                </select>
                <div className="dialog-actions">
                  <button type="button" onClick={closeReconnect}>Cancel</button>
                  <button type="submit" className="primary">Apply connection</button>
                </div>
              </form>
            )}
            {modal === "markdown" && (
              <form onSubmit={(e) => {
                e.preventDefault();
                try {
                  addMarkdown(markdown);
                  setModal(null);
                  setMarkdown("");
                  setMarkdownError("");
                } catch (error) {
                  setMarkdownError(error instanceof Error ? error.message : "Could not import Markdown.");
                }
              }}>
                <h2>Import Markdown</h2>
                <p>Headings and nested lists become connected, editable notes. Paragraphs become notes under their heading. Inline formatting stays as plain text.</p>
                <label>
                  Markdown
                  <textarea autoFocus aria-label="Markdown" rows={10}
                    placeholder={"# Project plan\n## Ideas\n- First idea\n  - Next step"}
                    value={markdown} aria-invalid={!!markdownError}
                    aria-describedby={markdownError ? "markdown-error" : undefined}
                    onChange={(e) => { setMarkdown(e.target.value); setMarkdownError(""); }} />
                </label>
                <button type="button" className="secondary" onClick={() => markdownFiles.current?.click()}>
                  <FolderOpen size={15} /> Choose .md file
                </button>
                {markdownError && <p id="markdown-error" role="alert">{markdownError}</p>}
                <button type="submit" className="primary" disabled={!markdown.trim()}>Import notes</button>
              </form>
            )}
            {modal === "help" && (
              <>
                <h2>Keyboard shortcuts</h2>
                <div className="shortcut-grid">
                  {[
                    ["Select", "V"],
                    ["Hand", "H"],
                    ["Text", "T"],
                    ["Draw", "P / X"],
                    ["Rectangle", "R / 2"],
                    ["Ellipse", "O / 4"],
                    ["Constrain shape / movement", "Shift + drag"],
                    ["Duplicate while dragging", "Alt + drag"],
                    ["Snap to grid / alignment guides", "dragging · toggles via ⌘K"],
                    ["Connector", "C"],
                    ["Shapes", "S"],
                    ["Sticky note", "N"],
                    ["Pan from any tool", "Space + drag"],
                    ["Temporary Hand mode", "Middle mouse + drag"],
                    ["Select all", "⌘ / Ctrl A"],
                    ["Undo", "⌘ / Ctrl Z"],
                    ["Redo", "⇧ ⌘ / Ctrl Z"],
                    ["Duplicate", "⌘ / Ctrl D"],
                    ["Command palette", "⌘ / Ctrl K"],
                    ["Find on board", "⌘ / Ctrl F"],
                    ["Toggle grid", "via ⌘K palette"],
                    ["Save board", "⌘ / Ctrl S"],
                    ["Back to 100%", "⌘ / Ctrl 0"],
                    ["Fit to content", "⌘ / Ctrl 1"],
                    ["Print handout (one slide per page)", "⌘ / Ctrl P"],
                    ["Nudge selection", "Arrow keys"],
                    ["Nudge by 10", "Shift + arrows"],
                    ["Delete selection", "Delete / Backspace"],
                    ["Cancel / deselect", "Escape"],
                  ].map(([name, key]) => (
                    <div key={name}>
                      <span>{name}</span>
                      <kbd>{key}</kbd>
                    </div>
                  ))}
                </div>
                <p>
                  Double-click empty canvas to add a sticky note.
                  Double-click a tool to keep it active. Double-click text to
                  edit. Drag on empty canvas to select multiple items.
                  Shift-click to add to a selection. While dragging, items
                  snap to the grid and to edges and centers of other items;
                  the axis locked by Shift is not snapped.
                </p>
              </>
            )}
            {(modal === "links" || modal === "link") && (
              <>
                <h2>{modal === "links" ? "Import links" : "Add a link"}</h2>
                <p>
                  YouTube, Instagram, TikTok, X, Vimeo, Spotify, Reddit, Loom,
                  and CodePen embed on the board. Playback depends on the
                  provider.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    importLinks(links);
                  }}
                >
                  <label>
                    {modal === "links" ? "Links, one per line" : "URL"}
                    <textarea
                      autoFocus
                      aria-label="Links"
                      required
                      rows={modal === "links" ? 7 : 3}
                      placeholder="https://…"
                      value={links}
                      onChange={(e) => setLinks(e.target.value)}
                    />
                  </label>
                  {modal === "link" && (
                    <label>
                      Title (optional)
                      <input
                        value={linkTitle}
                        onChange={(e) => setLinkTitle(e.target.value)}
                      />
                    </label>
                  )}
                  <button type="submit" className="primary">
                    {modal === "links" ? "Import links" : "Add to board"}
                  </button>
                </form>
              </>
            )}
            {modal === "delete" && (
              <>
                <h2>Delete board?</h2>
                <p>
                  This removes “
                  {workspace.boards.find((b) => b.id === deleteId)?.name}” from
                  this browser. Save a copy first if you want to keep it.
                </p>
                <div className="dialog-actions">
                  <button className="secondary" onClick={() => setModal(null)}>
                    Cancel
                  </button>
                  <button
                    className="danger"
                    onClick={() => {
                      setRecentIds(removeRecentBoard(deleteId));
                      setWorkspace((w) => ({
                        boards: w.boards.filter((b) => b.id !== deleteId),
                        active: w.active === deleteId ? "" : w.active,
                      }));
                      setModal(null);
                    }}
                  >
                    Delete board
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {(notice || busy) && (
        <div className="toast" role="status">
          {busy ? "Preparing export…" : notice}
        </div>
      )}
      {printingHandout && (
        <section className="print-handout" aria-label={`${board.name} handout`}>
          {frames.map((frame, index) => {
            const items = slideItems(board.items, frame);
            const connections = slideConnections(board.items, board.connections, frame);
            // Reserve room for the slide heading and footer around the frame.
            const scale = printScale(frame, { w: printPage.w, h: printPage.h - 96 });
            const markerId = `print-arrow-${frame.id}`;
            const markers = (value: ConnectorArrowheads | undefined) => {
              const mode = connectorArrowheads(value);
              return {
                markerStart: mode === "both" ? `url(#${markerId})` : undefined,
                markerEnd: mode !== "none" ? `url(#${markerId})` : undefined,
              };
            };
            return (
              <article className="print-slide" key={frame.id} data-frame-id={frame.id}>
                <header className="print-slide-heading" style={{ width: frame.w * scale }}>
                  <div className="print-slide-heading-main">
                    <span className="print-slide-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="print-slide-title">{frame.text || `Slide ${index + 1}`}</span>
                  </div>
                  <span className="print-slide-page">
                    {index + 1} / {frames.length}
                  </span>
                </header>
                <div className="print-slide-frame" style={{ width: frame.w * scale, height: frame.h * scale }}>
                  <div
                    className="print-slide-world"
                    style={{ width: frame.w, height: frame.h, transform: `scale(${scale})` }}
                  >
                    <svg
                      className="print-connections"
                      viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <defs>
                        <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                          <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="context-stroke" strokeOpacity="1" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </marker>
                      </defs>
                      {connections.map((c) => {
                        const a = board.items.find((i) => i.id === c.from),
                          b = board.items.find((i) => i.id === c.to);
                        if (!a || !b) return null;
                        const p = connectionGeometry(a, b, c.route);
                        return (
                          <g key={c.id}>
                            <path d={sketchPath(p.d, c.id)} fill="none" className="connector-line" />
                            <path d={p.d} fill="none" stroke="currentColor" strokeOpacity="0" {...markers(c.arrowheads)} />
                          </g>
                        );
                      })}
                    </svg>
                    {items.map((i) => (
                      <div
                        key={i.id}
                        data-print-item-id={i.id}
                        className={`print-item item-${i.kind}`}
                        style={{
                          left: i.x - frame.x,
                          top: i.y - frame.y,
                          width: i.w,
                          height: i.h,
                          ...textStyle(i),
                          ...(i.kind === "note" || i.kind === "shape"
                            ? {
                                background: i.kind === "note" ? i.color : "transparent",
                                borderRadius: i.shape === "ellipse" ? "50%" : 4,
                              }
                            : {}),
                          ...(i.kind === "drawing" ? { color: i.stroke || "var(--ink)" } : {}),
                        }}
                      >
                        {i.kind === "shape" && (
                          <svg className="sketch-shape" viewBox={`0 0 ${i.w} ${i.h}`} preserveAspectRatio="none" aria-hidden="true">
                            {shapePaths(i).map((p, n) => <path key={n} d={p.d} fill={p.fill || "none"} stroke={p.stroke} strokeWidth={p.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />)}
                          </svg>
                        )}
                        {i.kind === "image" && (
                          <img src={i.src} alt={i.text} width={i.w} height={i.h} draggable={false} />
                        )}
                        {["text", "note", "shape"].includes(i.kind) && <div className="card-text">{i.text}</div>}
                        {i.kind === "drawing" && (
                          <svg viewBox={`0 0 ${i.w} ${i.h}`} preserveAspectRatio="none" aria-hidden="true">
                            {i.arrow && i.points && i.points.length > 1 ? (
                              <>
                                <path
                                  d={sketchPath(drawingConnectorPath(i, board.items, true).d, i.id, i.strokeWidth)}
                                  fill="none" stroke="currentColor" strokeWidth={i.strokeWidth || 2}
                                  strokeLinecap="round" strokeLinejoin="round"
                                />
                                <path d={drawingConnectorPath(i, board.items, true).d} fill="none" stroke="currentColor" strokeOpacity="0"
                                  strokeWidth={i.strokeWidth || 2} {...markers(i.arrowheads)} />
                              </>
                            ) : (
                              <path
                                d={penPath(i.points)}
                                fill="none" stroke="currentColor" strokeWidth={i.strokeWidth || 2}
                                strokeLinecap="round" strokeLinejoin="round"
                              />
                            )}
                          </svg>
                        )}
                        {["link", "video", "audio"].includes(i.kind) && (
                          <div className="print-media-tile">
                            <span className="print-media-icon">
                              {i.kind === "video" ? (
                                <Play size={20} strokeWidth={1.8} />
                              ) : i.kind === "audio" ? (
                                <Music size={20} strokeWidth={1.8} />
                              ) : (
                                <Link2 size={20} strokeWidth={1.8} />
                              )}
                            </span>
                            <span className="print-media-kind">
                              {i.kind === "link" ? "Link" : i.kind === "video" ? "Video" : "Audio"}
                            </span>
                            <strong>{i.text}</strong>
                            {i.src && (
                              <span className="print-media-src">
                                {i.src.startsWith("data:") ? "Media attachment" : i.src}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <footer className="print-slide-footer" style={{ width: frame.w * scale }}>
                  <span className="print-slide-board">{board.name}</span>
                  <span>
                    {new Date().toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                </footer>
              </article>
            );
          })}
        </section>
      )}
      <input
        ref={files}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,audio/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void readFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input ref={markdownFiles} type="file" accept=".md,.markdown,text/markdown" hidden
        aria-label="Choose Markdown file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          void readMarkdown(file).then((text) => {
            setMarkdown(text);
            setMarkdownError("");
          }).catch((error) => setMarkdownError(error instanceof Error ? error.message : "Could not read Markdown."));
        }} />
      <input
        ref={imports}
        type="file"
        accept=".rtboard,.json,.html"
        hidden
        onChange={(e) => {
          void loadFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
