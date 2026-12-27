import { IndexeddbPersistence } from "y-indexeddb";
import type * as Y from "yjs";
import { unionBounds } from "./raster/shape";
import { type Camera, fitCamera } from "./render/camera";
import { deriveName, LOBBY, onRoomClose, onRoomOpen, type Room } from "./room";

// A local replica of every visited room (SPEC "Networking"), named from the derived storage name
// so neither IndexedDB nor localStorage holds a room id.

const INDEX_KEY = "paint:rooms";
const CAMERA_PREFIX = "paint:camera:";
const CAMERA_SAVE_MS = 500;
/** The closest a first visit zooms in to fit a room's content. */
const ARRIVAL_MAX_ZOOM = 2;
export const ROOM_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Storage name → when the room was last opened (ms since epoch). */
export type RoomIndex = Record<string, number>;

type View = {
  getCamera(): Camera;
  setCamera(camera: Camera, rest?: boolean): void;
  onCamera(fn: (camera: Camera) => void): () => void;
  /** CSS px. */
  getSize(): [width: number, height: number];
  getDpr(): number;
};

const loaded = new WeakMap<Room, Promise<void>>();
const stores = new WeakMap<Room, RoomStore>();

/** Small values kept in the room's replica database, so they live and die with the replica. */
export type RoomStore = Pick<IndexeddbPersistence, "get" | "set">;

/** Resolves once the room's stored state is applied (or cannot be), or the room has closed. */
export function roomLoaded(room: Room): Promise<void> {
  return loaded.get(room) ?? Promise.resolve();
}

/** The room's replica store once loaded; undefined when storage is unavailable. */
export async function roomStore(room: Room): Promise<RoomStore | undefined> {
  await roomLoaded(room);
  return stores.get(room);
}

/** Storage names to delete: rooms not opened within `ROOM_TTL_MS` of `now`, never `keep`. */
export function staleRooms(index: RoomIndex, now: number, keep: string): string[] {
  return Object.entries(index)
    .filter(([name, opened]) => name !== keep && now - opened > ROOM_TTL_MS)
    .map(([name]) => name);
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: persistence is best effort.
  }
}

function readCamera(name: string): Camera | undefined {
  const value = readJson(CAMERA_PREFIX + name) as Partial<Camera> | null;
  if (!value) return undefined;
  const { x, y, zoom } = value;
  if (![x, y, zoom].every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  return { x, y, zoom } as Camera;
}

/** Marks `name` opened now and deletes rooms that have gone unopened too long. */
function touchAndPrune(name: string, prune: boolean): void {
  const now = Date.now();
  const index = { ...(readJson(INDEX_KEY) as RoomIndex | null) };
  index[name] = now;
  if (prune) {
    for (const stale of staleRooms(index, now, name)) {
      delete index[stale];
      localStorage.removeItem(CAMERA_PREFIX + stale);
      indexedDB.deleteDatabase(stale);
    }
  }
  writeJson(INDEX_KEY, index);
}

function requestPersist(): void {
  navigator.storage?.persist?.().catch(() => {});
}

/**
 * A first visit fits the camera to the content once the first sync completes, unless the visitor
 * has started drawing; with nothing to show it stays put. Returns a function that stops waiting.
 */
function arrive(room: Room, view: View, db?: IndexeddbPersistence): () => void {
  const ydoc = room.doc.ydoc;
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    ydoc.off("afterTransaction", onTransaction);
    room.doc.undoManager.off("stack-item-added", stop);
  };
  const fit = () => {
    stop();
    const bounds = unionBounds(room.doc.shapes());
    if (!bounds) return;
    const [width, height] = view.getSize();
    view.setCamera(fitCamera(bounds, width, height, view.getDpr(), ARRIVAL_MAX_ZOOM));
  };
  // Any remote transaction but the stored state loading is sync. The fit runs in a task of its own
  // so a large first sync does not grow into one longer main-thread task.
  const onTransaction = (transaction: Y.Transaction) => {
    if (transaction.local || transaction.origin === db || timer) return;
    timer = window.setTimeout(fit);
  };
  ydoc.on("afterTransaction", onTransaction);
  room.doc.undoManager.on("stack-item-added", stop);
  return stop;
}

/** Keeps each open room but the lobby's document and camera in local storage until it closes. */
export function startPersistence(view: View): void {
  const closers = new Map<Room, () => void>();
  let pruned = false;
  let persistRequested = false;

  onRoomOpen((room) => {
    // Nothing of the lobby is stored: it is empty when nobody is there (SPEC "Public lobby").
    if (room.id === LOBBY) {
      closers.set(room, arrive(room, view));
      return;
    }
    let closed = false;
    let cleanup = () => {};
    let resolveLoaded = () => {};
    loaded.set(room, new Promise((resolve) => (resolveLoaded = resolve)));

    // Lowers the odds of eviction (Safari clears site data after seven idle days).
    const onCommit = () => {
      if (persistRequested) return;
      persistRequested = true;
      requestPersist();
    };
    room.doc.undoManager.on("stack-item-added", onCommit);

    closers.set(room, () => {
      closed = true;
      room.doc.undoManager.off("stack-item-added", onCommit);
      cleanup();
      resolveLoaded();
    });

    deriveName(room.id, "indexeddb")
      .then((name) => {
        if (closed) return;
        try {
          touchAndPrune(name, !pruned);
        } catch {
          // Storage blocked: keep the replica, skip the index.
        }
        pruned = true;

        const db = new IndexeddbPersistence(name, room.doc.ydoc);
        db.whenSynced.then(() => {
          stores.set(room, db);
          resolveLoaded();
        });
        db._db.catch(resolveLoaded);

        const saved = readCamera(name);
        // Saved at rest already; pass rest=false so an unsized canvas cannot nudge the origin.
        if (saved) view.setCamera(saved, false);
        const stopArrival = saved ? () => {} : arrive(room, view, db);
        let timer = 0;
        const save = () => {
          clearTimeout(timer);
          timer = 0;
          writeJson(CAMERA_PREFIX + name, view.getCamera());
        };
        const flush = () => {
          if (timer) save();
        };
        const offCamera = view.onCamera(() => {
          clearTimeout(timer);
          timer = window.setTimeout(save, CAMERA_SAVE_MS);
        });
        addEventListener("pagehide", flush);

        cleanup = () => {
          stopArrival();
          flush();
          offCamera();
          removeEventListener("pagehide", flush);
          stores.delete(room);
          db.destroy().catch(() => {});
        };
      })
      .catch(() => resolveLoaded());
  });

  onRoomClose((room) => {
    closers.get(room)?.();
    closers.delete(room);
  });
}
