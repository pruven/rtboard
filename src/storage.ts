import { type Workspace, initialWorkspace, validateBoard } from "./model";
export const storageKey = "rtboard.workspace.v1";
export const recentBoardsKey = "rtboard.recentBoards.v1";
export const recentBoardLimit = 8;
export function readRecentBoards(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(recentBoardsKey) || "null");
    if (!Array.isArray(data)) return [];
    return [...new Set(data.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, recentBoardLimit);
  } catch {
    return [];
  }
}
export function recordRecentBoard(id: string): string[] {
  if (!id) return readRecentBoards();
  const ids = [id, ...readRecentBoards().filter((recent) => recent !== id)].slice(0, recentBoardLimit);
  try {
    localStorage.setItem(recentBoardsKey, JSON.stringify(ids));
  } catch {}
  return ids;
}
export function removeRecentBoard(id: string): string[] {
  const ids = readRecentBoards().filter((recent) => recent !== id);
  try {
    localStorage.setItem(recentBoardsKey, JSON.stringify(ids));
  } catch {}
  return ids;
}
export function readLegacy(): Workspace {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (data && Array.isArray(data.boards)) {
      const boards = data.boards.map((b: unknown) => {
        const board = validateBoard(b);
        return { ...board, id: (b as { id: string }).id };
      });
      return {
        boards,
        active: boards.some((b: { id: string }) => b.id === data.active)
          ? data.active
          : boards[0]?.id || "",
      };
    }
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
export async function readWorkspace() {
  try {
    const db = await openDB();
    const data = await new Promise<Workspace>((resolve, reject) => {
      const req = db
        .transaction("workspace")
        .objectStore("workspace")
        .get("current");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (data && Array.isArray(data.boards)) {
      const boards = data.boards.map((b) => ({
        ...validateBoard(b),
        id: b.id,
      }));
      return {
        boards,
        active: boards.some((b) => b.id === data.active)
          ? data.active
          : boards[0]?.id || "",
      };
    }
  } catch {}
  return readLegacy();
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
}
