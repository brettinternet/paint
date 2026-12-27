import { commandsChanged, registerCommand } from "../commands/registry";
import { type PaintDoc, regroup, type Shape } from "../doc";
import { type Bounds, shapeBounds, unionBounds } from "../raster/shape";
import type { OverlayRect } from "../render/renderer";
import { mirror, pixelIcon } from "../ui/icon";
import { getState, setState, subscribe } from "../ui/store";
import { type DrawHost, option } from "./draw";
import { HIT_TOLERANCE, hitTest, intersects, touches } from "./hit";
import type { Point, Tool, ToolEvent, ToolOption } from "./registry";

/** What the select tool needs beyond drawing: the zoom, the hit index, and the overlay. */
export type SelectHost = DrawHost & {
  zoom(): number;
  /** Committed shapes whose bounds overlap `b`, in stacking order. */
  query(b: Bounds): Shape[];
  /** Committed shapes to leave out while drafts stand in for them. */
  setHidden(ids: ReadonlySet<string>): void;
  /** World rectangles to outline with the dashed marquee; locked shapes' drawn muted. */
  setOverlay(rects: readonly OverlayRect[]): void;
  /** The hover preview: a world rectangle to outline, and whether the pointer can grab a shape. */
  setHover(outline: Bounds | undefined, grab: boolean): void;
  /** The world point at the center of the viewport, where pastes land. */
  center(): Point;
  /** Optional OS clipboard image paste handler; returns whether an image was found and inserted. */
  pasteImage?: () => Promise<boolean>;
  /** Opens the context menu at world point `at`: command ids, `"-"` for a separator. */
  openMenu?(at: Point, items: readonly string[]): void;
};

type Gesture = {
  start: Point;
  end: Point;
  /** Shift at the press: the tap or marquee adds to the selection. */
  shift: boolean;
  /** Shift now: a move keeps to its longer axis. */
  axis: boolean;
  /** Alt at the press: a tap cycles through stacked shapes and a move drags copies. */
  alt: boolean;
  /** Ctrl or Cmd at the press: a drag is a marquee even from an unlocked shape. */
  marquee: boolean;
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

const copyIcon = pixelIcon([
  blank,
  ".kkkkkkkk.......",
  ".kwwwwwwk.......",
  ".kwkkkkwk.......",
  ".kwwwwwwk.......",
  ".kwkkkkkkkkk....",
  ".kwwwkwwwwwk....",
  ".kwkkkwkkkwk....",
  ".kwwwkwwwwwk....",
  ".kwwwkwkkkwk....",
  ".kkkkkwwwwwk....",
  ".....kwkkkwk....",
  ".....kwwwwwk....",
  ".....kkkkkkk....",
  blank,
  blank,
]);

const cutIcon = pixelIcon([
  blank,
  "....k.....k.....",
  "....k.....k.....",
  ".....k...k......",
  ".....k...k......",
  "......k.k.......",
  "......k.k.......",
  ".......k........",
  "......k.k.......",
  "...kkkk.kkkk....",
  "..k...k.k...k...",
  "..k...k.k...k...",
  "..k...k.k...k...",
  "...kkk...kkk....",
  blank,
  blank,
]);

const pasteIcon = pixelIcon([
  blank,
  "......kkkk......",
  "..kkkkk..kkkkk..",
  "..kookkkkkkook..",
  "..kooooooooook..",
  "..koowwwwwwook..",
  "..koowkkkkwook..",
  "..koowwwwwwook..",
  "..koowkkkkwook..",
  "..koowwwwwwook..",
  "..koowkkkwwook..",
  "..koowwwwwwook..",
  "..kooooooooook..",
  "..kkkkkkkkkkkk..",
  blank,
  blank,
]);

const duplicateIcon = pixelIcon([
  blank,
  ".kkkkkkk........",
  ".kgggggk........",
  ".kgggggk........",
  ".kggkkkkkkk.....",
  ".kggkgggggk.....",
  ".kggkgggggk.....",
  ".kkkkgggggk.....",
  "....kgggggk.....",
  "....kgggggk.....",
  "....kkkkkkk.....",
  blank,
  blank,
  blank,
  blank,
  blank,
]);

const frontIcon = pixelIcon([
  blank,
  ...Array<string>(4).fill(".kkkkkkkkkk....."),
  ".kkkkkkkkkkkkkk.",
  ...Array<string>(5).fill(".kkkkkkkkkkwwwk."),
  ...Array<string>(3).fill(".....kwwwwwwwwk."),
  ".....kkkkkkkkkk.",
  blank,
]);

const backIcon = pixelIcon([
  blank,
  ".kkkkkkkkkk.....",
  ...Array<string>(3).fill(".kwwwwwwwwk....."),
  ...Array<string>(5).fill(".kwwwwwwwwkkkkk."),
  ".kkkkkkkkkkkkkk.",
  ...Array<string>(4).fill(".....kkkkkkkkkk."),
  blank,
]);

const nudgeRight = [
  blank,
  blank,
  "........k.......",
  "........kk......",
  "........kkk.....",
  "........kkkk....",
  "..kkkkkkkkkkk...",
  "..kkkkkkkkkkkk..",
  "..kkkkkkkkkkkk..",
  "..kkkkkkkkkkk...",
  "........kkkk....",
  "........kkk.....",
  "........kk......",
  "........k.......",
  blank,
  blank,
];
const nudgeDown = nudgeRight.map((_, y) => nudgeRight.map((row) => row[y]).join(""));

const groupIcon = pixelIcon([
  blank,
  ".k.k.k.k.k.k.k..",
  blank,
  ".k.kkkkk.....k..",
  "...kwwwk........",
  ".k.kwwwk.....k..",
  "...kwwkkkkk.....",
  ".k.kkkkkwwk..k..",
  "......kwwwk.....",
  ".k....kwwwk..k..",
  "......kkkkk.....",
  ".k...........k..",
  blank,
  ".k.k.k.k.k.k.k..",
  blank,
  blank,
]);

const ungroupIcon = pixelIcon([
  blank,
  blank,
  ".kkkkk..........",
  ...Array<string>(3).fill(".kwwwk.........."),
  ".kkkkk..........",
  blank,
  blank,
  "........kkkkk...",
  ...Array<string>(3).fill("........kwwwk..."),
  "........kkkkk...",
  blank,
  blank,
]);

const lockIcon = pixelIcon([
  blank,
  "......kkkk......",
  ".....k....k.....",
  "....k......k....",
  "....k......k....",
  "....k......k....",
  "...kkkkkkkkkk...",
  "...kyyyyyyyyk...",
  "...kyyyyyyyyk...",
  "...kyyyykyyyk...",
  "...kyyykkkyyk...",
  "...kyyyykyyyk...",
  "...kyyyykyyyk...",
  "...kyyyyyyyyk...",
  "...kkkkkkkkkk...",
  blank,
]);

/** Pixels a duplicate, a repeated paste, or a large nudge moves. */
const STEP = 8;

/** The touch stand-in for Shift on the nudge buttons. */
const nudgeStep: ToolOption = {
  key: "nudgeStep",
  label: "Nudge step",
  default: 1,
  toggle: true,
  choices: [
    { value: 1, label: "1px" },
    { value: STEP, label: `${STEP}px` },
  ],
};
/** Nudges closer together than this are one undo step. */
const NUDGE_BURST_MS = 500;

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

/** A second tap on the same shape within this many ms is a double-tap. */
const DOUBLE_TAP_MS = 500;

/**
 * Tap selects the topmost shape under the pointer, Shift+tap toggles it, a drag from empty canvas
 * selects every shape the marquee touches, and a drag from a shape moves the selection. Nothing
 * changes until the pointer lifts, so a cancelled gesture leaves the selection and document alone.
 * A double-tap on text passes it to `editText`. Locked shapes never move: a drag from one is a
 * marquee, the marquee and Select all skip them, and a tap selects one only to inspect or unlock.
 * Edits that change the selection (move, nudge, cut, delete, duplicate) apply to its unlocked part.
 * Selecting an unlocked shape selects its whole group; a double-tap selects just the one.
 * Modifiers: Alt+drag moves copies, Shift during a move keeps to one axis, Ctrl/Cmd+drag always
 * marquees, and Alt+tap cycles through the unlocked shapes stacked under the pointer. The secondary
 * button opens the context menu instead of starting a gesture.
 */
export function selectTool(
  host: SelectHost,
  editText?: (shape: Shape) => void,
): {
  tool: Tool;
  attach(doc: PaintDoc): () => void;
  registerCommands(): void;
  hasClipboard(): boolean;
  prefersShapes(): boolean;
  clearShapePreference(): void;
  pasteShapes(): boolean;
} {
  let gesture: Gesture | undefined;
  let lastTap: { id: string; time: number } | undefined;
  /** Whether the overlay shows anything, so an empty one is not sent again. */
  let shown = false;
  /** The last hover event, while a mouse or pen hovers the canvas with this tool active. */
  let hoverAt: ToolEvent | undefined;
  /** The hover preview last sent to the host. */
  let hoverShown: { outline: Bounds | undefined; grab: boolean } = {
    outline: undefined,
    grab: false,
  };

  /** Committed shapes near pixel (px, py), whose center is never more than half a pixel off. */
  const nearAt = (px: number, py: number, radius: number) => {
    const x = px + 0.5;
    const y = py + 0.5;
    const near = host.query({
      x0: Math.floor(x - radius),
      y0: Math.floor(y - radius),
      x1: Math.floor(x + radius) + 1,
      y1: Math.floor(y + radius) + 1,
    });
    return { near, p: [x, y] as Point };
  };

  /** Hit tolerance in world px and the topmost shape under `event`'s pointer. */
  const hitAt = (event: ToolEvent) => {
    const radius = HIT_TOLERANCE[event.pointer] / host.zoom();
    const { near, p } = nearAt(event.x, event.y, radius);
    return { radius, hit: hitTest(near, p[0], p[1], radius) };
  };

  /** The unlocked shapes under the gesture's press, topmost first. */
  const stackAt = (g: Gesture) => {
    const { near, p } = nearAt(g.start[0], g.start[1], g.radius);
    return near.filter((s) => !s.locked && touches(s, p, p, g.radius)).reverse();
  };

  /** The ids of `shapes` plus every unlocked shape sharing an unlocked one's group. */
  const withGroups = (shapes: readonly Shape[]): string[] => {
    const ids = new Set(shapes.map((s) => s.id));
    const groups = new Set(shapes.flatMap((s) => (!s.locked && s.group ? [s.group] : [])));
    if (groups.size) {
      for (const s of host.doc.shapes()) {
        if (!s.locked && s.group && groups.has(s.group)) ids.add(s.id);
      }
    }
    return [...ids];
  };

  /** Outlines the unlocked, unselected shape under the hover pointer; `move` over any unlocked one. */
  const paintHover = () => {
    const hit = hoverAt && !gesture ? hitAt(hoverAt).hit : undefined;
    const grab = hit !== undefined && !hit.locked;
    const outline = grab && !getState().selection.includes(hit.id) ? shapeBounds(hit) : undefined;
    const last = hoverShown;
    if (
      last.grab === grab &&
      last.outline?.x0 === outline?.x0 &&
      last.outline?.y0 === outline?.y0 &&
      last.outline?.x1 === outline?.x1 &&
      last.outline?.y1 === outline?.y1
    ) {
      return;
    }
    hoverShown = { outline, grab };
    host.setHover(outline, grab);
  };
  const endHover = () => {
    hoverAt = undefined;
    paintHover();
  };

  /** The pointer's travel, along the longer axis only while Shift constrains a move. */
  const delta = (g: Gesture): Point => {
    const dx = g.end[0] - g.start[0];
    const dy = g.end[1] - g.start[1];
    if (g.mode !== "move" || !g.axis) return [dx, dy];
    return Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy];
  };

  const paintOverlay = () => {
    const g = gesture;
    const [dx, dy] = g?.mode === "move" ? delta(g) : [0, 0];
    const ids =
      g?.mode === "move"
        ? g.moving.map((s) => s.id)
        : g?.mode === "marquee" && !g.shift
          ? []
          : getState().selection;
    const rects: OverlayRect[] = [];
    for (const id of ids) {
      const shape = host.doc.get(id);
      const b = shape && shapeBounds(shape);
      if (b) rects.push(shape.locked ? { ...b, locked: true } : offset(b, dx, dy));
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
    g.axis = event.shift;
    if (g.mode === "press") {
      const [dx, dy] = delta(g);
      if (Math.hypot(dx, dy) < g.radius) return;
      if (g.hit && !g.hit.locked && !g.marquee) {
        const { selection } = getState();
        const ids = selection.includes(g.hit.id)
          ? selection
          : g.shift
            ? [...selection, ...withGroups([g.hit])]
            : withGroups([g.hit]);
        const set = new Set(ids);
        g.moving = host.doc.shapes().filter((s) => set.has(s.id) && !s.locked);
        set.clear();
        for (const s of g.moving) set.add(s.id);
        g.mode = "move";
        // Copies leave the originals in place.
        if (!g.alt) host.setHidden(set);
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
    options: [nudgeStep],
    actions: [
      { command: "edit.cut", icon: cutIcon },
      { command: "edit.copy", icon: copyIcon },
      { command: "edit.paste", icon: pasteIcon },
      { command: "edit.duplicate", icon: duplicateIcon },
      { command: "edit.bring-to-front", icon: frontIcon },
      { command: "edit.send-to-back", icon: backIcon },
      { command: "edit.group", icon: groupIcon },
      { command: "edit.ungroup", icon: ungroupIcon },
      { command: "edit.delete", icon: deleteIcon },
      { command: "edit.nudge-left", icon: pixelIcon(mirror(nudgeRight)) },
      { command: "edit.nudge-up", icon: pixelIcon([...nudgeDown].reverse()) },
      { command: "edit.nudge-down", icon: pixelIcon(nudgeDown) },
      { command: "edit.nudge-right", icon: pixelIcon(nudgeRight) },
      { command: "edit.lock", icon: lockIcon },
    ],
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
      endHover();
      if (event.button === "eraser") return;
      if (event.button === "secondary") {
        openMenu(event);
        return;
      }
      gesture = {
        start: [event.x, event.y],
        end: [event.x, event.y],
        shift: event.shift,
        axis: event.shift,
        alt: event.alt,
        marquee: event.ctrl || event.meta,
        ...hitAt(event),
        mode: "press",
        moving: [],
      };
    },
    hover(event) {
      hoverAt = event;
      paintHover();
    },
    hoverLeave: endHover,
    move: update,
    up(event) {
      const g = gesture;
      if (!g) return;
      update(event);
      // Settle first, so listeners of the selection see no gesture in progress.
      end();
      const { selection } = getState();
      const previous = lastTap;
      lastTap = undefined;
      if (g.mode === "move") {
        const [dx, dy] = delta(g);
        if (g.alt && (dx || dy)) {
          place(g.moving, dx, dy);
          return;
        }
        if (dx || dy) {
          const { doc } = host;
          doc.batch(() => {
            for (const s of g.moving) doc.patch(s.id, { x: s.x + dx, y: s.y + dy });
          });
        }
        select(g.moving.map((s) => s.id));
      } else if (g.mode === "marquee") {
        const b = span(g.start, g.end);
        const hits = withGroups(host.query(b).filter((s) => !s.locked && intersects(s, b)));
        select(g.shift ? [...new Set([...selection, ...hits])] : hits);
      } else if (g.alt && cycle(g, selection)) {
        return;
      } else if (g.hit) {
        const id = g.hit.id;
        const now = performance.now();
        const double = previous?.id === id && now - previous.time < DOUBLE_TAP_MS;
        if (!double) lastTap = { id, time: now };
        if (double && !g.shift && g.hit.type === "text" && !g.hit.locked && editText) {
          editText(g.hit);
          return;
        }
        // A double-tap drills into a group: just the shape tapped.
        const ids = double ? [id] : withGroups([g.hit]);
        if (!g.shift) select(ids);
        else if (selection.includes(id)) select(selection.filter((s) => !ids.includes(s)));
        else select([...new Set([...selection, ...ids])]);
      } else if (!g.shift) {
        select([]);
      }
    },
    cancel: end,
  };

  /**
   * Alt+tap: when the selection is one of the shapes stacked under the press (with its group),
   * selects the next one down that would change it, wrapping to the top; otherwise the topmost.
   * Returns false, leaving the tap to the usual rules, when no unlocked shape is under it.
   */
  const cycle = (g: Gesture, selection: readonly string[]): boolean => {
    const stack = stackAt(g);
    if (!stack.length) return false;
    const same = (ids: readonly string[]) =>
      ids.length === selection.length && ids.every((id) => selection.includes(id));
    const sets = stack.map((s) => withGroups([s]));
    const current = sets.findIndex(same);
    let next = 0;
    if (current >= 0) {
      for (let i = 1; i < sets.length; i++) {
        const j = (current + i) % sets.length;
        if (!same(sets[j] as string[])) {
          next = j;
          break;
        }
      }
    }
    select(sets[next] as string[]);
    return true;
  };

  /**
   * The secondary button: selects what it pressed (an unlocked shape outside the selection with its
   * group; a locked shape alone; nothing on empty canvas) and opens the menu for it.
   */
  const openMenu = (event: ToolEvent) => {
    if (!host.openMenu) return;
    if (gesture) end();
    const { hit } = hitAt(event);
    const { selection } = getState();
    const lockedCount = host.doc.shapes().filter((s) => s.locked).length;
    let items: string[];
    if (hit?.locked) {
      select([hit.id]);
      items = ["edit.lock", ...(lockedCount > 1 ? ["edit.unlock-all"] : [])];
    } else if (hit) {
      if (!selection.includes(hit.id)) select(withGroups([hit]));
      items = [
        "edit.cut",
        "edit.copy",
        "edit.duplicate",
        "edit.delete",
        "-",
        "edit.bring-to-front",
        "edit.send-to-back",
        "-",
        ...(canGroup() ? ["edit.group"] : []),
        ...(canUngroup() ? ["edit.ungroup"] : []),
        "edit.lock",
      ];
    } else {
      select([]);
      items = ["edit.paste", "edit.select-all", ...(lockedCount ? ["-", "edit.unlock-all"] : [])];
    }
    host.openMenu([event.x, event.y], items);
  };

  // The selection lasts while the tool does and never names a deleted shape.
  subscribe(() => {
    const { tool: active, selection } = getState();
    if (active !== tool.id && hoverAt) endHover();
    if (active !== tool.id && selection.length) select([]);
    else {
      paintOverlay();
      paintHover();
    }
  });
  const selected = () => !gesture && getState().selection.length > 0;
  const selectedShapes = () => {
    const ids = new Set(getState().selection);
    return host.doc.shapes().filter((s) => ids.has(s.id));
  };
  /** The selected shapes edits may change: the unlocked ones. */
  const editableShapes = () => selectedShapes().filter((s) => !s.locked);
  const editable = () => !gesture && editableShapes().length > 0;
  const lockedSelected = () => selectedShapes().some((s) => s.locked);
  /** Two or more unlocked shapes are selected and they are not already exactly one group. */
  const canGroup = () => {
    const shapes = editableShapes();
    const first = shapes[0]?.group;
    return !gesture && shapes.length > 1 && !(first && shapes.every((s) => s.group === first));
  };
  const canUngroup = () => !gesture && selectedShapes().some((s) => s.group !== undefined);

  /** Copied shapes in stacking order; kept across rooms for the life of the tab. */
  let clipboard: Shape[] = [];
  /** Pastes since the last copy, each stepped further from the viewport center. */
  let pastes = 0;
  /** Whether the most recent copy in this tab was shapes (cleared on leaving/returning to the tab). */
  let preferShapes = false;
  /** The undo step the last nudge made or joined, and when. */
  let lastNudge: { step: unknown; time: number } | undefined;

  /**
   * Adds copies of `shapes` moved by (dx, dy) with new ids and group ids on top, as one step, and
   * selects them.
   */
  const place = (shapes: readonly Shape[], dx: number, dy: number) => {
    const { doc } = host;
    const ids: string[] = [];
    doc.batch(() => {
      for (const { id, z, ...fields } of regroup(shapes)) {
        ids.push(doc.add({ ...fields, x: fields.x + dx, y: fields.y + dy }));
      }
    });
    setState({ tool: tool.id, selection: ids });
  };
  const copy = (shapes = selectedShapes()) => {
    clipboard = shapes;
    pastes = 0;
    preferShapes = true;
    commandsChanged();
  };
  const pasteShapes = () => {
    if (gesture || clipboard.length === 0) return false;
    const b = unionBounds(clipboard);
    if (!b) return false;
    const [cx, cy] = host.center();
    const step = STEP * pastes++;
    place(
      clipboard,
      Math.round(cx - (b.x0 + b.x1) / 2) + step,
      Math.round(cy - (b.y0 + b.y1) / 2) + step,
    );
    return true;
  };
  const remove = () => {
    const { doc } = host;
    doc.batch(() => {
      for (const s of editableShapes()) doc.remove(s.id);
    });
  };
  const nudge = (dx: number, dy: number) => {
    const { doc } = host;
    const now = Date.now();
    const join =
      lastNudge !== undefined &&
      lastNudge.step === doc.undoManager.undoStack.at(-1) &&
      now - lastNudge.time < NUDGE_BURST_MS;
    doc.batch(() => {
      for (const s of editableShapes()) doc.patch(s.id, { x: s.x + dx, y: s.y + dy });
    }, join);
    lastNudge = { step: doc.undoManager.undoStack.at(-1), time: now };
  };
  /** Rewrites the selection's `z` above (or below) every other shape, keeping its own order. */
  const restack = (front: boolean) => {
    const { doc } = host;
    const ids = new Set(getState().selection);
    const all = doc.shapes();
    const moving = all.filter((s) => ids.has(s.id));
    const rest = all.filter((s) => !ids.has(s.id));
    if (!rest.length) return;
    const base = front
      ? rest.reduce((max, s) => Math.max(max, s.z), Number.NEGATIVE_INFINITY) + 1
      : rest.reduce((min, s) => Math.min(min, s.z), Number.POSITIVE_INFINITY) - moving.length;
    doc.batch(() => {
      moving.forEach((s, i) => {
        doc.patch(s.id, { z: base + i });
      });
    });
  };

  return {
    tool,
    hasClipboard: () => clipboard.length > 0,
    prefersShapes: () => preferShapes && clipboard.length > 0,
    clearShapePreference: () => {
      preferShapes = false;
    },
    pasteShapes,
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
          paintHover();
        }
        commandsChanged();
      });
    },
    /** Registers the selection's edit commands; call after the history commands for menu order. */
    registerCommands() {
      // Enabled state follows the selection.
      subscribe(commandsChanged);
      registerCommand({
        id: "edit.cut",
        label: "Cut",
        hint: "Moves the selection to the clipboard.",
        menu: "Edit",
        separator: true,
        shortcut: "Ctrl+X",
        enabled: editable,
        run: () => {
          copy(editableShapes());
          remove();
        },
      });
      registerCommand({
        id: "edit.copy",
        label: "Copy",
        hint: "Copies the selection to the clipboard.",
        menu: "Edit",
        shortcut: "Ctrl+C",
        enabled: selected,
        run: copy,
      });
      registerCommand({
        id: "edit.paste",
        label: "Paste",
        hint: "Pastes copied shapes or a clipboard picture in the middle of the view.",
        menu: "Edit",
        shortcut: "Ctrl+V",
        enabled: () =>
          !gesture &&
          (clipboard.length > 0 ||
            Boolean(
              host.pasteImage && typeof navigator !== "undefined" && navigator.clipboard?.read,
            )),
        run: () => {
          const canReadOs = Boolean(
            host.pasteImage && typeof navigator !== "undefined" && navigator.clipboard?.read,
          );
          if (clipboard.length > 0 && (preferShapes || !canReadOs)) {
            pasteShapes();
            return;
          }
          if (host.pasteImage && canReadOs) {
            void host.pasteImage().then((pasted) => {
              if (!pasted) pasteShapes();
            });
            return;
          }
          pasteShapes();
        },
      });
      registerCommand({
        id: "edit.duplicate",
        label: "Duplicate",
        hint: "Copies the selection in place, slightly offset.",
        menu: "Edit",
        shortcut: "Ctrl+D",
        enabled: editable,
        run: () => place(editableShapes(), STEP, STEP),
      });
      registerCommand({
        id: "edit.delete",
        label: "Delete",
        hint: "Deletes the selection.",
        menu: "Edit",
        shortcut: ["Delete", "Backspace"],
        enabled: editable,
        run: remove,
      });
      registerCommand({
        id: "edit.select-all",
        label: "Select all",
        hint: "Selects the whole picture.",
        menu: "Edit",
        separator: true,
        shortcut: "Ctrl+A",
        enabled: () => !gesture && host.doc.shapes().some((s) => !s.locked),
        run: () =>
          setState({
            tool: tool.id,
            selection: host.doc
              .shapes()
              .filter((s) => !s.locked)
              .map((s) => s.id),
          }),
      });
      registerCommand({
        id: "edit.bring-to-front",
        label: "Bring to front",
        hint: "Stacks the selection above everything else.",
        menu: "Edit",
        separator: true,
        enabled: selected,
        run: () => restack(true),
      });
      registerCommand({
        id: "edit.send-to-back",
        label: "Send to back",
        hint: "Stacks the selection below everything else.",
        menu: "Edit",
        enabled: selected,
        run: () => restack(false),
      });
      for (const [name, key, dx, dy] of [
        ["left", "ArrowLeft", -1, 0],
        ["right", "ArrowRight", 1, 0],
        ["up", "ArrowUp", 0, -1],
        ["down", "ArrowDown", 0, 1],
      ] as const) {
        registerCommand({
          id: `edit.nudge-${name}`,
          label: `Nudge ${name}`,
          hint: `Moves the selection 1px ${name}, or ${STEP}px with the ${STEP}px toggle.`,
          shortcut: key,
          enabled: editable,
          run: () => {
            const step = option(tool.id, nudgeStep) === STEP ? STEP : 1;
            nudge(dx * step, dy * step);
          },
        });
        registerCommand({
          id: `edit.nudge-${name}-far`,
          label: `Nudge ${name} ${STEP}px`,
          hint: `Moves the selection ${STEP}px ${name}.`,
          shortcut: `Shift+${key}`,
          enabled: editable,
          run: () => nudge(dx * STEP, dy * STEP),
        });
      }
      registerCommand({
        id: "edit.group",
        label: "Group",
        hint: "Joins the selection so it selects and moves as one.",
        menu: "Edit",
        separator: true,
        shortcut: "Ctrl+G",
        enabled: canGroup,
        run: () => {
          const { doc } = host;
          const group = crypto.randomUUID();
          doc.batch(() => {
            for (const s of editableShapes()) doc.patch(s.id, { group });
          });
        },
      });
      registerCommand({
        id: "edit.ungroup",
        label: "Ungroup",
        hint: "Splits the selection's groups back into separate shapes.",
        menu: "Edit",
        shortcut: "Ctrl+Shift+G",
        enabled: canUngroup,
        run: () => {
          const { doc } = host;
          doc.batch(() => {
            for (const s of selectedShapes()) {
              if (s.group !== undefined) doc.patch(s.id, { group: undefined });
            }
          });
        },
      });
      registerCommand({
        id: "edit.lock",
        get label() {
          return lockedSelected() ? "Unlock" : "Lock";
        },
        get hint() {
          return lockedSelected()
            ? "Unlocks the selection so it can be moved and erased again."
            : "Locks the selection so it cannot be moved or erased.";
        },
        menu: "Edit",
        separator: true,
        shortcut: "Ctrl+Shift+L",
        enabled: selected,
        run: () => {
          const locked = lockedSelected();
          const { doc } = host;
          doc.batch(() => {
            for (const s of selectedShapes()) doc.patch(s.id, { locked: !locked });
          });
        },
      });
      registerCommand({
        id: "edit.unlock-all",
        label: "Unlock all",
        hint: "Unlocks every locked shape.",
        menu: "Edit",
        enabled: () => !gesture && host.doc.shapes().some((s) => s.locked),
        run: () => {
          const { doc } = host;
          doc.batch(() => {
            for (const s of doc.shapes()) if (s.locked) doc.patch(s.id, { locked: false });
          });
        },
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
