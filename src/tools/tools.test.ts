import { beforeEach, describe, expect, test } from "bun:test";
import { type NewShape, PaintDoc, type Shape } from "../doc";
import { Input, type RawPointer } from "../input/input";
import { setState, setToolOption } from "../ui/store";
import { brushTool } from "./brush";
import { type DrawHost, MAX_POINTS } from "./draw";
import { lineTool } from "./line";
import { pencilTool } from "./pencil";
import type { Point, Tool, ToolEvent } from "./registry";
import { ellipseTool, rectTool } from "./shape";
import { sprayTool } from "./spray";

function setup() {
  const doc = new PaintDoc();
  const host: DrawHost & { drafts: readonly Shape[] } = {
    doc,
    drafts: [],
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
  setState({ primary: 0, secondary: 8, options: {} });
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
