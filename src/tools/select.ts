import { commandsChanged, registerCommand } from "../commands/registry";
import type { PaintDoc, Shape } from "../doc";
import { type Bounds, shapeBounds } from "../raster/shape";
import { pixelIcon } from "../ui/icon";
import { getState, setState, subscribe } from "../ui/store";
import type { DrawHost } from "./draw";
import { HIT_TOLERANCE, hitTest, intersects } from "./hit";
import type { Point, Tool, ToolEvent } from "./registry";

/** What the select tool needs beyond drawing: the zoom, the hit index, and the overlay. */
export type SelectHost = DrawHost & {
  zoom(): number;
  /** Committed shapes whose bounds overlap `b`, in stacking order. */
  query(b: Bounds): Shape[];
  /** Committed shapes to leave out while drafts stand in for them. */
  setHidden(ids: ReadonlySet<string>): void;
  /** World rectangles to outline with the dashed marquee. */
  setOverlay(rects: readonly Bounds[]): void;
};

type Gesture = {
  start: Point;
  end: Point;
  shift: boolean;
  /** Hit tolerance and drag threshold, world px. */
  radius: number;
  hit: Shape | undefined;
  /** Press until the pointer travels past `radius`, then a move or a marquee. */
  mode: "press" | "move" | "marquee";
  /** The shapes being moved, as they were at the press. */
  moving: Shape[];
};

const blank = ".".repeat(16);

const deleteIcon = pixelIcon(
  Array.from({ length: 16 }, (_, y) => {
    if (y < 3 || y > 12) return blank;
    const row = [...blank];
    row[y] = row[y + 1] = row[15 - y] = row[14 - y] = "k";
    return row.join("");
  }),
);

const offset = (b: Bounds, dx: number, dy: number): Bounds => ({
  x0: b.x0 + dx,
  y0: b.y0 + dy,
  x1: b.x1 + dx,
  y1: b.y1 + dy,
});

/** The pixels from `a` to `b`, both included. */
const span = (a: Point, b: Point): Bounds => ({
  x0: Math.min(a[0], b[0]),
  y0: Math.min(a[1], b[1]),
  x1: Math.max(a[0], b[0]) + 1,
  y1: Math.max(a[1], b[1]) + 1,
});

const select = (selection: readonly string[]) => setState({ selection });

/**
 * Tap selects the topmost shape under the pointer, Shift+tap toggles it, a drag from empty canvas
 * selects every shape the marquee touches, and a drag from a shape moves the selection. Nothing
 * changes until the pointer lifts, so a cancelled gesture leaves the selection and document alone.
 */
export function selectTool(host: SelectHost): {
  tool: Tool;
  attach(doc: PaintDoc): () => void;
  registerCommands(): void;
} {
  let gesture: Gesture | undefined;
  /** Whether the overlay shows anything, so an empty one is not sent again. */
  let shown = false;

  const delta = (g: Gesture): Point => [g.end[0] - g.start[0], g.end[1] - g.start[1]];

  const paintOverlay = () => {
    const g = gesture;
    const [dx, dy] = g?.mode === "move" ? delta(g) : [0, 0];
    const ids =
      g?.mode === "move"
        ? g.moving.map((s) => s.id)
        : g?.mode === "marquee" && !g.shift
          ? []
          : getState().selection;
    const rects: Bounds[] = [];
    for (const id of ids) {
      const shape = host.doc.get(id);
      const b = shape && shapeBounds(shape);
      if (b) rects.push(offset(b, dx, dy));
    }
    if (g?.mode === "marquee") rects.push(span(g.start, g.end));
    if (!rects.length && !shown) return;
    shown = rects.length > 0;
    host.setOverlay(rects);
  };

  const update = (event: ToolEvent) => {
    const g = gesture;
    if (!g) return;
    g.end = [event.x, event.y];
    if (g.mode === "press") {
      const [dx, dy] = delta(g);
      if (Math.hypot(dx, dy) < g.radius) return;
      if (g.hit) {
        const { selection } = getState();
        const ids = selection.includes(g.hit.id)
          ? selection
          : g.shift
            ? [...selection, g.hit.id]
            : [g.hit.id];
        const set = new Set(ids);
        g.moving = host.doc.shapes().filter((s) => set.has(s.id));
        g.mode = "move";
        host.setHidden(set);
      } else {
        g.mode = "marquee";
      }
    }
    if (g.mode === "move") {
      const [dx, dy] = delta(g);
      host.setDrafts(g.moving.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })));
    }
    paintOverlay();
  };

  const end = () => {
    if (gesture?.mode === "move") {
      host.setDrafts([]);
      host.setHidden(new Set());
    }
    gesture = undefined;
    paintOverlay();
  };

  const tool: Tool = {
    id: "select",
    label: "Select",
    shortcut: "V",
    options: [],
    actions: [{ command: "edit.delete", icon: deleteIcon }],
    icon: pixelIcon([
      blank,
      blank,
      ".k.k.k.k.k.k.k..",
      blank,
      ".k...........k..",
      blank,
      ".k...........k..",
      blank,
      ".k...........k..",
      blank,
      ".k...........k..",
      blank,
      ".k...........k..",
      blank,
      ".k.k.k.k.k.k.k..",
      blank,
    ]),
    down(event) {
      if (event.button === "eraser") return;
      const radius = HIT_TOLERANCE[event.pointer] / host.zoom();
      // The pointer is somewhere in pixel (x, y); its center is never more than half a pixel off.
      const x = event.x + 0.5;
      const y = event.y + 0.5;
      const near = host.query({
        x0: Math.floor(x - radius),
        y0: Math.floor(y - radius),
        x1: Math.floor(x + radius) + 1,
        y1: Math.floor(y + radius) + 1,
      });
      gesture = {
        start: [event.x, event.y],
        end: [event.x, event.y],
        shift: event.shift,
        radius,
        hit: hitTest(near, x, y, radius),
        mode: "press",
        moving: [],
      };
    },
    move: update,
    up(event) {
      const g = gesture;
      if (!g) return;
      update(event);
      // Settle first, so listeners of the selection see no gesture in progress.
      end();
      const { selection } = getState();
      if (g.mode === "move") {
        const [dx, dy] = delta(g);
        if (dx || dy) {
          const { doc } = host;
          doc.batch(() => {
            for (const s of g.moving) doc.patch(s.id, { x: s.x + dx, y: s.y + dy });
          });
        }
        select(g.moving.map((s) => s.id));
      } else if (g.mode === "marquee") {
        const b = span(g.start, g.end);
        const hits = host
          .query(b)
          .filter((s) => intersects(s, b))
          .map((s) => s.id);
        select(g.shift ? [...new Set([...selection, ...hits])] : hits);
      } else if (g.hit) {
        const id = g.hit.id;
        if (!g.shift) select([id]);
        else if (selection.includes(id)) select(selection.filter((s) => s !== id));
        else select([...selection, id]);
      } else if (!g.shift) {
        select([]);
      }
    },
    cancel: end,
  };

  // The selection lasts while the tool does and never names a deleted shape.
  subscribe(() => {
    const { tool: active, selection } = getState();
    if (active !== tool.id && selection.length) select([]);
    else paintOverlay();
  });
  const selected = () => !gesture && getState().selection.length > 0;

  return {
    tool,
    /**
     * Follows `doc`, the host's document from now on, until the returned function is called.
     * Whatever was selected or in progress belonged to the previous document and is dropped.
     */
    attach(doc) {
      if (gesture) end();
      select([]);
      return doc.subscribe(({ removed }) => {
        const { selection } = getState();
        if (removed.some((id) => selection.includes(id))) {
          select(selection.filter((id) => !removed.includes(id)));
        } else {
          paintOverlay();
        }
        commandsChanged();
      });
    },
    /** Registers Delete, Select all, and Deselect; call after the history commands for menu order. */
    registerCommands() {
      // Enabled state follows the selection.
      subscribe(commandsChanged);
      registerCommand({
        id: "edit.delete",
        label: "Delete",
        hint: "Deletes the selection.",
        menu: "Edit",
        shortcut: ["Delete", "Backspace"],
        enabled: selected,
        run: () => {
          const ids = getState().selection;
          const { doc } = host;
          doc.batch(() => {
            for (const id of ids) doc.remove(id);
          });
        },
      });
      registerCommand({
        id: "edit.select-all",
        label: "Select all",
        hint: "Selects the whole picture.",
        menu: "Edit",
        shortcut: "Ctrl+A",
        enabled: () => !gesture && host.doc.shapes().length > 0,
        run: () => setState({ tool: tool.id, selection: host.doc.shapes().map((s) => s.id) }),
      });
      registerCommand({
        id: "edit.deselect",
        label: "Deselect",
        hint: "Clears the selection.",
        shortcut: "Escape",
        enabled: selected,
        run: () => select([]),
      });
    },
  };
}
