import { type Workspace, initialWorkspace, validateBoard } from "./model";
import { notifyWorkspaceSaved } from "./tabSync";
export const storageKey = "rtboard.workspace.v1";
export const recentBoardsKey = "rtboard.recentBoards.v1";
export const recentBoardLimit = 8;
// Latest recents kept in memory so they survive localStorage being blocked
// or a failed write (quota/private mode); `recentBoardsUnpersisted` marks
// that the cache may be ahead of what storage holds.
let cachedRecentBoards: string[] = [];
let recentBoardsUnpersisted = false;
export function readRecentBoards(): string[] {
  if (recentBoardsUnpersisted) return [...cachedRecentBoards];
  let stored: string | null;
  try {
    stored = localStorage.getItem(recentBoardsKey);
  } catch {
    return [...cachedRecentBoards];
  }
  try {
    const data: unknown = JSON.parse(stored || "null");
    if (!Array.isArray(data)) {
      cachedRecentBoards = [];
      return [];
    }
    cachedRecentBoards = [...new Set(data.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, recentBoardLimit);
    return [...cachedRecentBoards];
  } catch {
    cachedRecentBoards = [];
    return [];
  }
}
function persistRecentBoards(ids: string[]): string[] {
  cachedRecentBoards = [...ids];
  try {
    localStorage.setItem(recentBoardsKey, JSON.stringify(ids));
    recentBoardsUnpersisted = false;
  } catch {
    recentBoardsUnpersisted = true;
  }
  return [...ids];
}
export function recordRecentBoard(id: string): string[] {
  if (!id) return readRecentBoards();
  const ids = [id, ...readRecentBoards().filter((recent) => recent !== id)].slice(0, recentBoardLimit);
  return persistRecentBoards(ids);
}
export function removeRecentBoard(id: string): string[] {
  const ids = readRecentBoards().filter((recent) => recent !== id);
  return persistRecentBoards(ids);
}
function workspaceFromStored(data: unknown): Workspace | null {
  // A missing record (nothing stored yet) is distinct from a present but
  // malformed one: the former returns null, the latter throws, so strict
  // callers never adopt an empty workspace over corrupt storage. The
  // lenient startup read catches the throw and falls back as before.
  if (data === undefined) return null;
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray((data as { boards?: unknown }).boards)
  ) {
    throw new Error("Stored workspace is malformed.");
  }
  const stored = data as { boards: unknown[]; active?: string };
  const boards = stored.boards.map((b) => ({
    ...validateBoard(b),
    id: (b as { id: string }).id,
  }));
  return {
    boards,
    active: boards.some((b) => b.id === stored.active)
      ? stored.active!
      : boards[0]?.id || "",
  };
}
// Reads the localStorage fallback, returning null when nothing was stored
// there. Throws when storage cannot be read or holds corrupt data, so
// callers that must distinguish a failure from a genuinely empty
// workspace can do so (see readWorkspaceStrict).
function readLegacyStrict(): Workspace | null {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return null;
  return workspaceFromStored(JSON.parse(raw));
}
export function readLegacy(): Workspace {
  try {
    return readLegacyStrict() ?? initialWorkspace();
  } catch {}
  return initialWorkspace();
}
const openDB = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("rtboard", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("workspace");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
// Returns null when IndexedDB holds no workspace yet; throws when the
// read itself fails, keeping "unreadable" distinct from "empty".
async function readWorkspaceFromIndexedDB(): Promise<Workspace | null> {
  const db = await openDB();
  try {
    const data = await new Promise<unknown>((resolve, reject) => {
      const req = db
        .transaction("workspace")
        .objectStore("workspace")
        .get("current");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return workspaceFromStored(data);
  } finally {
    db.close();
  }
}
export async function readWorkspace() {
  try {
    const fromDb = await readWorkspaceFromIndexedDB();
    if (fromDb) return fromDb;
  } catch {}
  return readLegacy();
}
// Like readWorkspace, but rejects instead of reporting an empty workspace
// when storage could not be read. Cross-tab reconciliation must abort on
// a failed read rather than adopt (and then autosave) "no boards"; the
// non-strict read above remains the app-startup path, where falling back
// to an empty workspace is the pre-existing behaviour.
export async function readWorkspaceStrict(): Promise<Workspace> {
  let indexedDbError: unknown;
  try {
    const fromDb = await readWorkspaceFromIndexedDB();
    if (fromDb) return fromDb;
  } catch (error) {
    indexedDbError = error;
  }
  // Throws if the fallback cannot be read or is corrupt.
  const legacy = readLegacyStrict();
  if (legacy) return legacy;
  // Nothing in the fallback either: if IndexedDB failed, the workspace it
  // may hold is unknown, so surface that instead of claiming it is empty.
  if (indexedDbError) throw indexedDbError;
  return initialWorkspace();
}
export async function saveWorkspace(workspace: Workspace) {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("workspace", "readwrite");
      tx.objectStore("workspace").put(workspace, "current");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    try {
      localStorage.removeItem(storageKey);
    } catch {}
  } catch {
    localStorage.setItem(storageKey, JSON.stringify(workspace));
  }
  // Only reached when the workspace was actually persisted (IndexedDB or
  // the localStorage fallback): tell other tabs so they reload instead of
  // overwriting this save with stale state. A failed fallback write throws
  // above and never broadcasts.
  notifyWorkspaceSaved();
}
