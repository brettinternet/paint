import { type Camera, screenToWorld, zoomAt } from "../render/camera";
import type { Point, Tool, ToolEvent } from "../tools/registry";

/** A second finger this soon after the first, in ms, cancels its stroke instead of ending it. */
export const ARBITRATION_MS = 200;
/** A second finger before the first has moved this far, in CSS px, cancels its stroke too. */
export const ARBITRATION_SLOP = 8;
/** A multi-finger tap lifts every finger within this many ms of the first landing. */
export const TAP_MS = 300;
/** Wheel and trackpad pinch settle the camera after this many idle ms. */
const REST_MS = 150;

export type PointerKind = ToolEvent["pointer"];

/** A pointer event in canvas CSS px, stripped of the DOM. */
export type RawPointer = {
  id: number;
  type: PointerKind;
  /** `PointerEvent.button` and `PointerEvent.buttons`. */
  button: number;
  buttons: number;
  x: number;
  y: number;
  /** Milliseconds, `PointerEvent.timeStamp`. */
  time: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  /** Every position since the previous event, oldest first, ending at `x, y`. */
  coalesced?: readonly { x: number; y: number }[];
};

export type View = {
  getCamera(): Camera;
  setCamera(camera: Camera, rest?: boolean): void;
};

export type PanState = "none" | "ready" | "panning";

export type InputHost = {
  view: View;
  /** The tool for a gesture that starts with `button`, read when it starts. */
  tool(button: ToolEvent["button"]): Tool | undefined;
  undo(): void;
  redo(): void;
  /** Called when Space-pan readiness or an active mouse/pen pan changes. */
  onPanState?(state: PanState): void;
  /** Called when a tool gesture begins (`true`) or finishes (`false`). */
  onGesture?(active: boolean): void;
};

type Tracked = {
  type: PointerKind;
  x: number;
  y: number;
  startX: number;
  startY: number;
  /** Farthest distance from the start, CSS px. */
  travel: number;
  /** Takes no part in the current gesture, for example a palm while the pen draws. */
  ignored: boolean;
};

type Mode =
  | { kind: "idle" }
  | {
      kind: "tool";
      id: number;
      tool: Tool | undefined;
      pointer: PointerKind;
      button: ToolEvent["button"];
      start: number;
      last: Point;
    }
  /** One mouse or pen pointer dragging the view. */
  | { kind: "pan"; id: number; x: number; y: number }
  /** Every live touch pans and pinches about the centroid. */
  | { kind: "nav"; cx: number; cy: number; spread: number };

const IDLE: Mode = { kind: "idle" };

/**
 * Turns pointer, wheel, and pinch input into camera moves or tool gestures. DOM-free: `bindInput`
 * feeds it browser events.
 */
export class Input {
  private readonly pointers = new Map<number, Tracked>();
  private mode: Mode = IDLE;
  private penSeen = false;
  private space = false;
  private lastPanState: PanState = "none";
  private lastGesture = false;
  /** The current multi-touch sequence, a candidate for a tap until something moves. */
  private tap: { start: number; fingers: number; moved: boolean } | undefined;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  /** The tool last sent a hover, until it is told the hover ended. */
  private hovered: Tool | undefined;

  constructor(private readonly host: InputHost) {}

  /** After the first pen event, a single finger pans instead of acting. */
  get penMode(): boolean {
    return this.penSeen;
  }

  /** Current pointer-pan state: active mouse/pen pan, Space held ready to pan, or none. */
  get panState(): PanState {
    if (this.mode.kind === "pan") return "panning";
    return this.space ? "ready" : "none";
  }

  private emitPanState(): void {
    const next = this.panState;
    if (next === this.lastPanState) return;
    this.lastPanState = next;
    this.host.onPanState?.(next);
  }

  private emitGesture(): void {
    const active = this.mode.kind === "tool";
    if (active === this.lastGesture) return;
    this.lastGesture = active;
    this.host.onGesture?.(active);
  }

  setSpace(held: boolean): void {
    this.space = held;
    if (held) this.leave();
    this.emitPanState();
  }

  down(p: RawPointer): void {
    if (p.type === "pen") this.penSeen = true;
    this.leave();
    // A fresh down for an already-tracked or mode-owning pointer means its previous up was missed.
    if (this.pointers.has(p.id) || this.ownsMode(p.id)) this.releaseStale(p.id, p);
    const t: Tracked = {
      type: p.type,
      x: p.x,
      y: p.y,
      startX: p.x,
      startY: p.y,
      travel: 0,
      ignored: false,
    };
    this.pointers.set(p.id, t);
    if (p.type === "touch") {
      this.touchDown(t, p);
      return;
    }
    // The pen outranks fingers: a palm or a panning finger gives way.
    if (p.type === "pen" && this.touchDriven()) this.dropTouches();
    if (this.mode.kind !== "idle") {
      t.ignored = true;
    } else if ((p.type === "mouse" && p.button === 1) || this.space) {
      this.mode = { kind: "pan", id: p.id, x: p.x, y: p.y };
      this.emitPanState();
    } else {
      const button = buttonOf(p);
      if (button) this.startTool(p, button);
      else t.ignored = true;
    }
  }

  move(p: RawPointer): void {
    if (p.type === "pen") this.penSeen = true;
    const t = this.pointers.get(p.id);
    if (!t) {
      this.hover(p);
      return;
    }
    // Mouse/pen moving with no buttons held means its pointerup was missed.
    if (p.type !== "touch" && p.buttons === 0) {
      this.releaseStale(p.id, p);
      return;
    }
    t.x = p.x;
    t.y = p.y;
    t.travel = Math.max(t.travel, Math.hypot(p.x - t.startX, p.y - t.startY));
    if (t.ignored) return;
    if (this.tap && t.type === "touch" && t.travel >= ARBITRATION_SLOP) this.tap.moved = true;
    const mode = this.mode;
    if (mode.kind === "tool" && mode.id === p.id) {
      this.toolMove(mode, p);
    } else if (mode.kind === "pan" && mode.id === p.id) {
      const cam = this.host.view.getCamera();
      this.host.view.setCamera(
        { ...cam, x: cam.x - (p.x - mode.x) / cam.zoom, y: cam.y - (p.y - mode.y) / cam.zoom },
        false,
      );
      mode.x = p.x;
      mode.y = p.y;
    } else if (mode.kind === "nav" && t.type === "touch") {
      this.navigate(mode);
    }
  }

  up(p: RawPointer): void {
    this.end(p, false);
  }

  /** Ends any hover: the pointer left the canvas, or something else took over. */
  leave(): void {
    const tool = this.hovered;
    this.hovered = undefined;
    tool?.hoverLeave?.();
  }

  cancel(p: RawPointer): void {
    this.end(p, true);
  }

  /** Discards the tool gesture in progress (Esc or tool switch). Its pointer is ignored until it lifts. */
  cancelGesture(): void {
    const mode = this.mode;
    if (mode.kind !== "tool") return;
    const t = this.pointers.get(mode.id);
    if (t) t.ignored = true;
    this.mode = IDLE;
    try {
      mode.tool?.cancel?.();
    } finally {
      this.emitGesture();
    }
  }

  /** Cancels any gesture, pan, or touch navigation in progress and clears held state (blur/hide). */
  reset(): void {
    const mode = this.mode;
    this.mode = IDLE;
    this.pointers.clear();
    this.tap = undefined;
    this.space = false;
    this.leave();
    try {
      if (mode.kind === "tool") mode.tool?.cancel?.();
      else if (mode.kind === "pan" || mode.kind === "nav") this.rest();
    } finally {
      this.emitPanState();
      this.emitGesture();
    }
  }

  /** Wheel or two-finger scroll at canvas point (x, y), deltas in CSS px; `zoom` for Ctrl/Cmd or pinch. */
  wheel(x: number, y: number, dx: number, dy: number, zoom: boolean): void {
    if (zoom) {
      // One mouse wheel notch (100 px) doubles or halves; trackpad pinch steps are a few px.
      const step = Math.min(Math.max(dy, -100), 100);
      this.zoomBy(x, y, 2 ** (-step / 100));
    } else {
      const cam = this.host.view.getCamera();
      this.host.view.setCamera(
        { ...cam, x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom },
        false,
      );
      this.restLater();
    }
  }

  /** Scales the zoom about canvas point (x, y), for trackpad pinch events that are not wheels. */
  zoomBy(x: number, y: number, factor: number): void {
    const cam = this.host.view.getCamera();
    this.host.view.setCamera(zoomAt(cam, x, y, cam.zoom * factor), false);
    this.restLater();
  }

  /** Whether touches are tracked, so a platform pinch gesture duplicates them. */
  get touching(): boolean {
    for (const t of this.pointers.values()) if (t.type === "touch") return true;
    return false;
  }

  private touchDown(t: Tracked, p: RawPointer): void {
    const mode = this.mode;
    if (mode.kind === "pan" || (mode.kind === "tool" && mode.pointer !== "touch")) {
      t.ignored = true;
      return;
    }
    const fingers = this.liveTouches().length;
    if (fingers === 1) this.tap = { start: p.time, fingers: 1, moved: false };
    else if (this.tap) this.tap.fingers = Math.max(this.tap.fingers, fingers);

    if (mode.kind === "tool") {
      const first = this.pointers.get(mode.id);
      const cancel =
        p.time - mode.start < ARBITRATION_MS || (first?.travel ?? 0) < ARBITRATION_SLOP;
      if (!cancel) this.tap = undefined;
      this.mode = this.navStart();
      try {
        if (cancel) mode.tool?.cancel?.();
        else mode.tool?.up?.(this.event(mode, first ?? t, p));
      } finally {
        this.emitGesture();
      }
    } else if (mode.kind === "nav") {
      this.mode = this.navStart();
    } else if (fingers === 1 && !this.penSeen) {
      this.startTool(p, "primary");
    } else {
      this.mode = this.navStart();
    }
  }

  /** Sends an idle mouse or pen move with no button held to the active tool's `hover`. */
  private hover(p: RawPointer): void {
    if (p.type === "touch" || p.buttons !== 0 || this.mode.kind !== "idle" || this.space) return;
    const tool = this.host.tool("primary");
    if (this.hovered !== tool) this.leave();
    if (!tool?.hover) return;
    this.hovered = tool;
    tool.hover(this.toolEvent(p.type, "primary", p, p));
  }

  private ownsMode(id: number): boolean {
    return (this.mode.kind === "tool" || this.mode.kind === "pan") && this.mode.id === id;
  }

  /** Ends a pointer whose `up` was missed, at its last known coordinates rather than `p`'s. */
  private releaseStale(id: number, p: RawPointer): void {
    const t = this.pointers.get(id);
    this.pointers.delete(id);
    const mode = this.mode;
    if (mode.kind === "tool" && mode.id === id) {
      this.mode = IDLE;
      try {
        if (t && !t.ignored) mode.tool?.up?.(this.event(mode, t, p));
        else mode.tool?.cancel?.();
      } finally {
        this.emitGesture();
      }
    } else if (mode.kind === "pan" && mode.id === id) {
      this.mode = IDLE;
      this.rest();
      this.emitPanState();
    } else if (mode.kind === "nav" && t && !t.ignored && t.type === "touch") {
      if (this.liveTouches().length) {
        this.mode = this.navStart();
      } else {
        this.mode = IDLE;
        this.rest();
      }
    }
  }

  private end(p: RawPointer, cancelled: boolean): void {
    const t = this.pointers.get(p.id);
    if (!t) return;
    this.pointers.delete(p.id);
    if (t.ignored) return;
    t.x = p.x;
    t.y = p.y;
    const mode = this.mode;
    if (mode.kind === "tool" && mode.id === p.id) {
      this.mode = IDLE;
      try {
        if (cancelled) {
          mode.tool?.cancel?.();
        } else {
          this.toolMove(mode, p);
          mode.tool?.up?.(this.event(mode, t, p));
        }
      } finally {
        this.emitGesture();
      }
    } else if (mode.kind === "pan" && mode.id === p.id) {
      this.mode = IDLE;
      this.rest();
      this.emitPanState();
    } else if (mode.kind === "nav" && t.type === "touch") {
      if (this.liveTouches().length) {
        this.mode = this.navStart();
      } else {
        this.mode = IDLE;
        this.rest();
      }
    }
    if (t.type !== "touch") return;
    if (cancelled) this.tap = undefined;
    if (this.tap && !this.liveTouches().length) {
      const { start, fingers, moved } = this.tap;
      this.tap = undefined;
      if (!moved && p.time - start <= TAP_MS) {
        if (fingers === 2) this.host.undo();
        else if (fingers === 3) this.host.redo();
      }
    }
  }

  private startTool(p: RawPointer, button: ToolEvent["button"]): void {
    const tool = this.host.tool(button);
    const last = this.worldPoint(p.x, p.y);
    const mode: Mode = {
      kind: "tool",
      id: p.id,
      tool,
      pointer: p.type,
      button,
      start: p.time,
      last,
    };
    this.mode = mode;
    try {
      tool?.down?.(this.event(mode, { x: p.x, y: p.y }, p));
    } catch (error) {
      if (this.mode === mode) this.mode = IDLE;
      throw error;
    } finally {
      this.emitGesture();
    }
  }

  /** Sends every new coalesced point as integer world pixels, skipping repeats. */
  private toolMove(mode: Extract<Mode, { kind: "tool" }>, p: RawPointer): void {
    const points: Point[] = [];
    let last = mode.last;
    for (const s of p.coalesced?.length ? p.coalesced : [p]) {
      const point = this.worldPoint(s.x, s.y);
      if (point[0] === last[0] && point[1] === last[1]) continue;
      points.push(point);
      last = point;
    }
    if (!points.length) return;
    mode.last = last;
    mode.tool?.move?.({ ...this.event(mode, p, p), points });
  }

  private event(
    mode: Extract<Mode, { kind: "tool" }>,
    at: { x: number; y: number },
    p: RawPointer,
  ): ToolEvent {
    return this.toolEvent(mode.pointer, mode.button, at, p);
  }

  private toolEvent(
    pointer: PointerKind,
    button: ToolEvent["button"],
    at: { x: number; y: number },
    p: RawPointer,
  ): ToolEvent {
    const [x, y] = this.worldPoint(at.x, at.y);
    return {
      x,
      y,
      pointer,
      button,
      shift: p.shift,
      ctrl: p.ctrl,
      alt: p.alt,
      meta: p.meta,
    };
  }

  private worldPoint(sx: number, sy: number): Point {
    const [wx, wy] = screenToWorld(this.host.view.getCamera(), sx, sy);
    return [Math.floor(wx), Math.floor(wy)];
  }

  private liveTouches(): Tracked[] {
    return [...this.pointers.values()].filter((t) => t.type === "touch" && !t.ignored);
  }

  private touchDriven(): boolean {
    const mode = this.mode;
    return mode.kind === "nav" || (mode.kind === "tool" && mode.pointer === "touch");
  }

  /** Ends whatever the fingers were doing, without keeping it, and ignores them until they lift. */
  private dropTouches(): void {
    const mode = this.mode;
    for (const t of this.pointers.values()) if (t.type === "touch") t.ignored = true;
    this.tap = undefined;
    this.mode = IDLE;
    try {
      if (mode.kind === "tool") mode.tool?.cancel?.();
    } finally {
      this.emitGesture();
    }
    if (mode.kind === "nav") this.rest();
  }

  /** A navigation baseline from the live touches; call again whenever a finger lands or lifts. */
  private navStart(): Extract<Mode, { kind: "nav" }> {
    return { kind: "nav", ...measure(this.liveTouches()) };
  }

  /** Moves the camera so the world point under the old centroid follows the new one, scaled by the spread. */
  private navigate(mode: Extract<Mode, { kind: "nav" }>): void {
    const next = measure(this.liveTouches());
    let cam = this.host.view.getCamera();
    if (mode.spread > 0 && next.spread > 0) {
      cam = zoomAt(cam, mode.cx, mode.cy, (cam.zoom * next.spread) / mode.spread);
    }
    cam = {
      ...cam,
      x: cam.x - (next.cx - mode.cx) / cam.zoom,
      y: cam.y - (next.cy - mode.cy) / cam.zoom,
    };
    this.host.view.setCamera(cam, false);
    Object.assign(mode, next);
  }

  private rest(): void {
    clearTimeout(this.restTimer);
    this.restTimer = undefined;
    this.host.view.setCamera(this.host.view.getCamera(), true);
  }

  private restLater(): void {
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => this.rest(), REST_MS);
  }
}

/** Mouse: left primary, right secondary. Pen: tip primary, barrel secondary, eraser end eraser. */
function buttonOf(p: RawPointer): ToolEvent["button"] | undefined {
  if (p.type === "pen") {
    if (p.button === 5 || p.buttons & 32) return "eraser";
    if (p.button === 2 || p.buttons & 2) return "secondary";
    return "primary";
  }
  if (p.button === 0) return "primary";
  if (p.button === 2) return "secondary";
  return undefined;
}

/** Centroid and mean distance from it. */
function measure(touches: readonly Tracked[]): { cx: number; cy: number; spread: number } {
  let cx = 0;
  let cy = 0;
  for (const t of touches) {
    cx += t.x;
    cy += t.y;
  }
  const n = touches.length || 1;
  cx /= n;
  cy /= n;
  let spread = 0;
  for (const t of touches) spread += Math.hypot(t.x - cx, t.y - cy);
  return { cx, cy, spread: touches.length > 1 ? spread / n : 0 };
}
