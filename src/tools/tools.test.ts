import { beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import * as Y from "yjs";
import { getCommand, runCommand } from "../commands/registry";
import { MAX_POINTS, type NewShape, PaintDoc, type Shape } from "../doc";
import { Input, type RawPointer } from "../input/input";
import { type Bounds, shapeBounds } from "../raster/shape";
import { TileIndex } from "../render/tiles";
import { getState, setState, setToolOption } from "../ui/store";
import { brushTool } from "./brush";
import type { DrawHost } from "./draw";
import { eraserTool } from "./eraser";
import { fillTool } from "./fill";
import { hitTest } from "./hit";
import { type LaserHost, laserTool } from "./laser";
import { lineTool } from "./line";
import { pencilTool } from "./pencil";
import {
  getActiveTool,
  getTools,
  type Point,
  registerTool,
  type Tool,
  type ToolEvent,
} from "./registry";
import { selectTool } from "./select";
import { ellipseTool, rectTool } from "./shape";
import { sprayTool } from "./spray";
import { stampTool } from "./stamp";
import { type TextEdit, textTool } from "./text";

function setup() {
  const doc = new PaintDoc();
  const host: DrawHost & LaserHost & { drafts: readonly Shape[]; lasers: [Point[], boolean][] } = {
    doc,
    drafts: [],
    lasers: [],
    laser: (points, start) => host.lasers.push([[...points], start]),
    setDrafts(shapes) {
      host.drafts = shapes.map((s) => (s.points ? { ...s, points: [...s.points] } : { ...s }));
    },
  };
  return { doc, host };
}

const at = (x: number, y: number, extra: Partial<ToolEvent> = {}): ToolEvent => ({
  x,
  y,
  pointer: "mouse",
  button: "primary",
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  ...extra,
});

/** Presses at the first point, moves through the rest, and releases at the last. */
function drag(tool: Tool, path: readonly Point[], extra: Partial<ToolEvent> = {}) {
  const [first, ...rest] = path as [Point, ...Point[]];
  tool.down?.(at(first[0], first[1], extra));
  for (const p of rest) tool.move?.({ ...at(p[0], p[1], extra), points: [p] });
  const last = path.at(-1) as Point;
  tool.up?.(at(last[0], last[1], extra));
}

/** The committed shape without its document-assigned fields. */
const committed = (doc: PaintDoc) => doc.shapes().map(({ id, z, ...rest }) => rest);

beforeEach(() => {
  setState({ tool: "select", primary: 0, secondary: 8, options: {}, selection: [] });
});

describe("commit", () => {
  const cases: [string, (h: DrawHost) => Tool, Point[], NewShape][] = [
    [
      "pencil",
      pencilTool,
      [
        [10, 20],
        [12, 21],
        [15, 25],
      ],
      { type: "path", brush: "pencil", x: 10, y: 20, points: [0, 0, 2, 1, 5, 5], stroke: 0 },
    ],
    [
      "brush",
      brushTool,
      [
        [10, 20],
        [12, 21],
      ],
      {
        type: "path",
        brush: "brush",
        tip: "round",
        size: 2,
        x: 10,
        y: 20,
        points: [0, 0, 2, 1],
        stroke: 0,
      },
    ],
    [
      "line",
      lineTool,
      [
        [10, 20],
        [30, 5],
      ],
      { type: "line", x: 10, y: 20, points: [0, 0, 20, -15], stroke: 0, width: 1 },
    ],
    [
      "rect",
      rectTool,
      [
        [10, 20],
        [4, 30],
      ],
      { type: "rect", x: 4, y: 20, w: 7, h: 11, stroke: 0, width: 1 },
    ],
    [
      "ellipse",
      ellipseTool,
      [
        [10, 20],
        [14, 22],
      ],
      { type: "ellipse", x: 10, y: 20, w: 5, h: 3, stroke: 0, width: 1 },
    ],
  ];

  for (const [name, make, path, expected] of cases) {
    test(`${name} drafts, then commits one shape that one undo removes`, () => {
      const { doc, host } = setup();
      const tool = make(host);
      const [first, ...rest] = path as [Point, ...Point[]];
      tool.down?.(at(...first));
      for (const p of rest) tool.move?.({ ...at(...p), points: [p] });
      expect(doc.shapes()).toHaveLength(0);
      const draft = host.drafts.map(({ id, z, ...s }) => s);
      const last = path.at(-1) as Point;
      tool.up?.(at(...last));
      expect(committed(doc)).toEqual([expected]);
      expect(draft).toEqual([expected]);
      expect(host.drafts).toEqual([]);
      doc.undo();
      expect(doc.shapes()).toHaveLength(0);
    });
  }

  test("a pencil tap is a dot; a zero-size line, rectangle, or ellipse commits nothing", () => {
    const { doc, host } = setup();
    drag(pencilTool(host), [[3, 4]]);
    expect(committed(doc)).toEqual([
      { type: "path", brush: "pencil", x: 3, y: 4, points: [0, 0], stroke: 0 },
    ]);
    for (const make of [lineTool, rectTool, ellipseTool]) {
      drag(make(host), [
        [3, 4],
        [9, 9],
        [3, 4],
      ]);
    }
    expect(doc.shapes()).toHaveLength(1);
    expect(host.drafts).toEqual([]);
  });

  test("a laser stroke streams its points and commits nothing", () => {
    const { doc, host } = setup();
    drag(laserTool(host), [
      [3, 4],
      [5, 6],
      [7, 8],
    ]);
    expect(host.lasers.flatMap(([points]) => points)).toEqual([
      [3, 4],
      [5, 6],
      [7, 8],
    ]);
    expect(host.lasers.map(([, start]) => start)[0]).toBe(true);
    expect(host.drafts).toEqual([]);
    expect(doc.shapes()).toHaveLength(0);
    expect(doc.undoManager.undoStack).toHaveLength(0);
  });

  test("a stroke past 4,096 points commits and continues joined as a new shape", () => {
    const { doc, host } = setup();
    const path: Point[] = Array.from({ length: MAX_POINTS + 10 }, (_, i) => [i, i % 2]);
    drag(pencilTool(host), path);
    const [a, b] = doc.shapes() as [Shape, Shape];
    expect(doc.shapes()).toHaveLength(2);
    expect(a.points).toHaveLength(MAX_POINTS * 2);
    const end = [a.x + (a.points?.at(-2) ?? 0), a.y + (a.points?.at(-1) ?? 0)];
    expect([b.x, b.y]).toEqual(end);
    expect(b.points).toHaveLength(11 * 2);
  });
});

describe("cancel", () => {
  test("cancel discards the draft and leaves the document and undo stack unchanged", () => {
    const { doc, host } = setup();
    for (const make of [pencilTool, brushTool, sprayTool, lineTool, rectTool, ellipseTool]) {
      const tool = make(host);
      tool.down?.(at(0, 0));
      tool.move?.({ ...at(20, 30), points: [[20, 30]] });
      tool.cancel?.();
      expect(host.drafts).toEqual([]);
    }
    expect(doc.shapes()).toHaveLength(0);
    expect(doc.undoManager.undoStack).toHaveLength(0);
  });

  test("Esc mid-stroke discards it and ignores the pointer until it lifts", () => {
    const { doc, host } = setup();
    const view = { getCamera: () => ({ x: 0, y: 0, zoom: 1 }), setCamera: () => {} };
    const pencil = pencilTool(host);
    const input = new Input({ view, tool: () => pencil, undo: () => {}, redo: () => {} });
    const p = (x: number): RawPointer => ({
      id: 1,
      type: "mouse",
      button: 0,
      buttons: 1,
      x,
      y: 5,
      time: x,
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
    });
    input.down(p(0));
    input.move(p(10));
    input.cancelGesture();
    input.move(p(20));
    input.up(p(30));
    expect(doc.shapes()).toHaveLength(0);
    expect(doc.undoManager.undoStack).toHaveLength(0);
  });
});

describe("brush and spray", () => {
  test("brush tip and size options are stored on the stroke and persist per tool", () => {
    const { doc, host } = setup();
    setToolOption("brush", "tip", "slash");
    setToolOption("brush", "size", 3);
    setToolOption("spray", "size", 1);
    drag(brushTool(host), [[1, 2]], { button: "secondary" });
    drag(sprayTool(host), [[1, 2]]);
    expect(
      committed(doc).map(({ brush, tip, size, stroke }) => ({ brush, tip, size, stroke })),
    ).toEqual([
      { brush: "brush", tip: "slash", size: 3, stroke: 8 },
      { brush: "spray", tip: undefined, size: 1, stroke: 0 },
    ]);
  });

  test("dwelling with the spray can adds points at 60 Hz; the stroke is one undo step", async () => {
    const { doc, host } = setup();
    const tool = sprayTool(host);
    tool.down?.(at(5, 6));
    await Bun.sleep(40);
    tool.move?.({ ...at(9, 6), points: [[9, 6]] });
    await Bun.sleep(40);
    tool.up?.(at(9, 6));
    const [shape] = doc.shapes() as [Shape];
    expect(doc.shapes()).toHaveLength(1);
    expect(Number.isInteger(shape.seed)).toBe(true);
    const points = shape.points ?? [];
    const pairs = Array.from({ length: points.length / 2 }, (_, i) =>
      points.slice(2 * i, 2 * i + 2).join(),
    );
    expect(pairs.filter((p) => p === "0,0").length).toBeGreaterThan(1);
    expect(pairs.filter((p) => p === "4,0").length).toBeGreaterThan(1);
    expect(host.drafts).toEqual([]);
    await Bun.sleep(40);
    expect(doc.shapes()[0]?.points).toEqual(points);
    doc.undo();
    expect(doc.shapes()).toHaveLength(0);
  });

  test("an early second finger cancels a brush or spray stroke and writes nothing", async () => {
    for (const make of [brushTool, sprayTool]) {
      const { doc, host } = setup();
      const view = { getCamera: () => ({ x: 0, y: 0, zoom: 1 }), setCamera: () => {} };
      const tool = make(host);
      const input = new Input({ view, tool: () => tool, undo: () => {}, redo: () => {} });
      const finger = (id: number, x: number, time: number): RawPointer => ({
        id,
        type: "touch",
        button: 0,
        buttons: 1,
        x,
        y: 5,
        time,
        shift: false,
        ctrl: false,
        alt: false,
        meta: false,
      });
      input.down(finger(1, 0, 0));
      input.move(finger(1, 3, 30));
      await Bun.sleep(40);
      input.down(finger(2, 50, 100));
      await Bun.sleep(40);
      input.up(finger(1, 3, 300));
      input.up(finger(2, 50, 300));
      expect(host.drafts).toEqual([]);
      expect(doc.shapes()).toHaveLength(0);
      expect(doc.undoManager.undoStack).toHaveLength(0);
    }
  });
});

describe("constrain", () => {
  const line = (doc: PaintDoc) => doc.shapes().at(-1)?.points?.slice(2);
  const size = (doc: PaintDoc) => {
    const s = doc.shapes().at(-1);
    return s && [s.x, s.y, s.w, s.h];
  };

  test("Shift and the Constrain toggle snap lines to 45° steps", () => {
    for (const via of ["shift", "toggle"] as const) {
      const { doc, host } = setup();
      setToolOption("line", "constrain", via === "toggle" ? 1 : 0);
      const extra = { shift: via === "shift" };
      const tool = lineTool(host);
      const ends: [Point, number[]][] = [
        [
          [20, 3],
          [20, 0],
        ],
        [
          [-2, -20],
          [0, -20],
        ],
        [
          [18, -22],
          [20, -20],
        ],
        [
          [-19, 21],
          [-20, 20],
        ],
      ];
      for (const [end, expected] of ends) {
        drag(tool, [[0, 0], end], extra);
        expect(line(doc)).toEqual(expected);
      }
    }
  });

  test("Shift and the Constrain toggle make rectangles and ellipses equal-sided", () => {
    for (const via of ["shift", "toggle"] as const) {
      for (const make of [rectTool, ellipseTool]) {
        const { doc, host } = setup();
        const tool = make(host);
        setToolOption(tool.id, "constrain", via === "toggle" ? 1 : 0);
        const extra = { shift: via === "shift" };
        drag(
          tool,
          [
            [10, 10],
            [16, 30],
          ],
          extra,
        );
        expect(size(doc)).toEqual([10, 10, 21, 21]);
        drag(
          tool,
          [
            [10, 10],
            [-10, 14],
          ],
          extra,
        );
        expect(size(doc)).toEqual([-10, 10, 21, 21]);
        drag(
          tool,
          [
            [10, 10],
            [10, 4],
          ],
          extra,
        );
        expect(size(doc)).toEqual([10, 4, 7, 7]);
      }
    }
  });
});

describe("colors and fill modes", () => {
  test("outline takes the acting color, fill the other, solid the acting; secondary swaps", () => {
    setState({ primary: 2, secondary: 9 });
    const modes = [
      ["outline", "primary", { stroke: 2, width: 3 }],
      ["both", "primary", { stroke: 2, fill: 9, width: 3 }],
      ["fill", "primary", { fill: 2 }],
      ["outline", "secondary", { stroke: 9, width: 3 }],
      ["both", "secondary", { stroke: 9, fill: 2, width: 3 }],
      ["fill", "secondary", { fill: 9 }],
    ] as const;
    for (const [mode, button, expected] of modes) {
      const { doc, host } = setup();
      setToolOption("rect", "mode", mode);
      setToolOption("rect", "width", 3);
      drag(
        rectTool(host),
        [
          [0, 0],
          [5, 5],
        ],
        { button },
      );
      expect(committed(doc)).toEqual([{ type: "rect", x: 0, y: 0, w: 6, h: 6, ...expected }]);
    }
  });
});

describe("select", () => {
  // Commands register once, globally, so one tool follows each test's document.
  let current = setup();
  let zoom = 1;
  let index = new TileIndex();
  let detach = () => {};
  let hover: { outline: Bounds | undefined; grab: boolean } = { outline: undefined, grab: false };
  let menu: { at: Point; items: readonly string[] } | undefined;
  const opened = () => menu;
  const select = selectTool({
    get doc() {
      return current.doc;
    },
    setDrafts: (shapes) => current.host.setDrafts(shapes),
    zoom: () => zoom,
    query: (b) => index.query(b),
    setHidden: () => {},
    setOverlay: () => {},
    setHover: (outline, grab) => {
      hover = { outline, grab };
    },
    center: () => [100, 100],
    openMenu: (point, items) => {
      menu = { at: point, items };
    },
  });
  select.registerCommands();

  /** Points the tool at `doc`, as a room switch does. */
  function use(doc: PaintDoc) {
    index = new TileIndex();
    index.attach(doc);
    detach();
    detach = select.attach(doc);
  }

  function selectSetup(z = 1) {
    current = setup();
    zoom = z;
    use(current.doc);
    const tap = (x: number, y: number, extra: Partial<ToolEvent> = {}) => {
      drag(select.tool, [[x, y]], extra);
      return getState().selection;
    };
    return { ...current, select, tap };
  }

  test("a tap hits drawn pixels within 4 CSS px for mouse and pen, 12 for touch, at any zoom", () => {
    const { doc, tap } = selectSetup();
    // Outline pixels at x = 0..19, y = 0..19; the inside is empty.
    const rect = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
    expect(tap(10, 10)).toEqual([]);
    expect(tap(23, 10)).toEqual([rect]);
    expect(tap(24, 10)).toEqual([]);
    expect(tap(24, 10, { pointer: "pen" })).toEqual([]);
    expect(tap(31, 10, { pointer: "touch" })).toEqual([rect]);
    expect(tap(32, 10, { pointer: "touch" })).toEqual([]);

    const zoomed = selectSetup(2);
    const r2 = zoomed.doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
    expect(zoomed.tap(21, 10)).toEqual([r2]);
    expect(zoomed.tap(22, 10)).toEqual([]);
  });

  test("the topmost shape wins and Shift+tap toggles membership", () => {
    const { doc, tap } = selectSetup();
    const rect = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, fill: 1 });
    const line = doc.add({ type: "line", x: 10, y: -5, points: [0, 0, 0, 30], stroke: 0 });
    expect(tap(10, 10)).toEqual([line]);
    expect(tap(3, 3)).toEqual([rect]);
    expect(tap(10, 10, { shift: true })).toEqual([rect, line]);
    expect(tap(3, 3, { shift: true })).toEqual([line]);
    expect(tap(50, 50, { shift: true })).toEqual([line]);
    expect(tap(50, 50)).toEqual([]);
  });

  test("a shape under the pointer beats a higher one merely within tolerance; text hits by box", () => {
    const { doc, tap } = selectSetup();
    const below = doc.add({ type: "rect", x: 0, y: 0, w: 40, h: 40, fill: 1 });
    // Its left edge is 3 px from pixel 38, inside the 4 px mouse tolerance.
    const above = doc.add({ type: "rect", x: 41, y: 0, w: 20, h: 40, stroke: 0 });
    expect(tap(38, 20)).toEqual([below]);
    expect(tap(40, 20)).toEqual([above]);
    // Plain text is grabbed anywhere in its glyph box, not only on its 1 px strokes.
    const label = doc.add({ type: "text", x: 100, y: 0, text: "H", scale: 1, stroke: 0 });
    const shape = doc.get(label) as Shape;
    expect(hitTest([shape], 103.5, 10.5, 0)).toBe(shape);
    expect(tap(103, 10)).toEqual([label]);
  });

  test("hover outlines the unlocked, unselected shape under the pointer and grabs only unlocked ones", () => {
    const { doc, select, tap } = selectSetup();
    const rect = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, fill: 1 });
    doc.add({ type: "rect", x: 50, y: 0, w: 20, h: 20, fill: 1, locked: true });
    const box = { x0: 0, y0: 0, x1: 20, y1: 20 };
    select.tool.hover?.(at(5, 5));
    expect(hover).toEqual({ outline: box, grab: true });
    select.tool.hover?.(at(55, 5));
    expect(hover).toEqual({ outline: undefined, grab: false });
    select.tool.hover?.(at(5, 5));
    // Selecting it drops the preview, which the selection marquee replaces; it can still be grabbed.
    expect(tap(5, 5)).toEqual([rect]);
    select.tool.hover?.(at(6, 5));
    expect(hover).toEqual({ outline: undefined, grab: true });
    setState({ selection: [] });
    expect(hover).toEqual({ outline: box, grab: true });
    // Moving the shape away from the pointer drops the preview too.
    doc.patch(rect, { x: 200 });
    expect(hover).toEqual({ outline: undefined, grab: false });
    doc.patch(rect, { x: 0 });
    select.tool.hoverLeave?.();
    expect(hover).toEqual({ outline: undefined, grab: false });
    select.tool.hover?.(at(5, 5));
    select.tool.down?.(at(5, 5));
    expect(hover).toEqual({ outline: undefined, grab: false });
    select.tool.cancel?.();
    select.tool.hover?.(at(5, 5));
    setState({ tool: "pencil" });
    expect(hover).toEqual({ outline: undefined, grab: false });
  });

  test("a tap on an arrowhead selects its line", () => {
    const { doc, tap } = selectSetup();
    // The head's base corners are at (34, 47) and (34, 53), 3 px off the line's row.
    const plain = doc.add({ type: "line", x: 0, y: 50, points: [0, 0, 40, 0], stroke: 0 });
    expect(tap(34, 44)).toEqual([]);
    doc.patch(plain, { arrow: "end" });
    expect(tap(34, 44)).toEqual([plain]);
  });

  test("a 1px line is selected by touch from 10 CSS px away at 200% zoom", () => {
    const { doc, tap } = selectSetup(2);
    const flat = doc.add({ type: "line", x: 0, y: 50, points: [0, 0, 100, 0], stroke: 0 });
    // 10 CSS px is 5 world px beyond the line's pixel row [50, 51): pixel 56 below, 44 above.
    expect(tap(40, 56, { pointer: "touch" })).toEqual([flat]);
    expect(tap(40, 44, { pointer: "touch" })).toEqual([flat]);
  });

  test("a marquee selects the shapes whose pixels it touches; Shift adds", () => {
    const { doc, select } = selectSetup();
    const rect = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
    const dot = doc.add({ type: "path", brush: "pencil", x: 40, y: 40, points: [0, 0], stroke: 0 });
    const marquee = (from: Point, to: Point, extra: Partial<ToolEvent> = {}) => {
      drag(select.tool, [from, to], extra);
      return getState().selection;
    };
    expect(marquee([5, 5], [15, 15])).toEqual([]);
    expect(marquee([15, 15], [25, 25])).toEqual([rect]);
    expect(marquee([45, 45], [40, 40], { shift: true })).toEqual([rect, dot]);
  });

  test("locked shapes: a drag over one marquees, a tap inspects it, and only unlocking frees it", () => {
    const { doc, select, tap } = selectSetup();
    const frame = doc.add({ type: "rect", x: 0, y: 0, w: 100, h: 100, fill: 1, locked: true });
    const note = doc.add({ type: "rect", x: 40, y: 40, w: 10, h: 10, fill: 2 });
    const before = doc.shapes();

    // A drag that starts on the locked frame is a marquee: it selects the note, moves nothing.
    drag(select.tool, [
      [10, 10],
      [60, 60],
    ]);
    expect(getState().selection).toEqual([note]);
    expect(doc.shapes()).toEqual(before);
    expect(runCommand("edit.select-all")).toBe(true);
    expect(getState().selection).toEqual([note]);

    // A tap selects it in the locked state: edits are disabled and the command reads Unlock.
    expect(tap(10, 10)).toEqual([frame]);
    expect(getCommand("edit.lock")?.label).toBe("Unlock");
    for (const id of ["edit.delete", "edit.cut", "edit.duplicate", "edit.nudge-right"]) {
      expect(runCommand(id)).toBe(false);
    }
    expect(doc.shapes()).toEqual(before);

    // Ctrl+Shift+L unlocks it in one undo step, and then a drag moves it.
    const steps = doc.undoManager.undoStack.length;
    expect(runCommand("edit.lock")).toBe(true);
    expect(doc.get(frame)?.locked).toBeUndefined();
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    drag(select.tool, [
      [10, 10],
      [15, 10],
    ]);
    expect(doc.get(frame)?.x).toBe(5);

    // Lock again, then Unlock all frees every locked shape at once.
    expect(runCommand("edit.lock")).toBe(true);
    doc.patch(note, { locked: true });
    expect(runCommand("edit.unlock-all")).toBe(true);
    expect(doc.shapes().some((s) => s.locked)).toBe(false);
    expect(runCommand("edit.unlock-all")).toBe(false);
  });

  test("Alt+drag copies, Shift keeps a move to one axis, Ctrl/Cmd+drag marquees, Alt+tap cycles", () => {
    const { doc, host, select, tap } = selectSetup();
    const base = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, fill: 1 });
    const top = doc.add({ type: "rect", x: 10, y: 10, w: 20, h: 20, fill: 2 });
    const press = (x: number, y: number, extra: Partial<ToolEvent> = {}) =>
      select.tool.down?.(at(x, y, extra));
    const move = (x: number, y: number, extra: Partial<ToolEvent> = {}) =>
      select.tool.move?.({ ...at(x, y, extra), points: [[x, y]] });

    // Alt+drag: the original stays put while a copy follows, then one undo step adds and selects it.
    const steps = doc.undoManager.undoStack.length;
    press(3, 3, { alt: true });
    move(13, 23);
    expect(host.drafts).toMatchObject([{ x: 10, y: 20, fill: 1 }]);
    select.tool.up?.(at(13, 23));
    const [copy] = getState().selection as [string];
    expect(copy).not.toBe(base);
    expect(doc.get(base)).toMatchObject({ x: 0, y: 0 });
    expect(doc.get(copy)).toMatchObject({ x: 10, y: 20, w: 20, h: 20, fill: 1 });
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    doc.undo();
    expect(doc.shapes().map((s) => s.id)).toEqual([base, top]);

    // Shift held while moving (not at the press) keeps to the longer axis, and can change mid-drag.
    press(3, 3);
    move(23, 10, { shift: true });
    expect(host.drafts).toMatchObject([{ x: 20, y: 0 }]);
    move(8, 30, { shift: true });
    expect(host.drafts).toMatchObject([{ x: 0, y: 27 }]);
    select.tool.up?.(at(8, 30, { shift: true }));
    expect(doc.get(base)).toMatchObject({ x: 0, y: 27 });
    doc.undo();

    // Ctrl or Cmd at the press marquees even from an unlocked filled shape, moving nothing.
    const before = doc.shapes();
    for (const mod of [{ ctrl: true }, { meta: true }]) {
      setState({ selection: [] });
      drag(
        select.tool,
        [
          [3, 3],
          [15, 15],
        ],
        mod,
      );
      expect(getState().selection).toEqual([base, top]);
      expect(doc.shapes()).toEqual(before);
    }

    // Alt+tap walks down the shapes under the pointer, wrapping to the top; elsewhere it is a tap.
    setState({ selection: [] });
    expect(tap(15, 15, { alt: true })).toEqual([top]);
    expect(tap(15, 15, { alt: true })).toEqual([base]);
    expect(tap(15, 15, { alt: true })).toEqual([top]);
    expect(tap(5, 5, { alt: true })).toEqual([base]);
    expect(tap(60, 60, { alt: true })).toEqual([]);
  });

  test("groups select, move, and copy as one; a double-tap drills in; Ungroup splits them", () => {
    const { doc, select, tap } = selectSetup();
    const box = doc.add({ type: "rect", x: 0, y: 0, w: 40, h: 40, fill: 1 });
    const title = doc.add({ type: "text", x: 100, y: 0, text: "Hi", stroke: 0 });
    const other = doc.add({ type: "rect", x: 200, y: 0, w: 20, h: 20, fill: 2 });
    expect(getCommand("edit.group")?.shortcut).toBe("Ctrl+G");
    expect(getCommand("edit.ungroup")?.shortcut).toBe("Ctrl+Shift+G");
    expect(tap(5, 5)).toEqual([box]);
    expect(runCommand("edit.group")).toBe(false);
    expect(tap(103, 5, { shift: true })).toEqual([box, title]);

    const steps = doc.undoManager.undoStack.length;
    expect(runCommand("edit.group")).toBe(true);
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    const group = doc.get(box)?.group as string;
    expect(group).toBeString();
    expect(doc.get(title)?.group).toBe(group);
    expect(doc.get(other)?.group).toBeUndefined();
    expect(runCommand("edit.group")).toBe(false);

    // A tap, a marquee, or a drag that reaches one member takes the whole group.
    expect(tap(300, 300)).toEqual([]);
    expect(tap(103, 5)).toEqual([title, box]);
    setState({ selection: [] });
    drag(select.tool, [
      [90, 5],
      [101, 8],
    ]);
    expect(getState().selection).toEqual([title, box]);
    setState({ selection: [] });
    drag(select.tool, [
      [5, 5],
      [15, 5],
    ]);
    expect([doc.get(box)?.x, doc.get(title)?.x, doc.get(other)?.x]).toEqual([10, 110, 200]);

    // A double-tap selects just the member, which then drags alone; the next tap regroups.
    setState({ selection: [] });
    tap(15, 5);
    expect(tap(15, 5)).toEqual([box]);
    drag(select.tool, [
      [15, 5],
      [20, 5],
    ]);
    expect([doc.get(box)?.x, doc.get(title)?.x]).toEqual([15, 110]);
    expect(tap(20, 5)).toEqual([box, title]);

    // Copies form their own group rather than joining the original one.
    expect(runCommand("edit.duplicate")).toBe(true);
    const copies = getState().selection.map((id) => doc.get(id)?.group);
    expect(copies).toHaveLength(2);
    expect(copies[0]).toBeString();
    expect(copies[0]).toBe(copies[1]);
    expect(copies[0]).not.toBe(group);
    expect(runCommand("edit.copy")).toBe(true);
    expect(select.pasteShapes()).toBe(true);
    const pasted = getState().selection.map((id) => doc.get(id)?.group);
    expect(pasted[0]).toBe(pasted[1]);
    expect(new Set([group, copies[0], pasted[0]]).size).toBe(3);

    // Ungroup clears the selection's groups in one step and leaves other groups alone.
    expect(runCommand("edit.ungroup")).toBe(true);
    expect(getState().selection.map((id) => doc.get(id)?.group)).toEqual([undefined, undefined]);
    expect(runCommand("edit.ungroup")).toBe(false);
    expect(doc.get(box)?.group).toBe(group);
  });

  test("right-click opens the context menu for what it presses instead of starting a gesture", () => {
    const { doc, select, tap } = selectSetup();
    const a = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, fill: 1 });
    const b = doc.add({ type: "rect", x: 40, y: 0, w: 20, h: 20, fill: 2 });
    const frame = doc.add({ type: "rect", x: 100, y: 0, w: 20, h: 20, fill: 3, locked: true });
    const before = doc.shapes();
    const right = (path: Point[]) => {
      menu = undefined;
      drag(select.tool, path, { button: "secondary" });
      return opened()?.items;
    };
    const shapeItems = (group: string[]) => [
      "edit.cut",
      "edit.copy",
      "edit.duplicate",
      "edit.delete",
      "-",
      "edit.bring-to-front",
      "edit.send-to-back",
      "-",
      ...group,
      "edit.lock",
    ];

    // Over an unlocked shape: select it (a drag never moves it) and offer its edits.
    expect(
      right([
        [5, 5],
        [15, 15],
      ]),
    ).toEqual(shapeItems([]));
    expect(menu?.at).toEqual([5, 5]);
    expect(getState().selection).toEqual([a]);
    expect(doc.shapes()).toEqual(before);

    // A shape already in the selection keeps it, offering Group, then Ungroup once grouped.
    tap(45, 5, { shift: true });
    expect(right([[45, 5]])).toEqual(shapeItems(["edit.group"]));
    expect(getState().selection).toEqual([a, b]);
    expect(runCommand("edit.group")).toBe(true);
    setState({ selection: [] });
    expect(right([[5, 5]])).toEqual(shapeItems(["edit.ungroup"]));
    expect(getState().selection).toEqual([a, b]);

    // Over a locked shape: select it alone and offer Unlock, with Unlock all once two are locked.
    expect(right([[105, 5]])).toEqual(["edit.lock"]);
    expect(getState().selection).toEqual([frame]);
    expect(getCommand("edit.lock")?.label).toBe("Unlock");
    doc.patch(b, { locked: true });
    expect(right([[105, 5]])).toEqual(["edit.lock", "edit.unlock-all"]);
    expect(runCommand("edit.lock")).toBe(true);
    expect([doc.get(frame)?.locked, doc.get(b)?.locked]).toEqual([undefined, true]);

    // Over empty canvas: clear the selection and offer Paste and Select all, plus Unlock all.
    expect(right([[70, 70]])).toEqual(["edit.paste", "edit.select-all", "-", "edit.unlock-all"]);
    expect(getState().selection).toEqual([]);
    doc.patch(b, { locked: false });
    expect(right([[70, 70]])).toEqual(["edit.paste", "edit.select-all"]);
  });

  test("dragging a selection moves it as a draft, then commits one step that one undo reverts", () => {
    const { doc, host, select, tap } = selectSetup();
    const a = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, fill: 1 });
    const b = doc.add({ type: "line", x: 30, y: 0, points: [0, 0, 10, 10], stroke: 0 });
    tap(5, 5);
    tap(35, 5, { shift: true });
    const before = doc.shapes();
    const steps = doc.undoManager.undoStack.length;
    const moved = [
      [a, 20, 7],
      [b, 50, 7],
    ];

    select.tool.down?.(at(5, 5));
    select.tool.move?.({ ...at(25, 12), points: [[25, 12]] });
    expect(doc.shapes()).toEqual(before);
    expect(host.drafts.map((s) => [s.id, s.x, s.y])).toEqual(moved);
    select.tool.cancel?.();
    expect(host.drafts).toEqual([]);
    expect(doc.shapes()).toEqual(before);

    drag(select.tool, [
      [5, 5],
      [25, 12],
    ]);
    expect(doc.shapes().map((s) => [s.id, s.x, s.y])).toEqual(moved);
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    expect(getState().selection).toEqual([a, b]);
    doc.undo();
    expect(doc.shapes()).toEqual(before);
  });

  test("Delete removes the selection and undo restores it in the same stacking order", () => {
    const { doc, tap } = selectSetup();
    const [a, b, c] = [0, 10, 20].map((x) =>
      doc.add({ type: "rect", x, y: 0, w: 15, h: 15, fill: 1 }),
    ) as [string, string, string];
    const before = doc.shapes();
    expect(runCommand("edit.delete")).toBe(false);
    tap(2, 2);
    tap(12, 2, { shift: true });
    expect(getState().selection).toEqual([a, b]);
    expect(runCommand("edit.delete")).toBe(true);
    expect(doc.shapes().map((s) => s.id)).toEqual([c]);
    expect(getState().selection).toEqual([]);
    doc.undo();
    expect(doc.shapes()).toEqual(before);
  });

  test("a fill is one undo step that selects, moves, and erases like any shape", async () => {
    const { doc, select, tap } = selectSetup();
    const fill = fillTool({ doc, query: (b) => index.query(b), showMessage: () => {} });
    const outline = doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
    const steps = doc.undoManager.undoStack.length;
    setState({ secondary: 10 });
    drag(fill, [[10, 10]], { button: "secondary" });
    await fill.settled();
    const [, f] = doc.shapes() as [Shape, Shape];
    expect(f).toMatchObject({ type: "fill", x: 1, y: 1, w: 18, h: 18, fill: 10 });
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    doc.undo();
    expect(doc.shapes().map((s) => s.id)).toEqual([outline]);
    doc.redo();

    // Hit testing reads the spans: the fill's pixels, not the outline beneath, take the tap.
    expect(tap(10, 10)).toEqual([f.id]);
    drag(select.tool, [
      [10, 10],
      [40, 10],
    ]);
    expect(doc.get(f.id)).toMatchObject({ x: 31, y: 1 });
    // The outline moving later leaves the fill where it was.
    doc.patch(outline, { x: 100 });
    expect(doc.get(f.id)).toMatchObject({ x: 31, y: 1 });

    const eraser = eraserTool({
      doc,
      zoom: () => 1,
      query: (b) => index.query(b),
      setErasePreview: () => {},
    });
    drag(eraser, [[40, 10]]);
    expect(doc.get(f.id)).toBeUndefined();
  });

  test("a note selects anywhere on its card and moves, copies, deletes, erases, and undoes as one shape", () => {
    const { doc, select, tap } = selectSetup();
    const note: NewShape = {
      type: "text",
      x: 0,
      y: 0,
      text: "hi",
      scale: 1,
      stroke: 0,
      fill: 11,
      w: 96,
    };
    const id = doc.add(note);
    // The card is 96 × 20 px; (90, 15) is far from any glyph.
    expect(tap(90, 15)).toEqual([id]);
    expect(tap(99, 15)).toEqual([id]);
    drag(select.tool, [
      [90, 15],
      [100, 25],
    ]);
    expect(doc.get(id)).toMatchObject({ ...note, x: 10, y: 10 });
    doc.undo();
    expect(doc.get(id)).toMatchObject(note);

    setState({ selection: [id] });
    expect(runCommand("edit.duplicate")).toBe(true);
    expect(committed(doc)).toEqual([note, { ...note, x: 8, y: 8 }]);
    doc.undo();
    setState({ selection: [id] });
    expect(runCommand("edit.delete")).toBe(true);
    expect(doc.shapes()).toEqual([]);
    doc.undo();
    expect(committed(doc)).toEqual([note]);

    const eraser = eraserTool({
      doc,
      zoom: () => 1,
      query: (b) => index.query(b),
      setErasePreview: () => {},
    });
    drag(eraser, [[90, 15]]);
    expect(doc.shapes()).toEqual([]);
    doc.undo();
    expect(committed(doc)).toEqual([note]);
  });

  test("paste adds independent copies on top at the view center, stepped, selected, one step each", () => {
    const { doc } = selectSetup();
    const a = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, fill: 1 });
    const b = doc.add({ type: "line", x: 20, y: 0, points: [0, 0, 9, 9], stroke: 0 });
    doc.add({ type: "rect", x: 50, y: 50, w: 5, h: 5, fill: 2 });
    setState({ selection: [a, b] });
    expect(runCommand("edit.copy")).toBe(true);
    const originals = doc.shapes();
    const steps = doc.undoManager.undoStack.length;

    // The copied pair spans [0, 30) × [0, 10), so the center (100, 100) puts it at (85, 95).
    const paste = () => {
      expect(runCommand("edit.paste")).toBe(true);
      const ids = getState().selection;
      const top = doc.shapes().slice(-ids.length);
      expect(top.map((s) => s.id)).toEqual([...ids]);
      expect(ids.some((id) => originals.some((s) => s.id === id))).toBe(false);
      return top.map((s) => [s.type, s.x, s.y]);
    };
    expect(paste()).toEqual([
      ["rect", 85, 95],
      ["line", 105, 95],
    ]);
    expect(paste()).toEqual([
      ["rect", 93, 103],
      ["line", 113, 103],
    ]);
    expect(doc.undoManager.undoStack).toHaveLength(steps + 2);

    doc.patch(getState().selection[0] as string, { x: 0 });
    expect(doc.get(a)).toEqual(originals[0]);
    doc.undo();
    doc.undo();
    doc.undo();
    expect(doc.shapes()).toEqual(originals);

    // The clipboard outlives the document, as it does a room switch.
    const other = selectSetup().doc;
    expect(runCommand("edit.paste")).toBe(true);
    expect(other.shapes().map((s) => s.type)).toEqual(["rect", "line"]);
  });

  test("duplicate offsets by 8px; nudges within 500 ms of each other are one undo step", () => {
    const { doc } = selectSetup();
    const a = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, fill: 1 });
    setState({ selection: [a] });
    expect(runCommand("edit.duplicate")).toBe(true);
    const [copy] = getState().selection as [string];
    expect(copy).not.toBe(a);
    expect(doc.get(copy)).toMatchObject({ x: 8, y: 8, z: 2 });

    const steps = doc.undoManager.undoStack.length;
    const position = () => [doc.get(copy)?.x, doc.get(copy)?.y];
    try {
      const t0 = Date.now() + 1000;
      setSystemTime(new Date(t0));
      runCommand("edit.nudge-right");
      setSystemTime(new Date(t0 + 400));
      runCommand("edit.nudge-down-far");
      setSystemTime(new Date(t0 + 800));
      runCommand("edit.nudge-right");
      expect(position()).toEqual([10, 16]);
      expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
      setSystemTime(new Date(t0 + 1400));
      runCommand("edit.nudge-left-far");
      expect(position()).toEqual([2, 16]);
      expect(doc.undoManager.undoStack).toHaveLength(steps + 2);
    } finally {
      setSystemTime();
    }
    doc.undo();
    expect(position()).toEqual([10, 16]);
    doc.undo();
    expect(position()).toEqual([8, 8]);
    // The touch toggle makes the plain nudge a large one.
    setToolOption("select", "nudgeStep", 8);
    runCommand("edit.nudge-up");
    expect(position()).toEqual([8, 0]);
  });

  test("bring to front and send to back restack the selection; concurrent reorders converge", () => {
    const { doc } = selectSetup();
    const [a, b, c, d] = [0, 1, 2, 3].map((i) =>
      doc.add({ type: "rect", x: i * 20, y: 0, w: 10, h: 10, fill: 1 }),
    ) as [string, string, string, string];
    const order = (target: PaintDoc) => target.shapes().map((s) => s.id);
    setState({ selection: [a, b] });
    expect(runCommand("edit.bring-to-front")).toBe(true);
    expect(order(doc)).toEqual([c, d, a, b]);
    setState({ selection: [d, b] });
    expect(runCommand("edit.send-to-back")).toBe(true);
    expect(order(doc)).toEqual([d, b, c, a]);
    expect(doc.undoManager.undoStack).toHaveLength(6);

    const peer = new PaintDoc();
    const sync = (from: PaintDoc, to: PaintDoc) =>
      Y.applyUpdate(to.ydoc, Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc)));
    sync(doc, peer);
    setState({ selection: [d] });
    runCommand("edit.bring-to-front");
    use(peer);
    setState({ selection: [a, d] });
    runCommand("edit.send-to-back");
    sync(doc, peer);
    sync(peer, doc);
    expect(order(peer)).toEqual(order(doc));
    expect(doc.shapes()).toEqual(peer.shapes());
  });
});

describe("eraser", () => {
  function eraserSetup() {
    const { doc, host } = setup();
    const index = new TileIndex();
    index.attach(doc);
    const preview: { rects: readonly Bounds[]; pending: boolean } = { rects: [], pending: false };
    const tool = eraserTool({
      ...host,
      zoom: () => 1,
      query: (b) => index.query(b),
      setErasePreview: (rects, pending) => Object.assign(preview, { rects: [...rects], pending }),
    });
    setToolOption("eraser", "size", 1);
    const ids = () => doc.shapes().map((s) => s.id);
    /** The shapes whose bounds the preview outlines. */
    const previewed = () =>
      doc
        .shapes()
        .filter((s) => preview.rects.some((r) => Bun.deepEquals(r, shapeBounds(s))))
        .map((s) => s.id);
    const view = { getCamera: () => ({ x: 0, y: 0, zoom: 1 }), setCamera: () => {} };
    return { doc, tool, preview, previewed, ids, view };
  }

  const raw = (id: number, type: RawPointer["type"], x: number, extra: Partial<RawPointer> = {}) =>
    ({
      id,
      type,
      button: 0,
      buttons: 1,
      x,
      y: 5,
      time: 0,
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
      ...extra,
    }) satisfies RawPointer;

  test("a drag ghosts touched shapes, then removes them in one step that one undo restores", () => {
    const { doc, tool, preview, previewed, ids } = eraserSetup();
    const [a, b, c, d] = [0, 20, 40, 60].map((x) =>
      doc.add({ type: "line", x, y: 0, points: [0, 0, 0, 10], stroke: 0 }),
    ) as [string, string, string, string];
    const before = doc.shapes();
    const steps = doc.undoManager.undoStack.length;
    // Mouse reach is 4 + 1 world px, so the path from x = -3 to x = 45 touches a, b, and c only.
    tool.down?.(at(-3, 5));
    tool.move?.({ ...at(45, 5), points: [[45, 5]] });
    expect(previewed()).toEqual([a, b, c]);
    expect(preview.pending).toBe(true);
    expect(ids()).toEqual([a, b, c, d]);
    tool.up?.(at(45, 5));
    expect(preview.rects).toEqual([]);
    expect(ids()).toEqual([d]);
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    doc.undo();
    expect(doc.shapes()).toEqual(before);
  });

  test("cancel and an early second finger clear the preview and write nothing", () => {
    const { doc, tool, preview, previewed, ids, view } = eraserSetup();
    const a = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, fill: 1 });
    tool.down?.(at(5, 5));
    tool.move?.({ ...at(30, 5), points: [[30, 5]] });
    expect(previewed()).toEqual([a]);
    tool.cancel?.();
    expect(preview.rects).toEqual([]);

    const input = new Input({ view, tool: () => tool, undo: () => {}, redo: () => {} });
    input.down(raw(1, "touch", 5));
    input.move(raw(1, "touch", 8, { time: 30 }));
    expect(previewed()).toEqual([a]);
    input.down(raw(2, "touch", 60, { time: 100 }));
    input.up(raw(1, "touch", 8, { time: 300 }));
    input.up(raw(2, "touch", 60, { time: 300 }));
    expect(preview.rects).toEqual([]);
    expect(ids()).toEqual([a]);
    expect(doc.undoManager.undoStack).toHaveLength(1);
  });

  test("a covered shape is erased only where the path meets its pixels; a tap takes the topmost", () => {
    const { doc, tool, ids } = eraserSetup();
    // A filled square on top of a larger outline whose pixels are far from the path.
    const outline = doc.add({ type: "rect", x: 0, y: 0, w: 60, h: 60, stroke: 0 });
    const top = doc.add({ type: "rect", x: 20, y: 20, w: 20, h: 20, fill: 1 });
    drag(tool, [
      [22, 30],
      [38, 30],
    ]);
    expect(ids()).toEqual([outline]);
    doc.undo();

    const under = doc.add({ type: "rect", x: 25, y: 25, w: 10, h: 10, fill: 2 });
    doc.bringToFront(top);
    expect(ids()).toEqual([outline, under, top]);
    drag(tool, [[30, 30]]);
    expect(ids()).toEqual([outline, under]);
    drag(tool, [[30, 30]]);
    expect(ids()).toEqual([outline]);
    drag(tool, [[30, 30]]);
    expect(ids()).toEqual([outline]);
  });

  test("jitter under the hit tolerance is still a tap: only the topmost shape goes", () => {
    const { doc, tool, ids } = eraserSetup();
    const box = doc.add({ type: "rect", x: 0, y: 0, w: 100, h: 60, fill: 1 });
    doc.add({ type: "rect", x: 20, y: 20, w: 20, h: 20, fill: 2 });
    drag(tool, [
      [30, 30],
      [31, 30],
      [33, 31],
    ]);
    expect(ids()).toEqual([box]);
  });

  test("a drag never punches through what it takes, and spares what lay under the press", () => {
    const { doc, tool, ids } = eraserSetup();
    // A note over a line: scrubbing the note at y = 30 crosses the line only beneath the note.
    const line = doc.add({ type: "line", x: 35, y: 0, points: [0, 0, 0, 60], stroke: 0 });
    doc.add({ type: "rect", x: 20, y: 20, w: 20, h: 20, fill: 2 });
    drag(tool, [
      [22, 30],
      [38, 30],
      [22, 30],
      [38, 30],
    ]);
    expect(ids()).toEqual([line]);

    // Two notes on a filled column; the 20 px gap between them shows the column.
    const { doc: board, tool: eraser, ids: left } = eraserSetup();
    const column = board.add({ type: "rect", x: 0, y: 0, w: 100, h: 40, fill: 1 });
    const one = board.add({ type: "rect", x: 10, y: 10, w: 20, h: 20, fill: 2 });
    const two = board.add({ type: "rect", x: 50, y: 10, w: 20, h: 20, fill: 3 });
    drag(eraser, [
      [20, 20],
      [60, 20],
      [20, 20],
    ]);
    expect(left()).toEqual([column]);
    board.undo();

    // Pressing on the column's exposed part takes it, and the note the drag reaches.
    drag(eraser, [
      [40, 20],
      [60, 20],
    ]);
    expect(left()).toEqual([one]);
    board.undo();
    drag(eraser, [[40, 20]]);
    expect(left()).toEqual([one, two]);
  });

  test("hovering a mouse outlines the topmost unlocked shape a tap would erase", () => {
    const { doc, tool, preview, previewed, view } = eraserSetup();
    doc.add({ type: "rect", x: 0, y: 0, w: 60, h: 60, fill: 1, locked: true });
    const dot = doc.add({ type: "rect", x: 20, y: 0, w: 10, h: 10, fill: 2 });
    const input = new Input({ view, tool: () => tool, undo: () => {}, redo: () => {} });
    input.move(raw(1, "mouse", 10, { buttons: 0 }));
    expect(preview.rects).toEqual([]);
    input.move(raw(1, "mouse", 25, { buttons: 0 }));
    expect(previewed()).toEqual([dot]);
    expect(preview.pending).toBe(false);
    input.leave();
    expect(preview.rects).toEqual([]);
  });

  test("locked shapes survive taps and drags", () => {
    const { doc, tool, ids } = eraserSetup();
    const frame = doc.add({ type: "rect", x: 0, y: 0, w: 60, h: 60, fill: 1, locked: true });
    const dot = doc.add({ type: "rect", x: 20, y: 20, w: 4, h: 4, fill: 2 });
    drag(tool, [[5, 5]]);
    expect(ids()).toEqual([frame, dot]);
    drag(tool, [
      [5, 22],
      [55, 22],
    ]);
    expect(ids()).toEqual([frame]);
  });

  test("a pen's eraser end erases while another tool is active", () => {
    const { doc, tool, ids, view } = eraserSetup();
    if (!getTools().some((t) => t.id === "eraser")) registerTool(tool);
    setState({ tool: "select" });
    doc.add({ type: "line", x: 0, y: 0, points: [0, 0, 0, 10], stroke: 0 });
    const b = doc.add({ type: "line", x: 50, y: 0, points: [0, 0, 0, 10], stroke: 0 });
    const input = new Input({ view, tool: getActiveTool, undo: () => {}, redo: () => {} });
    input.down(raw(1, "pen", -10, { button: 5, buttons: 32 }));
    input.move(raw(1, "pen", 10, { buttons: 32, time: 20 }));
    input.up(raw(1, "pen", 10, { buttons: 0, time: 40 }));
    expect(ids()).toEqual([b]);
    expect(getState().tool).toBe("select");
  });
});

describe("text", () => {
  function textSetup() {
    const { doc, host } = setup();
    const index = new TileIndex();
    index.attach(doc);
    const view: { editor?: Readonly<TextEdit> | undefined; hidden: ReadonlySet<string> } = {
      hidden: new Set(),
    };
    const full = {
      ...host,
      zoom: () => 2,
      query: (b: Bounds) => index.query(b),
      setHidden: (ids: ReadonlySet<string>) => {
        view.hidden = new Set(ids);
      },
      setOverlay: () => {},
      setHover: () => {},
      center: (): Point => [0, 0],
      setEditor: (edit: Readonly<TextEdit> | undefined) => {
        view.editor = edit;
      },
    };
    const text = textTool(full);
    const select = selectTool(full, text.reopen);
    select.attach(doc);
    setState({ tool: "text" });
    const tap = (tool: Tool, x: number, y: number, extra: Partial<ToolEvent> = {}) =>
      drag(tool, [[x, y]], extra);
    return { doc, host, index, text, select, view, tap };
  }

  test("typing then tapping outside commits one shape in the acting color and size", () => {
    const { doc, host, text, view, tap } = textSetup();
    setToolOption("text", "scale", 2);
    tap(text.tool, 10, 20, { button: "secondary" });
    expect(view.editor).toEqual({ x: 10, y: 20, text: "", scale: 2, stroke: 8 });
    text.input("Hi\nthere");
    expect(host.drafts.map((s) => s.text)).toEqual(["Hi\nthere"]);
    expect(doc.shapes()).toEqual([]);
    // The tap only commits; the next one places a new editor.
    tap(text.tool, 200, 200);
    expect(view.editor).toBeUndefined();
    expect(host.drafts).toEqual([]);
    expect(committed(doc)).toEqual([
      { type: "text", x: 10, y: 20, text: "Hi\nthere", scale: 2, stroke: 8 },
    ]);
    expect(doc.undoManager.undoStack).toHaveLength(1);

    tap(text.tool, 300, 300);
    expect(view.editor).toMatchObject({ x: 300, y: 300, stroke: 0 });
    text.input(" \n ");
    text.commit();
    text.input("late");
    expect(view.editor).toBeUndefined();
    expect(doc.shapes()).toHaveLength(1);
    expect(doc.undoManager.undoStack).toHaveLength(1);
  });

  test("re-editing replaces the text in one undo step, Esc restores it, emptying deletes it", () => {
    const { doc, host, text, view, tap } = textSetup();
    const id = doc.add({ type: "text", x: 0, y: 0, text: "old", scale: 1, stroke: 3 });
    const before = doc.shapes();
    const steps = doc.undoManager.undoStack.length;

    // Inside the glyph cells but on no drawn pixel.
    tap(text.tool, 7, 10);
    expect(view.editor).toEqual({ id, x: 0, y: 0, text: "old", scale: 1, stroke: 3 });
    expect([...view.hidden]).toEqual([id]);
    text.input("new");
    expect(host.drafts.map((s) => s.text)).toEqual(["new"]);
    text.cancel();
    expect(view.editor).toBeUndefined();
    expect(view.hidden.size).toBe(0);
    expect(host.drafts).toEqual([]);
    expect(doc.shapes()).toEqual(before);
    expect(doc.undoManager.undoStack).toHaveLength(steps);

    tap(text.tool, 7, 10);
    text.input("newer\ntext");
    text.commit();
    expect(doc.shapes().map((s) => [s.id, s.text])).toEqual([[id, "newer\ntext"]]);
    expect(doc.undoManager.undoStack).toHaveLength(steps + 1);
    doc.undo();
    expect(doc.shapes()).toEqual(before);

    tap(text.tool, 7, 10);
    text.input("");
    text.commit();
    expect(doc.shapes()).toEqual([]);
    expect(view.hidden.size).toBe(0);
    doc.undo();
    expect(doc.shapes()).toEqual(before);
  });

  test("a select double-tap opens text for editing; switching tools commits it", () => {
    const { doc, text, select, view, tap } = textSetup();
    setState({ tool: "select" });
    const id = doc.add({ type: "text", x: 0, y: 0, text: "H", scale: 1, stroke: 0 });
    // Pixel (0, 1) is the top of the H's left stem.
    tap(select.tool, 0, 1);
    expect(getState().selection).toEqual([id]);
    expect(view.editor).toBeUndefined();
    tap(select.tool, 0, 1);
    expect(getState().tool).toBe("text");
    expect(view.editor).toMatchObject({ id, text: "H" });
    text.input("H!");
    setState({ tool: "select" });
    expect(view.editor).toBeUndefined();
    expect(doc.get(id)?.text).toBe("H!");
    expect(getState().selection).toEqual([id]);

    // Commit and Esc both end back in Select with the text selected; another tool stays chosen.
    for (const end of [text.commit, text.cancel]) {
      tap(select.tool, 50, 50);
      tap(select.tool, 0, 1);
      tap(select.tool, 0, 1);
      expect(getState().tool).toBe("text");
      end();
      expect(getState()).toMatchObject({ tool: "select", selection: [id] });
    }
    tap(select.tool, 0, 1);
    tap(select.tool, 0, 1);
    setState({ tool: "pencil" });
    expect(getState()).toMatchObject({ tool: "pencil", selection: [] });
  });

  test("a new note ends in Select with it selected unless Stay in text is on", () => {
    const { doc, text, tap } = textSetup();
    setToolOption("text", "card", 11);
    tap(text.tool, 10, 20);
    text.input("todo");
    tap(text.tool, 300, 300);
    const [note] = doc.shapes().map((s) => s.id);
    expect(getState()).toMatchObject({ tool: "select", selection: [note] });

    // An empty note or plain text stays in Text.
    setState({ tool: "text" });
    tap(text.tool, 300, 300);
    text.commit();
    expect(getState().tool).toBe("text");
    setToolOption("text", "card", -1);
    tap(text.tool, 300, 300);
    text.input("label");
    text.commit();
    expect(getState().tool).toBe("text");

    setToolOption("text", "card", 11);
    setToolOption("text", "keep", 1);
    tap(text.tool, 500, 500);
    text.input("another");
    text.commit();
    expect(getState()).toMatchObject({ tool: "text", selection: [] });
    expect(doc.shapes()).toHaveLength(3);
  });

  test("a card color makes a note that takes card changes while editing; Plain undoes it", () => {
    const { doc, host, text, view, tap } = textSetup();
    tap(text.tool, 0, 0);
    expect(host.drafts).toEqual([]);
    setToolOption("text", "card", 11);
    expect(view.editor).toMatchObject({ fill: 11, w: 160 });
    // An empty note shows its card but commits nothing.
    expect(host.drafts).toMatchObject([{ fill: 11, w: 160 }]);
    text.commit();
    expect(doc.shapes()).toEqual([]);

    setToolOption("text", "w", 96);
    tap(text.tool, 10, 20);
    text.input("sticky note");
    tap(text.tool, 300, 300);
    expect(committed(doc)).toEqual([
      { type: "text", x: 10, y: 20, text: "sticky note", scale: 1, stroke: 0, fill: 11, w: 96 },
    ]);
    const [id] = doc.shapes().map((s) => s.id) as [string];

    // Reopening from an empty corner of the card shows its own card in the options.
    setToolOption("text", "card", 13);
    setToolOption("text", "w", 240);
    tap(text.tool, 100, 35);
    expect(view.editor).toMatchObject({ id, fill: 11, w: 96 });
    expect(getState().options.text).toMatchObject({ card: 11, w: 96 });
    setToolOption("text", "card", 15);
    text.commit();
    expect(doc.get(id)).toMatchObject({ fill: 15, w: 96 });

    tap(text.tool, 100, 35);
    setToolOption("text", "card", -1);
    expect(view.editor).not.toHaveProperty("fill");
    text.commit();
    expect(committed(doc)).toEqual([
      { type: "text", x: 10, y: 20, text: "sticky note", scale: 1, stroke: 0 },
    ]);
    doc.undo();
    expect(doc.get(id)).toMatchObject({ fill: 15, w: 96 });
  });

  test("text moves and erases like other shapes and holds at most 2,000 characters", () => {
    const { doc, index, text, select, tap } = textSetup();
    const id = doc.add({ type: "text", x: 0, y: 0, text: "H", scale: 2, stroke: 0 });
    setState({ tool: "select" });
    drag(select.tool, [
      [0, 3],
      [10, 23],
    ]);
    expect(doc.get(id)).toMatchObject({ x: 10, y: 20 });

    const eraser = eraserTool({
      doc,
      zoom: () => 1,
      query: (b) => index.query(b),
      setErasePreview: () => {},
    });
    drag(eraser, [[10, 23]]);
    expect(doc.shapes()).toEqual([]);

    setState({ tool: "text" });
    tap(text.tool, 0, 0);
    text.input("x".repeat(2500));
    text.commit();
    expect(doc.shapes()[0]?.text).toHaveLength(2000);
  });

  test("font option commits smooth fonts, switches live while editing, hit-tests, and clears on Classic", () => {
    const { doc, host, text, select, view, tap } = textSetup();
    setToolOption("text", "font", "sans");
    tap(text.tool, 10, 20);
    expect(view.editor).toEqual({ x: 10, y: 20, text: "", scale: 1, stroke: 0, font: "sans" });
    text.input("Legible");
    expect(host.drafts.map((s) => s.font)).toEqual(["sans"]);
    // Live font change updates the draft before commit.
    setToolOption("text", "font", "serif");
    expect(view.editor?.font).toBe("serif");
    expect(host.drafts.map((s) => s.font)).toEqual(["serif"]);
    text.commit();
    expect(committed(doc)).toEqual([
      { type: "text", x: 10, y: 20, text: "Legible", scale: 1, stroke: 0, font: "serif" },
    ]);
    const [id] = doc.shapes().map((s) => s.id) as [string];

    // Plain smooth text hit-tests for Select and Eraser even though it draws natively on 2D canvas.
    const shape = doc.get(id) as Shape;
    expect(hitTest([shape], 14, 25, 0)).toBe(shape);
    setState({ tool: "select" });
    tap(select.tool, 14, 25);
    expect(getState().selection).toEqual([id]);

    // Reopening restores the shape's font in the options; switching back to Classic removes `font`.
    setToolOption("text", "font", "mono");
    setState({ tool: "text" });
    tap(text.tool, 14, 25);
    expect(view.editor?.font).toBe("serif");
    expect(getState().options.text?.font).toBe("serif");
    setToolOption("text", "font", "classic");
    expect(view.editor).not.toHaveProperty("font");
    text.commit();
    expect(committed(doc)).toEqual([
      { type: "text", x: 10, y: 20, text: "Legible", scale: 1, stroke: 0 },
    ]);
    doc.undo();
    expect(doc.get(id)?.font).toBe("serif");
  });
});

describe("fill", () => {
  function fillSetup() {
    const { doc } = setup();
    const index = new TileIndex();
    index.attach(doc);
    const messages: string[] = [];
    const tool = fillTool({
      doc,
      query: (b) => index.query(b),
      showMessage: (m) => messages.push(m),
    });
    /** Taps, then waits for the worker's flood to land. */
    const tap = async (x: number, y: number, extra: Partial<ToolEvent> = {}) => {
      drag(tool, [[x, y]], extra);
      await tool.settled();
    };
    return { doc, tool, messages, tap };
  }

  test("an open, oversized, or same-color seed writes nothing; only an open one says so", async () => {
    const { doc, tool, messages, tap } = fillSetup();
    doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
    // The window is 2,048 px around the seed, so this closed square is too big to fill.
    doc.add({ type: "rect", x: -1500, y: -1500, w: 3000, h: 3000, stroke: 0 });
    const count = () => doc.shapes().length;

    await tap(50, 50);
    expect(count()).toBe(2);
    expect(messages).toEqual(["Area isn't closed"]);

    // Empty background counts as white, so filling it white writes nothing.
    await tap(10, 10, { button: "secondary" });
    expect(count()).toBe(2);

    await tap(10, 10, { pointer: "touch" });
    expect(doc.shapes().at(-1)).toMatchObject({ type: "fill", x: 1, y: 1, w: 18, h: 18, fill: 0 });
    await tap(10, 10);
    expect(count()).toBe(3);
    expect(messages).toHaveLength(1);

    // A cancelled press (a second finger) writes nothing.
    tool.down?.(at(10, 10, { pointer: "touch" }));
    tool.cancel?.();
    tool.up?.(at(10, 10, { pointer: "touch" }));
    await tool.settled();
    expect(count()).toBe(3);
  });

  test("floods empty cells using the document background color so white fills on non-white boards", async () => {
    const { doc, tap } = fillSetup();
    doc.setBackground(14);
    doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });

    // Filling empty space with the active background color is a no-op.
    setState({ primary: 14, secondary: 8 });
    await tap(10, 10);
    expect(doc.shapes()).toHaveLength(1);

    // Filling empty space with white on a blue background commits a white fill shape.
    await tap(10, 10, { button: "secondary" });
    expect(doc.shapes().at(-1)).toMatchObject({ type: "fill", x: 1, y: 1, w: 18, h: 18, fill: 8 });
  });
});

describe("stamp", () => {
  test("stick drafts while dragging, then commits one centered one-emoji text that one undo removes", () => {
    const { doc, host } = setup();
    const reactions: [string, number, number][] = [];
    const tool = stampTool({ ...host, react: (...r) => reactions.push(r) });
    setToolOption("stamp", "emoji", "🔥");
    setToolOption("stamp", "scale", 3);
    // A stamp stays plain text whatever card the text tool has.
    setToolOption("text", "card", 11);
    drag(tool, [
      [0, 0],
      [100, 50],
    ]);
    // 12 × 12 px at 3× is 36 px square, centered on the release.
    expect(committed(doc)).toEqual([
      { type: "text", x: 82, y: 32, text: "🔥", scale: 3, stroke: 0 },
    ]);
    // Native emoji stamps still hit-test inside their cell for Select and Eraser.
    const [stamped] = doc.shapes() as [Shape];
    expect(hitTest([stamped], 100, 50, 0)).toBe(stamped);
    expect(host.drafts).toEqual([]);
    expect(reactions).toEqual([]);
    doc.undo();
    expect(doc.shapes()).toHaveLength(0);
  });

  test("a sticker commits only its id, position, and scale; one undo removes it", () => {
    const { doc, host } = setup();
    const tool = stampTool({ ...host, react: () => {} });
    setToolOption("stamp", "emoji", "heart");
    setToolOption("stamp", "scale", 3);
    // Stickers stick in React mode too: they are never reactions.
    setToolOption("stamp", "mode", "react");
    drag(tool, [
      [0, 0],
      [100, 50],
    ]);
    // 16 × 16 px at 3× is 48 px square, centered on the release.
    expect(committed(doc)).toEqual([{ type: "sticker", x: 76, y: 26, sticker: "heart", scale: 3 }]);
    // The hit area is the frame box: the heart's transparent top corner still hits.
    const [sticker] = doc.shapes() as [Shape];
    expect(hitTest([sticker], 77, 27, 0)).toBe(sticker);
    doc.undo();
    expect(doc.shapes()).toHaveLength(0);
  });

  test("an unknown sticker id draws nothing and throws nothing", () => {
    const doc = new PaintDoc();
    doc.add({ type: "sticker", x: 0, y: 0, sticker: "from-a-later-build", scale: 2 });
    const index = new TileIndex();
    index.attach(doc);
    const [shape] = doc.shapes() as [Shape];
    expect(index.rasterize(0, 0).data.every((v) => v === 255)).toBe(true);
    expect(index.query({ x0: -8, y0: -8, x1: 8, y1: 8 })).toEqual([]);
    expect(hitTest([shape], 0, 0, 4)).toBeUndefined();
  });

  test("react sends the emoji from the release point and stores nothing", () => {
    const { doc, host } = setup();
    const reactions: [string, number, number][] = [];
    const tool = stampTool({ ...host, react: (...r) => reactions.push(r) });
    setToolOption("stamp", "mode", "react");
    drag(tool, [[7, 9]]);
    expect(reactions).toEqual([["👍", 7, 9]]);
    expect(doc.shapes()).toHaveLength(0);
  });
});
