import { describe, expect, test } from "bun:test";
import type { Camera } from "../render/camera";
import type { Tool } from "../tools/registry";
import { Input, type RawPointer } from "./input";

/** An input wired to a plain camera and a tool that logs what it receives. */
function setup(camera: Camera = { x: 0, y: 0, zoom: 1 }) {
  const log: string[] = [];
  const events: Parameters<NonNullable<Tool["move"]>>[0][] = [];
  const view = {
    camera,
    getCamera: () => ({ ...view.camera }),
    setCamera: (c: Camera) => {
      view.camera = { ...c };
    },
  };
  const tool: Tool = {
    id: "log",
    label: "Log",
    icon: "",
    shortcut: "",
    options: [],
    down: (e) => log.push(`down ${e.x},${e.y} ${e.pointer} ${e.button}`),
    move: (e) => {
      events.push(e);
      log.push(`move ${e.points.map((p) => p.join(",")).join(" ")}`);
    },
    up: (e) => log.push(`up ${e.x},${e.y}`),
    cancel: () => log.push("cancel"),
  };
  const input = new Input({
    view,
    tool: () => tool,
    undo: () => log.push("undo"),
    redo: () => log.push("redo"),
  });
  return { input, log, events, view };
}

function ptr(
  id: number,
  type: RawPointer["type"],
  x: number,
  y: number,
  time: number,
  extra: Partial<RawPointer> = {},
): RawPointer {
  return {
    id,
    type,
    button: 0,
    buttons: 1,
    x,
    y,
    time,
    shift: false,
    ctrl: false,
    alt: false,
    meta: false,
    ...extra,
  };
}

describe("touch arbitration", () => {
  test("a second finger at 100 ms cancels the stroke and navigates", () => {
    const { input, log, view } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.move(ptr(1, "touch", 30, 10, 50));
    input.down(ptr(2, "touch", 100, 100, 100));
    input.move(ptr(2, "touch", 120, 100, 150));
    input.move(ptr(1, "touch", 50, 10, 160));
    expect(log).toEqual(["down 10,10 touch primary", "move 30,10", "cancel"]);
    expect(view.camera.x).not.toBe(0);
  });

  test("a second finger at 600 ms after 50 px keeps the stroke, then navigates", () => {
    const { input, log, view } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.move(ptr(1, "touch", 60, 10, 300));
    input.down(ptr(2, "touch", 100, 100, 600));
    expect(log).toEqual(["down 10,10 touch primary", "move 60,10", "up 60,10"]);
    // Both fingers move right 20 px: the view pans, the tool hears nothing.
    input.move(ptr(1, "touch", 80, 10, 650));
    input.move(ptr(2, "touch", 120, 100, 650));
    expect(log).toHaveLength(3);
    expect(view.camera.x).toBeCloseTo(-20);
  });

  test("a late second finger before 8 px of travel still cancels", () => {
    const { input, log } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.move(ptr(1, "touch", 15, 10, 300));
    input.down(ptr(2, "touch", 100, 100, 600));
    expect(log.at(-1)).toBe("cancel");
  });

  test("two fingers pinch about the centroid and lifting to one finger never starts a stroke", () => {
    const { input, log, view } = setup({ x: 0, y: 0, zoom: 2 });
    input.down(ptr(1, "touch", 100, 100, 0));
    input.down(ptr(2, "touch", 200, 100, 10));
    // Spread doubles about the fixed centroid (150, 100).
    input.move(ptr(1, "touch", 50, 100, 100));
    input.move(ptr(2, "touch", 250, 100, 100));
    expect(view.camera.zoom).toBeCloseTo(4);
    // World point under the centroid: 150 / 2 before, still there.
    expect(view.camera.x + 150 / view.camera.zoom).toBeCloseTo(75);
    input.up(ptr(2, "touch", 250, 100, 200));
    input.move(ptr(1, "touch", 90, 100, 250));
    input.up(ptr(1, "touch", 90, 100, 300));
    expect(log).toEqual(["down 50,50 touch primary", "cancel"]);
  });
});

describe("multi-finger taps", () => {
  test("a two-finger tap undoes and a three-finger tap redoes", () => {
    const { input, log } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.down(ptr(2, "touch", 50, 10, 30));
    input.up(ptr(1, "touch", 10, 10, 150));
    input.up(ptr(2, "touch", 50, 10, 160));
    expect(log).toEqual(["down 10,10 touch primary", "cancel", "undo"]);

    log.length = 0;
    input.down(ptr(1, "touch", 10, 10, 1000));
    input.down(ptr(2, "touch", 50, 10, 1020));
    input.down(ptr(3, "touch", 90, 10, 1040));
    input.up(ptr(1, "touch", 10, 10, 1150));
    input.up(ptr(2, "touch", 50, 10, 1160));
    input.up(ptr(3, "touch", 90, 10, 1170));
    expect(log).toEqual(["down 10,10 touch primary", "cancel", "redo"]);
  });

  test("the end of a quick pan or pinch is not a tap", () => {
    const { input, log } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.down(ptr(2, "touch", 50, 10, 30));
    input.move(ptr(1, "touch", 10, 40, 100));
    input.move(ptr(2, "touch", 50, 40, 100));
    input.up(ptr(1, "touch", 10, 40, 200));
    input.up(ptr(2, "touch", 50, 40, 210));

    input.down(ptr(1, "touch", 10, 10, 1000));
    input.down(ptr(2, "touch", 50, 10, 1020));
    input.down(ptr(3, "touch", 90, 10, 1040));
    input.move(ptr(3, "touch", 140, 10, 1100));
    input.up(ptr(1, "touch", 10, 10, 1150));
    input.up(ptr(2, "touch", 50, 10, 1160));
    input.up(ptr(3, "touch", 140, 10, 1170));
    expect(log).not.toContain("undo");
    expect(log).not.toContain("redo");
  });

  test("fingers held past the tap window do nothing", () => {
    const { input, log } = setup();
    input.down(ptr(1, "touch", 10, 10, 0));
    input.down(ptr(2, "touch", 50, 10, 30));
    input.up(ptr(1, "touch", 10, 10, 500));
    input.up(ptr(2, "touch", 50, 10, 510));
    expect(log).not.toContain("undo");
  });
});

describe("pen", () => {
  test("barrel button reports secondary and the eraser end reports eraser", () => {
    const { input, log } = setup();
    input.down(ptr(1, "pen", 5, 5, 0, { button: 2, buttons: 2 }));
    input.up(ptr(1, "pen", 5, 5, 10, { buttons: 0 }));
    input.down(ptr(2, "pen", 5, 5, 20, { button: 5, buttons: 32 }));
    input.up(ptr(2, "pen", 5, 5, 30, { buttons: 0 }));
    input.down(ptr(1, "pen", 5, 5, 40));
    input.up(ptr(1, "pen", 5, 5, 50, { buttons: 0 }));
    expect(log.filter((l) => l.startsWith("down"))).toEqual([
      "down 5,5 pen secondary",
      "down 5,5 pen eraser",
      "down 5,5 pen primary",
    ]);
  });

  test("after any pen event a single finger pans instead of acting", () => {
    const { input, log, view } = setup();
    input.move(ptr(9, "pen", 0, 0, 0, { buttons: 0 })); // hover is enough
    expect(input.penMode).toBe(true);
    input.down(ptr(1, "touch", 100, 100, 1000));
    input.move(ptr(1, "touch", 70, 80, 1100));
    input.up(ptr(1, "touch", 70, 80, 1200));
    expect(log).toEqual([]);
    expect(view.camera.x).toBeCloseTo(30);
    expect(view.camera.y).toBeCloseTo(20);
  });

  test("a touch while the pen draws is ignored", () => {
    const { input, log, view } = setup();
    input.down(ptr(1, "pen", 5, 5, 0));
    input.down(ptr(2, "touch", 100, 100, 10));
    input.move(ptr(2, "touch", 150, 100, 20));
    input.up(ptr(2, "touch", 150, 100, 30));
    input.up(ptr(1, "pen", 5, 5, 40));
    expect(log).toEqual(["down 5,5 pen primary", "up 5,5"]);
    expect(view.camera.x).toBe(0);
  });
});

describe("tool move events", () => {
  test("carry every coalesced point as integer world pixels without consecutive repeats", () => {
    const { input, events } = setup({ x: 10, y: 20, zoom: 2 });
    input.down(ptr(1, "mouse", 0, 0, 0));
    input.move(
      ptr(1, "mouse", 7, 1, 10, {
        coalesced: [
          { x: 0.5, y: 0.5 }, // world 10,20: same as the down point
          { x: 2, y: 0 },
          { x: 3.9, y: 1.9 }, // same pixel as the one before
          { x: 0, y: 0 }, // back to the start: not consecutive, kept
          { x: 7, y: 1 },
        ],
      }),
    );
    input.move(ptr(1, "mouse", 7.5, 1.5, 20)); // same pixel again: no event
    expect(events).toHaveLength(1);
    expect(events[0]?.points).toEqual([
      [11, 20],
      [10, 20],
      [13, 20],
    ]);
    expect([events[0]?.x, events[0]?.y]).toEqual([13, 20]);
  });
});

describe("mouse", () => {
  test("right button reports secondary; middle-drag and Space+drag pan without tool events", () => {
    const { input, log, view } = setup();
    input.down(ptr(1, "mouse", 0, 0, 0, { button: 2, buttons: 2 }));
    input.up(ptr(1, "mouse", 0, 0, 10, { buttons: 0 }));
    input.down(ptr(1, "mouse", 50, 50, 20, { button: 1, buttons: 4 }));
    input.move(ptr(1, "mouse", 40, 50, 30, { buttons: 4 }));
    input.up(ptr(1, "mouse", 40, 50, 40, { buttons: 0 }));
    input.setSpace(true);
    input.down(ptr(1, "mouse", 50, 50, 50));
    input.move(ptr(1, "mouse", 50, 40, 60));
    input.up(ptr(1, "mouse", 50, 40, 70, { buttons: 0 }));
    expect(log).toEqual(["down 0,0 mouse secondary", "up 0,0"]);
    expect(view.camera).toEqual({ x: 10, y: 10, zoom: 1 });
  });

  test("hover reaches the tool only while idle with no button, and ends when anything starts", () => {
    const log: string[] = [];
    const camera = { x: 0, y: 0, zoom: 2 };
    const tool: Tool = {
      id: "hover",
      label: "Hover",
      icon: "",
      shortcut: "",
      options: [],
      down: () => log.push("down"),
      up: () => log.push("up"),
      hover: (e) => log.push(`hover ${e.x},${e.y} ${e.pointer}`),
      hoverLeave: () => log.push("leave"),
    };
    const input = new Input({
      view: { getCamera: () => camera, setCamera: () => {} },
      tool: () => tool,
      undo: () => {},
      redo: () => {},
    });
    const idle = { buttons: 0 };
    input.move(ptr(1, "mouse", 21, 41, 0, idle));
    input.move(ptr(2, "touch", 30, 30, 5, idle));
    input.down(ptr(1, "mouse", 21, 41, 10));
    input.move(ptr(1, "mouse", 30, 41, 20));
    input.up(ptr(1, "mouse", 30, 41, 30, idle));
    input.move(ptr(3, "pen", 40, 40, 40, idle));
    input.setSpace(true);
    input.move(ptr(3, "pen", 42, 40, 50, idle));
    input.setSpace(false);
    input.move(ptr(1, "mouse", 50, 50, 60, idle));
    input.leave();
    expect(log).toEqual([
      "hover 10,20 mouse",
      "leave",
      "down",
      "up",
      "hover 20,20 pen",
      "leave",
      "hover 25,25 mouse",
      "leave",
    ]);
  });
});

describe("recovery from missed pointerup", () => {
  test("a hover move (buttons=0) ends a stale mouse stroke without dragging to the hover point", () => {
    const { input, log } = setup();
    input.down(ptr(1, "mouse", 10, 10, 0));
    input.move(ptr(1, "mouse", 30, 10, 10));
    // pointerup missed; mouse hovers back onto the canvas with no buttons held.
    input.move(ptr(1, "mouse", 100, 100, 20, { buttons: 0 }));
    input.move(ptr(1, "mouse", 120, 120, 30, { buttons: 0 }));
    // Next click works normally.
    input.down(ptr(1, "mouse", 50, 50, 40));
    input.up(ptr(1, "mouse", 50, 50, 50, { buttons: 0 }));
    expect(log).toEqual([
      "down 10,10 mouse primary",
      "move 30,10",
      "up 30,10",
      "down 50,50 mouse primary",
      "up 50,50",
    ]);
  });

  test("a fresh down with the same pointerId after a missed up does not lock out subsequent tools", () => {
    const log: string[] = [];
    const make = (name: string): Tool => ({
      id: name,
      label: name,
      icon: "",
      shortcut: "",
      options: [],
      down: (e) => log.push(`${name}:down ${e.x},${e.y}`),
      move: (e) => log.push(`${name}:move ${e.x},${e.y}`),
      up: (e) => log.push(`${name}:up ${e.x},${e.y}`),
      cancel: () => log.push(`${name}:cancel`),
    });
    let current = make("pencil");
    const stamp = make("stamp");
    const view = {
      camera: { x: 0, y: 0, zoom: 1 },
      getCamera: () => ({ ...view.camera }),
      setCamera: (c: Camera) => {
        view.camera = { ...c };
      },
    };
    const input = new Input({ view, tool: () => current, undo: () => {}, redo: () => {} });

    input.down(ptr(1, "mouse", 10, 10, 0));
    input.move(ptr(1, "mouse", 20, 10, 10));
    // pointerup missed; user switches to stamp and clicks the canvas with the same mouse pointerId.
    current = stamp;
    input.down(ptr(1, "mouse", 40, 40, 20));
    input.up(ptr(1, "mouse", 40, 40, 30, { buttons: 0 }));
    // Subsequent stamp clicks also work.
    input.down(ptr(1, "mouse", 60, 60, 40));
    input.up(ptr(1, "mouse", 60, 60, 50, { buttons: 0 }));
    expect(log).toEqual([
      "pencil:down 10,10",
      "pencil:move 20,10",
      "pencil:up 20,10",
      "stamp:down 40,40",
      "stamp:up 40,40",
      "stamp:down 60,60",
      "stamp:up 60,60",
    ]);
  });

  test("reset cancels an active gesture or pan, clears Space, and restores idle", () => {
    const panStates: string[] = [];
    const gestures: boolean[] = [];
    const { input, log, view } = setup();
    const tracked = new Input({
      view,
      tool: () => ({
        id: "t",
        label: "T",
        icon: "",
        shortcut: "",
        options: [],
        down: () => log.push("down"),
        cancel: () => log.push("cancel"),
      }),
      undo: () => {},
      redo: () => {},
      onPanState: (s) => panStates.push(s),
      onGesture: (active) => gestures.push(active),
    });

    tracked.down(ptr(1, "mouse", 5, 5, 0));
    tracked.setSpace(true);
    tracked.reset();
    expect(tracked.panState).toBe("none");
    expect(panStates).toEqual(["ready", "none"]);
    // Next click works as a tool gesture, not pan or ignored.
    tracked.down(ptr(1, "mouse", 15, 15, 10));
    tracked.up(ptr(1, "mouse", 15, 15, 20, { buttons: 0 }));
    expect(log).toEqual(["down", "cancel", "down"]);
    expect(gestures).toEqual([true, false, true, false]);
    // Also verify reset is safe while idle.
    input.reset();
  });

  test("a throwing tool up callback does not wedge Input out of idle", () => {
    let calls = 0;
    const gestures: boolean[] = [];
    const view = {
      camera: { x: 0, y: 0, zoom: 1 },
      getCamera: () => ({ ...view.camera }),
      setCamera: (c: Camera) => {
        view.camera = { ...c };
      },
    };
    const input = new Input({
      view,
      tool: () => ({
        id: "flaky",
        label: "Flaky",
        icon: "",
        shortcut: "",
        options: [],
        down: () => {
          calls++;
        },
        up: () => {
          if (calls === 1) throw new Error("boom");
        },
      }),
      undo: () => {},
      redo: () => {},
      onGesture: (active) => gestures.push(active),
    });

    input.down(ptr(1, "mouse", 0, 0, 0));
    expect(() => input.up(ptr(1, "mouse", 5, 5, 10, { buttons: 0 }))).toThrow("boom");
    input.down(ptr(1, "mouse", 10, 10, 20));
    input.up(ptr(1, "mouse", 10, 10, 30, { buttons: 0 }));
    expect(calls).toBe(2);
    expect(gestures).toEqual([true, false, true, false]);
  });
});
