import { registerCommand } from "../commands/registry";
import type { PaintDoc, Shape } from "../doc";
import { roomLoaded } from "../persist";
import { type Bounds, unionBounds } from "../raster/shape";
import { type Camera, fitCamera, worldToScreen } from "../render/camera";
import { onRoomOpen } from "../room";
import type { Presence } from "../sync/presence";
import { createDialog } from "./dialog";
import { BOT_ART, iconImage, pixelIcon } from "./icon";
import { setState } from "./store";

// The session activity feed (SPEC "Activity"): the last live edit batches in this tab, in memory
// only, so someone can find and undo a peer's or agent's batch that local undo cannot reach.

export const MAX_ACTIVITY = 25;
/** Consecutive batches by the same actor this close together are one entry. */
export const COALESCE_MS = 1000;
/** Remote batches this close to loading or to someone arriving are catch-up sync, not edits. */
export const CATCHUP_MS = 2000;

export type Author = { name: string; agent?: true };

export type ActivityEntry = {
  /** When the entry's newest batch landed, ms since epoch. */
  at: number;
  local: boolean;
  author?: Author;
  added: Set<string>;
  changed: Set<string>;
  removed: Set<string>;
  /** Union of the added and changed shapes' bounds as they were edited. */
  bounds?: Bounds | undefined;
  background: boolean;
};

export type ActivityHost = {
  /** Who this tab's edits are by. */
  identity(): Author;
  /** Everyone else here now. */
  people(): readonly { peer: string; name: string; agent?: true | undefined }[];
  onPeople(fn: () => void): () => void;
  now?: () => number;
};

type Pending = Pick<ActivityEntry, "added" | "changed" | "removed" | "background">;

const author = ({ name, agent }: { name: string; agent?: true | undefined }): Author =>
  agent ? { name, agent } : { name };

/** A shape's optional `by` stamp, when it has a usable one. */
function stamp(doc: PaintDoc, id: string): Author | undefined {
  const by = (doc.get(id) as { by?: unknown } | undefined)?.by;
  if (typeof by !== "object" || by === null) return undefined;
  const { name, agent } = by as { name?: unknown; agent?: unknown };
  return typeof name === "string"
    ? author({ name, agent: agent === true || undefined })
    : undefined;
}

const sameAuthor = (a?: Author, b?: Author) => a?.name === b?.name && a?.agent === b?.agent;

const union = (a: Bounds | undefined, b: Bounds | undefined): Bounds | undefined =>
  a && b
    ? {
        x0: Math.min(a.x0, b.x0),
        y0: Math.min(a.y0, b.y0),
        x1: Math.max(a.x1, b.x1),
        y1: Math.max(a.y1, b.y1),
      }
    : (a ?? b);

/** Folds `batch` into `entry`; a shape added then removed nets out. */
function merge(entry: Pending, batch: Pending): void {
  for (const id of batch.added) entry.added.add(id);
  for (const id of batch.changed) if (!entry.added.has(id)) entry.changed.add(id);
  for (const id of batch.removed) {
    if (entry.added.delete(id)) continue;
    entry.changed.delete(id);
    entry.removed.add(id);
  }
  entry.background ||= batch.background;
}

const isEmpty = (entry: Pending) =>
  !entry.added.size && !entry.changed.size && !entry.removed.size && !entry.background;

/**
 * Records the open document's live edit batches, newest first. `open` switches documents and
 * clears the feed; nothing applied before `loaded` resolves is recorded.
 */
export function createActivity(host: ActivityHost) {
  const now = host.now ?? Date.now;
  let entries: ActivityEntry[] = [];
  let doc: PaintDoc | undefined;
  let stop = () => {};
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const fn of listeners) fn();
  };
  const remoteListeners = new Set<(entry: ActivityEntry, bounds: Bounds | undefined) => void>();

  let peers = new Set(host.people().map((p) => p.peer));
  /** When stored state finished loading or someone last arrived; catch-up follows either. */
  let settledAt = Number.NEGATIVE_INFINITY;
  host.onPeople(() => {
    const next = new Set(host.people().map((p) => p.peer));
    const arrived = [...next].some((peer) => !peers.has(peer));
    peers = next;
    if (!arrived) return;
    settledAt = now();
    // Catch-up from a peer can land just before its presence does.
    const kept = entries.filter((e) => e.local || e.at < settledAt - CATCHUP_MS);
    if (kept.length === entries.length) return;
    entries = kept;
    changed();
  });

  function record(target: PaintDoc, batch: Pending, local: boolean): void {
    const at = now();
    if (isEmpty(batch) || (!local && at - settledAt < CATCHUP_MS)) return;
    const ids = [...batch.added, ...batch.changed];
    const by = local
      ? author(host.identity())
      : (ids.map((id) => stamp(target, id)).find(Boolean) ??
        (peers.size === 1 ? author(host.people()[0] ?? { name: "" }) : undefined));
    const bounds = unionBounds(ids.flatMap((id) => target.get(id) ?? []));
    const newest = entries[0];
    let entry: ActivityEntry | undefined;
    if (
      newest &&
      newest.local === local &&
      sameAuthor(newest.author, by) &&
      at - newest.at <= COALESCE_MS
    ) {
      merge(newest, batch);
      newest.at = at;
      newest.bounds = union(newest.bounds, bounds);
      if (isEmpty(newest)) entries.shift();
      else entry = newest;
    } else {
      entry = {
        at,
        local,
        ...(by && { author: by }),
        added: new Set(),
        changed: new Set(),
        removed: new Set(),
        bounds,
        background: false,
      };
      merge(entry, batch);
      entries = [entry, ...entries].slice(0, MAX_ACTIVITY);
    }
    changed();
    if (!local && entry) for (const fn of remoteListeners) fn(entry, bounds);
  }

  return {
    /** Follows `next` from now on, forgetting the previous document's entries. */
    open(next: PaintDoc, loaded: Promise<void>): void {
      stop();
      doc = next;
      entries = [];
      let live = true;
      let ready = false;
      let pending: Pending | undefined;
      const batch = () => {
        pending ??= { added: new Set(), changed: new Set(), removed: new Set(), background: false };
        return pending;
      };
      const offShapes = next.subscribe(({ added, changed, removed }) =>
        merge(batch(), {
          added: new Set(added),
          changed: new Set(changed),
          removed: new Set(removed),
          background: false,
        }),
      );
      const offBackground = next.onBackground(() => {
        batch().background = true;
      });
      const { undoManager, ydoc } = next;
      // Observers have run by now, so one transaction is one batch.
      const onTransaction = (transaction: { local: boolean; origin: unknown }) => {
        const done = pending;
        pending = undefined;
        if (!done || !ready) return;
        if (!transaction.local) return record(next, done, false);
        // Local edits, undo, and redo; not the lobby's own enforcement.
        const { origin } = transaction;
        if (origin === undoManager || undoManager.trackedOrigins.has(origin)) {
          record(next, done, true);
        }
      };
      ydoc.on("afterTransaction", onTransaction);
      loaded.then(() => {
        if (!live) return;
        ready = true;
        settledAt = now();
      });
      stop = () => {
        live = false;
        offShapes();
        offBackground();
        ydoc.off("afterTransaction", onTransaction);
      };
      changed();
    },
    entries: (): readonly ActivityEntry[] => entries,
    /** The entry's added and changed shapes that still exist, in its order. */
    surviving(entry: ActivityEntry): Shape[] {
      const current = doc;
      return current
        ? [...entry.added, ...entry.changed].flatMap((id) => current.get(id) ?? [])
        : [];
    },
    onChange(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Calls `fn` with each recorded remote batch's entry and the batch's own bounds. */
    onRemote(fn: (entry: ActivityEntry, bounds: Bounds | undefined) => void): () => void {
      remoteListeners.add(fn);
      return () => remoteListeners.delete(fn);
    },
  };
}

export type Activity = ReturnType<typeof createActivity>;

const count = (n: number, verb: string) => `${verb} ${n} shape${n === 1 ? "" : "s"}`;

/** "added 5 shapes, removed 1 shape". */
export function summary(entry: ActivityEntry): string {
  const parts: string[] = [];
  if (entry.added.size) parts.push(count(entry.added.size, "added"));
  if (entry.changed.size) parts.push(count(entry.changed.size, "edited"));
  if (entry.removed.size) parts.push(count(entry.removed.size, "removed"));
  if (entry.background) parts.push("changed background");
  return parts.join(", ");
}

/** The status-bar notice for a remote entry: "Robo added 5 shapes", else "Added 5 shapes". */
export function notice(entry: ActivityEntry): string {
  const text = summary(entry);
  const name = entry.author?.name;
  return name ? `${name} ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
}

const clock = (at: number) => {
  const date = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

type View = {
  getCamera(): Camera;
  setCamera(camera: Camera): void;
  getSize(): [width: number, height: number];
  getDpr(): number;
  /** Briefly outlines world `bounds` on the canvas overlay. */
  highlight(bounds: Bounds): void;
};

/** Centers `bounds` at the current zoom, zooming out only when it would not fit. */
function show(view: View, bounds: Bounds): void {
  const [w, h] = view.getSize();
  view.setCamera(fitCamera(bounds, w, h, view.getDpr(), view.getCamera().zoom));
}

function visible(view: View, bounds: Bounds): boolean {
  const camera = view.getCamera();
  const [w, h] = view.getSize();
  const [x0, y0] = worldToScreen(camera, bounds.x0, bounds.y0);
  const [x1, y1] = worldToScreen(camera, bounds.x1, bounds.y1);
  return x0 >= 0 && y0 >= 0 && x1 <= w && y1 <= h;
}

/**
 * Room → Activity…: the feed for the open room, with Show and Select per entry. Each live remote
 * batch also flashes its bounds on `view` and shows a `notify` notice.
 */
export function bindActivity(view: View, presence: Presence, notify: (text: string) => void): void {
  const feed = createActivity({
    identity: () => presence.identity,
    people: () => presence.people(),
    onPeople: (fn) => presence.onChange(fn),
  });
  onRoomOpen((room) => feed.open(room.doc, roomLoaded(room)));
  feed.onRemote((entry, bounds) => {
    if (bounds) view.highlight(bounds);
    notify(notice(entry));
  });

  const botIcon = pixelIcon(BOT_ART);
  let dialog: HTMLDialogElement | undefined;
  let list: HTMLElement;

  const button = (label: string, disabled: boolean, run: () => void) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "dialog-button activity-button";
    node.textContent = label;
    node.disabled = disabled;
    node.addEventListener("click", () => {
      dialog?.close();
      run();
    });
    return node;
  };

  const select = (entry: ActivityEntry) => {
    const shapes = feed.surviving(entry);
    if (!shapes.length) return;
    setState({ tool: "select", selection: shapes.map((s) => s.id) });
    const bounds = unionBounds(shapes);
    if (bounds && !visible(view, bounds)) show(view, bounds);
  };

  const render = () => {
    if (!dialog?.open) return;
    const entries = feed.entries();
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "dialog-note";
      empty.textContent = "No edits in this session yet.";
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(
      ...entries.map((entry) => {
        const row = document.createElement("li");
        row.className = "activity-row";
        const time = document.createElement("span");
        time.textContent = clock(entry.at);
        const who = document.createElement("span");
        who.className = "activity-who";
        if (entry.author?.agent) who.append(iconImage(botIcon));
        who.append(entry.author?.name ?? "Someone");
        const what = document.createElement("span");
        what.className = "activity-what";
        what.textContent = summary(entry);
        const { bounds } = entry;
        row.append(
          time,
          who,
          what,
          button("Show", !bounds, () => bounds && show(view, bounds)),
          button("Select", feed.surviving(entry).length === 0, () => select(entry)),
        );
        return row;
      }),
    );
  };
  feed.onChange(render);

  const open = () => {
    if (!dialog) {
      const built = createDialog("Activity");
      dialog = built.dialog;
      list = document.createElement("ul");
      list.className = "activity";
      built.body.append(list);
    }
    if (!dialog.open) dialog.showModal();
    render();
  };

  registerCommand(
    {
      id: "room.activity",
      label: "Activity…",
      hint: "Shows recent edits in this session.",
      menu: "Room",
      run: open,
    },
    "room.set-name",
  );
}
