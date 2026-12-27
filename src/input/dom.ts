import type { Input, PointerKind, RawPointer } from "./input";

/** Safari's trackpad pinch; not in the DOM typings. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

const LINE_PX = 16;

export function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/** Feeds the canvas's pointer events, viewport wheel/pinch events, Space, and Esc to `input`. */
export function bindInput(canvas: HTMLCanvasElement, input: Input): () => void {
  const navTarget: EventTarget = canvas.parentElement ?? canvas;
  const raw = (event: PointerEvent): RawPointer => {
    const rect = canvas.getBoundingClientRect();
    const coalesced =
      event.type === "pointermove" && event.getCoalescedEvents ? event.getCoalescedEvents() : [];
    const type: PointerKind =
      event.pointerType === "pen" || event.pointerType === "touch" ? event.pointerType : "mouse";
    return {
      id: event.pointerId,
      type,
      button: event.button,
      buttons: event.buttons,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      time: event.timeStamp,
      shift: event.shiftKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey,
      coalesced: coalesced.map((e) => ({ x: e.clientX - rect.left, y: e.clientY - rect.top })),
    };
  };

  const onDown = (event: PointerEvent) => {
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already-released pointers cannot be captured.
    }
    input.down(raw(event));
  };
  const onMove = (event: PointerEvent) => input.move(raw(event));
  const onUp = (event: PointerEvent) => input.up(raw(event));
  const onCancel = (event: PointerEvent) => input.cancel(raw(event));
  const onLeave = () => input.leave();

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? LINE_PX
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? rect.height
          : 1;
    input.wheel(
      event.clientX - rect.left,
      event.clientY - rect.top,
      event.deltaX * unit,
      event.deltaY * unit,
      event.ctrlKey || event.metaKey,
    );
  };

  // Safari reports trackpad pinch as gesture events with a cumulative scale. On touch screens the
  // same events duplicate the pointers the input already tracks, so those are skipped.
  let lastScale = 1;
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    lastScale = 1;
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    const gesture = event as GestureEvent;
    const factor = gesture.scale / lastScale;
    lastScale = gesture.scale;
    if (input.touching || !Number.isFinite(factor) || factor <= 0) return;
    const rect = canvas.getBoundingClientRect();
    input.zoomBy(gesture.clientX - rect.left, gesture.clientY - rect.top, factor);
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && event.type === "keydown") input.cancelGesture();
    if (event.code !== "Space" || isEditable(event.target)) return;
    event.preventDefault();
    input.setSpace(event.type === "keydown");
  };
  const onBlur = () => input.reset();
  const onVisibility = () => {
    if (document.hidden) input.reset();
  };

  const listeners: [EventTarget, string, EventListener][] = [
    [canvas, "pointerdown", onDown as EventListener],
    [canvas, "pointermove", onMove as EventListener],
    [canvas, "pointerup", onUp as EventListener],
    [canvas, "pointercancel", onCancel as EventListener],
    [canvas, "lostpointercapture", onCancel as EventListener],
    [canvas, "pointerleave", onLeave],
    [navTarget, "wheel", onWheel as EventListener],
    [navTarget, "gesturestart", onGestureStart],
    [navTarget, "gesturechange", onGestureChange],
    [window, "keydown", onKey as EventListener],
    [window, "keyup", onKey as EventListener],
    [window, "blur", onBlur],
    [document, "visibilitychange", onVisibility],
  ];
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn, { passive: false });
  return () => {
    for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
  };
}
