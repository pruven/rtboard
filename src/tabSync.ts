// Cross-tab guard for the workspace saved in IndexedDB.
//
// Every successful save broadcasts a small "workspace-saved" message so
// other open tabs can reload the latest version instead of silently
// overwriting it with their stale in-memory copy on their next autosave.
// The message carries no board data: receivers re-read storage, which is
// already the source of truth. BroadcastChannel is a pure browser API and
// is not available everywhere (older browsers, some embedded webviews), so
// every entry point fails open to plain single-tab behaviour.

export const workspaceSyncChannel = "rtboard.workspace-sync.v1";

export type WorkspaceSyncMessage = {
  type: "workspace-saved";
  senderId: string;
  savedAt: number;
};

// One id per tab (per module instance). BroadcastChannel never delivers a
// message to the posting channel itself, but a tab may hold more than one
// channel object, so receivers also drop messages carrying their own id.
let ownTabId: string | null = null;
export function currentTabId(): string {
  if (!ownTabId) {
    ownTabId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return ownTabId;
}

export function isWorkspaceSyncMessage(
  value: unknown,
): value is WorkspaceSyncMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<WorkspaceSyncMessage>;
  return (
    message.type === "workspace-saved" &&
    typeof message.senderId === "string" &&
    message.senderId.length > 0 &&
    typeof message.savedAt === "number"
  );
}

type Listener = (message: WorkspaceSyncMessage) => void;
const listeners = new Set<Listener>();

// A single channel per tab, kept open for the tab's lifetime: closing it
// after each post could drop the queued message, and receivers must stay
// subscribed for as long as the app is mounted.
let channel: BroadcastChannel | null | undefined;
function sharedChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(workspaceSyncChannel);
  } catch {
    channel = null;
  }
  channel?.addEventListener("message", dispatch);
  return channel;
}

function dispatch(event: MessageEvent) {
  const message: unknown = event.data;
  if (!isWorkspaceSyncMessage(message)) return;
  if (message.senderId === currentTabId()) return;
  for (const listener of [...listeners]) listener(message);
}

export function notifyWorkspaceSaved(savedAt = Date.now()): void {
  const tab = sharedChannel();
  if (!tab) return;
  try {
    const message: WorkspaceSyncMessage = {
      type: "workspace-saved",
      senderId: currentTabId(),
      savedAt,
    };
    tab.postMessage(message);
  } catch {
    // A failed broadcast must never turn a successful save into a failure.
  }
}

export function subscribeToWorkspaceSaves(listener: Listener): () => void {
  if (!sharedChannel()) return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
